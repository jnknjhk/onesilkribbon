# 数据库迁移执行顺序

新环境：先执行 `supabase/schema.sql`，再按下面的顺序逐个执行迁移文件。
已有环境：只执行尚未执行过的迁移；执行前先备份数据库。

`inventory-coupons` 必须排在 `payment-reliability` 之后，文件名排序并不等于执行顺序。

| 顺序 | 文件 | 作用 |
|---|---|---|
| 1 | `2026-09-02-customer-summary.sql` | 客户汇总视图 |
| 2 | `2026-09-02-email-log.sql` | 邮件发送记录 |
| 3 | `2026-09-30-security-and-atomicity.sql` | 安全策略、库存/优惠券原子函数、注册建档触发器 |
| 4 | `2026-10-14-payment-reliability.sql` | 支付快照、收据、通知、结账/完成支付事务 |
| 5 | `2026-10-14-inventory-coupons.sql` | 库存预占、退款、欢迎券、PayPal 清理 |
| 6 | `2026-10-14-subscription-safety.sql` | 订阅验证邮件限流与发券 |
| 7 | `2026-10-16-audit-security.sql` | Stripe 创建尝试、RLS/权限收紧 |
| 8 | `2026-11-06-baseline-completion.sql` | 补 orders/products/product_skus 缺失列 |
| 9 | `2026-11-06-product-save-atomic.sql` | 商品保存/删除事务函数 |
| 10 | `2026-11-06-admin-performance-indexes.sql` | 后台查询索引 |
| 11 | `2026-11-06-pii-erasure-and-order-closing.sql` | 关闭未付款订单、支付证据 PII 脱敏 |
| 12 | `2026-11-07-customer-identity.sql` | 游客订单按已验证邮箱归户、统一客户消费口径 |
| 13 | `2026-11-07-payment-refunds.sql` | 记录 Stripe/PayPal 外部退款，满额退款同步订单状态 |
| 14 | `2026-11-07-admin-dashboard.sql` | 工作台统计下推到数据库聚合 |
| 15 | `2026-11-08-admin-backoffice.sql` | 订单状态计数、库存搜索、媒体用途查询、客户删除事务 |
| 16 | `2026-11-08-admin-audit-log.sql` | 后台敏感操作审计表 |
| 17 | `2026-11-20-payment-recovery-fixes.sql` | PayPal 失败后释放预占，Stripe 退款回调保留后台库存回补 |
| 18 | `2026-11-21-checkout-requests.sql` | 结账请求去重及 Stripe 分笔退款对账 |
| 19 | `2026-11-21-product-image-column-types.sql` | 商品保存兼容 JSONB 和文本数组图片列 |
| 20 | `2026-11-23-internal-product-names.sql` | 后台内部商品名和单账号访问配置 |
| 21 | `2026-11-25-payment-disputes.sql` | 支付争议/拒付记录表 |
| 22 | `2026-11-25-customer-directory-and-erasure.sql` | 客户目录（含零订单账号）与按 user_id 的 GDPR 删除 |
| 23 | `20261130074929_fabric_decimal_metres.sql` | 库存、订单和预占支持 0.1 米，保持支付和回补数量一致 |
| 24 | `2026-11-30-payment-refund-ordering.sql` | 退款先于付款回调时阻止订单进入可履约状态 |
| 25 | `2026-11-30-checkout-request-recovery.sql` | 结账去重记录增加时间戳，支持中断后的安全恢复 |
| 26 | `2026-11-30-sku-public-visibility.sql` | 下架商品的 SKU 不再被匿名读取 |
| 27 | `2026-11-30-sku-code-length.sql` | 新 SKU 编码不超过 Google g:id 的 50 字符 |
| 28 | `2026-11-30-tracking-archive-integrity.sql` | 物流轨迹去重与归档函数，承运商故障时保留历史 |
| 29 | `2026-11-30-user-address-defaults.sql` | 每位用户至多一个默认地址，默认切换事务化 |
| 30 | `2026-11-30-dispute-alert-outbox.sql` | 支付争议通知待发送/失败状态与重试 |
| 31 | `2026-11-30-admin-stock-batch.sql` | 后台批量库存更新单事务提交 |
| 32 | `2026-12-01-stripe-checkout-claim-release.sql` | 活跃结账请求持有预占时禁止回收 Stripe 准备 |
| 33 | `2026-12-01-dispute-alert-claim-token.sql` | 争议通知发送领取令牌，隔离迟到的旧发送结果 |
| 34 | `2026-12-01-refund-evidence-dedup.sql` | 累计退款证据与逐笔退款分开计，避免同一退款重复计入 |
| 35 | `2026-12-01-tracking-parcel-identity.sql` | 物流归档按承运商+运单号去重，旧包裹不覆盖当前包裹 |
| 36 | `2026-12-01-refund-zero-total-guard.sql` | 零元订单不得被判为全额退款 |
| 37 | `20261204033631_admin_fabric_categories.sql` | 后台面料类目、自动归类规则及商品手动归属 |
| 38 | `20261204064703_crepe_satin_material_and_care.sql` | 补录已确认的素绉缎成分、洗护和木轴销售单位 |
| 39 | `2026-12-13-admin-profit.sql` | 后台规格成本、付款时成本快照和按付款日统计 |
| 40 | `2026-12-14-welcome-coupons.sql` | 新订阅短码，保留原领取记录，增加优惠码订单查询索引 |
| 41 | `2026-12-15-checkout-abuse-guard.sql` | 结账创建按 IP/邮箱滑动窗口限流，阻止未登录批量锁库存 |
| 42 | `2026-12-15-product-save-version.sql` | 商品保存校验打开时的 updated_at，阻止旧标签页覆盖新改动 |
| 43 | `2026-12-15-erase-tracking-pii.sql` | 客户删除时同时擦除物流轨迹中的自由文本与地点 |
| 44 | `2026-12-15-admin-fabric-types.sql` | 后台可管理的布种表（含 24 个现有布种）及删除时替换商品的函数；移除已下线的面料类目表与函数 |
| 45 | `2026-12-16-admin-media-usage-jsonb.sql` | 媒体用途查询同时兼容 JSONB 和文本数组图片列 |
| 46 | `2026-12-16-product-save-safety.sql` | 商品保存保留省略的 SKU 字段、校验负库存与两位小数价格、稳定锁序并加库存非负约束 |
| 47 | `2026-12-16-refund-fractional-restock.sql` | 退款回补数量按小数米返回，不再四舍五入为整数 |
| 48 | `2026-12-16-catalog-write-privileges.sql` | 收回匿名/登录用户对商品与 SKU 表的写权限并清理非只读策略 |
| 49 | `2026-12-16-orders-guest-email-index.sql` | 重建无主订单邮箱索引以匹配 lower(btrim(customer_email)) 查询 |
| 50 | `2026-12-16-customer-summary-privileges.sql` | 回收 customer_summary 对 PUBLIC 及匿名/登录角色的访问权限 |
| 51 | `2026-12-16-welcome-coupon-reclaim.sql` | 重新订阅验证复用已有欢迎券领取记录并刷新验证令牌 |
| 52 | `2026-12-16-pii-erasure-evidence-fixes.sql` | 支付快照脱敏包含订单备注，且只改写发给客户本人的邮件日志 |
| 53 | `2026-12-16-tracking-archive-upgrades.sql` | 物流归档跳过非法时间并在重复检查点更新状态与地点 |
| 54 | `2026-12-16-dashboard-low-stock-price.sql` | 工作台库存预警只统计售价大于零的启用 SKU |
| 55 | `2026-12-17-product-search-index.sql` | 商品与 SKU 生成搜索列，覆盖规格参数、SKU 属性和旧颜色键 |
| 56 | `2026-12-17-email-suppressions.sql` | Resend 退信/投诉邮箱抑制表（仅 service_role 可读写）及清理函数 |
| 57 | `2026-12-17-product-save-hardening.sql` | 商品保存严格解析 mm/m 尺寸、拒绝错误 JSON 类型、保存洗护说明、复制 SKU 成本并加媒体引用锁 |
| 58 | `2026-12-17-product-save-idempotency.sql` | 商品保存幂等请求表与扩展 RPC，重试不会重复插入 SKU |
| 59 | `2026-12-17-admin-media-atomic-delete.sql` | 媒体删除事务函数：锁引用路径并在同一事务内复查用途后删除记录 |
| 60 | `2026-12-17-coupon-code-search.sql` | 优惠码去连字符搜索列与同步触发器，支持后台无连字符搜索并保持一致 |
| 61 | `2026-12-18-admin-login-guard.sql` | 后台登录失败锁定表与原子计数/清除函数，仅保存加盐哈希键并按账号+IP 去重告警 |
| 62 | `2026-12-18-coupon-admin-page.sql` | 后台优惠码列表筛选分页、汇总与详情订单统计下推到 PostgreSQL 函数 |
| 63 | `2026-12-18-retention-cleanup.sql` | 运营日志保留期清理函数：订阅限流/验证请求过期删除，邮件日志主题与收件人按 12/24 个月清理脱敏 |
| 64 | `2026-12-18-unsubscribe-tokens.sql` | 不透明随机退订 token 表（仅 service_role），并扩展客户数据擦除清理该表邮件映射 |
| 65 | `2026-12-18-orders-shipping-state.sql` | 订单新增 shipping_state 列，保留美国/加拿大/澳大利亚州省；结账写入函数、客户擦除与脱敏同步覆盖 |
| 66 | `2026-12-18-user-address-state.sql` | 常用地址新增 admin_area1 字段，保存函数透传州/省，结账自动保存与前后端校验共用该字段 |
| 67 | `2026-12-19-admin-reorder-fabric-types.sql` | 后台布种排序事务函数：校验完整列表并原子更新位置，失败整体回滚 |
| 68 | `2026-12-20-user-address-dedupe-phone.sql` | 结账地址去重纳入国家/第二行地址（忽略大小写）并在命中已有地址时回填手机号与姓名 |
| 69 | `2026-12-21-erasure-paypal-form-type.sql` | 客户数据擦除脱敏 `paypal_sessions.form` 同时兼容 JSONB（生产库）与 TEXT 列类型 |
| 70 | `2026-12-24-customer-acquisition-and-enquiries.sql` | 联系留言入库、客户首次录入来源与站外流量渠道记录、扩展客户目录并接入 GDPR 擦除 |
| 71 | `2026-12-27-multicurrency-settlement.sql` | 订单新增多币种实付结算字段与汇率快照，结账入库、支付核验及退款判定按订单实付币种与最小货币单位严格校验 |
| 72 | `2026-12-27-abandoned-checkout-and-reviews.sql` | 订单新增弃单提醒时间戳索引，新增受审核控制的商品评价表 `product_reviews`（仅服务端可写，公开读取仅返回已审核评价且不含邮箱） |
| 73 | `2026-12-31-revoke-public-rpc-execute.sql` | 回收 27 个历史 `SECURITY DEFINER` 与内部辅助/触发器函数对 `PUBLIC/anon/authenticated` 的执行权限，仅允许 `service_role` 调用服务端 RPC |
| 74 | `2026-12-31-revoke-public-table-writes.sql` | 纵深防御：回收 `anon` 对全部 `public` 表的表级写权限，以及 `authenticated` 除 `user_addresses`/`user_profiles` 外全部表的表级写权限 |
| 75 | `2026-12-31-audit-hardening-fixes.sql` | 订单异步付款标记列、PayPal `PAYER_ACTION_REQUIRED` 预占重置、退款未发单前转手动、提前退款收据强校验、`admin_media_usage` 覆盖商品评价图 |
| 76 | `2026-12-31-audit-round2-fixes.sql` | 客户 GDPR 删除匿名化 `product_reviews`、`refund_state_mismatches()` 返回结算币种、`close_unpaid_order` 拒绝 `capturing`、弃单排重忽略大小写 RPC |
| 77 | `2027-01-01-audit-round3-fixes.sql` | `admin_sku_costs` 写入自动同步 `admin_profit_v1` 并轮换版本号、搜索生成列 `pg_trgm` GIN 索引、看板 `lowStock` 纳入 `< 1m` 面料 SKU、清洗残留 `127.0.0.1:8100` 媒体 URL |
| 78 | `2027-01-02-p0-optout-and-directory.sql` | `prepare_subscription_email` 在双重确认前保留已退订用户的 `unsubscribed` 状态，`customer_directory` 不再把未验证的 `pending` 订阅者标为已订阅 |

## 安全说明

- 除第 44 项仅移除已下线的后台面料类目表/函数外，迁移只新增表、列、索引、函数和策略，不删除历史订单/支付证据/客户记录。
- `2026-12-15-admin-fabric-types.sql` 会删除 `admin_fabric_categories`、`admin_fabric_category_types`、`admin_fabric_category_overrides` 三张后台类目表及对应函数；商品自身的 `Fabric type` 规格值不受影响。旧备份若含这三张表，恢复校验会忽略它们；旧备份缺少 `fabric_types` 时保留目标库的默认布种，新备份恢复时按 `slug`/`value` 对齐已有预置布种，不会因预置行随机 UUID 不同而冲突。
- `2026-09-30-security-and-atomicity.sql` 需要 Supabase 的 `auth.users` 表与 `auth.jwt()` 函数（Supabase 自带）。
- 新环境的 `schema.sql` 已包含 `settings / coupons / user_profiles / journal_posts / site_images / subscribers / user_addresses` 等表，避免再出现“alter 一张不存在的表”。
- 已有环境执行 `2026-11-06-pii-erasure-and-order-closing.sql` 后，后台“删除客户”会先关闭未付款订单、脱敏支付证据，再删除账号；不会物理删除订单。
