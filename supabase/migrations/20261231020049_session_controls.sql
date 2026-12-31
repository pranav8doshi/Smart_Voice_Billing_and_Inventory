-- A role or account-state change must not promote or revive an old browser session.
create table private.access_cutoffs (
  member_id uuid primary key references public.profiles(user_id) on delete cascade,
  changed_at timestamptz not null
);
create table private.request_windows (
  member_id uuid references public.profiles(user_id) on delete cascade,
  operation text not null, started timestamptz not null, used integer not null,
  primary key(member_id,operation)
);
alter table private.access_cutoffs enable row level security;
alter table private.request_windows enable row level security;
revoke all on private.access_cutoffs, private.request_windows from public,anon,authenticated,service_role;

create function private.invalidate_shop_sessions() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.access_cutoffs values(new.user_id,clock_timestamp())
    on conflict(member_id) do update set changed_at=excluded.changed_at;
  return new;
end $$;
revoke all on function private.invalidate_shop_sessions() from public,anon,authenticated;
create trigger invalidate_shop_sessions after update of role,disabled on public.profiles
  for each row when (old.role is distinct from new.role or old.disabled is distinct from new.disabled)
  execute function private.invalidate_shop_sessions();

create or replace function private.session_active() returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select from auth.sessions s where s.user_id=auth.uid()
    and s.id=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid
    and (s.not_after is null or s.not_after>now())
    and s.created_at > coalesce((select changed_at from private.access_cutoffs where member_id=s.user_id),'-infinity'::timestamptz))
    and (coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')='aal2'
      or not exists(select from auth.mfa_factors where user_id=auth.uid()
        and factor_type='totp' and status='verified'));
$$;

-- Even the own-profile read requires a valid shop session. Membership runs
-- under the database owner to avoid recursively evaluating this policy.
alter policy profiles_read on public.profiles using (
  (select public.is_owner()) or (user_id=(select auth.uid()) and (select public.is_member()))
);

-- Bounded per-account counters shared across server instances. Never store
-- credentials, input files, IP addresses or request bodies here.
create function private.take_shop_quota(actor uuid, action_name text, units int) returns int
language plpgsql security definer set search_path='' as $$
declare
  cap int;
  duration interval;
  t timestamptz;
  state private.request_windows%rowtype;
begin
  case action_name
    when 'confirm_owner' then cap:=10; duration:=interval '5 minutes';
    when 'recording' then cap:=20; duration:=interval '1 minute';
    when 'transcribe' then cap:=12; duration:=interval '1 minute';
    when 'bill_upload' then cap:=36; duration:=interval '1 minute';
    when 'bill_scan' then cap:=24; duration:=interval '1 minute';
    else raise exception 'Invalid operation';
  end case;
  if units is null or units not between 1 and cap or not exists(
    select from public.profiles where user_id=actor and not disabled
      and (role='owner' or action_name in ('recording','transcribe'))
  ) then raise exception 'Access denied' using errcode='42501'; end if;
  insert into private.request_windows values(actor,action_name,clock_timestamp(),0)
    on conflict do nothing;
  select * into state from private.request_windows where member_id=actor and operation=action_name for update;
  t:=clock_timestamp();
  if t>=state.started+duration then
    state.started:=t;
    state.used:=0;
  end if;
  if state.used+units>cap then
    return greatest(1,ceil(extract(epoch from state.started+duration-t))::int);
  end if;
  update private.request_windows set started=state.started,used=state.used+units
    where member_id=actor and operation=action_name;
  return 0;
end $$;
create function public.take_shop_quota(actor uuid,action_name text,units int) returns int
language sql security invoker set search_path='' as $$ select private.take_shop_quota(actor,action_name,units); $$;
revoke all on function private.take_shop_quota(uuid,text,int), public.take_shop_quota(uuid,text,int) from public,anon,authenticated;
grant execute on function private.take_shop_quota(uuid,text,int), public.take_shop_quota(uuid,text,int) to service_role;
notify pgrst,'reload schema';
