-- OSR-13: anonymous checkout creation immediately reserves stock. Without a
-- server-side budget, one client can rotate request keys and hold popular SKUs
-- for the whole provider-session lifetime. Buckets are keyed by salted hashes
-- (IP / email) and use a fixed window; every call is serialized per bucket.
begin;

create table if not exists public.checkout_rate_limits (
  bucket text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0
);

create index if not exists checkout_rate_limits_window_idx
  on public.checkout_rate_limits(window_start);

alter table public.checkout_rate_limits enable row level security;
revoke all on public.checkout_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on public.checkout_rate_limits to service_role;

create or replace function public.consume_checkout_budget(p_buckets jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_item jsonb;
  v_key text;
  v_limit integer;
  v_window integer;
  v_count integer;
  v_start timestamptz;
  v_allowed boolean := true;
  v_results jsonb := '[]'::jsonb;
begin
  if p_buckets is null or jsonb_typeof(p_buckets) <> 'array'
     or jsonb_array_length(p_buckets) < 1 or jsonb_array_length(p_buckets) > 20 then
    raise exception 'invalid_checkout_budget';
  end if;

  for v_item in select * from jsonb_array_elements(p_buckets) loop
    begin
      v_key := nullif(btrim(v_item ->> 'key'), '');
      v_limit := (v_item ->> 'limit')::integer;
      v_window := (v_item ->> 'window_seconds')::integer;
    exception when others then
      raise exception 'invalid_checkout_budget';
    end;

    if v_key is null or length(v_key) > 200
       or v_limit is null or v_limit < 1 or v_limit > 10000
       or v_window is null or v_window < 1 or v_window > 86400 then
      raise exception 'invalid_checkout_budget';
    end if;

    -- A single upsert locks the bucket row, so concurrent checkouts from the
    -- same client serialize without a separate advisory lock.
    insert into public.checkout_rate_limits(bucket, window_start, count)
      values (v_key, now(), 1)
      on conflict (bucket) do update set
        count = case
          when checkout_rate_limits.window_start <= now() - make_interval(secs => v_window)
            then 1
          else checkout_rate_limits.count + 1
        end,
        window_start = case
          when checkout_rate_limits.window_start <= now() - make_interval(secs => v_window)
            then now()
          else checkout_rate_limits.window_start
        end
      returning count, window_start into v_count, v_start;

    v_allowed := v_allowed and v_count <= v_limit;
    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'key', v_key,
      'allowed', v_count <= v_limit,
      'count', v_count,
      'limit', v_limit,
      'retry_after', greatest(1, ceil(v_window - extract(epoch from (now() - v_start))))::integer
    ));
  end loop;

  -- Opportunistic cleanup; the table only holds short-lived buckets.
  delete from public.checkout_rate_limits where window_start < now() - interval '2 days';

  return jsonb_build_object('allowed', v_allowed, 'buckets', v_results);
end $$;

revoke all on function public.consume_checkout_budget(jsonb) from public, anon, authenticated;
grant execute on function public.consume_checkout_budget(jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
