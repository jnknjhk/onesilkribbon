# One Silk Ribbon 代码审查与优化调整方案（2026-12-17）

- **审查日期**：2026-12-17
- **审查基线**：仓库 `HEAD = 1ba6fb0`（`Persist state/province on saved customer addresses`），`git status --short` 为空。
- **审查范围**：`apps/onesilkribbon` 前台、后台、API、`lib`、`components`、`packages/core`、Supabase 迁移、脚本、测试与配置；重点复核当前 HEAD 仍存在或新发现的问题，并对 2026-12-14 报告已修复的 18 条 P1 基线做去重。
- **产出性质**：本轮仅输出审计报告与调整方案，**未修改任何业务源码、数据库、迁移、构建配置或线上配置**。
- **关联基线文档**：
  - [2026-12-14-code-review-and-optimization.md](2026-12-14-code-review-and-optimization.md)
  - [2026-12-14-code-audit-findings.md](2026-12-14-code-audit-findings.md)

---

## 一、执行摘要与基线

### 1.1 基线结果

| 检查项 | 结果 | 说明 |
|---|---|---|
| `git rev-parse --short HEAD` | `1ba6fb0` | 工作区干净，无未提交改动 |
| `npm.cmd run lint`（仓库根目录） | **0 errors / 67 warnings** | 39 条 `react-hooks/set-state-in-effect`、18 条 `@next/next/no-img-element`、8 条 `Cannot access refs during render`、1 条 `react-hooks/exhaustive-deps`、1 条 `@next/next/no-location-assign-relative-destination` |
| `npm.cmd test`（`apps/onesilkribbon`） | **1192 pass / 0 fail** | Node test runner，`--test-concurrency=1` |
| 版本基线 | Next `16.4.6`、React `19.3.1`、Sentry `11.11.0` | 见 `apps/onesilkribbon/package.json:16-31`；`next.config.js:7-54` 未启用 `cacheComponents` |
| 最近一次迁移审查 | 未发现明显缺陷 | `supabase/migrations/2026-12-18-user-address-state.sql` 增加 `admin_area1` 并重定义 `save_user_address`；`app/api/user/addresses/route.js` 已校验字段类型/长度/控制字符/国家规则，GET/POST/PATCH/DELETE 使用私有缓存头 |

> 历史基线：2026-12-14 报告记录 276 条发现、18 条 P1 已落地修复。本轮不重复把已修复的历史 P1 列为待办，只列出当前 HEAD 仍可复现或新发现的问题。

### 1.2 总体结论

- **未发现新的 P0**（无直接导致线上资金损失、数据破坏或未授权访问的已确认漏洞）。
- **P1：1 项**。根布局 `await headers()` 使整站进入请求时动态渲染，页面级 `revalidate = 60` 的 ISR 预期失效，并叠加首屏/集合/本地化页面的无缓存数据库查询，属于系统级性能、成本与可用性风险。
- **P2：4 项**。包括配置 JSON 损坏导致本地化页/旧链接跳转 500、商品详情页历史 P2（`searchParams` 动态化）仍未解决、本地化页面客户端重复拉取翻译、WelcomePopup 丢失 locale/路径。
- **P3：11 项**。集中在 CSP 升级前置条件、客户端生命周期/可访问性/国际化细节、后台 React 19 渲染期 ref 写入、后台 API 校验与事务/导出边界、日志脱敏、PayPal 恢复路径 JSON 容错。

**建议优先级**：先完成并验证 P1（含一次 HEAD 的 `next build` 路由表核对），再做 P2 的数据兜底与页面缓存恢复，最后批量处理 P3 与后台质量项。

---

## 二、问题总览

| 编号 | 级别 | 主题 | 关键位置 | 状态 |
|---|---|---|---|---|
| P1-1 | P1 | 根布局 `headers()` 全局动态化，ISR 失效且无缓存查询放大 | `app/layout.jsx:6,106-121`、`app/page.jsx:13,22-80`、`app/collections/[slug]/page.jsx:17,45-124` | 当前存在 |
| P2-1 | P2 | 翻译字典/产品拆分配置 `JSON.parse` 无保护，坏数据导致 500 | `lib/translations-server.js:31-39`、`lib/localized-seo.js:18-42`、`lib/product-splits.js:26-30` | 当前存在 |
| P2-2 | P2 | 商品详情页 `searchParams` 仍强制动态渲染（历史 P2 未解决） | `app/collections/[slug]/[productSlug]/page.jsx:29,162,196,232-234` | 历史遗留，仍存在 |
| P2-3 | P2 | 本地化路由已有服务端翻译仍重复请求 `/api/translations` | `components/Language.jsx:44-46,52-91` | 当前存在 |
| P2-4 | P2 | WelcomePopup `replaceState('/')` 丢失 locale/其他查询参数 | `components/WelcomePopup.jsx:43-60` | 当前存在 |
| P3-1 | P3 | `style-src 'unsafe-inline'` 与内联 `<style>` 阻碍 CSP 从 Report-Only 升级 | `lib/csp.js:47-50`、`proxy.js:63-75,104-106`、多个组件内联样式 | 加固项 |
| P3-2 | P3 | 购物车抽屉 aria-label 硬编码英文 | `components/CartDrawer.jsx:95,212,214,218` | 当前存在 |
| P3-3 | P3 | Footer 渲染期取当前年份，跨年水合边界不一致 | `components/Footer.jsx:66` | 当前存在 |
| P3-4 | P3 | Navbar `handleMegaBlur` 定时器未在卸载/重复事件时清理 | `components/Navbar.jsx:209-220` | 当前存在 |
| P3-5 | P3 | Buy Now 设置 `buyingNow=true` 后导航失败/被中断不恢复 | `app/collections/[slug]/[productSlug]/ProductClient.jsx:90,250-258,419,426` | 当前存在 |
| P3-6 | P3 | 后台渲染期读写 ref、Toast 定时器未清理等 React 19 lint 告警 | `admin/pages/content/JournalEditor.jsx:82-85`、`admin/pages/settings/SettingsPage.jsx:56,69,75,94`、`admin/pages/products/ProductSkuTable.jsx:88-89`、`admin/pages/products/ProductEditor.jsx:69-70,507`、`admin/ui/index.jsx:286-287,448-462`、`admin/lib/api.js:18-20` | 当前存在 |
| P3-7 | P3 | 后台 journal/site-images 写入缺少字段类型、长度与 URL 校验 | `admin/api/journal.js:66-80,87-92`、`admin/api/site-images.js:27-31,46-50` | 当前存在 |
| P3-8 | P3 | 布种排序逐条更新且非事务，失败会留下半排序状态 | `admin/api/fabric-types.js:136-159` | 当前存在 |
| P3-9 | P3 | 订阅者 `all=1` 全量 `fetchAll` 合并返回，无上限/流式导出 | `admin/api/subscribers.js:26-46,70-72` | 当前存在 |
| P3-10 | P3 | 删除客户日志记录管理员邮箱 | `admin/api/customers.js:43` | 当前存在 |
| P3-11 | P3 | PayPal 恢复路径 `parse()` 对损坏 session JSON 无兜底 | `lib/paypal-payment.js:5,176-177,192,262` | 当前存在 |

合计：**P0 0 项、P1 1 项、P2 4 项、P3 11 项**。

