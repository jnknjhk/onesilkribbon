-- Forward migration: add abandoned-checkout reminder tracking on orders and
-- moderated customer product reviews table.
-- Additive, idempotent, zero-downtime.
begin;
set local lock_timeout = '5s';

alter table public.orders
  add column if not exists abandoned_reminder_sent_at timestamptz;

create index if not exists idx_orders_abandoned_pending
  on public.orders (created_at)
  where status = 'pending' and abandoned_reminder_sent_at is null;

create table if not exists public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  author_name text not null check (length(btrim(author_name)) between 1 and 80),
  author_location text check (author_location is null or length(author_location) <= 80),
  author_email text check (author_email is null or length(author_email) <= 200),
  order_number text check (order_number is null or length(order_number) <= 64),
  variant_label text check (variant_label is null or length(variant_label) <= 120),
  rating smallint not null check (rating between 1 and 5),
  title text check (title is null or length(title) <= 140),
  body text not null check (length(btrim(body)) between 3 and 2000),
  photos text[] not null default '{}',
  verified_purchase boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_product_reviews_product_approved
  on public.product_reviews (product_id, created_at desc)
  where status = 'approved';

create index if not exists idx_product_reviews_status_created
  on public.product_reviews (status, created_at desc);

alter table public.product_reviews enable row level security;

revoke all on table public.product_reviews from public, anon, authenticated;
grant select, insert, update, delete on table public.product_reviews to service_role;

notify pgrst, 'reload schema';
commit;
