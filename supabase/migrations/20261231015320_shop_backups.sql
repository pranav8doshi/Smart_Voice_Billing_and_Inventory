-- Daily application-data snapshots. Auth credentials and Storage objects stay outside the archive.
create table private.shop_archives (
  day date primary key, verified_at timestamptz not null, table_count integer not null,
  row_count bigint not null, snapshot jsonb not null
);
revoke all on private.shop_archives from public,anon,authenticated,service_role;

create function private.backup_shop() returns void language plpgsql security invoker set search_path='' as $$
declare
  doc jsonb;
  t record;
  selects text;
  rest jsonb;
  total bigint:=0;
  n int:=0;
  today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
  perform pg_advisory_xact_lock(65291,2);
  if exists(select from private.shop_archives where day=today) then return; end if;
  -- Run every table read as a single SELECT, with a single MVCC snapshot.
  select string_agg(format('select %L as name, coalesce(jsonb_agg(to_jsonb(r)),''[]''::jsonb) as contents from %I.%I r',
    ns.nspname||'.'||c.relname,ns.nspname,c.relname),' union all ') into selects
    from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
    where ns.nspname in ('public','private') and c.relkind='r' and c.relname<>'shop_archives';
  execute 'select jsonb_object_agg(name,contents) from ('||selects||') tables' into doc;
  if not doc ?& array['public.bills','public.items','public.bill_items','public.customers'] then
    raise exception 'Incomplete archive';
  end if;
  -- Restore each snapshot into a typed temporary table. Check counts and all values in both directions.
  for t in select key,value from jsonb_each(doc) loop
    execute format('create temporary table restored_rows on commit drop as select * from jsonb_populate_recordset(null::%I.%I,$1)',
      split_part(t.key,'.',1),split_part(t.key,'.',2)) using t.value;
    select coalesce(jsonb_agg(to_jsonb(r)),'[]') into rest from pg_temp.restored_rows r;
    if jsonb_array_length(rest)<>jsonb_array_length(t.value)
      or exists((select * from jsonb_array_elements(rest) except all select * from jsonb_array_elements(t.value))
       union all (select * from jsonb_array_elements(t.value) except all select * from jsonb_array_elements(rest))) then
      raise exception 'Backup verification failed for %',t.key;
    end if;
    drop table pg_temp.restored_rows;
    total:=total+jsonb_array_length(rest);
    n:=n+1;
  end loop;
  insert into private.shop_archives values(today,clock_timestamp(),n,total,doc);
  delete from private.shop_archives where day in (select day from private.shop_archives order by day desc offset 7);
end $$;
revoke all on function private.backup_shop() from public,anon,authenticated,service_role;

create function private.backup_status() returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('verified',verified_at,'tables',table_count,'rows',row_count)
    from private.shop_archives where (select public.is_owner()) order by day desc limit 1;
$$;
create function public.backup_status() returns jsonb language sql stable security invoker set search_path=''
  as $$ select private.backup_status() $$;
revoke all on function private.backup_status(),public.backup_status() from public,anon;
grant execute on function private.backup_status(),public.backup_status() to authenticated;

-- Service-only export for the separate private Storage copy.
create function private.export_shop_archive() returns text language sql stable security definer set search_path='' as $$
  select to_jsonb(a)::text from private.shop_archives a order by day desc limit 1;
$$;
create function public.export_shop_archive() returns text language sql stable security invoker set search_path=''
  as $$ select private.export_shop_archive() $$;
revoke all on function private.export_shop_archive(),public.export_shop_archive() from public,anon,authenticated;
grant execute on function private.export_shop_archive(),public.export_shop_archive() to service_role;
grant usage on schema private to service_role;

-- 02:00 IST, an hour before the existing daily Vercel cleanup.
do $schedule$
begin
  if exists(select from pg_available_extensions where name='pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('verified-shop-backup','30 20 * * *','select private.backup_shop()');
  end if;
end $schedule$;
notify pgrst,'reload schema';
