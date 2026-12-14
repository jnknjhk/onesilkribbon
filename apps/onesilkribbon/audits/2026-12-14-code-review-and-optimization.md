# One Silk Ribbon 全站代码审查与优化调整方案

- 审查日期：2026-12-14
- 审查范围：`apps/onesilkribbon` 前台、后台、API、`lib`、`packages/core`、Supabase 迁移、脚本、测试与 CI，共约 3.3 万行运行时源码；重点为后台商品编辑。
- 审查方式：49 个独立审查/验证代理，24 个维度逐文件通读；每条发现由另一代理回到代码对抗核实。
- 结果：283 条原始发现，保留 276 条（驳回 7 条，存疑 7 条）；其中 P1 18 条、P2 133 条、P3 125 条，无 P0。
- 基线：`npm run lint` 0 错误（60 条 warning）；`npm test` 615 项全部通过。
- 完整逐条清单：[2026-12-14-code-audit-findings.md](2026-12-14-code-audit-findings.md)（机器可读版：[.json](2026-12-14-code-audit-findings.json)）。

> 本文最初只做审查与方案，没有修改任何业务代码、数据库或线上配置。涉及支付、库存、备份的修复必须先备份并在 staging 验证，再按迁移顺序上线。
>
> **2026-12-14 修复更新**：18 条 P1 已在工作区完成代码修复与测试，尚未提交、部署或应用到生产；`npm test` 662 项通过，`npm run lint` 0 错误（60 条 warning）。上线前需按顺序执行 3 个新迁移，并更新 Supabase 的 Reset Password 邮件模板，见文末「P1 修复落地清单」。

---

## 一、执行摘要

### 1.1 总体判断

代码整体结构比一般独立站扎实：商品保存走数据库事务 RPC、库存有 `loaded_stock_qty` 乐观锁、媒体上传校验魔数、后台鉴权有中间件兜底、订单/PII 擦除有专门迁移、615 项测试覆盖了大量支付边界。真正危险的问题不在“代码写得乱”，而在**几条关键状态机存在无法自愈的断点**，以及**商品编辑器的“选项配置”和“SKU 属性”是两份可以互相漂移的数据**。

最需要优先处理的 6 个风险：

1. **PayPal 捕获被拒后，订单和库存永久停在 `capturing`**：买家换卡重试也无效，只能人工改库。
2. **PayPal `PAYMENT.CAPTURE.REVERSED` 被 200 静默丢弃**：钱已退回，后台仍显示已付款、可发货。
3. **Stripe 退款 webhook 的瞬时失败被吞并返回 200**：退款永久不记账，订单保持已付款。
4. **未登录即可无限创建 Stripe 结账会话并立即扣库存**：可用脚本把热销 SKU 库存锁死 45 分钟，循环往复。
5. **商品编辑器改选项值/改 SKU 属性/删选项，三者互不同步**：保存后前台变体选不中，商品无法加购，库存“看得到卖不出”。
6. **商品保存没有版本校验**：两位管理员同时编辑时，后保存的旧页面会静默覆盖对方的价格、上下架和网址。

此外，**备份清单漏了 5 张表**（面料分类、内部中文名），**备份失败仍会生成可恢复清单**，**生产 E2E 失败产物可能把管理员凭据和客户 PII 上传到 CI artifact**，**客户删除后物流轨迹仍保留姓名/地址**。这些属于“平时不出事，出事就是大事”的运维与合规风险。

### 1.2 问题热点

| 文件 | 发现数 | 说明 |
|---|---:|---|
| `admin/api/products.js` | 18 | 商品服务端校验、搜索、分页、并发 |
| `admin/pages/products/ProductEditor.jsx` | 17 | 编辑器状态、保存流程、面料校验 |
| `admin/ui/index.jsx` | 9 | 弹窗、未保存提醒、可访问性 |
| `admin/pages/products/product-editor-helpers.js` | 6 | 选项/SKU 组合与负载构建 |
| `admin/pages/customers/CustomersPage.jsx` | 6 | CSV 导出、订阅状态 |
| `app/sitemap.js` | 5 | 转义、图片 URL、可售性 |
| `supabase/migrations/2026-11-06-product-save-atomic.sql` | 4 | 保存事务、锁顺序、版本 |
| `app/checkout/page.jsx` | 4 | 优惠券、金额一致性 |
| `app/api/contact/route.js` | 4 | 限流、并发 |
| `scripts/backfill-display-images.mjs` | 4 | 图片清单重建 |

按类别：数据完整性 63、UX 23、校验 22、性能 17、安全 15、竞态 12、金额 11、可访问性 11、国际化 11、测试 11、SEO 9、隐私 9。

### 1.3 建议的推进顺序

| 批次 | 时间 | 内容 | 目标 |
|---|---|---|---|
| 第 0 步 | 立即（半天） | 全库备份、确认迁移已按 MANIFEST 执行、冻结双人同时编辑商品、开启支付告警 | 先止血 |
| 第 1 批 | 3–5 天 | 全部 P1：支付/退款 webhook、结账限流、备份与 PII、E2E 产物、密码重置、内容页表单、图片清单脚本保护 | 消除资金、隐私、灾备风险 |
| 第 2 批 | 1–2 周 | 商品编辑器“单一数据源”改造 + 保存版本控制 + 旧规格兼容 + 空价格校验 + 回归测试 | 让商品编辑可放心日常使用 |
| 第 3 批 | 1–2 周 | 2000 SKU 性能、批量操作预览/撤销、库存搜索下推、可访问性 | 提升运营效率 |
| 第 4 批 | 2–4 周 | SEO/国际化/同意管理/CSP/公开接口限流/监控 | 长期质量 |

---

## 二、必须立即修复（P1）

以下 18 条 P1 已由验证代理逐条回到代码核实；这里合并为 16 个主题。每条都给出证据位置、实际后果和具体改法。

### 2.1 支付与退款：三条“钱对了、状态没对”的断点

#### P1-1 PayPal 捕获被拒（如 `INSTRUMENT_DECLINED`）会让订单和库存永久停在 `capturing`

- 位置：`lib/paypal-payment.js:200-227`；`supabase/migrations/2026-10-14-inventory-coupons.sql:138-198`。
- 证据：捕获请求失败时没有读取失败响应体；随后要求重新读取的订单里“恰好有 1 个 capture”，否则 `throw`。而 `INSTRUMENT_DECLINED` 的真实响应是 422、订单进入 `PAYER_ACTION_REQUIRED`、没有 capture 对象。
- 后果：`begin_paypal_capture` 已把 `checkout_reservations` 置为 `capturing`；`release_checkout_reservation` 拒绝释放非 `active` 预占；`release_expired_paypal_reservations` 只扫描 `active`。于是订单永久 `pending`、库存永久预占，后台取消和付款恢复走同一个释放函数也会失败。
- 改法：
  1. `!response.ok` 时也解析失败响应体，区分 `INSTRUMENT_DECLINED`、`ORDER_NOT_APPROVED`、`PAYER_ACTION_REQUIRED`。
  2. 先 `readProvider()` 确认没有 capture，再调用 `release_failed_paypal_capture`，返回 `{ status: 'declined' }`。
  3. 若要让买家换卡重试，`app/api/paypal/capture/route.js` 需要处理 `status='open'` 并 303 到 `approvalUrl`；现在只识别 `declined`。
  4. 为 `capturing` 超时增加后台释放入口，但必须先向 PayPal 查询确认无 capture。
- 验收：模拟 422 `INSTRUMENT_DECLINED`，订单变 `cancelled`、库存恢复、买家可重新结账；测试覆盖“422 + 无 capture”。

#### P1-2 PayPal `PAYMENT.CAPTURE.REVERSED` 被 `status !== 'COMPLETED'` 分支 200 丢弃

- 位置：`app/api/paypal/webhook/route.js:117-122`。
- 证据：事件同时处理 `REFUNDED` 和 `REVERSED`，但随后 `if (resource.status && resource.status !== 'COMPLETED') return received()`；撤销事件的 capture 状态正是 `REVERSED`。
- 后果：`payment_refunds`、`refund_requests`、订单状态全不更新；订单仍 `paid/shipped` 可继续发货，后台退款列表不可见。capture 查询的状态白名单也不含 `REVERSED`，`REFUNDED` 事件引用已撤销 capture 时会 503 重试到 PayPal 停止重投。
- 改法：拆分 `REFUNDED` / `REVERSED` 状态门；用 `resource.id` 取 capture；按 capture 维度做幂等，避免 PayPal 同时投递 `REFUNDED` 与 `REVERSED` 时同笔钱计两次；把 `REVERSED` 加入查询白名单。
- 验收：分别回放 `REFUNDED`、`REVERSED`、两者重复投递，最终只产生一条正确退款记录，订单状态正确。

