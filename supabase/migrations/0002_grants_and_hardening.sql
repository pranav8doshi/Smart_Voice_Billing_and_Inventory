-- Explicit Data API grants + policy hardening.
-- Since 2026-05-30, new Supabase projects no longer auto-grant new public tables to anon/authenticated/service_role,
-- so every grant the app needs is listed here. Safe to run on top of 0001 (idempotent where it matters).

-- ───────── schema + service role (server routes use the secret key → service_role) ─────────
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- ───────── anon: nothing ─────────
revoke all on all tables in schema public from anon;

-- ───────── authenticated: only what the browser app reads/writes (RLS limits rows) ─────────
grant select, update on public.profiles to authenticated;

-- items: no cost_price / mechanic_price for the authenticated role (owner reads those via owner_items()/dashboard()).
revoke all on public.items from authenticated;
grant select (id, brand, brand_norm, part_number, vehicle_models, description, description_norm, category,
  keywords, mrp, customer_price, qty, min_qty, rack_location, active, search_text, created_at, updated_at)
  on public.items to authenticated;
grant update (customer_price, min_qty, rack_location, active, updated_at, description, keywords, part_number,
  vehicle_models, category, brand) on public.items to authenticated; -- RLS: owner only. qty only via change_stock()

grant select, update on public.item_aliases to authenticated;      -- RLS: update owner only
grant select on public.recording_sessions to authenticated;          -- writes happen server-side
grant select on public.bills, public.bill_items to authenticated;    -- writes only via submit_bill()
grant select on public.stock_movements, public.lost_sales to authenticated; -- RLS: owner only

-- ───────── functions: nothing callable by PUBLIC/anon; explicit list for authenticated ─────────
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.is_owner(), public.is_member(), public.join_words(text[]),
  public.search_items(text, integer), public.submit_bill(jsonb),
  public.change_stock(bigint, integer, text, text), public.owner_items(),
  public.dashboard(integer, integer), public.ai_accuracy(integer)
  to authenticated;
-- Future functions are not callable by default.
alter default privileges in schema public revoke execute on functions from public, anon;

-- ───────── policies: TO authenticated, cached auth.uid(), WITH CHECK on updates ─────────
drop policy if exists profiles_read on public.profiles;
drop policy if exists profiles_owner_update on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_owner()));
create policy profiles_owner_update on public.profiles for update to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));

drop policy if exists items_read on public.items;
drop policy if exists items_owner_write on public.items;
create policy items_read on public.items for select to authenticated using ((select public.is_member()));
create policy items_owner_update on public.items for update to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));

drop policy if exists aliases_read on public.item_aliases;
drop policy if exists aliases_owner_write on public.item_aliases;
create policy aliases_read on public.item_aliases for select to authenticated using ((select public.is_member()));
create policy aliases_owner_update on public.item_aliases for update to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));

drop policy if exists sessions_read on public.recording_sessions;
drop policy if exists sessions_update_own on public.recording_sessions; -- server-only writes
create policy sessions_read on public.recording_sessions for select to authenticated
  using (staff_id = (select auth.uid()) or (select public.is_owner()));

drop policy if exists bills_read on public.bills;
drop policy if exists bill_items_read on public.bill_items;
create policy bills_read on public.bills for select to authenticated
  using (staff_id = (select auth.uid()) or (select public.is_owner()));
create policy bill_items_read on public.bill_items for select to authenticated using (
  exists (select 1 from public.bills b where b.id = bill_id
          and (b.staff_id = (select auth.uid()) or (select public.is_owner()))));

drop policy if exists movements_owner_read on public.stock_movements;
drop policy if exists lost_owner_read on public.lost_sales;
create policy movements_owner_read on public.stock_movements for select to authenticated using ((select public.is_owner()));
create policy lost_owner_read on public.lost_sales for select to authenticated using ((select public.is_owner()));

-- Backfill: if accounts were created (e.g. in the Supabase dashboard) before 0001 ran, the signup trigger never
-- fired for them. Make the earliest existing account the owner when there is no owner yet.
insert into public.profiles (user_id, name, role)
select u.id, coalesce(u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)), 'owner'
from auth.users u
where not exists (select 1 from public.profiles where role = 'owner')
order by u.created_at
limit 1
on conflict (user_id) do nothing;

-- Foreign-key indexes (Postgres doesn't create them automatically).
create index if not exists item_aliases_item on public.item_aliases (item_id);
create index if not exists bills_session on public.bills (session_id);
create index if not exists bills_staff on public.bills (staff_id, created_at desc);
create index if not exists lost_sales_created on public.lost_sales (created_at);
