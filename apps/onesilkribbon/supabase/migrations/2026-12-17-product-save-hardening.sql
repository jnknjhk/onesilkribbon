-- OSR-17: harden the atomic product save path.
--   * Width/length columns only accept strict mm/m values matching the editor
--     helper parseDimensionValue; inches/yards/decimals store NULL instead of
--     parseInt-style garbage.
--   * Reject wrong JSON types for images/attribute_config and SKU attributes
--     instead of silently replacing them with empty values.
--   * Persist products.care_instructions on create and update.
--   * Copy admin_sku_costs from product.duplicate_from source SKUs on create,
--     matching by colour/attributes (duplicate_from is not a product column).
--   * Serialise media deletion against product saves with advisory locks on
--     each referenced media path.
begin;
set local lock_timeout = '5s';

-- Strict dimension parser: same semantics as admin/pages/products/product-editor-helpers.js
-- parseDimensionValue(value, unit). Unambiguous integer > 0, optional unit suffix
-- (must match the expected unit when present). Invalid values return NULL.
create or replace function public.admin_parse_dimension(p_value text, p_unit text)
returns integer language plpgsql immutable as $$
declare
  v_text text := btrim(coalesce(p_value, ''));
  v_match text[];
  v_num numeric;
begin
  if v_text = '' then
    return null;
  end if;
  if v_text !~* '^[[:space:]]*[0-9]+[[:space:]]*(mm|m)?[[:space:]]*$' then
    return null;
  end if;
  v_match := regexp_match(v_text, '^[[:space:]]*([0-9]+)[[:space:]]*(mm|m)?[[:space:]]*$', 'i');
  if v_match is null then
    return null;
  end if;
  if v_match[2] is not null and lower(v_match[2]) <> lower(coalesce(p_unit, '')) then
    return null;
  end if;
  v_num := v_match[1]::numeric;
  if v_num <= 0 or v_num > 2147483647 then
    return null;
  end if;
  return v_num::integer;
exception when others then
  return null;
end $$;

create or replace function public.admin_dimension_key_present(p_attributes jsonb, p_names text[])
returns boolean language sql immutable as $$
  select exists (
    select 1
      from jsonb_object_keys(case when jsonb_typeof(p_attributes) = 'object' then p_attributes else '{}'::jsonb end) as k
     where lower(btrim(k)) in (select lower(btrim(n)) from unnest(p_names) as n)
  )
$$;

-- Mirrors helper dimensionsValue(): exact names first, then trimmed
-- case-insensitive key match; an invalid explicit attribute stores NULL
-- instead of falling through to a stale fallback.
create or replace function public.admin_dimension_attribute(p_attributes jsonb, p_names text[])
returns text language plpgsql immutable as $$
declare
  v_name text;
  v_entry record;
begin
  if p_attributes is null or jsonb_typeof(p_attributes) <> 'object' then
    return null;
  end if;
  foreach v_name in array p_names loop
    if p_attributes ? v_name and btrim(coalesce(p_attributes ->> v_name, '')) <> '' then
      return btrim(p_attributes ->> v_name);
    end if;
  end loop;
  for v_entry in select key, value from jsonb_each_text(p_attributes) loop
    if btrim(coalesce(v_entry.value, '')) <> ''
       and exists (
         select 1 from unnest(p_names) as n
          where lower(btrim(n)) = lower(btrim(v_entry.key))
       ) then
      return btrim(v_entry.value);
    end if;
  end loop;
  return null;
end $$;

create or replace function public.admin_dimension_value(
  p_attributes jsonb, p_names text[], p_unit text, p_fallback text
) returns integer language plpgsql immutable as $$
declare
  v_attr text;
begin
  v_attr := public.admin_dimension_attribute(p_attributes, p_names);
  if v_attr is not null then
    return public.admin_parse_dimension(v_attr, p_unit);
  end if;
  return public.admin_parse_dimension(p_fallback, p_unit);
end $$;

-- Media reference locks: product saves take the same per-path advisory lock
-- that admin_delete_media holds while re-checking references inside its
-- transaction, so a delete cannot slip between the check and the save.
create or replace function public.admin_lock_media_refs(p_payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_path text;
begin
  if p_payload is null then
    return;
  end if;
  for v_path in
    select distinct m[1]
      from regexp_matches(coalesce(p_payload::text, ''),
        '/storage/v1/object/public/media/([A-Za-z0-9._/-]+)', 'g') as m
     order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('osr_media:' || v_path, 0));
  end loop;
