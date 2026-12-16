-- OSR: push admin coupon list filtering/pagination/summary and detail order
-- stats into Postgres so the API no longer loads every coupon, claim,
-- reservation or order row into Node for derived filters. Production already
-- has migration 2026-12-17-coupon-code-search.sql (code_search column + trigger).
begin;

create index if not exists coupons_created_at_id_idx
  on public.coupons(created_at desc, id desc);

create or replace function public.admin_coupon_page(
  p_filter text default 'current',
  p_q text default '',
  p_limit integer default 30,
  p_offset integer default 0,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_filter text := coalesce(nullif(btrim(coalesce(p_filter, '')), ''), 'current');
  v_now timestamptz := coalesce(p_now, now());
  v_q text;
  v_like text;
  v_search boolean;
  v_limit int := greatest(1, least(coalesce(p_limit, 30), 1000));
  v_offset bigint := greatest(0, coalesce(p_offset::bigint, 0));
  v_result jsonb;
begin
  -- Mirror sanitizeCouponSearch() + lowercase in admin/api/coupons.js so
  -- PostgREST/LIKE metacharacters stay literal and search terms are bounded.
  v_q := regexp_replace(coalesce(p_q, ''), '[\r\n\t]', ' ', 'g');
  v_q := regexp_replace(v_q, '[,()"\\*]', ' ', 'g');
  v_q := lower(left(btrim(v_q), 100));
  v_search := v_q <> '';
  v_like := replace(replace(replace(v_q, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_');

  with base as (
    select c.id, c.code, c.code_search, c.description, c.discount_type,
           c.discount_value, c.min_order_gbp, c.max_uses, c.uses_count,
           c.active, c.expires_at, c.created_at,
           (
             w.coupon_code is not null
             or c.code ~ '^WELCOME-[A-F0-9]{32}$'
             or coalesce(c.description, '') ~* '^Welcome discount for '
             or coalesce(c.description, '') ~* '^Welcome discount（客户已删除）$'
           ) as automatic,
           (c.expires_at is not null and c.expires_at < v_now) as expired,
           (c.max_uses is not null and c.max_uses <> 0 and coalesce(c.uses_count, 0) >= c.max_uses) as exhausted
    from public.coupons c
    left join public.welcome_coupon_claims w on w.coupon_code = c.code
  ),
  classified as (
    select b.*,
           (b.automatic and b.exhausted) as archived,
           case when b.description ~* '^Welcome discount for \S+@\S+$'
                then (regexp_match(b.description, '(?i)^Welcome discount for (\S+@\S+)$'))[1]
                else null end as email
    from base b
  ),
  prepared as (
    select c.*,
           case when c.email is not null and c.email <> ''
                then left(c.email, 1) || '***@' || regexp_replace(c.email, '^.*@', '')
                else '' end as masked_email,
           (
             v_search and (
               c.code ilike '%' || v_like || '%' escape E'\\'
               or c.code_search ilike '%' || v_like || '%' escape E'\\'
               or (
                 c.description ~* '^Welcome discount for \S+@\S+$'
                 and c.description ilike 'Welcome discount for %' || v_like || '%' escape E'\\'
               )
             )
           ) as search_match
    from classified c
  ),
  filtered as (
    select p.*
    from prepared p
    where (not v_search or p.search_match)
      and case v_filter
        when 'all' then true
        when 'marketing' then not p.automatic
        when 'auto' then p.automatic
        when 'used' then coalesce(p.uses_count, 0) > 0
        when 'expired' then p.expired
        when 'archived' then p.archived
        when 'current' then (not p.archived or v_search)
        else false
      end
  ),
  page as (
    select p.*
    from filtered p
    order by p.created_at desc, p.id desc
    limit v_limit offset v_offset
  ),
  total_count as (
    select count(*)::int as total from filtered
  )
  select jsonb_build_object(
    'coupons', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'code', p.code,
          'description', case when p.automatic then null else p.description end,
          'discount_type', p.discount_type,
          'discount_value', p.discount_value,
          'min_order_gbp', p.min_order_gbp,
          'max_uses', p.max_uses,
          'uses_count', p.uses_count,
          'active', p.active,
          'expires_at', p.expires_at,
          'created_at', p.created_at,
          'automatic', p.automatic,
          'archived', p.archived,
          'maskedEmail', p.masked_email
        )
        order by p.created_at desc, p.id desc
      )
      from page p
    ), '[]'::jsonb),
    'total', (select total from total_count),
    'page', (floor(v_offset::numeric / v_limit)::int + 1),
    'pageSize', v_limit,
    'totalPages', greatest(1, ceil((select total from total_count)::numeric / v_limit)::int),
    'summary', (
      select jsonb_build_object(
        'total', count(*)::int,
        'valid', (count(*) filter (where active is true and not expired and not exhausted))::int,
        'uses', coalesce(sum(coalesce(uses_count, 0)), 0)::bigint,
        'archived', (count(*) filter (where automatic and exhausted))::int
      )
      from base
    )
  ) into v_result;

  return v_result;
end $$;

create or replace function public.admin_coupon_detail(
  p_id uuid,
  p_limit integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_coupon record;
  v_email text;
  v_limit int := greatest(1, least(coalesce(p_limit, 30), 1000));
  v_offset bigint := greatest(0, coalesce(p_offset::bigint, 0));
  v_result jsonb;
begin
  select c.id, c.code, c.description, c.created_at
    into v_coupon
  from public.coupons c
  where c.id = p_id;
  if not found then
    raise exception 'Coupon not found' using errcode = 'P0002';
  end if;

  v_email := case
    when v_coupon.description ~* '^Welcome discount for \S+@\S+$'
      then coalesce((regexp_match(v_coupon.description, '(?i)^Welcome discount for (\S+@\S+)$'))[1], '')
    else ''
  end;

  with matched as (
    select o.order_number, o.status, o.discount_gbp, o.total_gbp, o.created_at
    from public.checkout_reservations r
    join public.orders o on o.order_number = r.order_number
    where r.coupon_code = v_coupon.code
      and r.created_at >= v_coupon.created_at
  ),
  totals as (
    select count(*)::int as total,
           (count(*) filter (where status in ('paid', 'shipped', 'delivered')))::int as paid,
           coalesce(round(sum(total_gbp) filter (where status in ('paid', 'shipped', 'delivered')), 2), 0) as sales,
           coalesce(round(sum(discount_gbp) filter (where status in ('paid', 'shipped', 'delivered')), 2), 0) as discounts
    from matched
  ),
  page as (
    select m.*
    from matched m
    order by m.created_at desc, m.order_number asc
    limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'email', v_email,
    'orders', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'order_number', p.order_number,
          'status', p.status,
          'discount_gbp', p.discount_gbp,
          'total_gbp', p.total_gbp,
          'created_at', p.created_at
        )
        order by p.created_at desc, p.order_number asc
      )
      from page p
    ), '[]'::jsonb),
    'total', t.total,
    'stats', jsonb_build_object(
      'paid', t.paid,
      'sales', t.sales,
      'discounts', t.discounts
    )
  ) into v_result
  from totals t;

  return v_result;
end $$;

revoke all on function public.admin_coupon_page(text, text, integer, integer, timestamptz)
  from public, anon, authenticated;
revoke all on function public.admin_coupon_detail(uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.admin_coupon_page(text, text, integer, integer, timestamptz)
  to service_role;
grant execute on function public.admin_coupon_detail(uuid, integer, integer)
  to service_role;

notify pgrst, 'reload schema';
commit;
