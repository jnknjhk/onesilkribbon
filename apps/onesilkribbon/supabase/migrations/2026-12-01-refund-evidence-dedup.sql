-- OSR-06: the same refund can be evidenced twice — once as a cumulative
-- checkpoint from a provider lookup (recovery) and once as the provider's
-- per-refund callback. Summing both double-counts the refund. Classify each row
-- by evidence kind and compute the refunded total per charge as
-- GREATEST(per-refund sum, latest cumulative checkpoint).
-- Additive: historical rows are kept; their kind is backfilled from evidence.
begin;

alter table public.payment_refunds
  add column if not exists refund_kind text not null default 'refund',
  add column if not exists provider_full boolean not null default false;

do $$
begin
  alter table public.payment_refunds
    add constraint payment_refunds_kind_check
    check (refund_kind in ('refund', 'cumulative'));
exception when duplicate_object then null;
end $$;

-- Historical recovery rows are cumulative evidence: they were written with a
-- `:recovered:<cumulative>` refund id and capture evidence. Their amount was the
-- missing delta rather than the running total, so the running total is read back
-- from the evidence (falling back to the amount for older rows).
update public.payment_refunds
   set refund_kind = 'cumulative'
 where refund_kind <> 'cumulative'
   and (evidence->>'recovered_from' = 'capture'
        or refund_id like '%:recovered:%');

-- The value of a cumulative checkpoint: the provider's running total in the
-- evidence, else the `:recovered:<n>` suffix written by older recovery rows,
-- else the row amount. Old recovery rows stored the missing delta in
-- amount_pence, so the suffix/evidence is the only safe running total.
create or replace function public.refund_checkpoint_pence(
  p_evidence jsonb,
  p_refund_id text,
  p_amount_pence bigint
) returns bigint
language sql immutable set search_path = public as $$
  select coalesce(
    case when coalesce(p_evidence->>'cumulative_refunded_pence', '') ~ '^[0-9]+$'
         then (p_evidence->>'cumulative_refunded_pence')::bigint end,
    case when p_refund_id ~ ':recovered:[0-9]+$'
         then (substring(p_refund_id from ':recovered:([0-9]+)$'))::bigint end,
    p_amount_pence
  )
$$;

-- A cumulative row's full flag may have been inferred by the old local sum
-- (2026-11-30 recomputed full_refund on every callback), so the flag alone is
-- not provider evidence. Trust only the provider's capture status or a running
-- total that reaches the order total; everything else is decided by the
-- effective amount below.
update public.payment_refunds r
   set provider_full = (
     upper(btrim(r.currency)) = 'GBP'
     and (
       upper(btrim(coalesce(r.evidence->>'capture_status', ''))) = 'REFUNDED'
       or public.refund_checkpoint_pence(r.evidence, r.refund_id, r.amount_pence)
          >= round(o.total_gbp * 100)
     )
   )
  from public.orders o
 where o.order_number = r.order_number
   and r.refund_kind = 'cumulative';

