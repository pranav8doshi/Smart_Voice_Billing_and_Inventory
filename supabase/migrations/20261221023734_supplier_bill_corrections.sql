-- A revision stores the complete prior bill. Cancelled bills keep their last lines and files.
alter table public.purchases
  add column revision integer not null default 0,
  add column cancelled_at timestamptz;
alter table public.purchase_items add column code_key text;

-- Older imports did not store the exact learned key. Recover unambiguous printed numbers.
update public.purchase_items l set code_key = c.code_key
from public.purchases p, public.supplier_item_codes c
where p.id = l.purchase_id and p.supplier_norm = c.supplier_norm and l.item_id = c.item_id
  and l.supplier_code is not null
  and c.code_key = 'pn:' || regexp_replace(lower(l.supplier_code), '[^a-z0-9]', '', 'g');

create table public.purchase_revisions (
  purchase_id bigint not null references public.purchases(id),
  revision integer not null,
  action text not null check (action in ('edit','cancel')),
  changed_at timestamptz not null default now(),
  changed_by uuid not null references auth.users(id),
  changed_by_name text,
  previous_bill jsonb not null,
  primary key (purchase_id, revision)
);
create index purchase_revisions_author on public.purchase_revisions (changed_by);
alter table public.purchase_revisions enable row level security;
revoke all on public.purchase_revisions from public, anon, authenticated;
grant select on public.purchase_revisions to authenticated;
create policy revisions_owner_read on public.purchase_revisions for select to authenticated
  using ((select public.is_owner()));