#### P1-3 Stripe 退款 webhook 的瞬时失败被 `catch` 吞掉并返回 200

- 位置：`app/api/stripe/webhook/route.js:103-112`。
- 证据：退款先于 `checkout.session.completed` 到达时，本地订单只有 `cs_` id，需要 `paymentIntents.retrieve` + 查库；该调用失败被 `catch {}` 吞掉，循环继续，最终 `{received:true}` 200。
- 后果：Stripe 把 200 视为已处理，不会重投；退款永远不写入 `payment_refunds`，订单保持 `paid` 并可能发货。注释“靠 Stripe redelivery 重试”与实际 200 行为矛盾。
- 改法：只吞掉表示 PaymentIntent 不存在的 Stripe 404 / `resource_missing`；其它异常重新抛出，由外层返回 503；循环结束后统一决定 200/503。补两条测试：retrieve 超时 → 503 且无退款记录；404 → 200 且不记账。
- 验收：注入 500/超时，webhook 返回 503；Stripe 重投后成功记账且只记一次。

### 2.2 结账与库存：未登录的库存耗尽型 DoS

#### P1-4 未认证的 `/api/stripe/create-checkout-session` 可批量创建会话并锁死库存

- 位置：`app/api/stripe/create-checkout-session/route.js:19-25`；`supabase/migrations/2026-10-14-inventory-coupons.sql:90-101`。
- 证据：接口不要求登录；`requestKey` 由客户端提供，只用于同一请求幂等；每次换 UUID 即可生成新订单并调用 `prepare_payment_checkout`，后者在预占阶段立即执行 `stock_qty = stock_qty - qty`。
- 后果：攻击者用合法 SKU 循环下单不付款，可把热门 SKU 库存扣到 0；45 分钟后会话过期库存释放，再重复一轮即可长期阻塞销售。同时产生大量 `pending` 订单、占用优惠码 `max_uses` 预留额度、消耗 Stripe 会话配额。
- 改法：
  1. 新增 SQL RPC `consume_checkout_budget(p_ip_hash, p_email_hash)`，用 `pg_advisory_xact_lock` 串行化：每 IP 10 分钟最多 5 次、每 IP 同时 active/pending 预占最多 5 个、每邮箱 45 分钟最多 2 个 pending 订单。
  2. IP 从部署层可信的 `x-forwarded-for` 首跳取，只存加盐哈希；缺失归入 `unknown` 桶。
  3. 匿名请求要求 Cloudflare Turnstile token 并由服务端 `siteverify` 验证。
  4. 超限返回 429 + `Retry-After`，且在插入 `checkout_requests` 之前拒绝，避免限流拒绝也留记录。
  5. 已登录且邮箱已验证的用户可放宽；已付款订单不计入 pending；限流查询失败时 fail-closed。
- 验收：脚本换 UUID 连续下单，第 6 次返回 429；库存不再被持续扣减；正常用户不受影响。

### 2.3 商品编辑：两份数据源的漂移

#### P1-5 选项配置 ↔ SKU 属性双向不同步（3 条 P1 合并）

- 位置：
  - `admin/pages/products/ProductOptionsCard.jsx:32`（改选项值只改 `attrConfig`）
  - `admin/pages/products/ProductEditor.jsx:147-162`（改 SKU 行属性只改 `skus`）
  - `lib/product-variants.js:59-73`（前台用 SKU 属性精确匹配）
  - `lib/product-selection.js:3-6`（前台下拉用 `attribute_config` 生成）
- 证据：`updateOpt` 只更新 `attrConfig`，SKU 的 `attributes` 保留旧值；`updateSkuAttr` 只有面料颜色会回写 `attrConfig`，非面料属性、面料 Width/Length 都不回写；删除选项或选项值也不处理已有 SKU。
- 后果：
  - 把 Colour 的 `Red` 改成 `Crimson` 后，下拉只有 `Crimson`，所有 SKU 仍是 `Red`，顾客选完命中不了 SKU，商品无法加入购物车。
  - 在 SKU 行直接输入新值时，下拉里没有这个值，顾客永远选不到该规格，库存搁浅。
  - 删除选项/值后，相关 SKU 仍带着旧属性保存，前台不可选。
  - Feed/JSON-LD 仍会提交这些前台买不到的变体，后台列表/编辑器预览也没有告警。
- 改法：
  1. 在编辑器建立单一数据源：选项值改名时迁移所有匹配的 `sku.attributes`（面料同时更新 `colour`）；SKU 行改属性时把新值 upsert 进 `attr_config.options`（旧值无其他 SKU 使用时重命名，有则保留）。
  2. 删除选项/值前提示受影响的 SKU，并提供“同时停用/删除这些 SKU”或“保留为历史变体”的选择。
  3. 服务端 `admin_save_product` 增加跨字段校验：每个启用且 `price_gbp>0` 的 SKU，其属性键值必须能在 `attribute_config.options` 中找到；每个选项值至少要有一个启用 SKU，否则 400 并指出具体 SKU。
  4. `presentation()` 增加同样的 issue，供列表/编辑器预览显示。
- 验收：改选项值后保存，前台能选中新值并加入购物车；反向改 SKU 属性后，下拉出现新值；删除选项时有明确影响提示；API 拒绝不一致负载。

#### P1-6 整商品保存没有版本校验，旧标签页会覆盖另一位管理员的价格、上下架和网址

- 位置：`supabase/migrations/2026-11-06-product-save-atomic.sql:159-171`（商品行无条件覆盖）、`284-301`（库存未变分支只保护 `stock_qty`）。
- 证据：库存未变的分支只保护 `stock_qty`；`price_gbp`、`attributes`、`is_active`、`images` 全部按旧快照覆盖；商品本身的 `name/slug/description/is_active` 也无条件覆盖。
- 后果：管理员 A 打开编辑器后，B 调价或紧急下架；A 只改名称再保存，B 的价格/下架状态被静默回滚，商品可能被重新上架；B 改的 slug 也会被 A 的旧 slug 覆盖，并写入 `new → id` 重定向。
- 改法：`GET ?id` 已返回 `products.updated_at`；把它放进编辑器 state 并随 `buildProductPayload` 发送 `loaded_updated_at`。`admin_save_product` 在 `select * ... for update` 之后比较 `v_existing.updated_at`，不一致 `raise exception 'product_conflict'`；`atomicProductError` 映射为 409，提示刷新并合并。版本戳放在商品行即可覆盖所有并发保存；要更细可再加 `loaded_price_gbp`。
- 验收：两个标签页同时编辑，后保存者收到 409，先保存者的价格/状态不被覆盖；补 PGlite 并发测试。

#### P1-7 旧对象形 `specifications` 在编辑器保存时被清空；异常值还会让保存永久卡住

- 位置：`admin/pages/products/product-editor-helpers.js:12-16,84`；`admin/pages/products/ProductEditor.jsx:206-214`；`admin/api/products.js:442-459`。
- 证据：API 明确要保留非数组的旧 `specifications`，`lib/fabric.js` 与迁移也兼容对象格式；但编辑器只认数组，打开这类商品时状态变成一行空白，任何保存都会经 `specifications.filter(...)` 变成 `[]` 写入数据库。数组元素若含数字或字符串值，`x.key.trim()` 会抛 `TypeError`；而 `save()` 在 `try` 之外构建 payload，`setSaving(true)` 已执行，编辑区永久 `inert`、没有错误提示。
- 后果：Fabric type/Weight/Width/Composition 等参数全部丢失，之后面料无法通过上架校验、前台参数区变空；或者编辑器永久转圈，只能刷新丢草稿。
- 改法：
  1. `initialSpecifications` 或 `GET ?id` 返回前统一归一化：对象用 `Object.entries(...).map(([key,value]) => ({key, value: String(value ?? '')}))`；数组元素也先用 `String()` 包裹。
  2. 只有用户明确清空时才发送 `[]`。
  3. 把 `buildProductPayload` 移入 `save()` 的 `try`，并在 `finally` 复位 `saving`、`catch` 里 `setError`。
- 验收：对象形 specifications + 数字 value 的商品打开后字段可见；只改价格保存后参数不丢；异常数据不会卡住编辑器。

#### P1-8 空白价格进入“仍然保存”确认，但服务端必然拒绝

