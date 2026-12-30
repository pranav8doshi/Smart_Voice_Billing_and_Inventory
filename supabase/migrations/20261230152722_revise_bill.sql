-- Keep the four-argument editor available to older clients during rollout.
alter table public.bill_items add column model_text text, add column discount_pct numeric(5,2)
  check (discount_pct between 0 and 100);

create function private.revise_bill(target bigint, expected integer, lines jsonb, paid numeric, details jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.bills%rowtype;
  change record;
  h record;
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
  select * into h from jsonb_to_record(details) as d(
    bill_no bigint,bill_date date,customer_name text,customer_phone text,customer_address text,
    payment_mode text,pkg_fwd numeric,scheme numeric,round_off numeric);
  if h.bill_no is null or h.bill_no not between 1 and 9007199254740991
    or h.bill_date is null or not isfinite(h.bill_date)
    or h.payment_mode is null or h.payment_mode not in ('cash','upi','credit')
    or (h.payment_mode='credit' and b.customer_id is null and b.payment_mode<>'credit')
    or (nullif(h.customer_phone,'') is distinct from b.customer_phone
        and coalesce(h.customer_phone,'') !~ '^([0-9]{10})?$')
    or exists(select from unnest(array[h.pkg_fwd,h.scheme,h.round_off]) n
      where n is null or abs(n)>=100000000 or round(n,2)<>n)
    or h.pkg_fwd<0 or h.scheme<0 then raise exception 'Invalid bill details'; end if;
  if exists(select from public.bills where bill_no=h.bill_no and id<>target)
    or exists(select from private.deleted_bills where bill_no=h.bill_no) then
    raise exception 'Bill number % is already used', h.bill_no;
  end if;

  if exists (
    select 1 from jsonb_to_recordset(lines) l(id bigint,item_id bigint,qty integer,price numeric,
      mrp numeric,discount_pct numeric,description text)
    left join public.bill_items bi on bi.bill_id=target and bi.id=l.id
    where l.qty is null or l.qty<=0 or l.item_id is null or nullif(trim(l.description),'') is null
      or (l.id is not null and bi.item_id is distinct from l.item_id)
      or l.price is null or l.price<0 or l.price>=100000000 or round(l.price,2)<>l.price
      or l.mrp is null or l.mrp<0 or l.mrp>=100000000 or round(l.mrp,2)<>l.mrp
      or (l.discount_pct is not null and (l.discount_pct not between 0 and 100
        or round(l.discount_pct,2)<>l.discount_pct
        or round(l.mrp*(100-l.discount_pct)/100,2)<>l.price))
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
  update public.bill_items bi set qty=l.qty,unit_price=l.price,line_total=l.price*l.qty,
    mrp=l.mrp,discount_pct=l.discount_pct,description=trim(l.description),part_number=trim(l.part_number),model_text=trim(l.model_text)
    from jsonb_to_recordset(lines) l(id bigint,qty integer,price numeric,mrp numeric,
      discount_pct numeric,description text,part_number text,model_text text)
    where bi.bill_id=target and bi.id=l.id;
  insert into public.bill_items(bill_id,item_id,description,part_number,model_text,mrp,discount_pct,qty,unit_price,line_total,source)
    select target,l.item_id,trim(l.description),trim(l.part_number),trim(l.model_text),l.mrp,l.discount_pct,l.qty,l.price,l.price*l.qty,'manual'
    from jsonb_to_recordset(lines) l(id bigint,item_id bigint,qty integer,price numeric,mrp numeric,
      discount_pct numeric,description text,part_number text,model_text text) where l.id is null;
  select sum(line_total) into subtotal from public.bill_items where bill_id=target;
  grand := subtotal+h.pkg_fwd-h.scheme+h.round_off;
  if grand<0 then raise exception 'Bill total cannot be negative'; end if;
  net_change := grand-paid-b.total+coalesce(b.received,case when b.payment_mode='credit' then 0 else b.total end);
  if net_change<>0 then
    if b.customer_id is null then raise exception 'No linked customer. Keep the original balance.'; end if;
    update public.customers set balance=balance+net_change,updated_at=now() where id=b.customer_id;
  end if;
  update public.bills set bill_no=h.bill_no,bill_date=h.bill_date,payment_mode=h.payment_mode,
    customer_name=nullif(trim(h.customer_name),''),customer_phone=nullif(h.customer_phone,''),
    customer_address=nullif(trim(h.customer_address),''),pkg_fwd=h.pkg_fwd,scheme=h.scheme,round_off=h.round_off,
    items_total=subtotal,total=grand,received=paid,
    balance_after=coalesce(b.previous_balance,0)+grand-paid,revision=revision+1 where id=target;
end $$;

create function public.revise_bill(target bigint, expected integer, lines jsonb, paid numeric, details jsonb)
returns void language sql security invoker set search_path = '' as $$
  select private.revise_bill(target,expected,lines,paid,details);
$$;
revoke execute on function private.revise_bill(bigint,integer,jsonb,numeric,jsonb),
  public.revise_bill(bigint,integer,jsonb,numeric,jsonb) from public,anon;
grant execute on function private.revise_bill(bigint,integer,jsonb,numeric,jsonb),
  public.revise_bill(bigint,integer,jsonb,numeric,jsonb) to authenticated;
notify pgrst,'reload schema';
