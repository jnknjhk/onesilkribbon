-- OSR-16: customer_summary contains all customer emails, names and spend.
-- Explicitly revoke it from PUBLIC as well as anon/authenticated, in one
-- transaction, so a historical grant to PUBLIC cannot keep exposing the view.
begin;

revoke all on table public.customer_summary
  from public, anon, authenticated;
grant select on table public.customer_summary to service_role;

notify pgrst, 'reload schema';
commit;