- 位置：`admin/pages/products/ProductEditor.jsx:199-203,340-342`；`admin/api/products.js:421-433`。
- 证据：确认框把“价格为 0”和“价格没填”都放进去，文案承诺可以保存；`save()` 把 `price_gbp: ''` 原样发送；API 对空字符串一律 400，而且不区分启用/停用 SKU。
- 后果：新加但未定价的 SKU、或把未定价 SKU 取消启用后保存，都会被拒绝；停用 SKU 根本不会触发确认。商家看到自相矛盾的提示，关键保存流程被阻塞。
- 改法：`trySave` 把空字符串价格作为阻塞校验（面料草稿按 `normalizeFabricDraftSkus` 例外），定位到具体行并聚焦价格输入；确认框只保留“启用的 0 价格”。服务端同步返回带 SKU 标签的 `fields` 文案，并跳过停用 SKU 的价格/库存校验。
- 验收：空价格 → 行级错误、不发请求；0 价格 → 确认后保存成功；停用 SKU 空价格不阻止保存。

### 2.4 数据、备份与灾备

#### P1-9 备份表清单漏掉 5 张表，灾难恢复会静默丢数据

- 位置：`scripts/backup-tables.mjs:3-37`；`supabase/migrations/2026-11-23-internal-product-names.sql`、`20261204033631_admin_fabric_categories.sql`。
- 证据：`TABLES` 没有 `admin_fabric_categories`、`admin_fabric_category_types`、`admin_fabric_category_overrides`、`product_internal_names`、`product_internal_name_access`。`ops-integrity.test.cjs:37-51` 只检查硬编码的少数表名，发现不了缺口。
- 后果：备份并恢复后，后台自建面料分类、自动归类规则、商品手动归类、内部中文名全部丢失；面料筛选回退默认规则。`product_internal_name_access` 只有 `service_role` SELECT 权限，即使加入清单也需要额外授权才能恢复。
- 改法：
  1. 在 `TABLES` 增加 5 张表及稳定排序键。
  2. 在 `restore-import.mjs` 的 `RESTORE_ORDER` 中把 categories 放在 types/overrides 前、products 放在 overrides/internal_names 前。
  3. `product_internal_name_access` 用迁移或 SQL 以表 owner 权限恢复，并在 `DEPLOY.md` 说明。
  4. `ops-integrity` 测试改成从 `schema.sql + migrations/*.sql` 解析 `public` 表清单，与 `TABLES` 比较（只允许显式 allowlist 排除），再补一次导出→校验→恢复的 round-trip 测试。
- 验收：新表出现在备份 JSON；恢复后分类/内部名完整；解析式测试能自动发现未来新增表。

#### P1-10 导出失败仍生成 manifest；恢复不校验完整性、来源和事务

- 位置：`scripts/restore-import.mjs:169-175,183-193,238-252`；`scripts/backup-export.mjs:99-112,203-205,218-259`。
- 证据：
  - `backup-export` 单表失败只写 `manifest.errors` 并继续，最后仍写 `manifest.json`；失败表不出现在 `manifest.tables`。
  - `restore` 只读 `manifest.tables`，不检查 `manifest.errors`；失败表 JSON 不存在时被当作“旧备份没有这张表”跳过，继续恢复其余表并报告成功。
  - `restore` 不校验备份来源环境；按表逐段 upsert，不是单事务；备份用 offset 分页读取活动库，导出期间的数据变化会漏行/重复；`--out` 允许写进 `public/` 等可公开目录。
- 后果：`product_skus`、`orders`、`payment_refunds` 等整表静默缺失仍报成功；错误环境的备份可直接覆盖生产；半恢复数据库比不恢复更危险；含客户 PII 的备份可能被公开访问。
- 改法：
  1. manifest 增加 `formatVersion`、`expectedTables`、`complete:false`、`failedTables`；失败时默认不生成可恢复清单，或让 restore 拒绝。
  2. restore 启动先检查 `complete !== false` 且 `errors` 为空，否则必须显式 `--allow-incomplete`；当前 `TABLES` 中任何缺文件的表一律 fatal，不再用“文件不存在”推断旧备份。
  3. 增加 `--source-env` 校验与显式 `--force` 才能覆盖生产。
  4. 恢复使用单事务（或每表事务 + 可回滚的 staging schema）。
  5. 备份改为 keyset 分页（按稳定唯一键），并在导出前后校验行数。
  6. `--out` 禁止指向 `public/`、`.next/`、仓库工作区。
- 验收：删除一张表的 JSON、manifest 含 error、来源环境不符三种情况都必须失败；round-trip 后行数与关键外键一致。

#### P1-11 生产 E2E 失败产物可能把管理员密码和客户 PII 上传为 CI artifact

- 位置：`.github/workflows/ci.yml:86-119`；`apps/onesilkribbon/playwright.config.js:11-15`。
- 证据：`e2e-public` 在 schedule/workflow_dispatch 时用生产 `E2E_BASE_URL` 和 `E2E_ADMIN_*` 登录后台；`trace: 'on-first-retry'` 会记录网络请求体，`screenshot: 'only-on-failure'` 会截下 Workbench 最近订单中的 `shipping_name/customer_email`；失败时整个 `playwright-report/test-results` 上传并保留 7 天。
- 后果：失败产物一旦上传，任何有仓库读取权限的人都可能下载到管理员凭据与客户 PII。
- 改法：
  1. 登录型 smoke 改为本地/临时 Supabase + 种子数据（CI 用 `next build/start`，`E2E_BASE_URL=http://127.0.0.1:3000`）。
  2. 生产只跑匿名公开页，并把 trace/screenshot 设为 `off`。
  3. 若必须保留生产登录 smoke，为 admin 项目单独 `test.use({ trace:'off', screenshot:'off' })`，上传前删除 `test-results` 下的 `trace.zip` 与 png，只上传脱敏后的 HTML 报告；同时使用无客户数据权限的专用测试管理员。
- 验收：CI 失败产物中不含密码、token、客户姓名/邮箱；本地 E2E 能覆盖登录与商品编辑主流程。

#### P1-12 图片清单脚本 `--apply` 会删除 553 条站内存量图片映射

- 位置：`scripts/backfill-display-images.mjs:37-52,85-127`。
- 证据：`lib/display-image-manifest.json` 共 579 条，其中 553 条的 key 是 `/storage/v1/object/public/{media,products}/...`；`addCandidate` 对 `onesilkribbon.com` 站内 URL 直接 `return`，`addLocalImages` 只扫描 `public/images`，所以这 553 条源永远不会进入 candidates；`saveManifest` 只保留 candidates 中存在的 key。`convert` 把任何以 `/` 开头的源当本地文件读取 `public/storage/...`，`--sample` 的 shared-fabric 过滤也命中不了这些源。
- 后果：执行一次 `--apply` 就会把这 553 条映射全部删除，商品/文章/JSON-LD/Google Feed 退化为原图；脚本自身无法再生成这些条目。
- 改法：
  1. `addTableImages` 的正则不仅匹配 `http(s)` 绝对 URL，也提取行内相对 `/storage/v1/object/public/...` 字符串。
  2. `addCandidate` 先调用 `lib/media-url.mjs` 的 `normalizeMediaUrl` 归一化 legacy 源（`127.0.0.1:8100`、`localhost:8100` 等），再对所有 storage public URL 取 `url.pathname` 作为 key。
  3. `convert` 对 storage 源改用 `fetch`，`publicBase` 用 `publicMediaUrl`。
  4. `--apply` 默认保留未出现在 candidates 的旧条目，单独提供 `--prune`，并在删除前列出 diff 供确认。
  5. 增加 `--dry-run` 输出“将新增/保留/删除”的数量。
- 验收：`--apply --dry-run` 显示删除 0 条；执行后 579 条映射仍完整，新增条目正常生成。

### 2.5 隐私与账户

#### P1-13 客户删除后，物流轨迹仍保留姓名/地址等 PII

- 位置：`supabase/migrations/2026-11-25-customer-directory-and-erasure.sql:138-149`；`2026-11-30-tracking-archive-integrity.sql:42-51`；`admin/api/orders.js:217-218`。
- 证据：`archive_tracking_events` 把承运商原文 `message/location` 直接存档；后台手动送达还会把 `shipping_city` 写进 `location`。但 `admin_erase_customer_data` 只清洗 `orders`，`anonymize_customer_payment_evidence` 也不更新 `tracking_events`。
- 后果：删除客户后，`tracking_events` 仍保留 `Delivered to Jane Doe at 12 Secret Road` / `London`；UK GDPR 删除请求未覆盖该表，后台和备份仍可读到。
- 改法：新增一条在 `2026-12-01` 之后执行的迁移，`create or replace admin_erase_customer_data(...)`，在更新 `orders` 的同一事务里按订单 id 脱敏：`update tracking_events set message = null, location = null where order_id in (...)`。保留 `event_time/status/tracking_number` 供对账；若认定 `tracking_number` 也是个人数据，同时清空 `orders.tracking_number/carrier/url`。同步修改 `admin/api/customer-erase.js` 的 legacy 路径。补测试：插入含姓名/地址的 `tracking_events`，删除后断言为空且行仍存在。
- 验收：删除客户后，后台、导出、备份中的物流 PII 均为空。

