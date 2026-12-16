-- OSR-16: the fabric decimal migration changed the refund sum to numeric but
-- left v_qty as int, so assignment rounded the restocked count (0.4 -> 0,
-- 2.5 -> 3) reported to the back office. Stock updates themselves were already
-- numeric; keep the returned total in the SKU's own unit.
begin;

create or replace function public.finish_order_refund(p_order_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_order orders%rowtype; v_request refund_requests%rowtype; v_row record; v_qty numeric:=0;
begin
  select * into strict v_order from orders where id=p_order_id for update;
  select * into strict v_request from refund_requests where order_id=p_order_id for update;
  if v_request.completed_at is not null then
    return jsonb_build_object('success',true,'order',to_jsonb(v_order),'already',true);
  end if;
  if not v_request.manual and (v_request.provider_id is null or v_request.provider_status is distinct from 'succeeded') then
    raise exception 'Refund not confirmed by provider';
  end if;
  if v_order.status not in ('paid','shipped','delivered') and
     not (v_order.status='refunded' and v_request.provider_status is not distinct from 'succeeded') then
    raise exception 'Order changed during refund';
  end if;
  if v_request.restock then
    for v_row in select sku_id,sum(quantity) qty from order_items
      where order_id=p_order_id group by sku_id order by sku_id loop
      if v_row.sku_id is null then raise exception 'Missing refund SKU; reconcile stock manually'; end if;
      update product_skus set stock_qty=coalesce(stock_qty,0)+v_row.qty where id=v_row.sku_id;
      if not found then raise exception 'Missing refund SKU'; end if;
      v_qty:=v_qty+v_row.qty;
    end loop;
  end if;
  update orders set status='refunded',refund_reason=v_request.reason where id=p_order_id returning * into v_order;
  update refund_requests set completed_at=now() where order_id=p_order_id;
  return jsonb_build_object('success',true,'order',to_jsonb(v_order),'restocked',
    case when v_request.restock then jsonb_build_object('ok',v_qty,'failed',0) else null end);
end $$;

revoke all on function public.finish_order_refund(uuid) from public, anon, authenticated;
grant execute on function public.finish_order_refund(uuid) to service_role;

notify pgrst, 'reload schema';
commit;