---

## 三、P1（立即处理）

### P1-1 根布局 `headers()` 导致全站动态渲染，ISR 失效并放大数据库查询

**位置**

- `apps/onesilkribbon/app/layout.jsx:6,106-121`：根布局 `const requestHeaders = await headers()`，读取 `x-osr-lang`/`x-nonce`，并调用 `localizedChromeEntries(lang)`。
- `apps/onesilkribbon/app/page.jsx:13,22-80`：`revalidate = 60`；`readActiveHomepageProducts()` 分页读取全部 active 商品，`readActivePriceSkus()` 再按 80 个商品一批读取 active SKU；均无 `unstable_cache`。
- `apps/onesilkribbon/app/collections/[slug]/page.jsx:17,45-124`：`revalidate = 60`；`getActiveProducts`/`getCollectionSnapshot` 只用 React `cache()`（同请求内共享），每次请求仍查询全系列商品和分批 SKU。
- `apps/onesilkribbon/app/[lang]/page.jsx:6-14`、`apps/onesilkribbon/app/[lang]/collections/[slug]/page.jsx:9-29`：本地化首页/系列页声明 `revalidate = 60`，但直接调用 `localizedPage`/`localizedMetadata`。
- `apps/onesilkribbon/lib/localized-seo.js:11-33`：`localizedDictionary` 仅用 React `cache`（单请求 memo），内部 `dictionary(lang)` 查询 `settings`，`publicEntries()` 对 `name:`/`description:` 翻译键再分批查询 active `products`；`localizedChromeEntries` 虽捕获异常，但 `localizedPage`/`localizedMetadata`（`:18-42`）无兜底。
- `apps/onesilkribbon/lib/translations-server.js:35-39,88-99`：`dictionary()` 查询 `settings`；`publicEntries()` 每 80 个 id 查询一次 `products`。
- `apps/onesilkribbon/next.config.js:7-54`：当前未启用 Cache Components；`apps/onesilkribbon/package.json:23` 为 Next `16.4.6`。

**证据与影响**

1. `headers()` 是 Next.js 的 Request-time API。根布局处于所有页面路由树的上层，在未启用 Cache Components 的当前配置下，调用它会让依赖该根布局的页面进入动态渲染；页面内的 `revalidate = 60` 无法按传统 ISR 模式得到复用。
2. 进入动态渲染后，以下原本希望每 60 秒复用的查询变成按请求执行：
   - 英文首页每次请求全量分页查 active 商品 + 分批查 active SKU（`app/page.jsx:22-80`）；
   - 集合页每次请求查该系列商品 + 分批查 SKU（`app/collections/[slug]/page.jsx:45-124`）；
   - 本地化页面额外在根布局/页面中查翻译 `settings`；若字典包含商品名称/描述覆盖，还会按批查 active `products`（`lib/translations-server.js:88-99`）。
3. 商品详情页自身部分数据已用 `unstable_cache`（`app/collections/[slug]/[productSlug]/page.jsx:39-78,109-151`），但这不能抵消首页、系列页和根布局本地化查询的放大；流量上来后会表现为 Supabase 查询量、TTFB 和成本随 PV 线性增长，并削弱大促/爬虫流量下的可用性。
4. 影响面覆盖公开可缓存的店面页面和 SEO 入口，优先级高于普通样式/告警项。

**具体改法**

1. **把请求时依赖移出根布局**：根布局只保留不读取 `headers()` 的静态壳层。`lang` 优先从路由段 `params.lang`/嵌套 layout 获取；将本地化 chrome 的加载放到 `[lang]` 路由段的 layout/页面，或让 `LanguageProvider` 先以静态默认值水合后在客户端按需补全。不要为了语言/ CSP nonce 让根布局成为整站动态入口。
2. **拆分 CSP nonce 与静态壳层**：根布局不再读取 `x-nonce`；JSON-LD 可改为静态内容哈希允许（如对固定 `organizationSchema` 计算 `sha256-`）或在需要的动态路由内单独处理 nonce。CSP 当前仍是 Report-Only，可先以动态 violation 报告评估静态页面策略，再决定是否用 hash/路由级动态；不要继续用根布局 `headers()` 作为 per-request nonce 的默认实现。
3. **为公开目录读取加跨请求缓存**：
   - 给 `readActiveHomepageProducts`、`readActivePriceSkus`、`getActiveProducts`、`getCollectionSnapshot`、首页/集合页其他公共查询（`site_images`、journal、shipping settings 的静态部分）套 `unstable_cache`（或统一封装 `cachedCatalog`），设置 `revalidate: 60` 和明确 tag（可复用/扩展 `PRODUCT_DETAIL_CACHE_TAG` 与商品、目录、翻译写入后的 `revalidateTag`）。
   - 翻译字典与 `publicEntries` 结果增加跨请求缓存，并在翻译保存接口中触发 tag 失效；`localizedChromeEntries` 的容错逻辑保留。
   - 运费设置在结账/购物车需要实时性时继续走现有动态 `/api/settings`（`app/api/settings/route.js:12-16` 明确 `force-dynamic`/`force-no-store`），不要为了缓存把实时运费错误缓存。
4. **缓存失效验收**：后台保存商品/系列/翻译后，前台下一次请求能看到更新，或在 60 秒 TTL 内更新；不要仅在客户端加 `stale-while-revalidate` 掩盖数据过期。

**验收标准**

- 在干净环境执行 `next build --webpack`，构建输出路由表中 `/`、`/[lang]`、`/collections/[slug]`、`/[lang]/collections/[slug]` 为静态/ISR（非 `ƒ` 动态）或至少不再因根布局 `headers()` 全部动态；商品详情页在完成 P2-2 后同样恢复静态/ISR。**本项待构建验证**。
- 生产模式连续请求同一缓存页面（TTL 内）时，Supabase 日志不出现对应目录/翻译查询；达到 60 秒 TTL 或后台修改触发 tag 后才重新查库。
- `/zh`、`/de/collections/...` 等本地化页面的导航、页脚、标题/文案语言在首屏和客户端水合后一致；无 React hydration 警告。
- CSP 仍以 Report-Only 输出且页面无脚本错误；若已有违规上报，确认静态化后违规不增加，再进入 enforced CSP 的后续计划。
- 对比改造前后同流量的 p95 TTFB、Supabase 查询数/分钟和缓存命中率，确认动态渲染放大消失。

> 未完成 `next build` 前，本项“路由为动态”的结论基于源码与 Next 16 请求时 API 语义；构建验证列入第八章。

---

## 四、P2（下一迭代优先）

### P2-1 翻译字典与产品拆分 `JSON.parse` 无保护，坏数据可把页面打成 500

**位置**

