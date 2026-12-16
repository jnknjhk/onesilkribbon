-- OSR-17: storefront/admin search must cover specifications, SKU attributes
-- and legacy colour keys stored only in product_skus.attributes (e.g. COLOR).
-- Generated columns keep the search text in sync automatically for every
-- insert/update path, including older admin scripts.
begin;

alter table public.products
  add column if not exists search_text text generated always as (
    lower(
      coalesce(name, '') || ' ' ||
      coalesce(description, '') || ' ' ||
      coalesce(collection, '') || ' ' ||
      coalesce(care_instructions, '') || ' ' ||
      coalesce(specifications::text, '')
    )
  ) stored;

-- Legacy rows may carry the colour only on attributes (Colour/Color/COLOR/颜色).
alter table public.product_skus
  add column if not exists colour_search text generated always as (
    lower(
      coalesce(colour, '') || ' ' ||
      coalesce(attributes ->> 'Colour', '') || ' ' ||
      coalesce(attributes ->> 'Color', '') || ' ' ||
      coalesce(attributes ->> 'COLOR', '') || ' ' ||
      coalesce(attributes ->> 'color', '') || ' ' ||
      coalesce(attributes ->> '颜色', '')
    )
  ) stored;

alter table public.product_skus
  add column if not exists search_text text generated always as (
    lower(
      coalesce(colour, '') || ' ' ||
      coalesce(attributes::text, '') || ' ' ||
      coalesce(width_mm::text, '') || ' ' ||
      coalesce(length_m::text, '')
    )
  ) stored;

notify pgrst, 'reload schema';
commit;
