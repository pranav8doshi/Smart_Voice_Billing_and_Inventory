-- Co-owners: more than one owner allowed. Owners promote/demote via /api/users/role (password-confirmed).
-- Guard: the shop can never be left without an active owner. Every role change is logged.

drop index if exists public.profiles_single_owner;

create table if not exists public.role_changes (
  id bigint primary key generated always as identity,
  user_id uuid not null references auth.users(id) on delete cascade,
  old_role text not null,
  new_role text not null,
  changed_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.role_changes enable row level security;
drop policy if exists role_changes_owner_read on public.role_changes;
create policy role_changes_owner_read on public.role_changes for select to authenticated using ((select public.is_owner()));
grant select on public.role_changes to authenticated;
grant all on public.role_changes to service_role;

-- Never allow zero active owners (covers demote, disable and delete — from the app, API or SQL editor).
create or replace function public.guard_last_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'owner' and not old.disabled
     and (tg_op = 'DELETE' or new.role <> 'owner' or new.disabled) then
    if not exists (
      select 1 from public.profiles
      where role = 'owner' and not disabled and user_id <> old.user_id
    ) then
      raise exception 'The shop must always have at least one owner. Make someone else owner first.';
    end if;
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists profiles_guard_last_owner on public.profiles;
create trigger profiles_guard_last_owner before update or delete on public.profiles
  for each row execute function public.guard_last_owner();

revoke execute on function public.guard_last_owner() from public, anon, authenticated;
