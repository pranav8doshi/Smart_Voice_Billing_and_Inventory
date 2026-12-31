-- Owner-only reporting. Price snapshots start at rollout and never rewrite a historical sale.
create table private.bill_events (
  id bigint generated always as identity primary key, bill bigint not null, at_time timestamptz default now(),
  actor text, kind text not null, before_row jsonb, after_row jsonb
);
create index bill_events_bill on private.bill_events(bill,id);
create table private.line_costs (line bigint primary key references public.bill_items(id) on delete cascade, cost numeric);
create table private.barcodes (item bigint primary key references public.items(id) on delete cascade, code text unique not null);
revoke all on private.bill_events,private.line_costs,private.barcodes from public,anon,authenticated;
create function private.log_bill_change() returns trigger language plpgsql security definer set search_path='' as $$
declare
  bid bigint;
  action text;
  prior jsonb;
  current_row jsonb;
begin
  if tg_table_name='bills' then
    if new.revision=old.revision then return null; end if;
    bid:=new.id;
    action:='Bill edited';
    prior:=to_jsonb(old)-array['customer_name','customer_phone','customer_address','customer_key'];
    current_row:=to_jsonb(new)-array['customer_name','customer_phone','customer_address','customer_key'];
  else
    bid:=coalesce(new.bill_id,old.bill_id);
    if tg_op='INSERT' then
      insert into private.line_costs select new.id,cost_price from public.items where id=new.item_id;
      -- A new checkout starts with a zero total and null received amount.
      if not exists(select 1 from public.bills where id=bid and received is not null) then return null; end if;
    end if;
    if tg_op<>'INSERT' then prior:=to_jsonb(old)-'heard_text'; end if;
    if tg_op<>'DELETE' then current_row:=to_jsonb(new)-'heard_text'; end if;
    if prior is not distinct from current_row then return null; end if;
    action:=case tg_op when 'INSERT' then 'Added' when 'DELETE' then 'Removed' else 'Changed' end;
  end if;
  insert into private.bill_events(bill,actor,kind,before_row,after_row)
    values(bid,coalesce((select name from public.profiles where user_id=auth.uid()),'System'),action,prior,current_row);
  return null;
end $$;
revoke execute on function private.log_bill_change() from public,anon,authenticated;
create trigger bill_audit after update of revision on public.bills for each row execute function private.log_bill_change();
create trigger sale_audit after insert or delete or update of qty,unit_price,mrp,discount_pct,description,part_number,model_text
  on public.bill_items for each row execute function private.log_bill_change();

-- Ignore separator and case differences while retaining all letters and digits.
create function private.invoice_key(raw text) returns text language sql immutable set search_path='' as $$
  select nullif(regexp_replace(lower(raw),'[[:space:]/_.-]+','','g'),'')
$$;
create or replace function private.check_purchase_number() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if private.invoice_key(new.invoice_no) is null or new.cancelled_at is not null then return new; end if;
  if tg_op='UPDATE' and old.cancelled_at is null and (old.invoice_no,old.supplier_norm) is not distinct from (new.invoice_no,new.supplier_norm) then return new; end if;
  perform pg_advisory_xact_lock(hashtext('shop.record_purchase'));
  if exists(select from public.purchases p where p.id<>new.id and p.cancelled_at is null
    and private.invoice_key(p.supplier_norm)=private.invoice_key(new.supplier_norm)
    and private.invoice_key(p.invoice_no)=private.invoice_key(new.invoice_no)) then
    raise exception 'DUPLICATE: Open the existing supplier bill to correct it.';
  end if;
  return new;
end $$;
create trigger purchase_reactivation before update of cancelled_at on public.purchases
  for each row when (old.cancelled_at is not null and new.cancelled_at is null) execute function private.check_purchase_number();

