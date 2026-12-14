-- MRP is the only selling price. Customer price and mechanic price are removed.
--  * Bills are charged at MRP (less any per-line discount the owner types).
--  * Old customer / mechanic prices are kept in items_price_backup (nothing is lost).
--  * MRP is required for every item.

-- 1. Backup the old prices.
create table if not exists public.items_price_backup (
  item_id bigint primary key,
  customer_price numeric(10,2),
  mechanic_price numeric(10,2),
  saved_at timestamptz not null default now()
);
alter table public.items_price_backup enable row level security; -- no policies: only the server / SQL editor can read it
grant all on public.items_price_backup to service_role;
insert into public.items_price_backup (item_id, customer_price, mechanic_price)
select id, customer_price, mechanic_price from public.items
on conflict (item_id) do nothing;

-- 2. MRP is required.
update public.items set mrp = customer_price where mrp is null or mrp <= 0;
alter table public.items alter column mrp set not null;
alter table public.items drop constraint if exists items_mrp_not_negative;
alter table public.items add constraint items_mrp_not_negative check (mrp >= 0);

-- 3. Every function now uses MRP.
drop function if exists public.search_items(text, integer);
create or replace function public.search_items(q text, lim integer default 20)
returns table (id bigint, brand text, part_number text, vehicle_models text[], description text,
               mrp numeric, qty integer, min_qty integer, score real)
language sql stable security definer set search_path = public as $$
  select i.id, i.brand, i.part_number, i.vehicle_models, i.description, i.mrp, i.qty, i.min_qty,
         greatest(word_similarity(lower(q), i.search_text),
                  similarity(lower(q), i.search_text)) as score
  from public.items i
  where public.is_member() and i.active
    and (q is null or q = '' or lower(q) <% i.search_text or i.search_text ilike '%' || lower(q) || '%')
  order by score desc, i.brand, i.description
  limit lim;
$$;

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
  if v_key is null and v_received < v_grand then
    raise exception 'To leave an amount unpaid, enter the customer name or phone';
  end if;

  update public.bills set
    items_total = v_items, total = v_grand, received = v_received, round_off = v_round,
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

