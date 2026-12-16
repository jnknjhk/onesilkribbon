-- OSR-17: product save idempotency. The editor sends a client-generated UUID
-- request_id with each save; retries of the same request return the stored
-- result instead of inserting duplicate SKUs. Existing 3-arg
-- admin_save_product and 4-arg admin_save_product_versioned stay callable.
begin;

do $$
begin
  if to_regclass('public.product_save_requests') is null then
    execute $ddl$
      create table "public"."product_save_requests" (
        request_id uuid primary key,
        product_id uuid not null,
        result jsonb not null,
        created_at timestamptz not null default now()
      )
    $ddl$;
  end if;
end $$;

create index if not exists product_save_requests_created_at_idx
  on public.product_save_requests (created_at);

alter table public.product_save_requests enable row level security;
revoke all on public.product_save_requests from public, anon, authenticated;
grant select, insert, update, delete on public.product_save_requests to service_role;

create or replace function public.admin_save_product_requested(
  p_product jsonb,
  p_skus jsonb,
  p_deleted_sku_ids jsonb,
  p_loaded_updated_at timestamptz,
  p_request_id uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_result jsonb;
  v_cached public.product_save_requests%rowtype;
  v_product_id uuid;
  v_current timestamptz;
begin
  if p_product is null or jsonb_typeof(p_product) <> 'object' then
    raise exception 'invalid_product';
  end if;
  if nullif(p_product ->> 'id', '') is not null then
    v_product_id := (p_product ->> 'id')::uuid;
  end if;

  if p_request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('osr_product_save:' || p_request_id::text, 0));
    select * into v_cached
      from public.product_save_requests
     where request_id = p_request_id;
    if found then
      if v_product_id is not null and v_cached.product_id <> v_product_id then
        raise exception 'request_conflict';
      end if;
      return v_cached.result;
    end if;
  end if;

  if p_loaded_updated_at is not null and v_product_id is not null then
    -- Match admin_save_product lock order: media path advisory locks (sorted
    -- across product + SKUs) first, then the product row lock.
    perform public.admin_lock_media_refs(jsonb_build_array(p_product, p_skus));
    select updated_at into v_current
      from public.products
     where id = v_product_id
     for update;
    if not found then
      raise exception 'product_not_found';
    end if;
    if v_current is distinct from p_loaded_updated_at then
      raise exception 'product_conflict';
    end if;
  end if;

  v_result := public.admin_save_product(p_product, p_skus, p_deleted_sku_ids);

  if p_request_id is not null then
    if v_product_id is null then
      begin
        v_product_id := (v_result ->> 'id')::uuid;
      exception when others then
        v_product_id := null;
      end;
    end if;
    if v_product_id is not null then
      insert into public.product_save_requests(request_id, product_id, result)
        values (p_request_id, v_product_id, v_result)
        on conflict (request_id) do nothing;
    end if;
    delete from public.product_save_requests
      where created_at < now() - interval '7 days';
  end if;

  return v_result;
end $$;

create or replace function public.admin_save_product(
  p_product jsonb,
  p_skus jsonb,
  p_deleted_sku_ids jsonb,
  p_request_id uuid
) returns jsonb
language sql security definer set search_path = public as $$
  select public.admin_save_product_requested(
    p_product, p_skus, p_deleted_sku_ids, null::timestamptz, p_request_id
  )
$$;

create or replace function public.admin_save_product_versioned(
  p_product jsonb,
  p_skus jsonb,
  p_deleted_sku_ids jsonb,
  p_loaded_updated_at timestamptz,
  p_request_id uuid
) returns jsonb
language sql security definer set search_path = public as $$
  select public.admin_save_product_requested(
    p_product, p_skus, p_deleted_sku_ids, p_loaded_updated_at, p_request_id
  )
$$;

-- The legacy 4-arg signature from 2026-12-15 used to lock the product row FOR
-- UPDATE before calling admin_save_product, which now takes media advisory
-- locks first => deadlock against the newer wrappers. Route it through the
-- request-aware implementation with a null request id so every save path takes
-- media advisory locks before the product row lock.
create or replace function public.admin_save_product_versioned(
  p_product jsonb,
  p_skus jsonb,
  p_deleted_sku_ids jsonb,
  p_loaded_updated_at timestamptz
) returns jsonb
language sql security definer set search_path = public as $$
  select public.admin_save_product_requested(
    p_product, p_skus, p_deleted_sku_ids, p_loaded_updated_at, null::uuid
  )
$$;

revoke all on function public.admin_save_product_requested(jsonb, jsonb, jsonb, timestamptz, uuid)
  from public, anon, authenticated;
revoke all on function public.admin_save_product(jsonb, jsonb, jsonb, uuid)
  from public, anon, authenticated;
revoke all on function public.admin_save_product_versioned(jsonb, jsonb, jsonb, timestamptz, uuid)
  from public, anon, authenticated;
revoke all on function public.admin_save_product_versioned(jsonb, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.admin_save_product_requested(jsonb, jsonb, jsonb, timestamptz, uuid)
  to service_role;
grant execute on function public.admin_save_product(jsonb, jsonb, jsonb, uuid)
  to service_role;
grant execute on function public.admin_save_product_versioned(jsonb, jsonb, jsonb, timestamptz, uuid)
  to service_role;
grant execute on function public.admin_save_product_versioned(jsonb, jsonb, jsonb, timestamptz)
  to service_role;

notify pgrst, 'reload schema';
commit;
