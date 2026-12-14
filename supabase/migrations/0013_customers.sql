-- Customer directory + running previous balance + link to bills.
--  * customers: id, customer_key, name, phone, address (optional), balance, created_at, updated_at
--  * bills: customer_id FK to public.customers
--  * submit_bill: reads previous balance from customers (or bills fallback), updates/creates customer & balance
--  * customer_balance: reads balance from customers first

create table if not exists public.customers (
  id bigint primary key generated always as identity,
  customer_key text unique,
  name text not null,
  phone text,
  address text,
  balance numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists customers_name_trgm on public.customers using gin (name gin_trgm_ops);
create index if not exists customers_phone_trgm on public.customers using gin (phone gin_trgm_ops);
create index if not exists customers_updated on public.customers (updated_at desc);

alter table public.bills add column if not exists customer_id bigint references public.customers(id) on delete set null;
create index if not exists bills_customer_id on public.bills (customer_id);

-- Backfill customers from existing bills (latest name/phone/address/balance_after per customer_key).
insert into public.customers (customer_key, name, phone, address, balance, created_at, updated_at)
select distinct on (b.customer_key)
  b.customer_key,
  coalesce(nullif(trim(b.customer_name), ''), nullif(trim(b.customer_phone), ''), 'Customer'),
  (select nullif(trim(b2.customer_phone), '') from public.bills b2 where b2.customer_key = b.customer_key and nullif(trim(b2.customer_phone), '') is not null order by b2.id desc limit 1),
  (select nullif(trim(b2.customer_address), '') from public.bills b2 where b2.customer_key = b.customer_key and nullif(trim(b2.customer_address), '') is not null order by b2.id desc limit 1),
  coalesce(b.balance_after, 0),
  (select min(b2.created_at) from public.bills b2 where b2.customer_key = b.customer_key),
  b.created_at
from public.bills b
where b.customer_key is not null
order by b.customer_key, b.id desc
on conflict (customer_key) do nothing;

update public.bills b
set customer_id = c.id
from public.customers c
where b.customer_key = c.customer_key and b.customer_id is null;

-- RLS & grants
alter table public.customers enable row level security;
revoke all on public.customers from anon;
grant select, insert, update on public.customers to authenticated;
grant all on public.customers to service_role;
grant usage, select on sequence public.customers_id_seq to authenticated, service_role;

drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated
  using ((select public.is_member()));

drop policy if exists customers_insert on public.customers;
create policy customers_insert on public.customers for insert to authenticated
  with check ((select public.is_member()));

drop policy if exists customers_update on public.customers;
create policy customers_update on public.customers for update to authenticated
  using ((select public.is_member())) with check ((select public.is_member()));

-- Customer's balance right now (reads from customers table, falling back to bills).
create or replace function public.customer_balance(p_name text, p_phone text) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select c.balance from public.customers c
     where public.is_member() and c.customer_key = public.customer_key(p_name, p_phone)
     limit 1),
    (select b.balance_after from public.bills b
     where public.is_member() and b.customer_key = public.customer_key(p_name, p_phone)
     order by b.id desc limit 1),
    0
  );
$$;