- `apps/onesilkribbon/lib/translations-server.js:31-39`：`dictionary(lang)` 在 `:37` 直接 `JSON.parse(data.value)`，无 try/catch、无结构校验。
- `apps/onesilkribbon/lib/localized-seo.js:11-22,35-42`：`localizedPage`/`localizedMetadata` 无兜底（仅 `localizedChromeEntries` 在 `:24-33` 有 catch）。
- `apps/onesilkribbon/app/[lang]/page.jsx:6-14`、`apps/onesilkribbon/app/[lang]/collections/[slug]/page.jsx:9-29`：直接 `await localizedPage`/`localizedMetadata`，异常会传播为页面/元数据 500。
- 对照：`apps/onesilkribbon/app/api/translations/route.js:9-12` 已有 try/catch 返回 503，说明 API 已考虑该故障，但页面路径未同步。
- `apps/onesilkribbon/lib/product-splits.js:26-30`：`readProductSplit()` 在 `:29` 直接 `JSON.parse(data.value)`，无保护。
- 受影响调用链：`lib/fine-silk-ribbons.js:7-8`、`lib/product-splits.js:48-51`、`app/collections/[slug]/[productSlug]/page.jsx:239-250`、`app/products/[slug]/page.jsx:19-41`。商品主页面 family 请求在 `app/collections/[slug]/[productSlug]/page.jsx:262-275` 已 `.catch` 降级，但 legacy redirect 路径（`:240-246`）仍会抛错。

**证据与影响**

- `settings` 表中的 `store_translations_v1_<lang>`、`fine_silk_ribbon_colours`、`wooden_spool_sizes` 由后台/迁移写入；一旦值被截断、手工修改或写入非 JSON 文本，`JSON.parse` 抛出的 `SyntaxError` 会直接穿过 Server Component 渲染，导致所有对应本地化路由或旧商品链接返回 500，而不是降级到默认文案/安全 404 或返回可诊断错误。
- `translations-server.js` 的 `dictionary()` 被 `localizedPage`、`localizedMetadata`、`translationEditor` 等共用，影响面是整组语言页面，而不仅是某个小组件。
- 当前 `localizedChromeEntries` 已 catch，只保护了根布局 chrome，保护范围不足以覆盖 `localizedPage`/`localizedMetadata`。

**具体改法**

1. 新增统一解析助手（例如 `safeParseJsonObject(value, label)`）：校验 `typeof value === 'string'`、`JSON.parse` try/catch、结果为 plain object；失败时记录 `console.error`（只记录 setting key/语言/错误类型，不打印完整翻译内容），返回 `null` 或带 `invalid` 标记的结果。
2. `dictionary(lang)` 对非法 JSON 降级为 `{ revision: null, overrides: {} }`，仍返回内置 `defaults`，让本地化页面能渲染默认文案；若产品要求 `/api/translations` 继续返回 503，可在 route 层显式检查 `invalid` 标记并返回 503，页面层则走兜底。
3. `readProductSplit` 对非法 JSON/非法结构（例如缺少 `family[split.members]`）记录告警并返回 `null`；两个 legacy 跳转路径（`app/products/[slug]/page.jsx` 与商品详情页 redirect 分支）在 `null` 时继续现有 `notFound()`/集合页落点，避免裸 `SyntaxError`。若希望配置错误显式暴露，可抛出带 `code` 的错误并在 legacy 入口转为 404/503 与告警，但不要穿透 React 渲染栈。
4. 保留数据库错误与 JSON 损坏的区别：数据库不可用可以继续按现有错误处理返回 5xx；解析失败属于数据损坏，应至少有可读日志和受控降级。

**验收标准**

- 新增测试：将 `store_translations_v1_zh` 设为 `{bad json`、`null`、数组/字符串，请求 `/zh` 首页与 `/zh/collections/...` 返回 200 且使用默认文案/兜底，metadata 不 500；`/api/translations?lang=zh` 按约定返回默认或 503；日志包含语言与错误类型但不泄漏完整字典。
- 将 `fine_silk_ribbon_colours`/`wooden_spool_sizes` 设为损坏 JSON，访问 `/products/2mm-mulberry-silk-ribbon`、`/products/artisan-wooden-spools` 及对应 legacy 集合链接不再 500，而是得到预期跳转或 404。
- 合法 JSON、缺失 `data`（`data === null`）行为保持不变；商品详情主路径的 `.catch` 降级测试继续通过。

---

### P2-2 商品详情页仍 `await searchParams`，`revalidate = 60` 继续失效（历史 P2 未解决）

**位置**

- `apps/onesilkribbon/app/collections/[slug]/[productSlug]/page.jsx:29`：`export const revalidate = 60`。
- 同文件 `:162` 的 `generateMetadata({ params, searchParams })` 在 `:196` `await searchParams` 取 `sku`；`:232-234` 的 `ProductPage` 再次 `await searchParams`；`:276-281` 用 `query?.sku` 决定初始规格。
- 历史依据：`audits/2026-12-14-code-review-and-optimization.md:421` 已把该问题列为 P2；本轮代码仍存在。
- 同类：`apps/onesilkribbon/app/products/[slug]/page.jsx:8,19-21` 的旧商品跳转路由也读取 `searchParams`（该路由主要做旧链接跳转，流量低，可作为独立动态入口保留）。

**证据与影响**

- `searchParams` 是请求时数据；在 `generateMetadata` 与页面组件中读取会让该商品路由进入动态渲染，`revalidate = 60` 无法让商品页静态复用。即使 `getProduct`/`getProductSkus`/`getSettings`/相关商品已使用 `unstable_cache`，每个请求仍要执行路由渲染、参数解析、元数据生成和页面数据拼装，且 `?sku=` 的任意查询串都会成为不同动态请求；去掉 P1 的根布局动态化后，这一项仍会单独拖住商品页 ISR。
- `generateMetadata` 和页面都读取 `searchParams`，虽然 React `cache()` 共享了部分 `getProduct`/`getProductSkus` 调用，但动态渲染本身没有被消除。

**具体改法**

1. 移除页面与 `generateMetadata` 对 `searchParams` 的读取；服务端默认使用 `selectInitialSku(orderedSkus, '')` / `initialFabricSku(..., '')` 渲染默认规格，封面图和 metadata 使用商品默认图（canonical 仍为商品规范 URL）。
2. 将 `?sku=` 选择迁移到客户端：在 `ProductClient` 挂载后通过 `window.location.search` 的 `URLSearchParams`（放在 `useEffect` 内，避免静态预渲染时 `useSearchParams` 触发 Suspense/CSR bailout；若用 `useSearchParams` 则需放在合适的 `<Suspense>` 边界内）解析 `sku`，匹配 `initialSkus` 后调用现有选择逻辑更新 `selectedAttrs`/图片，保持 URL 可分享并避免整页刷新。
3. 需要保留 `?sku=` 的 legacy 重定向（`FINE_SILK_SOURCE_SLUG`/`WOOD_SPOOL_SPLIT`）继续放在 `/products/[slug]` 这个专用跳转路由或 proxy/独立动态入口处理；商品详情页只处理商品不存在/改 slug/系列不匹配的重定向，不再读查询参数。
4. 检查 `ProductClient` 的 `key`（`page.jsx:445-455` 按 `initialSku?.id` 生成）：改用默认/选择后的稳定 key，或显式在 effect 中同步选择状态，避免客户端选中后因父级 key 变化重建组件。

**验收标准**

- `next build` 路由表中 `/collections/[slug]/[productSlug]` 恢复静态/ISR（或预渲染 + TTL），带任意 `?sku=` 的请求命中同一缓存页面，不再因查询串触发全页动态渲染。**待构建验证**。
- 访问 `/collections/<collection>/<slug>?sku=<id>` 首屏显示默认规格后客户端正确切到指定规格，无整页刷新、无 hydration mismatch；无 `sku` 或非法 `sku` 保持默认规格。
- `generateMetadata` 输出的 canonical/OG/Twitter 元数据稳定且不因 `sku` 参数改变 canonical；legacy 旧链接仍 301 到正确商品（保留可解析的规格选择）。
- 历史 P2 项可在报告中标记为“已处理”；回归测试覆盖带 `?sku=` 的静态页面客户端初始化。

