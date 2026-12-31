-- Only the logged-in member can fetch their own receipt key. No storage in browser profiles.
create schema receipt_vault;
revoke all on schema receipt_vault from public,anon,authenticated,service_role;
create table receipt_vault.keys (
  member uuid primary key references public.profiles(user_id) on delete cascade,
  material text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','')
);
alter table receipt_vault.keys enable row level security;
revoke all on receipt_vault.keys from public,anon,authenticated,service_role;
create function private.receipt_key() returns text language plpgsql security definer set search_path='' as $$
begin
  if public.is_member() is not true then raise exception 'Login required' using errcode='42501'; end if;
  insert into receipt_vault.keys(member) values(auth.uid()) on conflict do nothing;
  return (select member::text||':'||material from receipt_vault.keys where member=auth.uid());
end $$;
create function public.receipt_key() returns text language sql security invoker set search_path=''
  as $$ select private.receipt_key() $$;

-- Allow setup before the owner can access any shop records.
create function private.owner_setup_needed() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.profiles p join auth.sessions s on s.user_id=p.user_id
    where p.user_id=auth.uid() and p.role='owner' and not p.disabled
    and s.id=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid
    and (s.not_after is null or s.not_after>now())
    and s.created_at>coalesce((select changed_at from private.access_cutoffs where member_id=p.user_id),'-infinity'::timestamptz)
    and not exists(select from auth.mfa_factors where user_id=p.user_id and status='verified' and factor_type='totp'));
$$;
create function public.owner_setup_needed() returns boolean language sql stable security invoker set search_path=''
  as $$ select private.owner_setup_needed() $$;

create table private.security_events (
  id bigint generated always as identity primary key, occurred timestamptz not null default clock_timestamp(),
  member uuid not null, event text not null
);
create index security_events_recent on private.security_events(occurred desc);
alter table private.security_events enable row level security;
revoke all on private.security_events from public,anon,authenticated,service_role;
create function private.capture_security_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='profiles' then
    if tg_op='INSERT' then
      insert into private.security_events(member,event) values(new.user_id,'Login created');
    else
      if new.role is distinct from old.role then
        insert into private.security_events(member,event) values(new.user_id,'Role changed to '||new.role);
      end if;
      if new.disabled is distinct from old.disabled then
        insert into private.security_events(member,event) values(new.user_id,case when new.disabled then 'Login disabled' else 'Login enabled' end);
      end if;
    end if;
  else
    insert into private.security_events(member,event) values(new.member_id,'Owner password check limit reached');
  end if;
  return null;
end $$;
revoke all on function private.capture_security_event() from public,anon,authenticated,service_role;
create trigger profile_security after insert or update of role,disabled on public.profiles
  for each row execute function private.capture_security_event();
create trigger quota_security after update of used on private.request_windows
  for each row when(new.operation='confirm_owner' and new.used=10) execute function private.capture_security_event();
create function private.security_feed() returns table(occurred timestamptz, member_name text, event text)
  language sql stable security definer set search_path='' as $$
  select e.occurred,coalesce(p.name,'Former login')::text,e.event
  from private.security_events e left join public.profiles p on p.user_id=e.member
  where (select public.is_owner()) order by e.occurred desc,e.id desc limit 50;
$$;
create function public.security_feed() returns table(occurred timestamptz,member_name text,event text)
  language sql stable security invoker set search_path='' as $$ select * from private.security_feed() $$;
revoke all on function private.security_feed(),public.security_feed(),private.receipt_key(),public.receipt_key(),
  private.owner_setup_needed(),public.owner_setup_needed() from public,anon,service_role;
grant execute on function private.security_feed(),public.security_feed(),private.receipt_key(),public.receipt_key(),
  private.owner_setup_needed(),public.owner_setup_needed() to authenticated;

-- Read the persisted archive separately from its original write and reconstruct typed rows.
create function private.restore_drill() returns void language plpgsql security invoker set search_path='' as $$
declare
  a private.shop_archives%rowtype;
  t record;
  restored jsonb;
  total bigint:=0;
  n int:=0;
begin
  select * into strict a from private.shop_archives order by day desc limit 1;
  if a.verified_at<now()-interval '30 hours' or not a.snapshot ?& array['public.bills','public.items','public.bill_items','public.customers'] then
    raise exception 'Missing or stale archive';
  end if;
  for t in select key,value from jsonb_each(a.snapshot) loop
    if split_part(t.key,'.',1) not in ('public','private') then raise exception 'Unexpected archive schema'; end if;
    execute format('create temporary table drill_rows on commit drop as select * from jsonb_populate_recordset(null::%I.%I,$1)',
      split_part(t.key,'.',1),split_part(t.key,'.',2)) using t.value;
    select coalesce(jsonb_agg(to_jsonb(r)),'[]') into restored from pg_temp.drill_rows r;
    drop table pg_temp.drill_rows;
    if exists((select * from jsonb_array_elements(restored) except all select * from jsonb_array_elements(t.value))
       union all (select * from jsonb_array_elements(t.value) except all select * from jsonb_array_elements(restored))) then
      raise exception 'Restore mismatch for %',t.key;
    end if;
    total:=total+jsonb_array_length(restored);
    n:=n+1;
  end loop;
  if total<>a.row_count or n<>a.table_count then raise exception 'Archive counts differ'; end if;
end $$;
revoke all on function private.restore_drill() from public,anon,authenticated,service_role;
do $job$
begin
  if exists(select from pg_extension where extname='pg_cron') then
    perform cron.schedule('shop-restore-drill','0 21 * * *','select private.restore_drill()');
  end if;
end $job$;
notify pgrst,'reload schema';
