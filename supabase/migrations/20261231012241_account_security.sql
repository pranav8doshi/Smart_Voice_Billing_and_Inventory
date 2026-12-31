-- Require the current token to have completed MFA once a TOTP factor is verified.
-- Existing accounts remain usable until their owner confirms enrollment.
create or replace function private.session_active() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists(select from auth.sessions where user_id=auth.uid()
    and id=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid
    and (not_after is null or not_after>now()))
    and (coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')='aal2'
      or not exists(select from auth.mfa_factors where user_id=auth.uid()
        and factor_type='totp' and status='verified'));
$$;

create function private.my_devices() returns table(started timestamptz, browser text, current_device boolean)
language sql stable security definer set search_path = '' as $$
  select created_at, left(user_agent, 200),
    id=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid
  from auth.sessions where user_id=auth.uid() and (select public.is_owner())
    and (not_after is null or not_after>now()) order by created_at desc;
$$;
create function public.my_devices() returns table(started timestamptz, browser text, current_device boolean)
language sql stable security invoker set search_path = '' as $$ select * from private.my_devices(); $$;
revoke execute on function private.my_devices(), public.my_devices() from public, anon;
grant execute on function private.my_devices(), public.my_devices() to authenticated;
