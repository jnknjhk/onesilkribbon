-- OSR-14: two admin tabs could save the same product; the older tab silently
-- overwrote the newer price, status or slug. The wrapper checks the row version
-- the editor loaded while holding the product row lock, then calls the existing
-- atomic save function in the same transaction.
begin;

create or replace function public.admin_save_product_versioned(
  p_product jsonb,
  p_skus jsonb,
  p_deleted_sku_ids jsonb,
  p_loaded_updated_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_current timestamptz;
begin
  if p_product is null or jsonb_typeof(p_product) <> 'object' then
    raise exception 'invalid_product';
  end if;

  if nullif(p_product ->> 'id', '') is not null and p_loaded_updated_at is not null then
    v_id := (p_product ->> 'id')::uuid;
    select updated_at into v_current
      from public.products
      where id = v_id
      for update;
    if not found then
      raise exception 'product_not_found';
    end if;
    if v_current is distinct from p_loaded_updated_at then
      raise exception 'product_conflict';
    end if;
  end if;

  return public.admin_save_product(p_product, p_skus, p_deleted_sku_ids);
end $$;

revoke all on function public.admin_save_product_versioned(jsonb, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.admin_save_product_versioned(jsonb, jsonb, jsonb, timestamptz)
  to service_role;

notify pgrst, 'reload schema';
commit;
