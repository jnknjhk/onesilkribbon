-- Customer acquisition & contact enquiries:
--   1. contact_enquiries persists Contact Us submissions so enquiries enter
--      customer management alongside orders, accounts and subscribers.
--   2. customer_acquisitions stores first-touch on-site entry source and
--      off-site traffic attribution (channel, UTM params, referrer host,
--      landing path) per normalised email.
--   3. customer_directory is extended (appending columns only) with
--      first_seen_at, entry_source, phone, enquiries, traffic attribution
--      and order_numbers so admin can sort by newest entry, filter by entry
--      method / traffic channel / date range and search broadly.
--   4. admin_erase_customer_data is patched in place to erase rows from both
--      new PII-bearing tables.
-- Additive and repeatable; does not alter or remove historical data.
begin;

create table if not exists public.contact_enquiries (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 254),
  name text not null,
  subject text,
  message text not null,
  created_at timestamptz not null default now()
);

create index if not exists contact_enquiries_email_created_idx
  on public.contact_enquiries (lower(email), created_at desc);

alter table public.contact_enquiries enable row level security;
revoke all on public.contact_enquiries from public, anon, authenticated;
grant select, insert, update, delete on public.contact_enquiries to service_role;

create table if not exists public.customer_acquisitions (
  email text primary key check (email = lower(btrim(email)) and length(email) between 3 and 254),
  entry_source text not null check (
    entry_source in ('welcome_popup', 'home_newsletter', 'newsletter_subscribers', 'register', 'checkout', 'contact')
  ),
  channel text not null default 'direct',
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  referrer_host text,
  landing_path text,
  captured_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists customer_acquisitions_channel_idx
  on public.customer_acquisitions (channel);
create index if not exists customer_acquisitions_captured_idx
  on public.customer_acquisitions (captured_at desc);

alter table public.customer_acquisitions enable row level security;
revoke all on public.customer_acquisitions from public, anon, authenticated;
grant select, insert, update, delete on public.customer_acquisitions to service_role;

-- Atomic first-touch recorder: keeps the earliest entry_source/captured_at and
-- only upgrades missing/direct traffic attribution if a later touchpoint brings
-- real external campaign or referrer attribution.
create or replace function public.record_customer_acquisition(
  p_email text,
  p_entry_source text,
  p_channel text default 'direct',
  p_utm_source text default null,
  p_utm_medium text default null,
  p_utm_campaign text default null,
  p_utm_content text default null,
  p_utm_term text default null,
  p_referrer_host text default null,
  p_landing_path text default null,
  p_captured_at timestamptz default now()
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_entry text := coalesce(nullif(btrim(p_entry_source), ''), 'checkout');
  v_channel text := coalesce(nullif(btrim(p_channel), ''), 'direct');
  v_captured timestamptz := coalesce(p_captured_at, now());
begin
  if length(v_email) < 3 or length(v_email) > 254 or position('@' in v_email) = 0 then
    return;
  end if;
  if v_entry not in ('welcome_popup', 'home_newsletter', 'newsletter_subscribers', 'register', 'checkout', 'contact') then
    v_entry := 'checkout';
  end if;

  insert into public.customer_acquisitions (
    email, entry_source, channel,
    utm_source, utm_medium, utm_campaign, utm_content, utm_term,
    referrer_host, landing_path, captured_at, updated_at
  ) values (
    v_email, v_entry, v_channel,
    nullif(btrim(p_utm_source), ''),
    nullif(btrim(p_utm_medium), ''),
    nullif(btrim(p_utm_campaign), ''),
    nullif(btrim(p_utm_content), ''),
    nullif(btrim(p_utm_term), ''),
    nullif(btrim(p_referrer_host), ''),
    nullif(btrim(p_landing_path), ''),
    v_captured, now()
  )
  on conflict (email) do update set
    channel = case
      when customer_acquisitions.channel in ('direct', 'unknown')
       and excluded.channel not in ('direct', 'unknown')
        then excluded.channel
      else customer_acquisitions.channel
    end,
    utm_source = coalesce(customer_acquisitions.utm_source, excluded.utm_source),
    utm_medium = coalesce(customer_acquisitions.utm_medium, excluded.utm_medium),
    utm_campaign = coalesce(customer_acquisitions.utm_campaign, excluded.utm_campaign),
    utm_content = coalesce(customer_acquisitions.utm_content, excluded.utm_content),
    utm_term = coalesce(customer_acquisitions.utm_term, excluded.utm_term),
    referrer_host = coalesce(customer_acquisitions.referrer_host, excluded.referrer_host),
    landing_path = coalesce(customer_acquisitions.landing_path, excluded.landing_path),
    updated_at = now();
end $$;

revoke all on function public.record_customer_acquisition(
  text, text, text, text, text, text, text, text, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.record_customer_acquisition(
  text, text, text, text, text, text, text, text, text, text, timestamptz
) to service_role;

-- Extend customer_directory with first_seen_at, entry_source, contact enquiries
-- and traffic attribution while preserving the exact first 11 columns.
create or replace view public.customer_directory as
with order_rollup as (
  select
    lower(btrim(o.customer_email))                                                        as email,
    (array_agg(o.shipping_name    order by o.created_at desc))[1]                         as name,
    (array_agg(o.shipping_city    order by o.created_at desc))[1]                         as city,
    (array_agg(o.shipping_country order by o.created_at desc))[1]                         as country,
    (array_agg(o.phone order by o.created_at desc)
      filter (where o.phone is not null and btrim(o.phone) <> ''))[1]                     as phone,
    count(*)::int                                                                         as orders,
    coalesce(sum(o.total_gbp) filter (where o.status in ('paid','shipped','delivered')), 0)::numeric
                                                                                          as spent,
    min(o.created_at)                                                                     as first_order,
    max(o.created_at)                                                                     as last_order,
    (array_agg(o.user_id order by o.created_at desc)
      filter (where o.user_id is not null))[1]                                            as user_id,
    (count(*) filter (where o.status in ('paid','shipped','delivered')))::int             as paid_orders,
    string_agg(distinct o.order_number, ' ' order by o.order_number)                      as order_numbers
  from public.orders o
  where o.customer_email is not null
    and btrim(o.customer_email) <> ''
    and lower(btrim(o.customer_email)) <> 'unknown'
  group by lower(btrim(o.customer_email))
),
profile_rollup as (
  select
    lower(btrim(email))                                                                   as email,
    (array_agg(id order by created_at desc nulls last))[1]                                as user_id,
    (array_agg(nullif(trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), '')
       order by created_at desc nulls last))[1]                                           as name,
    (array_agg(phone order by created_at desc nulls last)
      filter (where phone is not null and btrim(phone) <> ''))[1]                         as phone,
    min(created_at)                                                                       as first_registered_at
  from public.user_profiles
  where email is not null and btrim(email) <> ''
  group by lower(btrim(email))
),
subscriber_rollup as (
  select
    email,
    bool_or(subscribed)                                                                   as subscribed,
    min(seen_at)                                                                          as first_subscribed_at,
    (array_agg(source order by seen_at asc nulls last))[1]                                as subscriber_source
  from (
    select
      lower(btrim(email)) as email,
      (status is distinct from 'unsubscribed') as subscribed,
      coalesce(least(created_at, subscribed_at), created_at, subscribed_at) as seen_at,
      coalesce(nullif(btrim(source), ''), 'welcome_popup') as source
    from public.subscribers
    where email is not null and btrim(email) <> ''
    union all
    select
      lower(btrim(email)) as email,
      true as subscribed,
      subscribed_at as seen_at,
      'newsletter_subscribers' as source
    from public.newsletter_subscribers
    where email is not null and btrim(email) <> ''
  ) rows
  group by email
),
contact_rollup as (
  select
    lower(btrim(email))                                                                   as email,
    (array_agg(name order by created_at desc))[1]                                         as name,
    count(*)::int                                                                         as enquiries,
    min(created_at)                                                                       as first_enquiry_at,
    max(created_at)                                                                       as last_enquiry_at
  from public.contact_enquiries
  where email is not null and btrim(email) <> ''
  group by lower(btrim(email))
),
acquisition_rollup as (
  select
    email,
    entry_source,
    channel,
    utm_source,
    utm_medium,
    utm_campaign,
    referrer_host,
    landing_path,
    captured_at
  from public.customer_acquisitions
),
emails as (
  select email from order_rollup
  union select email from profile_rollup
  union select email from subscriber_rollup
  union select email from contact_rollup
  union select email from acquisition_rollup
)
select
  e.email,
  coalesce(o.name, p.name, c.name)                                                        as name,
  o.city,
  o.country,
  coalesce(o.orders, 0)::int                                                              as orders,
  coalesce(o.spent, 0)::numeric                                                           as spent,
  o.last_order,
  coalesce(o.user_id, p.user_id)                                                          as user_id,
  coalesce(o.paid_orders, 0)::int                                                         as paid_orders,
  (p.user_id is not null)                                                                 as has_account,
  coalesce(s.subscribed, false)                                                           as subscribed,
  coalesce(o.phone, p.phone)                                                              as phone,
  first_ev.seen_at                                                                        as first_seen_at,
  coalesce(first_ev.src, a.entry_source)                                                  as entry_source,
  coalesce(c.enquiries, 0)::int                                                           as enquiries,
  c.last_enquiry_at                                                                       as last_enquiry,
  a.channel                                                                               as traffic_channel,
  a.utm_source,
  a.utm_medium,
  a.utm_campaign,
  a.referrer_host,
  a.landing_path,
  o.order_numbers
from emails e
left join order_rollup o on o.email = e.email
left join profile_rollup p on p.email = e.email
left join subscriber_rollup s on s.email = e.email
left join contact_rollup c on c.email = e.email
left join acquisition_rollup a on a.email = e.email
left join lateral (
  select ev.seen_at, ev.src
  from (
    values
      (o.first_order, 'checkout'),
      (p.first_registered_at, 'register'),
      (s.first_subscribed_at, s.subscriber_source),
      (c.first_enquiry_at, 'contact'),
      (a.captured_at, a.entry_source)
  ) as ev(seen_at, src)
  where ev.seen_at is not null and ev.src is not null
  order by ev.seen_at asc,
    case ev.src
      when 'welcome_popup' then 1
      when 'home_newsletter' then 2
      when 'newsletter_subscribers' then 3
      when 'contact' then 4
      when 'register' then 5
      when 'checkout' then 6
      else 7
    end asc
  limit 1
) first_ev on true;

revoke all on public.customer_directory from public, anon, authenticated;
grant select on public.customer_directory to service_role;

-- Patch admin_erase_customer_data in place so customer erasure removes
-- contact_enquiries and customer_acquisitions rows as well.
do $erasure$
declare
  definition text;
begin
  if to_regprocedure('public.admin_erase_customer_data(text,uuid[],text[])') is not null then
    definition := pg_get_functiondef('public.admin_erase_customer_data(text,uuid[],text[])'::regprocedure);
    if position('contact_enquiries' in definition) = 0
       and position('delete from subscription_email_attempts where lower(email) = v_email;' in definition) > 0 then
      execute replace(definition,
        'delete from subscription_email_attempts where lower(email) = v_email;',
        'delete from subscription_email_attempts where lower(email) = v_email;' ||
          E'\n  delete from contact_enquiries where lower(email) = v_email;' ||
          E'\n  delete from customer_acquisitions where lower(email) = v_email;');
    end if;
  end if;
end $erasure$;

notify pgrst, 'reload schema';
commit;
