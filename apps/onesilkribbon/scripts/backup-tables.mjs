// 备份/恢复共用的表清单。新增表时只改这里，导出和恢复不会各写一份、漏掉对方。
// order 必须能唯一确定行的顺序：分页导出时靠它避免重复/漏行，恢复时也用它做 upsert 冲突键。
// 例外：checkout_rate_limits 只是短期限流状态，product_save_requests 只是短期
// 保存幂等缓存，不属于业务数据，故意不入备份。
// admin_fabric_* 三张表已由 2026-12-15-admin-fabric-types.sql 删除；旧迁移文件里仍有
// create table 语句，保留在例外清单中，避免旧备份的恢复校验把它们误认为当前表。
// admin_login_failures 只是短期的后台登录失败限流状态（2 天后自动清理，键为加盐哈希），
// 不属于业务数据，故意不入备份。
export const NOT_BACKED_UP = new Set([
  'checkout_rate_limits',
  'product_save_requests',
  'admin_login_failures',
  'admin_fabric_categories',
  'admin_fabric_category_types',
  'admin_fabric_category_overrides',
])
// 后加入的表：较早的 formatVersion 2 备份里没有它们时仍可校验通过；
// 新备份仍会完整导出/恢复这些表。fabric_types 由迁移 44 加入，
// email_suppressions 由迁移 56 加入，unsubscribe_tokens 由迁移 64 加入，
// contact_enquiries 与 customer_acquisitions 由迁移 70 加入。
export const OPTIONAL_BACKUP_TABLES = new Set([
  'fabric_types',
  'email_suppressions',
  'unsubscribe_tokens',
  'contact_enquiries',
  'customer_acquisitions',
  'product_reviews',
])
export const TABLES = [
  { name: 'products', order: ['id'] },
  { name: 'product_skus', order: ['id'] },
  { name: 'product_reviews', order: ['id'] },
  { name: 'product_internal_names', order: ['product_id'] },
  { name: 'product_internal_name_access', order: ['id'] },
  { name: 'fabric_types', order: ['id'] },
  { name: 'orders', order: ['id'] },
  { name: 'order_items', order: ['id'] },
  { name: 'tracking_events', order: ['id'] },
  { name: 'customers', order: ['id'] },
  { name: 'contact_enquiries', order: ['id'] },
  { name: 'customer_acquisitions', order: ['email'] },
  { name: 'user_profiles', order: ['id'] },
  { name: 'user_addresses', order: ['id'] },
  { name: 'subscribers', order: ['id'] },
  { name: 'newsletter_subscribers', order: ['id'] },
  { name: 'unsubscribe_tokens', order: ['token'] },
  { name: 'coupons', order: ['id'] },
  { name: 'welcome_coupon_claims', order: ['token'] },
  { name: 'journal_posts', order: ['id'] },
  { name: 'site_images', order: ['key'] },
  { name: 'media', order: ['id'] },
  { name: 'admin_sku_costs', order: ['sku_id'] },
  { name: 'admin_order_costs', order: ['order_id'] },
  { name: 'settings', order: ['key'] },
  { name: 'email_log', order: ['id'] },
  { name: 'email_suppressions', order: ['email'] },
  { name: 'payment_checkouts', order: ['order_number'] },
  { name: 'payment_receipts', order: ['provider', 'payment_id'] },
  { name: 'payment_notifications', order: ['order_number'] },
  { name: 'payment_refunds', order: ['provider', 'refund_id'] },
  { name: 'payment_disputes', order: ['provider', 'dispute_id'] },
  { name: 'refund_requests', order: ['order_id'] },
  { name: 'paypal_sessions', order: ['id'] },
  { name: 'checkout_reservations', order: ['order_number'] },
  { name: 'checkout_stock_reservations', order: ['order_number', 'sku_id'] },
  { name: 'checkout_requests', order: ['request_key'] },
  { name: 'stripe_checkout_attempts', order: ['order_number'] },
  { name: 'subscription_email_requests', order: ['id'] },
  { name: 'subscription_email_attempts', order: ['id'] },
  { name: 'admin_audit_log', order: ['id'] },
]