---

### P2-3 本地化路由已有服务端翻译仍重复请求 `/api/translations` 并触发二次渲染

**位置**

- `apps/onesilkribbon/components/Language.jsx:24-46`：`hasServerEntries` 判断 `initialLang`/`initialEntries`。
- 同文件 `:52-91` 的 effect：`code = route || ...`；在 `:67-77` 仅因 `code !== 'en'` 就执行 `fetch('/api/translations?lang=' + code, { cache: 'no-store' })`，成功后 `setLoaded` 合并 `initialEntries`。
- `:91` 的依赖数组包含 `initialEntries`（对象引用）；路由刷新/父级重渲染带来新对象时可能重复触发 effect。
- `:161` Retry 使用 `window.location.reload()`。

**证据与影响**

- 在 `/zh`、`/zh/collections/...` 等本地化路径，服务端根布局/页面已经传入 `initialEntries` 并完成首屏翻译渲染，但客户端 mount 后仍发起一次完整的 `/api/translations`（服务端会再次查 `settings` + `publicEntries`），再 `setLoaded` 合并、触发 Provider 子树重渲染。每个本地化页面首访都多一次 API 往返和数据库查询，与 P1 的动态化叠加后进一步加重负载。
- 依赖数组中的 `initialEntries` 是对象，若服务端 payload 在刷新/导航时产生新引用，也会导致额外请求；且失败时虽能保留旧翻译，但网络面板和日志中会持续出现冗余失败请求。

**具体改法**

1. 在 effect 开始时判断：当 `route && hasServerEntries && route === initialLang`（且 `initialEntries` 包含所需键或已有非空 entries）时，直接使用服务端 entries，不发起 fetch；只有客户端切换语言、进入没有服务端 entries 的路径、或显式重试时才请求。
2. 将 `initialLang`/`initialEntries` 作为初始状态参数（用 ref 保存最新初始值，或在语言切换/路由变化时单独处理），不要把易变对象 `initialEntries` 直接放进 effect 依赖数组；把 `loaded` 初始化与后续语言切换拆成清晰的 effect。
3. Retry 改为重新触发一次翻译加载（或带版本号/重试计数），避免整页 `window.location.reload()` 丢失 SPA 状态；若保留 reload，至少明确仅作为最后兜底。

**验收标准**

- 打开 `/zh` 或 `/zh/collections/fine-silk-ribbons` 首屏，Network 面板不出现 `/api/translations?lang=zh` 请求，翻译文案正确，无额外 `setLoaded` 导致的闪烁/重渲染（可用 React Profiler/测试断言 fetch 次数为 0）。
- 从英文页通过 `LanguageSelect` 切到 `/zh` 或未预加载语言的路径时，仍按需请求 `/api/translations` 并正确更新文案；请求失败保留英文 fallback 与重试入口。
- `initialEntries` 引用变化不会引发重复请求；现有语言切换/不透传英文静态页的测试继续通过。

---

### P2-4 WelcomePopup 使用 `replaceState('/')` 丢失 locale 与其他查询参数

**位置**

- `apps/onesilkribbon/components/WelcomePopup.jsx:43-60`：`verified === 'success'` (`:47`)、`already` (`:51`)、`expired` (`:55`)、`invalid`/`error` (`:59`) 均执行 `window.history.replaceState({}, '', '/')`。
- 对照：同文件 `:39` 对 promo 分支已正确保留 `window.location.pathname + window.location.search`，但仍未保留 hash。

**证据与影响**

- 用户从本地化路径或带 UTM 的链接进入并携带 `?verified=...&code=...` 时，URL 被强制改为站点根 `/`：
  - `/zh?verified=success&code=...` 会被改成 `/`，丢失 `/zh` 本地化前缀；用户刷新或分享链接后回到英文首页。
  - 其他查询参数（营销 UTM、跳转参数）和 hash 被清除；`replaceState` 只改浏览器地址而不更新 Next 路由状态，当前页 `pathname` 与地址栏可能不一致，后续导航/刷新行为不一致。
- 这类 URL 是邮件验证/优惠码提示入口，真实用户会从邮件客户端直接落到带参数链接。

**具体改法**

- 统一用当前 URL 删除仅与弹窗相关的参数：
  ```js
  const url = new URL(window.location.href)
  url.searchParams.delete('verified')
  url.searchParams.delete('code')
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  ```
- 保留 `window.history.state` 而非 `{}`；`promo` 分支（`:39`）同样保留 `hash`。若希望保留 `code` 以便后续显示，可只删除 `verified`，或按产品定义清理；关键是不要硬编码 `/`。

**验收标准**

- 对 `/zh?verified=success&code=WELCOME-...`、`/de/collections/fine-silk-ribbons?verified=already&utm_source=x`、`/?verified=invalid` 做组件/浏览器测试：清理后路径、locale 和无关参数/ hash 保留，仅移除目标参数；刷新后仍停留在原 locale 页面。
- 弹窗关闭/成功步骤、焦点陷阱、自动显示/7 天抑制逻辑不受影响。

---

## 五、P3（加固、体验与后台质量）

### P3-1 CSP 从 Report-Only 升级前需处理 `style-src 'unsafe-inline'`

**位置与现状**

- `apps/onesilkribbon/lib/csp.js:1-5` 明确当前输出 `Content-Security-Policy-Report-Only`；`:47-50` 为 `script-src 'self' 'nonce-...' 'strict-dynamic'`，但 `style-src 'self' 'unsafe-inline'`。
- `apps/onesilkribbon/proxy.js:63-75,104-106` 每页面请求生成 nonce/CSP 并转发。
- 内联样式来源包括：`app/collections/[slug]/[productSlug]/ProductClient.jsx:587`、`components/CartDrawer.jsx:155-174`、`components/WelcomePopup.jsx:307-350`、`components/CookieBanner.jsx:90`、`components/PolicyPage.jsx:8`、`admin/shell/AdminShell.jsx:111`，以及大量 React `style={{...}}` 属性。
- 商品 HTML 已经过 `sanitize-html`（`lib/product-content.js:3-10`），因此这不是已确认的 XSS 漏洞，而是 CSP 升级阻碍。

**影响**

- `style-src` 允许 `unsafe-inline` 会削弱 CSS 注入防护；在存在任意 HTML 注入/错误拼接时，攻击者可作为样式注入的辅助面。当前 Report-Only 属有意设计（见 `lib/csp.js:2-5`），不应误报为“CSP 失效”，但长期应走向 enforced。

**具体改法**

1. 将静态 `<style dangerouslySetInnerHTML>` 迁入 CSS Module/全局样式表；React 内联 style 属性若短期保留，可在策略中拆分 `style-src-elem 'self' 'nonce-...'` 与 `style-src-attr 'unsafe-inline'`，先收紧样式元素来源。
2. 在 staging 开启 Report-Only 违规收集，确认移除 `unsafe-inline` 后没有遗漏；随后把响应头从 `Content-Security-Policy-Report-Only` 切到 enforced（需同步验证 Next 脚本 nonce、支付 iframe（PayPal）、GA/Sentry connect-src 白名单和 `form-action`）。

