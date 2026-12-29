-- Keep pre-correction snapshots out of the Data API.
create table private.purchase_repairs (
  reason text primary key, corrected_at timestamptz not null default now(), previous_records jsonb not null
);
revoke all on private.purchase_repairs from public,anon,authenticated;
alter function public.join_words(text[]) set search_path = '';
alter function public.handle_new_user() set search_path = '';
alter function public.guard_last_owner() set search_path = '';
revoke create on schema public from public, anon, authenticated;
create schema if not exists extensions;
alter extension pg_trgm set schema extensions;
alter function public.search_items(text,integer) set search_path = pg_catalog,extensions,pg_temp;

-- Reject a logged-out or revoked API session even if its access token has time left.
create function private.session_active() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists(select from auth.sessions where user_id=auth.uid()
    and id=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid
    and (not_after is null or not_after>now()));
$$;
revoke execute on function private.session_active() from public,anon,authenticated;
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.session_active() and exists(select from public.profiles where user_id=auth.uid() and not disabled);
$$;
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.session_active() and exists(select from public.profiles where user_id=auth.uid() and role='owner' and not disabled);
$$;
alter policy bills_read on public.bills using
  ((select public.is_member()) and (staff_id=(select auth.uid()) or (select public.is_owner())));
alter policy sessions_read on public.recording_sessions using
  ((select public.is_member()) and (staff_id=(select auth.uid()) or (select public.is_owner())));

-- Derive sales velocity from current invoices at the time of sale, including corrected quantities.
create view private.invoice_sales as
select l.item_id,-l.qty delta,'sale'::text reason,b.created_at
from public.bill_items l join public.bills b on b.id=l.bill_id;
revoke all on private.invoice_sales from public,anon,authenticated;

-- One successful submission per draft, even when the HTTP response was lost.
create table private.checkout_requests (
  staff_id uuid not null, request_id uuid not null, bill_id bigint not null references public.bills on delete cascade,
  fingerprint text not null, primary key(staff_id,request_id)
);
revoke all on private.checkout_requests from public,anon,authenticated;

-- Retain existing RPC names/defaults and policy dependencies. Move elevated bodies
-- to the unexposed schema and leave invoker entry points in public.
do $migration$
declare
  f record; src text; sig text; call_args text; anchor text;
begin
  for f in select p.*,pg_get_function_arguments(p.oid) args,pg_get_function_result(p.oid) result
    from pg_proc p where p.pronamespace='public'::regnamespace and p.prosecdef
    and p.proname in ('is_owner','is_member','owner_items','owner_save_item','owner_bill_stock',
      'change_stock','customer_balance','submit_bill','next_bill_no','search_items','ai_accuracy',
      'dashboard','bulk_update_stock','apply_item_changes')
  loop
    sig := format('%I(%s)',f.proname,oidvectortypes(f.proargtypes));
    src := replace(pg_get_functiondef(f.oid),'FUNCTION public.'||f.proname||'(','FUNCTION private.'||f.proname||'(');
    if f.proname='dashboard' then
      src := replace(src,'public.stock_movements','private.invoice_sales');
    elsif f.proname='bulk_update_stock' then
      anchor := 'if c ? ''set_qty'' then';
      if strpos(src,anchor)=0 then raise exception 'Check bulk quantity logic'; end if;
      src := replace(src,anchor,anchor||$guard$
        if c ? 'expected_qty' and v_item.qty is distinct from (c->>'expected_qty')::int then
          raise exception 'Stock changed for %. Reload and recount before saving.',v_item.description;
        end if;$guard$);
    elsif f.proname='apply_item_changes' then
      anchor := 'if o->>''op'' = ''update'' and o ? ''set_qty'' then';
      if strpos(src,anchor)=0 then raise exception 'Check spreadsheet quantity logic'; end if;
      src := replace(src,anchor,anchor||$guard$
        if o ? 'expected_qty' and v_cur.qty is distinct from (o->>'expected_qty')::int then
          raise exception 'Stock changed for %. Reload and recount before saving.',v_cur.description;
        end if;$guard$);
    end if;
    execute src;
    execute 'alter function private.'||sig||' set search_path = pg_catalog, extensions, pg_temp';
    execute 'revoke execute on function private.'||sig||' from public,anon';
    execute 'grant execute on function private.'||sig||' to authenticated,service_role';
    select coalesce(string_agg('$'||n,',' order by n),'') into call_args from generate_series(1,f.pronargs) n;
    execute format('create or replace function public.%I(%s) returns %s language sql %s security invoker set search_path = %L as %L',
      f.proname,f.args,f.result,case when f.provolatile='s' then 'stable' else 'volatile' end,'',
      'select '||case when f.proretset then '* from ' else '' end||'private.'||f.proname||'('||call_args||')');
    execute 'revoke execute on function public.'||sig||' from public,anon';
  end loop;
end $migration$;

create function private.checkout(payload jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  token uuid := (payload->>'request_id')::uuid;
  prior private.checkout_requests%rowtype;
  fingerprint text := encode(sha256(convert_to(payload::text,'UTF8')),'hex');
  result bigint;
begin
  if not public.is_member() then raise exception 'not authorized'; end if;
  if token is null then return private.submit_bill(payload); end if;
  perform pg_advisory_xact_lock(hashtext(token::text));
  select * into prior from private.checkout_requests where staff_id=auth.uid() and request_id=token;
  if found then
    if prior.fingerprint<>fingerprint then raise exception 'Bill already saved. Check Past Bills before editing.'; end if;
    return prior.bill_id;
  end if;
  result:=private.submit_bill(payload);
  insert into private.checkout_requests values(auth.uid(),token,result,fingerprint);
  return result;
end $$;
revoke execute on function private.submit_bill(jsonb) from public,anon,authenticated;
revoke execute on function private.checkout(jsonb) from public,anon;
grant execute on function private.checkout(jsonb) to authenticated,service_role;
create or replace function public.submit_bill(payload jsonb) returns bigint
language sql security invoker set search_path = '' as $$ select private.checkout(payload); $$;

-- Reject another active copy even if an older client offers an override.
create function private.check_purchase_number() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.invoice_no is null or new.cancelled_at is not null then return new; end if;
  if tg_op='UPDATE' and (old.invoice_no,old.supplier_norm) is not distinct from (new.invoice_no,new.supplier_norm)
    then return new; end if;
  perform pg_advisory_xact_lock(hashtext('shop.record_purchase'));
  if exists(select from public.purchases p where p.cancelled_at is null and p.id<>new.id
    and p.supplier_norm=new.supplier_norm and lower(regexp_replace(p.invoice_no,'[[:space:]]','','g'))=
    lower(regexp_replace(new.invoice_no,'[[:space:]]','','g'))) then
    raise exception 'DUPLICATE: Open the existing supplier bill to correct it.';
  end if;
  return new;
end $$;
revoke execute on function private.check_purchase_number() from public,anon,authenticated;
create trigger check_purchase_number before insert or update of supplier_norm,invoice_no on public.purchases
for each row execute function private.check_purchase_number();
notify pgrst,'reload schema';
