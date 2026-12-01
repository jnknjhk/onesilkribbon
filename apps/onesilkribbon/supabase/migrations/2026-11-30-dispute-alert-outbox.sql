-- OSR-10: owner dispute alerts become a durable outbox. The first send can
-- fail without losing the notification; duplicate webhooks for the same status
-- cannot send twice, while a new status gets its own alert.
begin;

alter table public.payment_disputes
  add column if not exists alert_status text
    check (alert_status is null or alert_status in ('pending','sending','sent','failed')),
  add column if not exists alert_for_status text,
  add column if not exists alert_attempted_at timestamptz,
  add column if not exists alert_sent_at timestamptz,
  add column if not exists alert_error text;

-- Existing rows predate the outbox. Mark them as already handled so deploying
-- this migration cannot replay alerts for old disputes.
update public.payment_disputes
   set alert_status = 'sent',
       alert_for_status = status,
       alert_sent_at = coalesce(alert_sent_at, updated_at),
       alert_attempted_at = coalesce(alert_attempted_at, updated_at)
 where alert_status is null;

-- Claim exactly one send attempt for a dispute status. A stale "sending" claim
-- (process crashed mid-send) is reclaimable after ten minutes.
create or replace function public.claim_dispute_alert(
  p_provider text,
  p_dispute_id text,
  p_status text
) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_updated int := 0;
begin
  if p_provider not in ('stripe','paypal')
     or nullif(btrim(p_dispute_id), '') is null
     or nullif(btrim(p_status), '') is null then
    raise exception 'invalid_dispute_alert';
  end if;
  update public.payment_disputes
     set alert_status = 'sending',
         alert_for_status = p_status,
         alert_attempted_at = now(),
         alert_error = null
   where provider = p_provider and dispute_id = p_dispute_id and status = p_status
     and (
       alert_for_status is distinct from p_status
       or alert_status in ('pending','failed')
       or (alert_status = 'sending' and alert_attempted_at < now() - interval '10 minutes')
     );
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end $$;

revoke all on function public.claim_dispute_alert(text,text,text) from public,anon,authenticated;
grant execute on function public.claim_dispute_alert(text,text,text) to service_role;

notify pgrst, 'reload schema';
commit;