create or replace function public.bulk_update_stock(p_changes jsonb, p_note text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  c jsonb;
  v_item public.items%rowtype;
  v_delta integer;
  v_reason text;
  v_changed integer := 0;
  v_touched boolean;
begin
  if not public.is_owner() then raise exception 'owner only'; end if;
  if jsonb_typeof(p_changes) <> 'array' then raise exception 'changes must be a list'; end if;
  if jsonb_array_length(p_changes) > 2000 then raise exception 'too many changes in one save (max 2000)'; end if;

  for c in select * from jsonb_array_elements(p_changes) loop
    select * into v_item from public.items where id = (c->>'item_id')::bigint for update;
    if not found then raise exception 'item % not found', c->>'item_id'; end if;
    if c ? 'set_qty' and c ? 'add_qty' then
      raise exception 'item %: use either counted qty or received qty, not both', v_item.id;
    end if;

    v_delta := 0;
    v_touched := false;
    if c ? 'set_qty' then
      if (c->>'set_qty')::integer < 0 then raise exception 'item %: qty cannot be negative', v_item.id; end if;
      v_delta := (c->>'set_qty')::integer - v_item.qty;
      v_reason := 'adjust';
    elsif c ? 'add_qty' then
      if (c->>'add_qty')::integer <= 0 then raise exception 'item %: received qty must be more than 0', v_item.id; end if;
      v_delta := (c->>'add_qty')::integer;
      v_reason := 'purchase';
    end if;

    if v_delta <> 0 then
      update public.items set qty = qty + v_delta, updated_at = now() where id = v_item.id;
      insert into public.stock_movements (item_id, delta, reason, note, by_user)
      values (v_item.id, v_delta, v_reason, coalesce(p_note, 'bulk edit'), auth.uid());
      v_touched := true;
    end if;

    if c ? 'min_qty' and (c->>'min_qty')::integer is distinct from v_item.min_qty then
      if (c->>'min_qty')::integer < 0 then raise exception 'item %: min qty cannot be negative', v_item.id; end if;
      update public.items set min_qty = (c->>'min_qty')::integer, updated_at = now() where id = v_item.id;
      v_touched := true;
    end if;

    if c ? 'mrp' and (c->>'mrp')::numeric is distinct from v_item.mrp then
      if (c->>'mrp')::numeric < 0 then raise exception 'item %: price cannot be negative', v_item.id; end if;
      update public.items set mrp = (c->>'mrp')::numeric, updated_at = now() where id = v_item.id;
      v_touched := true;
    end if;

    if v_touched then v_changed := v_changed + 1; end if;
  end loop;
  return v_changed;
end $$;

create or replace function public.owner_save_item(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_models text[];
  v_open integer := coalesce(nullif(p->>'opening_qty', '')::integer, 0);
begin
  if not public.is_owner() then raise exception 'owner only'; end if;
  if coalesce(trim(p->>'brand'), '') = '' then raise exception 'brand is required'; end if;
  if coalesce(trim(p->>'description'), '') = '' then raise exception 'description is required'; end if;
  if nullif(p->>'mrp', '') is null or (p->>'mrp')::numeric < 0 then
    raise exception 'MRP is required and cannot be negative';
  end if;
  if coalesce((p->>'min_qty')::integer, 0) < 0 then raise exception 'min qty cannot be negative'; end if;
  if v_open < 0 then raise exception 'opening qty cannot be negative'; end if;
  v_models := coalesce(array(select jsonb_array_elements_text(p->'vehicle_models')), '{}');
  if cardinality(v_models) = 0 then v_models := '{ALL}'; end if;

  if v_id is null then
    -- Imports insert explicit ids; keep the id sequence ahead of them so a new item never collides.
    perform setval(pg_get_serial_sequence('public.items', 'id'),
                   greatest((select coalesce(max(id), 0) from public.items), 1));
    insert into public.items (brand, brand_norm, part_number, vehicle_models, description, description_norm, category,
      keywords, mrp, discount_pct, cost_price, qty, min_qty, rack_location, active)
    values (trim(p->>'brand'), coalesce(p->>'brand_norm', lower(trim(p->>'brand'))), nullif(trim(p->>'part_number'), ''),
      v_models, trim(p->>'description'), coalesce(p->>'description_norm', lower(trim(p->>'description'))),
      nullif(p->>'category', ''), coalesce(p->>'keywords', ''),
      (p->>'mrp')::numeric, nullif(p->>'discount_pct', '')::numeric, nullif(p->>'cost_price', '')::numeric,
      0, coalesce(nullif(p->>'min_qty', '')::integer, 2), nullif(trim(p->>'rack_location'), ''),
      coalesce((p->>'active')::boolean, true))
    returning id into v_id;
    if v_open > 0 then
      update public.items set qty = v_open where id = v_id;
      insert into public.stock_movements (item_id, delta, reason, note, by_user)
      values (v_id, v_open, 'purchase', 'opening stock (new item)', auth.uid());
    end if;
  else
    update public.items set
      brand = trim(p->>'brand'),
      brand_norm = coalesce(p->>'brand_norm', lower(trim(p->>'brand'))),
      part_number = nullif(trim(p->>'part_number'), ''),
      vehicle_models = v_models,
      description = trim(p->>'description'),
      description_norm = coalesce(p->>'description_norm', lower(trim(p->>'description'))),
      category = nullif(p->>'category', ''),
      keywords = coalesce(p->>'keywords', ''),
      mrp = (p->>'mrp')::numeric,
      discount_pct = nullif(p->>'discount_pct', '')::numeric,
      cost_price = nullif(p->>'cost_price', '')::numeric,
      min_qty = coalesce(nullif(p->>'min_qty', '')::integer, min_qty),
      rack_location = nullif(trim(p->>'rack_location'), ''),
      active = coalesce((p->>'active')::boolean, active),
      updated_at = now()
    where id = v_id;
    if not found then raise exception 'item % not found', v_id; end if;
  end if;
  return v_id;
end $$;

create or replace function public.apply_item_changes(p_ops jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  o jsonb;
  f jsonb;
  v_id bigint;
  v_cur public.items%rowtype;
  v_qty integer;
  v_created integer := 0;
  v_updated integer := 0;
  v_added integer := 0;
  v_note text := coalesce(nullif(trim(p_note), ''), 'excel import');
begin
  if not public.is_owner() then raise exception 'owner only'; end if;
  if jsonb_typeof(p_ops) <> 'array' then raise exception 'changes must be a list'; end if;
  if jsonb_array_length(p_ops) > 5000 then raise exception 'too many rows in one file (max 5000)'; end if;

  for o in select * from jsonb_array_elements(p_ops) loop
    f := coalesce(o->'fields', '{}'::jsonb);

    -- shared validation of provided numeric fields
    if (f ? 'cost_price' and (f->>'cost_price')::numeric < 0) or (f ? 'mrp' and (f->>'mrp')::numeric < 0)
       or (f ? 'min_qty' and (f->>'min_qty')::integer < 0) then
      raise exception 'prices and min qty cannot be negative';
    end if;

    if o->>'op' = 'create' then
      if coalesce(trim(f->>'brand'), '') = '' or coalesce(trim(f->>'description'), '') = '' then
        raise exception 'new items need a company and a part name';
      end if;
      if nullif(f->>'mrp', '') is null then raise exception 'new item "%" needs an MRP', f->>'description'; end if;
      v_qty := coalesce((o->>'qty')::integer, 0);
      if v_qty < 0 then raise exception 'quantity cannot be negative'; end if;
      perform setval(pg_get_serial_sequence('public.items', 'id'), greatest((select coalesce(max(id), 0) from public.items), 1));
      insert into public.items (brand, brand_norm, part_number, vehicle_models, description, description_norm, category, keywords,
        mrp, discount_pct, cost_price, qty, min_qty, rack_location, active)
      values (trim(f->>'brand'), coalesce(f->>'brand_norm', lower(trim(f->>'brand'))), nullif(trim(f->>'part_number'), ''),
        coalesce(nullif(array(select jsonb_array_elements_text(f->'vehicle_models')), '{}'), '{ALL}'),
        trim(f->>'description'), coalesce(f->>'description_norm', lower(trim(f->>'description'))),
        nullif(f->>'category', ''), coalesce(f->>'keywords', ''),
        (f->>'mrp')::numeric, nullif(f->>'discount_pct', '')::numeric, nullif(f->>'cost_price', '')::numeric,
        v_qty, coalesce(nullif(f->>'min_qty', '')::integer, 2), nullif(trim(f->>'rack_location'), ''),
        coalesce((f->>'active')::boolean, true))
      returning id into v_id;
      if v_qty > 0 then
        insert into public.stock_movements (item_id, delta, reason, note, by_user) values (v_id, v_qty, 'purchase', v_note || ' (new item)', auth.uid());
      end if;
      v_created := v_created + 1;

    elsif o->>'op' in ('update', 'add') then
      select * into v_cur from public.items where id = (o->>'id')::bigint for update;
      if not found then raise exception 'item % not found', o->>'id'; end if;

      if f <> '{}'::jsonb then
        update public.items set
          brand          = case when f ? 'brand' then trim(f->>'brand') else brand end,
          brand_norm     = case when f ? 'brand' then coalesce(f->>'brand_norm', lower(trim(f->>'brand'))) else brand_norm end,
          part_number    = case when f ? 'part_number' then nullif(trim(f->>'part_number'), '') else part_number end,
          vehicle_models = case when f ? 'vehicle_models'
                             then coalesce(nullif(array(select jsonb_array_elements_text(f->'vehicle_models')), '{}'), '{ALL}')
                             else vehicle_models end,
          description    = case when f ? 'description' then trim(f->>'description') else description end,
          description_norm = case when f ? 'description' then coalesce(f->>'description_norm', lower(trim(f->>'description'))) else description_norm end,
          category       = case when f ? 'category' then nullif(f->>'category', '') else category end,
          keywords       = case when f ? 'keywords' then coalesce(f->>'keywords', '') else keywords end,
          mrp            = case when f ? 'mrp' then coalesce(nullif(f->>'mrp', '')::numeric, mrp) else mrp end,
          discount_pct   = case when f ? 'discount_pct' then nullif(f->>'discount_pct', '')::numeric else discount_pct end,
          cost_price     = case when f ? 'cost_price' then nullif(f->>'cost_price', '')::numeric else cost_price end,
          min_qty        = case when f ? 'min_qty' then (f->>'min_qty')::integer else min_qty end,
          rack_location  = case when f ? 'rack_location' then nullif(trim(f->>'rack_location'), '') else rack_location end,
          active         = case when f ? 'active' then (f->>'active')::boolean else active end,
          updated_at = now()
        where id = v_cur.id;
        v_updated := v_updated + 1;
      end if;

      if o->>'op' = 'update' and o ? 'set_qty' then
        v_qty := (o->>'set_qty')::integer;
        if v_qty < 0 then raise exception 'quantity cannot be negative (item %)', v_cur.id; end if;
        if v_qty <> v_cur.qty then
          update public.items set qty = v_qty, updated_at = now() where id = v_cur.id;
          insert into public.stock_movements (item_id, delta, reason, note, by_user)
          values (v_cur.id, v_qty - v_cur.qty, 'adjust', v_note, auth.uid());
          if f = '{}'::jsonb then v_updated := v_updated + 1; end if;
        end if;
      elsif o->>'op' = 'add' then
        v_qty := coalesce((o->>'add_qty')::integer, 0);
        if v_qty <= 0 then raise exception 'quantity to add must be more than 0 (item %)', v_cur.id; end if;
        update public.items set qty = qty + v_qty, active = true, updated_at = now() where id = v_cur.id;
        insert into public.stock_movements (item_id, delta, reason, note, by_user)
        values (v_cur.id, v_qty, 'purchase', v_note, auth.uid());
        v_added := v_added + 1;
      end if;
    else
      raise exception 'unknown change type %', o->>'op';
    end if;
  end loop;

  return jsonb_build_object('created', v_created, 'updated', v_updated, 'added', v_added);
end $$;

create or replace function public.dashboard(p_window_days integer default 30, p_slow_min_sales integer default 5)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_owner() then raise exception 'owner only'; end if;
  with sales as (
    select item_id, sum(-delta)::numeric as sold_window
    from public.stock_movements
    where reason = 'sale' and created_at >= now() - make_interval(days => p_window_days)
    group by item_id
  ), sales90 as (
    select item_id, sum(-delta) as sold90, max(created_at) as last_sale
    from public.stock_movements where reason = 'sale' group by item_id
  ), stat as (
    select i.id, i.brand, i.description, i.vehicle_models, i.qty, i.min_qty, i.mrp, i.cost_price,
           coalesce(s.sold_window, 0) as sold_window,
           coalesce(s.sold_window, 0) / p_window_days as per_day,
           s90.last_sale,
           coalesce((select sum(-m.delta) from public.stock_movements m
                     where m.item_id = i.id and m.reason = 'sale' and m.created_at >= now() - interval '90 days'), 0) as sold_90d
    from public.items i
    left join sales s on s.item_id = i.id
    left join sales90 s90 on s90.item_id = i.id
    where i.active
  )
  select jsonb_build_object(
    'today', (select jsonb_build_object('bills', count(*), 'total', coalesce(sum(total), 0))
              from public.bills where created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'),
    'stock_value_cost', (select coalesce(sum(qty * coalesce(cost_price, 0)), 0) from public.items where active),
    'stock_value_retail', (select coalesce(sum(qty * mrp), 0) from public.items where active),
    'out_of_stock', (select coalesce(jsonb_agg(to_jsonb(x) order by x.sold_window desc, x.brand), '[]')
                     from (select id, brand, description, vehicle_models, qty, min_qty, sold_window from stat where qty <= 0) x),
    'below_min', (select coalesce(jsonb_agg(to_jsonb(x) order by x.qty, x.brand), '[]')
                  from (select id, brand, description, vehicle_models, qty, min_qty, sold_window
                        from stat where qty > 0 and qty < min_qty) x),
    'runs_out_soon', (select coalesce(jsonb_agg(to_jsonb(x) order by x.days_cover), '[]')
                      from (select id, brand, description, qty, sold_window,
                                   round(qty / nullif(per_day, 0), 1) as days_cover
                            from stat where qty > 0 and sold_90d >= p_slow_min_sales and per_day > 0
                              and qty / per_day <= 14) x),
    'top_movers', (select coalesce(jsonb_agg(to_jsonb(x) order by x.sold_window desc), '[]')
                   from (select id, brand, description, qty, sold_window from stat
                         where sold_window > 0 order by sold_window desc limit 15) x),
    'dead_stock', (select coalesce(jsonb_agg(to_jsonb(x) order by x.value_cost desc), '[]')
                   from (select id, brand, description, qty, last_sale,
                                qty * coalesce(cost_price, mrp) as value_cost
                         from stat where qty > 0 and (last_sale is null or last_sale < now() - interval '90 days')
                         order by value_cost desc limit 30) x),
    'lost_sales', (select coalesce(jsonb_agg(to_jsonb(x) order by x.times desc), '[]')
                   from (select coalesce(i.brand || ' ' || i.description, l.mention) as label, l.reason, count(*) as times,
                                max(l.created_at) as last_at
                         from public.lost_sales l left join public.items i on i.id = l.item_id
                         where l.created_at >= now() - interval '30 days'
                         group by 1, 2 order by times desc limit 30) x)
  ) into v
  from (select 1) one;
  return v;
end $$;

-- 4. Remove the old columns (backed up above).
alter table public.items drop column if exists customer_price;
alter table public.items drop column if exists mechanic_price;

grant execute on function public.search_items(text, integer) to authenticated, service_role;
revoke execute on function public.search_items(text, integer) from public, anon;
revoke execute on function public.submit_bill(jsonb) from public, anon;
grant execute on function public.submit_bill(jsonb) to authenticated, service_role;
revoke execute on function public.bulk_update_stock(jsonb, text) from public, anon;
grant execute on function public.bulk_update_stock(jsonb, text) to authenticated, service_role;
revoke execute on function public.owner_save_item(jsonb) from public, anon;
grant execute on function public.owner_save_item(jsonb) to authenticated, service_role;
revoke execute on function public.apply_item_changes(jsonb, text) from public, anon;
grant execute on function public.apply_item_changes(jsonb, text) to authenticated, service_role;
revoke execute on function public.dashboard(integer, integer) from public, anon;
grant execute on function public.dashboard(integer, integer) to authenticated, service_role;
