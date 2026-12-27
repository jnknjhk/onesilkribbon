-- Forward migration: enable native multi-currency settlement while preserving
-- GBP accounting columns (subtotal_gbp, shipping_gbp, discount_gbp, total_gbp)
-- for admin profit dashboards and historical GBP orders.
-- Additive and repeatable; existing orders keep settlement_currency = 'GBP'
-- and NULL settlement_* columns (falling back to total_gbp * 100 minor units).
begin;
set local lock_timeout = '5s';

alter table public.orders add column if not exists settlement_currency text not null default 'GBP';
alter table public.orders add column if not exists settlement_subtotal numeric(12,2);
alter table public.orders add column if not exists settlement_shipping numeric(12,2);
alter table public.orders add column if not exists settlement_discount numeric(12,2);
alter table public.orders add column if not exists settlement_total numeric(12,2);
alter table public.orders add column if not exists settlement_amount_minor bigint;
alter table public.orders add column if not exists fx_rate_snapshot numeric(14,6);

-- Persist settlement_* columns in prepare_payment_checkout_v1 / prepare_payment_checkout.
do $migration$
declare
  signature text;
  definition text;
begin
  foreach signature in array array[
    'public.prepare_payment_checkout_v1(jsonb,jsonb)',
    'public.prepare_payment_checkout(jsonb,jsonb)'
  ] loop
    if to_regprocedure(signature) is null then
      continue;
    end if;
    definition := pg_get_functiondef(signature::regprocedure);
    if position('settlement_currency' in definition) > 0
       or position('insert into orders (' in definition) = 0 then
      continue;
    end if;
    if position('shipping_city,shipping_postcode,shipping_country,shipping_state,phone,payment_method)' in definition) = 0
       or position('p_order->>''phone'',p_order->>''payment_method'')' in definition) = 0 then
      raise exception 'Unexpected definition for %', signature;
    end if;
    definition := replace(definition,
      'shipping_city,shipping_postcode,shipping_country,shipping_state,phone,payment_method)',
      'shipping_city,shipping_postcode,shipping_country,shipping_state,phone,payment_method,settlement_currency,settlement_subtotal,settlement_shipping,settlement_discount,settlement_total,settlement_amount_minor,fx_rate_snapshot)');
    definition := replace(definition,
      'p_order->>''phone'',p_order->>''payment_method'')',
      'p_order->>''phone'',p_order->>''payment_method'',coalesce(nullif(upper(btrim(p_order->>''settlement_currency'')),''''),''GBP''),(p_order->>''settlement_subtotal'')::numeric,(p_order->>''settlement_shipping'')::numeric,(p_order->>''settlement_discount'')::numeric,(p_order->>''settlement_total'')::numeric,(p_order->>''settlement_amount_minor'')::bigint,(p_order->>''fx_rate_snapshot'')::numeric)');
    execute definition;
  end loop;
end $migration$;

-- Match payment receipt currency & minor-unit total against the order's
-- settlement_currency / settlement_amount_minor (falling back to GBP / total_gbp * 100
-- for historical orders).
do $complete$
declare
  signature text;
  definition text;
begin
  foreach signature in array array[
    'public.complete_payment_checkout_v1(text,text)',
    'public.complete_payment_checkout(text,text)'
  ] loop
    if to_regprocedure(signature) is null then
      continue;
    end if;
    definition := pg_get_functiondef(signature::regprocedure);
    if position('v_order.settlement_currency' in definition) > 0 then
      continue;
    end if;
    if position('v_receipt.currency <> ''GBP''' in definition) > 0 then
      definition := replace(definition,
        'if v_order.payment_method <> p_provider or v_receipt.currency <> ''GBP''' || E'\n' ||
        '    or v_receipt.amount_pence <> round(v_order.total_gbp*100)::bigint then',
        'if v_order.payment_method <> p_provider' || E'\n' ||
        '    or upper(btrim(v_receipt.currency)) <> upper(coalesce(nullif(btrim(v_order.settlement_currency), ''''), ''GBP''))' || E'\n' ||
        '    or v_receipt.amount_pence <> coalesce(v_order.settlement_amount_minor, round(v_order.total_gbp*100)::bigint) then');
      definition := replace(definition,
        'if v_order.payment_method <> p_provider or v_receipt.currency <> ''GBP''' || E'\r\n' ||
        '    or v_receipt.amount_pence <> round(v_order.total_gbp*100)::bigint then',
        'if v_order.payment_method <> p_provider' || E'\n' ||
        '    or upper(btrim(v_receipt.currency)) <> upper(coalesce(nullif(btrim(v_order.settlement_currency), ''''), ''GBP''))' || E'\n' ||
        '    or v_receipt.amount_pence <> coalesce(v_order.settlement_amount_minor, round(v_order.total_gbp*100)::bigint) then');
      if position('v_order.settlement_currency' in definition) = 0 then
        raise exception 'Could not patch currency check in %', signature;
      end if;
      execute definition;
    end if;
  end loop;
end $complete$;

-- Refund currency & full-refund checks use the order's settlement currency and
-- minor-unit total (falling back to GBP / p_total_gbp * 100 for historical rows).
create or replace function public.order_effective_refund_pence(p_provider text, p_order_number text)
 returns bigint
 language sql
 stable security definer
 set search_path = public
as $$
  with target_currency as (
    select coalesce(
      (select upper(coalesce(nullif(btrim(o.settlement_currency), ''), 'GBP'))
       from public.orders o where o.order_number = p_order_number limit 1),
      'GBP'
    ) as currency
  ),
  rows as (
    select r.payment_id, r.amount_pence, r.refund_kind, r.evidence, r.refund_id
    from public.payment_refunds r, target_currency tc
    where r.provider = p_provider
      and r.order_number = p_order_number
      and upper(btrim(r.currency)) = tc.currency
  ),
  charges as (
    select count(distinct payment_id) as charge_count, min(payment_id) as only_charge
    from rows where payment_id is not null
  ),
  classified as (
    select
      coalesce(
        r.payment_id,
        case when c.charge_count = 1 then c.only_charge end,
        ''
      ) as charge_id,
      r.amount_pence,
      case
        when r.refund_kind = 'cumulative'
          or r.evidence->>'recovered_from' = 'capture'
          or r.refund_id like '%:recovered:%'
        then 'cumulative' else 'refund'
      end as kind,
      public.refund_checkpoint_pence(r.evidence, r.refund_id, r.amount_pence) as checkpoint_pence
    from rows r cross join charges c
  )
  select coalesce(sum(charge_total), 0)::bigint
  from (
    select greatest(
      coalesce(sum(amount_pence) filter (where kind = 'refund'), 0),
      coalesce(max(checkpoint_pence) filter (where kind = 'cumulative'), 0)
    ) as charge_total
    from classified
    group by charge_id
  ) per_charge
$$;

revoke all on function public.order_effective_refund_pence(text,text) from public,anon,authenticated;
grant execute on function public.order_effective_refund_pence(text,text) to service_role;

create or replace function public.order_has_full_refund(
  p_provider text,
  p_order_number text,
  p_total_gbp numeric
) returns boolean
language sql stable security definer set search_path = public as $$
  with target as (
    select
      coalesce(
        (select upper(coalesce(nullif(btrim(o.settlement_currency), ''), 'GBP'))
         from public.orders o where o.order_number = p_order_number limit 1),
        'GBP'
      ) as currency,
      coalesce(
        (select o.settlement_amount_minor
         from public.orders o where o.order_number = p_order_number limit 1),
        case when p_total_gbp is null then null else round(p_total_gbp * 100)::bigint end
      ) as expected_minor
  )
  select case
    when t.expected_minor is null or t.expected_minor <= 0 then false
    else exists(
      select 1 from public.payment_refunds r
      where r.provider = p_provider and r.order_number = p_order_number
        and upper(btrim(r.currency)) = t.currency and r.provider_full = true
    ) or public.order_effective_refund_pence(p_provider, p_order_number) >= t.expected_minor
  end
  from target t
$$;

revoke all on function public.order_has_full_refund(text,text,numeric) from public,anon,authenticated;
grant execute on function public.order_has_full_refund(text,text,numeric) to service_role;

do $extrefund$
declare
  definition text;
begin
  if to_regprocedure('public.record_external_refund(text,text,text,text,bigint,text,boolean,jsonb)') is not null then
    definition := pg_get_functiondef('public.record_external_refund(text,text,text,text,bigint,text,boolean,jsonb)'::regprocedure);
    if position('v_order.settlement_amount_minor' in definition) = 0 then
      definition := replace(definition,
        'or v_effective >= round(v_order.total_gbp * 100)',
        'or v_effective >= coalesce(v_order.settlement_amount_minor, round(v_order.total_gbp * 100)::bigint)');
      definition := replace(definition,
        'and upper(btrim(r.currency)) = ''GBP'' and r.provider_full = true',
        'and upper(btrim(r.currency)) = upper(coalesce(nullif(btrim(v_order.settlement_currency), ''''), ''GBP'')) and r.provider_full = true');
      if position('v_order.settlement_amount_minor' in definition) = 0 then
        raise exception 'Could not patch record_external_refund';
      end if;
      execute definition;
    end if;
  end if;
end $extrefund$;

notify pgrst, 'reload schema';
commit;