create function private.shop_tools(task text, args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  target bigint:=(args->>'id')::bigint;
  day_start timestamptz:=(args->>'day')::date::timestamp at time zone 'Asia/Kolkata';
  sku text:=nullif(trim(args->>'code'),'');
  result jsonb;
begin
  if public.is_member() is not true then raise exception 'Login required'; end if;
  if task='catalog' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'brand',brand,'description',description,
      'part_number',part_number,'vehicle_models',vehicle_models,'mrp',mrp,'qty',qty,'min_qty',min_qty,
      'rack_location',rack_location,'barcode',b.code) order by brand,description,i.id)
      from public.items i left join private.barcodes b on i.id=b.item),'[]');
  end if;
  if public.is_owner() is not true then raise exception 'Owner only'; end if;
  if task='label' then
    if length(sku)>96 or length(args->>'rack')>80 then raise exception 'Label too long'; end if;
    update public.items set rack_location=nullif(trim(args->>'rack'),''),updated_at=now() where id=target;
    if not found then raise exception 'Item no longer exists'; end if;
    if sku is null then delete from private.barcodes where item=target;
    else
      insert into private.barcodes values(target,sku) on conflict(item) do update set code=excluded.code;
    end if;
    return 'true';
  elsif task='duplicate' then
    return coalesce((select jsonb_build_object('id',id,'number',invoice_no,'date',invoice_date)
      from public.purchases where cancelled_at is null and id is distinct from target
        and private.invoice_key(invoice_no)=private.invoice_key(args->>'number')
        and private.invoice_key(supplier_norm)=private.invoice_key(args->>'supplier') limit 1),'null');
  elsif task='item' then
    return jsonb_build_object('movements',coalesce((select jsonb_agg(jsonb_build_object(
      'at',m.created_at,'reason',m.reason,'delta',delta,'ref',ref_id,'note',note,'actor',p.name)
      order by m.created_at desc,m.id desc) from public.stock_movements m left join public.profiles p on p.user_id=m.by_user
      where m.item_id=target),'[]'),
      'prices',coalesce((select jsonb_agg(jsonb_build_object('day',coalesce(p.invoice_date,(p.created_at at time zone 'Asia/Kolkata')::date),
        'supplier',p.supplier_name,'invoice',p.invoice_no,'qty',l.qty,'rate',l.rate)
        order by coalesce(p.invoice_date,(p.created_at at time zone 'Asia/Kolkata')::date) desc,p.id desc,l.id desc)
        from public.purchase_items l join public.purchases p on p.id=l.purchase_id where l.item_id=target and p.cancelled_at is null),'[]'));
  elsif task='bill' then
    return jsonb_build_object('events',coalesce((select jsonb_agg(to_jsonb(e) order by id desc)
      from private.bill_events e where bill=target),'[]'),
      'lines',(select jsonb_agg(jsonb_build_object('name',l.description,'qty',l.qty,'sale',l.line_total,
        'cost',coalesce(c.cost,i.cost_price),'estimated',c.cost is null) order by l.id)
        from public.bill_items l left join private.line_costs c on c.line=l.id left join public.items i on i.id=l.item_id
        where l.bill_id=target));
  elsif task='planning' then
    with sales as (
      select item_id,max(created_at) last_sale,sum(qty) filter(where created_at>=now()-interval '30 days') sold
      from public.bill_items l join public.bills b on b.id=l.bill_id group by item_id)
    select jsonb_agg(jsonb_build_object('id',i.id,'name',i.brand||' '||i.description,'part',part_number,
      'rack',rack_location,'age',greatest(0,floor(extract(epoch from now()-coalesce(last_sale,i.created_at))/86400)),
      'last',last_sale,'sold',coalesce(sold,0),'qty',qty,'min',min_qty,'cost',cost_price))
    into result from public.items i left join sales s on s.item_id=i.id;
    return coalesce(result,'[]');
  elsif task='closing' then
    if day_start is null then raise exception 'Choose a date'; end if;
    with flows as (
      select case payment_mode when 'cash' then 'Cash' when 'upi' then 'UPI' else 'Unassigned' end method,
        coalesce(received,case when payment_mode='credit' then 0 else total end) receipts,
        0 collections,0 payouts,total sales,1 bills from public.bills where bill_date=(args->>'day')::date
      union all select method,0,case when supplier_id is null then amount else 0 end,
        case when supplier_id is not null then amount else 0 end,0,0
        from private.account_payments where created_at>=day_start and created_at<day_start+interval '24 hours')
    select jsonb_agg(to_jsonb(x)) into result from (
      select method,sum(receipts) receipts,sum(collections) collections,sum(payouts) payouts,sum(sales) sales,sum(bills) bills
      from flows group by method) x;
    return coalesce(result,'[]');
  end if;
  raise exception 'Unknown report';
end $$;
create function public.shop_tools(task text,args jsonb default '{}') returns jsonb language sql security invoker set search_path=''
  as $$ select private.shop_tools(task,args) $$;
revoke all on function private.shop_tools(text,jsonb),public.shop_tools(text,jsonb) from public,anon;
grant execute on function private.shop_tools(text,jsonb),public.shop_tools(text,jsonb) to authenticated;

-- Offline receipts use the same idempotent checkout and original prices.
create function private.sync_receipt(payload jsonb) returns bigint language plpgsql security definer set search_path='' as $$
declare
  token uuid:=(payload->>'request_id')::uuid;
  l record;
begin
  if public.is_member() is not true or token is null or (payload->>'operator')::uuid is distinct from auth.uid() then raise exception 'Login required'; end if;
  perform pg_advisory_xact_lock(hashtext(token::text));
  if exists(select from private.checkout_requests where staff_id=auth.uid() and request_id=token)
    then return private.checkout(payload); end if;
  for l in select * from jsonb_to_recordset(payload->'lines') r(item_id bigint,unit_price numeric) order by item_id loop
    perform 1 from public.items where id=l.item_id and mrp=l.unit_price for update;
    if not found then raise exception 'Price changed or item removed. Review this receipt.'; end if;
  end loop;
  return private.checkout(payload);
end $$;
create function public.sync_receipt(payload jsonb) returns bigint language sql security invoker set search_path=''
  as $$ select private.sync_receipt(payload) $$;
revoke all on function private.sync_receipt(jsonb),public.sync_receipt(jsonb) from public,anon;
grant execute on function private.sync_receipt(jsonb),public.sync_receipt(jsonb) to authenticated;
notify pgrst, 'reload schema';
