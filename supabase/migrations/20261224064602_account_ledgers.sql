-- Older invoices had no payment tracking. Keep them visible without assuming a debt.
alter table public.purchases add column historical boolean not null default true;
alter table public.purchases alter column historical set default false;

-- The directory groups supplier spelling variants without editing saved invoices.
alter table public.customers add column archived boolean not null default false;
create table private.suppliers (
  id bigint generated always as identity primary key,
  name text not null check (btrim(name) <> ''),
  phone text unique check (phone ~ '^[0-9]{10}$'),
  address text,
  opening numeric(12,2) not null default 0,
  archived boolean not null default false
);
create table private.supplier_names (
  norm text primary key,
  supplier_id bigint not null references private.suppliers on delete cascade
);
create index supplier_names_account on private.supplier_names(supplier_id);
create index purchases_by_supplier on public.purchases(supplier_norm);
create table private.account_payments (
  id bigint generated always as identity primary key,
  request_id uuid unique not null,
  customer_id bigint references public.customers,
  supplier_id bigint references private.suppliers,
  check (num_nonnulls(customer_id,supplier_id) = 1),
  amount numeric(12,2) not null check (amount > 0 and amount <> 'NaN'::numeric),
  method text not null check (method in ('Cash','UPI','Bank')),
  note text,
  account_name text not null,
  balance_after numeric(12,2) not null,
  recorded_by uuid not null,
  created_at timestamptz not null default clock_timestamp()
);
create index payments_customer on private.account_payments(customer_id);
create index payments_supplier on private.account_payments(supplier_id);
revoke all on private.account_payments, private.suppliers, private.supplier_names from public, anon, authenticated;

create function private.link_supplier() returns trigger language plpgsql security definer set search_path = '' as $$
declare sid bigint;
begin
  select supplier_id into sid from private.supplier_names where norm = new.supplier_norm;
  if sid is null then
    insert into private.suppliers(name) values (new.supplier_name) returning id into sid;
    insert into private.supplier_names values (new.supplier_norm,sid);
  elsif new.cancelled_at is null then
    update private.suppliers set archived=false where id=sid and archived;
  end if;
  return new;
end $$;
revoke all on function private.link_supplier() from public, anon, authenticated;
create trigger link_supplier after insert or update of supplier_norm on public.purchases
for each row execute function private.link_supplier();

do $$
declare row_data record; sid bigint;
begin
  for row_data in select distinct on (supplier_norm) supplier_name,supplier_norm from public.purchases
    order by supplier_norm, id desc loop
    insert into private.suppliers(name) values (row_data.supplier_name) returning id into sid;
    insert into private.supplier_names values (row_data.supplier_norm,sid);
  end loop;
end $$;

-- Block direct deletion of history even from older clients.
create function private.protect_account() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' then
    if exists(select 1 from public.bills where customer_id=old.id)
      or exists(select 1 from private.account_payments where customer_id=old.id) then
      raise exception 'Archive accounts with history instead';
    end if;
    return old;
  end if;
  if new.archived is distinct from (case when tg_op='UPDATE' then old.archived else false end)
     and public.is_owner() is not true then raise exception 'Owner only'; end if;
  return new;
end $$;
revoke all on function private.protect_account() from public, anon, authenticated;
create trigger protect_account before insert or update of archived or delete on public.customers
for each row execute function private.protect_account();

create function private.check_active_customer() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.customers where id=new.customer_id and archived) then
    raise exception 'Customer archived. Restore the account before billing.';
  end if;
  return new;
end $$;
revoke all on function private.check_active_customer() from public, anon, authenticated;
create trigger check_active_customer before insert on public.bills
for each row execute function private.check_active_customer();

create view private.account_entries as
select 'customer'::text kind, customer_id account_id, id, 'Bill'::text category, coalesce(bill_no,id)::text reference,
  coalesce(bill_date,(created_at at time zone 'Asia/Kolkata')::date) as day, created_at,
  total charge, coalesce(received,case when payment_mode='credit' then 0 else total end) paid,
  payment_mode method, null::text note, null::numeric balance_after, null::text account_name, false historical
from public.bills where customer_id is not null
union all
select 'supplier', n.supplier_id, p.id, case when cancelled_at is null then 'Purchase' else 'Cancelled' end,
  coalesce(p.invoice_no,p.id::text),coalesce(invoice_date,(created_at at time zone 'Asia/Kolkata')::date), created_at,
  case when cancelled_at is null then coalesce(bill_total,total) else 0 end,0,null,null,null,null,p.historical
