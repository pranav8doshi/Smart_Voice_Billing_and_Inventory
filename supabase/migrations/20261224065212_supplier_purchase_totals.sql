create or replace view private.account_list as
with profiles as (
  select 'customer'::text kind, id, name, phone, address, archived, balance, null::numeric opening from public.customers
  union all select 'supplier',id,name,phone,address,archived,null,opening from private.suppliers
), activity as (
  select kind,account_id, max(day) last_date,count(*) transactions,
    sum(case when historical then 0 else charge-paid end) net,
    sum(charge) filter (where category='Purchase') purchased
  from private.account_entries group by kind,account_id
)
select p.kind,p.id,p.name,p.phone,p.address,p.archived,a.last_date,coalesce(a.transactions,0) transactions,
  coalesce(p.balance,p.opening+coalesce(a.net,0)) balance,coalesce(p.opening,p.balance-coalesce(a.net,0)) opening,
  case when p.kind='supplier' then coalesce(a.purchased,0) end total_purchased
from profiles p left join activity a on a.kind=p.kind and a.account_id=p.id;
