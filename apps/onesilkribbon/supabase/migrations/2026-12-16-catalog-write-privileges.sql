-- OSR-16: public catalogue tables should only carry SELECT privileges for
-- anon/authenticated. schema.sql never revoked write privileges on products
-- or product_skus, and the SKU visibility migration only cleaned product_skus
-- SELECT/ALL policies. Revoke everything, re-grant SELECT, and drop any legacy
-- non-SELECT policy that targets public roles on either table.
begin;

revoke all on table public.products, public.product_skus
  from public, anon, authenticated;
grant select on table public.products, public.product_skus
  to anon, authenticated;

do $$
declare
  policy record;
begin
  for policy in
    select tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and tablename in ('products', 'product_skus')
       and cmd <> 'SELECT'
       and roles && array['public', 'anon', 'authenticated']::name[]
  loop
    execute format('drop policy %I on public.%I', policy.policyname, policy.tablename);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
