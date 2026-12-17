-- Reorder all managed fabric types atomically. The previous admin endpoint
-- updated rows one by one, so a mid-sequence failure could leave a half-applied
-- order. This function validates the complete list and updates every position
-- inside a single transaction (a raised exception rolls back all updates).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create or replace function public.admin_reorder_fabric_types(p_ids uuid[])
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  expected integer;
  affected integer := 0;
begin
  if p_ids is null or coalesce(array_length(p_ids, 1), 0) = 0 then
    raise invalid_parameter_value using message = 'invalid_fabric_type_order';
  end if;

  perform pg_advisory_xact_lock(hashtext('fabric_types'));

  if (select count(distinct id) from unnest(p_ids) as t(id)) <> array_length(p_ids, 1) then
    raise invalid_parameter_value using message = 'duplicate_fabric_type_id';
  end if;

  select count(*) into expected from public.fabric_types;
  if expected <> array_length(p_ids, 1) then
    raise no_data_found using message = 'fabric_types_changed';
  end if;

  update public.fabric_types f
  set position = (ord.ordinality * 10)::integer,
      updated_at = now()
  from unnest(p_ids) with ordinality as ord(id, ordinality)
  where f.id = ord.id;
  get diagnostics affected = row_count;

  if affected <> expected then
    raise no_data_found using message = 'fabric_types_changed';
  end if;

  return jsonb_build_object('ok', true, 'count', affected);
end;
$$;

revoke all on function public.admin_reorder_fabric_types(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_reorder_fabric_types(uuid[]) to service_role;

notify pgrst, 'reload schema';
commit;
