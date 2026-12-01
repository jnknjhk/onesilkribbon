-- P2-3: give each dispute alert attempt a claim token so a late result from an
-- older attempt cannot overwrite a newer status or a newer retry. The v1
-- boolean claim function stays in place for compatibility.
begin;

alter table public.payment_disputes
  add column if not exists alert_claim_id uuid;

create or replace function public.claim_dispute_alert_v2(
  p_provider text,
  p_dispute_id text,
  p_status text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_claim uuid := gen_random_uuid();
  v_updated int := 0;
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
         alert_error = null,
         alert_claim_id = v_claim
   where provider = p_provider and dispute_id = p_dispute_id and status = p_status
     and (
       alert_for_status is distinct from p_status
       or alert_status is null
       or alert_status in ('pending','failed')
       or (alert_status = 'sending'
           and (alert_attempted_at is null
                or alert_attempted_at < now() - interval '10 minutes'))
     );
  get diagnostics v_updated = row_count;
  return jsonb_build_object(
    'claimed', v_updated > 0,
    'claim_id', case when v_updated > 0 then v_claim else null end
  );
end $$;

revoke all on function public.claim_dispute_alert_v2(text,text,text) from public,anon,authenticated;
grant execute on function public.claim_dispute_alert_v2(text,text,text) to service_role;

notify pgrst, 'reload schema';
commit;
