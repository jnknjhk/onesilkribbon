-- OSR-04: new SKU codes must fit Google's g:id limit (1-50 ASCII characters).
-- Existing codes are deliberately not rewritten; the feed keeps code-based IDs
-- where compliant and falls back to the UUID elsewhere.
begin;

create or replace function public.admin_sku_code(p_slug text)
returns text language sql volatile as $$
  -- 37-character slug prefix + '-' + 12 hex characters = 50 characters.
  select substr(coalesce(nullif(btrim(p_slug), ''), 'product'), 1, 37) || '-' ||
    substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
$$;

revoke all on function public.admin_sku_code(text) from public, anon, authenticated;
grant execute on function public.admin_sku_code(text) to service_role;

notify pgrst, 'reload schema';
commit;
