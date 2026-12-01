-- OSR-12: apply a whole stock edit in one database transaction instead of one
-- round trip per SKU. Per-row baselines and conflicts are preserved, 0.1-metre
-- precision is enforced, and a retry recognises values it already wrote.
begin;

create or replace function public.admin_apply_stock_updates(p_updates jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_item jsonb;
  v_id uuid;
  v_qty numeric;
  v_expected numeric;
  v_current numeric;
  v_has_expected boolean;
  v_found boolean;
  v_results jsonb := '[]'::jsonb;
begin
  if p_updates is null or jsonb_typeof(p_updates) <> 'array'
     or jsonb_array_length(p_updates) < 1 or jsonb_array_length(p_updates) > 500 then
    raise exception 'invalid_stock_updates';
  end if;

  -- Validate the entire batch before the first write. A malformed later row
  -- must not commit earlier rows.
  for v_item in select * from jsonb_array_elements(p_updates) loop
    if jsonb_typeof(v_item) <> 'object' then raise exception 'invalid_stock_updates'; end if;
    begin
      v_id := (v_item->>'id')::uuid;
      v_qty := (v_item->>'stock_qty')::numeric;
    exception when others then
      raise exception 'invalid_stock_updates';
    end;
    if v_id is null or v_qty is null or v_qty < 0 or v_qty > 2147483647
       or v_qty <> trunc(v_qty, 1) then
      raise exception 'invalid_stock_updates';
    end if;
    v_has_expected := v_item ? 'expected' and jsonb_typeof(v_item->'expected') <> 'null';
    if v_has_expected then
      begin
        v_expected := (v_item->>'expected')::numeric;
      exception when others then
        raise exception 'invalid_stock_updates';
      end;
      if v_expected is null or v_expected <> trunc(v_expected, 1) or v_expected > 2147483647 then
        raise exception 'invalid_stock_updates';
      end if;
    end if;
    -- Fractional metres are only meaningful for silk fabric.
    if v_qty <> trunc(v_qty) then
      if not exists(
        select 1 from product_skus s join products p on p.id = s.product_id
        where s.id = v_id and p.collection = 'silk-fabric'
      ) then
        raise exception 'fractional_stock_requires_fabric';
      end if;
    end if;
  end loop;

  -- Stable lock order keeps concurrent stock edits from deadlocking each other
  -- or checkout's per-SKU reservation order.
  for v_item in select * from jsonb_array_elements(p_updates) order by (value->>'id') loop
    v_id := (v_item->>'id')::uuid;
    v_qty := (v_item->>'stock_qty')::numeric;
    v_has_expected := v_item ? 'expected' and jsonb_typeof(v_item->'expected') <> 'null';
    v_expected := case when v_has_expected then (v_item->>'expected')::numeric else null end;

    update product_skus
       set stock_qty = v_qty
     where id = v_id
       and (
         (v_has_expected and stock_qty = v_expected)
         or (not v_has_expected and stock_qty is null)
       );
    get diagnostics v_found = row_count;

    if v_found then
      v_results := v_results || jsonb_build_array(jsonb_build_object('id', v_id, 'ok', true, 'stock_qty', v_qty));
      continue;
    end if;

    select stock_qty into v_current from product_skus where id = v_id;
    if not found then
      v_results := v_results || jsonb_build_array(jsonb_build_object('id', v_id, 'ok', false, 'error', '找不到这个 SKU'));
    elsif v_current is not distinct from v_qty then
      -- A lost response followed by a retry: the requested value is already saved.
      v_results := v_results || jsonb_build_array(jsonb_build_object('id', v_id, 'ok', true, 'stock_qty', v_current, 'already', true));
    else
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'id', v_id, 'ok', false, 'conflict', true, 'current', v_current,
        'error', format('库存已变成 %s（期间可能有新订单），请确认后再改', coalesce(v_current::text, '0'))
      ));
    end if;
  end loop;

  return v_results;
end $$;

revoke all on function public.admin_apply_stock_updates(jsonb) from public,anon,authenticated;
grant execute on function public.admin_apply_stock_updates(jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
