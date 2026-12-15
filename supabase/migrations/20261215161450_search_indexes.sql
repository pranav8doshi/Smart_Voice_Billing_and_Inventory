-- Complete the OR filters used by Customers and Past Bills. pg_trgm is installed in 0001.
create index if not exists customers_key_trgm on public.customers using gin (customer_key gin_trgm_ops);
create index if not exists customers_address_trgm on public.customers using gin (address gin_trgm_ops);
create index if not exists bills_customer_name_trgm on public.bills using gin (customer_name gin_trgm_ops);
create index if not exists bills_customer_phone_trgm on public.bills using gin (customer_phone gin_trgm_ops);
