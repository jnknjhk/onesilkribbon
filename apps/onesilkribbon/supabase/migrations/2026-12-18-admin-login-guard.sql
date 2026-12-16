-- Admin login brute-force guard + owner alert dedupe.
-- Failures are keyed by a salted hash computed server-side from normalized
-- email + client IP (no plaintext email or IP is stored here).
-- Threshold: 5 failures within 15 minutes for one account+IP combination;
-- callers respond with the same generic failure while locked. The key already
-- includes the source IP, so one attacker cannot lock an admin account globally.
begin;
set local lock_timeout = '5s';

create table if not exists public.admin_login_failures (
  key text primary key check (char_length(key) between 1 and 200),
  window_start timestamptz not null default now(),
  count integer not null default 0 check (count >= 0),
  alerted boolean not null default false,
  alerted_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists admin_login_failures_window_idx
  on public.admin_login_failures (window_start);

alter table public.admin_login_failures enable row level security;
revoke all on public.admin_login_failures from public, anon, authenticated;
grant select, insert, update, delete on public.admin_login_failures to service_role;

-- Atomically record a failed admin login attempt.
-- Returns count, locked, retry_after, and alert=true exactly once per key/window
-- when the threshold is crossed so the owner alert is not duplicated.
create or replace function public.record_admin_login_failure(
  p_key text,
  p_limit integer default 5,
  p_window_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_key text := btrim(coalesce(p_key, ''));
  v_count integer;
  v_start timestamptz;
  v_alerted boolean;
  v_alert boolean := false;
  v_retry_after integer := 0;
begin
  if v_key = '' or char_length(v_key) > 200
     or p_limit is null or p_limit < 1 or p_limit > 1000
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid_admin_login_guard';
  end if;

  -- Single upsert locks the row, so concurrent failures serialize and the
  -- alert flag can only flip once per window.
  insert into public.admin_login_failures(key, window_start, count, alerted, alerted_at, updated_at)
    values (v_key, now(), 1, false, null, now())
    on conflict (key) do update set
      count = case
        when admin_login_failures.window_start <= now() - make_interval(secs => p_window_seconds)
          then 1
        else admin_login_failures.count + 1
      end,
      window_start = case
        when admin_login_failures.window_start <= now() - make_interval(secs => p_window_seconds)
          then now()
        else admin_login_failures.window_start
      end,
      alerted = case
        when admin_login_failures.window_start <= now() - make_interval(secs => p_window_seconds)
          then false
        else admin_login_failures.alerted
      end,
      alerted_at = case
        when admin_login_failures.window_start <= now() - make_interval(secs => p_window_seconds)
          then null
        else admin_login_failures.alerted_at
      end,
      updated_at = now()
    returning count, window_start, alerted into v_count, v_start, v_alerted;

  if v_count >= p_limit and not v_alerted then
    update public.admin_login_failures
       set alerted = true, alerted_at = now(), updated_at = now()
     where key = v_key;
    v_alert := true;
  end if;

  if v_count >= p_limit then
    v_retry_after := greatest(1, ceil(p_window_seconds - extract(epoch from (now() - v_start))))::integer;
  end if;

  -- Short-lived rows only; opportunistic cleanup keeps the table small.
  delete from public.admin_login_failures where window_start < now() - interval '2 days';

  return jsonb_build_object(
    'count', v_count,
    'locked', v_count >= p_limit,
    'alert', v_alert,
    'retry_after', v_retry_after
  );
end $$;

-- Read-only pre-check used before calling Supabase Auth so a locked
-- account+IP pair fails fast with the generic response.
create or replace function public.check_admin_login_lockout(
  p_key text,
  p_limit integer default 5,
  p_window_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_key text := btrim(coalesce(p_key, ''));
  v_count integer := 0;
  v_start timestamptz;
  v_locked boolean := false;
  v_retry_after integer := 0;
begin
  if v_key = '' or char_length(v_key) > 200
     or p_limit is null or p_limit < 1 or p_limit > 1000
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid_admin_login_guard';
  end if;

  select count, window_start into v_count, v_start
    from public.admin_login_failures
   where key = v_key;

  if found
     and v_start > now() - make_interval(secs => p_window_seconds)
     and v_count >= p_limit then
    v_locked := true;
    v_retry_after := greatest(1, ceil(p_window_seconds - extract(epoch from (now() - v_start))))::integer;
  elsif not found or v_start <= now() - make_interval(secs => p_window_seconds) then
    v_count := 0;
  end if;

  return jsonb_build_object(
    'locked', v_locked,
    'count', v_count,
    'retry_after', v_retry_after
  );
end $$;

-- Clear a key on successful login (password-only or after MFA verification).
create or replace function public.clear_admin_login_failures(p_key text)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_key text := btrim(coalesce(p_key, ''));
  v_deleted integer := 0;
begin
  if v_key = '' or char_length(v_key) > 200 then
    raise exception 'invalid_admin_login_guard';
  end if;
  delete from public.admin_login_failures where key = v_key;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end $$;

revoke all on function public.record_admin_login_failure(text, integer, integer) from public, anon, authenticated;
revoke all on function public.check_admin_login_lockout(text, integer, integer) from public, anon, authenticated;
revoke all on function public.clear_admin_login_failures(text) from public, anon, authenticated;
grant execute on function public.record_admin_login_failure(text, integer, integer) to service_role;
grant execute on function public.check_admin_login_lockout(text, integer, integer) to service_role;
grant execute on function public.clear_admin_login_failures(text) to service_role;

notify pgrst, 'reload schema';
commit;
