-- Printed bill + customer balance (udhaar) carried from bill to bill.
--  * bills: customer_address; items_total, pkg_fwd, scheme (owner only) → total; previous_balance, received, balance_after
--  * customer is recognised by phone (or by name when there is no phone) → customer_key
--  * bill_items: part_number + mrp snapshot (old bills print the same after prices/part numbers change)

alter table public.bills add column if not exists customer_address text;
alter table public.bills add column if not exists customer_key text;
alter table public.bills add column if not exists items_total numeric(12,2);
alter table public.bills add column if not exists pkg_fwd numeric(10,2) not null default 0;
alter table public.bills add column if not exists scheme numeric(10,2) not null default 0;
alter table public.bills add column if not exists previous_balance numeric(12,2) not null default 0;
alter table public.bills add column if not exists received numeric(12,2);
alter table public.bills add column if not exists balance_after numeric(12,2);
create index if not exists bills_customer_key on public.bills (customer_key, id desc);

-- Bill number (counts up automatically; can be typed) and bill date (defaults to today, India time).
alter table public.bills add column if not exists bill_no bigint;
alter table public.bills add column if not exists bill_date date;
update public.bills set bill_no = id where bill_no is null;
update public.bills set bill_date = (created_at at time zone 'Asia/Kolkata')::date where bill_date is null;
create unique index if not exists bills_bill_no on public.bills (bill_no);

-- Next free bill number (shown on the billing screen).
create or replace function public.next_bill_no() returns bigint
language sql stable security definer set search_path = public as $$
  select case when public.is_member() then coalesce(max(bill_no), 0) + 1 end from public.bills;
$$;

alter table public.bill_items add column if not exists part_number text;
alter table public.bill_items add column if not exists mrp numeric(10,2);

-- Fill snapshots / balances for bills made before this migration (best effort).
update public.bill_items bi set part_number = i.part_number, mrp = i.mrp
from public.items i where i.id = bi.item_id and bi.part_number is null and bi.mrp is null;
update public.bills set items_total = total where items_total is null;
update public.bills set received = case when payment_mode = 'credit' then 0 else total end where received is null;
update public.bills set balance_after = previous_balance + total - received where balance_after is null;

-- Same customer = same phone digits, or (no phone) same name.
create or replace function public.customer_key(p_name text, p_phone text) returns text
language sql immutable as $$
  select case
    when length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 6
      then 'p:' || right(regexp_replace(p_phone, '\D', '', 'g'), 10)
    when nullif(trim(coalesce(p_name, '')), '') is not null
      then 'n:' || lower(regexp_replace(trim(p_name), '\s+', ' ', 'g'))
    else null end;
$$;
update public.bills set customer_key = public.customer_key(customer_name, customer_phone) where customer_key is null;

-- Customer's balance right now (for the billing screen).
create or replace function public.customer_balance(p_name text, p_phone text) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select b.balance_after from public.bills b
                   where public.is_member() and b.customer_key = public.customer_key(p_name, p_phone)
                   order by b.id desc limit 1), 0);
$$;

-- submit_bill: 0005 rules (staff can't change prices) + address, pkg/scheme (owner only), receipts and balance.
-- payload adds: customer_address?, pkg_fwd?, scheme?, received? (default: full amount for cash/upi, 0 for credit)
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
  v_scheme numeric(10,2) := 0;
  v_grand numeric(12,2);
  v_received numeric(12,2);
  v_key text := public.customer_key(payload->>'customer_name', payload->>'customer_phone');
  v_prev numeric(12,2) := 0;
begin
  if not public.is_member() then raise exception 'not authorized'; end if;
  if payload->>'payment_mode' not in ('cash','upi','credit') then raise exception 'invalid payment mode'; end if;
  if payload->>'payment_mode' = 'credit' and v_key is null then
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

  -- Previous balance of this customer (last bill's balance). Lock their latest bill so two bills don't race.
  if v_key is not null then
    select b.balance_after into v_prev from public.bills b where b.customer_key = v_key order by b.id desc limit 1 for update;
    v_prev := coalesce(v_prev, 0);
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

  insert into public.bills (session_id, staff_id, customer_name, customer_phone, customer_address, customer_key,
                            payment_mode, total, pkg_fwd, scheme, previous_balance, bill_no, bill_date)
  values (v_session, auth.uid(), nullif(trim(payload->>'customer_name'), ''),
          nullif(trim(payload->>'customer_phone'), ''), nullif(trim(payload->>'customer_address'), ''), v_key,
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
      v_price := coalesce((v_line->>'unit_price')::numeric, v_item.customer_price);
      if v_price < 0 then raise exception 'price cannot be negative'; end if;
      v_rate := coalesce(nullif(v_line->>'rate', '')::numeric, v_item.mrp);
      if v_rate < 0 then raise exception 'rate cannot be negative'; end if;
    else
      v_price := v_item.customer_price;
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

  v_grand := v_items + v_pkg - v_scheme;
  if v_grand < 0 then raise exception 'Scheme discount is more than the bill amount'; end if;
  v_received := coalesce(nullif(payload->>'received', '')::numeric,
                         case when payload->>'payment_mode' = 'credit' then 0 else v_grand end);
  if v_received < 0 then raise exception 'received amount cannot be negative'; end if;
  if v_key is null and v_received < v_grand then
    raise exception 'To leave an amount unpaid, enter the customer name or phone';
  end if;

  update public.bills set
    items_total = v_items, total = v_grand, received = v_received,
    balance_after = v_prev + v_grand - v_received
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

revoke execute on function public.submit_bill(jsonb) from public, anon;
grant execute on function public.submit_bill(jsonb) to authenticated, service_role;
revoke execute on function public.customer_balance(text, text) from public, anon;
grant execute on function public.customer_balance(text, text) to authenticated, service_role;
grant execute on function public.customer_key(text, text) to authenticated, service_role;
revoke execute on function public.next_bill_no() from public, anon;
grant execute on function public.next_bill_no() to authenticated, service_role;