#### P1-14 密码重置链接换设备/换浏览器后无法完成（PKCE verifier 只存在发起请求的浏览器）

- 位置：`app/account/reset-password/page.jsx:38-43`；`app/login/page.jsx:67`。
- 证据：`@supabase/ssr` 0.5.2 的 `createBrowserClient` 强制 `flowType: "pkce"`，`resetPasswordForEmail` 把 code verifier 写进发起请求的浏览器 cookie；邮件链接回跳的 `?code=` 只能由该浏览器兑换。换设备会抛 `AuthPKCECodeVerifierMissingError`，页面显示“This reset link could not be verified”。
- 后果：用户在手机/另一浏览器打开邮件就无法重置；若邮件模板改用 `token_hash`（SSR 推荐），当前页面完全不处理，同样失败。
- 改法：新增服务端验证路由（把 `app/auth/confirm/page.jsx` 改成 `route.js`，或新建 `/api/auth/confirm`）：用 `createServerClient` 读取 `token_hash/type`，调用 `supabase.auth.verifyOtp({ type:'recovery', token_hash })`，把 session 通过 `setAll` 写入重定向响应 cookie（参考 `app/api/auth/callback/route.js`），再 302 到 `/account/reset-password`；把 Supabase Reset Password 模板改为 `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery`。页面只在 `PASSWORD_RECOVERY` 事件或服务端 `verifyOtp` 产生会话时允许改密；捕获 `AuthPKCECodeVerifierMissingError` 时提示“请在申请重置的同一浏览器打开，或在此设备重新申请”。
- 验收：A 浏览器申请、B 浏览器打开链接可完成重置；过期/无效 token 有明确提示。

### 2.6 内容与政策

#### P1-15 Bespoke/Wholesale 表单提交失败时没有任何提示

- 位置：`app/bespoke/page.jsx:11-24,89-106`。
- 证据：`/api/contact` 要求 message 非空并限制 name/email/subject/message 长度，但页面只检查 name/email；空留言或超长输入返回 400 后，代码把 `sent` 设为 `'error'`，页面没有错误文案分支，按钮恢复原状。整页没有 `<form>`，回车不会提交，输入框缺 `required`、`type=email`、`maxLength`。
- 后果：用户以为已发送，实际没有；批发询盘可能整批丢失。
- 改法：按 `app/contact/page.jsx` 的写法用 `<form onSubmit>` 包裹，加 `required`、`type=email`、`maxLength` 和蜜罐；新增 `errorMsg` 状态，`sent==='error'` 时渲染 `role="alert"` 文案并 focus 第一个无效字段；只有 `data.success` 才显示成功。
- 验收：空留言、超长输入、网络失败三种情况都有可见错误；正常提交成功。

#### P1-16 FAQ 把 cut-to-length 笼统列为不可退，与 Shipping & Returns 政策冲突

- 位置：`app/faq/faq-data.js:34`；`app/shipping-returns/page.jsx:53,76-82`。
- 证据：FAQ 让顾客理解为所有按长度裁剪的丝带都不能退；而政策页明确固定目录颜色、宽度、长度都可退，只有标准目录之外特别要求的定制长度才排除。
- 后果：可能错误拒绝退货、引发支付争议，并弱化法定 14 天取消权说明。
- 改法：改为“标准目录中的颜色、宽度和长度可退；只有按客户规格定制/个性化且事先明确排除的商品不可退，法定权利不受影响”。更稳妥的是把退货摘要抽成共享常量/函数，让 `faq-data.js` 与 `shipping-returns/page.jsx` 共用，并加测试断言两边措辞一致。
- 验收：FAQ 与政策页对 cut-to-length 的表述一致；测试锁定。

---

## 三、商品编辑专题（重点）

商品编辑器是本次审查的重心，也是发现最密集的区域（`ProductEditor.jsx` 17 条、`admin/api/products.js` 18 条、helpers 6 条、SKU 相关组件 9 条）。下面按商家实际操作顺序说明。

### 3.1 打开与加载

| 问题 | 严重度 | 位置 | 影响 | 建议 |
|---|---|---|---|---|
| 旧对象形 `specifications` 被清空 | P1 | `product-editor-helpers.js:12-16,84` | 面料参数全部丢失 | 加载时归一化；只在明确清空时发 `[]` |
| `save()` 在 try 外构建 payload | P1（连带） | `ProductEditor.jsx:206-214` | 脏数据让 `saving` 永久为 true | payload 移入 try；`finally` 复位 |
| 加载失败整体替换编辑器，没有重试 | P2 | `ProductEditorPage.jsx:41-49` | 网络抖动后只能刷新 | 保留表单，显示错误条 + 重试 |
| 快速编辑与整页编辑状态不同步 | P2 | `QuickProduct.jsx:13-14` | 关闭抽屉后列表刷新，但编辑器内新 SKU id 依赖重载 | 统一保存后重载策略 |

### 3.2 基本信息与网址

| 问题 | 严重度 | 位置 | 影响 | 建议 |
|---|---|---|---|---|
| 新建商品手改网址后，再改名称会把 slug 重置 | P2 | `ProductBasicCard.jsx:56-59` | 已分享链接失效、SEO 重定向链变长 | 只有 slug 仍等于上次自动生成值时才随名称更新 |
| 中文商品名 `slugify` 生成空 slug | P2 | `ProductBasicCard.jsx:54-59` | 必须手动补网址，否则保存被拦 | 提供拼音/英文名建议，或允许 `product-<短id>` 兜底 |
| 服务端不校验 `name/slug` 格式与长度 | P2 | `admin/api/products.js:447-456` | 异常 slug 进入 sitemap/路由 | 服务端加 `^[a-z0-9-]{1,80}$` 与名称长度校验 |
| 选项名 trim 后与 SKU 属性键不一致 | P2 | `product-editor-helpers.js:69` | 前台按 `attribute.name` 精确取值取不到 | 保存前同时 trim SKU 键；冲突报错 |
| 旧“颜色”键覆盖管理员改的 `Colour` | P2 | `product-editor-helpers.js:89` | 改色不生效 | 统一颜色键优先级，写入时同步旧键 |

### 3.3 图片

图片引用模型（商品图 / 选项图 / SKU 图）设计是合理的，`collectPhotos` 保留多引用、`updatePhoto` 只改所选位置、媒体删除前检查引用，这些都值得保留。主要问题是**引用同步与可视化**：

- P3：删除图片后没有“撤销”；大图预览没有键盘关闭。
- P3：图片加载失败的提示只汇总数量，不能直接定位到失败图片。
- P2（跨模块）：`sitemap`/OG 图片没有统一走 `normalizeMediaUrl`，遗留 `127.0.0.1` 地址会进入分享卡（见 5.3）。

### 3.4 选项与 SKU（最需要重构的部分）

这是商品编辑的核心缺陷区。当前有**两份数据**：`attribute_config`（顾客看到的下拉）和每个 SKU 的 `attributes`（实际可售组合），编辑器只在一个方向、且只在面料颜色场景下同步。

| 问题 | 严重度 | 位置 | 影响 |
|---|---|---|---|
| 改选项值不迁移已有 SKU | P1 | `ProductOptionsCard.jsx:32` | 前台变体全部选不中，商品无法加购 |
| 在 SKU 行改属性不补选项 | P1 | `ProductEditor.jsx:147-162` | 新值不在下拉里，永远选不到，库存搁浅 |
| 删除选项/选项值不处理 SKU | P2 | `ProductOptionsCard.jsx:30-37` | 旧 SKU 带隐藏属性保存，前台不可选 |
| 重复规格组合只在“按选项生成”时检查 | P2 | `ProductEditor.jsx:121-126` | 手动新增/编辑可保存两条相同组合，前台只命中第一条 |
| 重新生成后再加回删掉的选项，原价格/库存丢失并产生重复组合 | P2 | `product-editor-helpers.js:35-50` | 运营误操作后数据难恢复 |
| 未命名选项/只有图片没有值的选项被静默丢弃 | P2 | `product-editor-helpers.js:67-69` | 商家以为保存了，实际没有 |
| 面料重复/空色号只在当次编辑校验，草稿重开后失效 | P2 | `ProductEditor.jsx:176-178` | 重复色号 SKU 被前台隐藏，库存卖不出 |
| `parseInt('1 Yard')`/`parseInt('0.5"')` 写坏 `width_mm/length_m` | P2 | `product-editor-helpers.js:91-92` | 尺寸单位和精度丢失，前台/利润搜索错误 |

