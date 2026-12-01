-- OSR-08: a user may have at most one default address, and switching the
-- default is one transaction. Existing duplicate defaults are collapsed to the
-- most recently updated row (the one the account UI most recently chose).
begin;

with ranked as (
  select id,
         row_number() over (
           partition by user_id
           order by updated_at desc nulls last, created_at desc nulls last, id
         ) as position
  from public.user_addresses
  where is_default
)
update public.user_addresses address
   set is_default = false
  from ranked
 where address.id = ranked.id and ranked.position > 1;

create unique index if not exists user_addresses_one_default
  on public.user_addresses(user_id) where is_default;

create or replace function public.save_user_address(
  p_user_id uuid,
  p_id uuid,
  p_address jsonb,
  p_default boolean,
  p_dedupe boolean default false
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_address public.user_addresses%rowtype;
  v_existing public.user_addresses%rowtype;
  v_make_default boolean;
begin
  if p_user_id is null or p_address is null or jsonb_typeof(p_address) <> 'object' then
    raise exception 'invalid_address';
  end if;
  if nullif(btrim(p_address->>'line1'), '') is null or nullif(btrim(p_address->>'city'), '') is null then
    raise exception 'invalid_address';
  end if;
  if length(p_address->>'line1') > 200 or length(coalesce(p_address->>'line2', '')) > 200
     or length(p_address->>'city') > 100 or length(coalesce(p_address->>'postcode', '')) > 32
     or length(coalesce(p_address->>'country', '')) > 2 or length(coalesce(p_address->>'phone', '')) > 40
     or length(coalesce(p_address->>'label', '')) > 100
     or length(coalesce(p_address->>'first_name', '')) > 100
     or length(coalesce(p_address->>'last_name', '')) > 100 then
    raise exception 'invalid_address';
  end if;

  -- Serialize all default changes for one user, including concurrent inserts.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  if p_id is not null then
    select * into v_address from public.user_addresses
     where id = p_id and user_id = p_user_id for update;
    if not found then raise exception 'address_not_found'; end if;
    v_make_default := coalesce(p_default, v_address.is_default);
    update public.user_addresses set
      label = nullif(btrim(p_address->>'label'), ''),
      first_name = nullif(btrim(p_address->>'first_name'), ''),
      last_name = nullif(btrim(p_address->>'last_name'), ''),
      line1 = btrim(p_address->>'line1'),
      line2 = nullif(btrim(p_address->>'line2'), ''),
      city = btrim(p_address->>'city'),
      postcode = coalesce(btrim(p_address->>'postcode'), ''),
      country = coalesce(nullif(upper(btrim(p_address->>'country')), ''), 'GB'),
      phone = nullif(btrim(p_address->>'phone'), ''),
      is_default = false, -- set below after clearing competitors
      updated_at = now()
     where id = p_id returning * into v_address;
  elsif p_dedupe then
    select * into v_existing from public.user_addresses
     where user_id = p_user_id
       and line1 = btrim(p_address->>'line1')
       and city = btrim(p_address->>'city')
       and coalesce(postcode, '') = coalesce(btrim(p_address->>'postcode'), '')
     order by created_at, id limit 1 for update;
    if found then
      v_address := v_existing;
      v_make_default := coalesce(p_default, v_address.is_default or not exists(
        select 1 from public.user_addresses where user_id = p_user_id and is_default
      ));
      if v_make_default and not v_address.is_default then
        update public.user_addresses set is_default = false
         where user_id = p_user_id and is_default and id <> v_address.id;
        update public.user_addresses set is_default = true, updated_at = now()
         where id = v_address.id returning * into v_address;
      end if;
      return to_jsonb(v_address);
    end if;
    v_make_default := coalesce(p_default, not exists(
      select 1 from public.user_addresses where user_id = p_user_id and is_default
    ));
  else
    v_make_default := coalesce(p_default, not exists(
      select 1 from public.user_addresses where user_id = p_user_id and is_default
    ));
  end if;

  if p_id is null then
    insert into public.user_addresses(
      user_id, label, first_name, last_name, line1, line2, city, postcode, country, phone, is_default
    ) values (
      p_user_id,
      nullif(btrim(p_address->>'label'), ''),
      nullif(btrim(p_address->>'first_name'), ''),
      nullif(btrim(p_address->>'last_name'), ''),
      btrim(p_address->>'line1'),
      nullif(btrim(p_address->>'line2'), ''),
      btrim(p_address->>'city'),
      coalesce(btrim(p_address->>'postcode'), ''),
      coalesce(nullif(upper(btrim(p_address->>'country')), ''), 'GB'),
      nullif(btrim(p_address->>'phone'), ''),
      false
    ) returning * into v_address;
  end if;

  if v_make_default and not v_address.is_default then
    update public.user_addresses set is_default = false
     where user_id = p_user_id and is_default and id <> v_address.id;
    update public.user_addresses set is_default = true, updated_at = now()
     where id = v_address.id returning * into v_address;
  elsif not v_make_default and v_address.is_default then
    -- Updating a default address with is_default=false intentionally leaves
    -- the user with no default address; the UI can set another one.
    update public.user_addresses set is_default = false
     where id = v_address.id returning * into v_address;
  end if;

  return to_jsonb(v_address);
end $$;

create or replace function public.delete_user_address(p_user_id uuid, p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_deleted int;
begin
  if p_user_id is null or p_id is null then raise exception 'invalid_address'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  delete from public.user_addresses where id = p_id and user_id = p_user_id;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end $$;

revoke all on function public.save_user_address(uuid,uuid,jsonb,boolean,boolean) from public,anon,authenticated;
revoke all on function public.delete_user_address(uuid,uuid) from public,anon,authenticated;
grant execute on function public.save_user_address(uuid,uuid,jsonb,boolean,boolean) to service_role;
grant execute on function public.delete_user_address(uuid,uuid) to service_role;

notify pgrst, 'reload schema';
commit;
