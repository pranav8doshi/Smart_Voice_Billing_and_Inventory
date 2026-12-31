-- Only the password-confirming server route can change a role. Serialize owner
-- decisions so two demotions cannot both count the other owner as active.
create function public.change_shop_role(actor uuid, target uuid, requested text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  previous text;
  inactive boolean;
begin
  if requested is null or requested not in ('staff','owner') then
    raise exception 'Invalid role' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(65291, 1);
  perform 1 from public.profiles
    where user_id = actor and role = 'owner' and not disabled for update;
  if not found then raise exception 'Owner required' using errcode = '42501'; end if;
  select role, disabled into previous, inactive from public.profiles
    where user_id = target for update;
  if not found then raise exception 'User not found' using errcode = 'P0002'; end if;
  if previous = requested then return false; end if;
  if requested = 'owner' and inactive then
    raise exception 'Enable this login before making them owner' using errcode = '22023';
  end if;
  update public.profiles set role = requested where user_id = target;
  insert into public.role_changes(user_id, old_role, new_role, changed_by)
    values (target, previous, requested, actor);
  return true;
end $$;
revoke all on function public.change_shop_role(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.change_shop_role(uuid,uuid,text) to service_role;
notify pgrst, 'reload schema';