from public.purchases p join private.supplier_names n on n.norm=p.supplier_norm
union all
select case when customer_id is not null then 'customer' else 'supplier' end,
  coalesce(customer_id,supplier_id),id,'Payment',id::text,(created_at at time zone 'Asia/Kolkata')::date,created_at,
  0,amount,method,note,balance_after,account_name,false from private.account_payments;

create view private.account_list as
with profiles as (
  select 'customer'::text kind, id, name, phone, address, archived, balance, null::numeric opening from public.customers
  union all select 'supplier',id,name,phone,address,archived,null,opening from private.suppliers
), activity as (
  select kind,account_id, max(day) last_date,count(*) transactions,
    sum(case when historical then 0 else charge-paid end) net
  from private.account_entries group by kind,account_id
)
select p.kind,p.id,p.name,p.phone,p.address,p.archived,a.last_date,coalesce(a.transactions,0) transactions,
  coalesce(p.balance,p.opening+coalesce(a.net,0)) balance,coalesce(p.opening,p.balance-coalesce(a.net,0)) opening
from profiles p left join activity a on a.kind=p.kind and a.account_id=p.id;
revoke all on private.account_entries, private.account_list from public, anon, authenticated;

create function private.accounts(p_kind text, p_action text, p_ids bigint[], p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_ok boolean := public.is_owner();
  supplier boolean := p_kind='supplier';
  target bigint := p_ids[1];
  selected integer := cardinality(p_ids);
  person text := nullif(btrim(p_data->>'name'),'');
  mobile text := nullif(p_data->>'phone','');
  location_text text := nullif(btrim(p_data->>'address'),'');
  norm text := lower(regexp_replace(person,'\s+',' ','g'));
  amount numeric := (p_data->>'amount')::numeric;
  acct private.account_list%rowtype;
  receipt private.account_payments%rowtype;
  result jsonb;
  affected integer;
begin
  if auth.uid() is null or not public.is_member() or p_kind is null or p_kind not in ('customer','supplier') then
    raise exception 'Account access denied';
  end if;
  if owner_ok is not true and (supplier or p_action not in ('list','save','pay') or p_action is null) then
    raise exception 'Owner only';
  end if;
  if p_action='list' then
    select jsonb_agg(to_jsonb(a) order by lower(name),id) into result from private.account_list a
      where kind=p_kind and (owner_ok or not archived);
    return coalesce(result,'[]');
  end if;
  if p_action='ledger' then
    select jsonb_agg(to_jsonb(a) || jsonb_build_object('entries',coalesce(e.entries,'[]'::jsonb)) order by lower(a.name),a.id)
    into result from private.account_list a left join (
      select account_id,jsonb_agg(to_jsonb(t) order by day,created_at,category,id) entries
      from private.account_entries t where kind=p_kind and account_id=any(p_ids) group by account_id
    ) e on e.account_id=a.id where a.kind=p_kind and a.id=any(p_ids);
    if coalesce(jsonb_array_length(result),0)<>selected then raise exception 'Account list changed. Refresh and retry.'; end if;
    return coalesce(result,'[]');
  end if;

  if selected is null or selected=0 and p_action<>'save' then raise exception 'Choose an account'; end if;
  if supplier then
    perform pg_advisory_xact_lock(hashtext('shop.record_purchase'));
    perform id from private.suppliers where id=any(p_ids) order by id for update;
    get diagnostics affected = row_count;
  else
    perform pg_advisory_xact_lock(hashtext('bills.bill_no'));
    perform id from public.customers where id=any(p_ids) order by id for update;
    get diagnostics affected = row_count;
  end if;
  if affected<>selected then raise exception 'Account list changed. Refresh and retry.'; end if;
  select * into acct from private.account_list where kind=p_kind and id=target;

  if p_action='save' then
    if selected>1 or person is null then raise exception 'Enter an account name'; end if;
    if amount is not null and (owner_ok is not true or amount='NaN'::numeric or amount<>round(amount,2)) then
      raise exception 'Invalid balance or insufficient permissions';
    end if;
    if selected=1 and amount is not null and (p_data->>'expected')::numeric is distinct from acct.balance then
      raise exception 'Balance changed. Refresh before editing.';
    end if;
    if supplier then
      if target is null then
        insert into private.suppliers(name,phone,address,opening) values(person,mobile,location_text,coalesce(amount,0))
        returning id into target;
      else
        update private.suppliers set name=person,phone=mobile,address=location_text,opening=coalesce(amount,opening)
          where id=target;
      end if;
      if exists(select 1 from private.supplier_names where supplier_names.norm=lower(regexp_replace(person,'\s+',' ','g')) and supplier_id<>target) then
        raise exception 'This supplier name is already linked to another account';
      end if;
      insert into private.supplier_names values(norm,target) on conflict do nothing;
    elsif target is null then
      insert into public.customers(name,phone,address,balance) values(person,mobile,location_text,coalesce(amount,0)) returning id into target;
    else
      update public.customers set name=person,phone=mobile,address=location_text,balance=coalesce(amount,balance),updated_at=now()
        where id=target and (owner_ok or not archived);
      if not found then raise exception 'Account unavailable'; end if;
    end if;
  elsif p_action='pay' then
    if selected<>1 or acct.archived or amount is null or amount<=0 or amount='NaN'::numeric or amount<>round(amount,2) then
      raise exception 'Choose one active account and enter a positive amount';
    end if;
    select * into receipt from private.account_payments where request_id=(p_data->>'request')::uuid;
    if found then
      if receipt.amount<>amount or receipt.method is distinct from p_data->>'method'
        or (case when supplier then receipt.supplier_id else receipt.customer_id end) is distinct from target then
        raise exception 'Payment request already used';
      end if;
      return to_jsonb(receipt);
    end if;
    if (p_data->>'expected')::numeric is distinct from acct.balance then raise exception 'Balance changed. Refresh before recording payment.'; end if;
    insert into private.account_payments(request_id,customer_id,supplier_id,amount,method,note,recorded_by,account_name,balance_after)
    values((p_data->>'request')::uuid,case when not supplier then target end,case when supplier then target end,
      amount,p_data->>'method',nullif(btrim(p_data->>'note'),''),auth.uid(),acct.name,acct.balance-amount)
    returning * into receipt;
    if not supplier then update public.customers set balance=balance-receipt.amount,updated_at=now() where id=target; end if;
    return to_jsonb(receipt);
  elsif p_action in ('archive','restore') then
    if supplier then update private.suppliers set archived=(p_action='archive') where id=any(p_ids);
    else update public.customers set archived=(p_action='archive') where id=any(p_ids); end if;
  elsif p_action='delete' then
    if exists(select 1 from private.account_list where kind=p_kind and id=any(p_ids) and (transactions>0 or balance<>0)) then
      raise exception 'Archive accounts with a balance or transaction history instead.';
    end if;
    if supplier then delete from private.suppliers where id=any(p_ids);
    else delete from public.customers where id=any(p_ids); end if;
  elsif p_action='merge' then
    if selected<2 or acct.archived then raise exception 'Choose an active account to keep'; end if;
    if supplier then
      update private.suppliers set opening=(select sum(opening) from private.suppliers where id=any(p_ids)) where id=target;
      update private.supplier_names set supplier_id=target where supplier_id=any(p_ids);
      update private.account_payments set supplier_id=target where supplier_id=any(p_ids);
      delete from private.suppliers where id=any(p_ids) and id<>target;
    else
      update public.customers set balance=(select sum(balance) from public.customers where id=any(p_ids)),updated_at=now() where id=target;
      update public.bills set customer_id=target where customer_id=any(p_ids);
      update private.account_payments set customer_id=target where customer_id=any(p_ids);
      delete from public.customers where id=any(p_ids) and id<>target;
    end if;
  else raise exception 'Invalid account action';
  end if;
  return jsonb_build_object('id',target);
end $$;

create function public.accounts(p_kind text, p_action text, p_ids bigint[] default '{}', p_data jsonb default '{}')
returns jsonb language sql security invoker set search_path = '' as $$
  select private.accounts(p_kind,p_action,p_ids,p_data);
$$;
revoke all on function private.accounts(text,text,bigint[],jsonb),public.accounts(text,text,bigint[],jsonb) from public,anon;
grant execute on function private.accounts(text,text,bigint[],jsonb),public.accounts(text,text,bigint[],jsonb) to authenticated;
