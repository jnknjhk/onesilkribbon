-- OSR-01: a confirmed full refund must win even when the refund webhook is
-- processed before the payment webhook (or events are duplicated/overlap).
-- Additive: only functions are replaced; historical orders/refunds are kept.
begin;

-- A refund is full when the provider said so, or when the sum of all GBP
-- refunds recorded for this provider/order reaches the order total. Summing by
-- order (not just by refund id) also covers several partial refunds that each
-- arrive in their own callback.
create or replace function public.order_has_full_refund(
  p_provider text,
  p_order_number text,
  p_total_gbp numeric
) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(
    select 1 from payment_refunds r
    where r.provider = p_provider and r.order_number = p_order_number
      and upper(btrim(r.currency)) = 'GBP' and r.full_refund = true
  ) or coalesce((
    select sum(r.amount_pence) >= round(p_total_gbp * 100)
    from payment_refunds r
    where r.provider = p_provider and r.order_number = p_order_number
      and upper(btrim(r.currency)) = 'GBP'
  ), false)
$$;

create or replace function public.record_external_refund(
  p_provider text,
  p_refund_id text,
  p_order_number text,
  p_payment_id text,
  p_amount_pence bigint,
  p_currency text,
  p_full boolean,
  p_evidence jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order orders%rowtype;
  v_inserted int := 0;
  v_full boolean := coalesce(p_full, false);
  v_sum_full boolean := false;
  v_existing_full boolean := false;
begin
  if p_provider not in ('stripe', 'paypal')
     or p_refund_id is null or length(btrim(p_refund_id)) = 0
     or p_order_number is null
     or p_amount_pence is null or p_amount_pence <= 0
     or p_currency is null or length(btrim(p_currency)) <> 3 then
    raise exception 'invalid_refund';
  end if;

  -- The order lock serializes refund/charge webhooks with payment completion.
  select * into v_order from orders where order_number = p_order_number for update;
  if not found then
    raise exception 'order_not_found';
  end if;

  insert into payment_refunds(
    provider, refund_id, order_number, payment_id, amount_pence, currency, full_refund, evidence
  ) values (
    p_provider, p_refund_id, p_order_number, p_payment_id, p_amount_pence,
    upper(btrim(p_currency)), coalesce(p_full, false), coalesce(p_evidence, '{}'::jsonb)
  ) on conflict (provider, refund_id) do nothing;

  get diagnostics v_inserted = row_count;

  -- Re-evaluate on duplicate callbacks too: the first callback may have been
  -- stored while the order was still pending, and a later duplicate must not
  -- lose the full-refund conclusion.
  select coalesce(bool_or(full_refund), false),
         coalesce(sum(amount_pence), 0) >= round(v_order.total_gbp * 100)
    into v_existing_full, v_sum_full from payment_refunds
   where provider = p_provider and order_number = p_order_number
     and upper(btrim(currency)) = 'GBP';
  -- Never downgrade a provider-asserted full refund on a duplicate callback.
  v_full := v_full or coalesce(v_existing_full, false) or coalesce(v_sum_full, false);

  update payment_refunds
     set full_refund = payment_refunds.full_refund or v_full,
         processed_at = coalesce(processed_at, now())
   where provider = p_provider and refund_id = p_refund_id;

  if v_full and v_order.status in ('paid', 'shipped', 'delivered') then
    insert into refund_requests(
      order_id, manual, restock, reason, provider_id, provider_status, completed_at
    ) values (
      v_order.id, true, false, '支付平台退款（外部）', p_refund_id, 'succeeded', now()
    ) on conflict (order_id) do update set
      provider_id = coalesce(refund_requests.provider_id, excluded.provider_id),
      -- An existing admin request still needs to apply its selected stock handling.
      provider_status = excluded.provider_status;

    update orders
       set status = 'refunded', refund_reason = '支付平台退款（外部）'
     where id = v_order.id
     returning * into v_order;
  elsif v_full and v_order.status = 'pending' then
    -- The payment may not be finalized locally yet. Keep the order non-
    -- fulfillable in the payment finalizer, but record the refund request now
    -- so the back office can see it even if the payment webhook never arrives.
    insert into refund_requests(
      order_id, manual, restock, reason, provider_id, provider_status, completed_at
    ) values (
      v_order.id, true, false, '支付平台退款（外部）', p_refund_id, 'succeeded', now()
    ) on conflict (order_id) do update set
      provider_id = coalesce(refund_requests.provider_id, excluded.provider_id),
      provider_status = excluded.provider_status;
  end if;

  return jsonb_build_object(
    'ok', true, 'already', v_inserted = 0, 'refund_id', p_refund_id,
    'order_status', v_order.status, 'full_refund', v_full
  );
end $$;

-- complete_payment_checkout still owns stock, receipts, notifications and the
-- paid/refunded decision. It now re-reads refund evidence inside the same
-- transaction (order row lock held) before any fulfillment happens.
create or replace function public.complete_payment_checkout(p_provider text,p_payment_id text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_receipt payment_receipts%rowtype; v_order orders%rowtype; v_hold checkout_reservations%rowtype;
  v_row record; v_result jsonb;
begin
  select * into strict v_receipt from payment_receipts where provider=p_provider and payment_id=p_payment_id for update;
  select * into strict v_order from orders where order_number=v_receipt.order_number for update;
  select * into v_hold from checkout_reservations where order_number=v_order.order_number for update;

  if public.order_has_full_refund(p_provider, v_order.order_number, v_order.total_gbp) then
    if v_order.status = 'refunded' and v_order.payment_intent_id = p_payment_id then
      update payment_receipts set processed_at=coalesce(processed_at,now())
        where provider=p_provider and payment_id=p_payment_id;
      return to_jsonb(v_order);
    end if;
    if v_order.status not in ('pending') then
      raise exception 'Order requires manual reconciliation';
    end if;

    -- Stock was deducted when the checkout reserved it and was never fulfilled.
    -- Return it once; a consumed reservation belongs to an earlier payment and
    -- must not be restocked by this refund path.
    if v_hold.order_number is not null and v_hold.state not in ('consumed','released') then
      for v_row in select * from checkout_stock_reservations where order_number=v_order.order_number order by sku_id loop
        update product_skus set stock_qty=coalesce(stock_qty,0)+v_row.quantity where id=v_row.sku_id;
        if not found then raise exception 'Reserved SKU missing'; end if;
      end loop;
      update checkout_reservations set state='released', released_at=now() where order_number=v_order.order_number;
    end if;

    update orders
       set status='refunded', refund_reason='支付平台退款（外部）',
           paid_at=coalesce(paid_at,now()), payment_intent_id=p_payment_id,
           cancel_reason=null, cancelled_at=null
     where id=v_order.id returning * into v_order;

    insert into refund_requests(
      order_id, manual, restock, reason, provider_id, provider_status, completed_at
    ) values (
      v_order.id, true, false, '支付平台退款（外部）', p_payment_id, 'succeeded', now()
    ) on conflict (order_id) do update set
      provider_id = coalesce(refund_requests.provider_id, excluded.provider_id),
      provider_status = excluded.provider_status,
      completed_at = coalesce(refund_requests.completed_at, excluded.completed_at);

    -- No customer/owner confirmation email is queued for a refunded payment.
    update payment_checkouts set completed_at=coalesce(completed_at,now()) where order_number=v_order.order_number;
    update payment_receipts set processed_at=now() where provider=p_provider and payment_id=p_payment_id;
    update payment_refunds set processed_at=coalesce(processed_at,now())
      where provider=p_provider and order_number=v_order.order_number;
    return to_jsonb(v_order);
  end if;

  if found then
    if v_hold.state='released' then raise exception 'Released checkout requires payment reconciliation'; end if;
    if v_hold.state<>'consumed' then
      perform 1 from coupons where code=v_hold.coupon_code for update;
      -- Stock was deducted during reservation. Restore only inside this transaction,
      -- then let the original finalizer deduct it and write notifications atomically.
      for v_row in select * from checkout_stock_reservations where order_number=v_order.order_number order by sku_id loop
        update product_skus set stock_qty=coalesce(stock_qty,0)+v_row.quantity where id=v_row.sku_id;
        if not found then raise exception 'Reserved SKU missing'; end if;
      end loop;
    end if;
  elsif exists(select 1 from payment_checkouts where order_number=v_order.order_number and completed_at is null) then
    perform 1 from coupons where code=(select snapshot->>'couponCode' from payment_checkouts where order_number=v_order.order_number) for update;
    -- In-flight legacy checkout: never clamp insufficient stock to zero and silently oversell.
    -- Keep fractional fabric quantities (do not cast quantities back to int).
    for v_row in select sku_id,sum(quantity) qty from order_items
      where order_id=v_order.id and sku_id is not null group by sku_id order by sku_id loop
      perform 1 from product_skus where id=v_row.sku_id and stock_qty>=v_row.qty for update;
      if not found then raise exception 'Legacy payment needs inventory reconciliation'; end if;
    end loop;
  end if;
  v_result := complete_payment_checkout_v1(p_provider,p_payment_id);
  update checkout_reservations set state='consumed' where order_number=v_order.order_number;
  return v_result;
end $$;

revoke all on function public.order_has_full_refund(text,text,numeric) from public,anon,authenticated;
grant execute on function public.order_has_full_refund(text,text,numeric) to service_role;
revoke all on function public.record_external_refund(text,text,text,text,bigint,text,boolean,jsonb)
  from public,anon,authenticated;
grant execute on function public.record_external_refund(text,text,text,text,bigint,text,boolean,jsonb)
  to service_role;
revoke all on function public.complete_payment_checkout(text,text) from public,anon,authenticated;
grant execute on function public.complete_payment_checkout(text,text) to service_role;

notify pgrst, 'reload schema';
commit;
