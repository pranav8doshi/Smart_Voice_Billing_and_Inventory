-- Keep printed prices on each line even when one part appears at two MRPs.
alter table public.purchase_items
  add column part_number text,
  add column mrp numeric(10,2) check (mrp >= 0),
  add column discount_pct numeric(5,2) check (discount_pct between 0 and 100);

-- Extend the owner-only transaction from 0008. Keep privileged writes out of the exposed schema.
create schema if not exists private;
grant usage on schema private to authenticated, service_role;
create or replace function private.record_purchase(payload jsonb, import_catalog boolean) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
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
  if v_supplier = '' then raise exception 'supplier name is required'; end if;
  if jsonb_array_length(coalesce(payload->'lines', '[]'::jsonb)) = 0 then raise exception 'no items to add'; end if;

  -- Serialize duplicate checks and new part lookups across simultaneous uploads.
  perform pg_advisory_xact_lock(hashtext('shop.record_purchase'));
  if v_invoice is not null and not coalesce((payload->>'allow_duplicate')::boolean, false) then
    if exists (select 1 from public.purchases where supplier_norm = v_norm and lower(invoice_no) = lower(v_invoice)) then
      raise exception 'DUPLICATE: bill % from % was already added', v_invoice, v_supplier;
    end if;
  end if;

  insert into public.purchases (supplier_name, supplier_norm, invoice_no, invoice_date, bill_total, total, source,
                                file_paths, model_used, updated_cost, created_by)
  values (v_supplier, v_norm, v_invoice, nullif(payload->>'invoice_date', '')::date,
          nullif(payload->>'bill_total', '')::numeric, 0, coalesce(payload->>'source', 'manual'),
          coalesce(array(select jsonb_array_elements_text(payload->'file_paths')), '{}'),
          nullif(payload->>'model_used', ''), v_update_cost, auth.uid())
  returning id into v_id;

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
      if v_item_id is null then
        v_item_id := public.owner_save_item(jsonb_build_object(
          'brand', coalesce(nullif(trim(v_line->>'brand'), ''), 'Unknown'),
          'part_number', v_part, 'description', v_description, 'description_norm', v_line->>'description_norm',
          'mrp', v_mrp, 'discount_pct', v_discount));
      end if;
    end if;
    select * into v_item from public.items where id = v_item_id for update;
    if not found then raise exception 'item % not found', v_item_id; end if;
    v_rate := nullif(v_line->>'rate', '')::numeric;
    if v_rate is not null and v_rate < 0 then raise exception 'rate cannot be negative'; end if;

    insert into public.purchase_items (purchase_id, item_id, description, qty, rate, line_total, supplier_code,
                                       source, part_number, mrp, discount_pct)
    values (v_id, v_item.id, coalesce(v_description, v_item.brand || ' ' || v_item.description), v_qty, v_rate, v_rate * v_qty,
            nullif(v_line->>'supplier_code', ''), coalesce(v_line->>'source', 'manual'), v_part, v_mrp, v_discount);
    v_total := v_total + coalesce(v_rate * v_qty, 0);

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

    if coalesce(v_line->>'code_key', '') <> '' then
      insert into public.supplier_item_codes (supplier_norm, code_key, item_id)
      values (v_norm, v_line->>'code_key', v_item.id)
      on conflict (supplier_norm, code_key, item_id) do update
        set confirmations = public.supplier_item_codes.confirmations + 1, last_used_at = now();
    end if;
  end loop;

  update public.purchases set total = v_total where id = v_id;
  return v_id;
end $$;

revoke execute on function private.record_purchase(jsonb, boolean) from public, anon;
grant execute on function private.record_purchase(jsonb, boolean) to authenticated, service_role;

-- A distinct argument for catalog updates prevents an older database from
-- silently accepting scanned stock without applying the new prices.
drop function public.record_purchase(jsonb);
create function public.record_purchase(payload jsonb, import_catalog boolean default false) returns bigint
language sql security invoker set search_path = '' as $$
  select private.record_purchase(payload, import_catalog);
$$;
revoke execute on function public.record_purchase(jsonb, boolean) from public, anon;
grant execute on function public.record_purchase(jsonb, boolean) to authenticated, service_role;
