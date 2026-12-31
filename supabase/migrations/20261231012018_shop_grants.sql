-- Match the grants in a clean install, including databases created with
-- Supabase's older automatic public-schema grants.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

revoke all on public.bill_items, public.bills, public.customers, public.item_aliases,
  public.items_price_backup, public.lost_sales, public.profiles, public.purchase_items,
  public.purchases, public.purchase_revisions, public.recording_sessions,
  public.role_changes, public.stock_movements, public.supplier_item_codes
  from public, anon, authenticated;

grant select on public.bill_items, public.bills, public.lost_sales, public.profiles,
  public.purchase_items, public.purchases, public.purchase_revisions,
  public.recording_sessions, public.role_changes, public.stock_movements,
  public.supplier_item_codes to authenticated;
grant select, update on public.item_aliases to authenticated;
grant select, insert, update, delete on public.customers to authenticated;

revoke all on all sequences in schema public from public, anon, authenticated;
grant usage, select on sequence public.customers_id_seq to authenticated;
