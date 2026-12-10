-- Exactly one owner. Only the owner adds users (as staff, via /api/users). Roles can't be changed from the app.

-- At most one row with role = 'owner'.
create unique index if not exists profiles_single_owner on public.profiles ((role)) where role = 'owner';

-- The browser app never changes profiles; remove update rights so no one can promote themselves or others.
drop policy if exists profiles_owner_update on public.profiles;
revoke update on public.profiles from authenticated;

-- New auth users: the very first account becomes owner; afterwards only owner-created accounts
-- (app_metadata.shop_role = 'staff', set server-side by /api/users) get a staff profile. Nothing else gets access.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_role text;
begin
  if not exists (select 1 from public.profiles where role = 'owner') then
    v_role := 'owner';
  elsif coalesce(new.raw_app_meta_data->>'shop_role', '') = 'staff' then
    v_role := 'staff';
  else
    return new; -- self sign-up or dashboard-created extra account: no profile, no access
  end if;
  insert into public.profiles (user_id, name, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)), v_role)
  on conflict (user_id) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