**验收标准**

- staging 中 `/`、商品页、购物车抽屉、Cookie 横幅、欢迎弹窗、后台页 Report-Only 无 `style-src-elem` 违规；enforced 模式下无 CSP 阻断、无支付/PayPal iframe 或分析脚本错误。
- 可回滚为 Report-Only 的开关和上线步骤文档化。

---

### P3-2 购物车抽屉 aria-label 硬编码英文

**位置**

- `apps/onesilkribbon/components/CartDrawer.jsx:95`：`aria-label="Close basket"`。
- 同文件 `:212` `Decrease quantity of ${...}`、`:214` `Increase quantity of ${...}`、`:218` `Remove ${...} from basket`。同文件已有 `useLanguage`/`T`/`t()` 体系（`:2,48` 等）。

**影响**

- 本地化界面中的屏幕阅读器用户听到英文按钮名称，德语/中文/法语等无障碍体验不一致；与站内翻译体系脱节，翻译词条更新后也无法同步。

**具体改法**

- 使用 `t('Close basket')`、`t('Decrease quantity of {name}', { name: ... })` 等翻译键，补齐 `lib/languages.js`/`translation-catalog` 的默认文案与测试；`aria-label` 中的商品名继续用 `storefrontCopy`/`ProductName` 的一致显示名。

**验收标准**

- `/zh` 等本地化路由下 4 个按钮 `aria-label` 来自当前语言词条（无硬编码英文）；英文回落与现有可访问性测试通过。

---

### P3-3 Footer 渲染期取当前年份，跨年水合边界可能不一致

**位置**

- `apps/onesilkribbon/components/Footer.jsx:66`：`<T values={{ year: new Date().getFullYear() }}>{'© {year} ...'}</T>`。

**影响**

- Footer 是 `'use client'` 组件但由服务端预渲染；服务器时区（通常 UTC）与客户端本地时区在跨年瞬间可能得到不同年份，触发 hydration mismatch；静态/ISR 页面还会缓存渲染时年份，若恰在年末生成，年初可能短暂显示旧年份。

**具体改法**

- 在服务端 `StorefrontFooter`/页面层计算年份并通过 prop 传入 Footer，使其在 SSR 输出确定；或在客户端 `useEffect` 挂载后再更新年份以时间边界为准（首帧占位与 SSR 一致）。若页面静态化，依赖 `revalidate` 在年初刷新即可。

**验收标准**

- 模拟服务端 UTC 为 12 月 31 日 23:59、客户端时区为次年 1 月 1 日的渲染测试无 hydration warning；页面重验证后年份正确，且文案翻译占位符不变。

---

### P3-4 Navbar `handleMegaBlur` 定时器未清理，可能卸载后更新状态

**位置**

- `apps/onesilkribbon/components/Navbar.jsx:209-220`：`window.setTimeout(() => { ... setShopOpen(false) }, 0)` 未保存定时器 id，也不在组件卸载或下一次 blur 时清理。

**影响**

- 用户在 0ms 延迟内路由跳转/关闭菜单/组件卸载时，定时器仍可能执行；快速连续 blur 会累积多个定时器；极端情况下对已卸载组件调用 `setShopOpen` 或基于过期 refs 关闭重新打开的状态。

**具体改法**

- 使用 `useRef` 保存 timer id；每次调度前 `clearTimeout`，并在 `useEffect` 卸载清理函数中清除；或改为在 `useEffect` 中监听 focus/blur 变化，统一清理。

**验收标准**

- 快速连续触发 blur/聚焦、卸载时无残留定时器/状态更新警告；菜单 Escape、焦点返回和点击外部关闭行为保持不变。

---

### P3-5 Buy Now 导航失败/被中断后 `buyingNow` 不会恢复

**位置**

- `apps/onesilkribbon/app/collections/[slug]/[productSlug]/ProductClient.jsx:90` 状态 `buyingNow`；`:250-258` 设置 `setBuyingNow(true)` 后调用 `router.push('/checkout')`；`:419,426` 按钮在 `buyingNow` 为真时 disabled 并显示 `Redirecting…`。

**影响**

- 正常导航到结账页时组件卸载，状态无关紧要；但若路由跳转被中断、失败、用户在同一页面取消导航，或客户端异常导致组件仍挂载，按钮会保持禁用并永远显示“Redirecting…”，用户无法再次点击 Buy Now（购物车中虽已加入商品，但按钮状态卡死），直到刷新整个页面。

**具体改法**

- 增加恢复机制：导航后在短超时内检测 `usePathname()` 是否仍为当前商品路径，若未变化则 `setBuyingNow(false)`；或在 `router.push` 外使用 try/catch/finally（注意 `router.push` 不返回 Promise），结合 `visibilitychange`/`pageshow` 重置；同时保留防连点 guard。也可把 Buy Now 改为先写入购物车再展示指向 `/checkout` 的 `<Link>`，减少手动状态机。

**验收标准**

- 模拟 `router.push` 失败/被拦截/超时后按钮在限定时间内恢复可用且可再次点击；正常路径跳转到 `/checkout` 且只加购一次；快速双击不会重复加购。

---

### P3-6 后台渲染期读写 ref、Toast 定时器等 React 19 lint 告警

**位置**

- `admin/pages/content/JournalEditor.jsx:82-85`：渲染期读取 `baseline.current` 计算 `dirty`；`baseline.current` 又在 `:122,132` 更新。
- `admin/pages/settings/SettingsPage.jsx:56,69,75,94`：渲染期读取 `baseline.current`，effect/保存时写入。
- `admin/pages/products/ProductSkuTable.jsx:88-89`：渲染期直接写 `latest.current`；并在 `:90-98,174-175` 的 callback 中读取。
- `admin/pages/products/ProductEditor.jsx:69-70`：`const fabricTypes = fabricTypeData?.types || []` 每次渲染生成新数组，作为 `:507` `useMemo` 依赖导致每次重算 `presentation`。
- `admin/ui/index.jsx:286-287`：`Modal` 渲染期写 `onCloseRef.current`；`:448-462` `ToastProvider` 渲染期初始化/写入 `api.current` 并把可变 ref 对象作为 context value，`:454` 的 `setTimeout` 未在卸载时清理。
- `admin/lib/api.js:18-20`：401 时 `window.location.href = '/admin-login'`，触发 `no-location-assign-relative-destination`，并可能丢失当前后台路径/错误提示上下文。

**影响**

- React 19 并发渲染下渲染期写 ref 可能读到不一致的中间值；Toast 定时器在 Provider 卸载后仍触发 `setItems`，造成泄漏/多余更新；`ProductEditor` 因新数组依赖导致编辑时重复计算展示数据；这些是当前 67 条 lint 告警中最值得先清理的运行时风险（`no-img-element` 与其余 `set-state-in-effect` 多为性能/规范提示，可分批处理）。

**具体改法**

