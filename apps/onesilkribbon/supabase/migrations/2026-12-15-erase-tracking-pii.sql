-- OSR-15: tracking events can contain the recipient's name, address or carrier
-- notes ("delivered to ... at ..."). Customer erasure anonymised orders but
-- left these messages and locations behind. Keep the delivery status, time and
-- tracking number for reconciliation; remove the free-text PII.
begin;

create or replace function public.admin_erase_customer_data(
  p_email text,
  p_user_ids uuid[] default '{}',
  p_order_numbers text[] default '{}'
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_user_ids uuid[] := coalesce(p_user_ids, '{}'::uuid[]);
  v_numbers text[];
  v_number text;
  v_closed int := 0;
  v_anonymized int := 0;
  v_accounts int := 0;
  v_subscribers int := 0;
  v_customers int := 0;
  v_tracking int := 0;
begin
  if v_email = '' then
    raise exception 'email_required';
  end if;

  select coalesce(array_agg(distinct order_number), '{}'::text[])
    into v_numbers
    from orders
   where lower(btrim(customer_email)) = v_email
      or order_number = any(coalesce(p_order_numbers, '{}'::text[]))
      or (array_length(v_user_ids, 1) is not null and user_id = any(v_user_ids));

  -- 1. 关闭还没付款的订单；有支付证据时 close_unpaid_order 会抛错，整个删除回滚。
  for v_number in
    select order_number
      from orders
     where order_number = any(v_numbers)
       and status = 'pending'
       and paid_at is null
     order by order_number
  loop
    perform close_unpaid_order(v_number, '客户删除：关闭未付款订单');
    v_closed := v_closed + 1;
  end loop;

  -- 2. 支付证据只脱敏，不删除金额、支付单号和时间。
  perform anonymize_customer_payment_evidence(v_numbers);

  -- 3. 账号资料和常用地址。user_ids 由后台在删除 auth 账号前算好并传入。
  if array_length(v_user_ids, 1) is not null then
    delete from user_addresses where user_id = any(v_user_ids);
    delete from user_profiles where id = any(v_user_ids);
    v_accounts := array_length(v_user_ids, 1);
  end if;

  -- 4. 邮件订阅与订阅限流历史（都存过这个邮箱）。
  delete from subscribers where lower(email) = v_email;
  get diagnostics v_subscribers = row_count;
  delete from newsletter_subscribers where lower(email) = v_email;
  delete from subscription_email_requests where lower(email) = v_email;
  delete from subscription_email_attempts where lower(email) = v_email;

  -- 5. 订单保留，只换掉个人信息。付款订单是财务记录，未付款订单已关闭供对账。
  update orders
     set customer_email = 'deleted-customer@invalid',
         shipping_name = '已删除的客户',
         shipping_line1 = '—',
         shipping_line2 = null,
         shipping_city = '—',
         shipping_postcode = '—',
         phone = null,
         user_id = null,
         customer_id = null,
         notes = null
   where order_number = any(v_numbers);
  get diagnostics v_anonymized = row_count;

  -- 5b. 物流轨迹里的自由文本可能含姓名/地址。用每行 id 生成唯一占位值，
  --     避免触发 tracking_events_unique_point 的唯一索引。
  update tracking_events t
     set message = case when t.message is null then null
                        else left('客户已删除 ' || t.id::text, 1000) end,
         location = null
   where t.order_id in (select id from orders where order_number = any(v_numbers))
     and (t.message is not null or t.location is not null);
  get diagnostics v_tracking = row_count;

  -- 6. 旧的 customers 表。先解除其它订单对它的引用，再删除。
  update orders
     set customer_id = null
   where customer_id in (select id from customers where lower(email) = v_email);
  delete from customers where lower(email) = v_email;
  get diagnostics v_customers = row_count;

  -- 7. 欢迎券说明里可能带邮箱。
  update coupons
     set description = 'Welcome discount（客户已删除）'
   where lower(description) in ('welcome discount for ' || v_email);

  -- 8. 邮件记录里的收件人（联系表单没有 order_number，按邮箱清）。
  update email_log
     set to_email = 'deleted-customer@invalid',
         subject = null,
         error = null
   where lower(to_email) = v_email;

  return jsonb_build_object(
    'accounts', v_accounts,
    'closedOrders', v_closed,
    'anonymizedOrders', v_anonymized,
    'trackingEvents', v_tracking,
    'subscribers', v_subscribers,
    'customers', v_customers
  );
end $$;

revoke all on function public.admin_erase_customer_data(text, uuid[], text[]) from public, anon, authenticated;
grant execute on function public.admin_erase_customer_data(text, uuid[], text[]) to service_role;

notify pgrst, 'reload schema';
commit;
