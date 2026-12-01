-- P2-1: a Stripe prepation may only be released when no live checkout request
-- still holds it. The request writes a heartbeat immediately before preparing
-- the order; recovery must wait for that lease to expire before cancelling.
-- Additive: replaces one function, no data is changed.
begin;

create or replace function public.release_unstarted_stripe_checkout(p_order_number text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_attempt stripe_checkout_attempts%rowtype;
begin
  perform 1 from orders where order_number=p_order_number for update;
  -- checkout_requests is created by an earlier migration. Guard the lookup so
  -- this function still installs on an environment that predates it.
  if to_regclass('public.checkout_requests') is not null then
    if exists(
      select 1 from checkout_requests
      where order_number=p_order_number
        and updated_at > now() - interval '2 minutes'
    ) then
      raise exception 'Checkout request still holds this preparation';
    end if;
  end if;
  select * into strict v_attempt from stripe_checkout_attempts where order_number=p_order_number for update;
  if v_attempt.provider_scope is null or v_attempt.provider_started_at is not null then
    raise exception 'Provider creation may have started; verify Stripe first';
  end if;
  return release_checkout_reservation(p_order_number,'Stripe 请求尚未发起，安全归还预留');
end $$;

revoke all on function public.release_unstarted_stripe_checkout(text) from public,anon,authenticated;
grant execute on function public.release_unstarted_stripe_checkout(text) to service_role;

notify pgrst, 'reload schema';
commit;
