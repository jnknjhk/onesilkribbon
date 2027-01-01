-- Round 3 deep audit fixes:
-- 1. Keep settings.admin_profit_v1 and its optimistic-lock revision in sync
--    when admin_sku_costs is written directly (e.g. product duplication), so an
--    open Profit tab cannot silently wipe copied SKU costs.
-- 2. Add pg_trgm GIN indexes on generated search columns used by /api/search.
-- 3. Include sold-out (< 1 m) silk-fabric SKUs in admin_dashboard() and
--    admin_paid_dashboard() lowStock counts even when low_stock_threshold = 0.
-- 4. Normalize leftover loopback media URLs (http://127.0.0.1:8100 / localhost)
--    in media, product_skus.images (jsonb), and products.images (text[]).
begin;

-- 1. Sync settings.admin_profit_v1 + rotate revision on direct admin_sku_costs writes.
create or replace function public.admin_bump_profit_revision_from_sku_costs()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_costs jsonb;
begin
  -- Skip when invoked indirectly from osr_sync_sku_costs (settings -> admin_sku_costs).
  if pg_trigger_depth() > 1 then
    return null;
  end if;

  select coalesce(jsonb_object_agg(sku_id::text, unit_cny::text), '{}'::jsonb)
    into v_costs
    from public.admin_sku_costs
   where unit_cny is not null;

  -- Preserve the exact '{"revision":"<uuid>",...}' prefix required by
  -- POST /api/admin/profit optimistic-lock LIKE check.
  update public.settings
     set value = '{"revision":' || to_jsonb(gen_random_uuid()::text)::text
              || ',"model":' || jsonb_set(value::jsonb -> 'model', '{costs}', v_costs, true)::text
              || '}'
   where key = 'admin_profit_v1'
     and jsonb_typeof(value::jsonb -> 'model') = 'object';

  return null;
end $$;

revoke all on function public.admin_bump_profit_revision_from_sku_costs() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.admin_sku_costs') is not null then
    drop trigger if exists osr_sync_profit_revision on public.admin_sku_costs;
    create trigger osr_sync_profit_revision
      after insert or update on public.admin_sku_costs
      for each statement
      execute function public.admin_bump_profit_revision_from_sku_costs();
  end if;
end $$;

-- 2. Trigram GIN indexes for generated ILIKE search columns (skipped when an
--    embedded test engine like PGlite does not ship pg_trgm).
do $$
declare
  v_trgm_schema text;
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_trgm') then
    create extension if not exists pg_trgm;
  end if;

  select n.nspname into v_trgm_schema
    from pg_extension e
    join pg_namespace n on n.oid = e.extnamespace
   where e.extname = 'pg_trgm';

  if v_trgm_schema is not null then
    if exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'products' and column_name = 'search_text'
    ) then
      execute format(
        'create index if not exists products_search_text_trgm_idx on public.products using gin (search_text %I.gin_trgm_ops)',
        v_trgm_schema
      );
    end if;

    if exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'product_skus' and column_name = 'colour_search'
    ) then
      execute format(
        'create index if not exists product_skus_colour_search_trgm_idx on public.product_skus using gin (colour_search %I.gin_trgm_ops)',
        v_trgm_schema
      );
    end if;

    if exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'product_skus' and column_name = 'search_text'
    ) then
      execute format(
        'create index if not exists product_skus_search_text_trgm_idx on public.product_skus using gin (search_text %I.gin_trgm_ops)',
        v_trgm_schema
      );
    end if;
  end if;
end $$;

-- 3. Align admin_dashboard() and admin_paid_dashboard() lowStock with silk-fabric < 1 m sold-out rule.
create or replace function public.admin_dashboard()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_threshold int;
  v_today date := (now() at time zone 'Europe/London')::date;
  v_result jsonb;
