-- OSR-16: production keeps product/SKU images in jsonb while the baseline uses
-- text[]. admin_media_usage used `= any(coalesce(images, '{}'::text[]))`, which
-- raises a type error on jsonb columns and makes media deletion return 500.
-- Compare through jsonb containment so both layouts use the same plan.
begin;

create or replace function public.admin_media_usage(p_url text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_url text := btrim(coalesce(p_url, ''));
  v_labels text[] := '{}';
  v_label text;
begin
  if v_url = '' then
    return '[]'::jsonb;
  end if;

  for v_label in
    select distinct x.label
      from (
        select '商品「' || p.name || '」' as label
          from products p
         where coalesce(to_jsonb(p.images), '[]'::jsonb) ? v_url
            or position(v_url in coalesce(p.attribute_config::text, '')) > 0
            or position(v_url in coalesce(p.specifications::text, '')) > 0
        union
        select '商品 SKU'
          from product_skus s
         where coalesce(to_jsonb(s.images), '[]'::jsonb) ? v_url
        union
        select '网站图片 ' || si.key
          from site_images si
         where si.url = v_url
        union
        select '文章「' || jp.title || '」'
          from journal_posts jp
         where jp.cover_image = v_url
            or position(v_url in coalesce(jp.sections::text, '')) > 0
      ) x
     order by x.label
  loop
    v_labels := array_append(v_labels, v_label);
  end loop;

  return to_jsonb(v_labels);
end $$;

revoke all on function public.admin_media_usage(text) from public, anon, authenticated;
grant execute on function public.admin_media_usage(text) to service_role;

notify pgrst, 'reload schema';
commit;
