create or replace function private.session_active() returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select from auth.sessions s where s.user_id=auth.uid()
    and s.id=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid
    and (s.not_after is null or s.not_after>now())
    and s.created_at > coalesce((select changed_at from private.access_cutoffs where member_id=s.user_id),'-infinity'::timestamptz))
    and not private.owner_setup_needed()
    and (coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','')='aal2'
      or not exists(select from auth.mfa_factors where user_id=auth.uid()
        and factor_type='totp' and status='verified'));
$$;
