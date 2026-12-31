-- Never accept a target user from the browser. Exclude sessions revoked by a role change.
create or replace function private.my_devices() returns table(started timestamptz, browser text, current_device boolean)
language sql stable security definer set search_path = '' as $$
  select s.created_at, left(s.user_agent,200),
    s.id=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid
  from auth.sessions s
  where s.user_id=(select auth.uid()) and (select public.is_member())
    and (s.not_after is null or s.not_after>now())
    and s.created_at>coalesce((select changed_at from private.access_cutoffs where member_id=s.user_id),'-infinity'::timestamptz)
  order by s.created_at desc;
$$;
revoke all on function private.my_devices(), public.my_devices() from public,anon;
grant execute on function private.my_devices(), public.my_devices() to authenticated;
notify pgrst,'reload schema';