- dirty baseline 改为 state（如 `baselineSnapshot`）或 `useSyncExternalStore`，避免渲染期读可变 ref；`onCloseRef`/`latest.current` 改在 `useEffect` 或 `useEffectEvent`/callback ref 中更新。
- `ToastProvider` 用 `useMemo`/`useCallback` 创建稳定 context API；定时器 id 集合存 ref，卸载时全部 `clearTimeout`，并在 effect 清理时清空集合。
- `fabricTypes` 使用模块级 `EMPTY_LIST` 或 `useMemo(() => fabricTypeData?.types || [], [fabricTypeData])`。
- 401 跳转改为 `window.location.assign('/admin-login')`，并考虑保留安全的返回路径/用路由跳转，避免 `api.js` 在已卸载组件上继续抛出未处理错误。

**验收标准**

- 目标文件对应 lint 规则清零或明确按规则豁免；React 测试中卸载 ToastProvider 后推进 fake timers 不再产生状态更新；ProductEditor 单次输入不因 `fabricTypes` 新引用重复执行 `presentation`；Modal 关闭回调更新后仍能正确响应 Esc/蒙层点击。

---

### P3-7 后台 journal / site-images 写入缺少字段类型、长度与 URL 校验

**位置**

- `admin/api/journal.js:66-80,87-92`：`await req.json()` 后直接 `postRow(post)`，访问 `post.title`/`post.slug`/`post.category` 等；`post` 为 `null`/字符串或字段类型错误时会抛异常由 `:132-134` 统一转成服务器错误，而非明确的 400；无长度、slug 格式、`sections` 结构校验。
- `admin/api/site-images.js:27-31,46-50`：`POST` 只检查 `!key || !url`，`DELETE` 只检查 `!key`；未校验类型、长度、控制字符、URL 协议/来源，也未限制可写 key 集合（或至少长度/格式）。

**影响**

- 管理员/脚本传入异常 payload 时得到 500/数据库约束错误而非可操作的 400，容易留下半有效数据或错误告警；`site_images` 写入任意 URL 可能污染前台图片位置、引入混合内容/追踪 URL，超大字段还会触发数据库限制。

**具体改法**

- journal：校验 body 为 plain object、`action` 为枚举值、`post` 为 plain object；校验 `title/slug/category/excerpt/cover_image/read_time` 为字符串并限制长度，`slug` 符合站内 slug 规则，`sections` 为数组且逐项校验类型/字段；`update/delete` 校验 `id` 格式；非法输入统一 400。
- site-images：校验 `key` 允许字符/长度（并与前台实际使用的 key 集合或命名规则对齐）；`url` 使用与媒体库一致的校验（站内 `/storage/`/`/images/` 路径或允许的 https 来源，拒绝控制字符、`javascript:`、超长值）；`DELETE` 同样校验 key 类型/格式。

**验收标准**

- 对 `null`、数组、错误类型、超长字符串、非法 slug、非法 URL 的 API 测试均返回 400 而非 500，数据库无写入；合法旧请求格式兼容；审计日志仅在成功后记录且不记录敏感完整内容。

---

### P3-8 布种排序逐条更新且非事务，失败会留下半排序状态

**位置**

- `admin/api/fabric-types.js:136-159`：`reorder` 校验 `ids` 后，`:145-151` 循环逐条 `update({ position: (index + 1) * 10 })`；任一条失败立即 `return errorResponse`，但前面已执行的更新不会回滚。

**影响**

- 数据库瞬时错误/并发编辑时，布种顺序只更新一半，前台“按布种”筛选/导航顺序与后台显示不一致，且需要人工重排；`position` 中间状态也可能出现重复值。

**具体改法**

- 新增数据库 RPC（如 `admin_reorder_fabric_types(p_ids uuid[])`）在单个事务中校验集合、一次更新所有 `position`/`updated_at`，返回受影响行数；路由调用 RPC 并只在成功后 `recordAdminAction`/`revalidateCatalog`。若暂不新增迁移，至少使用数据库事务性 SQL 函数替换逐条 update，避免裸循环。

**验收标准**

- 模拟第 N 次更新失败时整个排序回滚，数据库位置与调用前一致；并发 reorder 返回明确冲突/最新顺序；合法排序后前台顺序与后台一致，测试覆盖失败回滚和重复 id。

---

### P3-9 订阅者 `all=1` 全量读取并合并返回，无上限与流式导出

**位置**

- `admin/api/subscribers.js:26-46,70-72`：`all=1` 时无条件对 `subscribers` 和 `newsletter_subscribers` 执行 `fetchAll`，在内存中合并/去重/排序后 `Response.json({ subscribers: visible, total: visible.length, totalPages: 1 })`；`fetchAll` 无总行数上限。

**影响**

- 订阅者数量增长后，导出请求会拉取两张表全部行、构造大数组并一次性 JSON 序列化，响应体、内存和耗时随行数增长，可能触发函数超时/内存限制或被误用为放大请求；同时前端拿到全量 JSON 后再转 CSV 也浪费带宽。

**具体改法**

- 为 `all=1` 设置最大导出行数/时间预算，超限返回明确错误并提示分批/筛选；更好的做法是新增专用导出接口，服务端按 id/时间游标分页读取并流式输出 CSV（逐批查询，不在内存中合并全部历史数据），并只保留必要列；普通列表查询增加可配置硬上限与审计。

**验收标准**

- 大数据集（如 10 万订阅者，测试/预发）导出在限定时间/内存内完成或被上限明确拒绝，不返回半截 CSV；流式导出正确转义逗号/引号/换行，去重与旧表合并语义保持一致；普通列表分页不变。

---

### P3-10 删除客户日志输出管理员邮箱

**位置**

- `admin/api/customers.js:43`：`console.log('[admin-customers] 已删除客户', { by: admin.email, ...result.done })`。相关 `admin/api/customer-erase.js` 本身未发现 `console.log`；`admin/lib/audit.js:13-26` 已将审计写入 `admin_audit_log`。

**影响**

- 管理员邮箱进入应用日志/平台日志，扩大 PII 暴露面并延长日志保留周期；已有审计表记录操作者与操作摘要，控制台日志重复输出没有必要。

**具体改法**

- 删除该 `console.log` 或改为仅输出无 PII 的结构化事件（请求 id、成功/失败计数，不含 `admin.email`、客户邮箱）；管理员操作事实以 `recordAdminAction`/`admin_audit_log` 为准。

**验收标准**

- 删除客户成功后应用日志不出现管理员邮箱或客户邮箱明文；审计表仍记录 `customer.erase` 与 `targetId = auditEmail(email)`，现有 GDPR 擦除测试通过。

---

### P3-11 PayPal 恢复路径 `parse()` 对损坏 session JSON 无兜底

**位置**

- `lib/paypal-payment.js:5`：`const parse = value => typeof value === 'string' ? JSON.parse(value) : value`。
- 使用点：`:176-177`（`prepareOrder` 的 `form/totals/items`）、`:192`、`:262`（`saved?.total_gbp ?? parse(session.totals)?.total`）。这些位置位于批准后捕获/恢复流程处理中，无本地 try/catch。

**影响**

- 若 `payment_sessions`/订单快照中的 JSON 字段被截断或手工改坏，客户已批准付款后恢复/确认接口会因 `SyntaxError` 走通用失败路径；资金可能已扣但订单无法通过正常恢复流程推进，需要人工介入。属于低概率但高影响的容错缺口。

**具体改法**