**建议的重构方案（按优先级）：**

1. **建立单一数据源**：以 `attribute_config` 为选项定义，以 SKU `attributes` 为可售组合；任何一侧变更都走同一个 `syncVariantDimension(name, oldValue, newValue)`。
2. **保存前交叉校验**（客户端 + 服务端）：
   - 每个启用且价格 > 0 的 SKU，其属性键值必须存在于 `attribute_config.options`；
   - 每个选项值至少有一个启用 SKU；
   - 同一商品内 `attributeKey` 唯一；
   - 面料每个启用 SKU 的色号非空且唯一。
3. **删除保护**：删除选项/值前显示受影响的 SKU 数量，并选择“同时停用/删除”或“保留为历史变体”。
4. **兼容旧数据**：先用 `skuAttributes()`（含 `sku_code` 唯一恢复）回填，再校验；不要直接要求所有旧 SKU 的属性非空，否则会拦住 `cinnamon-rose` 这类仅靠 `sku_code` 恢复的商品。
5. **服务端兜底**：`admin_save_product` 加同样的校验；否则任何脚本/旧客户端仍可写入不一致数据。
6. **回归测试**：改选项值 → 前台可加购；反向改 SKU 属性 → 下拉出现新值；删选项 → 有影响提示；重复组合 → 400；旧对象形 specs → 不丢。

### 3.5 价格、库存与利润

| 问题 | 严重度 | 位置 | 影响 | 建议 |
|---|---|---|---|---|
| 空价格确认后必然保存失败 | P1 | `ProductEditor.jsx:199-203,340-342` | 商家被自相矛盾提示阻塞 | 空白价格行级拦截；0 价格才走确认 |
| 批量改价/库存点击即生效，无预览/撤销 | P2 | `BatchSkuModal.jsx:24-41` | 误操作直接改一批 SKU | 先预览变更数量和示例，再应用；提供撤销 |
| 单行 SKU 删除是即时且不可撤销的小图标 | P2 | `ProductSkuTable.jsx:68-71` | 误删有订单 SKU 后只能软删/恢复复杂 | 删除前确认；有订单的 SKU 明确提示“将停用” |
| 利润试算只读全局运费，忽略分市场自定义运费 | P2 | `admin/lib/profit.js:42-43` | 美国/欧盟订单利润估算偏差 | 按 `market` 读取对应运费设置 |
| 库存表格超过 500 条修改需分批 | P2（设计限制） | `StockView.jsx:88-92` | 大批量盘点效率低 | 提高上限或做后台任务；至少给出清晰提示 |
| 库存搜索单字符即全目录扫描 | P2 | `admin/api/products.js:209-216` | 输入卡顿、数据库压力 | 最短 2 字符；服务端分页/索引 |
| “待完善”视图每次全量扫描商品与 SKU | P2 | `admin/api/products.js:128-147` | 商品多时列表慢 | 物化健康状态或增量任务 |

库存编辑的**优点**要保留：跨页修改、保存前统一 PATCH、`expected` 乐观锁、冲突行提示与“放弃此项”、整批数据库事务、500 条上限，这些设计是正确的。

### 3.6 保存、删除、复制与并发

| 问题 | 严重度 | 位置 | 影响 | 建议 |
|---|---|---|---|---|
| 无版本校验，旧页面覆盖新修改 | P1 | `product-save-atomic.sql:159-171,284-301` | 价格/上下架/网址被静默回滚 | `loaded_updated_at` + RPC 比较 + 409 |
| 保存无幂等键，响应丢失后重试会重复插入新 SKU | P2 | `admin/api/products.js:461-465`；`ProductEditor.jsx:213-225` | 重复 SKU/库存异常 | 客户端生成 `save_token`；RPC 记录并复用结果 |
| `images/attribute_config/attributes` 类型不合法时被静默清空 | P2 | `admin/api/products.js:348-353` | 错误负载导致图片/选项丢失 | 严格类型校验并 400，不静默归一化 |
| 复制商品遇到 `null` 库存 SKU 必然失败 | P2 | `admin/api/products.js:421-425` | 无法复制历史商品 | 复制时把 `null` 归一化为 0 或允许 `null` |
| 删除商品的软删除逻辑正确 | 优点 | `product-save-atomic.sql:319-343` | 有订单历史只停用 | 保留 |

**并发建议**：商品行版本戳是性价比最高的方案；它同时覆盖名称、价格、状态、网址的并发覆盖。SKU 级别已有库存乐观锁，不需要再为每个 SKU 加版本列。

### 3.7 编辑器性能与可访问性

| 问题 | 严重度 | 位置 | 影响 | 建议 |
|---|---|---|---|---|
| 每次输入都 `JSON.stringify` 全部 SKU 与快照比较 | P2 | `ProductEditor.jsx:83-88` | 2000 SKU 时逐键卡顿 | 用递增 `revision` 或按字段 dirty 标记；快照只在保存/加载时算 |
| SKU 列表一次性渲染全部行 | P2 | `ProductSkuTable.jsx:36-74` | 2000 SKU 首屏和每次按键 reconcile 上万个输入框 | 虚拟列表/分页；矩阵已有 10000 格上限，可复用 |
| 保存失败只显示 `e.message`，丢弃服务端 `fields` | P2 | `ProductEditor.jsx:218-221` | 商家不知道哪一行错 | 解析 `fields`，滚动/聚焦到具体行 |
| 全页保存栏错误没有 `aria-live` | P2 | `admin/ui/index.jsx:56-65` | 读屏用户收不到失败提示 | `role="alert"` 或 `aria-live="assertive"` |
| 未保存提示不拦浏览器后退/popstate | P2 | `admin/ui/index.jsx:421-439` | 后退静默丢修改 | 监听 `popstate`，或使用路由 blocker |
| 同一页面多个 `useUnsavedWarning` 连续弹两次 | P2 | `admin/ui/index.jsx:432-437` | 成本抽屉 + 商品编辑器同时脏时弹两次 | 全局注册表，只保留最上层一个确认 |
| Modal/页签键盘处理不忽略输入法组合态，Esc 会关弹窗 | P2 | `admin/ui/index.jsx:249-259` | 中文输入法按 Esc 取消候选时误关 | `e.isComposing` 时跳过 |
| `Tabs` 键盘 Home/箭头到第一个页签不触发切换 | P3 | `admin/ui/index.jsx:135-138` | 键盘操作不完整 | `nextTab !== undefined` 判断 |
| 移动端窄屏编辑体验 | P3 | `products.module.css` | 表格横向滚动、按钮拥挤 | 逐页截图走查 |

### 3.8 后台列表与库存视图

- 商品列表的筛选、排序、分页、库存钻取、面料分类、批量归类整体清晰；`ProductList.jsx` 的选中范围带 `scope` 防止跨筛选误选，是好的设计。
- P2：库存搜索把整个匹配目录和全部 SKU 载入内存后再分页；单字符查询触发全目录扫描；按可变 `stock_qty` 排序做 offset 分页会重复/漏行。建议服务端分页 + 稳定排序键（`stock_qty, sku_code, id`）+ 最短查询长度。
- P2：`attention` 视图每次全量扫描；商品多时建议物化健康状态或异步任务。
- P2：库存表格超过 500 条修改需要分批，建议在 UI 上提前提示，而不是保存时才发现。

---

## 四、支付、订单与库存（除 P1 外）

### 4.1 支付与退款

- **P2 Stripe 已创建会话的库存预占没有本地过期兜底**：`lib/stripe-reservations.js:202-207`。webhook 漏投时库存会一直占用，直到下次结账触发恢复。建议增加定时任务/后台入口，按 `expires_at` 查询 Stripe 会话并确认过期后释放。
- **P2 退款失败后重试会永久复用失败退款**：`app/api/admin/refund/route.js:31-46`。退款记录一旦失败，重试仍拿同一条，流程卡死。建议失败记录允许重新发起，或创建新的退款尝试并保留失败证据。
- **P2 优惠码“有效期至”只存到所选日期 00:00**：`admin/pages/marketing/CouponsTab.jsx:148-151`。当天即失效。建议存到当天 23:59:59（或明确显示“截至当日 00:00”）。
- **P2 订单列表/装箱单商品明细查询未分页**：`admin/api/orders.js:50-52`。超过 1000 行会被 PostgREST 静默截断。建议用 `fetchAll` 或按订单分批。
- **P2 修改已发货订单的快递单号不会重算追踪链接**：`admin/pages/orders/ShipFields.jsx:13-15`。建议单号变化时清空/重建 `tracking_url` 和归档。
- **P2 退款订单在确认页显示 “Order not confirmed”**：`app/api/order-status/route.js:21-22`。可能诱导买家重复付款。建议明确显示“已退款”。
- **P2 结账页购物袋变更后沿用旧优惠券折扣**：`app/checkout/page.jsx:270-276`。展示总价与服务器不一致。建议购物袋变化时重新询价/清空折扣。
- **P2 付款恢复页一键重试退款/补记退款没有二次确认**：`admin/pages/settings/PaymentRecovery.jsx:62-87`。建议加确认与结果反馈。

