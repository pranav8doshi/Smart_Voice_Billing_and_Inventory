-- Owner administration: staff enable/disable, full item editing (all columns), staff profile repair.

-- ───────── staff can be disabled by the owner ─────────
alter table public.profiles add column if not exists disabled boolean not null default false;

-- A disabled staff member is no longer a member (all RLS + RPC checks use is_member/is_owner).
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where user_id = auth.uid() and not disabled);
$$;

-- ───────── repair: staff created via Settings before this fix ─────────
-- Supabase sets app_metadata after inserting the auth user, so the signup trigger missed shop_role = 'staff'.
-- (/api/users now creates the profile itself.)
insert into public.profiles (user_id, name, role)
select u.id, coalesce(u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)), 'staff'
from auth.users u
where u.raw_app_meta_data->>'shop_role' = 'staff'
  and not exists (select 1 from public.profiles p where p.user_id = u.id)
on conflict (user_id) do nothing;

-- ───────── owner: create or edit an item, all columns (qty only via stock movements) ─────────
-- p: { id?, brand, brand_norm, part_number, vehicle_models[], description, description_norm, category, keywords,
--      mrp, discount_pct, cost_price, customer_price, mechanic_price, min_qty, rack_location, active, opening_qty? }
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
  if nullif(p->>'customer_price', '') is null or (p->>'customer_price')::numeric < 0 then
    raise exception 'customer price is required and cannot be negative';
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
      keywords, mrp, discount_pct, cost_price, customer_price, mechanic_price, qty, min_qty, rack_location, active)
    values (trim(p->>'brand'), coalesce(p->>'brand_norm', lower(trim(p->>'brand'))), nullif(trim(p->>'part_number'), ''),
      v_models, trim(p->>'description'), coalesce(p->>'description_norm', lower(trim(p->>'description'))),
      nullif(p->>'category', ''), coalesce(p->>'keywords', ''),
      nullif(p->>'mrp', '')::numeric, nullif(p->>'discount_pct', '')::numeric, nullif(p->>'cost_price', '')::numeric,
      (p->>'customer_price')::numeric, nullif(p->>'mechanic_price', '')::numeric,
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
      mrp = nullif(p->>'mrp', '')::numeric,
      discount_pct = nullif(p->>'discount_pct', '')::numeric,
      cost_price = nullif(p->>'cost_price', '')::numeric,
      customer_price = (p->>'customer_price')::numeric,
      mechanic_price = nullif(p->>'mechanic_price', '')::numeric,
      min_qty = coalesce(nullif(p->>'min_qty', '')::integer, min_qty),
      rack_location = nullif(trim(p->>'rack_location'), ''),
      active = coalesce((p->>'active')::boolean, active),
      updated_at = now()
    where id = v_id;
    if not found then raise exception 'item % not found', v_id; end if;
  end if;
  return v_id;
end $$;

-- New items need ids above the imported ones.
select setval(pg_get_serial_sequence('public.items', 'id'), greatest((select coalesce(max(id), 0) from public.items), 1));

revoke execute on function public.owner_save_item(jsonb) from public, anon;
grant execute on function public.owner_save_item(jsonb) to authenticated, service_role;