- 将 `parse` 替换为带校验的 `parseSessionJson`：捕获 JSON 错误、验证对象/数组基本形状、记录 session id/订单号与错误类型（不打印敏感表单），失败时抛出可识别的领域错误/让上层返回明确的可重试或人工对账错误；确保不会把缺失金额当作 0 继续结算，保持现有金额/币种/捕获状态校验的 fail-closed 行为。

**验收标准**

- 测试构造 `session.form/totals/items` 为非法 JSON 时，恢复路径不出现未捕获异常，返回受控错误并保留 session 供对账；合法 session 的捕获金额/币种/幂等测试全部通过；日志不含完整表单 PII。

---

## 六、保留亮点（已核验，不应在优化中回退）

以下能力在审计/历史修复中已确认，属于继续保留的工程资产：

1. **支付状态机与补偿路径较完整**：PayPal 创建失败释放库存预占、捕获被拒释放预占、恢复捕获金额/币种/单一 capture 校验、已退款/冲正证据处理，以及 Stripe/PayPal webhook 幂等/验签和退款重试返回 503 等已修复基线应继续由测试保护（如 `lib/paypal-payment.js:7-15,165-276`）。
2. **后台鉴权边界清晰**：`admin/auth.js:15-28` 要求管理员邮箱已确认，`admin/middleware.js:11-27` 覆盖所有路径并剥离伪造 `ADMIN_HEADER`，登录/MFA 路由有限流、通用错误文案和失败告警（`app/api/auth/admin-login/route.js`、`app/api/auth/admin-login/mfa/route.js`）。
3. **代理信任链与请求头清理**：`proxy.js:54-107` 每页面请求生成 CSP nonce/Report-Only，并清理客户端伪造的 `x-osr-lang`/`x-nonce`/CSP/管理员头；`lib/client-ip.js:38-71` 从右向左解析可信 XFF 并限制候选长度/数量，缺失时使用固定桶 fail-closed。
4. **隐私同意与 Cookie 横幅**：`components/CookieBanner.jsx:13-26` 先探测存储可用性，存储被拒绝时不反复弹窗且不加载分析；同意设置可撤回/修改的入口保留。
5. **CSP 与 HTML 安全边界**：脚本 nonce + `strict-dynamic` 的 Report-Only 架构、`next.config.js:38-52` 全局安全头属有意设计；商品描述经 `lib/product-content.js:3-10` 白名单清洗后才进入 `dangerouslySetInnerHTML`，其余 `dangerouslySetInnerHTML` 为静态 `<style>`。
6. **统一“公开可售”谓词与降级**：`lib/fabric.js:570-601` 的 `productIsPubliclySellable`/`sellablePublicProducts` 同时约束前台、Feed 与可用性；`lib/storefront-availability.js:42-46` 使用 `unstable_cache` 且在数据库异常时 fail-safe；`app/collections/[slug]/[productSlug]/page.jsx:262-275` 对可选家族导航请求已 `.catch` 降级，不会拖垮商品页。
7. **运营数据保留与擦除**：`supabase/migrations/2026-12-18-retention-cleanup.sql` + `lib/retention-cleanup.js` 只在生产 Node 服务启用定时清理，仅允许 service role 调用保留期 RPC；客户擦除幂等与审计哈希延续历史修复。
8. **HEAD 地址迁移未发现明显缺陷**：`supabase/migrations/2026-12-18-user-address-state.sql` 增加并校验 `admin_area1`，`app/api/user/addresses/route.js` 与账户地址页的字段校验、私有缓存头保持一致，仍建议按部署流程在 staging 实跑迁移验证。

---

## 七、建议推进顺序

### 第 0 步（只验证，不改线上）：补齐构建路由基线

1. 在干净工作区/临时 worktree 对当前 HEAD 执行 `next build --webpack`，保存构建路由表（静态/ISR vs 动态）与首次输出，确认 P1/P2-2 涉及路由的实际标记；该步骤只读构建产物，不改业务数据。
2. 在 staging 用 `curl -I` 核对 `/api/payment-confirmation`、`/order-confirmed`、`/account/...` 与普通页面的 `Referrer-Policy`（`next.config.js:38-52` 全局与特定路径块叠加），确认特定路径最终为 `no-referrer`；如不符合，改为单一明确规则而不是依赖合并顺序。

### 第 1 批（先做，1–2 天）：P1 全局缓存与动态化

- 按 P1-1 重构根布局/本地化壳层，移除根布局 `headers()` 依赖；为首页、集合页、翻译字典加 `unstable_cache`/tag 失效；保留动态运费设置、结账、后台鉴权等必要动态路由。
- 同步验证 CSP Report-Only 在静态化页面的行为与 JSON-LD 策略，不让安全头回退。
- 验收：构建路由表、TTL/tag 失效、连续请求数据库查询计数、本地化首屏/hydration、支付/结账回归。

### 第 2 批（1–2 天）：P2 稳定性与页面恢复

- P2-1：JSON 解析兜底与坏数据测试（先于大面积缓存上线，避免坏字典被缓存扩散）。
- P2-2：商品页移出 `searchParams`，客户端处理 `?sku=`，恢复商品页 ISR（依赖构建验证）。
- P2-3/P2-4：本地化翻译去重 fetch、WelcomePopup URL 修复；补组件/浏览器回归测试。

### 第 3 批（2–3 天）：P3 加固与后台质量

- 先把 P3-6（后台 React 19 refs/Toast）与 P3-7/P3-8（后台写入校验/事务）作为后台可靠性批次；随后处理 P3-9（订阅者导出上限/流式）、P3-10 日志去 PII、P3-11 PayPal 恢复 JSON 容错。
- 前台体验批次：P3-2 aria-label、P3-3 年份、P3-4 导航定时器、P3-5 Buy Now 状态恢复。
- CSP 专项单独排期：P3-1 先清内联样式再谈从 Report-Only 切换 enforced，不和业务发布混在一起。

---

## 八、未验证项与限制

1. **未执行 HEAD 的完整 `next build`**：现有 `.next` 早于 HEAD `1ba6fb0`，不能代表当前构建结果。P1-1 的路由动态化、`revalidate=60` 实际表现，以及 P2-2 改后能否恢复 ISR，均需构建/staging 验证；本报告已按“待构建验证”标注。
2. **`app/api/google-feed/route.js` 的静态缓存行为未验证**：当前声明 `revalidate = 60` 与 `dynamic = 'force-static'`（`:12-14`），但 Supabase 查询在强制静态路由中的缓存/更新行为需构建或线上观察确认，本轮未列为已确认缺陷。
3. **`Referrer-Policy` 重叠 headers 合并顺序未实测**：`next.config.js:38-52` 全局 `/:path*` 与 14 个敏感路径都设置同名 key；按 Next 文档通常后者覆盖，但需用 staging 响应头确认，不要仅凭配置推断。
4. **CSP 实际违规与 enforce 影响未做浏览器/支付沙箱回归**：当前是 Report-Only、有意为之；P3-1 的验收需要在 staging 收集真实 violation 后确认，尤其 PayPal iframe、分析脚本、Next 内联启动脚本和所有 React style 属性。
5. **未做真实设备/浏览器 E2E 与负载测试**：本地化切换、水合、跨年时区、aria-label、弹窗 URL 恢复等以源码与现有单测为依据；P1 的数据库查询放大需在生产等价流量下用 Supabase 指标确认收益。
6. **未执行任何会改动业务数据或线上配置的脚本**：未运行迁移、备份/恢复、导出、图片清单或支付沙箱真实扣款；`1192 pass` 为当前工作区 Node 测试结果，不等同于生产并发/第三方后台配置验证。
7. **lint 告警范围**：67 条 warning 中仅挑了与本次运行时风险直接相关的 ref/Toast 项展开；其余 `react-hooks/set-state-in-effect`、`no-img-element` 等属于后续可分批清理的质量项，不全是缺陷。
8. **历史已修复项不重复审计**：2026-12-14 的 18 条 P1 已按历史基线视为已修复；本轮只复核当前 HEAD 仍存在的问题。最新地址迁移虽已代码审查，但生产迁移执行/回滚未在此环境验证。

