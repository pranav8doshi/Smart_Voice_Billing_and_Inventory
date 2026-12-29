-- Retain the bill number and deletion audit without retaining customer details.
create table private.deleted_bills (
  id bigint primary key,
  bill_no bigint unique,
  deleted_by uuid not null,
  deleted_at timestamptz not null default now()
);
revoke all on private.deleted_bills from public, anon, authenticated;

create or replace function public.next_bill_no() returns bigint
language sql stable security definer set search_path = '' as $$
  select case when public.is_member() then 1 + greatest(
    coalesce((select max(bill_no) from public.bills), 0),
    coalesce((select max(bill_no) from private.deleted_bills), 0)) end;
$$;

-- Keep the existing checkout transaction, including its bill-number lock.
do $migration$
declare
  src text := pg_get_functiondef('public.submit_bill(jsonb)'::regprocedure);
  auto_no text := 'select coalesce(max(bill_no), 0) + 1 into v_bill_no from public.bills;';
  manual_no text := 'if exists (select 1 from public.bills where bill_no = v_bill_no) then';
begin
  if strpos(src, auto_no) = 0 or strpos(src, manual_no) = 0 then
    raise exception 'Unexpected submit_bill numbering logic';
  end if;
  src := replace(src, auto_no, 'v_bill_no := public.next_bill_no();');
  execute replace(src, manual_no,
    'if exists (select 1 from public.bills where bill_no = v_bill_no)
        or exists (select 1 from private.deleted_bills where bill_no = v_bill_no) then');
end $migration$;

create function private.delete_bills(bill_ids bigint[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  affected integer;
begin
  if auth.uid() is null or public.is_owner() is not true then
    raise exception 'Owner only' using errcode = '42501';
  end if;
  if bill_ids is null or cardinality(bill_ids) not between 1 and 100 then
    raise exception 'Select 1 to 100 bills';
  end if;
  perform pg_advisory_xact_lock(hashtext('bills.bill_no'));
  perform id from public.bills where id = any(bill_ids) order by id for update;
  get diagnostics affected = row_count;
  if affected <> cardinality(bill_ids) then
    raise exception 'Selection changed. Refresh Past Bills and try again.';
  end if;

  insert into private.deleted_bills(id, bill_no, deleted_by)
    select id, bill_no, auth.uid() from public.bills where id = any(bill_ids);

  -- Reverse only these transactions. Keep later payments and manual adjustments.
  update public.customers c set balance = c.balance - d.net, updated_at = now()
  from (select customer_id, sum(total - coalesce(received, case when payment_mode = 'credit' then 0 else total end)) net
        from public.bills where id = any(bill_ids) group by customer_id) d
  where c.id = d.customer_id and d.net <> 0;

  update public.items i set qty = i.qty + d.units, updated_at = now()
  from (select item_id, sum(qty) units from public.bill_items where bill_id = any(bill_ids) group by item_id) d
  where i.id = d.item_id;

  -- Keep the stock trail but exclude cancelled sales from sales velocity.
  update public.stock_movements m set reason = 'adjust', note = concat_ws(' · ', m.note, 'Cancelled sale')
    from public.bills b where b.id = any(bill_ids) and m.reason = 'sale' and m.ref_id = b.id::text;
  insert into public.stock_movements(item_id, delta, reason, ref_id, note, by_user)
    select item_id, qty, 'return', bill_id::text, 'Bill deleted', auth.uid()
    from public.bill_items where bill_id = any(bill_ids);
  delete from public.bills where id = any(bill_ids);
  return affected;
end $$;

create function public.delete_bills(bill_ids bigint[]) returns integer
language sql security invoker set search_path = '' as $$
  select private.delete_bills(bill_ids);
$$;
revoke execute on function private.delete_bills(bigint[]), public.delete_bills(bigint[]) from public, anon;
grant execute on function private.delete_bills(bigint[]), public.delete_bills(bigint[]) to authenticated;
