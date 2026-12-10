-- Bulk stock edit (owner): many items in one atomic call, every qty change logged in stock_movements.
-- p_changes: [{ "item_id": 18, "set_qty": 10 }            -- counted on shelf → 'adjust'
--             { "item_id": 22, "add_qty": 5 }             -- received from supplier → 'purchase'
--             { "item_id": 30, "min_qty": 3, "customer_price": 520 }]
-- set_qty and add_qty are mutually exclusive per item. Returns number of items changed.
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

    if c ? 'customer_price' and (c->>'customer_price')::numeric is distinct from v_item.customer_price then
      if (c->>'customer_price')::numeric < 0 then raise exception 'item %: price cannot be negative', v_item.id; end if;
      update public.items set customer_price = (c->>'customer_price')::numeric, updated_at = now() where id = v_item.id;
      v_touched := true;
    end if;

    if v_touched then v_changed := v_changed + 1; end if;
  end loop;
  return v_changed;
end $$;

revoke execute on function public.bulk_update_stock(jsonb, text) from public, anon;
grant execute on function public.bulk_update_stock(jsonb, text) to authenticated, service_role;
