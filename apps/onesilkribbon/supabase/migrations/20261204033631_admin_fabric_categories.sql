begin;

create table public.admin_fabric_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40 and name not in ('全部分类', '待分类')),
  position integer not null check (position between 0 and 999999)
);

create unique index admin_fabric_categories_name_idx on public.admin_fabric_categories (lower(name));

create table public.admin_fabric_category_types (
  fabric_type text primary key,
  category_id uuid not null references public.admin_fabric_categories(id) on delete cascade
);

create index admin_fabric_category_types_category_idx on public.admin_fabric_category_types (category_id);

-- An absent row uses the fabric-type rule. A null category explicitly puts a product in 待分类.
create table public.admin_fabric_category_overrides (
  product_id uuid primary key references public.products(id) on delete cascade,
  category_id uuid references public.admin_fabric_categories(id) on delete restrict
);

create index admin_fabric_category_overrides_category_idx on public.admin_fabric_category_overrides (category_id);

alter table public.admin_fabric_categories enable row level security;
alter table public.admin_fabric_category_types enable row level security;
alter table public.admin_fabric_category_overrides enable row level security;

revoke all on public.admin_fabric_categories, public.admin_fabric_category_types,
  public.admin_fabric_category_overrides from public, anon, authenticated;
grant select, insert, update, delete on public.admin_fabric_categories, public.admin_fabric_category_types,
  public.admin_fabric_category_overrides to service_role;

with categories as (
  insert into public.admin_fabric_categories (name, position)
  values ('缎类', 10), ('乔其类', 20), ('欧根纱类', 30), ('电力纺类', 40),
    ('斜纹类', 50), ('双绉', 60), ('雪纺', 70), ('鬼绉', 80)
  returning id, name
)
insert into public.admin_fabric_category_types (fabric_type, category_id)
select rules.fabric_type, categories.id
from categories
join (values
  ('缎类', array['Crêpe Satin', 'Snag-Resistant Crêpe Satin', 'Double-Faced Satin', 'Pearl Satin', 'Stretch Satin', 'Silk-Wool Satin']),
  ('乔其类', array['Georgette', 'Double Georgette', 'Heavy Georgette', 'Crinkled Georgette', 'Stretch Double Georgette', 'Silk-Wool Heavy Georgette']),
  ('欧根纱类', array['Organza', 'Phoenix & Peony Jacquard Organza']),
  ('电力纺类', array['Habotai', 'Silk-Cotton Habotai']),
  ('斜纹类', array['Silk Twill', 'Silk-Wool Twill']),
  ('双绉', array['Crêpe de Chine']),
  ('雪纺', array['Chiffon']),
  ('鬼绉', array['Ghost Crêpe'])
) as seed(name, types) using (name)
cross join lateral unnest(seed.types) as rules(fabric_type);

create function public.admin_read_fabric_categories()
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'position', c.position,
        'types', array(select t.fabric_type from public.admin_fabric_category_types t
          where t.category_id = c.id order by t.fabric_type)
      ) order by c.position, c.name, c.id)
      from public.admin_fabric_categories c
    ), '[]'::jsonb),
    'overrides', coalesce((
      select jsonb_object_agg(o.product_id, o.category_id)
      from public.admin_fabric_category_overrides o
    ), '{}'::jsonb)
  );
$$;

create function public.admin_save_fabric_category(p_id uuid, p_name text, p_position integer, p_types text[])
returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  category uuid;
begin
  perform pg_advisory_xact_lock(hashtext('admin_fabric_categories'));
  if p_id is null then
    insert into public.admin_fabric_categories (name, position)
    values (p_name, coalesce(p_position, (
      select least(coalesce(max(position), 0) + 10, 999999) from public.admin_fabric_categories
    ))) returning id into category;
  else
    update public.admin_fabric_categories
    set name = p_name, position = coalesce(p_position, position)
    where id = p_id returning id into category;
    if not found then raise no_data_found; end if;
  end if;

  delete from public.admin_fabric_category_types where category_id = category and not (fabric_type = any(p_types));
  insert into public.admin_fabric_category_types (fabric_type, category_id)
  select distinct fabric_type, category from unnest(p_types) as types(fabric_type)
  on conflict (fabric_type) do update set category_id = excluded.category_id;
  return category;
end;
$$;

create function public.admin_assign_fabric_category(p_product_ids uuid[], p_destination uuid, p_automatic boolean)
returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  product_count integer;
begin
  if coalesce(cardinality(p_product_ids), 0) not between 1 and 100 or p_automatic is null
    or (p_automatic and p_destination is not null) then
    raise invalid_parameter_value;
  end if;

  perform pg_advisory_xact_lock(hashtext('admin_fabric_categories'));
  if p_destination is not null and not exists (select 1 from public.admin_fabric_categories where id = p_destination) then
    raise no_data_found;
  end if;

  perform id from public.products
  where collection = 'silk-fabric' and id = any(p_product_ids)
  order by id for share;
  get diagnostics product_count = row_count;
  if product_count <> cardinality(p_product_ids) then raise no_data_found; end if;

  if p_automatic then
    delete from public.admin_fabric_category_overrides where product_id = any(p_product_ids);
  else
    insert into public.admin_fabric_category_overrides (product_id, category_id)
    select product_id, p_destination from unnest(p_product_ids) as products(product_id)
    on conflict (product_id) do update set category_id = excluded.category_id;
  end if;
  return product_count;
end;
$$;

create function public.admin_remove_fabric_category(p_id uuid, p_destination uuid)
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  if p_id = p_destination then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtext('admin_fabric_categories'));
  if p_destination is not null and not exists (select 1 from public.admin_fabric_categories where id = p_destination) then
    raise no_data_found;
  end if;

  if p_destination is not null then
    update public.admin_fabric_category_types set category_id = p_destination where category_id = p_id;
  end if;
  update public.admin_fabric_category_overrides set category_id = p_destination where category_id = p_id;
  delete from public.admin_fabric_categories where id = p_id;
  if not found then raise no_data_found; end if;
end;
$$;

revoke all on function public.admin_read_fabric_categories(),
  public.admin_save_fabric_category(uuid, text, integer, text[]),
  public.admin_assign_fabric_category(uuid[], uuid, boolean),
  public.admin_remove_fabric_category(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_read_fabric_categories(),
  public.admin_save_fabric_category(uuid, text, integer, text[]),
  public.admin_assign_fabric_category(uuid[], uuid, boolean),
  public.admin_remove_fabric_category(uuid, uuid) to service_role;

commit;
