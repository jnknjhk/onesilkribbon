-- Forward migration: make anonymize_customer_payment_evidence compatible with
-- both JSONB (production) and TEXT (fresh schema.sql) paypal_sessions.form
-- column types while preserving shipping_state, notes and email_log scrubbing.
-- Additive and repeatable; does not alter tables or modify existing rows.
begin;

create or replace function public.anonymize_customer_payment_evidence(p_order_numbers text[])
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_number text;
  v_count int := 0;
  v_form_type text;
  v_anonymized jsonb := jsonb_build_object('anonymized', true, 'reason', 'customer_erasure');
  v_pii text[] := array[
    'customer_email', 'shipping_name', 'shipping_line1', 'shipping_line2',
    'shipping_city', 'shipping_postcode', 'shipping_state', 'phone', 'user_id', 'customer_id',
    'notes'
  ];
begin
  if p_order_numbers is null or array_length(p_order_numbers, 1) is null then
    return 0;
  end if;

  select format_type(a.atttypid, a.atttypmod)
    into v_form_type
    from pg_attribute a
   where a.attrelid = 'public.paypal_sessions'::regclass
     and a.attname = 'form'
     and not a.attisdropped;

  for v_number in select distinct unnest(p_order_numbers) loop
    update payment_checkouts
       set snapshot = jsonb_set(snapshot, '{order}', (snapshot -> 'order') - v_pii)
     where order_number = v_number
       and jsonb_typeof(snapshot -> 'order') = 'object';

    update payment_notifications
       set payload = jsonb_set(payload, '{order}', (payload -> 'order') - v_pii)
     where order_number = v_number
       and jsonb_typeof(payload -> 'order') = 'object';

    update payment_receipts
       set evidence = v_anonymized
     where order_number = v_number;

    if v_form_type = 'jsonb' then
      execute 'update public.paypal_sessions set form = $1, user_id = null where order_number = $2'
        using v_anonymized, v_number;
    elsif v_form_type = 'json' then
      execute 'update public.paypal_sessions set form = $1::json, user_id = null where order_number = $2'
        using v_anonymized, v_number;
    else
      execute 'update public.paypal_sessions set form = $1::text, user_id = null where order_number = $2'
        using v_anonymized, v_number;
    end if;

    update orders set notes = null where order_number = v_number;

    update refund_requests set reason = '[redacted]'
     where order_id = (select id from orders where order_number = v_number);

    update email_log
       set to_email = 'deleted-customer@invalid',
           subject = null,
           error = null
     where order_number = v_number
       and kind not in ('owner_notification', 'dispute_alert')
       and lower(btrim(to_email)) = (
         select lower(btrim(customer_email))
           from orders
          where order_number = v_number
       );

    v_count := v_count + 1;
  end loop;

  return v_count;
end $$;

revoke all on function public.anonymize_customer_payment_evidence(text[]) from public, anon, authenticated;
grant execute on function public.anonymize_customer_payment_evidence(text[]) to service_role;

notify pgrst, 'reload schema';
commit;
