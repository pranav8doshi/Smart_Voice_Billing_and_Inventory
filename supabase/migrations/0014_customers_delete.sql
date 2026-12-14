-- Allow authenticated shop members to delete customers.
-- bills.customer_id has ON DELETE SET NULL, so historical bills remain intact.
grant delete on public.customers to authenticated;

drop policy if exists customers_delete on public.customers;
create policy customers_delete on public.customers for delete to authenticated
  using ((select public.is_member()));