-- submit_bill: 0012 (MRP only + round_off) + customer table link and running balance persistence.
create or replace function public.submit_bill(payload jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_bill_id bigint;
  v_items numeric(12,2) := 0;
  v_line jsonb;
  v_item public.items%rowtype;
  v_qty integer;
  v_price numeric(10,2);
  v_rate numeric(10,2);
  v_bill_no bigint;
  v_bill_date date;
  v_session uuid := nullif(payload->>'session_id', '')::uuid;
  v_owner boolean := public.is_owner();
  v_pkg numeric(10,2) := 0;
  v_round numeric(10,2) := coalesce(nullif(payload->>'round_off', '')::numeric, 0);
  v_scheme numeric(10,2) := 0;
  v_grand numeric(12,2);
  v_received numeric(12,2);
  v_cust_name text := nullif(trim(payload->>'customer_name'), '');
  v_cust_phone text := nullif(trim(payload->>'customer_phone'), '');
  v_cust_addr text := nullif(trim(payload->>'customer_address'), '');
  v_key text := public.customer_key(v_cust_name, v_cust_phone);
  v_cust_id bigint := nullif(payload->>'customer_id', '')::bigint;
  v_cust public.customers%rowtype;
  v_prev numeric(12,2) := 0;
  v_new_balance numeric(12,2);
begin
  if not public.is_member() then raise exception 'not authorized'; end if;
  if payload->>'payment_mode' not in ('cash','upi','credit') then raise exception 'invalid payment mode'; end if;
  if payload->>'payment_mode' = 'credit' and v_key is null and v_cust_id is null then
    raise exception 'credit bills need a customer name or phone';
  end if;
  if jsonb_array_length(coalesce(payload->'lines', '[]'::jsonb)) = 0 then raise exception 'bill has no items'; end if;

  if v_session is not null then
    perform 1 from public.recording_sessions s
      where s.id = v_session and s.status = 'review' and (s.staff_id = auth.uid() or v_owner)
      for update;
    if not found then raise exception 'session not found or already submitted'; end if;
  end if;

  -- Charges / scheme discount: owner only (staff values are ignored, like prices).
  if v_owner then
    v_pkg := coalesce(nullif(payload->>'pkg_fwd', '')::numeric, 0);
    v_scheme := coalesce(nullif(payload->>'scheme', '')::numeric, 0);
    if v_pkg < 0 or v_scheme < 0 then raise exception 'Pkg.&Fwd. and Scheme cannot be negative'; end if;
  end if;

  -- Look up and lock the customer row (by id or customer_key) to read previous balance safely.
  if v_cust_id is not null then
    select * into v_cust from public.customers where id = v_cust_id for update;
    if found then
      v_prev := coalesce(v_cust.balance, 0);
      v_key := coalesce(v_key, v_cust.customer_key);
    else
      v_cust_id := null;
    end if;
  end if;

  if v_cust_id is null and v_key is not null then
    select * into v_cust from public.customers where customer_key = v_key for update;
    if found then
      v_cust_id := v_cust.id;
      v_prev := coalesce(v_cust.balance, 0);
    else
      select b.balance_after into v_prev from public.bills b where b.customer_key = v_key order by b.id desc limit 1 for update;
      v_prev := coalesce(v_prev, 0);
    end if;
  end if;

  -- The owner may type the previous balance (e.g. old udhaar from the paper book). Staff always get the computed one.
  if v_owner and nullif(payload->>'previous_balance', '') is not null then
    v_prev := (payload->>'previous_balance')::numeric;
  end if;

  -- Bill number: typed one (must be unused), else the next number. The lock stops two counters handing out the same number.
  perform pg_advisory_xact_lock(hashtext('bills.bill_no'));
  v_bill_no := nullif(payload->>'bill_no', '')::bigint;
  if v_bill_no is not null then
    if v_bill_no <= 0 then raise exception 'bill number must be more than 0'; end if;
    if exists (select 1 from public.bills where bill_no = v_bill_no) then
      raise exception 'Bill number % is already used', v_bill_no;
    end if;
  else
    select coalesce(max(bill_no), 0) + 1 into v_bill_no from public.bills;
  end if;
  v_bill_date := coalesce(nullif(payload->>'bill_date', '')::date, (now() at time zone 'Asia/Kolkata')::date);

  insert into public.bills (session_id, staff_id, customer_id, customer_name, customer_phone, customer_address, customer_key,
                            payment_mode, total, pkg_fwd, scheme, previous_balance, bill_no, bill_date)
  values (v_session, auth.uid(), v_cust_id, v_cust_name, v_cust_phone, v_cust_addr, v_key,
          payload->>'payment_mode', 0, v_pkg, v_scheme, v_prev, v_bill_no, v_bill_date)
  returning id into v_bill_id;

  for v_line in select * from jsonb_array_elements(payload->'lines') loop
    v_qty := (v_line->>'qty')::integer;
    if v_qty is null or v_qty <= 0 then raise exception 'invalid qty'; end if;
    select * into v_item from public.items where id = (v_line->>'item_id')::bigint and active for update;
    if not found then raise exception 'item % not found', v_line->>'item_id'; end if;
    if v_item.qty < v_qty then
      raise exception 'insufficient stock for % (% %): have %, need %',
        v_item.id, v_item.brand, v_item.description, v_item.qty, v_qty;
    end if;
    -- Only the owner may change a price on the bill; staff bills always use the catalog price.
    -- The owner may also set the line's rate (printed in the MRP column; discount is shown against it).
    if v_owner then
      v_price := coalesce((v_line->>'unit_price')::numeric, v_item.mrp);
      if v_price < 0 then raise exception 'price cannot be negative'; end if;
      v_rate := coalesce(nullif(v_line->>'rate', '')::numeric, v_item.mrp);
      if v_rate < 0 then raise exception 'rate cannot be negative'; end if;
    else
      v_price := v_item.mrp;
      v_rate := v_item.mrp;
    end if;

    insert into public.bill_items (bill_id, item_id, description, part_number, mrp, qty, unit_price, line_total, source, heard_text)
    values (v_bill_id, v_item.id, v_item.brand || ' ' || v_item.description, v_item.part_number, v_rate,
            v_qty, v_price, v_price * v_qty, coalesce(v_line->>'source', 'manual'), nullif(v_line->>'heard_text', ''));
    v_items := v_items + v_price * v_qty;

    update public.items set qty = qty - v_qty, updated_at = now() where id = v_item.id;
    insert into public.stock_movements (item_id, delta, reason, ref_id, by_user)
    values (v_item.id, -v_qty, 'sale', v_bill_id::text, auth.uid());

    -- alias learning: heard phrase → chosen item
    if coalesce(v_line->>'heard_key', '') <> '' then
      insert into public.item_aliases (phrase_key, phrase, item_id)
      values (v_line->>'heard_key', coalesce(v_line->>'heard_text', v_line->>'heard_key'), v_item.id)
      on conflict (phrase_key, item_id) do update
        set confirmations = public.item_aliases.confirmations + 1, last_used_at = now();
    end if;
  end loop;

  -- Round off (e.g. -0.23): anyone may round by up to ±1 rupee; the owner may round by any amount.
  if not v_owner and abs(v_round) > 1 then raise exception 'Round off can be at most 1 rupee'; end if;
  v_grand := v_items + v_pkg - v_scheme + v_round;
  if v_grand < 0 then raise exception 'Scheme discount is more than the bill amount'; end if;
  v_received := coalesce(nullif(payload->>'received', '')::numeric,
                         case when payload->>'payment_mode' = 'credit' then 0 else v_grand end);
  if v_received < 0 then raise exception 'received amount cannot be negative'; end if;
  if v_cust_id is null and v_key is null and v_received < v_grand then
    raise exception 'To leave an amount unpaid, enter the customer name or phone';
  end if;

  v_new_balance := v_prev + v_grand - v_received;

  if v_cust_id is not null then
    update public.customers set
      name = coalesce(v_cust_name, name),
      phone = coalesce(v_cust_phone, phone),
      address = coalesce(v_cust_addr, address),
      customer_key = case
        when v_key is not null and not exists (select 1 from public.customers c2 where c2.customer_key = v_key and c2.id <> v_cust_id)
          then v_key
        else customer_key
      end,
      balance = v_new_balance,
      updated_at = now()
    where id = v_cust_id;
  elsif v_key is not null then
    insert into public.customers (customer_key, name, phone, address, balance)
    values (v_key, coalesce(v_cust_name, v_cust_phone, 'Customer'), v_cust_phone, v_cust_addr, v_new_balance)
    on conflict (customer_key) do update set
      name = coalesce(nullif(excluded.name, ''), public.customers.name),
      phone = coalesce(excluded.phone, public.customers.phone),
      address = coalesce(excluded.address, public.customers.address),
      balance = excluded.balance,
      updated_at = now()
    returning id into v_cust_id;
  end if;

  update public.bills set
    customer_id = v_cust_id,
    items_total = v_items, total = v_grand, received = v_received, round_off = v_round,
    balance_after = v_new_balance
  where id = v_bill_id;

  insert into public.lost_sales (session_id, mention, item_id, reason)
  select v_session, l->>'mention', nullif(l->>'item_id', '')::bigint, l->>'reason'
  from jsonb_array_elements(coalesce(payload->'lost', '[]'::jsonb)) l
  where l->>'reason' in ('out_of_stock', 'not_carried') and coalesce(l->>'mention', '') <> '';

  if v_session is not null then
    update public.recording_sessions set status = 'submitted' where id = v_session;
  end if;
  return v_bill_id;
end $$;
