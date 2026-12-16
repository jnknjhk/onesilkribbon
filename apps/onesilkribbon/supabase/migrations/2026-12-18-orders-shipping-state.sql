-- Forward migration: store the state/province/territory collected for US/CA/AU
-- checkout addresses so PayPal admin_area_1, admin order views, packing slips,
-- notification emails and customer order pages all retain it.
-- Additive and repeatable; historical orders keep shipping_state = NULL.
begin;
set local lock_timeout = '5s';

alter table public.orders add column if not exists shipping_state text;

-- Persist p_order->>'shipping_state'. Deployed databases route
-- prepare_payment_checkout() to prepare_payment_checkout_v1(); older installs
-- may still insert directly in prepare_payment_checkout(). Patch each reviewed
-- definition in place to preserve grants, SECURITY DEFINER and quantity checks.
do $migration$
declare
  signature text;
  definition text;
begin
  foreach signature in array array[
    'public.prepare_payment_checkout_v1(jsonb,jsonb)',
    'public.prepare_payment_checkout(jsonb,jsonb)'
  ] loop
    if to_regprocedure(signature) is null then
      continue;
    end if;
    definition := pg_get_functiondef(signature::regprocedure);
    if position('shipping_state' in definition) > 0
       or position('insert into orders (' in definition) = 0 then
      continue;
    end if;
    if position('shipping_city,shipping_postcode,shipping_country,phone,payment_method)' in definition) = 0
       or position('p_order->>''shipping_city'',p_order->>''shipping_postcode'',p_order->>''shipping_country'',' in definition) = 0 then
      raise exception 'Unexpected definition for %', signature;
    end if;
    definition := replace(definition,
      'shipping_city,shipping_postcode,shipping_country,phone,payment_method)',
      'shipping_city,shipping_postcode,shipping_country,shipping_state,phone,payment_method)');
    definition := replace(definition,
      'p_order->>''shipping_city'',p_order->>''shipping_postcode'',p_order->>''shipping_country'',',
      'p_order->>''shipping_city'',p_order->>''shipping_postcode'',p_order->>''shipping_country'',p_order->>''shipping_state'',');
    execute definition;
  end loop;
end $migration$;

-- Customer erasure must remove the new address field from payment evidence
-- snapshots and from the retained order row as well.
do $pii$
declare
  definition text;
begin
  if to_regprocedure('public.anonymize_customer_payment_evidence(text[])') is not null then
    definition := pg_get_functiondef('public.anonymize_customer_payment_evidence(text[])'::regprocedure);
    if position('''shipping_state''' in definition) = 0 then
      if position('''shipping_city'', ''shipping_postcode'', ''phone''' in definition) = 0 then
        raise exception 'Unexpected anonymize_customer_payment_evidence definition';
      end if;
      execute replace(definition,
        '''shipping_city'', ''shipping_postcode'', ''phone''',
        '''shipping_city'', ''shipping_postcode'', ''shipping_state'', ''phone''');
    end if;
  end if;

  if to_regprocedure('public.admin_erase_customer_data(text,uuid[],text[])') is not null then
    definition := pg_get_functiondef('public.admin_erase_customer_data(text,uuid[],text[])'::regprocedure);
    if position('shipping_state' in definition) = 0
       and position('shipping_postcode = ''—'',' in definition) > 0 then
      execute replace(definition,
        'shipping_postcode = ''—'',',
        'shipping_postcode = ''—'', shipping_state = ''—'',');
    end if;
  end if;
end $pii$;

notify pgrst, 'reload schema';
commit;
