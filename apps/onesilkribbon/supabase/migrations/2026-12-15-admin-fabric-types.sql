-- Replace the retired admin fabric categories with admin-managed fabric types.
-- Products keep their stored Fabric type value; value/slug remain stable when
-- the admin renames the Chinese or English display label.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table public.fabric_types (
  id uuid primary key default gen_random_uuid(),
  value text not null unique check (value = btrim(value) and char_length(value) between 1 and 120),
  slug text not null unique check (slug = btrim(slug) and char_length(slug) between 1 and 120),
  name_zh text not null check (
    name_zh = btrim(name_zh)
    and char_length(name_zh) between 1 and 60
    and name_zh not in ('全部布种', '布种管理', '布种待确认')
  ),
  name_en text not null check (name_en = btrim(name_en) and char_length(name_en) between 1 and 120),
  position integer not null default 10 check (position between 0 and 999999),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index fabric_types_name_zh_idx on public.fabric_types (lower(name_zh));
create unique index fabric_types_name_en_idx on public.fabric_types (lower(name_en));
create index fabric_types_position_idx on public.fabric_types (position, name_en);

alter table public.fabric_types enable row level security;
revoke all on public.fabric_types from public, anon, authenticated;
grant select, insert, update, delete on public.fabric_types to service_role;

insert into public.fabric_types (value, slug, name_zh, name_en, position) values
  ('Crêpe Satin', 'crepe-satin', '真丝素绉缎', 'Crepe Satin', 10),
  ('Crêpe de Chine', 'crepe-de-chine', '真丝双绉', 'Crepe de Chine', 20),
  ('Chiffon', 'chiffon', '真丝雪纺', 'Chiffon', 30),
  ('Georgette', 'georgette', '真丝乔其', 'Georgette', 40),
  ('Stretch Satin', 'stretch-satin', '弹力缎', 'Stretch Satin', 50),
  ('Stretch Double Georgette', 'stretch-double-georgette', '弹力双乔', 'Stretch Double Georgette', 60),
  ('Organza', 'organza', '欧根纱', 'Organza', 70),
  ('Habotai', 'habotai', '电力纺', 'Habotai', 80),
  ('Silk-Wool Twill', 'silk-wool-twill', '丝毛斜纹', 'Silk-Wool Twill', 90),
  ('Silk-Wool Satin', 'silk-wool-satin', '丝毛缎', 'Silk-Wool Satin', 100),
  ('Ghost Crêpe', 'ghost-crepe', '鬼绉', 'Ghost Crepe', 110),
  ('Silk Twill', 'silk-twill', '斜纹绸', 'Silk Twill', 120),
  ('Pearl Satin', 'pearl-satin', '珍珠缎', 'Pearl Satin', 130),
  ('Medallion Floral', 'medallion-floral', '团花', 'Medallion Floral', 140),
  ('Snag-Resistant Crêpe Satin', 'snag-resistant-crepe-satin', '防勾丝素绉缎', 'Snag-Resistant Crepe Satin', 150),
  ('Fancy Silk Voile', 'fancy-silk-voile', '花式真丝绡', 'Fancy Silk Voile', 160),
  ('Heavy Georgette', 'heavy-georgette', '重乔', 'Heavy Georgette', 170),
  ('Double-Faced Satin', 'double-faced-satin', '双面缎', 'Double-Faced Satin', 180),
  ('Double Georgette', 'double-georgette', '双乔', 'Double Georgette', 190),
  ('Crinkled Georgette', 'crinkled-georgette', '顺纡乔其', 'Crinkled Georgette', 200),
  ('Silk-Wool Heavy Georgette', 'silk-wool-heavy-georgette', '丝毛重乔', 'Silk-Wool Heavy Georgette', 210),
  ('Silk-Cotton Habotai', 'silk-cotton-habotai', '丝棉纺', 'Silk-Cotton Habotai', 220),
  ('Chazi Yanhong', 'chazi-yanhong', '丝人丝姹紫嫣红', 'Vivid Blossoms', 230),
  ('Phoenix & Peony Jacquard Organza', 'phoenix-peony-jacquard-organza', '欧根纱提花凤穿牡丹', 'Phoenix & Peony Jacquard Organza', 240);

-- Mirrors normalizeKey() in lib/fabric.js closely enough to match stored
-- Fabric type keys/values: strip combining marks, fold colons to spaces,
-- collapse whitespace and trim trailing punctuation.
create function public.fabric_type_key(p_value text) returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select btrim(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            lower(coalesce(p_value, '')),
            '[' || chr(768) || '-' || chr(879) || ']', '', 'g'
          ),
          '[：:]', ' ', 'g'
        ),
        '[[:space:]]+', ' ', 'g'
      ),
      '[.,;]+$', ''
    )
  )
