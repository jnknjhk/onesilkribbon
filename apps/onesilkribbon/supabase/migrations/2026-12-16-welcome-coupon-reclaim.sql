-- OSR-16: unsubscribing clears subscribers.verify_token/verified but keeps the
-- welcome_coupon_claims row (subscriber_id is unique). Re-verifying the same
-- subscriber with a fresh token therefore hit 23505 and returned 503 forever.
-- Reuse the existing claim and coupon for that subscriber, refresh the token
-- to the new verification link and mark the subscriber active again.
begin;

create or replace function public.claim_welcome_coupon(p_token text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_sub subscribers%rowtype; v_claim welcome_coupon_claims%rowtype; v_code text;
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  entropy bytea; b int; attempts int := 0;
begin
  -- Lock by token even after subscribers.verify_token is cleared; repeat requests recover the same claim.
  perform pg_advisory_xact_lock(hashtextextended(p_token,1));
  select * into v_claim from welcome_coupon_claims where token=p_token;
  if found then return to_jsonb(v_claim); end if;
  select * into v_sub from subscribers where verify_token=p_token for update;
  if not found then raise exception 'Invalid verification token'; end if;
  if v_sub.verified or v_sub.token_expires_at is null or v_sub.token_expires_at<now() then
    raise exception 'Verification token expired or already used';
  end if;

  -- A returning subscriber keeps their original welcome claim and coupon.
  select * into v_claim from welcome_coupon_claims where subscriber_id=v_sub.id for update;
  if found then
    update welcome_coupon_claims set token=p_token
      where subscriber_id=v_sub.id returning * into v_claim;
    update subscribers set verified=true,status='active',verify_token=null,token_expires_at=null,
      coupon_code=v_claim.coupon_code,subscribed_at=now() where id=v_sub.id;
    insert into customers(email) values(v_sub.email)
      on conflict(email) do nothing;
    return to_jsonb(v_claim) || jsonb_build_object('reused',true);
  end if;

  loop
    attempts := attempts + 1;
    if attempts > 16 then raise exception 'Coupon generation failed' using errcode='P0004'; end if;
    v_code := 'OSR-';
    -- UUID v4 bytes 6 and 8 contain fixed bits. Reject the top 8 values for a uniform 31-character alphabet.
    while length(v_code) < 12 loop
      entropy := uuid_send(gen_random_uuid());
      for i in 0..15 loop
        continue when i in (6,8);
        b := get_byte(entropy,i);
        continue when b >= 248;
        v_code := v_code || substr(alphabet,1+(b%31),1);
        exit when length(v_code)=12;
      end loop;
    end loop;
    continue when exists(select from coupons where code=replace(v_code,'-',''))
      or exists(select from welcome_coupon_claims where coupon_code=v_code);
    insert into coupons(code,description,discount_type,discount_value,min_order_gbp,max_uses,uses_count,active,expires_at)
      values(v_code,'Welcome discount for '||v_sub.email,'percentage',10,0,1,0,true,null)
      on conflict(code) do nothing;
    exit when found;
  end loop;
  insert into welcome_coupon_claims(token,subscriber_id,coupon_code,email)
    values(p_token,v_sub.id,v_code,v_sub.email) returning * into v_claim;
  update subscribers set verified=true,status='active',verify_token=null,token_expires_at=null,
    coupon_code=v_code,subscribed_at=now() where id=v_sub.id;
  insert into customers(email) values(v_sub.email)
    on conflict(email) do nothing;
  return to_jsonb(v_claim);
end $$;

revoke all on function public.claim_welcome_coupon(text) from public,anon,authenticated;
grant execute on function public.claim_welcome_coupon(text) to service_role;

notify pgrst, 'reload schema';
commit;