---

## 九、结论

当前代码没有发现新的 P0，支付、后台鉴权、隐私同意、CSP 报告架构和可售谓词等基础仍较扎实。最值得先做的是 **P1-1 的根布局动态化与目录查询放大**：它会同时拖慢公开页面、削弱 ISR、增加 Supabase 成本，并让后续所有页面性能优化事倍功半。紧随其后的是 **P2-1 的坏 JSON 容错**（防止单条配置损坏放大为整站本地化 500）与 **P2-2 商品页恢复静态化**（历史 P2 仍未处理）。P3 中建议优先后台 refs/Toast、后台写入校验与事务、订阅者导出边界，再按排期推进 CSP 升级和前台体验细节。

> 后续如按本方案开始修改，建议每个批次单独分支、先补回归测试与构建路由验证，再动生产迁移/配置；本轮交付范围仅为报告。

---

## 十、修复落地记录（2026-12-17 续）

本轮已在工作区按本报告完成 P1/P2/P3 全部条目修复，并补充了回归测试；未修改线上配置、未执行迁移、未改动其他审计文件。

- **P1-1**：`app/layout.jsx` 移除 `headers()`/nonce/本地化 chrome 查询，保持静态；新增 `app/[lang]/layout.jsx` 负责语言校验、服务端 chrome 与 `generateStaticParams`；`packages/core/components/ShellWrapper.jsx` 对 `/admin` 和本地化路由跳过根 chrome，并条件渲染 `WelcomePopup`。首页、集合页、本地化页面查询、翻译 `dictionary`/`publicEntries`、site_images、journal、可用性、布种类型均增加 `unstable_cache` 与显式 tag；后台保存路径接入 `revalidateTag(..., { expire: 0 })`；`/api/settings` 保持动态实时。`/[lang]/collections/[slug]`、`/collections/[slug]`、`/collections/[slug]/[productSlug]`、`/collections/silk-fabric/types/[type]`、`/journal/[slug]` 增加空 `generateStaticParams` 以启用按需 ISR。
- **P2-1**：新增 `lib/json-safety.js`；翻译字典损坏 JSON/非法结构降级为默认文案并安全日志，`localizedPage`/`localizedMetadata` 兜底；`lib/product-splits.js` 对坏 JSON/非法成员结构返回 `null` 并告警，legacy 跳转降级。
- **P2-2**：商品详情页移除 `searchParams`，`generateMetadata` 只用默认封面，服务端使用默认 SKU；`ProductClient`/`FabricProductClient` 在挂载后从 `window.location.search` 应用 `?sku=`，组件 key 改为稳定的 `product.id`；legacy `?sku=` 跳转保留在 `/products/[slug]`。
- **P2-3**：`LanguageProvider` 在本地化路由且服务端 entries 匹配时不再请求 `/api/translations`；初始 entries 冻结为状态、effect 不再依赖易变对象；Retry 改为重试加载。
- **P2-4**：`WelcomePopup` 统一用 `URL` 仅删除 `verified`/`code`（promo 分支仅删除 hash 中的 `osr-promo` 并保留其他 hash），保留 pathname/search/hash 与 `history.state`。
- **P3-1**：所有页面/组件/后台的静态 `<style>`（含 styled-jsx 样式块）迁入 `app/components.css`；CSP 拆分为 `style-src-elem 'self' 'nonce-...'` 与 `style-src-attr 'unsafe-inline'`，仍输出 `Content-Security-Policy-Report-Only`（`proxy.js` 保持每请求 fresh nonce、伪造头清理、API 不注入 CSP）。
- **P3-2**：`CartDrawer` 的四类 aria-label 改为 `t(...)`，补齐翻译目录与 chrome 词条。
- **P3-3**：`StorefrontFooter` 在服务端计算年份并传入 `Footer`，占位符与文案不变。
- **P3-4**：`Navbar` 的 mega blur 定时器存入 ref，重复调度先清理并在卸载时清除。
- **P3-5**：Buy Now 增加导航异常恢复、8 秒超时与 `pageshow` 恢复，保留防连点与只加购一次。
- **P3-6**：后台 baseline 改 state/effect，SKU 表 latest 改 effect 更新，`fabricTypes` 使用 `useMemo`，Modal 回调改 effect 更新，Toast context 稳定并通过 ref 集合在卸载时清理定时器，401 跳转改为 `window.location.assign('/admin-login')`。
- **P3-7**：后台 journal/site-images 写入增加 plain object、字段类型/长度/控制字符、slug、ID 与媒体 URL 协议校验，非法输入统一 400，合法旧最小载荷继续兼容。
- **P3-8**：新增 `supabase/migrations/2026-12-19-admin-reorder-fabric-types.sql`（并登记 MANIFEST）提供事务 RPC `admin_reorder_fabric_types(uuid[])`；`admin/api/fabric-types.js` 改为调用 RPC，处理缺迁移 503、列表变化 409、非法列表 400。
- **P3-9**：订阅者 `all=1` 导出增加 10000 条硬上限与 413 明确错误，普通分页与旧表合并去重语义保持不变。
- **P3-10**：删除客户成功日志移除管理员/客户邮箱输出，审计记录保留。
- **P3-11**：PayPal session JSON 使用带形状校验的 `parseSessionJson`，损坏 JSON/非法结构记录订单号、session id、字段与错误类型后抛出受控 `PAYPAL_SESSION_INVALID`，不打印表单内容且保留 session。

**回归验证**

- `apps/onesilkribbon`：`npm.cmd test` → **1210 pass / 0 fail**（新增 `tests/code-review-2026-12-17.test.cjs`、`tests/code-review-2026-12-17-p3.test.cjs` 及后台/订阅/迁移/重排回归用例）。
- 仓库根目录：`npm.cmd run lint` → **0 errors / 58 warnings**（基线为 0 errors / 67 warnings；原有 refs/Toast 目标告警已清理，`window.location.assign('/admin-login')` 仍触发 1 条既有的相对地址 lint warning，不阻断 lint）。
- `apps/onesilkribbon`：`next build --webpack` 编译与页面导出通过（本地无数据库凭据，使用临时本地空 REST stub 环境变量验证路由表）：`/`、`/collections`、`/[lang]` 等为静态/SSG，`/collections/[slug]`、`/collections/[slug]/[productSlug]`、`/collections/silk-fabric/types/[type]`、`/[lang]/collections/[slug]`、`/journal/[slug]` 为 SSG（`●`）而非因根布局 `headers()` 全站动态；线上真实 Supabase 环境下的构建/头核对仍需部署流程验证。
