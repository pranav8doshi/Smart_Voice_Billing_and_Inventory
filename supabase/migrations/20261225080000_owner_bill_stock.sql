-- Count physical stock now. submit_bill remains the sole sale movement.
create or replace function public.owner_bill_stock(p jsonb, counted integer, needed integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  part_id bigint := (p->>'id')::bigint;
  previous integer;
  code text := regexp_replace(lower(coalesce(p->>'part_number','')), '[^a-z0-9]', '', 'g');
  result jsonb;
begin
  if public.is_owner() is not true then raise exception 'owner only'; end if;
  if counted is null or needed is null or needed < 1 or counted < needed then
    raise exception 'Physical stock must cover the quantity on the bill';
  end if;
  if part_id is null then
    -- Serialize duplicate checks and the existing item creator's sequence reset.
    lock table public.items in share row exclusive mode;
    if exists (
      select 1 from public.items i where lower(trim(i.brand)) = lower(trim(p->>'brand'))
      and ((code <> '' and regexp_replace(lower(i.part_number), '[^a-z0-9]', '', 'g') = code)
        or ((code = '' or nullif(trim(i.part_number),'') is null)
          and lower(trim(i.description)) = lower(trim(p->>'description'))
          and (i.vehicle_models @> array['ALL'] or coalesce(p->'vehicle_models','["ALL"]'::jsonb) ? 'ALL'
            or i.vehicle_models && array(select jsonb_array_elements_text(p->'vehicle_models')))))
    ) then
      raise exception 'This part already exists. Search for it or check inactive items in Stock.';
    end if;
    part_id := public.owner_save_item((p - 'opening_qty') || '{"active":true}'::jsonb);
    previous := 0;
  else
    select qty into previous from public.items where id = part_id and active for update;
    if not found then raise exception 'Active item not found'; end if;
    if previous is distinct from (p->>'expected')::integer then
      raise exception 'Stock changed. Current quantity is %. Search again before correcting.', previous;
    end if;
  end if;
  if counted <> previous then
    perform public.change_stock(part_id, counted - previous, 'adjust', 'Stock added during billing');
  end if;
  select to_jsonb(r) into result from (
    select id, brand, description, part_number, vehicle_models, mrp, qty, min_qty
    from public.items where id = part_id
  ) r;
  return result;
end $$;
revoke all on function public.owner_bill_stock(jsonb,integer,integer) from public, anon;
grant execute on function public.owner_bill_stock(jsonb,integer,integer) to authenticated;
