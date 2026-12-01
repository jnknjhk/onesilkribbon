-- OSR-05: archived tracking history must survive carrier outages and duplicate
-- or concurrent carrier responses. Additive: only removes exact repeats of the
-- same parcel (order + tracking number + carrier + time + message).
begin;

-- Keep one copy of each identical checkpoint before enforcing uniqueness.
-- The ctid ordering keeps exactly one row; `a.id <> b.id` would delete every
-- copy of a duplicated point. The parcel identity (tracking number + carrier)
-- is part of the key so different parcels at the same time/message survive.
delete from public.tracking_events a
using public.tracking_events b
where a.ctid > b.ctid
  and a.order_id is not distinct from b.order_id
  and a.tracking_number is not distinct from b.tracking_number
  and a.carrier is not distinct from b.carrier
  and a.event_time is not distinct from b.event_time
  and a.message is not distinct from b.message;

create unique index if not exists tracking_events_unique_point
  on public.tracking_events(order_id, tracking_number, carrier, event_time, message) nulls not distinct;

create or replace function public.archive_tracking_events(p_order_id uuid, p_events jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_item jsonb;
  v_inserted integer;
  v_count integer := 0;
begin
  if p_order_id is null or p_events is null or jsonb_typeof(p_events) <> 'array'
     or jsonb_array_length(p_events) > 500 then
    raise exception 'invalid_tracking_events';
  end if;
  for v_item in select * from jsonb_array_elements(p_events) loop
    if jsonb_typeof(v_item) <> 'object'
       or nullif(btrim(v_item->>'tracking_number'), '') is null
       or length(v_item->>'tracking_number') > 100
       or nullif(btrim(v_item->>'status'), '') is null
       or length(v_item->>'status') > 100
       or nullif(v_item->>'event_time', '') is null then
      raise exception 'invalid_tracking_events';
    end if;
    insert into public.tracking_events(
      order_id, tracking_number, carrier, status, message, location, event_time
    ) values (
      p_order_id,
      left(v_item->>'tracking_number', 100),
      nullif(left(coalesce(v_item->>'carrier', ''), 100), ''),
      left(v_item->>'status', 100),
      nullif(left(coalesce(v_item->>'message', ''), 1000), ''),
      nullif(left(coalesce(v_item->>'location', ''), 500), ''),
      (v_item->>'event_time')::timestamptz
    )
    on conflict (order_id, tracking_number, carrier, event_time, message) do nothing;
    get diagnostics v_inserted = row_count;
    v_count := v_count + v_inserted;
  end loop;
  return v_count;
end $$;

revoke all on function public.archive_tracking_events(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.archive_tracking_events(uuid,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
