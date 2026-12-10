-- Excel import (owner): apply a confirmed list of item changes atomically.
-- p_ops: [
--   { "op": "create", "fields": {...all item fields...}, "qty": 5 },            -- new product (+ opening stock)
--   { "op": "update", "id": 18, "fields": {...only changed...}, "set_qty": 7 },  -- edited row from the stock file
--   { "op": "add",    "id": 22, "add_qty": 10, "fields": {...optional...} }      -- stock-in sheet: add quantity
-- ]
-- Quantity changes are logged in stock_movements: create/add → 'purchase', set → 'adjust'.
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
    if (f ? 'customer_price' and (f->>'customer_price')::numeric < 0) or (f ? 'cost_price' and (f->>'cost_price')::numeric < 0)
       or (f ? 'mrp' and (f->>'mrp')::numeric < 0) or (f ? 'mechanic_price' and (f->>'mechanic_price')::numeric < 0)
       or (f ? 'min_qty' and (f->>'min_qty')::integer < 0) then
      raise exception 'prices and min qty cannot be negative';
    end if;

    if o->>'op' = 'create' then
      if coalesce(trim(f->>'brand'), '') = '' or coalesce(trim(f->>'description'), '') = '' then
        raise exception 'new items need a brand and a description';
      end if;
      if nullif(f->>'customer_price', '') is null then raise exception 'new item "%" needs a customer price', f->>'description'; end if;
      v_qty := coalesce((o->>'qty')::integer, 0);
      if v_qty < 0 then raise exception 'quantity cannot be negative'; end if;
      perform setval(pg_get_serial_sequence('public.items', 'id'), greatest((select coalesce(max(id), 0) from public.items), 1));
      insert into public.items (brand, brand_norm, part_number, vehicle_models, description, description_norm, category, keywords,
        mrp, discount_pct, cost_price, customer_price, mechanic_price, qty, min_qty, rack_location, active)
      values (trim(f->>'brand'), coalesce(f->>'brand_norm', lower(trim(f->>'brand'))), nullif(trim(f->>'part_number'), ''),
        coalesce(nullif(array(select jsonb_array_elements_text(f->'vehicle_models')), '{}'), '{ALL}'),
        trim(f->>'description'), coalesce(f->>'description_norm', lower(trim(f->>'description'))),
        nullif(f->>'category', ''), coalesce(f->>'keywords', ''),
        nullif(f->>'mrp', '')::numeric, nullif(f->>'discount_pct', '')::numeric, nullif(f->>'cost_price', '')::numeric,
        (f->>'customer_price')::numeric, nullif(f->>'mechanic_price', '')::numeric,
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
          mrp            = case when f ? 'mrp' then nullif(f->>'mrp', '')::numeric else mrp end,
          discount_pct   = case when f ? 'discount_pct' then nullif(f->>'discount_pct', '')::numeric else discount_pct end,
          cost_price     = case when f ? 'cost_price' then nullif(f->>'cost_price', '')::numeric else cost_price end,
          customer_price = case when f ? 'customer_price' then (f->>'customer_price')::numeric else customer_price end,
          mechanic_price = case when f ? 'mechanic_price' then nullif(f->>'mechanic_price', '')::numeric else mechanic_price end,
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

revoke execute on function public.apply_item_changes(jsonb, text) from public, anon;
grant execute on function public.apply_item_changes(jsonb, text) to authenticated, service_role;
