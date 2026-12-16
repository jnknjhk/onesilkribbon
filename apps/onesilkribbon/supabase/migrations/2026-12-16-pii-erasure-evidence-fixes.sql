-- OSR-16: PII erasure gaps in payment evidence.
--   * orders.notes free text is copied into payment_checkouts.snapshot and
--     payment_notifications.payload as `order.notes`; include it in v_pii so
--     both embedded copies are removed as well as the orders row.
--   * email_log also stores owner_notification / dispute_alert rows keyed by
--     the same order_number. Only rewrite rows addressed to the customer, so
--     internal notification audit evidence keeps its recipient and subject.
begin;

create or replace function public.anonymize_customer_payment_evidence(p_order_numbers text[])
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_number text;
  v_count int := 0;
  v_pii text[] := array[
    'customer_email', 'shipping_name', 'shipping_line1', 'shipping_line2',
    'shipping_city', 'shipping_postcode', 'phone', 'user_id', 'customer_id',
    'notes'
  ];
begin
  if p_order_numbers is null or array_length(p_order_numbers, 1) is null then
    return 0;
  end if;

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
       set evidence = jsonb_build_object('anonymized', true, 'reason', 'customer_erasure')
     where order_number = v_number;

    update paypal_sessions
       set form = jsonb_build_object('anonymized', true, 'reason', 'customer_erasure')::text,
           user_id = null
     where order_number = v_number;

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