### 4.2 库存与订单状态

- 库存预占、乐观锁、软删除、退款回补的整体设计是好的；主要风险是**异常路径无法自愈**（P1-1/P1-3）和**缺少后台兜底入口**。
- P2：`order_items` 数量/库存已支持 0.1 米，但部分测试仍用整数 schema（见 6.3），建议补真实 numeric 迁移测试。
- P2：物流归档去重键不含 `status/location`，`on conflict do nothing` 会让状态修正永久丢失（`2026-12-01-tracking-parcel-identity.sql:14-19,60`）。建议把状态纳入幂等键或改为“同时间点取最新状态”。

---

## 五、安全、隐私与合规

### 5.1 已确认的 P1

- 未登录结账锁库存（P1-4）
- 客户删除未清物流 PII（P1-13）
- 生产 E2E 产物泄露凭据/PII（P1-11）
- 密码重置跨设备失败（P1-14）

### 5.2 值得尽快处理的 P2

| 问题 | 位置 | 影响 | 建议 |
|---|---|---|---|
| 订阅者 CSV 公式注入 | `admin/pages/customers/CustomersPage.jsx:275-278` | 公开订阅接口可控制 `source`，管理员用 Excel 打开触发公式 | 以 `'` 前缀转义 `= + - @`，或导出为真正的 xlsx 并设置文本格式 |
| Supabase 会话 Cookie 未设 `Secure`，库默认 `HttpOnly=false` | `packages/core/lib/supabase-browser.js:4-8` | 依赖浏览器默认与 HTTPS；XSS 可读 | 显式设置 `cookieOptions: { secure: true, sameSite: 'lax' }`；确认 SSR 端一致 |
| 公开接口无速率限制（tracking/search/coupon） | `app/api/tracking/route.js:80-88` 等 | 放大数据库与付费 AfterShip 调用；优惠码预言机 | 统一限流中间件/表；tracking 加缓存与冷却 |
| Next 16 Proxy 全路径缓冲请求体 | `proxy.js:19-21` | 公开接口在解析前没有大小上限 | 在 proxy 或 route 入口限制 `Content-Length`；大 body 直接 413 |
| 退订链接把邮箱和令牌放 URL | `lib/unsubscribe.js:34-36` | 会被 GA4/Referer 带出站外 | 改用 POST 确认页或一次性短码；至少 `Referrer-Policy: no-referrer` |
| Cookie 政策与实际不符（写 Vercel Analytics，实际 GA4；Sentry 未披露） | `app/cookies/page.jsx:31-35` | 合规风险 | 更新政策；按实际脚本列出用途/保留期 |
| 同意无法撤回/修改 | `components/CookieBanner.jsx:12-17` | GDPR/UK GDPR 要求可撤回 | 增加“Cookie 设置”入口，保存后可重新打开 |
| 管理员授权只比对邮箱字符串 | `admin/auth.js:10-13` | 若邮箱未验证/账号被接管，风险 | 校验 `email_confirmed_at`，或使用服务端角色/allowlist 表（该条为 UNCERTAIN，建议加固） |

### 5.3 安全亮点（保留）

- 媒体上传：MIME 魔数、4MB 上限、命名空间白名单、随机路径、失败回滚，未允许 SVG。
- 后台鉴权：proxy 全路径清除伪造的 `x-osr-admin-email`，admin API 有中间件兜底 401，路由内再 `verifyAdmin()`。
- SQL 注入面：商品搜索 `cleanSearch` 去掉会破坏 PostgREST 语法的字符；公开搜索有参数化与字段白名单（此前审计已加固）。
- JSON-LD 有 `safeJsonLd` 转义 `</script>` 与 Unicode 行分隔符。
- `next.config.js` 有 HSTS、nosniff、frame-options、referrer-policy、permissions-policy；CSP 因内联样式/JSON-LD 暂缓，已在注释中说明。

---

## 六、SEO、内容与国际化

### 6.1 商品/目录/SEO

| 问题 | 严重度 | 位置 | 影响 | 建议 |
|---|---|---|---|---|
| `sitemap <loc>` 未转义，slug 含 `&` 会让整份 sitemap 解析失败 | P2 | `app/sitemap.js:72-74` | Google 可能整份丢弃 | 使用 XML 转义函数；slug 服务端限制字符集 |
| 商品详情页 `await searchParams` 强制动态渲染，`revalidate=60` 形同虚设 | P2 | `app/collections/[slug]/[productSlug]/page.jsx:27,179-181` | 失去 ISR 性能 | 把 `?sku=` 处理移到客户端；或改用 `generateStaticParams` + 客户端选择 |
| 搜索只检索 name/description/collection，SKU 颜色与规格搜不到 | P2 | `app/api/search/route.js:5,24-27` | 顾客搜“Oyster”找不到面料 | 建立 SKU/属性索引或服务端联合查询 |
| 系列页/相关商品把 £0 启用 SKU 当最低价 | P2 | `app/collections/[slug]/page.jsx:96-101,124` | 卡片不显示价格、排序错误 | 过滤 `price_gbp>0` 再算 min |
| 没有可售 SKU 的上架商品仍进入 sitemap/系列/搜索，Feed 却没有条目 | P2 | `app/sitemap.js:67-74` | 索引空商品页，体验/SEO 差 | 统一“可售”口径：至少一个启用且价格>0 的 SKU |
| 面料重复颜色：后台可见、前台隐藏，Feed/JSON-LD/`?sku=` 仍提交 | P2 | `lib/fabric.js:593-597` | 买家点到买不到的变体 | 在发布校验阻止重复；Feed 用同一去重口径 |
| 未映射面料颜色把供应商中文色名暴露到前台/Feed | P2 | `lib/fabric.js:479-484` | 品牌与英文站体验受损 | 未映射时用 fallback 展示名；后台提示补映射 |
| 所有商品 Care 标签都显示真丝洗护，从不使用 `care_instructions` | P2 | `app/collections/[slug]/[productSlug]/ProductClient.jsx:470-481` | 木轴/混纺商品说明错误 | 按 `care_instructions` 或材质选择文案 |
| 商品改名重定向映射吞掉数据库错误，旧 URL 变 404 | P2 | `packages/core/lib/product-redirects.js:5-11,19` | SEO 权重与旧链接丢失 | 读取失败时 fallback 到旧 slug 查询，不要静默吞错 |
| 面料系列卡展示全系列最低每米价，详情页默认颜色可能更贵且无 “From” 提示 | P2 | `components/fabric/FabricProductClient.jsx:112-114,268-271` | 价格预期不一致 | 卡片标 “From”，详情页默认选最低价颜色 |
| sitemap/OG 图片未规范化，遗留 `127.0.0.1` 会进入分享卡 | P2 | `app/sitemap.js:17-31`；`app/collections/[slug]/page.jsx:54-57` | 分享图裂 | 统一走 `normalizeMediaUrl`，限制主机 |
| Google Feed 商品查询未分页，活跃商品超 1000 会静默丢失 | P2 | `app/api/google-feed/route.js:82-85` | Merchant Center 少商品 | 用 `fetchAll` |
| 集合页全量拉活跃商品未分页，超 1000 行计数失真 | P2 | `app/collections/page.jsx:22-23` | 集合可见性错误 | 服务端分页/计数 |

### 6.2 国际化与前台壳层

- P2：本地化路由首屏导航/页脚始终英文，语言要等客户端二次请求；页脚与 Mega 菜单绕过 `localPath`，本地化页面点回英文 URL；本地化首页缺品牌故事/SilkNotes/Journal/Newsletter/Studio Tools；欢迎弹窗第 2 步起硬编码英文；Mega/移动菜单副标题不翻译且写死 `£0.40`。
- P2：市场接口返回前所有价格固定显示 GBP，随后整页跳变；建议首屏用市场 cookie/服务端汇率，或显示骨架价。
- P2：选非英语后，英文内容页的 `<html lang>` 被改成 fr/de/…；语言标注应与内容语言一致。
- P2：欢迎弹窗在大屏触控设备没有入口；本地化首页没有欢迎优惠入口。
- P3：翻译目录占位符/复数/HTML 转义的零散问题，详见附录。

### 6.3 内容与政策一致性

