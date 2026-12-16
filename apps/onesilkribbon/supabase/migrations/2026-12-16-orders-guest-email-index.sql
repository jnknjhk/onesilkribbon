-- OSR-16: orders_guest_email_idx indexed lower(customer_email) while
-- claim_guest_orders and customer erasure filter on lower(btrim(customer_email)),
-- so the planner could not use the expression. Rebuild the partial index to
-- match the query exactly.
begin;
set local lock_timeout = '5s';

drop index if exists public.orders_guest_email_idx;
create index orders_guest_email_idx
  on public.orders (lower(btrim(customer_email)))
  where user_id is null;

notify pgrst, 'reload schema';
commit;
