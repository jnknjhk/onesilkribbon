-- Hardening & correctness fixes from 2026-12-31 full codebase audit:
-- 1. Track Stripe async payment submissions (SEPA/bank/Konbini) so abandoned-
--    checkout reminders never email customers with in-flight payments.
-- 2. Reset PayPal reservation state from 'capturing' -> 'active' on
--    PAYER_ACTION_REQUIRED so expired/cancelled checkouts do not permanently
--    lock stock and single-use coupons.
-- 3. Allow begin_order_refund to fall back from manual=false -> manual=true
--    when no Stripe refund was ever created (provider_id IS NULL and
--    completed_at IS NULL), preventing permanent deadlock after external refund.
-- 4. Verify receipt provider/currency/amount before the early full-refund
--    branch in complete_payment_checkout.
-- 5. Include product_reviews.photos in admin_media_usage so unused media
--    cleanup never deletes images attached to product reviews.
begin;

alter table public.orders
  add column if not exists async_payment_submitted_at timestamptz;

create or replace function public.reset_paypal_capture_reservation(p_paypal_order_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order orders%rowtype;
  v_updated int := 0;
begin
  select o.* into v_order
    from orders o
    join paypal_sessions s on s.order_number = o.order_number
   where s.paypal_order_id = p_paypal_order_id
     and o.payment_method = 'paypal'
     for update of o;
  if not found or v_order.status <> 'pending' then
    return false;
  end if;

  if exists(select 1 from payment_receipts where order_number = v_order.order_number) then
    return false;
  end if;

  update checkout_reservations
     set state = 'active'
   where order_number = v_order.order_number
     and state = 'capturing';
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end $$;

revoke all on function public.reset_paypal_capture_reservation(text) from public, anon, authenticated;
grant execute on function public.reset_paypal_capture_reservation(text) to service_role;

create or replace function public.begin_order_refund(
  p_order_id uuid,
  p_manual boolean,
  p_restock boolean,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order orders%rowtype;
  v_request refund_requests%rowtype;
begin
  select * into strict v_order from orders where id = p_order_id for update;
  select * into v_request from refund_requests where order_id = p_order_id for update;
  if found then
    if v_request.manual is distinct from p_manual or v_request.restock is distinct from p_restock then
      -- Allow falling back from an unstarted automatic refund (no provider
      -- refund created yet) to a manual refund, e.g. after an external refund
      -- in Stripe Dashboard or a permanent provider refusal.
      if v_request.completed_at is null
         and v_request.provider_id is null
         and v_request.manual = false
         and p_manual = true then
        update refund_requests
           set manual = true,
               restock = p_restock,
               reason = coalesce(nullif(p_reason, ''), reason)
         where order_id = p_order_id
        returning * into v_request;
        return to_jsonb(v_request);
      end if;
      raise exception 'Refund already started with different options';
    end if;
    return to_jsonb(v_request);
  end if;
  if v_order.status not in ('paid', 'shipped', 'delivered') then
    raise exception 'Order cannot be refunded';
  end if;
  insert into refund_requests(order_id, manual, restock, reason)
    values(p_order_id, p_manual, p_restock, p_reason)
    returning * into v_request;
  return to_jsonb(v_request);
end $$;

revoke all on function public.begin_order_refund(uuid, boolean, boolean, text) from public, anon, authenticated;
grant execute on function public.begin_order_refund(uuid, boolean, boolean, text) to service_role;

create or replace function public.complete_payment_checkout(p_provider text, p_payment_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_receipt payment_receipts%rowtype;
  v_order orders%rowtype;
  v_hold checkout_reservations%rowtype;
  v_row record;
  v_result jsonb;
begin
  select * into strict v_receipt
    from payment_receipts
   where provider = p_provider and payment_id = p_payment_id
     for update;
  select * into strict v_order
    from orders
   where order_number = v_receipt.order_number
     for update;
  select * into v_hold
    from checkout_reservations
   where order_number = v_order.order_number
     for update;

  -- Enforce provider, currency, and settlement amount checks BEFORE any branch
  -- (including the early full-refund path) can mutate order/stock state.
  if v_order.payment_method <> p_provider
     or upper(btrim(v_receipt.currency)) <> upper(coalesce(nullif(btrim(v_order.settlement_currency), ''), 'GBP'))
     or v_receipt.amount_pence <> coalesce(v_order.settlement_amount_minor, round(v_order.total_gbp * 100)::bigint) then
    raise exception 'Payment receipt does not match order';
  end if;

  if public.order_has_full_refund(p_provider, v_order.order_number, v_order.total_gbp) then
    if v_order.status = 'refunded' and v_order.payment_intent_id = p_payment_id then
      update payment_receipts set processed_at = coalesce(processed_at, now())
       where provider = p_provider and payment_id = p_payment_id;
      return to_jsonb(v_order);
    end if;
    if v_order.status not in ('pending') then
      raise exception 'Order requires manual reconciliation';
    end if;

    if v_hold.order_number is not null and v_hold.state not in ('consumed', 'released') then
      for v_row in select * from checkout_stock_reservations where order_number = v_order.order_number order by sku_id loop
        update product_skus set stock_qty = coalesce(stock_qty, 0) + v_row.quantity where id = v_row.sku_id;
        if not found then raise exception 'Reserved SKU missing'; end if;
      end loop;
      update checkout_reservations set state = 'released', released_at = now() where order_number = v_order.order_number;
    end if;

    update orders
       set status = 'refunded', refund_reason = '支付平台退款（外部）',
           paid_at = coalesce(paid_at, now()), payment_intent_id = p_payment_id,
           cancel_reason = null, cancelled_at = null
     where id = v_order.id
     returning * into v_order;

    insert into refund_requests(
      order_id, manual, restock, reason, provider_id, provider_status, completed_at
    ) values (
      v_order.id, true, false, '支付平台退款（外部）', p_payment_id, 'succeeded', now()
    ) on conflict (order_id) do update set
      provider_id = coalesce(refund_requests.provider_id, excluded.provider_id),
      provider_status = excluded.provider_status,
      completed_at = coalesce(refund_requests.completed_at, excluded.completed_at);

    update payment_checkouts set completed_at = coalesce(completed_at, now()) where order_number = v_order.order_number;
    update payment_receipts set processed_at = now() where provider = p_provider and payment_id = p_payment_id;
    update payment_refunds set processed_at = coalesce(processed_at, now())
     where provider = p_provider and order_number = v_order.order_number;
    return to_jsonb(v_order);
  end if;

  if v_hold.order_number is not null then
    if v_hold.state = 'released' then raise exception 'Released checkout requires payment reconciliation'; end if;
    if v_hold.state <> 'consumed' then
      perform 1 from coupons where code = v_hold.coupon_code for update;
      for v_row in select * from checkout_stock_reservations where order_number = v_order.order_number order by sku_id loop
        update product_skus set stock_qty = coalesce(stock_qty, 0) + v_row.quantity where id = v_row.sku_id;
        if not found then raise exception 'Reserved SKU missing'; end if;
      end loop;
    end if;
  elsif exists(select 1 from payment_checkouts where order_number = v_order.order_number and completed_at is null) then
    perform 1 from coupons where code = (select snapshot->>'couponCode' from payment_checkouts where order_number = v_order.order_number) for update;
    for v_row in select sku_id, sum(quantity) qty from order_items
      where order_id = v_order.id and sku_id is not null group by sku_id order by sku_id loop
      perform 1 from product_skus where id = v_row.sku_id and stock_qty >= v_row.qty for update;
      if not found then raise exception 'Legacy payment needs inventory reconciliation'; end if;
    end loop;
  end if;

  v_result := complete_payment_checkout_v1(p_provider, p_payment_id);
  update checkout_reservations set state = 'consumed' where order_number = v_order.order_number;
  return v_result;
end $$;

revoke all on function public.complete_payment_checkout(text, text) from public, anon, authenticated;
grant execute on function public.complete_payment_checkout(text, text) to service_role;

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
  v_has_reviews boolean := false;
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

  if to_regclass('public.product_reviews') is not null then
    execute 'select exists(select 1 from public.product_reviews r where coalesce(to_jsonb(r.photos), ''[]''::jsonb) ? $1)'
       into v_has_reviews
      using v_url;
    if v_has_reviews then
      v_labels := array_append(v_labels, '商品评价');
      select coalesce(array_agg(distinct x order by x), '{}'::text[])
        into v_labels
        from unnest(v_labels) as x;
    end if;
  end if;

  return to_jsonb(v_labels);
end $$;

revoke all on function public.admin_media_usage(text) from public, anon, authenticated;
grant execute on function public.admin_media_usage(text) to service_role;

notify pgrst, 'reload schema';
commit;