-- Effective refunded amount for an order, per charge, in GBP.
--  * `refund` rows are individual provider refunds and add up.
--  * `cumulative` rows are running totals observed at a point in time; the
--    largest one already contains every refund it covered, so it must never be
--    added on top of individual refunds.
-- Rows without a charge id are attributed to the order's only known charge, so
-- a legacy checkpoint cannot land in a separate group and be added again.
create or replace function public.order_effective_refund_pence(
  p_provider text,
  p_order_number text
) returns bigint
language sql stable security definer set search_path = public as $$
  with rows as (
    select r.payment_id, r.amount_pence, r.refund_kind, r.evidence, r.refund_id
    from public.payment_refunds r
    where r.provider = p_provider
      and r.order_number = p_order_number
      and upper(btrim(r.currency)) = 'GBP'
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

-- Full when the provider asserted a full refund, or when the effective
-- per-charge total reaches the order total. Individual `full_refund` flags are
-- not trusted: the old version could infer them from the double-counted sum.
create or replace function public.order_has_full_refund(
  p_provider text,
  p_order_number text,
  p_total_gbp numeric
) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(
    select 1 from public.payment_refunds r
    where r.provider = p_provider and r.order_number = p_order_number
      and upper(btrim(r.currency)) = 'GBP' and r.provider_full = true
  ) or public.order_effective_refund_pence(p_provider, p_order_number)
       >= round(p_total_gbp * 100)
$$;

-- Orders marked refunded by the old double-counting sum whose refund evidence
-- does not actually reach the order total. This is a read-only reconciliation
-- list for the back office; statuses are never changed automatically.
create or replace function public.refund_state_mismatches()
returns table(
  order_number text,
  payment_method text,
  total_gbp numeric,
  effective_refund_pence bigint,
  refund_reason text,
  created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select
    o.order_number, o.payment_method, o.total_gbp,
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
  v_kind text;
  v_full boolean := coalesce(p_full, false);
  v_effective bigint := 0;
  v_row_full boolean;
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

  -- A refund must belong to the payment channel and charge of this order.
  if v_order.payment_method is not null
     and lower(v_order.payment_method) <> p_provider then
    raise exception 'refund_provider_mismatch';
  end if;
  if p_payment_id is not null and exists(
    select 1 from payment_receipts r
    where r.provider = p_provider and r.payment_id = p_payment_id
      and r.order_number <> p_order_number
  ) then
    raise exception 'refund_charge_order_mismatch';
  end if;

  v_kind := case
    when coalesce(p_evidence->>'recovered_from', '') = 'capture'
      or p_refund_id like '%:recovered:%'
    then 'cumulative' else 'refund' end;

  insert into payment_refunds(
    provider, refund_id, order_number, payment_id, amount_pence, currency,
    full_refund, evidence, refund_kind, provider_full
  ) values (
    p_provider, p_refund_id, p_order_number, p_payment_id, p_amount_pence,
    upper(btrim(p_currency)), coalesce(p_full, false), coalesce(p_evidence, '{}'::jsonb),
    v_kind, coalesce(p_full, false)
  ) on conflict (provider, refund_id) do nothing;

  get diagnostics v_inserted = row_count;

  -- Re-evaluate on duplicate callbacks too: the first callback may have been
  -- stored while the order was still pending, and a later duplicate must not
  -- lose the provider's full-refund conclusion.
  v_effective := public.order_effective_refund_pence(p_provider, p_order_number);
  v_full := v_full
    or v_effective >= round(v_order.total_gbp * 100)
    or exists(
      select 1 from payment_refunds r
      where r.provider = p_provider and r.order_number = p_order_number
        and upper(btrim(r.currency)) = 'GBP' and r.provider_full = true
    );

  -- Never downgrade a provider-asserted (or previously concluded) full refund.
  update payment_refunds
     set full_refund = payment_refunds.full_refund or v_full,
         processed_at = coalesce(processed_at, now())
   where provider = p_provider and refund_id = p_refund_id
   returning full_refund into v_row_full;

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
    'order_status', v_order.status, 'full_refund', coalesce(v_row_full, v_full),
    'refund_kind', v_kind, 'refunded_pence', v_effective
  );
end $$;

revoke all on function public.refund_checkpoint_pence(jsonb,text,bigint) from public,anon,authenticated;
grant execute on function public.refund_checkpoint_pence(jsonb,text,bigint) to service_role;
revoke all on function public.order_effective_refund_pence(text,text) from public,anon,authenticated;
grant execute on function public.order_effective_refund_pence(text,text) to service_role;
revoke all on function public.refund_state_mismatches() from public,anon,authenticated;
grant execute on function public.refund_state_mismatches() to service_role;
revoke all on function public.order_has_full_refund(text,text,numeric) from public,anon,authenticated;
grant execute on function public.order_has_full_refund(text,text,numeric) to service_role;
revoke all on function public.record_external_refund(text,text,text,text,bigint,text,boolean,jsonb)
  from public,anon,authenticated;
grant execute on function public.record_external_refund(text,text,text,text,bigint,text,boolean,jsonb)
  to service_role;

notify pgrst, 'reload schema';
commit;
