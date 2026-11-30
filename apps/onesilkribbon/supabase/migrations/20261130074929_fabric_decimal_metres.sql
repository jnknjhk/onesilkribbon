begin;
set local lock_timeout = '5s';

-- Preserve the units of existing stock, orders and open reservations.
alter table public.product_skus alter column stock_qty type numeric;
alter table public.order_items alter column quantity type numeric;
alter table public.checkout_stock_reservations alter column quantity type numeric;

alter table public.product_skus add constraint stock_qty_tenth_check check (stock_qty = trunc(stock_qty, 1));
alter table public.order_items add constraint order_qty_tenth_check check (quantity = trunc(quantity, 1));
alter table public.checkout_stock_reservations add constraint reservation_qty_tenth_check check (quantity = trunc(quantity, 1));

-- Keep the deployed routines, grants and security options. Fail closed if a
-- routine changed since the quantity expressions below were reviewed.
do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('public.prepare_payment_checkout_v1(jsonb,jsonb)', 'declare v_order orders%rowtype; v_item jsonb;',
      'declare v_order orders%rowtype; v_item jsonb; v_qty numeric;'),
    ('public.prepare_payment_checkout_v1(jsonb,jsonb)', 'if (v_item->>''qty'')::int <= 0 then raise exception ''Invalid quantity''; end if;',
      $quantity$v_qty := (v_item->>'qty')::numeric;
      if v_qty is null or v_qty < 1 or v_qty > 10000 or v_qty <> trunc(v_qty, 1) or
        (v_qty <> trunc(v_qty) and not exists (
          select 1 from public.product_skus s join public.products p on p.id = s.product_id
          where s.id = (v_item->>'skuId')::uuid and p.collection = 'silk-fabric'
        )) then raise exception 'Invalid quantity'; end if;$quantity$),
    ('public.prepare_payment_checkout_v1(jsonb,jsonb)', '(v_item->>''qty'')::int,(v_item->>''price'')::numeric',
      'v_qty,(v_item->>''price'')::numeric'),
    ('public.prepare_payment_checkout_v1(jsonb,jsonb)', '(v_item->>''qty'')::int*(v_item->>''price'')::numeric',
      'round(v_qty*(v_item->>''price'')::numeric, 2)'),
    ('public.prepare_payment_checkout(jsonb,jsonb)', 'sum(quantity*unit_price_gbp)', 'sum(line_total_gbp)'),
    ('public.prepare_payment_checkout(jsonb,jsonb)', 'sum(quantity)::int', 'sum(quantity)'),
    ('public.complete_payment_checkout_v1(text,text)', 'sum(quantity)::int', 'sum(quantity)'),
    ('public.complete_payment_checkout(text,text)', 'sum(quantity)::int', 'sum(quantity)'),
    ('public.finish_order_refund(uuid)', 'sum(quantity)::int', 'sum(quantity)'),
    ('public.admin_insert_sku(uuid,text,jsonb)', '(p_sku ->> ''stock_qty'')::int', '(p_sku ->> ''stock_qty'')::numeric'),
    ('public.admin_save_product(jsonb,jsonb,jsonb)', 'v_loaded int;', 'v_loaded numeric;'),
    ('public.admin_save_product(jsonb,jsonb,jsonb)', 'v_new int;', 'v_new numeric;'),
    ('public.admin_save_product(jsonb,jsonb,jsonb)', 'public.admin_parse_leading_int(v_sku ->> ''loaded_stock_qty'')', '(v_sku ->> ''loaded_stock_qty'')::numeric'),
    ('public.admin_save_product(jsonb,jsonb,jsonb)', 'public.admin_parse_leading_int(v_sku ->> ''stock_qty'')', '(v_sku ->> ''stock_qty'')::numeric'),
    ('public.decrement_sku_stock(uuid,integer)', 'returning stock_qty;', 'returning trunc(stock_qty)::integer;'),
    ('public.admin_stock_page(text,text,integer,integer,integer)', 'p.is_active as product_active', 'p.is_active as product_active, p.collection as product_collection'),
    ('public.admin_stock_page(text,text,integer,integer,integer)', '''is_active'', page.product_active)', '''is_active'', page.product_active, ''collection'', page.product_collection)')
  ) as changes(signature, old_sql, new_sql) loop
    if change.signature like 'public.admin_stock_page(%' and to_regprocedure(change.signature) is null then
      continue;
    end if;
    definition := pg_get_functiondef(change.signature::regprocedure);
    if position(change.old_sql in definition) = 0 then
      raise exception 'Unexpected definition for %', change.signature;
    end if;
    execute replace(definition, change.old_sql, change.new_sql);
  end loop;
end $migration$;

commit;
