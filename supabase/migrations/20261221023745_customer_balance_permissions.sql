-- Staff may maintain contacts. Only owners can delete them or set balances directly.
alter policy customers_delete on public.customers
  using ((select public.is_owner()));

-- This must run as the caller. A normal staff checkout writes through the trusted
-- SECURITY DEFINER submit_bill transaction, which calculates the balance itself.
create function private.guard_customer_balance() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user = 'authenticated' and not public.is_owner() and
     new.balance is distinct from (case when tg_op = 'INSERT' then 0 else old.balance end) then
    raise exception 'Only owners can change a customer balance directly.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function private.guard_customer_balance() from public, anon, authenticated;

create trigger guard_customer_balance before insert or update of balance on public.customers
  for each row execute function private.guard_customer_balance();
