alter table public.bills add column revision integer not null default 0;

-- Retain receipts privately without keeping an active account or reusing its identity.
alter table private.account_payments
  add column deleted_customer_id bigint,
  drop constraint account_payments_check,
  add constraint payment_account check (num_nonnulls(customer_id,supplier_id,deleted_customer_id)=1);

create function private.remove_customers(ids bigint[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  affected integer;
begin
  if auth.uid() is null or public.is_owner() is not true then
    raise exception 'Owner only' using errcode = '42501';
  end if;
  if coalesce(cardinality(ids),0)=0 then raise exception 'Choose a customer'; end if;
  perform pg_advisory_xact_lock(hashtext('bills.bill_no'));
  perform id from public.customers where id=any(ids) order by id for update;
  get diagnostics affected = row_count;
  if affected<>cardinality(ids) then raise exception 'Customer list changed. Refresh and retry.'; end if;
  update private.account_payments set deleted_customer_id=customer_id,customer_id=null where customer_id=any(ids);
  update public.bills set customer_id=null,revision=revision+1 where customer_id=any(ids);
  delete from public.customers where id=any(ids);
end $$;

create function public.remove_customers(ids bigint[]) returns void
language sql security invoker set search_path = '' as $$
  select private.remove_customers(ids);
$$;

create function private.edit_bill(target bigint, expected integer, lines jsonb, paid numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.bills%rowtype;
  change record;
  subtotal numeric;
  grand numeric;
  net_change numeric;
begin
  if auth.uid() is null or public.is_owner() is not true then
    raise exception 'Owner only' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('bills.bill_no'));
  select * into b from public.bills where id=target for update;
  if not found or b.revision is distinct from expected then
    raise exception 'Bill changed. Reload before editing.';
  end if;
  if paid is null or paid<0 or paid>=10000000000 or round(paid,2)<>paid then
    raise exception 'Invalid amount received';
  end if;
  if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines)=0 then
    raise exception 'Keep at least one item';
  end if;
  -- Existing lines keep their original descriptions, rates and discounts.
  if exists (
    select 1 from jsonb_to_recordset(lines) l(id bigint,item_id bigint,qty integer,price numeric)
    left join public.bill_items bi on bi.bill_id=target and bi.id=l.id
    where l.qty is null or l.qty<=0 or l.item_id is null
      or (l.id is not null and bi.item_id is distinct from l.item_id)
      or (l.id is null and (l.price is null or l.price<0 or l.price>=100000000 or round(l.price,2)<>l.price))
  ) or exists (
    select id from jsonb_to_recordset(lines) l(id bigint) where id is not null group by id having count(*)>1
  ) then raise exception 'Invalid bill line'; end if;

  -- Aggregate duplicate items before checking availability or moving stock.
  for change in
    with differences as (
      select item_id,qty,false added from public.bill_items where bill_id=target
      union all
      select item_id,-qty,id is null from jsonb_to_recordset(lines) l(id bigint,item_id bigint,qty integer)
    )
    select item_id,sum(qty) delta,bool_or(added) added from differences group by item_id order by item_id
  loop
    perform 1 from public.items where id=change.item_id and (active or (not change.added and change.delta>=0))
      and qty+change.delta between 0 and 2147483647 for update;
    if not found then raise exception 'Insufficient stock or inactive item #%',change.item_id; end if;
    if change.delta<>0 then
      update public.items set qty=qty+change.delta,updated_at=now() where id=change.item_id;
      insert into public.stock_movements(item_id,delta,reason,ref_id,note,by_user)
        values(change.item_id,change.delta,'sale',target::text,'Bill edited',auth.uid());
    end if;
  end loop;

  delete from public.bill_items bi where bill_id=target
    and not exists(select 1 from jsonb_to_recordset(lines) l(id bigint) where l.id=bi.id);
  update public.bill_items bi set qty=l.qty,line_total=bi.unit_price*l.qty
    from jsonb_to_recordset(lines) l(id bigint,qty integer) where bi.bill_id=target and bi.id=l.id;
  insert into public.bill_items(bill_id,item_id,description,part_number,mrp,qty,unit_price,line_total,source)
    select target,i.id,i.brand||' '||i.description,i.part_number,i.mrp,l.qty,l.price,l.price*l.qty,'manual'
    from jsonb_to_recordset(lines) l(id bigint,item_id bigint,qty integer,price numeric)
    join public.items i on i.id=l.item_id where l.id is null;
  select sum(line_total) into subtotal from public.bill_items where bill_id=target;
  grand := subtotal+coalesce(b.pkg_fwd,0)-coalesce(b.scheme,0)+coalesce(b.round_off,0);
  if grand<0 then raise exception 'Bill total cannot be negative'; end if;
  net_change := grand-paid-b.total+coalesce(b.received,case when b.payment_mode='credit' then 0 else b.total end);
  if net_change<>0 then
    if b.customer_id is null then raise exception 'No linked customer. Keep the original balance.'; end if;
    update public.customers set balance=balance+net_change,updated_at=now() where id=b.customer_id;
  end if;
  update public.bills set items_total=subtotal,total=grand,received=paid,
    balance_after=coalesce(b.previous_balance,0)+grand-paid,revision=revision+1 where id=target;
end $$;

create function public.edit_bill(target bigint, expected integer, lines jsonb, paid numeric) returns void
language sql security invoker set search_path = '' as $$
  select private.edit_bill(target,expected,lines,paid);
$$;
revoke execute on function private.edit_bill(bigint,integer,jsonb,numeric),public.edit_bill(bigint,integer,jsonb,numeric),
  private.remove_customers(bigint[]),public.remove_customers(bigint[]) from public,anon;
grant execute on function private.edit_bill(bigint,integer,jsonb,numeric),public.edit_bill(bigint,integer,jsonb,numeric),
  private.remove_customers(bigint[]),public.remove_customers(bigint[]) to authenticated;