- P1：FAQ 退货政策与 Shipping & Returns 冲突（见 P1-16）。
- P1：Bespoke/Wholesale 表单失败无提示（见 P1-15）。
- P2：FAQ 忽略运费设置读取错误并裸 `JSON.parse` 市场配置；失败时显示默认运费或整页 500。
- P2：Bespoke “No minimum” 与 FAQ “定制色 10 米起订”矛盾。
- P2：追踪页预计送达 7–15 working days 与政策/FAQ/条款 5–14 days 不一致。
- P2：Cookie Policy 写 Vercel Analytics，实际 GA4（见 5.2）。
- P2：Journal 标准布局不解析空行分段和 `[文字](链接)`，同一 CMS 内容切换布局显示不同。
- P2：追踪结果直接显示物流内部状态码，未发货订单出现空分隔。
- 建议：把运费、退货、定制起订量、预计送达等业务规则抽成共享常量/函数，页面与邮件共用，并加测试锁定。

---

## 七、数据层、迁移与后台其他模块

### 7.1 数据库与迁移

- **优点**：商品保存/删除事务化；库存 0.1 米精度；RLS 收紧；支付/退款证据表；PII 擦除函数；迁移有 MANIFEST 顺序。
- P2：`admin_media_usage` 在 jsonb 图片列上运行时报错，媒体删除 500（`2026-11-08-admin-backoffice.sql:121-127`）。建议用 `jsonb`/`text[]` 兼容写法。
- P2：部分 SKU 负载会清空颜色/属性/图片并重新启用已停用规格（`2026-11-06-product-save-atomic.sql:242-301`）。建议对缺失字段保持原值，而不是 `coalesce(...,'默认')` + 默认 `is_active=true`。
- P2：`admin_save_product` 按提交顺序锁 SKU，可能与结账事务死锁（`242-253`）。建议统一按 `sku_id` 排序加锁（`admin_apply_stock_updates` 已这么做）。
- P2：迁移文件名排序与实际执行顺序不一致，依赖 MANIFEST 手工顺序（`2026-10-14-inventory-coupons` 必须在 `payment-reliability` 之后；`20261130074929` 与连字符文件混排）。建议全部改成时间戳前缀，或在 CI 中强制按 MANIFEST 执行并校验。
- P2：`admin_erase_customer_data` 未覆盖 `payment_notifications`/`payment_checkouts` 的 `order.notes` 自由文本；建议一并脱敏。
- UNCERTAIN：`customer_summary` 创建与权限回收不在事务中，`revoke` 未覆盖 `PUBLIC`；建议加固。

### 7.2 后台其他模块

- P2：订阅者 CSV 把已退订用户导出为 Pending（`CustomersPage.jsx:327-329`），可能被再次群发；建议导出真实状态并在发送前再次校验。
- P2：优惠码/文章/网站图片的破坏性变更没有审计日志（`admin/api/coupons.js:122-132` 等）；建议统一 `recordAdminAction`。
- P2：优惠码列表每次全量读取 coupons 与 claims 后在内存分页（`admin/api/coupons.js:82-92`）；建议服务端分页。
- P2：订单列表/装箱单明细未分页（见 4.1）。
- P2：全局搜索/通知中心模态不随路由变化关闭，Back 后遮挡新页面（`admin/shell/Tools.jsx:93-119`）。
- P2：订单角标刷新不可靠：无定时刷新，cleanup 会取消别处发起的 refresh（`admin/shell/AdminCounts.jsx:17-42`）。
- P2：付款恢复页一键重试无确认（见 4.1）。
- P3：订单打印/发货字段的零散 UX 问题，详见附录。

### 7.3 邮件与通知

- P2：退订后重新订阅时，欢迎券领取因唯一约束永久失败，`verify-email` 503（`2026-12-14-welcome-coupons.sql:41-44`）。建议 `on conflict` 更新或复用旧 claim。
- P2：联系表单限流是 check-then-send，并发可绕过 30/小时与 2/天（`app/api/contact/route.js:68-79`）。建议数据库原子计数或 advisory lock。
- P2：订阅接口只有全站 100 封/小时松上限，可向任意邮箱发信并耗尽 Resend 配额（`app/api/subscribe/route.js:72-76`）。建议按邮箱/IP 限流 + 验证码。
- P2：订单邮件金额丢失两位小数，无折扣时显示 `−£0`（`lib/email.js:157-160`）。建议统一 `money()` 格式化，折扣为 0 时不显示行。
- P2：发送前只检查退订状态，没有退信/投诉抑制与 Resend 事件回调（`app/api/admin/send-email/route.js:98-105`）。建议接入 suppression list。
- P2：邮件日志与订阅限流表没有保留期清理（`2026-09-02-email-log.sql:8-18`）。建议定期归档/删除。
- P2：CSV 公式注入（见 5.2）。

### 7.4 备份、脚本与工程化

- P1：备份表清单、manifest/restore、生产 E2E、图片清单脚本（见 2.4）。
- P2：CI 只在定时/手动跑 E2E，PR/push 没有前端回归门禁；`admin-write.spec.js` 永远跳过，商品编辑器 UI 没有自动化测试。建议本地 Supabase E2E 纳入 PR（至少商品创建/编辑/保存/删除主流程）。
- P2：商品 POST 的价格、库存、重复 SKU 校验分支没有测试；`product-save-atomic.test` 用整数库存的简化 schema；`product-save-rpc.test` 自写库存解析器，mock 与生产分叉。建议用真实迁移 + numeric 库存。
- P2：`admin-revalidation`/P0 合规测试只做源码正则匹配，无法证明行为。建议改成行为测试。
- P2：`backup --out` 允许写进 `public/` 等可公开目录（见 P1-10）。
- P2：备份/恢复只有字符串断言，没有 round-trip 测试（见 P1-9/P1-10）。
- P2：display-image-manifest 整表打进客户端，每页多加载约 122KB JS（gzip 约 21KB），且 `--apply` 会按 `is_active/is_published` 裁剪，下架/草稿重新上架后丢映射。建议只把当前页需要的映射下发，或改成服务端查询；`--apply` 不按状态裁剪。
- P2：`backfill` 脚本不加载 `.env`，直接运行在读取 Supabase 配置前崩溃。建议显式 `--env` 或文档说明。

---

## 八、性能优化清单

按“投入产出比”排序：

1. **商品编辑器 2000 SKU**（P2）：
   - dirty 追踪改为版本号/字段标记，避免每次输入 `JSON.stringify` 全部 SKU。
   - SKU 列表虚拟化或分页；矩阵已有 10000 格上限，可复用。
   - 选项/SKU 同步用 `Map` 索引，避免 O(n²) 查找。
2. **库存搜索下推数据库**（P2）：当前把整个匹配目录和全部 SKU 载入内存后再分页；改为服务端查询 + 稳定排序 + 最短 2 字符。
3. **“待完善”视图增量/物化**（P2）：避免每次全量扫描所有商品与 SKU。
4. **商品详情页恢复 ISR**（P2）：去掉 `await searchParams` 对动态渲染的强制；`?sku=` 在客户端处理。
5. **Google Feed / 集合页分页**（P2）：避免 1000 行截断与全量拉取。
6. **display-image-manifest 瘦身**（P2）：122KB JS 对每个页面都是固定成本；按页面/商品下发或改为 API。
7. **首页/本地化首屏**（P2）：市场汇率、导航/页脚语言在服务端确定，避免价格跳变和二次请求。
8. **后台列表**：商品/库存/优惠码/订单明细统一服务端分页与索引；避免 N+1 与内存分页。

---

## 九、优化路线图与验收标准

### 第 0 步：立即（半天）

1. 对生产数据库做一次完整备份，并**校验备份可恢复**（不是只看文件生成）。
2. 确认所有迁移已按 `supabase/migrations/MANIFEST.md` 执行，尤其是 `2026-12-13-admin-profit`、`20261204033631_admin_fabric_categories`、`2026-12-14-welcome-coupons`。
3. 在修复前，运营上避免两位管理员同时编辑同一商品；商品编辑器大改期间冻结“选项/规格”结构性修改。
4. 为支付失败、库存异常、备份失败、CI artifact 上传增加告警/通知。

### 第 1 批：P1（3–5 天）

按依赖顺序：

1. **支付状态机**：P1-1、P1-2、P1-3。先在 staging 用 PayPal/Stripe 沙箱回放失败、撤销、退款早到、重投；补测试。
2. **结账限流**：P1-4。先上数据库限流 RPC，再上 Turnstile；观察 429 比例与正常转化。
3. **备份/恢复**：P1-9、P1-10。先加表与 manifest 完整性，再做一次全量 round-trip；恢复脚本先在 staging 演练。
4. **PII 擦除**：P1-13（以及 P2 的 payment 自由文本）。新增迁移必须在删除客户前上线。
5. **CI 产物**：P1-11。先关闭生产 admin trace/screenshot，再迁到本地 E2E。
6. **密码重置**：P1-14。改邮件模板 + 服务端 `verifyOtp` 路由；测试跨浏览器。
7. **内容页**：P1-15、P1-16。表单错误提示 + 政策统一。
8. **图片清单脚本**：P1-12。先加 `--dry-run` 和保留旧条目，再允许 `--apply`。

