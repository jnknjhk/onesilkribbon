-- Lock down every server-only SECURITY DEFINER RPC and internal helper/trigger
-- function in the public schema so anonymous and authenticated PostgREST callers
-- cannot invoke admin, payment, stock, refund, address, or guest-order functions
-- via /rest/v1/rpc/*. Only service_role may execute server-only RPCs.

BEGIN;

DO $$
DECLARE
  fn_sig text;
  server_only_rpcs text[] := ARRAY[
    'admin_apply_stock_updates',
    'admin_delete_product',
    'admin_parse_leading_int',
    'admin_sku_code',
    'begin_order_refund',
    'begin_paypal_capture',
    'begin_stripe_creation',
    'claim_dispute_alert',
    'claim_dispute_alert_v2',
    'claim_guest_orders',
    'close_unpaid_order',
    'complete_payment_checkout',
    'complete_payment_checkout_v1',
    'decrement_sku_stock',
    'delete_user_address',
    'generate_order_number',
    'increment_coupon_uses',
    'prepare_payment_checkout',
    'prepare_payment_checkout_v1',
    'prepare_stripe_checkout',
    'prepare_subscription_email',
    'record_external_refund',
    'refund_checkpoint_pence',
    'refund_state_mismatches',
    'release_abandoned_stripe_preparations',
    'release_checkout_reservation',
    'release_expired_paypal_reservations',
    'release_failed_paypal_capture',
    'release_unstarted_stripe_checkout'
  ];
  trigger_only_fns text[] := ARRAY[
    'handle_new_user',
    'protect_payment_items',
    'protect_payment_session',
    'protect_reserved_cancellation',
    'update_updated_at'
  ];
BEGIN
  FOR fn_sig IN
    SELECT format('public.%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = ANY(server_only_rpcs)
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn_sig);
  END LOOP;

  FOR fn_sig IN
    SELECT format('public.%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = ANY(trigger_only_fns)
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', fn_sig);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
