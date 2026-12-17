-- Compare only after normalizing whitespace and case. Mobile remains the unique key.
create or replace function public.billing_name(value text) returns text
language sql immutable set search_path = '' as $$
  select nullif(lower(trim(regexp_replace(value, '\s+', ' ', 'g'))), '');
$$;
revoke execute on function public.billing_name(text) from public, anon, authenticated;

create or replace function public.customer_balance(p_name text, p_phone text) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select c.balance from public.customers c
    where public.is_member() and c.customer_key = public.customer_key(null, p_phone)
      and public.billing_name(c.name) = public.billing_name(p_name)), 0);
$$;

-- Keep the existing invoice, inventory and voice-session transaction from 0013.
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
    raise exception 'Credit bills need a customer name and 10-digit mobile number';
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

  -- Serialize first purchases too, before reading the balance for a new mobile.
  perform pg_advisory_xact_lock(hashtext('bills.bill_no'));
  if v_cust_id is not null or v_key is not null then
    if v_cust_phone is null or v_key not like 'p:%' then
      raise exception 'Enter a valid 10-digit customer mobile number';
    end if;
    select * into v_cust from public.customers where customer_key = v_key for update;
    if v_cust_id is not null and v_cust_id is distinct from v_cust.id then
      raise exception 'Customer changed. Select the customer again.';
    end if;
    if v_cust.id is not null then
      if public.billing_name(v_cust.name) is distinct from public.billing_name(v_cust_name) then
        raise exception 'Name does not match the saved mobile. Confirm the customer.';
      end if;
      v_cust_id := v_cust.id;
      v_cust_name := v_cust.name;
      v_prev := v_cust.balance;
    end if;
  end if;

  -- The owner may type the previous balance (e.g. old udhaar from the paper book). Staff always get the computed one.
  if v_owner and nullif(payload->>'previous_balance', '') is not null then
    v_prev := (payload->>'previous_balance')::numeric;
  end if;

  -- Bill number: typed one (must be unused), else the next number. The lock stops two counters handing out the same number.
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
  if v_received < 0 or v_received = 'NaN'::numeric
     or nullif(payload->>'received', '')::numeric <> v_received then
    raise exception 'Invalid amount received';
  end if;
  v_new_balance := v_prev + v_grand - v_received;
  if (v_new_balance <> 0 or v_prev <> 0 or payload->>'payment_mode' = 'credit')
     and (public.billing_name(v_cust_name) is null or v_cust_phone is null) then
    raise exception 'Enter customer name and mobile for dues, credit or advances';
  end if;

  if v_cust_id is not null then
    update public.customers set
      address = coalesce(v_cust_addr, address),
      balance = v_new_balance,
      updated_at = now()
    where id = v_cust_id;
  elsif v_key is not null then
    insert into public.customers (customer_key, name, phone, address, balance)
    values (v_key, coalesce(v_cust_name, v_cust_phone, 'Customer'), v_cust_phone, v_cust_addr, v_new_balance)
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
