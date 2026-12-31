-- Keep enrollment mandatory for owners unless that owner explicitly opts out
-- from a verified session. A role change invalidates an earlier preference.
create table private.owner_mfa_preferences (
  member uuid primary key references public.profiles(user_id) on delete cascade,
  opted_out_at timestamptz not null
);
alter table private.owner_mfa_preferences enable row level security;
revoke all on private.owner_mfa_preferences from public,anon,authenticated,service_role;

create or replace function private.owner_setup_needed() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.profiles p join auth.sessions s on s.user_id=p.user_id
    where p.user_id=auth.uid() and p.role='owner' and not p.disabled
    and s.id=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid
    and (s.not_after is null or s.not_after>now())
    and s.created_at>coalesce((select changed_at from private.access_cutoffs where member_id=p.user_id),'-infinity'::timestamptz)
    and not exists(select from private.owner_mfa_preferences m where m.member=p.user_id
      and m.opted_out_at>coalesce((select changed_at from private.access_cutoffs where member_id=p.user_id),'-infinity'::timestamptz))
    and not exists(select from auth.mfa_factors where user_id=p.user_id and status='verified' and factor_type='totp'));
$$;

create function private.set_mfa_preference(allow_password_only boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  if allow_password_only is null or public.is_member() is not true
    or (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal') is distinct from 'aal2'
    or not exists(select from auth.mfa_factors where user_id=auth.uid() and status='verified' and factor_type='totp')
  then raise exception 'Verify authenticator first' using errcode='42501'; end if;
  if allow_password_only and public.is_owner() then
    insert into private.owner_mfa_preferences values(auth.uid(),clock_timestamp())
      on conflict(member) do update set opted_out_at=excluded.opted_out_at;
  else
    delete from private.owner_mfa_preferences where member=auth.uid();
  end if;
  insert into private.security_events(member,event) values(auth.uid(),
    case when allow_password_only then 'Authenticator removal authorized' else 'Two-step login enabled' end);
end $$;
create function public.set_mfa_preference(allow_password_only boolean) returns void
  language sql security invoker set search_path='' as $$ select private.set_mfa_preference(allow_password_only) $$;
revoke all on function private.set_mfa_preference(boolean),public.set_mfa_preference(boolean) from public,anon,service_role;
grant execute on function private.set_mfa_preference(boolean),public.set_mfa_preference(boolean) to authenticated;
notify pgrst,'reload schema';
