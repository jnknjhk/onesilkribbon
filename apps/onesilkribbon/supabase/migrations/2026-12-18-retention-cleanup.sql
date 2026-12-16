-- 2026-12-18 · 运营日志保留期清理
--
-- Additive forward migration for the P2 privacy finding: operational tables
-- (subscription rate-limit counters, subscription verification requests and
-- email_log) retained recipient addresses, verification tokens, subjects and
-- error details indefinitely.
--
-- Retention policy (safe and repeatable; never touches orders, payment evidence
-- or admin audit logs):
--   * subscription_email_attempts: delete rows older than 48 hours.
--   * subscription_email_requests: delete rows older than 30 days when the
--     request was already sent (sent_at is not null) or its token expired
--     (token_expires_at < p_now).
--   * email_log: older than 12 months clear subject and error; older than
--     24 months replace to_email with 'deleted-customer@invalid'. kind, status,
--     order_number and created_at remain for operational statistics/history.
--
-- Only the service role may execute the cleanup function. The Node scheduler
-- and the admin maintenance action both call the same RPC, serialized by a
-- transaction advisory lock so scheduled and manual runs never overlap.
begin;

-- Requests are cleaned by created_at; the existing index leads with email.
do $$
begin
  if to_regclass('public.subscription_email_requests') is not null then
    execute 'create index if not exists subscription_requests_created_at on public.subscription_email_requests (created_at)';
  end if;
end $$;

create or replace function public.admin_prune_operational_data(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_attempts integer := 0;
  v_requests integer := 0;
  v_subjects integer := 0;
  v_recipients integer := 0;
begin
  -- Serialize concurrent scheduled/manual runs across server instances.
  perform pg_advisory_xact_lock(714141007);

  delete from public.subscription_email_attempts
   where created_at < v_now - interval '48 hours';
  get diagnostics v_attempts = row_count;

  delete from public.subscription_email_requests
   where created_at < v_now - interval '30 days'
     and (sent_at is not null or token_expires_at < v_now);
  get diagnostics v_requests = row_count;

  update public.email_log
     set subject = null,
         error = null
   where created_at < v_now - interval '12 months'
     and (subject is not null or error is not null);
  get diagnostics v_subjects = row_count;

  update public.email_log
     set to_email = 'deleted-customer@invalid'
   where created_at < v_now - interval '24 months'
     and to_email is distinct from 'deleted-customer@invalid';
  get diagnostics v_recipients = row_count;

  return jsonb_build_object(
    'attemptsDeleted', v_attempts,
    'requestsDeleted', v_requests,
    'emailSubjectsCleared', v_subjects,
    'emailRecipientsRedacted', v_recipients
  );
end $$;

revoke all on function public.admin_prune_operational_data(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_prune_operational_data(timestamptz) to service_role;

notify pgrst, 'reload schema';
commit;