begin
  select coalesce(
    (
      select case
        when value ~ '^\s*-?[0-9]+'
          then substring(value from '^\s*-?[0-9]+')::int
      end
      from settings where key = 'low_stock_threshold'
    ),
    3
  ) into v_threshold;
  v_threshold := coalesce(v_threshold, 3);

  select jsonb_build_object(
    'todo', jsonb_build_object(
      'toShip', (
        select count(*)::int from orders where status = 'paid'
      ),
      'toShipOverdue', (
        select count(*)::int from orders
         where status = 'paid'
           and coalesce(paid_at, created_at) < now() - interval '2 days'
      ),
      'lowStock', (
        select count(*)::int
          from product_skus s
          join products p on p.id = s.product_id
         where s.is_active is not false
           and p.is_active is not false
           and s.price_gbp > 0
           and (
             coalesce(s.stock_qty, 0) <= v_threshold
             or (p.collection = 'silk-fabric' and coalesce(s.stock_qty, 0) < 1)
           )
      ),
      'lowStockThreshold', v_threshold,
      'needsReview', (
        select count(*)::int
          from orders o
         where o.status in ('paid', 'shipped', 'delivered')
           and not exists (select 1 from order_items i where i.order_id = o.id)
      ),
      'failedEmails', (
        select count(*)::int
          from email_log
         where status = 'failed'
           and created_at >= now() - interval '7 days'
      )
    ),
    'sales', (
      select jsonb_build_object(
        'today', jsonb_build_object(
          'revenue', round(coalesce(sum(total_gbp) filter (where day = v_today), 0), 2),
          'orders', (count(*) filter (where day = v_today))::int
        ),
        'd7', jsonb_build_object(
          'revenue', round(coalesce(sum(total_gbp) filter (where day >= v_today - 6), 0), 2),
          'orders', (count(*) filter (where day >= v_today - 6))::int
        ),
        'd30', jsonb_build_object(
          'revenue', round(coalesce(sum(total_gbp) filter (where day >= v_today - 29), 0), 2),
          'orders', (count(*) filter (where day >= v_today - 29))::int
        ),
        'all', jsonb_build_object(
          'revenue', round(coalesce(sum(total_gbp), 0), 2),
          'orders', count(*)::int
        )
      )
      from (
        select total_gbp, (created_at at time zone 'Europe/London')::date as day
          from orders
         where status in ('paid', 'shipped', 'delivered')
      ) revenue
    ),
    'productsActive', (
      select count(*)::int from products where is_active is not false
    ),
    'recent', coalesce((
      select jsonb_agg(to_jsonb(recent))
      from (
        select id, order_number, status, total_gbp, created_at, paid_at, customer_email, shipping_name
          from orders
         order by created_at desc, id desc
         limit 6
      ) recent
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end $$;

revoke all on function public.admin_dashboard() from public, anon, authenticated;
grant execute on function public.admin_dashboard() to service_role;

create or replace function public.admin_paid_dashboard()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_threshold int;
  v_today date := (now() at time zone 'Europe/London')::date;
  v_result jsonb;
begin
  select coalesce(
    (
      select case
        when value ~ '^\s*-?[0-9]+'
          then substring(value from '^\s*-?[0-9]+')::int
      end
      from settings where key = 'low_stock_threshold'
    ),
    3
  ) into v_threshold;
  v_threshold := coalesce(v_threshold, 3);

  select jsonb_build_object(
    'todo', jsonb_build_object(
      'toShip', (
        select count(*)::int from orders where status = 'paid'
      ),
      'toShipOverdue', (
        select count(*)::int from orders
         where status = 'paid'
           and coalesce(paid_at, created_at) < now() - interval '2 days'
      ),
      'lowStock', (
        select count(*)::int
          from product_skus s
          join products p on p.id = s.product_id
         where s.is_active is not false
           and p.is_active is not false
           and s.price_gbp > 0
           and (
             coalesce(s.stock_qty, 0) <= v_threshold
             or (p.collection = 'silk-fabric' and coalesce(s.stock_qty, 0) < 1)
           )
      ),
      'lowStockThreshold', v_threshold,
      'needsReview', (
        select count(*)::int
          from orders o
         where o.status in ('paid', 'shipped', 'delivered')
           and not exists (select 1 from order_items i where i.order_id = o.id)
      ),
      'failedEmails', (
        select count(*)::int
          from email_log
         where status = 'failed'
           and created_at >= now() - interval '7 days'
      )
    ),
    'salesBasis', 'paid',
    'sales', (
      select jsonb_build_object(
        'today', jsonb_build_object(
          'revenue', round(coalesce(sum(total_gbp) filter (where day = v_today), 0), 2),
          'orders', (count(*) filter (where day = v_today))::int
        ),
        'd7', jsonb_build_object(
          'revenue', round(coalesce(sum(total_gbp) filter (where day >= v_today - 6), 0), 2),
          'orders', (count(*) filter (where day >= v_today - 6))::int
        ),
        'd30', jsonb_build_object(
          'revenue', round(coalesce(sum(total_gbp) filter (where day >= v_today - 29), 0), 2),
          'orders', (count(*) filter (where day >= v_today - 29))::int
        ),
        'all', jsonb_build_object(
          'revenue', round(coalesce(sum(total_gbp), 0), 2),
          'orders', count(*)::int
        )
      )
      from (
        select total_gbp, (coalesce(paid_at, created_at) at time zone 'Europe/London')::date as day
          from orders
         where status in ('paid', 'shipped', 'delivered')
      ) revenue
    ),
    'productsActive', (
      select count(*)::int from products where is_active is not false
    ),
    'recent', coalesce((
      select jsonb_agg(to_jsonb(recent))
      from (
        select id, order_number, status, total_gbp, created_at, paid_at, customer_email, shipping_name
          from orders
         order by created_at desc, id desc
         limit 6
      ) recent
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end $$;

revoke all on function public.admin_paid_dashboard() from public, anon, authenticated;
grant execute on function public.admin_paid_dashboard() to service_role;

-- 4. Normalize leftover loopback media URLs in media, product_skus.images, and products.images
--    (supports both jsonb and text[] image columns across production and fresh schemas).
do $$
declare
  v_table text;
  v_udt text;
begin
  if to_regclass('public.media') is not null then
    update public.media
       set url = regexp_replace(
             url,
             '^http://(127\.0\.0\.1|localhost):8100(/storage/v1/object/public/media/)',
             'https://onesilkribbon.com\2'
           )
     where url ~ '^http://(127\.0\.0\.1|localhost):8100/storage/v1/object/public/media/';
  end if;

  foreach v_table in array array['product_skus', 'products'] loop
    select udt_name into v_udt
      from information_schema.columns
     where table_schema = 'public'
       and table_name = v_table
       and column_name = 'images';

    if v_udt = 'jsonb' then
      execute format($sql$
        update public.%I s
           set images = (
                 select jsonb_agg(
                   case
                     when jsonb_typeof(elem) = 'string'
                      and (elem #>> '{}') ~ '^http://(127\.0\.0\.1|localhost):8100/storage/v1/object/public/media/'
                     then to_jsonb(regexp_replace(
                       elem #>> '{}',
                       '^http://(127\.0\.0\.1|localhost):8100(/storage/v1/object/public/media/)',
                       'https://onesilkribbon.com\2'
                     ))
                     else elem
                   end
                   order by ord
                 )
                 from jsonb_array_elements(s.images) with ordinality as t(elem, ord)
               )
         where jsonb_typeof(s.images) = 'array'
           and s.images::text ~ 'http://(127\.0\.0\.1|localhost):8100/storage/v1/object/public/media/'
      $sql$, v_table);
    elsif v_udt = '_text' then
      execute format($sql$
        update public.%I p
           set images = (
                 select array_agg(
                   regexp_replace(
                     elem,
                     '^http://(127\.0\.0\.1|localhost):8100(/storage/v1/object/public/media/)',
                     'https://onesilkribbon.com\2'
                   )
                   order by ord
                 )
                 from unnest(p.images) with ordinality as t(elem, ord)
               )
         where p.images is not null
           and array_to_string(p.images, ' ') ~ 'http://(127\.0\.0\.1|localhost):8100/storage/v1/object/public/media/'
      $sql$, v_table);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
