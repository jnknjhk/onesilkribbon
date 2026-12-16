-- OSR-17: atomic media deletion. admin_delete_media locks the media row and
-- every referenced path variant, re-checks usages inside the same transaction
-- and deletes the database row only when unused. The API removes storage files
-- after this RPC commits (logging failures for retry) instead of deleting files
-- before the database row.
begin;

create or replace function public.admin_lock_media_refs(p_payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_path text;
begin
  if p_payload is null then
    return;
  end if;
  for v_path in
    select distinct m[1]
      from regexp_matches(coalesce(p_payload::text, ''),
        '/storage/v1/object/public/media/([A-Za-z0-9._/-]+)', 'g') as m
     order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('osr_media:' || v_path, 0));
  end loop;
end $$;

create or replace function public.admin_delete_media(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_media public.media%rowtype;
  v_rel text;
  v_path text;
  v_urls text[];
  v_url text;
  v_labels jsonb;
  v_label text;
  v_usage text[] := '{}';
begin
  if p_id is null then
    return jsonb_build_object('ok', false, 'notFound', true);
  end if;
  select * into v_media from public.media where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'notFound', true);
  end if;

  v_rel := substring(v_media.url from '/storage/v1/object/public/media/([^?#]+)');
  v_path := coalesce(nullif(v_rel, ''), v_media.path);
  if v_path is not null then
    perform pg_advisory_xact_lock(hashtextextended('osr_media:' || v_path, 0));
  end if;

  -- Mirror lib/media-url.mjs mediaReferences(): check the stored URL plus all
  -- public canonical and legacy loopback spellings for the same object path, so
  -- a legacy media row cannot miss a canonical public reference (or vice versa).
  v_urls := array(
    select distinct u
      from unnest(array[
        v_media.url,
        case when v_path is not null then 'https://onesilkribbon.com/storage/v1/object/public/media/' || v_path end,
        case when v_path is not null then 'https://www.onesilkribbon.com/storage/v1/object/public/media/' || v_path end,
        case when v_path is not null then 'http://127.0.0.1:8100/storage/v1/object/public/media/' || v_path end,
        case when v_path is not null then 'http://localhost:8100/storage/v1/object/public/media/' || v_path end
      ]) as u
     where u is not null
  );

  foreach v_url in array v_urls loop
    v_labels := public.admin_media_usage(v_url);
    if jsonb_typeof(v_labels) = 'array' then
      for v_label in select jsonb_array_elements_text(v_labels) loop
        if not v_label = any(v_usage) then
          v_usage := array_append(v_usage, v_label);
        end if;
      end loop;
    end if;
  end loop;

  if coalesce(array_length(v_usage, 1), 0) > 0 then
    select coalesce(array_agg(distinct x order by x), '{}'::text[])
      into v_usage
      from unnest(v_usage) as x;
    return jsonb_build_object('ok', false, 'usedBy', to_jsonb(v_usage));
  end if;

  delete from public.media where id = p_id;
  return jsonb_build_object('ok', true, 'id', v_media.id, 'path', v_media.path, 'url', v_media.url);
end $$;

revoke all on function public.admin_lock_media_refs(jsonb) from public, anon, authenticated;
revoke all on function public.admin_delete_media(uuid) from public, anon, authenticated;
grant execute on function public.admin_lock_media_refs(jsonb) to service_role;
grant execute on function public.admin_delete_media(uuid) to service_role;

notify pgrst, 'reload schema';
commit;