end $$;

-- Wrong JSON types must fail loudly instead of being coerced to empty arrays.
create or replace function public.admin_text_array(p_value jsonb)
returns text[] language plpgsql immutable as $$
declare
  v_elem jsonb;
  v_out text[] := '{}';
begin
  if p_value is null then
    return v_out;
  end if;
  if jsonb_typeof(p_value) <> 'array' then
    raise exception 'invalid_images';
  end if;
  for v_elem in select jsonb_array_elements(p_value) loop
    if jsonb_typeof(v_elem) <> 'string' then
      raise exception 'invalid_images';
    end if;
    v_out := array_append(v_out, v_elem #>> '{}');
  end loop;
  return v_out;
end $$;

create or replace function public.admin_json_array(p_value jsonb)
returns jsonb language plpgsql immutable as $$
begin
  if p_value is null then
    return '[]'::jsonb;
  end if;
  if jsonb_typeof(p_value) <> 'array' then
    raise exception 'invalid_attribute_config';
  end if;
  return p_value;
end $$;

create or replace function public.admin_insert_sku(p_product_id uuid, p_slug text, p_sku jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_attr jsonb;
  v_price numeric;
  v_stock numeric;
begin
  if p_sku is null or jsonb_typeof(p_sku) <> 'object' then
    raise exception 'invalid_skus';
  end if;
  if (p_sku ? 'attributes') and jsonb_typeof(p_sku -> 'attributes') is distinct from 'object' then
    raise exception 'invalid_attributes';
  end if;
  v_attr := case
    when jsonb_typeof(p_sku -> 'attributes') = 'object' then p_sku -> 'attributes'
    else '{}'::jsonb
  end;

  begin
    v_price := (p_sku ->> 'price_gbp')::numeric;
  exception when others then
    raise exception 'invalid_price';
  end;
  if v_price is null or v_price < 0 or v_price > 99999999.99 or v_price <> round(v_price, 2) then
    raise exception 'invalid_price';
  end if;

  begin
    v_stock := (p_sku ->> 'stock_qty')::numeric;
  exception when others then
    raise exception 'invalid_stock';
  end;
  if coalesce(v_stock, 0) < 0 then
    raise exception 'invalid_stock';
  end if;

  insert into public.product_skus(
    product_id, sku_code, colour, colour_hex, width_mm, length_m,
    price_gbp, stock_qty, is_active, attributes, images
  ) values (
    p_product_id,
    public.admin_sku_code(p_slug),
    coalesce(
      nullif(p_sku ->> 'colour', ''),
      nullif(v_attr ->> '颜色', ''),
      nullif(v_attr ->> 'Colour', ''),
      nullif(v_attr ->> 'Color', ''),
      '默认'
    ),
    coalesce(nullif(p_sku ->> 'colour_hex', ''), '#D4C5B0'),
    public.admin_dimension_value(v_attr, array['宽度','Width'], 'mm', p_sku ->> 'width_mm'),
    public.admin_dimension_value(v_attr, array['长度','Length'], 'm', p_sku ->> 'length_m'),
    v_price,
    coalesce(v_stock, 0),
    coalesce((p_sku ->> 'is_active')::boolean, true),
    v_attr,
    (jsonb_populate_record(null::public.product_skus, jsonb_build_object('images', to_jsonb(public.admin_text_array(p_sku -> 'images'))))).images
  ) returning id into v_id;

  return v_id;
end $$;

-- 创建或更新商品。整个过程在一个事务里：任何一步失败，商品和 SKU 都不会留下
-- 半保存状态。库存仍然使用 loaded_stock_qty 做乐观并发保护。
create or replace function public.admin_save_product(
  p_product jsonb,
  p_skus jsonb,
  p_deleted_sku_ids jsonb default '[]'::jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_existing public.products%rowtype;
  v_existing_sku public.product_skus%rowtype;
  v_sku jsonb;
  v_attr jsonb;
  v_sku_id uuid;
  v_loaded numeric;
  v_new numeric;
  v_price numeric;
  v_deleted int := 0;
  v_deactivated int := 0;
  v_del text;
  v_old_slug text;
  v_new_slug text;
  v_redirects text;
  v_map jsonb;
  v_created boolean := false;
  v_duplicate_from uuid;
  v_new_sku record;
  v_unit_cost numeric;
begin
  if p_product is null or jsonb_typeof(p_product) <> 'object' then
    raise exception 'invalid_product';
  end if;
  if p_skus is null or jsonb_typeof(p_skus) <> 'array' then
    raise exception 'invalid_skus';
  end if;
  if p_deleted_sku_ids is null or jsonb_typeof(p_deleted_sku_ids) <> 'array' then
    raise exception 'invalid_deleted_skus';
  end if;

  if nullif(p_product ->> 'id', '') is null then
    if p_product ->> 'slug' is null
       or p_product ->> 'slug' = 'new'
       or length(p_product ->> 'slug') > 80
       or (p_product ->> 'slug') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
      raise exception 'invalid_slug';
    end if;
    if (not (p_product ? 'collection'))
       or p_product ->> 'collection' is null
       or length(p_product ->> 'collection') > 80
       or (p_product ->> 'collection') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
      raise exception 'invalid_collection';
    end if;
  else
    if (p_product ? 'slug') and (
       p_product ->> 'slug' is null
       or p_product ->> 'slug' = 'new'
       or length(p_product ->> 'slug') > 80
       or (p_product ->> 'slug') !~ '^[a-z0-9]+(-[a-z0-9]+)*$') then
      raise exception 'invalid_slug';
    end if;
    if (p_product ? 'collection') and (
       p_product ->> 'collection' is null
       or length(p_product ->> 'collection') > 80
       or (p_product ->> 'collection') !~ '^[a-z0-9]+(-[a-z0-9]+)*$') then
      raise exception 'invalid_collection';
    end if;
  end if;

  -- Serialise against media deletion while this transaction writes references.
  -- Collect/dedupe/sort every media path across the product and its SKUs in a
  -- single pass so two saves mentioning the same paths cannot lock them in
  -- opposite order.
  perform public.admin_lock_media_refs(jsonb_build_array(p_product, p_skus));

  -- 同一个 SKU 不能在提交列表里出现两次
  if exists (
    select 1 from (
      select value ->> 'id' as id
      from jsonb_array_elements(p_skus)
      where value ->> 'id' is not null
    ) submitted
    group by id having count(*) > 1
  ) then
    raise exception 'sku_duplicate';
  end if;

  -- 同一个 SKU 不能既提交又删除
  if exists (
    select 1
    from jsonb_array_elements(p_skus) submitted
    where submitted ->> 'id' is not null
      and submitted ->> 'id' in (select jsonb_array_elements_text(p_deleted_sku_ids))
  ) then
    raise exception 'sku_conflict';
  end if;

  if nullif(p_product ->> 'id', '') is not null then
    v_id := (p_product ->> 'id')::uuid;
    select * into v_existing from public.products where id = v_id for update;
    if not found then
      raise exception 'product_not_found';
    end if;

    v_old_slug := v_existing.slug;
    v_new_slug := case when p_product ? 'slug' then p_product ->> 'slug' else v_existing.slug end;

    -- 和旧 API 的 update 行为一致：payload 里没有的字段保持原值，不能因为
    -- 某个调用方少传一个字段就把商品信息清空。
    update public.products set
      name = case when p_product ? 'name' then p_product ->> 'name' else v_existing.name end,
      slug = v_new_slug,
      description = case when p_product ? 'description' then p_product ->> 'description' else v_existing.description end,
      care_instructions = case when p_product ? 'care_instructions' then p_product ->> 'care_instructions' else v_existing.care_instructions end,
      collection = case when p_product ? 'collection' then p_product ->> 'collection' else v_existing.collection end,
      is_active = case when p_product ? 'is_active' then coalesce((p_product ->> 'is_active')::boolean, true) else v_existing.is_active end,
      is_featured = case when p_product ? 'is_featured' then coalesce((p_product ->> 'is_featured')::boolean, false) else v_existing.is_featured end,
      sort_order = case when p_product ? 'sort_order' then coalesce(nullif(p_product ->> 'sort_order', '')::int, 0) else v_existing.sort_order end,
      images = case when p_product ? 'images' then (jsonb_populate_record(null::public.products, jsonb_build_object('images', to_jsonb(public.admin_text_array(p_product -> 'images'))))).images else v_existing.images end,
      attribute_config = case when p_product ? 'attribute_config' then public.admin_json_array(p_product -> 'attribute_config') else v_existing.attribute_config end,
      specifications = case when p_product ? 'specifications' then public.admin_json_array(p_product -> 'specifications') else v_existing.specifications end,
      updated_at = now()
    where id = v_id;

    -- 旧网址重定向：和 packages/core/lib/product-redirects.js 保持同一份数据格式。
    if v_old_slug is distinct from v_new_slug and nullif(v_old_slug, '') is not null then
      begin
        select value into v_redirects from public.settings where key = 'product_slug_redirects';
        if v_redirects is null or btrim(v_redirects) = '' then
          v_map := '{}'::jsonb;
        else
          v_map := v_redirects::jsonb;
        end if;
      exception when others then
        v_map := '{}'::jsonb;
      end;

      if v_map is null or jsonb_typeof(v_map) <> 'object' then
        v_map := '{}'::jsonb;
      end if;
      v_map := v_map || jsonb_build_object(v_old_slug, v_id::text);
      if v_new_slug is not null then
        v_map := v_map - v_new_slug;
      end if;
      insert into public.settings(key, value)
        values ('product_slug_redirects', v_map::text)
        on conflict (key) do update set value = excluded.value;
    end if;
  else
    insert into public.products(
      name, slug, description, care_instructions, collection, is_active, is_featured,
      sort_order, images, attribute_config, specifications
    ) values (
      p_product ->> 'name',
      p_product ->> 'slug',
      p_product ->> 'description',
      p_product ->> 'care_instructions',
      p_product ->> 'collection',
      coalesce((p_product ->> 'is_active')::boolean, true),
      coalesce((p_product ->> 'is_featured')::boolean, false),
      coalesce(nullif(p_product ->> 'sort_order', '')::int, 0),
      (jsonb_populate_record(null::public.products, jsonb_build_object('images', to_jsonb(public.admin_text_array(p_product -> 'images'))))).images,
      public.admin_json_array(p_product -> 'attribute_config'),
      public.admin_json_array(p_product -> 'specifications')
    ) returning id into v_id;

    v_created := true;
    v_new_slug := p_product ->> 'slug';
  end if;

  -- 新建商品没有历史 SKU 可删；忽略误传的删除列表，保持旧 create 的行为。
  if not v_created then
    -- Stable lock order: lock every existing SKU named in this save in
    -- ascending id order before mutating, matching checkout's ORDER BY sku_id.
    for v_del in
      select affected.sku_id
        from (
          select value as sku_id
            from jsonb_array_elements_text(p_deleted_sku_ids) as deleted(value)
          union
          select value ->> 'id' as sku_id
            from jsonb_array_elements(p_skus) as submitted(value)
           where nullif(value ->> 'id', '') is not null
        ) affected
       order by affected.sku_id::uuid
    loop
      perform 1 from public.product_skus
        where id = v_del::uuid and product_id = v_id
        for update;
    end loop;

    -- 先处理明确删除的 SKU。有订单历史的只停用，没有历史的才真正删除。
    -- 去重：旧前端可能把同一个 SKU 重复放进删除列表。
    for v_del in
      select distinct value
        from jsonb_array_elements_text(p_deleted_sku_ids) as deleted(value)
       order by value
    loop
      select * into v_existing_sku
        from public.product_skus
        where id = v_del::uuid and product_id = v_id
        for update;
      if not found then
        raise exception 'sku_not_found';
      end if;

      if exists (select 1 from public.order_items where sku_id = v_existing_sku.id) then
        update public.product_skus set is_active = false where id = v_existing_sku.id;
        v_deactivated := v_deactivated + 1;
      else
        delete from public.product_skus where id = v_existing_sku.id;
        v_deleted := v_deleted + 1;
      end if;
    end loop;
  end if;

  -- 更新已有 SKU / 插入新 SKU。create 模式下一律插入，忽略误传的 id。
  for v_sku in
    select value
      from jsonb_array_elements(p_skus)
     order by nullif(value ->> 'id', '') nulls first
  loop
    if v_sku is null or jsonb_typeof(v_sku) <> 'object' then
      raise exception 'invalid_skus';
    end if;
    if (v_sku ? 'attributes') and jsonb_typeof(v_sku -> 'attributes') is distinct from 'object' then
      raise exception 'invalid_attributes';
    end if;
    v_attr := case
      when jsonb_typeof(v_sku -> 'attributes') = 'object' then v_sku -> 'attributes'
      else '{}'::jsonb
    end;

    if not v_created and nullif(v_sku ->> 'id', '') is not null then
      v_sku_id := (v_sku ->> 'id')::uuid;
      select * into v_existing_sku
        from public.product_skus
        where id = v_sku_id and product_id = v_id
        for update;
      if not found then
        raise exception 'sku_not_found';
      end if;

      if v_sku ? 'price_gbp' then
        begin
          v_price := (v_sku ->> 'price_gbp')::numeric;
        exception when others then
          raise exception 'invalid_price';
        end;
        if v_price is null or v_price < 0 or v_price > 99999999.99 or v_price <> round(v_price, 2) then
          raise exception 'invalid_price';
        end if;
      end if;

      begin
        v_loaded := (v_sku ->> 'loaded_stock_qty')::numeric;
        v_new := (v_sku ->> 'stock_qty')::numeric;
      exception when others then
        raise exception 'invalid_stock';
      end;
      if v_new is not null and v_new < 0 then
        raise exception 'invalid_stock';
      end if;

      if coalesce(v_new, 0) is distinct from coalesce(v_loaded, 0) then
        update public.product_skus set
          colour = case
            when v_sku ? 'colour' or v_attr ? '颜色' or v_attr ? 'Colour' or v_attr ? 'Color' then
              coalesce(
                nullif(v_sku ->> 'colour', ''),
                nullif(v_attr ->> '颜色', ''),
                nullif(v_attr ->> 'Colour', ''),
                nullif(v_attr ->> 'Color', ''),
                '默认'
              )
            else v_existing_sku.colour
          end,
          colour_hex = case when v_sku ? 'colour_hex'
            then coalesce(nullif(v_sku ->> 'colour_hex', ''), '#D4C5B0')
            else v_existing_sku.colour_hex end,
          width_mm = case when v_sku ? 'width_mm' or public.admin_dimension_key_present(v_attr, array['宽度','Width'])
            then public.admin_dimension_value(v_attr, array['宽度','Width'], 'mm', v_sku ->> 'width_mm')
            else v_existing_sku.width_mm end,
          length_m = case when v_sku ? 'length_m' or public.admin_dimension_key_present(v_attr, array['长度','Length'])
            then public.admin_dimension_value(v_attr, array['长度','Length'], 'm', v_sku ->> 'length_m')
            else v_existing_sku.length_m end,
          price_gbp = case when v_sku ? 'price_gbp' then v_price else v_existing_sku.price_gbp end,
          stock_qty = coalesce(v_new, 0),
          is_active = case when v_sku ? 'is_active'
            then coalesce((v_sku ->> 'is_active')::boolean, true)
            else v_existing_sku.is_active end,
          attributes = case when v_sku ? 'attributes' then v_attr else v_existing_sku.attributes end,
          images = case when v_sku ? 'images'
            then (jsonb_populate_record(null::public.product_skus, jsonb_build_object('images', to_jsonb(public.admin_text_array(v_sku -> 'images'))))).images
            else v_existing_sku.images end
        where id = v_sku_id and product_id = v_id
          and ((v_loaded is null and stock_qty is null) or stock_qty = v_loaded);

        if not found then
          raise exception 'stock_conflict';
        end if;
      else
        -- 库存没改过就不写 stock_qty，避免覆盖这期间订单 webhook 扣掉的库存。
        update public.product_skus set
          colour = case
            when v_sku ? 'colour' or v_attr ? '颜色' or v_attr ? 'Colour' or v_attr ? 'Color' then
              coalesce(
                nullif(v_sku ->> 'colour', ''),
                nullif(v_attr ->> '颜色', ''),
                nullif(v_attr ->> 'Colour', ''),
                nullif(v_attr ->> 'Color', ''),
                '默认'
              )
            else v_existing_sku.colour
          end,
          colour_hex = case when v_sku ? 'colour_hex'
            then coalesce(nullif(v_sku ->> 'colour_hex', ''), '#D4C5B0')
            else v_existing_sku.colour_hex end,
          width_mm = case when v_sku ? 'width_mm' or public.admin_dimension_key_present(v_attr, array['宽度','Width'])
            then public.admin_dimension_value(v_attr, array['宽度','Width'], 'mm', v_sku ->> 'width_mm')
            else v_existing_sku.width_mm end,
          length_m = case when v_sku ? 'length_m' or public.admin_dimension_key_present(v_attr, array['长度','Length'])
            then public.admin_dimension_value(v_attr, array['长度','Length'], 'm', v_sku ->> 'length_m')
            else v_existing_sku.length_m end,
          price_gbp = case when v_sku ? 'price_gbp' then v_price else v_existing_sku.price_gbp end,
          is_active = case when v_sku ? 'is_active'
            then coalesce((v_sku ->> 'is_active')::boolean, true)
            else v_existing_sku.is_active end,
          attributes = case when v_sku ? 'attributes' then v_attr else v_existing_sku.attributes end,
          images = case when v_sku ? 'images'
            then (jsonb_populate_record(null::public.product_skus, jsonb_build_object('images', to_jsonb(public.admin_text_array(v_sku -> 'images'))))).images
            else v_existing_sku.images end
        where id = v_sku_id and product_id = v_id;

        if not found then
          raise exception 'sku_not_found';
        end if;
      end if;
    else
      perform public.admin_insert_sku(v_id, v_new_slug, v_sku);
    end if;
  end loop;

  if v_created then
    -- Copy per-SKU costs from the duplicated product, matching each new SKU to
    -- the best source SKU by colour/attributes. duplicate_from itself is not a
    -- products column and is ignored by the INSERT above.
    if nullif(btrim(coalesce(p_product ->> 'duplicate_from', '')), '') is not null then
      begin
        v_duplicate_from := (p_product ->> 'duplicate_from')::uuid;
      exception when others then
        raise exception 'invalid_duplicate_from';
      end;
      if v_duplicate_from <> v_id then
        for v_new_sku in
          select id, colour, coalesce(attributes, '{}'::jsonb) as attributes
            from public.product_skus
           where product_id = v_id
           order by id
        loop
          v_unit_cost := null;
          select c.unit_cny into v_unit_cost
            from public.product_skus src
            join public.admin_sku_costs c on c.sku_id = src.id
           where src.product_id = v_duplicate_from
             and c.unit_cny is not null
             and (
               (src.colour is not distinct from v_new_sku.colour
                and coalesce(src.attributes, '{}'::jsonb) = v_new_sku.attributes)
               or coalesce(src.attributes, '{}'::jsonb) = v_new_sku.attributes
               or src.colour is not distinct from v_new_sku.colour
             )
           order by
             case
               when src.colour is not distinct from v_new_sku.colour
                and coalesce(src.attributes, '{}'::jsonb) = v_new_sku.attributes then 0
               when coalesce(src.attributes, '{}'::jsonb) = v_new_sku.attributes then 1
               else 2
             end,
             src.id
           limit 1;
          if found then
            insert into public.admin_sku_costs(sku_id, unit_cny)
              values (v_new_sku.id, v_unit_cost)
              on conflict (sku_id) do update
                set unit_cny = excluded.unit_cny, updated_at = now();
          end if;
        end loop;
      end if;
    end if;
    return jsonb_build_object('id', v_id, 'deleted', 0, 'deactivated', 0);
  end if;
  return jsonb_build_object('ok', true, 'deleted', v_deleted, 'deactivated', v_deactivated);
end $$;

revoke all on function public.admin_parse_dimension(text, text) from public, anon, authenticated;
revoke all on function public.admin_dimension_key_present(jsonb, text[]) from public, anon, authenticated;
revoke all on function public.admin_dimension_attribute(jsonb, text[]) from public, anon, authenticated;
revoke all on function public.admin_dimension_value(jsonb, text[], text, text) from public, anon, authenticated;
revoke all on function public.admin_lock_media_refs(jsonb) from public, anon, authenticated;
revoke all on function public.admin_text_array(jsonb) from public, anon, authenticated;
revoke all on function public.admin_json_array(jsonb) from public, anon, authenticated;
revoke all on function public.admin_insert_sku(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.admin_save_product(jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.admin_parse_dimension(text, text) to service_role;
grant execute on function public.admin_dimension_key_present(jsonb, text[]) to service_role;
grant execute on function public.admin_dimension_attribute(jsonb, text[]) to service_role;
grant execute on function public.admin_dimension_value(jsonb, text[], text, text) to service_role;
grant execute on function public.admin_lock_media_refs(jsonb) to service_role;
grant execute on function public.admin_text_array(jsonb) to service_role;
grant execute on function public.admin_json_array(jsonb) to service_role;
grant execute on function public.admin_insert_sku(uuid, text, jsonb) to service_role;
grant execute on function public.admin_save_product(jsonb, jsonb, jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
