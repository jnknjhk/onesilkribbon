-- Hardening & compliance fixes from 2026-12-31 audit round 2:
-- 1. Patch admin_erase_customer_data() to anonymize PII in product_reviews
--    (author_name, author_email, author_location, order_number) so GDPR
--    erasure cannot leave public PII or re-link erased orders.
-- 2. Extend refund_state_mismatches() to return settlement_currency and
--    settlement_total so multi-currency refund reconciliation displays the
--    right currency and minor-unit scale.
-- 3. Reject 'capturing' reservations explicitly inside close_unpaid_order().
-- 4. Add abandoned_checkout_exclusions() RPC for case-insensitive, uncapped
--    paid-order and 72h-cooldown lookups.
begin;

do $erasure_reviews$
declare
  definition text;
  patch_sql text;
begin
  if to_regprocedure('public.admin_erase_customer_data(text,uuid[],text[])') is not null then
    definition := pg_get_functiondef('public.admin_erase_customer_data(text,uuid[],text[])'::regprocedure);
    if position('product_reviews' in definition) = 0
       and position('delete from subscription_email_attempts where lower(email) = v_email;' in definition) > 0 then
      patch_sql :=
        'delete from subscription_email_attempts where lower(email) = v_email;' ||
        E'\n  if to_regclass(''public.product_reviews'') is not null then' ||
        E'\n    execute ''update public.product_reviews set author_name = ''''Anonymous'''', author_email = null, author_location = null, order_number = null where lower(btrim(coalesce(author_email, ''''''''))) = $1 or (coalesce(array_length($2, 1), 0) > 0 and order_number = any($2))'' using v_email, v_numbers;' ||
        E'\n  end if;';
      execute replace(
        definition,
        'delete from subscription_email_attempts where lower(email) = v_email;',
        patch_sql
      );
    end if;
  end if;
end $erasure_reviews$;

drop function if exists public.refund_state_mismatches();
create function public.refund_state_mismatches()
returns table(
  order_number text,
  payment_method text,
  total_gbp numeric,
  settlement_currency text,
  settlement_total numeric,
  effective_refund_pence bigint,
  refund_reason text,
  created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select
    o.order_number, o.payment_method, o.total_gbp,
    o.settlement_currency, o.settlement_total,
    public.order_effective_refund_pence(o.payment_method, o.order_number),
    o.refund_reason, o.created_at
  from public.orders o
  where o.status = 'refunded'
    and o.payment_method in ('stripe', 'paypal')
    and exists (
      select 1 from public.payment_refunds r
      where r.provider = o.payment_method and r.order_number = o.order_number
    )
    and not public.order_has_full_refund(o.payment_method, o.order_number, o.total_gbp)
  order by o.created_at desc, o.order_number
  limit 100
$$;

revoke all on function public.refund_state_mismatches() from public, anon, authenticated;
grant execute on function public.refund_state_mismatches() to service_role;

create or replace function public.close_unpaid_order(
  p_order_number text,
  p_reason text default 'abandoned'
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order orders%rowtype;
  v_hold checkout_reservations%rowtype;
begin
  select * into v_order from orders where order_number = p_order_number for update;
  if not found then
    raise exception 'order_not_found';
  end if;

  if v_order.status <> 'pending' then
    return jsonb_build_object('ok', true, 'status', v_order.status, 'changed', false);
  end if;

  if exists (select 1 from payment_receipts where order_number = p_order_number) then
    raise exception 'payment_evidence_exists';
  end if;

  select * into v_hold from checkout_reservations where order_number = p_order_number for update;

  if found and v_hold.state = 'capturing' then
    raise exception 'capture_in_progress';
  end if;

  if found and v_hold.state = 'active' then
    perform release_checkout_reservation(p_order_number, coalesce(p_reason, 'abandoned'));
    select * into v_order from orders where order_number = p_order_number;
    return jsonb_build_object('ok', true, 'status', v_order.status, 'changed', true);
  end if;

  update orders
     set status = 'cancelled',
         cancel_reason = coalesce(p_reason, 'abandoned'),
         cancelled_at = now()
   where id = v_order.id and status = 'pending'
   returning * into v_order;

  if not found then
    raise exception 'order_changed';
  end if;

  return jsonb_build_object('ok', true, 'status', v_order.status, 'changed', true);
end $$;

revoke all on function public.close_unpaid_order(text, text) from public, anon, authenticated;
grant execute on function public.close_unpaid_order(text, text) to service_role;

create or replace function public.abandoned_checkout_exclusions(
  p_emails text[],
  p_paid_since timestamptz,
  p_cooldown_since timestamptz
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_emails text[];
  v_paid jsonb;
  v_reminded jsonb;
begin
  select coalesce(array_agg(distinct lower(btrim(e))), '{}'::text[])
    into v_emails
    from unnest(coalesce(p_emails, '{}'::text[])) as e
   where btrim(coalesce(e, '')) <> '';

  if coalesce(array_length(v_emails, 1), 0) = 0 then
    return jsonb_build_object('paidOrders', '[]'::jsonb, 'recentRemindedOrders', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'customer_email', o.customer_email,
    'created_at', o.created_at,
    'paid_at', o.paid_at
  )), '[]'::jsonb)
    into v_paid
    from public.orders o
   where lower(btrim(o.customer_email)) = any(v_emails)
     and o.paid_at is not null
     and o.paid_at >= p_paid_since;

  select coalesce(jsonb_agg(jsonb_build_object(
    'customer_email', o.customer_email
  )), '[]'::jsonb)
    into v_reminded
    from public.orders o
   where lower(btrim(o.customer_email)) = any(v_emails)
     and o.abandoned_reminder_sent_at >= p_cooldown_since;

  return jsonb_build_object('paidOrders', v_paid, 'recentRemindedOrders', v_reminded);
end $$;

revoke all on function public.abandoned_checkout_exclusions(text[], timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.abandoned_checkout_exclusions(text[], timestamptz, timestamptz) to service_role;

notify pgrst, 'reload schema';
commit;
