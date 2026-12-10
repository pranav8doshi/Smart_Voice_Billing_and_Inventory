-- Staff cannot change prices: submit_bill ignores unit_price from non-owners and uses items.customer_price.
-- (Owner-only: price edits, stock in/out, bulk edit. Staff bills still reduce stock through sales.)

create or replace function public.submit_bill(payload jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_bill_id bigint;
  v_total numeric(12,2) := 0;
  v_line jsonb;
  v_item public.items%rowtype;
  v_qty integer;
  v_price numeric(10,2);
  v_session uuid := nullif(payload->>'session_id', '')::uuid;
begin
  if not public.is_member() then raise exception 'not authorized'; end if;
  if payload->>'payment_mode' not in ('cash','upi','credit') then raise exception 'invalid payment mode'; end if;
  if payload->>'payment_mode' = 'credit'
     and coalesce(nullif(trim(payload->>'customer_name'), ''), nullif(trim(payload->>'customer_phone'), '')) is null then
    raise exception 'credit bills need a customer name or phone';
  end if;
  if jsonb_array_length(coalesce(payload->'lines', '[]'::jsonb)) = 0 then raise exception 'bill has no items'; end if;

  if v_session is not null then
    perform 1 from public.recording_sessions s
      where s.id = v_session and s.status = 'review' and (s.staff_id = auth.uid() or public.is_owner())
      for update;
    if not found then raise exception 'session not found or already submitted'; end if;
  end if;

  insert into public.bills (session_id, staff_id, customer_name, customer_phone, payment_mode, total)
  values (v_session, auth.uid(), nullif(trim(payload->>'customer_name'), ''),
          nullif(trim(payload->>'customer_phone'), ''), payload->>'payment_mode', 0)
  returning id into v_bill_id;

  for v_line in select * from jsonb_array_elements(payload->'lines') loop
    v_qty := (v_line->>'qty')::integer;
    if v_qty is null or v_qty <= 0 then raise exception 'invalid qty'; end if;
    select * into v_item from public.items where id = (v_line->>'item_id')::bigint and active for update;
    if not found then raise exception 'item % not found', v_line->>'item_id'; end if;
    if v_item.qty < v_qty then
      raise exception 'insufficient stock for % (% %): have %, need %',
        v_item.id, v_item.brand, v_item.description, v_item.qty, v_qty;
    end if;
    -- Only the owner may change a price on the bill; staff bills always use the catalog price.
    if public.is_owner() then
      v_price := coalesce((v_line->>'unit_price')::numeric, v_item.customer_price);
      if v_price < 0 then raise exception 'price cannot be negative'; end if;
    else
      v_price := v_item.customer_price;
    end if;

    insert into public.bill_items (bill_id, item_id, description, qty, unit_price, line_total, source, heard_text)
    values (v_bill_id, v_item.id, v_item.brand || ' ' || v_item.description, v_qty, v_price, v_price * v_qty,
            coalesce(v_line->>'source', 'manual'), nullif(v_line->>'heard_text', ''));
    v_total := v_total + v_price * v_qty;

    update public.items set qty = qty - v_qty, updated_at = now() where id = v_item.id;
    insert into public.stock_movements (item_id, delta, reason, ref_id, by_user)
    values (v_item.id, -v_qty, 'sale', v_bill_id::text, auth.uid());

    -- alias learning: heard phrase → chosen item
    if coalesce(v_line->>'heard_key', '') <> '' then
      insert into public.item_aliases (phrase_key, phrase, item_id)
      values (v_line->>'heard_key', coalesce(v_line->>'heard_text', v_line->>'heard_key'), v_item.id)
      on conflict (phrase_key, item_id) do update
        set confirmations = public.item_aliases.confirmations + 1, last_used_at = now();
    end if;
  end loop;

  update public.bills set total = v_total where id = v_bill_id;

  insert into public.lost_sales (session_id, mention, item_id, reason)
  select v_session, l->>'mention', nullif(l->>'item_id', '')::bigint, l->>'reason'
  from jsonb_array_elements(coalesce(payload->'lost', '[]'::jsonb)) l
  where l->>'reason' in ('out_of_stock', 'not_carried') and coalesce(l->>'mention', '') <> '';

  if v_session is not null then
    update public.recording_sessions set status = 'submitted' where id = v_session;
  end if;
  return v_bill_id;
end $$;

revoke execute on function public.submit_bill(jsonb) from public, anon;
grant execute on function public.submit_bill(jsonb) to authenticated, service_role;
