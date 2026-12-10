-- Supplier bills → stock in. Owner only.
-- purchases + purchase_items record each supplier bill; record_purchase() adds stock atomically,
-- logs stock_movements ('purchase'), optionally updates cost_price, and learns supplier codes.

create table if not exists public.purchases (
  id bigint primary key generated always as identity,
  supplier_name text not null,
  supplier_norm text not null,               -- lower/trimmed, for duplicate checks + code memory
  invoice_no text,
  invoice_date date,
  bill_total numeric(12,2),                  -- total printed on the bill (for the mismatch check)
  total numeric(12,2) not null,              -- sum of saved lines
  source text not null check (source in ('scan', 'manual')),
  file_paths text[] not null default '{}',   -- photos / PDF in storage bucket supplier-bills
  model_used text,
  updated_cost boolean not null default false,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists purchases_created on public.purchases (created_at desc);
create index if not exists purchases_invoice on public.purchases (supplier_norm, lower(invoice_no));

create table if not exists public.purchase_items (
  id bigint primary key generated always as identity,
  purchase_id bigint not null references public.purchases(id) on delete cascade,
  item_id bigint not null references public.items(id),
  description text not null,                 -- snapshot
  qty integer not null check (qty > 0),
  rate numeric(10,2),
  line_total numeric(12,2),
  supplier_code text,                        -- part no / text as printed on the supplier bill
  source text not null check (source in ('ai_correct', 'ai_edited', 'manual'))
);
create index if not exists purchase_items_purchase on public.purchase_items (purchase_id);
create index if not exists purchase_items_item on public.purchase_items (item_id);

-- "What this supplier calls it" → our item. Learned from saved bills.
create table if not exists public.supplier_item_codes (
  id bigint primary key generated always as identity,
  supplier_norm text not null,
  code_key text not null,                    -- normalized part no or description as printed
  item_id bigint not null references public.items(id),
  confirmations integer not null default 1,
  last_used_at timestamptz not null default now(),
  unique (supplier_norm, code_key, item_id)
);
create index if not exists supplier_item_codes_item on public.supplier_item_codes (item_id);

alter table public.purchases enable row level security;
alter table public.purchase_items enable row level security;
alter table public.supplier_item_codes enable row level security;

drop policy if exists purchases_owner_read on public.purchases;
drop policy if exists purchase_items_owner_read on public.purchase_items;
drop policy if exists supplier_codes_owner_read on public.supplier_item_codes;
create policy purchases_owner_read on public.purchases for select to authenticated using ((select public.is_owner()));
create policy purchase_items_owner_read on public.purchase_items for select to authenticated using ((select public.is_owner()));
create policy supplier_codes_owner_read on public.supplier_item_codes for select to authenticated using ((select public.is_owner()));

grant select on public.purchases, public.purchase_items, public.supplier_item_codes to authenticated;
grant all on public.purchases, public.purchase_items, public.supplier_item_codes to service_role;

-- payload: { supplier_name, invoice_no?, invoice_date? (YYYY-MM-DD), bill_total?, source: 'scan'|'manual',
--            file_paths?: [], model_used?, update_cost: bool, allow_duplicate?: bool,
--            lines: [{ item_id, qty, rate?, supplier_code?, code_key?, source }] }
create or replace function public.record_purchase(payload jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_line jsonb;
  v_item public.items%rowtype;
  v_qty integer;
  v_rate numeric(10,2);
  v_total numeric(12,2) := 0;
  v_supplier text := trim(coalesce(payload->>'supplier_name', ''));
  v_norm text := lower(regexp_replace(trim(coalesce(payload->>'supplier_name', '')), '\s+', ' ', 'g'));
  v_invoice text := nullif(trim(coalesce(payload->>'invoice_no', '')), '');
  v_update_cost boolean := coalesce((payload->>'update_cost')::boolean, false);
begin
  if not public.is_owner() then raise exception 'owner only'; end if;
  if v_supplier = '' then raise exception 'supplier name is required'; end if;
  if jsonb_array_length(coalesce(payload->'lines', '[]'::jsonb)) = 0 then raise exception 'no items to add'; end if;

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
    select * into v_item from public.items where id = (v_line->>'item_id')::bigint for update;
    if not found then raise exception 'item % not found', v_line->>'item_id'; end if;
    v_rate := nullif(v_line->>'rate', '')::numeric;
    if v_rate is not null and v_rate < 0 then raise exception 'rate cannot be negative'; end if;

    insert into public.purchase_items (purchase_id, item_id, description, qty, rate, line_total, supplier_code, source)
    values (v_id, v_item.id, v_item.brand || ' ' || v_item.description, v_qty, v_rate, v_rate * v_qty,
            nullif(v_line->>'supplier_code', ''), coalesce(v_line->>'source', 'manual'));
    v_total := v_total + coalesce(v_rate * v_qty, 0);

    update public.items
      set qty = qty + v_qty,
          cost_price = case when v_update_cost and v_rate is not null and v_rate > 0 then v_rate else cost_price end,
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

revoke execute on function public.record_purchase(jsonb) from public, anon;
grant execute on function public.record_purchase(jsonb) to authenticated, service_role;

-- Private bucket for supplier bill photos / PDFs (uploads via server-issued signed URLs).
insert into storage.buckets (id, name, public) values ('supplier-bills', 'supplier-bills', false)
on conflict (id) do nothing;
