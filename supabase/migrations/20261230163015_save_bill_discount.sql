-- Preserve the entered percentage on new bills. Older clients and direct net
-- prices omit it, so they keep the existing display fallback.
do $migration$
declare
  src text := pg_get_functiondef('private.submit_bill(jsonb)'::regprocedure);
  original text := 'insert into public.bill_items (bill_id, item_id, description, part_number, mrp, qty, unit_price, line_total, source, heard_text)';
  replacement text := $body$
    if v_owner and v_line->>'discount_pct' is not null then
      if (v_line->>'discount_pct')::numeric not between 0 and 100
         or round((v_line->>'discount_pct')::numeric, 2) <> (v_line->>'discount_pct')::numeric
         or round(v_rate * (100 - (v_line->>'discount_pct')::numeric) / 100, 2) <> v_price then
        raise exception 'Discount does not match the net price. Check the rate and discount.';
      end if;
    end if;
    insert into public.bill_items (discount_pct, bill_id, item_id, description, part_number, mrp, qty, unit_price, line_total, source, heard_text)
    values (case when v_owner then (v_line->>'discount_pct')::numeric end, v_bill_id,$body$;
begin
  original := original || E'\n    values (v_bill_id,';
  src := replace(src, E'\r\n', E'\n');
  if strpos(src, original) = 0 then raise exception 'Unexpected submit_bill insert'; end if;
  execute replace(src, original, replacement);
end $migration$;
