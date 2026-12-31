-- Aggregate invoice sales once for both windows and the last sale date.
create or replace function private.dashboard(p_window_days integer default 30, p_slow_min_sales integer default 5)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, extensions, pg_temp as $$
declare v jsonb;
begin
  if not public.is_owner() then raise exception 'owner only'; end if;
  with sales as (
    select item_id, max(created_at) as last_sale,
      (sum(-delta) filter (where created_at >= now() - make_interval(days => p_window_days)))::numeric as sold_window,
      sum(-delta) filter (where created_at >= now() - interval '90 days') as sold_90d
    from private.invoice_sales where reason = 'sale' group by item_id
  ), stat as (
    select i.id, i.brand, i.description, i.vehicle_models, i.qty, i.min_qty, i.mrp, i.cost_price,
           coalesce(s.sold_window, 0) as sold_window,
           coalesce(s.sold_window, 0) / p_window_days as per_day,
           s.last_sale, coalesce(s.sold_90d, 0) as sold_90d
    from public.items i left join sales s on s.item_id = i.id
    where i.active
  )
  select jsonb_build_object(
    'today', (select jsonb_build_object('bills', count(*), 'total', coalesce(sum(total), 0))
              from public.bills where created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'),
    'stock_value_cost', (select coalesce(sum(qty * coalesce(cost_price, 0)), 0) from public.items where active),
    'stock_value_retail', (select coalesce(sum(qty * mrp), 0) from public.items where active),
    'out_of_stock', (select coalesce(jsonb_agg(to_jsonb(x) order by x.sold_window desc, x.brand), '[]')
                     from (select id, brand, description, vehicle_models, qty, min_qty, sold_window from stat where qty <= 0) x),
    'below_min', (select coalesce(jsonb_agg(to_jsonb(x) order by x.qty, x.brand), '[]')
                  from (select id, brand, description, vehicle_models, qty, min_qty, sold_window
                        from stat where qty > 0 and qty < min_qty) x),
    'runs_out_soon', (select coalesce(jsonb_agg(to_jsonb(x) order by x.days_cover), '[]')
                      from (select id, brand, description, qty, sold_window,
                                   round(qty / nullif(per_day, 0), 1) as days_cover
                            from stat where qty > 0 and sold_90d >= p_slow_min_sales and per_day > 0
                              and qty / per_day <= 14) x),
    'top_movers', (select coalesce(jsonb_agg(to_jsonb(x) order by x.sold_window desc), '[]')
                   from (select id, brand, description, qty, sold_window from stat
                         where sold_window > 0 order by sold_window desc limit 15) x),
    'dead_stock', (select coalesce(jsonb_agg(to_jsonb(x) order by x.value_cost desc), '[]')
                   from (select id, brand, description, qty, last_sale,
                                qty * coalesce(cost_price, mrp) as value_cost
                         from stat where qty > 0 and (last_sale is null or last_sale < now() - interval '90 days')
                         order by value_cost desc limit 30) x),
    'lost_sales', (select coalesce(jsonb_agg(to_jsonb(x) order by x.times desc), '[]')
                   from (select coalesce(i.brand || ' ' || i.description, l.mention) as label, l.reason, count(*) as times,
                                max(l.created_at) as last_at
                         from public.lost_sales l left join public.items i on i.id = l.item_id
                         where l.created_at >= now() - interval '30 days'
                         group by 1, 2 order by times desc limit 30) x)
  ) into v
  from (select 1) one;
  return v;
end
$$;
