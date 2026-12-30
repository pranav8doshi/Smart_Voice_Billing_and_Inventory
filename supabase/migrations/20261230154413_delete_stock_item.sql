-- Removing a product must not remove financial documents or sales history.
create table private.stock_deletions (
  item_id bigint primary key, deleted_by uuid not null, deleted_at timestamptz not null default now(),
  label text not null, part_number text, remaining_qty integer not null
);
revoke all on private.stock_deletions from public, anon, authenticated;

alter table public.bill_items alter column item_id drop not null,
  add column deleted_item_id bigint references private.stock_deletions(item_id),
  add check (num_nonnulls(item_id,deleted_item_id)=1);
alter table public.purchase_items alter column item_id drop not null,
  add column deleted_item_id bigint references private.stock_deletions(item_id),
  add check (num_nonnulls(item_id,deleted_item_id)=1);
alter table public.stock_movements alter column item_id drop not null,
  add column deleted_item_id bigint references private.stock_deletions(item_id),
  add check (num_nonnulls(item_id,deleted_item_id)=1);

create function private.delete_stock_item(target bigint, expected_qty integer, expected_name text,
  expected_brand text, expected_part text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  product public.items%rowtype;
begin
  if auth.uid() is null or public.is_owner() is not true then
    raise exception 'Owner only' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('bills.bill_no'));
  perform pg_advisory_xact_lock(hashtext('shop.record_purchase'));
  select * into product from public.items where id=target for update;
  if not found or product.qty is distinct from expected_qty or product.description is distinct from expected_name
    or product.brand is distinct from expected_brand or product.part_number is distinct from expected_part then
    raise exception 'Item changed or already deleted. Reload stock before deleting.';
  end if;

  insert into private.stock_deletions(item_id,deleted_by,label,part_number,remaining_qty)
    values(target,auth.uid(),concat_ws(' ',product.brand,product.description),product.part_number,product.qty);
  update public.bills set revision=revision+1 where id in
    (select bill_id from public.bill_items where item_id=target);
  update public.purchases set revision=revision+1 where id in
    (select purchase_id from public.purchase_items where item_id=target);
  update public.bill_items set deleted_item_id=target,item_id=null,
    part_number=coalesce(part_number,product.part_number),mrp=coalesce(mrp,product.mrp),
    model_text=coalesce(model_text,array_to_string(product.vehicle_models,', ')) where item_id=target;
  update public.purchase_items set deleted_item_id=target,item_id=null where item_id=target;
  update public.stock_movements set deleted_item_id=target,item_id=null where item_id=target;
  update public.lost_sales set item_id=null where item_id=target;
  delete from public.item_aliases where item_id=target;
  delete from public.supplier_item_codes where item_id=target;
  delete from public.items where id=target;
end $$;

create function public.delete_stock_item(target bigint, expected_qty integer, expected_name text,
  expected_brand text, expected_part text) returns void
language sql security invoker set search_path = '' as $$
  select private.delete_stock_item(target,expected_qty,expected_name,expected_brand,expected_part);
$$;
revoke execute on function private.delete_stock_item(bigint,integer,text,text,text),
  public.delete_stock_item(bigint,integer,text,text,text) from public,anon;
grant execute on function private.delete_stock_item(bigint,integer,text,text,text),
  public.delete_stock_item(bigint,integer,text,text,text) to authenticated;

-- Detached lines stay on the document. Never adjust or recreate a deleted product.
do $migration$
declare
  src text;
  f regprocedure;
begin
  foreach f in array array['private.edit_bill(bigint,integer,jsonb,numeric)'::regprocedure,
    'private.revise_bill(bigint,integer,jsonb,numeric,jsonb)'::regprocedure] loop
    src := pg_get_functiondef(f);
    if strpos(src,'l.item_id is null')=0 or strpos(src,'from differences group by')=0 then
      raise exception 'Check bill editor definition';
    end if;
    src := replace(src,'l.item_id is null','(l.item_id is null and bi.id is null)');
    execute replace(src,'from differences group by','from differences where item_id is not null group by');
  end loop;

  src := pg_get_functiondef('private.delete_bills(bigint[])'::regprocedure);
  if strpos(src,'from public.bill_items where bill_id = any(bill_ids);')=0 then raise exception 'Check bill cancellation'; end if;
  execute replace(src,'from public.bill_items where bill_id = any(bill_ids);',
    'from public.bill_items where bill_id = any(bill_ids) and item_id is not null;');

  src := pg_get_functiondef('private.write_purchase(jsonb,boolean,bigint,integer,boolean)'::regprocedure);
  if strpos(src,'changes group by item_id')=0 or strpos(src,'delete from public.purchase_items where purchase_id = v_id;')=0
    or strpos(src,'v_qty := (v_line')=0 then raise exception 'Check purchase editor'; end if;
  src := replace(src,'changes group by item_id','changes where item_id is not null group by item_id');
  src := replace(src,'delete from public.purchase_items where purchase_id = v_id;', $keep$
    if (select array_agg(id order by id) from public.purchase_items where purchase_id=v_id and item_id is null)
      is distinct from (select array_agg(x.history_id order by x.history_id)
        from jsonb_to_recordset(payload->'lines') x(history_id bigint) where x.history_id is not null)
      then raise exception 'Deleted stock lines changed. Reload this purchase.'; end if;
    select coalesce(sum(line_total),0) into v_total from public.purchase_items where purchase_id=v_id and item_id is null;
    delete from public.purchase_items where purchase_id=v_id and item_id is not null;
  $keep$);
  execute replace(src,'v_qty := (v_line', $skip$
    if v_line->>'history_id' is not null then
      if p_id is null then raise exception 'Invalid historical line'; end if;
      continue;
    end if;
    v_qty := (v_line$skip$);
end $migration$;
notify pgrst,'reload schema';
