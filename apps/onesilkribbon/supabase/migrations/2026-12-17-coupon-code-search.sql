-- OSR-17: admin coupon search in PostgREST must match hyphenless codes
-- (e.g. "osrk8xm" -> "OSR-K8XM7PR4") like the in-memory listCoupons filter.
-- A plain (non-generated) trigger-maintained column keeps backup exports
-- straightforward and stays NULL-safe for legacy rows.
begin;

alter table public.coupons add column if not exists code_search text;

create or replace function public.admin_coupon_code_search(p_code text)
returns text
language sql
immutable
as $$
  select lower(replace(coalesce(p_code, ''), '-', ''))
$$;

update public.coupons
   set code_search = public.admin_coupon_code_search(code)
 where code_search is distinct from public.admin_coupon_code_search(code);

create or replace function public.coupons_sync_code_search()
returns trigger
language plpgsql
as $$
begin
  new.code_search := public.admin_coupon_code_search(new.code);
  return new;
end $$;

drop trigger if exists coupons_sync_code_search on public.coupons;
create trigger coupons_sync_code_search
before insert or update of code on public.coupons
for each row execute function public.coupons_sync_code_search();

revoke all on function public.admin_coupon_code_search(text) from public, anon, authenticated;
revoke all on function public.coupons_sync_code_search() from public, anon, authenticated;
grant execute on function public.admin_coupon_code_search(text) to service_role;
grant execute on function public.coupons_sync_code_search() to service_role;

notify pgrst, 'reload schema';
commit;
