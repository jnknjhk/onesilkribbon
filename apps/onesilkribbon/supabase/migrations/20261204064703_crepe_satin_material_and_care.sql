with standard_satin as (
  select
    id,
    case
      when jsonb_typeof(specifications) = 'array' then specifications
      else '[]'::jsonb
    end as specs
  from public.products
  where collection = 'silk-fabric'
)
update public.products as product
set
  specifications = case
    when exists (
      select 1 from jsonb_array_elements(standard_satin.specs) as spec
      where lower(btrim(spec->>'key')) in (
        'fibre composition', 'fiber composition', 'fibre content',
        'fiber content', 'composition', 'material'
      )
      and nullif(btrim(spec->>'value'), '') is not null
    ) then standard_satin.specs
    else standard_satin.specs ||
      '[{"key":"Fibre composition","value":"100% Mulberry Silk (Grade 6A)"}]'::jsonb
  end,
  care_instructions = case
    when nullif(btrim(product.care_instructions), '') is not null then product.care_instructions
    else 'Professional dry cleaning recommended. Do not bleach or tumble dry. Cool iron on the reverse.'
  end
from standard_satin
where product.id = standard_satin.id
  and exists (
    select 1 from jsonb_array_elements(standard_satin.specs) as spec
    where lower(btrim(spec->>'key')) in ('fabric type', 'type', 'cloth', '面料类型', '品类')
      and lower(btrim(spec->>'value')) in ('crêpe satin', 'crepe satin', 'silk crêpe satin', 'silk crepe satin', '真丝素绉缎', '素绉缎')
  );

update public.products
set description = 'Includes one wooden spool. Ribbon sold separately.' ||
  E'\n\n' || coalesce(description, '')
where slug = 'artisan-wooden-spool-2-3-x-3cm'
  and coalesce(description, '') not like '%Includes one wooden spool. Ribbon sold separately.%';
