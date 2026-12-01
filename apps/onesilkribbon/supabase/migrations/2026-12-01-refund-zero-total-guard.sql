-- OSR-06b: a zero-total order is not a refund. The effective-refund comparison
-- (0 >= 0) could otherwise send a free/fully-discounted order into the
-- refunded branch of complete_payment_checkout.
begin;

create or replace function public.order_has_full_refund(
  p_provider text,
  p_order_number text,
  p_total_gbp numeric
) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_total_gbp is null or round(p_total_gbp * 100) <= 0 then false
    else exists(
      select 1 from public.payment_refunds r
      where r.provider = p_provider and r.order_number = p_order_number
        and upper(btrim(r.currency)) = 'GBP' and r.provider_full = true
    ) or public.order_effective_refund_pence(p_provider, p_order_number)
         >= round(p_total_gbp * 100)
  end
$$;

revoke all on function public.order_has_full_refund(text,text,numeric) from public,anon,authenticated;
grant execute on function public.order_has_full_refund(text,text,numeric) to service_role;

notify pgrst, 'reload schema';
commit;
