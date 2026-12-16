-- OSR-16: tracking archive hardening.
--   * A malformed event_time in one checkpoint raised 22007 and rolled back the
--     entire batch. Skip that element so valid checkpoints are still stored.
--   * The parcel identity key excludes status/location, so replaying the same
--     checkpoint time/message with a corrected status or location was silently
--     dropped. Update those two columns on conflict when they changed, while
--     keeping exact replays at zero affected rows.
begin;

create or replace function public.archive_tracking_events(p_order_id uuid, p_events jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_item jsonb;
  v_inserted integer;
  v_count integer := 0;
  v_time timestamptz;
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
    begin
      v_time := (v_item->>'event_time')::timestamptz;
    exception when others then
      -- One malformed carrier timestamp must not discard the rest of the batch.
      continue;
    end;
    insert into public.tracking_events(
      order_id, tracking_number, carrier, status, message, location, event_time
    ) values (
      p_order_id,
      left(v_item->>'tracking_number', 100),
      nullif(left(coalesce(v_item->>'carrier', ''), 100), ''),
      left(v_item->>'status', 100),
      nullif(left(coalesce(v_item->>'message', ''), 1000), ''),
      nullif(left(coalesce(v_item->>'location', ''), 500), ''),
      v_time
    )
    on conflict on constraint tracking_events_parcel_identity_key do update
      set status = excluded.status,
          location = excluded.location
      where public.tracking_events.status is distinct from excluded.status
         or public.tracking_events.location is distinct from excluded.location;
    get diagnostics v_inserted = row_count;
    v_count := v_count + v_inserted;
  end loop;
  return v_count;
end $$;

revoke all on function public.archive_tracking_events(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.archive_tracking_events(uuid,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