**验收门槛**：以上每条都有对应自动化测试；支付类修复在沙箱回放通过；备份 round-trip 通过；删除客户后 PII 检查通过。

### 第 2 批：商品编辑器（1–2 周）

1. 选项 ↔ SKU 单一数据源 + 双向同步（P1-5）。
2. 商品保存版本控制（P1-6）。
3. 旧 `specifications` 归一化 + `saving` 复位（P1-7）。
4. 空价格行级校验（P1-8）。
5. 面料重复/空色号全量校验（P2）。
6. 重复组合、删除选项影响、选项值迁移（P2）。
7. `parseInt` 单位问题：只写严格 mm/m，英寸/码保留原属性（P2）。
8. 批量操作预览/撤销、单行删除确认（P2）。
9. 补测试：选项改名→前台加购、反向改属性、删选项、重复组合、旧 specs、并发保存 409、空价格。

**验收门槛**：商家可完成“新建面料草稿 → 完善参数 → 上架 → 改色号 → 改价 → 下架 → 复制”全流程，无需刷新或人工改库；前台所有启用 SKU 都能被选中并加购。

### 第 3 批：性能与体验（1–2 周）

1. 2000 SKU 编辑器性能（dirty 追踪、虚拟列表、矩阵）。
2. 库存搜索/待完善视图下推数据库。
3. 商品详情 ISR、Feed/集合分页、manifest 瘦身。
4. 可访问性：错误 `aria-live`、焦点管理、IME、页签键盘。
5. 后台列表分页与索引。

**验收门槛**：2000 SKU 商品打开 < 2s、输入无可感知卡顿；库存搜索单次 < 500ms；商品详情页恢复静态/ISR。

### 第 4 批：SEO、国际化与安全加固（2–4 周）

1. sitemap 转义、可售口径统一、图片 URL 规范化。
2. 本地化导航/页脚/首页/欢迎弹窗；市场汇率首屏。
3. 搜索索引（颜色/规格/翻译名）。
4. Cookie 政策与同意撤回、CSP nonce、公开接口限流、Cookie `Secure`。
5. 邮件 suppression、日志保留期、CSV 防注入。
6. 监控：支付失败率、库存预占超时、备份成功率、Webhook 重投、404/500。

---

## 十、审查范围、方法与限制

### 10.1 覆盖

- 24 个维度：商品编辑逻辑/UX、商品服务端 API、数据库/RLS、金额/利润、前台目录/SEO、结账/支付、账户/认证、后台其他模块、后台壳层/UI、国际化、邮件、平台安全、共享库、内容页、测试/工具链，外加 6 个补漏维度（切分脚本、未读迁移、查询语义、支付/退款/PII 测试、反滥用、未读前台逻辑）。
- 每个维度由独立代理完整读取分配文件（超过 2000 行分段读），再交给独立验证代理逐条回到代码核实。
- 共 49 个代理、5199 次工具调用、约 1030 万 subagent tokens。

### 10.2 基线

- `npm run lint`：0 错误，60 条 warning（主要是 `setState` in effect、`<img>` 建议）。
- `npm test`：615 项全部通过，约 49 秒。
- 工作区在审查前后保持干净，未修改任何源码。

### 10.3 限制

- 这是静态代码审查 + 单元/集成测试，**不是渗透测试，也不是生产负载测试**。
- PGlite 测试串行执行，不能证明生产并发；支付类结论建议在沙箱回放确认。
- 7 条发现被对抗验证驳回，未列入；7 条存疑（如管理员邮箱确认状态、旧 `specifications` 对象、`is_active NULL` 历史行、customer_summary 事务）在附录中标注 `UNCERTAIN`，建议加固但不要当作已确认缺陷。
- 未对线上浏览器做逐页人工走查；UI/UX 结论来自代码与组件结构，建议修复后做一次真实设备回归。
- 未审查第三方服务后台配置（PayPal/Stripe webhook 订阅、Resend 域名、Cloudflare 规则），这些需要与代码修复一起核对。

---

## 十一、P1 修复落地清单（2026-12-14）

### 11.1 已完成（代码 + 测试）

| 主题 | 主要改动 | 测试 |
|---|---|---|
| P1-1/2/3 支付状态机 | 拒付释放预占、`REVERSED` 全额冲正、Stripe 退款瞬时失败返回 503 | `paypal-refund-recovery`、`refund-webhook-mapping` |
| P1-4 结账滥用 | `checkout_rate_limits` + `consume_checkout_budget`，Stripe/PayPal 两条创建入口统一限流 | `checkout-abuse-guard` |
| P1-5 商品选项/SKU 同步 | 改名/改值/删除双向同步、自由输入值补进选项、服务端组合校验 | `product-editor-sync`、`product-save-rpc` |
| P1-6 保存并发 | `admin_save_product_versioned` 校验 `loaded_updated_at`，冲突返回 409 | `product-save-version`、`product-save-rpc` |
| P1-7 旧规格/保存卡死 | 对象/字符串 `specifications` 归一化，payload 构建移入 try | `product-editor-sync` |
| P1-8 空价格 | 启用 SKU 空价格阻止保存，0 价需确认，停用/面料空值服务端归一为 0 | `product-save-rpc` |
| P1-9/10 备份恢复 | 补齐 5 张表、键集分页、manifest 完整性/错误检查、同项目与输出目录保护 | `backup-utils`、`ops-integrity` |
| P1-11 CI/E2E | 生产巡检不再注入后台账号、不上传产物、生产 trace/screenshot 关闭 | `ops-integrity` |
| P1-12 图片清单 | 相对 storage URL 归一化、保留旧映射、`--dry-run`/`--prune` | `display-image-sources` |
| P1-13 物流 PII | 客户删除时擦除 `tracking_events.message/location`，保留状态/时间 | `gdpr-erasure-coverage` |
| P1-14 密码重置 | 新增 `/api/auth/recovery` 服务端 `verifyOtp`，页面支持 `token_hash` | `framework-compatibility`、`frontend-safety` |
| P1-15 Bespoke 表单 | `<form>`、必填/邮箱/长度、蜜罐、可见错误与焦点 | `content-policy` |
| P1-16 FAQ 退货口径 | 与 Shipping & Returns 的固定目录/定制排除/法定权利表述一致 | `content-policy` |

### 11.2 上线前必须执行

1. **数据库迁移**：按 `supabase/migrations/MANIFEST.md` 顺序执行新增的 41–43：
   - `2026-12-15-checkout-abuse-guard.sql`
   - `2026-12-15-product-save-version.sql`
   - `2026-12-15-erase-tracking-pii.sql`
2. **Supabase 后台**：Authentication → Email Templates → Reset Password 改用：
   `{{ .SiteURL }}/api/auth/recovery?token_hash={{ .TokenHash }}&type=recovery`
   否则重置链接仍走 PKCE，跨浏览器会失败。
3. **备份脚本**：首次运行 `npm run backup -- --dry-run` 确认新表可读；正式导出前检查 `--out` 只能在 `backups/` 或应用目录之外。
4. **图片清单脚本**：先跑 `--inventory`（或 `--dry-run`）核对 `stale` 数量，再决定是否 `--apply --prune`；默认 `--apply` 不再删除旧映射。

### 11.3 尚未验证

- 未部署、未应用生产迁移、未提交或推送；以上均为工作区代码变更。
- 备份键集分页和 storage 下载未对生产 Supabase 实跑，只做了纯函数/语法测试和 PGlite 迁移测试。
- 商品编辑器、Bespoke 表单、密码重置未做真实浏览器端到端回归；组件逻辑与路由已由单元测试覆盖。
- CI 的 Playwright 变更只改了配置和工作流，未实际触发 GitHub Actions。

---

## 附录

- 完整发现清单（276 条，含证据、影响、修复建议、验证结论）：[2026-12-14-code-audit-findings.md](2026-12-14-code-audit-findings.md)
- 机器可读版：[2026-12-14-code-audit-findings.json](2026-12-14-code-audit-findings.json)
- 审查过程的逐代理记录保存在本次会话的临时目录，未写入仓库。

> 建议从第 1 批开始，每完成一项就把对应发现标记为已修复，并在 staging 跑一次商品编辑 + 支付 + 备份恢复的端到端回归。需要我按这份方案直接开始改哪一批，告诉我批次即可。
