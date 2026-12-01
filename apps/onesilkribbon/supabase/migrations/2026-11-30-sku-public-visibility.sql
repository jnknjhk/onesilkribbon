-- OSR-03: anonymous catalogue reads must respect both the SKU switch and its
-- parent product switch. Admin/service-role reads (inventory history, drafts)
-- are unaffected because service_role bypasses RLS.
begin;

-- Production may still carry an older permissive policy under another name.
-- Drop every SELECT/ALL policy that applies to the public roles, then create
-- the single catalogue policy. Admin reads use the service role, which
-- bypasses RLS and keeps drafts/inactive inventory available.
do $$
declare policy record;
begin
  for policy in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'product_skus'
      and cmd in ('SELECT', 'ALL')
      and roles && array['public', 'anon', 'authenticated']::name[]
  loop
    execute format('drop policy %I on public.product_skus', policy.policyname);
  end loop;
end $$;

create policy "Public read skus" on public.product_skus
  for select to anon, authenticated
  using (
    is_active = true
    and exists (
      select 1 from public.products p
      where p.id = product_skus.product_id and p.is_active = true
    )
  );

notify pgrst, 'reload schema';
commit;
