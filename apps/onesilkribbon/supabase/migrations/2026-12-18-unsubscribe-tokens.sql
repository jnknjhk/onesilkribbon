-- Opaque unsubscribe tokens: marketing/unsubscribe links carry only a random
-- 256-bit token instead of the recipient's email address (and HMAC), so GA4,
-- referrers and proxy logs no longer leak subscriber PII. The service role
-- stores token -> normalised email and resolves it server-side. Legacy
-- email+HMAC links remain verifiable in application code for already-sent mail.
begin;

create table if not exists public.unsubscribe_tokens (
  token text primary key check (token ~ '^[a-f0-9]{64}$'),
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 254),
  created_at timestamptz not null default now()
);

create index if not exists unsubscribe_tokens_email_idx
  on public.unsubscribe_tokens (lower(email));

alter table public.unsubscribe_tokens enable row level security;
revoke all on public.unsubscribe_tokens from public, anon, authenticated;
grant select, insert, update, delete on public.unsubscribe_tokens to service_role;

-- Keep customer erasure complete for the new PII-bearing table by patching the
-- current erasure routine in place rather than copying it, so migration order
-- with other forward migrations that also extend admin_erase_customer_data
-- never drops their changes. Idempotent on re-run.
do $erasure$
declare
  definition text;
begin
  if to_regprocedure('public.admin_erase_customer_data(text,uuid[],text[])') is not null then
    definition := pg_get_functiondef('public.admin_erase_customer_data(text,uuid[],text[])'::regprocedure);
    if position('unsubscribe_tokens' in definition) = 0
       and position('delete from subscription_email_attempts where lower(email) = v_email;' in definition) > 0 then
      execute replace(definition,
        'delete from subscription_email_attempts where lower(email) = v_email;',
        'delete from subscription_email_attempts where lower(email) = v_email;' ||
          E'\n  delete from unsubscribe_tokens where lower(email) = v_email;');
    end if;
  end if;
end $erasure$;

notify pgrst, 'reload schema';
commit;
