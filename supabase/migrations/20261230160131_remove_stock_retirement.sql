-- Older deployed clients still read items.active. Keep their queries working
-- but reject attempts to hide a product, including via old spreadsheet clients.
-- Validation fails rather than silently changing any previously retired stock.
alter table public.items add constraint stock_items_cannot_be_retired check (active is true);
