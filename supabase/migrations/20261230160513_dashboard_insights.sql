-- Extend the existing owner report in the same database snapshot. Daily sales
-- use the shop's local checkout day, matching the existing "today" figure.
create function private.dashboard_insights() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  result jsonb;
begin
  if public.is_owner() is not true then raise exception 'owner only' using errcode='42501'; end if;
  with daily as (
    select (created_at at time zone 'Asia/Kolkata')::date as day,
      count(*) as bills, sum(total) as sales,
      sum(total) filter(where payment_mode='cash') as cash,
      sum(total) filter(where payment_mode='upi') as upi,
      sum(total) filter(where payment_mode='credit') as credit
    from public.bills
    where created_at >= ((today-59)::timestamp at time zone 'Asia/Kolkata')
      and created_at < ((today+1)::timestamp at time zone 'Asia/Kolkata')
    group by 1
  )
  select jsonb_build_object(
    'daily', (select jsonb_agg(jsonb_build_object(
      'day',today-n,'bills',coalesce(bills,0),'sales',coalesce(sales,0),
      'cash',coalesce(cash,0),'upi',coalesce(upi,0),'credit',coalesce(credit,0)
    ) order by n desc) from generate_series(0,59) n left join daily on day=today-n),
    'first_day', (select (min(created_at) at time zone 'Asia/Kolkata')::date from public.bills),
    'accounts', (select jsonb_build_object(
      'due',coalesce(sum(balance) filter(where balance>0),0),
      'customers',count(*) filter(where balance>0),
      'advance',coalesce(-sum(balance) filter(where balance<0),0)
    ) from public.customers),
    'products', (select count(*) from public.items),
    'missing_cost', (select count(*) from public.items where qty>0 and cost_price is null)
  ) into result;
  return result;
end $$;
revoke execute on function private.dashboard_insights() from public,anon;
grant execute on function private.dashboard_insights() to authenticated,service_role;

create or replace function public.dashboard(p_window_days integer default 30, p_slow_min_sales integer default 5)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.dashboard($1,$2) || private.dashboard_insights();
$$;
notify pgrst,'reload schema';
