-- P0 compliance & opt-out preservation fixes:
-- 1. prepare_subscription_email must NOT overwrite subscribers.status from
--    'unsubscribed' to 'pending' before the recipient clicks the double opt-in
--    verification link (claim_welcome_coupon activates status='active' upon
--    confirmation).
-- 2. customer_directory only treats verified/active subscribers (not unconfirmed
--    'pending' rows) as subscribed = true.
begin;

create or replace function public.prepare_subscription_email(p_email text, p_source text, p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_sub subscribers%rowtype;
  v_request subscription_email_requests%rowtype;
  v_email text;
begin
  v_email := lower(trim(p_email));
  if v_email is null or length(v_email) > 254 or v_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'
    or p_token is null or p_token !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid subscription input';
  end if;
  -- One short transaction serializes the counters across all serverless instances.
  perform pg_advisory_xact_lock(714141006);
  if (select count(*) from subscription_email_attempts where created_at > now() - interval '1 hour') >= 100 then
    return jsonb_build_object('limited', true, 'retry_after', 3600);
  end if;
  if exists(select 1 from subscription_email_attempts where email = v_email and created_at > now() - interval '60 seconds') then
    return jsonb_build_object('limited', true, 'retry_after', 60);
  end if;
  if (select count(*) from subscription_email_attempts where email = v_email and created_at > now() - interval '24 hours') >= 3 then
    return jsonb_build_object('limited', true, 'retry_after', 86400);
  end if;
  -- Count accepted attempts even when the mail provider fails or no mail is needed.
  insert into subscription_email_attempts(email) values(v_email);
  select * into v_sub from subscribers where email = v_email for update;
  if found then
    if v_sub.verified then return jsonb_build_object('skip', true); end if;
    if v_sub.verify_token is null or v_sub.token_expires_at is null or v_sub.token_expires_at <= now() then
      -- Preserve 'unsubscribed' until the recipient confirms via double opt-in.
      update subscribers
         set verify_token = p_token,
             token_expires_at = now() + interval '24 hours',
             status = case when v_sub.status = 'unsubscribed' then 'unsubscribed' else 'pending' end
       where id = v_sub.id
      returning * into v_sub;
    end if;
  else
    insert into subscribers(email, source, status, verified, verify_token, token_expires_at)
      values(v_email, left(coalesce(nullif(p_source, ''), 'welcome_popup'), 80), 'pending', false, p_token, now() + interval '24 hours')
      returning * into v_sub;
  end if;
  -- Retry ambiguous/failed sends with the same provider key, within its 24h window.
  select * into v_request from subscription_email_requests
    where email = v_email and verify_token = v_sub.verify_token and sent_at is null
      and created_at > now() - interval '23 hours' order by created_at desc limit 1;
  if not found then
    insert into subscription_email_requests(email, verify_token, token_expires_at)
      values(v_email, v_sub.verify_token, v_sub.token_expires_at) returning * into v_request;
  end if;
  return jsonb_build_object('id', v_request.id, 'email', v_email, 'verify_token', v_sub.verify_token);
end $$;

revoke all on function public.prepare_subscription_email(text, text, text) from public, anon, authenticated;
grant execute on function public.prepare_subscription_email(text, text, text) to service_role;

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
      (coalesce(status, '') <> 'unsubscribed' and (verified is true or status = 'active')) as subscribed,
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

notify pgrst, 'reload schema';
commit;