$$;

revoke all on function public.fabric_type_key(text) from public, anon, authenticated;
grant execute on function public.fabric_type_key(text) to service_role;

-- Deleting a fabric type is only allowed with a replacement: every silk-fabric
-- product still using the deleted type is moved to the replacement in the same
-- transaction. p_source_values carries legacy spellings resolved by the admin
-- app; the type's own value and labels are always included here.
create function public.admin_delete_fabric_type(
  p_id uuid,
  p_replacement_id uuid,
  p_source_values text[] default '{}'
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  source public.fabric_types%rowtype;
  replacement public.fabric_types%rowtype;
  source_keys text[];
  type_keys text[];
  migrated integer := 0;
begin
  if p_id is null or p_replacement_id is null or p_id = p_replacement_id then
    raise invalid_parameter_value using message = 'replacement_required';
  end if;

  type_keys := array(
    select distinct public.fabric_type_key(k)
    from unnest(array['fabric type', 'type', 'cloth', '面料类型', '品类']) as k(k)
  );

  perform pg_advisory_xact_lock(hashtext('fabric_types'));
  select * into source from public.fabric_types where id = p_id for update;
  if not found then raise no_data_found using message = 'fabric_type_not_found'; end if;
  select * into replacement from public.fabric_types where id = p_replacement_id for update;
  if not found then raise no_data_found using message = 'replacement_not_found'; end if;

  source_keys := array(
    select distinct public.fabric_type_key(v.val)
    from unnest(
      array[source.value, source.name_zh, source.name_en] || coalesce(p_source_values, '{}'::text[])
    ) as v(val)
    where public.fabric_type_key(v.val) <> ''
  );

  update public.products p
  set specifications = case
    when jsonb_typeof(p.specifications) = 'array' then coalesce((
      select jsonb_agg(
        case
          when jsonb_typeof(arr.elem) = 'object'
            and public.fabric_type_key(arr.elem->>'key') = any(type_keys)
            and public.fabric_type_key(arr.elem->>'value') = any(source_keys)
          then jsonb_set(arr.elem, '{value}', to_jsonb(replacement.value))
          else arr.elem
        end
        order by arr.ord
      )
      from jsonb_array_elements(p.specifications) with ordinality as arr(elem, ord)
    ), '[]'::jsonb)
    when jsonb_typeof(p.specifications) = 'object' then (
      select coalesce(jsonb_object_agg(
        entry.k,
        case
          when public.fabric_type_key(entry.k) = any(type_keys)
            and public.fabric_type_key(entry.v #>> '{}') = any(source_keys)
          then to_jsonb(replacement.value)
          else entry.v
        end
      ), '{}'::jsonb)
      from jsonb_each(p.specifications) as entry(k, v)
    )
    else p.specifications
  end
  where p.collection = 'silk-fabric'
    and p.specifications is not null
    and (
      (jsonb_typeof(p.specifications) = 'array' and exists (
        select 1
        from jsonb_array_elements(p.specifications) as arr(elem)
        where jsonb_typeof(arr.elem) = 'object'
          and public.fabric_type_key(arr.elem->>'key') = any(type_keys)
          and public.fabric_type_key(arr.elem->>'value') = any(source_keys)
      ))
      or (jsonb_typeof(p.specifications) = 'object' and exists (
        select 1
        from jsonb_each(p.specifications) as entry(k, v)
        where public.fabric_type_key(entry.k) = any(type_keys)
          and public.fabric_type_key(entry.v #>> '{}') = any(source_keys)
      ))
    );
  get diagnostics migrated = row_count;

  delete from public.fabric_types where id = p_id;
  return jsonb_build_object(
    'deleted', p_id,
    'replacement', replacement.id,
    'migratedProducts', migrated
  );
end;
$$;

revoke all on function public.admin_delete_fabric_type(uuid, uuid, text[]) from public, anon, authenticated;
grant execute on function public.admin_delete_fabric_type(uuid, uuid, text[]) to service_role;

drop function if exists public.admin_read_fabric_categories();
drop function if exists public.admin_save_fabric_category(uuid, text, integer, text[]);
drop function if exists public.admin_assign_fabric_category(uuid[], uuid, boolean);
drop function if exists public.admin_remove_fabric_category(uuid, uuid);
drop table if exists public.admin_fabric_category_overrides;
drop table if exists public.admin_fabric_category_types;
drop table if exists public.admin_fabric_categories;

notify pgrst, 'reload schema';
commit;
