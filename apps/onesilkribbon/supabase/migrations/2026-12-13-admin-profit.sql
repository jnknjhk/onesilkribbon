-- Keep the v1 document for rollback. Normalize changes transactionally, including writes from older builds.
begin;
set local lock_timeout = '4s';
set local statement_timeout = '45s';

create table public.admin_sku_costs (
  sku_id uuid primary key,
  unit_cny numeric(9,2) check (unit_cny >= 0),
  updated_at timestamptz not null default now()
);
create table public.admin_order_costs (
  order_id uuid primary key references public.orders(id),
  captured_at timestamptz not null default now(),
  snapshot jsonb not null,
  actual_shipping numeric(9,2) check (actual_shipping >= 0),
  actual_fee numeric(9,2) check (actual_fee >= 0),
  revision uuid not null default gen_random_uuid()
);
alter table public.admin_sku_costs enable row level security;
alter table public.admin_order_costs enable row level security;
revoke all on public.admin_sku_costs, public.admin_order_costs from public, anon, authenticated;
grant select, insert, update on public.admin_sku_costs, public.admin_order_costs to service_role;

create function public.admin_sync_sku_costs() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare costs jsonb := new.value::jsonb #> '{model,costs}';
begin
  if jsonb_typeof(costs) is distinct from 'object' then raise exception 'Invalid cost document'; end if;
  insert into public.admin_sku_costs(sku_id, unit_cny)
    select key::uuid, value::numeric from jsonb_each_text(costs)
  on conflict (sku_id) do update set unit_cny=excluded.unit_cny, updated_at=now()
    where admin_sku_costs.unit_cny is distinct from excluded.unit_cny;
  update public.admin_sku_costs set unit_cny=null, updated_at=now()
    where unit_cny is not null and not (costs ? sku_id::text);
  return new;
end $$;
revoke all on function public.admin_sync_sku_costs() from public, anon, authenticated;
create trigger osr_sync_sku_costs after insert or update of value on public.settings
  for each row when (new.key='admin_profit_v1') execute function public.admin_sync_sku_costs();

insert into public.admin_sku_costs(sku_id,unit_cny)
select c.key::uuid,c.value::numeric from public.settings s
cross join lateral jsonb_each_text(s.value::jsonb #> '{model,costs}') c where s.key='admin_profit_v1';

create function public.admin_profit_model() returns jsonb
language sql stable security invoker set search_path = pg_catalog, public as $$
  select jsonb_set(s.value::jsonb, '{model,costs}', coalesce((
    select jsonb_object_agg(sku_id, unit_cny::text) from public.admin_sku_costs where unit_cny is not null
  ), '{}'::jsonb)) from public.settings s where s.key='admin_profit_v1'
$$;
revoke all on function public.admin_profit_model() from public, anon, authenticated;
grant execute on function public.admin_profit_model() to service_role;

do $$
declare old_costs jsonb; new_costs jsonb;
begin
  select value::jsonb #> '{model,costs}' into old_costs from public.settings where key='admin_profit_v1';
  new_costs := public.admin_profit_model() #> '{model,costs}';
  if exists (select 1 from public.settings where key='admin_profit_v1') and
     (jsonb_typeof(old_costs) is distinct from 'object' or
      exists (select 1 from jsonb_each_text(old_costs) c where c.value::numeric is distinct from (new_costs->>c.key)::numeric)) then
    raise exception 'Cost migration did not match original';
  end if;
end $$;

-- Existing payments and restored history never acquire today's costs. No customer names or addresses.
create function public.admin_capture_order_costs() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  insert into public.admin_order_costs(order_id,snapshot)
  select new.id, jsonb_build_object(
    'version',1,'paid_at',new.paid_at,'total_gbp',new.total_gbp,'shipping_gbp',new.shipping_gbp,
    'payment_method',new.payment_method,'shipping_country',new.shipping_country,
    'model',coalesce((select (value::jsonb->'model') - 'costs' from public.settings where key='admin_profit_v1'),'{}'::jsonb),
    'items',coalesce(jsonb_agg(jsonb_build_object('sku_id',i.sku_id,'quantity',i.quantity,'cost',c.unit_cny::text)
      order by i.id),'[]'::jsonb))
  from public.order_items i left join public.admin_sku_costs c on c.sku_id=i.sku_id
  where i.order_id=new.id
  on conflict (order_id) do nothing;
  return new;
exception when others then
  -- Accounting must not roll back a successful customer payment.
  raise warning 'Order cost snapshot skipped for % (%)',new.id,sqlstate;
  return new;
end $$;
revoke all on function public.admin_capture_order_costs() from public, anon, authenticated;
create trigger osr_capture_order_costs after update of status on public.orders
  for each row when (new.status='paid' and old.status is distinct from new.status)
  execute function public.admin_capture_order_costs();


create function public.admin_paid_dashboard()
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
           and coalesce(s.stock_qty, 0) <= v_threshold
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
        select total_gbp, (coalesce(paid_at,created_at) at time zone 'Europe/London')::date as day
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

notify pgrst, 'reload schema';
commit;
