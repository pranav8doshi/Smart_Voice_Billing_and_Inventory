-- submit_bill resolves the balance before the invoice trigger runs. Match local digits there too.
create or replace function public.customer_key(p_name text, p_phone text) returns text
language sql immutable set search_path = '' as $$
  with normalized as (
    select regexp_replace(translate(coalesce(p_phone, ''),
      U&'\0966\0967\0968\0969\096A\096B\096C\096D\096E\096F', '0123456789'), '\D', '', 'g') as digits
  )
  select case
    when length(digits) >= 6 then 'p:' || right(digits, 10)
    when nullif(trim(coalesce(p_name, '')), '') is not null then 'n:' || lower(regexp_replace(trim(p_name), '\s+', ' ', 'g'))
    else null end
  from normalized;
$$;

-- Validate new writes without changing historical invoices or rewriting legacy profiles.
create or replace function public.validate_customer_mobile() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  mobile text;
begin
  if tg_table_name = 'customers' then
    new.name := btrim(new.name);
    if new.name is null or new.name !~ '[^[:space:]]' then
      raise exception 'Customer name is required';
    end if;
    if new.balance = 'NaN'::numeric then raise exception 'Invalid customer balance'; end if;
    mobile := new.phone;
  else
    mobile := new.customer_phone;
    if new.payment_mode in ('cash', 'upi') and new.customer_id is null
       and nullif(btrim(new.customer_name), '') is null
       and nullif(btrim(new.customer_address), '') is null
       and nullif(btrim(mobile), '') is null then
      return new;
    end if;
  end if;

  mobile := translate(btrim(mobile), U&'\0966\0967\0968\0969\096A\096B\096C\096D\096E\096F', '0123456789');
  mobile := regexp_replace(mobile, '^\+91[[:space:]-]?', '');
  if mobile is null or mobile !~ '^[0-9]([[:space:]-]?[0-9]){9}$' then
    raise exception 'Enter a 10-digit mobile number';
  end if;
  mobile := regexp_replace(mobile, '[[:space:]-]', '', 'g');
  if tg_table_name = 'customers' then
    new.phone := mobile;
  else
    new.customer_phone := mobile;
  end if;
  new.customer_key := 'p:' || mobile;
  return new;
end $$;

revoke execute on function public.validate_customer_mobile() from public, anon, authenticated;
create trigger validate_profile_mobile before insert or update on public.customers
  for each row execute function public.validate_customer_mobile();
create trigger validate_bill_mobile before insert on public.bills
  for each row execute function public.validate_customer_mobile();

-- Check changed values only so a legacy catalog entry cannot block an unrelated stock movement.
create or replace function public.validate_catalog_prices() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.discount_pct not between 0 and 100 then raise exception 'Invalid discount percentage'; end if;
  if new.cost_price < 0 or new.cost_price = 'NaN'::numeric then raise exception 'Invalid cost price'; end if;
  if new.mrp = 'NaN'::numeric then raise exception 'Invalid MRP'; end if;
  return new;
end $$;
revoke execute on function public.validate_catalog_prices() from public, anon, authenticated;
create trigger validate_catalog_prices before insert or update of discount_pct, cost_price, mrp on public.items
  for each row execute function public.validate_catalog_prices();