-- Creation, editing and cancellation share the import lock, validation and supplier-code learning.
create function private.write_purchase(payload jsonb, import_catalog boolean,
  p_id bigint, p_revision integer, p_cancel boolean) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.purchases%rowtype;
  v_before jsonb := '[]';
  v_change record;
  v_new_ids bigint[] := '{}';
  v_key text;
  v_bill_total numeric(12,2) := nullif(payload->>'bill_total', '')::numeric;
  v_id bigint;
  v_line jsonb;
  v_item public.items%rowtype;
  v_item_id bigint;
  v_hits integer;
  v_description text;
  v_part text;
  v_pn text;
  v_mrp numeric(10,2);
  v_discount numeric(5,2);
  v_qty integer;
  v_rate numeric(10,2);
  v_total numeric(12,2) := 0;
  v_supplier text := trim(coalesce(payload->>'supplier_name', ''));
  v_norm text := lower(regexp_replace(trim(coalesce(payload->>'supplier_name', '')), '\s+', ' ', 'g'));
  v_invoice text := nullif(trim(coalesce(payload->>'invoice_no', '')), '');
  v_update_cost boolean := coalesce((payload->>'update_cost')::boolean, false);
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'owner only'; end if;
  if p_cancel is null or (p_id is null and (p_cancel or p_revision is not null)) then
    raise exception 'Invalid purchase action';
  end if;
  perform pg_advisory_xact_lock(hashtext('shop.record_purchase'));
  if p_id is not null then
    select * into v_old from public.purchases where id = p_id for update;
    if not found then raise exception 'Bill not found'; end if;
    if v_old.cancelled_at is not null then raise exception 'This bill has already been cancelled.'; end if;
    if v_old.revision is distinct from p_revision then
      raise exception 'This bill changed. Reopen it to review the latest version.';
    end if;
    v_id := p_id;
    select jsonb_agg(to_jsonb(l) order by l.id) into v_before
      from public.purchase_items l where purchase_id = v_id;
    if (payload->>'original_line_count')::integer <> jsonb_array_length(v_before) then
      raise exception 'Incomplete bill. Reload all lines before changing stock.';
    end if;
    insert into public.purchase_revisions (purchase_id, revision, action, changed_by, changed_by_name, previous_bill)
    values (v_id, p_revision, case when p_cancel then 'cancel' else 'edit' end,
            auth.uid(), (select name from public.profiles where user_id = auth.uid()),
            to_jsonb(v_old) || jsonb_build_object('purchase_items', v_before));

    -- Remove this version's contribution before learning the corrected lines.
    for v_change in select item_id, code_key, count(*) as n from public.purchase_items
      where purchase_id = v_id and code_key is not null group by item_id, code_key
    loop
      update public.supplier_item_codes set confirmations = confirmations - v_change.n
        where supplier_norm = v_old.supplier_norm and item_id = v_change.item_id and code_key = v_change.code_key;
      delete from public.supplier_item_codes where supplier_norm = v_old.supplier_norm
        and item_id = v_change.item_id and code_key = v_change.code_key and confirmations <= 0;
    end loop;
    if p_cancel then
      update public.purchases set cancelled_at = now(), revision = revision + 1 where id = v_id;
      payload := '{"lines":[]}';
    else
      delete from public.purchase_items where purchase_id = v_id;
    end if;
  end if;

  if not p_cancel then
    if v_supplier = '' then raise exception 'supplier name is required'; end if;
    if v_bill_total < 0 or v_bill_total = 'NaN'::numeric then raise exception 'Invalid bill total'; end if;
    if jsonb_typeof(payload->'lines') is distinct from 'array' or jsonb_array_length(payload->'lines') = 0 then
      raise exception 'no items to add';
    end if;
    if v_invoice is not null and not coalesce((payload->>'allow_duplicate')::boolean, false)
      and exists (select 1 from public.purchases where supplier_norm = v_norm and lower(invoice_no) = lower(v_invoice)
        and cancelled_at is null and id is distinct from p_id) then
      raise exception 'DUPLICATE: bill % from % was already added', v_invoice, v_supplier;
    end if;

    if p_id is null then
      insert into public.purchases (supplier_name, supplier_norm, invoice_no, invoice_date, bill_total, total, source,
                                    file_paths, model_used, updated_cost, created_by)
      values (v_supplier, v_norm, v_invoice, nullif(payload->>'invoice_date', '')::date,
              v_bill_total, 0, coalesce(payload->>'source', 'manual'),
              array(select jsonb_array_elements_text(payload->'file_paths')),
              nullif(payload->>'model_used', ''), v_update_cost, auth.uid())
      returning id into v_id;
    else
      update public.purchases set supplier_name = v_supplier, supplier_norm = v_norm, invoice_no = v_invoice,
        invoice_date = nullif(payload->>'invoice_date', '')::date, bill_total = v_bill_total,
        updated_cost = v_update_cost, revision = revision + 1 where id = v_id;
    end if;
  end if;

  -- Lock all existing parts in a consistent order, including removed and replaced parts.
  perform 1 from public.items where id in (
    select (l->>'item_id')::bigint from jsonb_array_elements(v_before) l
    union select (l->>'item_id')::bigint from jsonb_array_elements(payload->'lines') l
  ) order by id for update;

  for v_line in select * from jsonb_array_elements(payload->'lines') loop
    v_qty := (v_line->>'qty')::integer;
    if v_qty is null or v_qty <= 0 then raise exception 'quantity must be more than 0'; end if;
    v_item_id := (v_line->>'item_id')::bigint;
    v_description := case when import_catalog then nullif(trim(v_line->>'description'), '') end;
    v_part := case when import_catalog then nullif(trim(v_line->>'part_number'), '') end;
    v_mrp := case when import_catalog then (v_line->>'mrp')::numeric end;
    v_discount := case when import_catalog then (v_line->>'discount_pct')::numeric end;
    if v_item_id is null and import_catalog then
      if v_description is null or v_mrp is null then raise exception 'Missing part name or MRP'; end if;
      -- Another line or upload may already have created this part since the scan.
      v_pn := nullif(regexp_replace(lower(v_part), '[^a-z0-9]', '', 'g'), '');
      select count(*), min(id) into v_hits, v_item_id from public.items
        where case when v_pn is not null then regexp_replace(lower(part_number), '[^a-z0-9]', '', 'g') = v_pn
          else lower(trim(description)) = lower(v_description) end;
      if v_hits > 1 then raise exception 'REVIEW: multiple matches for %', v_description; end if;
      if p_id is not null and v_item_id is not null and not (v_item_id = any(v_new_ids)) then
        raise exception 'Part % already exists. Use Find part to select it and review stock.', v_description;
      end if;
      if v_item_id is null then
        v_item_id := public.owner_save_item(jsonb_build_object(
          'brand', coalesce(nullif(trim(v_line->>'brand'), ''), 'Unknown'),
          'part_number', v_part, 'description', v_description, 'description_norm', v_line->>'description_norm',
          'mrp', v_mrp, 'discount_pct', v_discount));
        v_new_ids := array_append(v_new_ids, v_item_id);
      end if;
    end if;
    select * into v_item from public.items where id = v_item_id for update;
    if not found then raise exception 'item % not found', v_item_id; end if;
    v_rate := nullif(v_line->>'rate', '')::numeric;
    if v_rate < 0 or v_rate = 'NaN'::numeric or v_mrp = 'NaN'::numeric then raise exception 'Invalid rate or MRP'; end if;

    v_key := nullif(v_line->>'code_key', '');
    insert into public.purchase_items (purchase_id, item_id, description, qty, rate, line_total, supplier_code,
                                       source, part_number, mrp, discount_pct, code_key)
    values (v_id, v_item.id, coalesce(v_description, v_item.brand || ' ' || v_item.description), v_qty, v_rate, v_rate * v_qty,
            nullif(v_line->>'supplier_code', ''), coalesce(v_line->>'source', 'manual'), v_part, v_mrp, v_discount, v_key);
    v_total := v_total + coalesce(v_rate * v_qty, 0);

    if p_id is null then
      update public.items
        set qty = qty + v_qty,
            -- Last printed line sets current prices. Preserve an existing catalog number for supplier aliases.
            part_number = coalesce(nullif(part_number, ''), v_part),
            description = coalesce(v_description, description),
            description_norm = case when v_description is null then description_norm
              else coalesce(nullif(v_line->>'description_norm', ''), lower(v_description)) end,
            mrp = coalesce(v_mrp, mrp),
            discount_pct = coalesce(v_discount, discount_pct),
            cost_price = case when v_update_cost and (v_rate > 0 or v_discount = 100) then v_rate else cost_price end,
            active = true,
            updated_at = now()
        where id = v_item.id;
      insert into public.stock_movements (item_id, delta, reason, ref_id, note, by_user)
      values (v_item.id, v_qty, 'purchase', 'P' || v_id, v_supplier || coalesce(' #' || v_invoice, ''), auth.uid());
    end if;

    if v_key is not null then
      insert into public.supplier_item_codes (supplier_norm, code_key, item_id)
      values (v_norm, v_key, v_item.id)
      on conflict (supplier_norm, code_key, item_id) do update
        set confirmations = public.supplier_item_codes.confirmations + 1, last_used_at = now();
    end if;
  end loop;
  if not p_cancel then
    update public.purchases set total = v_total where id = v_id;
  end if;
  if p_id is null then return v_id; end if;

  -- Net repeated lines before checking stock. A sale since import need not prevent a small correction.
  for v_change in
    select item_id, sum(delta) as delta from (
      select item_id, -qty as delta from jsonb_to_recordset(v_before) as b(item_id bigint, qty int)
      union all
      select item_id, qty from public.purchase_items where purchase_id = v_id and not p_cancel
    ) changes group by item_id having sum(delta) <> 0 order by item_id
  loop
    select * into v_item from public.items where id = v_change.item_id;
    if v_item.qty + v_change.delta < 0 then
      raise exception 'Cannot remove % of %. Only % in stock.', -v_change.delta, v_item.description, v_item.qty;
    end if;
    update public.items set qty = qty + v_change.delta, active = active or v_change.delta > 0,
      updated_at = now() where id = v_change.item_id;
    insert into public.stock_movements (item_id, delta, reason, ref_id, note, by_user)
    values (v_change.item_id, v_change.delta, 'adjust', 'P' || v_id,
      case when p_cancel then 'Cancelled ' || v_old.supplier_name else 'Edited ' || v_supplier end
        || coalesce(' #' || (case when p_cancel then v_old.invoice_no else v_invoice end), ''), auth.uid());
  end loop;

  -- A saved bill can correct its last printed prices only while they still belong to it.
  -- Never rename catalog parts on edit or replay an old price over a subsequent purchase/manual change.
  if not p_cancel then
    with previous as (
      select distinct on (item_id) item_id, mrp, discount_pct, rate
      from jsonb_populate_recordset(null::public.purchase_items, v_before)
      order by item_id, id desc
    ), corrected as (
      select distinct on (l.item_id) l.item_id, l.mrp, l.discount_pct, l.rate,
        l.item_id = any(v_new_ids) as created
      from public.purchase_items l
      where l.purchase_id = v_id and not exists (
        select 1 from public.purchase_items newer where newer.item_id = l.item_id and newer.purchase_id > v_id
      ) order by l.item_id, l.id desc
    )
    update public.items i set
      mrp = case when i.mrp = b.mrp or c.created then coalesce(c.mrp, i.mrp) else i.mrp end,
      discount_pct = case when i.discount_pct is not distinct from b.discount_pct or c.created
        then coalesce(c.discount_pct, i.discount_pct) else i.discount_pct end,
      cost_price = case when v_update_cost and (c.rate > 0 or c.discount_pct = 100)
        and (c.created or i.cost_price is null or (v_old.updated_cost and i.cost_price = b.rate))
        then c.rate else i.cost_price end,
      updated_at = now()
    from corrected c left join previous b using (item_id)
    where i.id = c.item_id and (b.item_id is not null or c.created)
      and ((c.mrp, c.discount_pct, c.rate) is distinct from (b.mrp, b.discount_pct, b.rate)
        or (v_update_cost and not v_old.updated_cost));
  end if;
  return v_id;
end $$;

revoke execute on function private.write_purchase(jsonb, boolean, bigint, integer, boolean) from public, anon;
grant execute on function private.write_purchase(jsonb, boolean, bigint, integer, boolean) to authenticated, service_role;

create or replace function private.record_purchase(payload jsonb, import_catalog boolean) returns bigint
language sql security invoker set search_path = '' as $$
  select private.write_purchase(payload, import_catalog, null, null, false);
$$;

create function public.revise_purchase(p_id bigint, p_revision integer, payload jsonb, p_cancel boolean default false)
returns bigint language sql security invoker set search_path = '' strict as $$
  select private.write_purchase(payload, true, p_id, p_revision, p_cancel);
$$;
revoke execute on function public.revise_purchase(bigint, integer, jsonb, boolean) from public, anon;
grant execute on function public.revise_purchase(bigint, integer, jsonb, boolean) to authenticated, service_role;
