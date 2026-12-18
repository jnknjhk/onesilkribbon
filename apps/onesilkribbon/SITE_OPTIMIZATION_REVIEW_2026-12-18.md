# One Silk Ribbon 全站逐页优化调整建议文档

- **审查日期**：2026-12-18
- **审查范围**：`apps/onesilkribbon`（含 `packages/core`）全站前台商城、转化漏斗、用户账户、品牌内容/指南/政策、多语言路由、系统异常页及管理后台共 **53 个页面与核心框架单元**
- **审查维度**：转化率（CRO）、用户体验（UX/移动端）、SEO 与结构化数据、多语言与多币种一致性、无障碍（WCAG 2.1 AA）、英国/欧盟合规风控、性能与数据一致性、后台运营效率
- **优先级定义**：
  - **P0（立即修复）**：真实功能 Bug、法律/合规风险、直接阻断下单或导致数据/草稿丢失、严重破坏基础体验
  - **P1（核心增效）**：高 ROI 的转化率提升、SEO 流量增长、多语言/多币种闭环与后台高频提效
  - **P2（精益打磨）**：架构统一、缓存性能调优与锦上添花的细节体验

---

## 执行摘要：全站 6 大跨页面系统性问题

在逐页排查之外，以下 6 类问题是跨页面共性瓶颈，建议优先统筹治理，一次修改即可惠及全站：

1. **真实线上功能 Bug 亟待止损（P0）**
   - `/account/orders/[id]`：`OrderProgress` 的步骤数组缺少 `'delivered'`，**已送达订单进度卡渲染成空白盒子**。
   - `/unsubscribe`：表单提交遇数据库异常时，`/api/unsubscribe` 直接返回 `503 JSON` 暴露原始接口响应，而非 `303` 回跳错误页。
   - `/login`：忘记密码弹窗在出现任何错误提示时会直接卸载输入框和按钮，用户无法就地重试。
   - `/account/profile`：修改姓名仅写 `user_profiles` 表而不更新 Supabase `user_metadata.full_name`，侧边栏与欢迎语仍显示旧名。
   - `/admin/orders`：`BatchShip` 批量发货若部分成功、部分跳过，关闭弹窗不会刷新待发货列表与侧边栏角标。
   - `/admin/products/[id]`：「内部中文名」独立 `PATCH` 保存机制会阻断主表单提交，且新建商品时无法填写。

2. **英国/欧盟电商与数据合规缺口（P0）**
   - `/privacy`、`/terms` 缺少法定实体名称、注册/营业地理地址；页脚宣称 `VAT Registered`、`terms` 声明含 20% UK VAT，但全站未披露 **VAT 注册号**。
   - `/terms` 自动订单确认邮件即构成法律承诺（`acceptance`），且责任限制条款未保留英国《CRA 2015》不可免责的法定权利（人身伤亡、欺诈等）。
   - `/privacy` 缺失 **UK GDPR Art. 13(1)(f) 国际数据传输条款**（中国工作室 + 美国云服务商）及托管商 Vercel / 留言 / 账户 / Sentry 保留期限说明。
   - `/shipping-returns` 未披露退货邮寄目的地国家/地址，且宣称“每笔订单都卷在复古木轴上”（与面料、绣架、胸针、10m 细丝带不符）。
   - `/faq` 破损报损限制“7 天内”（与 `shipping-returns` 和英国 30 天短期拒收权冲突）；`/cookies` 遗漏了实际写入浏览器的 `osr-market-v1`、`osr-language-v1`、`osr_popup`、结账草稿与 Supabase 会话存储。

3. **多语言机制存在“双 Provider 冗余请求 + 白名单断层 + 切语言丢页面”（P0）**
   - 根 `app/layout.jsx` 与 `app/[lang]/layout.jsx` 嵌套了两层 `<LanguageProvider>`，导致访问 `/zh` 等多语言页时外层仍额外发一次无缓存 `/api/translations` 请求并竞争写入 `html.lang`。
   - `components/Language.jsx` 的 `translatesContent` 白名单遗漏 `/faq`、`/login`、`/contact`、`/collections/silk-fabric/types/[type]` 等，导致**后台已建设好的 FAQ 翻译在前台完全不生效**，`/login` 和 `/contact` 中已写的 `<T>` 空转。
   - 在非白名单页切换语言时，既不写入 `localStorage` 又直接 `router.replace('/[lang]' + search + hash)` 强制踢回首页，直接清空 `/bespoke`、`/contact` 已填表单。

4. **新旧设计色值 Token 混用，多页文字对比度低于 WCAG AA 4.5:1（P1）**
   - `gallery.css` 已提供高对比度色值 `--osr-gold (#71552f)` 与 `--osr-muted (#66594d)`，但结账、确认页、追踪页、账户页、联系、定制、指南、Journal 等仍大量使用旧的 `--gold (#B89B6A)`、`--taupe (#9A8878)`、`--warm (#D4C5B0)` 配白底/米白底（对比度仅 1.5:1~3.5:1）。建议全站统一替换为新 Token。

5. **电商核心逛店与转化漏斗缺少关键筛选、规格可视化与信任元素（P1）**
   - 标准系列页无颜色/宽度/有货筛选，卡片无色点与库存状态；商品详情页仍用原生 `<select>` 选宽度/长度且不在选项上标注售罄、无图片缩放/滑动手势、无缺货到货通知、无客户评价/社交证明。
   - 结账页仍渲染完整全站页头/页脚、手机端摘要沉底且缺展开交互、库存报错后无一键打开购物袋按钮、区号下拉漏掉 `+1 Canada`。

6. **管理后台高危资金风控与批量运维短板（P0/P1）**
   - 后台无专属 `error.jsx` / `not-found.jsx`，报错会直接跌落到英文前台页；401 超时强制跳 `/admin-login` 会瞬间销毁未保存草稿。
   - 顶栏通知红点与工作台待办未纳入「支付争议（含举证截止）」「待处理退款」「待恢复付款」；订单退款不支持部分退款；装箱单打印不拦截已取消/已退款订单；商品/订单/客户/翻译/利润均缺少关键批量能力或 CSV 导出/导入。

---

## 分阶段实施路线图

| 阶段 | 目标 | 核心交付项 |
|---|---|---|
| **Phase 1：止损与合规（1–2 周，P0）** | 消除功能 Bug、法律风险、多语言失效与后台高危风控 | 修复 `delivered` 进度条、`unsubscribe` 503 JSON、忘记密码弹窗、Profile 同步 `full_name`、`/account` 地址数、`checkout` 校验与 `+1 Canada`；补齐 UK 法律/VAT/退货/Cookies 合规；修复 `LanguageProvider` 双请求与 `/faq` 白名单；修正 `/about` Weddings 错链、`/care-guide` Crinkle 禁熨提示、`HalloweenArticle` 硬编码外链；新增后台异常页、401 防丢草稿、工作台争议告警、`BatchShip` 刷新与装箱单异常单拦截 |
| **Phase 2：转化与流量增长（2–4 周，P1）** | 提升加购率、结账转化率、SEO 收录与后台人效 | 商详页改为可视胶囊规格选择 + 售罄标记 + 移动端吸底加购 + 到货提醒 + 图片缩放/滑动；系列页加颜色/宽度/有货筛选与色点卡片；结账页精简壳层 + 移动端顶部可展开摘要 + 一键改购物袋；确认页补充脱敏订单明细 + 游客一键注册 + `WelcomePopup` 已购标记；`/bespoke` 升级 B2B 结构化表单；`/ribbon-guide` 加对照表与长度计算器；`/journal` 加分类分页与通用带图商品导流卡；后台补齐订单/商品/客户批量操作、部分退款、审计日志筛选与翻译导入导出 |
| **Phase 3：精益与架构打磨（持续，P2）** | 提升页面性能、多语言覆盖率与可维护性 | 将 `faq`/`shipping-returns` 转为 tag-based ISR；`[lang]` 扩展 `generateStaticParams` 与更多可索引集合；`/wholesale` 迁至 `next.config.js`；统一 `PolicyPage` 面包屑与 JSON-LD；后台利润/翻译改为 diff 合并保存、接入 Resend Webhook 持久化投递状态 |

---

## 全站页面优化速查总表

| # | 页面 / 路由 | 核心代码文件 | 最高优先级 | 一句话核心痛点 |
|---|---|---|---|---|
| 0 | 全局通用层（导航/页脚/购物袋/弹窗/SEO） | `app/layout.jsx`、`components/{Navbar,Footer,CartDrawer,WelcomePopup,CookieBanner}.jsx` | P0 | 多语言路由下导航高亮失效且部分链接漏 `localPath`；购物袋条目无法回跳商品页；欢迎弹窗无一键复制码且 3s 弹出偏激进 |
| 1 | 首页 `/` | `app/page.jsx`、`app/HomeClient.jsx`、`GalleryHero.jsx` | P1 | 精选商品 Slug 硬编码未读 `is_featured`；缺信任背书/评价模块；Hero 文案与图注写死；非英语丢失指南内链 |
| 2 | 全系列总览 `/collections` | `app/collections/page.jsx` | P1 | 大量标题/说明漏 `<T>` 翻译；未套 `unstable_cache` 标签；卡片缺起售价 |
| 3 | 真丝丝带中心页 `/collections/silk-ribbons` | `app/collections/silk-ribbons/page.jsx` | P1 | 页面偏薄，缺三大丝带对比表与热门直达商品；面包屑与 JSON-LD 层级不一致 |
| 4 | 标准系列列表 `/collections/[slug]` | `app/collections/[slug]/{page,CollectionClient}.jsx` | P1 | 仅有排序无颜色/宽度/库存筛选；商品卡缺色点、规格数与售罄态；`CollectionGuide` 漏 `<T>` |
| 5 | 真丝面料馆 `/collections/silk-fabric` | `components/fabric/FabricCollectionClient.jsx` | P1 | 需滚过 4 屏才看到商品网格；全组件缺 `<T>` 翻译；缺排序与样卡申请入口 |
| 6 | 面料布种专题 `/collections/silk-fabric/types/[type]` | `app/collections/silk-fabric/types/[type]/page.jsx` | P1 | 已查 SKU 价格却未在卡片展示；缺同级布种切换与多语言支持 |
| 7 | 标准商品详情 `/collections/[slug]/[productSlug]` | `app/collections/[slug]/[productSlug]/{page,ProductClient}.jsx` | P1 | 全用原生 `<select>` 选规格且不标售罄；无缩放/滑动/吸底加购/缺货提醒；`Buy Now` 闪开购物袋；相关商品雷同 |
| 8 | 面料商品详情 `/collections/silk-fabric/[productSlug]` | `components/fabric/FabricProductClient.jsx` | P1 | 缺 `Buy Now` 与面料护理 Tab；目录预览态无询盘入口；几乎全英文硬编码；缺纹理缩放与用料参考 |
| 9 | 旧商品重定向 `/products/[slug]` | `app/products/[slug]/page.jsx` | P2 | 架构合理，建议持续监控 404 日志补全历史 Shopify 别名 |
| 10 | 结账页 `/checkout` | `app/checkout/{layout,page}.jsx` | P0 | 前后端手机号校验矛盾；区号漏 `+1 Canada`；完整导航干扰；库存报错无改袋按钮；移动端摘要沉底 |
| 11 | 订单确认页 `/order-confirmed` | `app/order-confirmed/{page,OrderConfirmedClient}.jsx` | P0 | 缺商品/金额摘要；非确认态裸样式且不显单号；未写 `purchased` 标记导致老客仍见首单弹窗；缺游客一键注册 |
| 12 | 自助查单 `/track-order` | `app/track-order/page.jsx` | P0 | `ev.location` 为空渲染畸形中点；丢弃 API 返回的收件人与降级状态；异常物流无警示；单号不可复制 |
| 13 | 登录与注册 `/login` | `app/login/page.jsx` | P0 | 忘记密码弹窗报错直接卸载输入框；未用 `<form>`；注册无密码长度校验；OAuth 缺错误与 loading；`<T>` 空转 |
| 14 | 认证回调过渡 `/auth/confirm` | `app/auth/confirm/page.jsx` | P1 | 仅做重定向却加载整套客户端壳层，建议改为 Server Component `redirect()` |
| 15 | 账户概览与外壳 `/account` | `app/account/page.jsx`、`AccountLayout.jsx` | P0 | “已存地址数”硬编码 `'—'`；详情页侧边栏 `My Orders` 不高亮；移动端侧栏挤压首屏；子页共享同一 title/canonical |
| 16 | 我的订单列表 `/account/orders` | `app/account/orders/page.jsx` | P0 | 筛选漏 `refunded` 与 `pending`；会话过期无重新登录按钮；筛选按钮高度不足 44px |
| 17 | 我的订单详情 `/account/orders/[id]` | `app/account/orders/[id]/page.jsx` | P0 | `delivered` 订单进度条渲染空白盒；未展示 `tracking_url` 与实时查单入口；无法点击商品或复购；国家显示原码 |
| 18 | 地址管理 `/account/addresses` | `app/account/addresses/page.jsx` | P0 | 仅校验州/省漏掉姓名/街道/邮编；表单报错错显 `Retry loading`；后端精准报错被吞；原生 `window.confirm` 删除 |
| 19 | 个人资料 `/account/profile` | `app/account/profile/page.jsx` | P0 | 改名不同步 `user_metadata.full_name` 导致界面仍显旧名；无改密与 GDPR 入口；结账页未回退读 Profile |
| 20 | 重置密码 `/account/reset-password` | `app/account/reset-password/page.jsx` | P0 | 无参数访问干等 15s 超时；精准报错被 `.catch` 吞掉；未用 `<form>` 缺 `new-password`；继承错误 title |
| 21 | 邮件退订 `/unsubscribe` | `app/unsubscribe/page.jsx`、`api/unsubscribe/route.js` | P0 | 表单提交遇 503 直接吐原始 JSON；结果页无返回逛店按钮；已退订再次访问仍显退订按钮 |
| 22 | 品牌故事 `/about` | `app/about/page.jsx` | P0 | Weddings 卡片错链细刺绣丝带（应指手撕丝带）；漏引流面料/定制/指南；图片 alt 无描述性 |
| 23 | B2B 定制与批发 `/bespoke` | `app/bespoke/{layout,page}.jsx` | P0 | 仅 3 个通用输入框缺 B2B 字段与批发承接区；回复时效与起订量口径与 FAQ 冲突；成功按钮对比度不达标 |
| 24 | 批发旧路径 `/wholesale` | `app/wholesale/page.jsx` | P1 | 308 跳转正确且未进 sitemap，建议迁至 `next.config.js` 并强化落点页 `/bespoke` 批发专区 |
| 25 | 联系我们 `/contact` | `app/contact/{layout,page}.jsx` | P0 | 多处旧 Token 对比度低至 1.5:1；缺邮箱正则与自助分流链接；`<T>` 半接入且完全失效 |
| 26 | 常见问题 `/faq` | `app/faq/{page,FAQContent,faq-data}.js` | P0 | 后台 FAQ 翻译因漏白名单全站不生效；破损写死 7 天有合规风险；运费仅显 UK GBP；文中引用全不可点击 |
| 27 | 丝带选购指南 `/ribbon-guide` | `app/ribbon-guide/page.jsx` | P0 | 全文无图无对照表；全公制示例缺 yard 换算；`Article` Schema 缺日期；眉标对比度不足 |
| 28 | 丝带护理指南 `/care-guide` | `app/care-guide/page.jsx` | P0 | 遗漏“复古褶皱丝带禁止熨烫”与手撕毛边修剪警告；漏链手工饰品与真丝面料护理 |
| 29 | Journal 列表 `/journal` | `app/journal/page.jsx` | P0 | 摘要对比度不足；漏 `storefrontCopy()`；无分类筛选/分页；缩略图过小且无商品/指南导流 |
| 30 | Journal 详情 `/journal/[slug]` | `app/journal/[slug]/page.jsx`、`HalloweenArticle.jsx` | P0 | 正文对比度不达标；仅 3 篇有纯文字商品导流且无相关阅读；秋季专题硬编码生产域名 `<a>` 与死链隐患 |
| 31 | 配送与退换 `/shipping-returns` | `app/shipping-returns/page.jsx` | P0 | “全单木轴包装”表述与多品类不符；缺退货目的地国家/地址；缺区域运费总表与 `/track-order` 内链 |
| 32 | 隐私政策 `/privacy` | `app/privacy/page.jsx` | P0 | 缺法定实体与地理地址；缺 UK GDPR 国际数据传输条款；漏 Vercel 与留言/账户/Sentry 保留期 |
| 33 | 服务条款 `/terms` | `app/terms/page.jsx` | P0 | 缺公司主体/地址与 VAT 号；确认邮件即合同成立有定价出错风险；责任限制缺法定不可免责声明 |
| 34 | Cookie 政策 `/cookies` | `app/cookies/page.jsx`、`PolicyPage.jsx` | P0 | 遗漏 5 类实际写入的 localStorage/sessionStorage；子标题误用 `<h2>`；页内无直接打开偏好弹窗按钮 |
| 35 | 多语言路由 `/[lang]` & `/[lang]/collections/[slug]` | `app/[lang]/**`、`components/Language.jsx` | P0 | 双 `LanguageProvider` 重复请求；购物车在多语言页漏翻商品名；缺 `[lang]` 专属 404/error 与预渲染 |
| 36–37 | 系统异常页 `not-found` / `error` / `global-error` | `app/{not-found,error,global-error}.jsx` | P0 | 后台无专属异常边界会露出英文前台页；未展示 `error.digest`；404 无多语言与挽回入口 |
| 38–39 | 后台登录与框架 `/admin-login`、`AdminShell` | `app/admin-login/**`、`admin/shell/**`、`admin/lib/api.js` | P0 | 401 强制跳登录丢草稿且不带 `?next=`；顶栏红点漏报争议/失败邮件/缺明细订单；iOS 输入缩放与 MFA 体验待优 |
| 40 | 后台工作台 `/admin` | `admin/pages/Workbench.jsx` | P0 | 待办漏支付争议/待退款/待恢复付款；刷新按钮漏刷趋势图；缺环比对比 |
| 41 | 后台订单列表 `/admin/orders` | `admin/pages/orders/OrdersList.jsx` | P0 | 批量发货部分成功关闭不刷新；强制单一快递公司；缺 CSV 导出、日期筛选与内部备注标识 |
| 42 | 后台订单详情 `/admin/orders/[number]` | `admin/pages/orders/OrderDetail.jsx` | P0 | 确认送达缺 `loading` 防重；仅全额退款且自动退款缺强复核；发货前不可改错址；单号不可复制 |
| 43 | 后台打印装箱单 `/admin/orders/print` | `admin/pages/orders/PrintSlips.jsx` | P0 | 不拦截已取消/已退款/未付款订单；缺汇总拣货单、SKU 编码与面料 `m` 单位 |
| 44 | 订单核对与付款恢复 `/admin/orders/review` | `admin/pages/settings/PaymentRecovery.jsx` | P0 | 3 类退款异常卡完全只读无闭环；9 卡片平铺噪声大；无批量核对；长期未付单号不可点 |
| 45 | 后台商品列表 `/admin/products` | `admin/pages/products/{ProductsPage,ProductList}.jsx` | P0 | 无跨商品批量上下架/改系列/导出；中文单字被 `minLength=2` 拦截；无直达完整编辑页链接 |
| 46 | 后台商品编辑 `/admin/products/[id]` | `admin/pages/products/ProductEditor.jsx` 等 | P0 | 「内部中文名」独立保存阻断主表单且新建不可填；`BatchSkuModal` 批量停用无确认不可撤销；编辑态默认折叠主信息 |
| 47 | 后台客户与订阅 `/admin/customers` | `admin/pages/customers/CustomersPage.jsx` | P0 | 订阅恢复/退订无确认有合规风险；CSV 导出混入已退订邮箱；客户详情缺历史邮件与备注 |
| 48 | 后台内容管理 `/admin/content` | `admin/pages/content/{ContentPage,JournalEditor}.jsx` | P1 | 文章无草稿预览且删段落无确认；媒体库批量删串行无进度、引用不可跳转；网站图无尺寸校验 |
| 49 | 后台营销中心 `/admin/marketing` | `admin/pages/marketing/*`、`EmailDeliveryStatus.jsx` | P0 | 发邮件无发送前预览确认；优惠码启停无防重/高折扣预警；邮件投递状态不落库且无法看正文重发 |
| 50 | 后台全球市场 `/admin/markets` | `admin/pages/MarketsPage.jsx` | P0 | 校验失败不标红具体国家/货币；手动汇率缺大幅偏离预警；缺按区域批量套用运费模板 |
| 51 | 后台成本利润 `/admin/profit` | `admin/pages/ProfitPage.jsx`、`ProductProfit.jsx` | P0 | 全量单 revision 提交易多人冲突；缺建议最低售价反推、成本 CSV 导入导出与覆盖调价 |
| 52 | 后台翻译管理 `/admin/translations` | `admin/pages/TranslationsPage.jsx` | P0 | 无 CSV/JSON 批量导入导出；草稿商品上架前无法预翻；单语言整包冲突；缺 6 语言总览对比 |
| 53 | 后台设置与审计 `/admin/settings` | `admin/pages/settings/{SettingsPage,AuditLog}.jsx` | P0 | 审计日志无搜索筛选、详情截断、移动端隐藏操作对象；改基础运费缺受影响国家数确认 |

---

## 0. 全局通用层与基础基建

**涉及文件**：`app/layout.jsx`、`components/Navbar.jsx`、`components/Footer.jsx`、`components/CartDrawer.jsx`、`components/WelcomePopup.jsx`、`components/CookieBanner.jsx`、`app/sitemap.js`、`app/robots.js`、`app/manifest.js`

### 当前实现概览
- 根布局集成 `Organization` + `WebSite` JSON-LD、`Playfair Display / Lora / Jost` 字体变量、`LanguageProvider`、`MarketProvider`、`CartProvider`、`AuthProvider` 与 `ShellWrapper`；动态生成 `sitemap.xml`（自动剔除空系列与空 Journal 防软 404），`robots.js` 允许爬虫读取 utility 页 `noindex`。

### 发现的主要问题
1. **导航多语言路由联动缺陷（`Navbar.jsx`）**：
   - L51 `pathname.startsWith('/collections')` 与 L278 `pathname.startsWith(link.href)` 未剥离 `/[lang]` 前缀，在 `/fr/collections/...` 等路由下**当前栏目高亮失效**。
   - 桌面 Mega Menu 底部 `Browse all collections`（L451）、移动菜单底部全部链接（L475–480）及搜索结果链接（L556）未统一走 `localPath(...)`；搜索结果仅展示图、名和未翻译的原始 slug（L573 `product.collection.replace(/-/g, ' ')`），缺少价格、库存状态和按 Enter 查看全部搜索结果的能力。
   - 语言选择器仅藏在 `Footer.jsx` L31 页脚深处，顶部导航和移动抽屉均无入口。
2. **页脚无障碍与社媒链接不一致（`Footer.jsx`、`app/layout.jsx`）**：
   - `Footer.jsx` L10–15 社媒链接 `aria-label` 直接用缩写 `'Ig'`/`'Pt'`/`'Tk'`/`'Fb'`，屏幕阅读器无法辨识平台名；Pinterest 链接为短链 `https://pin.it/4xnOTKJUY`，与 `app/layout.jsx` L67 Organization `sameAs` 中的 `https://www.pinterest.com/onesilkribbon` 不一致。
3. **购物袋抽屉缺少回跳与正向激励（`CartDrawer.jsx`）**：
   - 购物袋条目标题与缩略图（L186–190）**不可点击跳回商品页**（`lib/cart.js` 与加购构造器未存商品 `href`）。
   - 满额免邮达成后（L126）进度条直接消失，缺少“已解锁免邮”的正向确认条；L143/145 `'Calculated at checkout'` 与 `'Calculating…'` 硬编码英文漏 `t()`；空购物袋状态（L104–112）缺少热门系列快捷入口。
4. **欢迎弹窗交互摩擦与对比度瑕疵（`WelcomePopup.jsx`）**：
   - 首访桌面端 3 秒即弹出（L103），在用户尚未浏览首屏丝带前打断沉浸体验；验证成功展示专属折扣码时（L264）**无“一键复制”按钮**；L175 `aria-label` 未翻译；L234 隐私提示字号 `9px` 配 `#C0B9B0` 对比度极低且未链接 `/privacy`。

### 优化调整建议
- **P0**：修复 `Navbar.jsx` 剥离 `/[lang]` 前缀后的活跃态判断与全部链接的 `localPath` 封装；在 `CartDrawer.jsx` 补齐缺失 `t()` 文案。
- **P1**：在 `CartProvider` / `buildCartItem` 中存入商品 `href` 使购物袋条目可回跳商品页，增加“已解锁免邮”成功条与空购物袋精选系列推荐；在 `WelcomePopup.jsx` 增加“Copy code”一键复制按钮、延后触发至 8–12 秒或滚动 35% 触发、调大并加深隐私提示文字并链至 `/privacy`；搜索下拉结果补充价格、有货状态与本地化系列名；统一 `Footer.jsx` 社媒全称 `aria-label` 与正式 Pinterest 链接。
- **P2**：在移动菜单顶/底部补充 `LanguageSelect` 入口；为 `CookieBanner.jsx` L75 文案调整为 `"cookies and local storage"` 与 `/cookies` 保持一致。

---

## 一、核心商城展示与选购页面（Storefront Core）

### 1. 首页（`/`）
**涉及文件**：`app/page.jsx`、`app/HomeClient.jsx`、`components/home/GalleryHero.jsx`、`components/home/HomeInteractions.jsx`

#### 页面定位与现状
品牌门面与流量总入口，采用 ISR（`revalidate = 60` + 缓存标签），结构依次为：滚缩画廊 Hero → 10% 首单邀请条 → 3/4 大品类门扉（`Shop by Collection`）→ 三大丝带馆 → 丝带展柜 4 款精选 → 工作室工具特写 → 品牌故事 → 选丝带科普（`SilkNotes`）→ Journal 最新 3 篇 → 邮件订阅。

#### 发现的主要问题
1. **精选商品硬编码与后台字段脱节**：`app/page.jsx` L164–169（`cabinetSlugs`）和 L187–191（`toolSlugs`）写死特定产品 slug，**未读取数据库 `products.is_featured` 精选标记**，后台切换“首页精选”实际不生效。
2. **Hero SEO 关键词与图注联动不足**：`GalleryHero.jsx` L126 `<h1>` 为诗意文案 `"The quiet theatre of silk."`，缺乏商业核心词（`Mulberry Silk Ribbons & Fabric`）；主 CTA `"Enter the gallery"`（L131）仅做页内锚点下滑；L138–139 写死 `"No. 01 — Pearl White / Hand-torn silk crepe satin, 19 momme"`，后台替换 `home_hero_desktop` 图片时图注会图文不符。
3. **非英语路由丢失指南链接与标签兜底**：`HomeClient.jsx` L235 `<T fallback={...}>` 在非英语时会被纯文本覆盖，导致 `/ribbon-guide` 与 `/care-guide` 两个链接彻底消失；L132 若展柜商品不属于 `ribbonHouses`，非英语下系列标签为空。
4. **缺少信任背书、面料/饰品精选与 B2B 强入口**：全页无客户评价、星级或材质/发货信任条（对海外婚礼花艺师与首购用户决策至关重要）；`silk-fabric` 与 `handcrafted-adornments` 无精选单品位；高客单 `/bespoke` 仅藏在底部文字列表中（L246）。
5. **性能与表单小瑕疵**：`app/page.jsx` L115–117 串行按 80 个一组 `await` 查 SKU（可 `Promise.all` 并行）；`HomeInteractions.jsx` L25 订阅表单缺少 `submittingRef` 防双击与隐私条款链接。

#### 优化调整建议
- **P1**：
  - 将 `ribbonCabinet` 与 `studioTools` 改为优先读取 `is_featured = true` 的商品，后台勾选即可实时控盘。
  - 在 Hero 下方或品牌故事前后加入精简 **信任背书条**（Grade 6A Mulberry Silk · Tracked UK & Worldwide Dispatch · 14-Day Returns · Stripe/PayPal 安全支付）及真实客户评价精选。
  - 修复 `HomeClient.jsx` L235，将指南链接拆出 `<T>` 之外确保所有语言都保留可点击内链；为 Hero 主 CTA 增加直达热门系列路径，并在 `GalleryHero` 支持后台未自定义时才显示 Pearl White 图注（或可配置）。
  - 增设轻量 **Bespoke & Wholesale（婚礼定制/批发）** 视觉引流卡，提升高客单询盘转化。
- **P2**：将 `app/page.jsx` 分批查 SKU 改为 `Promise.all`；为 `NewsletterSection` 补充防重锁与 `/privacy` 链接；优化 H1 或副标题语义兼顾品牌调性与核心品类词。

---

### 2. 全系列总览页（`/collections`）
**涉及文件**：`app/collections/page.jsx`

#### 页面定位与现状
全站商品目录枢纽，按“三大丝带馆 → 真丝面料入口 → 饰品与工具”分块展示，输出 `CollectionPage` + `ItemList` + `BreadcrumbList` JSON-LD，自动过滤无在售商品的空系列。

#### 发现的主要问题
1. **大量页面文案未纳入 `<T>` 翻译**：L103–106、L116、L133、L137、L144、L153–154 等整段说明与标题均直接写死英文，访客切换语言时页面呈现中英/法英混杂。
2. **缓存粒度与起售价信息不足**：未像首页/系列页那样用 `unstable_cache` 绑定 `STOREFRONT_CATALOG_CACHE_TAG`；卡片仅显示产品数，**未展示 `From £X` 起售价**（首页丝带馆卡片已展示）。
3. **缺少快捷搜索或定制导流**：从外部落地此页的访客没有搜索入口，也没有“找不到想要的颜色？去 Bespoke 定制染色”的承接提示。

#### 优化调整建议
- **P1**：为全页所有可见标题、说明与 CTA 补齐 `<T>` 包裹；在各系列卡片补齐起售价（`<MarketPrice>`）；在页尾增加 Bespoke / Swatch 引导条。
- **P2**：将查库逻辑封装至 `unstable_cache` 并绑定 `STOREFRONT_CATALOG_CACHE_TAG` 与 `STOREFRONT_SITE_IMAGES_CACHE_TAG`，使后台改品后可即时按 tag 失效。

---

### 3. 真丝丝带中心页（`/collections/silk-ribbons`）
**涉及文件**：`app/collections/silk-ribbons/page.jsx`、`components/RibbonHouseCards.jsx`

#### 页面定位与现状
核心 SEO 落地页（`100% Mulberry Silk Ribbons UK & Worldwide`），已接入 6 语言 `/[lang]/collections/silk-ribbons` 与 `hreflang`，目前包含页头、3 张丝带馆卡片和指南链接。

#### 发现的主要问题
1. **核心落地页内容偏薄、跳出链路多一跳**：页面仅有 3 张大卡片，既没有“细丝带 vs 手撕毛边 vs 复古褶皱”的**快速参数对照表**（宽度、边缘工艺、适用场景、卷轴规格、起售价），也没有**热门热销丝带单品直达区**，用户必须再点一次才能看到具体颜色和价格。
2. **面包屑视觉与结构化数据不一致**：英文版视觉面包屑（L138）指向 `/collections`（`All collections`），而 JSON-LD 面包屑（L122–125）是 `One Silk Ribbon (/) → Mulberry Silk Ribbons`，两者层级不统一。
3. **卡片缺少起售价**：`RibbonHouseCards.jsx` 未展示 `From £X`（仅首页单独写了）。

#### 优化调整建议
- **P1**：新增 **“三种真丝丝带一眼对比表”**（宽度范围、边缘手感、最佳用途、起售价）与 **“人气丝带精选（4–8 款跨系列热销色）”** 商品网格；在 `RibbonHouseCards` 补齐起售价展示；统一视觉面包屑与 JSON-LD 面包屑层级。
- **P2**：在页面底部增加 3–4 条丝带专属 FAQ 速答（如“真丝丝带会褪色/散边吗？”“捧花需要多宽？”）并链至 `/faq` 与 `/ribbon-guide`。

---

### 4. 标准系列列表页（`/collections/[slug]`）
**涉及文件**：`app/collections/[slug]/page.jsx`、`app/collections/[slug]/CollectionClient.jsx`

#### 页面定位与现状
承接 `fine-silk-ribbons`、`hand-frayed-silk-ribbons`、`vintage-inspired-ribbons`、`handcrafted-adornments`、`studio-tools` 等系列列表，支持 `revalidate = 60`、空系列自动 `noindex`、完整的 `CollectionPage` + `ItemList` JSON-LD，内置三大丝带馆互切导航与底部的 `CollectionGuide`。

#### 发现的主要问题
1. **完全缺少筛选能力，仅提供排序（核心逛店瓶颈）**：`CollectionClient.jsx` L96–107 只有 Featured / Price / Name 排序。面对几十种颜色的细丝带和手撕丝带，顾客**无法按色系（白/象牙、粉/裸色、绿/鼠尾草、蓝、红/酒红、中性大地）、宽度（2mm/4mm/7mm/25mm/38mm）或“仅看有货”筛选**。
2. **商品卡片信息过薄**：L119–137 仅展示单张图、标题、`From £X`；缺少**色卡圆点预览、可选规格数、低库存/售罄标记、悬停切第二张图**，也未将排序状态同步到 URL（进商详再后退会重置排序）。
3. **多语言与跨系列导流遗漏**：L110 `No products found`、L143–154 工作室工具交叉推荐块以及 L168–183 `CollectionGuide` 全部未包裹 `<T>`；手撕捧花丝带页没有对应的木轴/定制染色交叉推荐。

#### 优化调整建议
- **P1**：
  - 扩展 `getCollectionSkuRows`（保持低开销）同时返回每个商品的 `colourHexes`（前 4 个）、`widths`、`anyInStock`，在系列页前端提供**色系、宽度与“仅看有货”快速筛选胶囊**，并同步排序/筛选状态至 URL Query。
  - 丰富商品卡片：展示色卡圆点、多规格数（如 `5 widths` / `12 shades`）与 `Sold out` 徽标；桌面端支持悬停预览第二张细节图。
  - 为 `hand-frayed-silk-ribbons` 补充交叉推荐（搭配木轴或婚礼定制染色 `/bespoke`）；补齐空态、交叉推荐与 `CollectionGuide` 的 `<T>` 翻译。
- **P2**：在系列页 `CollectionGuide` 旁补充 1 条直达对应色系/婚礼或刺绣场景 Journal 文章的图文卡片。

---

### 5. 真丝面料馆（`/collections/silk-fabric`）
**涉及文件**：`app/collections/[slug]/page.jsx`、`components/fabric/FabricCollectionClient.jsx`

#### 页面定位与现状
按米裁剪的真丝面料专区，提供“按布种 / 按用途 / 按姆米克重”三大导览入口及多维联动筛选器（Fabric type / Use / Weight / Width / Colour），支持 URL 参数持久化筛选。

#### 发现的主要问题
1. **全组件几乎未接入 `<T>` 多语言**：仅 `<ProductName>` 翻译，所有标题、筛选标签、规格词（`per metre`、`wide`、`Good for`、`Sold by the metre`、`Clear all`）均硬编码英文。
2. **首屏到真实商品网格的滚动距离过长**：访客进入后需连续滚过 Hero + `Three ways in` + `Way in 01` + `Way in 02` + `Way in 03` 共 **4 个导览大块**，才能看到 `#fabric-library` 里的实际面料商品，容易在找到商品前流失。
3. **缺少排序与样布申请入口**：面料库仅有筛选，没有“按每米单价/克重排序”；真丝面料单价高且依赖手感垂坠，缺少“申请色卡/样布（Request Swatches）”的转化入口。

#### 优化调整建议
- **P1**：
  - 优化版面顺序：将紧凑的“快捷布种/用途胶囊 + `#fabric-library` 可筛选商品网格”前移至首屏下方紧邻位置（或在 Hero 内放“Jump to all fabrics”主 CTA），将详细导览块精简或置于网格之后。
  - 在 `#fabric-library` 增加排序下拉（Featured / Price per metre / Momme weight）与移动端可折叠的“Filter（已选 N 项）”抽屉，避免移动端先滚过长筛选区。
  - 增加 **“需要看实样？联系申请面料小样 / 定制色卡”** CTA 引导至 `/contact?subject=Fabric+Swatch+Request` 或 `/bespoke`。
  - 补全组件内所有固定文案的 `<T>` 翻译。
- **P2**：在面料卡片展示可选颜色圆点预览（最多 5 个 + `+N`）。

---

### 6. 真丝面料布种专题页（`/collections/silk-fabric/types/[type]`）
**涉及文件**：`app/collections/silk-fabric/types/[type]/page.jsx`

#### 页面定位与现状
按面料品种（如 Charmeuse、Crepe de Chine、Habotai 等）生成的 SEO 专题着陆页，具备 `CollectionPage` + `ItemList` + `BreadcrumbList` JSON-LD 与布种选购指南。

#### 发现的主要问题
1. **已查询价格却未在卡片展示**：L37 `readActiveSkuRows` 已查出 `price_gbp`，但商品卡片（L129–145）仅渲染了图、名和 `type · weight · width`，**遗漏了 `From £X / metre`**，用户必须点进详情才能获知价位。
2. **缺少同级布种互切与客户端筛选/多语言**：用户看完当前布种只能退回总库，无法直接横向切换其他布种；页面未接入 `<T>`，且 `Language.jsx` 路径白名单未覆盖 3 段面料路径。

#### 优化调整建议
- **P1**：在每个面料卡片补上起售价（`<MarketPrice>` + `/ metre`）与可选色数；页头增加横向 **其他布种快速切换导航**（复用 `fabricTypePages`）；在 `Language.jsx` 白名单补全 `/collections/silk-fabric/types/[^/]+` 并补 `<T>`。
- **P2**：增加按姆米克重/价格的轻量排序或筛选条。

---

### 7. 标准商品详情页（`/collections/[slug]/[productSlug]`）
**涉及文件**：`app/collections/[slug]/[productSlug]/page.jsx`、`app/collections/[slug]/[productSlug]/ProductClient.jsx`

#### 页面定位与现状
丝带/饰品/工具核心成交页。服务端读取 `?sku=` 精确输出 SSR 价格、库存、`og:type=product` 和 `ProductGroup` / `OfferShippingDetails` / `MerchantReturnPolicy` 结构化数据；支持细丝带多色家族和木轴多尺寸家族切换、加购与立即购买、详情/护理/配送三标签页及同系列推荐。

#### 发现的主要问题
1. **规格选择交互陈旧且隐藏售罄状态（核心 CRO 瓶颈）**：
   - `ProductClient.jsx` L384–410 所有属性（宽度、长度、颜色）全用原生 `<select>` 下拉框，隐藏了可选规格并增加点击成本；且下拉选项**不标明 `(Sold out)` 或禁用**，顾客选完才知道没货。
   - 商品售罄时（L450）按钮仅变灰不可点，**无“到货通知（Back in Stock）”邮箱订阅**或“查看相近颜色”承接。
2. **主图与移动端购买体验不足**：
   - 主图不支持点击放大灯箱（Lightbox）与移动端左右滑动切图（`cursor: 'default'`，仅下方有独立高清图外链）；
   - 移动端滑至详情区后缺少**底部吸底加购条（Sticky Add-to-Basket）**；
   - 点击 `Buy Now`（L286）调用 `addItem` 会将 `isOpen` 置为 `true`（`lib/cart.js` L51），导致跳转 `/checkout` 前购物袋抽屉短暂闪出；
   - 切换属性未 `replaceState` 更新 URL `?sku=`，复制链接分享无法保留所选规格。
3. **视觉字号、A11y 与信任感瑕疵**：
   - 多处按钮与标签字号写死 `fontSize: 9`（L363/386/446/458/491/512 等），在移动端偏小难读；
   - 详情 Tab（L487–497）用普通 `button[aria-pressed]` 而非标准 WAI-ARIA `role="tablist"` / `role="tab"` / `role="tabpanel"`；
   - 缺少客户评价模块与大批量/婚礼定制引流提示（如“需要 10 卷以上或定制配色？咨询 Bespoke”）；
   - `colourNote`、规格键值与护理 HTML 在非英语下未翻译；`getRelatedProductCards` 每次查全系列并固定取前 4 款，导致同系列几乎所有商品下方的推荐完全雷同，且性能可优化。

#### 优化调整建议
- **P1**：
  - 将宽度、长度等低基数属性从 `<select>` 升级为**可视化按钮胶囊**（颜色类升级为色块/缩略图圆点），直观标识售罄项（虚线/灰态+提示）；切换完整规格后同步 `window.history.replaceState` 更新 `?sku=`。
  - 售罄 SKU 下方提供 **“到货提醒（Notify me when back in stock）”** 表单或一键推荐同系列有货相近色。
  - 给主图增加**点击缩放灯箱 + 移动端触摸滑动手势**；移动端滚动过 Buy Box 后展示**吸底加购条**；给 `cart.addItem(item, { openDrawer: false })` 增设参数，消除 `Buy Now` 抽屉闪现。
  - 调大 9px 文案至 ≥ 11px；规范详情 Tab 为 WAI-ARIA Tabs；在 Buy Box 下方增加大批量/婚礼定制轻提示（链至 `/bespoke`）。
- **P2**：优化相关推荐逻辑（按同色系/相邻排序轮换 + 跨品类搭配，如细丝带推荐绣绷、手撕丝带推荐木轴），并限制 SQL 查询范围避免每次扫全系列；引入真实买家评价展示。

---

### 8. 真丝面料商品详情页（`/collections/silk-fabric/[productSlug]`）
**涉及文件**：`components/fabric/FabricProductClient.jsx`

#### 页面定位与现状
按米销售（1m 起购、0.1m 递增、校验最大连续剪裁米数 `maxCutM`）的专业面料详情页，具备色卡悬停低优先级预加载、连续剪裁库存计算与“目录预览（`catalogueOnly`）”只读态。

#### 发现的主要问题
1. **缺少转化闭环与标准商详能力**：
   - 仅有 `Add to Basket`，**缺少 `Buy Now`** 按钮（与 `ProductClient` 不一致）；
   - `FabricCatalogueDetail`（L47–108）提示“暂未开放线上购买”，但**没有任何“询盘/预订/申请色卡”按钮**，形成转化死胡同；
   - **完全缺少面料护理与缩水说明**（真丝成衣买家极度关注是否需预缩、干洗或手洗）及**常见服饰用料参考表**（围巾、衬衫、斜裁连衣裙大致需几米）。
2. **多语言与配送文案断层**：组件内几乎全硬编码英文，且 L368 运费直接拼英文字符串而未复用 `ProductClient` 的 `translatedDelivery`。
3. **织纹检视不足**：真丝面料极度依赖近距离看光泽与织纹，缺少点击放大镜/灯箱看大图能力。

#### 优化调整建议
- **P1**：
  - 为 `FabricCatalogueDetail` 增加“Enquire / Request Swatch” CTA（带当前面料名跳转 `/contact` 或 `/bespoke`）；
  - 为可售面料补充 `Buy Now` 按钮、**“面料护理与预缩提示”** 与 **“参考用料指南（Yardage Guide）”** 折叠区；
  - 接入点击放大看高清织纹灯箱；补全 `<T>` 与 `translatedDelivery` 多语言支持。
- **P2**：在颜色色卡旁增加“申请实样色卡”辅助引导；支持切换色卡时同步 URL `?sku=`。

---

### 9. 旧版商品重定向页（`/products/[slug]`）
**涉及文件**：`app/products/[slug]/page.jsx`

#### 页面定位与现状
承接原 Shopify 历史商品链接，通过 `LEGACY_PRODUCT_SLUGS`、细丝带/木轴拆分映射与 `findRenamedProduct` 执行 301 永久重定向至当前 `/collections/[collection]/[slug]`，实现规范。

#### 发现的主要问题与建议
- **P2**：逻辑稳健，建议定期结合 Sentry / Vercel 404 日志核查是否仍有未映射的历史 Shopify 商品 URL（如旧 `?variant=` 外链），及时补充至别名映射或后台改名记录表。

---

## 二、转化漏斗、订单与用户账户页面（Conversion & Account）

### 10. 结账页（`/checkout`）
**涉及文件**：`app/checkout/layout.jsx`、`app/checkout/page.jsx`、`lib/checkout-form.js`、`lib/checkout-countries.js`、`lib/checkout-browser.js`、`packages/core/components/ShellWrapper.jsx`

#### 页面定位与现状
两步式结账页（`details` 收货信息 → `payment` 选 Stripe/PayPal 支付），`noindex/nofollow` 且禁用 GA4；支持游客结账、已登录默认地址自动预填、实时国家运费与优惠码校验、幂等防重与失败草稿恢复。

#### 发现的主要问题
1. **前后端校验矛盾与加拿大区号缺失（P0）**：
   - `checkout/page.jsx` L272 前端强制要求填写手机号，但 `lib/checkout-form.js` L14 声明 `phone` 为非必填，且占位符写死英国号段 `07700900123`；前端 `validEmail`（L41）与后端正则（L23）也不一致。
   - `lib/checkout-countries.js` L30 按 `dialCode` 去重导致 **`+1` 只保留了 United States，区号下拉完全没有 Canada**。
2. **转化干扰、库存报错无改袋入口、移动端摘要沉底（P0）**：
   - `ShellWrapper.jsx` L20–28 在 `/checkout` 仍渲染完整全站导航与页脚，增加跳出分散注意力；
   - L568–572 库存不足报错让用户返回购物袋调整，却**没提供一键打开购物袋按钮**；
   - 移动端（`<960px`）订单摘要与优惠码输入框沉至页面最底，顶部仅有一个页内锚点链接，体验割裂。
3. **多语言/多币种与支付/草稿体验不足（P1）**：
   - 约 30 处报错、按钮态、步骤文案未包 `<T>`/`t()`；商品行价、运费与免邮差额仅显 GBP，仅总价下有本币估算，且顶栏 `MarketSelector` 在此页隐藏；
   - 支付选项用系统 Emoji `'🅿'`/`'💳'` 替代规范矢量图标；`Returns policy applies`（L659）为纯文本未链至 `/shipping-returns`；
   - 已登录多地址用户只能用默认地址，无法快速切换其他已存地址；`takeCheckoutDraft()` 读一次即删，用户从支付页点浏览器后退或刷新后草稿丢失。
4. **语义、A11y 与对比度（P1/P2）**：第 1 步未包 `<form onSubmit>` 不能回车提交；支付组未用 `<fieldset>`/`<legend>`；选填项 `line2` 空值失焦仍显示绿勾；旧 `--gold`/`--taupe` 对比度低于 AA；循环内重复 `new Intl.DisplayNames`；hydration 期间白屏无 spinner。

#### 优化调整建议
- **P0**：统一前后端手机号与邮箱校验规则并按国家展示电话格式提示；修复区号下拉显示 `+1 (US / Canada)` 或按国家列示；库存不足报错块直接放置“Edit Basket”按钮唤起购物袋；移动端顶部将 `View order summary` 升级为**可展开/收起的订单摘要+优惠码折叠面板**。
- **P1**：在 `ShellWrapper` 为 `/checkout` 启用无干扰**极简结账顶栏**（Logo + 返回购物袋 + 安全图标）和精简版权底栏；补全所有报错/按钮/国家名的多语言翻译；将 Emoji 换为规范支付 SVG 徽标（Visa/Mastercard/Apple Pay/PayPal）；把 `Returns policy applies` 改为新窗链接 `/shipping-returns`；为多地址登录用户增加下拉选址；草稿保留至确认页再清理；用 `<form>` / `<fieldset>` 重构并替换为 `--osr-gold`/`--osr-muted`。
- **P2**：`useMemo` 缓存 `Intl.DisplayNames`；hydration 等待态展示居中 spinner。

---

### 11. 订单确认页（`/order-confirmed`）
**涉及文件**：`app/order-confirmed/layout.jsx`、`app/order-confirmed/page.jsx`、`app/order-confirmed/OrderConfirmedClient.jsx`、`app/api/order-status/route.js`

#### 页面定位与现状
服务端将 `?proof=`/`?session_id=` 安全交换为 HttpOnly Cookie 防泄密；客户端轮询 `/api/order-status`（最多 15 次×2s），核对 `checkoutRef` 后精准清空未改动的购物袋、欢迎券与草稿。

#### 发现的主要问题
1. **轮询超时无重试 & 非确认态裸页面且不显单号（P0）**：轮询 30 秒仍 `pending` 则静默停止且无刷新按钮；`checking`/`pending`/`unavailable`/`refunded`/`cancelled`/`invalid` 状态（L89–103）渲染无卡片包装的裸标题与裸链接，且**不显示 `orderNumber`**。
2. **缺订单核对摘要 & 流失游客转会员机会（P0）**：`/api/order-status` 仅返回状态，确认页看不到**买了什么、付了多少钱、寄往哪个城市**；未区分游客与已登录会员，游客无法一键注册自动归户订单（后端 `claimGuestOrders` 已就绪），老会员无直达 `/account/orders` 按钮。
3. **与欢迎弹窗未联动（P1）**：`WelcomePopup.jsx` L89 依赖 `localStorage['osr_popup'].purchased` 停止向已购客户推首单 10% 弹窗，但确认页**从未写入 `purchased: true`**。
4. **多语言、编码与对比度（P1/P2）**：全页未接入多语言；L143 `/track-order?order=${orderNumber}` 漏 `encodeURIComponent`；订单号不可一键复制；卡片内 `--taupe` 配 `--sand` 对比度仅 2.4:1。

#### 优化调整建议
- **P0**：统一美化所有非 `confirmed` 状态卡片（展示 `orderNumber`、加载 spinner、超时/失败时提供“Check status again”重试按钮）；扩展 `/api/order-status`（受现有 HttpOnly Cookie 保护）返回脱敏订单摘要（商品行、实付总额、收货城市/国家）并在确认卡展示。
- **P1**：确认后写入 `localStorage` `{ purchased: true }` 避免老客再被首单弹窗打扰；基于 `useAuth()` 为游客展示“一键创建账号追踪此订单”引导，为会员提供“View in My Orders”；接入多语言、补 `encodeURIComponent` 与“Copy order number”按钮。
- **P2**：将卡片说明色改为 `--osr-muted`/`--deep`，SVG 补 `aria-hidden="true"`。

---

### 12. 自助查单页（`/track-order`）
**涉及文件**：`app/track-order/layout.jsx`、`app/track-order/page.jsx`、`app/api/tracking/route.js`

#### 页面定位与现状
双因子校验（订单号 + 下单邮箱）自助追踪页，后端整合限流、AfterShip 实时轨迹与本地存档兜底。

#### 发现的主要问题
1. **格式 Bug + 丢弃高价值字段 + 异常物流无警示（P0）**：
   - `track-order/page.jsx` L189 `{ev.location} · {ev.date}` 当 `location` 为空时会渲染畸形的 `" · 12 Dec 2026"`；
   - API 已返回脱敏 `shippingName`/`shippingCity`/`shippingCountry` 与 `stale`/`degraded` 降级标记（`api/tracking/route.js` L398–405），但前端全部丢弃，承运商接口降级时用户毫无感知；
   - `AttemptFail`/`Exception`/`Expired` 异常物流状态无醒目警示条与带订单号的客服联系入口；运单号不可复制且无承运商官网外链；
   - 未接入 `useAuth()`，已登录用户从确认页跳来仍须手动输邮箱。
2. **输入边界、限流提示与多语言/A11y（P1/P2）**：纯空格提交静默无报错；429 限流未读取后端 `Retry-After` 秒数；全页未多语言；时间线未用 `<ol>`/`<li>`；`--taupe` 对比度仅 2.4:1~3.1:1；`layout.jsx` 同时配 `noindex` 与完整 SEO 描述/canonical 策略略矛盾。

#### 优化调整建议
- **P0**：修复 L189 为 `[ev.location, ev.date].filter(Boolean).join(' · ')`；接入 `useAuth()` 自动预填登录用户邮箱并提供直达 `/account/orders` 快捷入口；渲染收件人城市/国家与 `stale`/`degraded` 提示；为异常物流增加醒目告警与预填订单号的联系按钮；为运单号增加复制按钮与承运商外链。
- **P1**：空字符提交报错、429 展示倒计时秒数、接入多语言、替换 `--taupe` 为 `--osr-muted`、时间线改语义列表 `<ol>`/`<li>`。
- **P2**：明确是否开放搜索引擎收录以承接品牌查单搜索，否则将 `canonical` 置 `null`。

---

### 13. 登录与注册页（`/login`）
**涉及文件**：`app/login/layout.jsx`、`app/login/page.jsx`、`packages/core/lib/auth.js`、`app/api/auth/callback/route.js`

#### 页面定位与现状
邮箱密码登录/注册 + Google OAuth + 忘记密码弹窗，含 `safeNextPath` 跳转防护。

#### 发现的主要问题
1. **忘记密码弹窗报错即卸载表单（P0 Bug）**：`login/page.jsx` L179–190 只要 `forgotMsg` 有值（含必填报错或发送失败）就卸载输入框与按钮，用户无法重试；点击遮罩无法关闭。
2. **表单语义、注册校验与 OAuth 缺口（P0）**：未用 `<form onSubmit>` 不利密码管理器自动填充；注册模式无 ≥8 位密码长度校验、无密码可见切换、未 `.trim()`；`signUpWithEmail` 未传 `emailRedirectTo` 导致从 `/checkout` 注册验证后丢回跳路径；Google 登录无 loading/防连点与错误处理；OAuth 回调 `?error=no_code` 未处理。
3. **多语言空转与 CRO 缺失（P1）**：页面写了 `<T>`，但 `Language.jsx` 未将 `/login` 纳入白名单导致全部失效；加载态 `return null` 首屏白屏；注册缺少条款与隐私链接；从 `/checkout` 进入时未提示可返回游客结账。

#### 优化调整建议
- **P0**：区分忘记密码 `forgotError` 与 `forgotSent`，错误时保留表单并支持点击遮罩关闭；改用标准 `<form onSubmit>`；注册增加 ≥8 位密码校验、显示/隐藏密码按钮与 `.trim()`；`signUpWithEmail` 传递含 `next` 的 `emailRedirectTo`；补齐 Google OAuth loading/防重与全量 `?error=` 映射。
- **P1**：将 `/login` 加入 `Language.jsx` 白名单并补全缺失 `<T>`；加载态显示居中 spinner 消白屏；注册模式补条款/隐私链接、成功态加“重发验证邮件”；来源为 `/checkout` 时展示“继续游客结账”链接。
- **P2**：补齐按钮 `type`、Google SVG `aria-hidden` 与底部切换按钮 44px 触控高度。

---

### 14. 认证回调过渡页（`/auth/confirm`）
**涉及文件**：`app/auth/layout.jsx`、`app/auth/confirm/page.jsx`

#### 页面定位与现状
客户端组件读取 `?next=` 后执行 `router.replace(next)`。

#### 发现的主要问题与建议
- **P1**：仅作跳转却渲染完整 React + `ShellWrapper`（Navbar/Footer/CartDrawer），增加 JS 开销和闪烁，且 JS 异常时永久卡在 `"Signing you in…"` 无手动链接。建议改为 **Server Component** 直接 `redirect(safeNextPath(next))` 实现零闪烁秒跳（或至少移除外壳并增加手动继续链接）。
- **P2**：若保留过渡 UI，补齐 `aria-busy="true"` 与无障碍语义。

---

### 15. 账户外壳与概览页（`/account`）
**涉及文件**：`app/account/layout.jsx`、`packages/core/components/AccountLayout.jsx`、`app/account/page.jsx`

#### 页面定位与现状
所有 `/account/*` 子页共享的认证容器、侧边栏导航及总览统计页（欢迎语 + 3 张指标卡 + 最近 3 笔订单）。

#### 发现的主要问题
1. **已保存地址数硬编码破折号 & 导航高亮 Bug（P0）**：
   - `account/page.jsx` L36 `Saved Addresses` 卡片值写死 `'—'`；
   - `AccountLayout.jsx` L122 用 `pathname === href` 严格相等判断，进入 `/account/orders/[id]` 时侧边栏 **`My Orders` 不高亮**；
   - L59 重定向未对 `pathname` 做 `encodeURIComponent`；Sign Out 无 loading/防连点且退登后被副作用带到 `/login?next=/account/...`。
2. **移动端布局挤压与 Metadata 重复（P1）**：
   - `<= 768px` 整块侧边栏堆在主内容上方把正文挤出首屏；3 张统计卡在 `<= 600px` 呈 2+1 布局留半行空白；导航链接与登出按钮高度不足 44px；头像缺 `referrerPolicy="no-referrer"` 与加载失败 `onError` 回退；
   - 全部 5 个子页共用父 `layout.jsx`，页面标题全部是 `My Account` 且 `canonical` 全指 `/account`；全账户域未接入多语言。

#### 优化调整建议
- **P0**：概览页并行读取地址总数替换 `'—'`；修正 `AccountLayout` 活跃态为前缀匹配（`/account` 除外）；对 `next` 参数做 `encodeURIComponent`，主动登出时增加 loading 并明确跳回 `/` 或 `/login`。
- **P1**：移动端将侧边栏改造为顶部单行用户信息 + 横向滚动导航 Tab；移动端统计卡改单列或末卡跨两列；为 `orders`/`addresses`/`profile`/`reset-password` 补独立 `title` 并将 `canonical` 设 `null`；头像加 `referrerPolicy` 与 `onError`；确保触控高度 ≥ 44px。
- **P2**：补齐 `<nav aria-label>`、spinner `role="status"`、替换白底 `--taupe` 为 `--osr-muted` 并迁出内联 `<style>`。

---

### 16–17. 我的订单列表与详情页（`/account/orders`、`/account/orders/[id]`）
**涉及文件**：`app/account/orders/page.jsx`、`app/account/orders/[id]/page.jsx`、`components/AccountOrdersError.jsx`、`components/OrderStatusBadge.jsx`、`lib/use-account-orders.js`

#### 页面定位与现状
订单列表（含游客订单自动归户与状态筛选）与单笔订单详情（进度、物流轨迹、商品明细、地址、支付信息）。

#### 发现的主要问题
1. **已送达订单进度条空白 Bug & 列表筛选漏状态（P0）**：
   - `orders/[id]/page.jsx` L12–17 `STEPS` 仅有 `['pending', 'paid', 'shipped']`，缺少 `'delivered'`，导致已送达订单渲染出空白色卡片；
   - `orders/page.jsx` L10 `FILTERS` 漏掉 `refunded` 与 `pending`，已退款订单无法筛选。
2. **会话过期恢复断层（P0）**：`AccountOrdersError.jsx` L7–15 在 `session-expired` 时不渲染操作按钮；详情页未复用该组件，401 后仍显示无效的 `Retry loading order`。
3. **售后、追踪与复购能力缺失（P1）**：
   - 后端已返回 `tracking_url`、`shipped_at`、`delivered_at`，前端全部未展示，且详情页不触发 AfterShip 实时查询也**无直达 `/track-order?order=...` 按钮和运单号复制按钮**；
   - 商品明细不可点击跳转商品页，无“一键复购（Reorder）”、无“打印收据（Print Receipt）”与带订单号的客服入口；
   - 地址国家直接渲染原码（`GB`/`US`）；`useAccountOrders` 与详情页依赖 `user` 对象引用，Token 自动续期时会触发重载闪烁；列表筛选按钮高度不足 44px 且缺状态计数。

#### 优化调整建议
- **P0**：将 `OrderProgress` `STEPS` 补全至 `['pending', 'paid', 'shipped', 'delivered']`；列表筛选补 `refunded`（及有数据时显 `pending`）；在 `AccountOrdersError` 为会话过期提供“Sign in again”按钮并在详情页统一复用。
- **P1**：物流区展示承运商外链 `tracking_url`、复制单号按钮及实时追踪链接 `/track-order?order=...`；展示发货/送达时间与国家全称；增加“Print Receipt”与带订单号客服链接；将请求依赖收敛至 `user?.id` 防续期闪烁；筛选胶囊增至 `min-height: 44px` 并显示数量（如 `Paid (2)`）。
- **P2**：在订单明细关联商品 slug/SKU 支持点击回商品页与“Buy Again”复购；面包屑改 `<nav aria-label="Breadcrumb">`，优化窄屏费用明细对齐。

---

### 18. 收货地址管理页（`/account/addresses`）
**涉及文件**：`app/account/addresses/page.jsx`、`lib/account-request.js`

#### 页面定位与现状
收货地址增删改查及默认地址设置，支持 US/CA/AU 州/省联动。

#### 发现的主要问题
1. **校验严重缺漏 + 错显重试按钮 + 精准报错被吞（P0）**：
   - `saveAddress`（L117–125）仅校验了 `admin_area1`，完全不校验姓名、地址行、城市和邮编（未复用 `checkoutPostcodeError` 与 `noPostcode` 规则）；
   - `lib/account-request.js` L12–15 统一丢弃后端 400 的具体 `data.error`；
   - L168–170 表单校验失败时也在报错条后渲染了 **`Retry loading` 按钮**；国家列表未过滤已暂停配送国家。
2. **交互摩擦与自动填充缺失（P1）**：删除使用原生 `window.confirm`；无卡片快捷“设为默认”按钮；未包 `<form>` 且几乎所有输入框缺少 `autoComplete` 属性；两列布局缺少移动端单列断点；Token 刷新引发重载闪烁；按钮高度不足 44px。

#### 优化调整建议
- **P0**：复用 `/checkout` 的邮编/州省/必填校验逻辑；分离 `loadError` 与 `formError`（仅加载失败显示 `Retry loading`）；更新 `lib/account-request.js` 在 400/422 时透出后端安全错误文案；标注或过滤已停发国家。
- **P1**：包入 `<form onSubmit>` 并补齐标准 `autoComplete`；用内联确认或品牌弹窗替代 `window.confirm`；增加“Set as default”快捷操作；补充 `<600px` 单列响应式与 `user?.id` 防抖。
- **P2**：按钮补 `type` 与 44px 高度、展开表单自动聚焦首框、替换 `--taupe` 为 `--osr-muted`。

---

### 19. 个人资料页（`/account/profile`）
**涉及文件**：`app/account/profile/page.jsx`、`app/api/user/profile/route.js`

#### 页面定位与现状
编辑 `first_name`、`last_name`、`phone` 的个人档案页。

#### 发现的主要问题
1. **改名不同步 Auth 导致界面仍显旧名 + 缺安全与隐私入口（P0）**：`PATCH /api/user/profile`（L81–90）不更新 Supabase `user_metadata.full_name`，保存后侧边栏和首页欢迎语依旧显示旧名字；无“修改密码”入口，无营销订阅偏好与 GDPR 删号说明入口。
2. **与结账页联动断裂 & 表单细节（P1）**：结账页未在无地址时回退读取 Profile 预填姓名/电话；未用 `<form onSubmit>`、无 `autoComplete` 与 `maxLength`、无脏检查；头像缺 `referrerPolicy` 与 `onError`。

#### 优化调整建议
- **P0**：`PATCH /api/user/profile` 同步更新 `user_metadata.full_name` 并在前端刷新会话；新增“Security / Change Password”与“Email Preferences & Account Deletion（GDPR）”区块。
- **P1**：结账页无默认地址时回退读取 Profile；包入 `<form>`、补 `autoComplete`/`maxLength`、加未修改禁用保存按钮与头像容错。
- **P2**：按钮补 `type` 与 44px 高度，白底 `--taupe` 换 `--osr-muted`。

---

### 20. 重置密码页（`/account/reset-password`）
**涉及文件**：`app/account/reset-password/page.jsx`、`app/api/auth/recovery/route.js`

#### 页面定位与现状
独立居中卡片，支持跨浏览器 `?token_hash=` 服务端验证、PKCE `?code=` 交换及密码更新。

#### 发现的主要问题
1. **无参数访问干等 15 秒 + 表单缺陷（P0）**：未登录直接打开该页时没有任何令牌参数，`verify()` 不报错也不成功，用户被迫干等 15 秒超时；未包 `<form>`、缺 `autoComplete="new-password"` 与可见切换、缺 `submittingRef` 防双击及 `setTimeout` 卸载清理。
2. **精准错误被吞 & Metadata 错配（P1）**：L36–38 针对过期/无效令牌抛出的精准消息在 L57 `.catch()` 中被吞掉改写成笼统文案；继承父级 `layout.jsx` 导致 `<title>` 为 `My Account` 且 `canonical` 指向 `/account`；硬编码非标准色值 `#F5F3F0`。

#### 优化调整建议
- **P0**：无任何恢复参数且无会话时将等待兜底缩短至 2–3 秒并给出明确引导；改用 `<form onSubmit>`，补齐 `autoComplete="new-password"`、密码可见切换、密码规则说明与防双击/定时器清理。
- **P1**：在 `.catch(err)` 保留精准错误文案；新增 `app/account/reset-password/layout.jsx` 设置独立 `title: 'Reset Password'`、`noindex` 与 `canonical: null`；统一用 CSS 变量与 44px 点击热区。
- **P2**：验证中展示 spinner，更新成功后提供“立即进入账户”手动按钮。

---

### 21. 邮件退订页（`/unsubscribe`）
**涉及文件**：`app/unsubscribe/page.jsx`、`app/api/unsubscribe/route.js`

#### 页面定位与现状
采用两步 GET 确认 + POST 写库架构（防邮件扫描器误退订），设 `referrer: 'no-referrer'` 与 `noindex`，合规设计思路优秀。

#### 发现的主要问题
1. **运行时 Bug：服务端异常时向浏览器直接吐原始 503 JSON（P0）**：`api/unsubscribe/route.js` L65–67、L88–90 在 `fromConfirmForm = true` 且数据库报错时直接返回 `NextResponse.json(..., { status: 503 })`，未 `303` 回跳错误页面。
2. **死胡同体验与已退订状态未识别（P1）**：成功/失败/无效态均无返回首页或逛店按钮；已退订用户重点链接仍显示退订表单；原生提交按钮无防连点禁用态；L33 硬编码 `paddingTop: 68` 未兼容移动端安全区；结果块缺 `role="status"`/`role="alert"`，按钮未满 44px。

#### 优化调整建议
- **P0**：修复 `api/unsubscribe/route.js` 的 `unavailable()`，表单请求失败时返回 `303` 重定向至 `/unsubscribe?error=unavailable`，仅 API 请求返回 503 JSON。
- **P1**：所有结果态增加返回首页/全系列按钮；GET 时查库若已退订则直接提示“您已退订”；封装提交按钮防连点；改用 `calc(var(--osr-nav-h) + 12px)`、补无障碍角色与 44px 按钮高度。
- **P2**：显式声明 `export const dynamic = 'force-dynamic'` 并规划多语言支持。

---

## 三、品牌故事、B2B 定制、指南、内容与法律政策页（Brand, Content & Policy）

### 22. 品牌故事页（`/about`）
**涉及文件**：`app/about/page.jsx`

#### 页面定位与现状
静态/ISR（`revalidate = 3600`）品牌叙事页，从 `site_images` 读 7 张品牌图，含 `AboutPage` + `BreadcrumbList` JSON-LD 与场景卡片。

#### 发现的主要问题
1. **转化内链错配（P0）**：`MADE_FOR[0]` 场景为 `"Weddings — For bouquets, invitations..."`，链接却指向 `/collections/fine-silk-ribbons`（2–13mm 刺绣细丝带），**而婚礼捧花主力系列应为 `/collections/hand-frayed-silk-ribbons`**；整页也遗漏了 `vintage-inspired-ribbons`、`silk-fabric`、`/bespoke`、`/ribbon-guide` 和 `/journal`。
2. **图片 SEO 与标题语义（P1/P2）**：7 处图片 `alt` 仅复用章节标题无材质/场景信息；`about_main` 漏 `loading="lazy"`；9px 眉标误用 `<h2>` 而正标题用 `<h3>`；叙事人称在 `"I"` 与 `"we"` 间切换；`aboutJsonLd` 缺 `primaryImageOfPage`。

#### 优化调整建议
- **P0**：将 `MADE_FOR[0]`（Weddings）链接修正为 `/collections/hand-frayed-silk-ribbons`（并可增补 Embroidery 卡片指向 `fine-silk-ribbons`）。
- **P1**：补充指向 `/bespoke`、`/ribbon-guide` 及有货时动态展示的 `/collections/silk-fabric` 入口；重写 7 处图片 `alt` 为含材质与工艺的描述；修正 `<h2>`/`<h3>` 语义层级。
- **P2**：在 JSON-LD 注入动态 `image: imgMap.about_hero`，统一品牌叙事人称。

---

### 23. B2B 定制与批发页（`/bespoke`）
**涉及文件**：`app/bespoke/layout.jsx`、`app/bespoke/page.jsx`、`lib/contact-request.js`

#### 页面定位与现状
承接定制染色、定制尺寸与批发（含 `/wholesale` 308 导流）询盘，使用 `Service` + `BreadcrumbList` JSON-LD，表单提交至 `POST /api/contact`。

#### 发现的主要问题
1. **B2B 承接能力与信息极度单薄（P0/P1）**：表单仅有 Name/Email/Message 3 个通用框，缺少询盘类型（Bespoke vs Wholesale vs Sample）、公司/行业、目标色/宽度/数量、期望交期；整页零实物案例图、零合作流程、零批发阶梯/样品说明。
2. **口径冲突、对比度与移动端留白（P0）**：
   - L65 `"Bespoke Minimum: No minimum"` 与 `faq-data.js` L42（需按色号确认 production minimum）口径有落差；L92 `"within a few working days"` 与自动回复邮件 `"within 2 working days"` 矛盾；
   - L133 发送成功按钮 `--gold` 配白字对比度仅 2.57:1；L95–100 邮箱为不可点击纯文本；Hero 内联 `padding: '80px 60px 48px'` 漏了移动端收窄规则；
   - `<form>` 缺 `noValidate` 致自定义校验难生效，成功后不清空表单也无重发按钮；`lib/contact-request.js` L7 未防御 502 HTML 响应且无请求超时。

#### 优化调整建议
- **P0**：成功按钮换 `var(--osr-gold)`；补移动端 Hero padding 类；邮箱改 `mailto:`；统一回复时效为 `within 2 working days` 并与 FAQ 对齐起订量表述；加固 `lib/contact-request.js` 响应类型检测与 15s 超时。
- **P1**：升级为结构化 B2B 表单（支持 `?type=wholesale` 预选询盘类型，增补公司名/数量/交期字段、加 `noValidate` 与提交成功卡片）；增加“3 步合作流程”和“Wholesale Trade 批发政策”区块，补齐指向 `/collections/silk-ribbons`、`/ribbon-guide`、`/faq` 的内链。
- **P2**：在 `Service` JSON-LD 补充 `areaServed` 与 `inLanguage: 'en-GB'`。

---

### 24. 批发旧路径（`/wholesale`）
**涉及文件**：`app/wholesale/page.jsx`

#### 页面定位与现状
执行 `permanentRedirect('/bespoke')`（308 永久重定向），未进 sitemap，站内无旧内链，SEO 方向正确。

#### 优化调整建议
- **P1**：配合上述 `/bespoke` 升级，强化批发商落地承接体验（可选跳 `/bespoke?type=wholesale`，保持 `/bespoke` canonical 不变）。
- **P2**：将此 308 重定向迁入 `next.config.js` 的 `redirects()` 在边缘层统一处理，省去页面渲染开销并删除冗余文件。

---

### 25. 联系我们页（`/contact`）
**涉及文件**：`app/contact/layout.jsx`、`app/contact/page.jsx`

#### 页面定位与现状
客户咨询双栏表单页，含 `ContactPage` + `BreadcrumbList` JSON-LD。

#### 发现的主要问题
1. **严重对比度不达标（P0）**：全页混用旧 `--gold`/`--taupe`/`--warm`，其中 `(optional)` 标签对比度仅 **~1.5:1** 几乎隐形，成功按钮对比度 ~2.57:1。
2. **表单校验与多语言半成品（P0/P2）**：缺 `EMAIL_RE` 前端邮箱校验、`subject.trim()` 与 `noValidate`；已发送态按钮光标仍为 `pointer`；右侧提醒准备订单号却无对应输入框，且**缺少指向 `/track-order`、`/bespoke`、`/faq`、`/shipping-returns` 的自助分流链接**；部分文案包了 `<T>` 但页面不在白名单且词库无词条，完全空转。

#### 优化调整建议
- **P0**：全页旧 Token 换为 `--osr-gold` / `--osr-muted`；补齐邮箱正则、`subject.trim()`、`noValidate` 与禁用光标；与 `/bespoke` 共用表单校验工具。
- **P1**：右侧信息栏补齐 `/track-order`、`/bespoke`、`/faq`、`/shipping-returns` 内链；支持 `?subject=` 预填并在主题为订单咨询时展示可选 `Order Number` 输入框。
- **P2**：明确是否将 `/contact` 纳入多语言（纳入则补白名单与词库；不纳入则清理无效 `<T>`）。

---

### 26. 常见问题页（`/faq`）
**涉及文件**：`app/faq/page.jsx`、`app/faq/FAQContent.jsx`、`app/faq/faq-data.js`

#### 页面定位与现状
动态读取运费和开放国家列表，输出 `FAQPage` + `BreadcrumbList` JSON-LD，渲染 4 大组 13 题手风琴，后台翻译页已专门接入其词条。

#### 发现的主要问题
1. **后台 FAQ 翻译全站失效（P0 隐蔽 Bug）**：`components/Language.jsx` L39–42 白名单漏了 `/faq`，导致后台辛辛苦苦录入的多语言 FAQ 在前台永远不显示；`FAQContent.jsx` L47–49 底部联系块也漏 `<T>`。
2. **合规口径冲突 & 多币种脱节（P0）**：
   - `faq-data.js` L36 破损处理写 `"within 7 days of receipt"`，与 `shipping-returns` 及英国消费者法 30 天拒收权冲突；L34 退货未引入 `STANDARD_RETURN_DAYS`（14 天）；
   - 运费答案写死 `UK shipping is ...`（仅 GBP），未用 `useMarket()` 随访客国家/币种动态更新。
3. **品类滞后、零可点击内链与性能开销（P1/P2）**：L28 长度说明遗漏复古褶皱丝带与按米裁剪真丝面料；正文中提到的 Care Guide、Shipping & Returns、Bespoke 和邮箱全为死文本不可点击；`force-dynamic` 每次直连数据库且查库失败会 500。

#### 优化调整建议
- **P0**：立即将 `/faq` 加入 `Language.jsx` `translatesContent` 白名单并补全底部 `<T>`；删除破损“7 天内”限制性措辞并引入 `STANDARD_RETURN_DAYS`；运费问答前端接入 `useMarket()` 动态展示当前市场运费与币种。
- **P1**：在 `faq-data.js` 为每题增设结构化 `links` 数组（纯文本 `a` 留给 JSON-LD，页面在答案下方渲染可点链接）；补充复古丝带与按米面料问答；增加分类锚点导航与“Expand all”。
- **P2**：将 `force-dynamic` 升级为带 tag 的 `unstable_cache` 并在 `revalidateSettings()` 联动刷新，增加兜底防 500。

---

### 27. 丝带选购指南（`/ribbon-guide`）
**涉及文件**：`app/ribbon-guide/page.jsx`

#### 页面定位与现状
4 章节纯文字选购指南，输出 `Article` + `BreadcrumbList` JSON-LD。

#### 发现的主要问题
1. **纯文字缺视觉与单位换算盲区（P0/P1）**：作为宽度/边缘/长度指南，**0 图片、0 对照表**；第 2 节全按米（`0.4m`/`10m`）示例，未提示主推手撕丝带实际按 **1/3/5 yards** 售卖及 `1 yard ≈ 0.914m` 换算，易致婚礼顾客算错卷数。
2. **SEO、对比度与内链缺失（P0/P1）**：`Article` JSON-LD 缺 `datePublished`/`dateModified`；`.eyebrow` 用 `--gold` 对比度仅 2.35:1；未链接站内已有的刺绣/捧花 Journal 深度文章与 `/bespoke`。

#### 优化调整建议
- **P0**：修正 `.eyebrow` 为 `var(--osr-gold)`；补齐 `Article` Schema 日期；在第 2 节补充 yard/metre 换算及各系列标准卷长。
- **P1**：增加“系列×宽度×边缘×卷长×场景”图文对照表（配 3 张真实实拍图）；嵌入轻量交互式 **丝带用量计算器**（输入单件用量×件数+余量 → 自动换算 m/yards 并推荐卷数）；补齐 Journal 深度文与 `/bespoke` 内链。
- **P2**：将文中提及的联系/配送文字转为行内 `<Link>`。

---

### 28. 丝带护理指南（`/care-guide`）
**涉及文件**：`app/care-guide/page.jsx`

#### 页面定位与现状
4 步骤（Washing/Drying/Ironing/Storage）纯文字护理页 + Quick Reference 盒，含 `HowTo` + `BreadcrumbList` JSON-LD。

#### 发现的主要问题
1. **重大材质护理盲区，存客诉风险（P0）**：Ironing 章节教人熨平丝带，但**完全未警告 `vintage-inspired-ribbons`（复古褶皱丝带）不可熨烫，否则永久褶皱会被熨毁**！也未写手撕毛边丝带水洗抽丝修剪方式及 `silk-fabric` 真丝面料护理。
2. **Schema 过时 & 内链漏品类（P1）**：Google 已弃用 `HowTo` 富结果，宜补充现代 `Article` Schema（含日期与图片）；正文提到胸针与木轴却未行内链接，且底部链接漏了 `/collections/handcrafted-adornments`。

#### 优化调整建议
- **P0**：在 Ironing 与 Washing 区块增加醒目材质警告框：**Vintage Crinkle 禁熨保褶、Hand-Frayed 浮丝用利剪修剪勿撕扯**。
- **P1**：补充 `silk-fabric` 真丝面料护理段落与 `/collections/handcrafted-adornments`、`/collections/studio-tools` 内链；升级 JSON-LD 为 `Article`（可与 `HowTo` 共存）补齐日期与图片。
- **P2**：增加 4 步页内快捷锚点、护理图标与 `@media print` 速查卡打印样式。

---

### 29. Journal 杂志列表页（`/journal`）
**涉及文件**：`app/journal/page.jsx`

#### 页面定位与现状
文章索引页（`revalidate = 60`），0 篇文章时自动 `noindex` 防软 404，有文章时输出 `Blog` + `BreadcrumbList` JSON-LD。

#### 发现的主要问题
1. **对比度、术语清洗与导流短板（P0）**：L68 摘要用 `--taupe` 对比度仅 3.21:1；未对标题/摘要调用 `storefrontCopy()`；全页底部仅有 `← Back to Home`，**零系列/指南/定制导流**。
2. **无分类筛选、无分页、视觉单薄（P1）**：一次性拉全量文章，无法按 `category` 筛选或分页；缩略图仅 `80×80px` 缺乏美学冲击；`Blog` Schema 缺 `image`/`description`/`author`/`dateModified`；未用 `unstable_cache` 绑定 `STOREFRONT_JOURNAL_CACHE_TAG`。

#### 优化调整建议
- **P0**：摘要改 `var(--osr-muted)`；标题/摘要接入 `storefrontCopy()`；页尾增设丝带系列、选购指南与定制入口。
- **P1**：新增按 `category` 筛选与服务端分页（如 12 篇/页）；首篇改大图 Featured Card、其余列表图加大至 4:3/16:10。
- **P2**：增查 `updated_at` 丰富 `Blog` Schema，并绑定 `STOREFRONT_JOURNAL_CACHE_TAG`。

---

### 30. Journal 文章详情页与秋季专题（`/journal/[slug]`）
**涉及文件**：`app/journal/[slug]/page.jsx`、`components/journal/HalloweenArticle.jsx`

#### 页面定位与现状
按需 ISR（`revalidate = 300`）文章详情，含 `BlogPosting` JSON-LD；命中特定 3 个 `journalSlug` 时渲染底部商品文字链接；匹配秋季专题时走独立组件 `HalloweenArticle.jsx`。

#### 发现的主要问题
1. **正文对比度、面包屑与 `HalloweenArticle` 硬编码隐患（P0）**：
   - `[slug]/page.jsx` L250/281 正文用 `--taupe`（对比度 3.21:1 不达 AA）；JSON-LD 面包屑漏了 Position 1 首页；`post.title`/`s.heading`/`s.caption` 及秋季专题漏 `storefrontCopy()`；
   - `HalloweenArticle.jsx` 硬编码了生产绝对域名 `https://onesilkribbon.com/collections/...` 的原生 `<a>`（在本地/预发跳生产、在生产整页刷新）和 4 个固定商品 slug，一旦下架即死链。
2. **商品导流弱 & 无相关阅读（P1）**：仅 3 篇写死映射的文章有商品推荐，且只是**无图无价的纯文字列表**；读完文章底部无“相关文章/下一篇”，长文无 TOC；L261 配图负边距 `-60px` 在 `769px~820px` 视口下左右溢出裁切且 `sizes` 偏小。

#### 优化调整建议
- **P0**：正文色改 `--osr-muted`/`--deep`；补齐 JSON-LD 首页 Position 1；统一 `storefrontCopy()`；将 `HalloweenArticle.jsx` 所有站内 `<a>` 改为相对路径 `<Link>`，并由服务端实时查询关联商品状态、封面图和价格传入。
- **P1**：将 `post-shopping` 升级为 **3 列带图 + `<MarketPrice>` 商品卡**，并为所有普通文章提供默认分类/热门系列兜底导流（或在 CMS 支持绑定推荐商品/系列）；新增“More from the Journal”3 篇相关阅读与长文自动目录 TOC；修复配图负边距响应式与 `sizes`。
- **P2**：`InlineJournalText` 站内链接改 `<Link>`，外链补 `target="_blank" rel="noopener noreferrer"`；逐步将秋季专题配置化。

---

### 31. 配送与退换政策页（`/shipping-returns`）
**涉及文件**：`app/shipping-returns/page.jsx`、`components/Market.jsx`

#### 页面定位与现状
动态读取运费、开放国家和 `STANDARD_RETURN_DAYS`（14），通过 `<MarketDelivery>` 展示当前所选国家与币种运费。

#### 发现的主要问题
1. **包装描述与品类冲突 + 缺退货目的地披露（P0 合规/客诉风险）**：
   - L34 写“每笔订单都卷在复古木轴上”，与按米面料、绣架、胸针、10m 细丝带不符；
   - 明确中国发货且买家承担退货运费，但**未披露退货地址或退货寄回国家（英国还是中国）**，在英国《Consumer Contracts Regulations 2013》下易引发合规与拒付争议。
2. **多市场透明性、内链与 Schema 缺失（P1/P2）**：页内无国家切换提示或主要区域运费总表，水合前闪现 UK GBP；Tracking 未链 `/track-order`、Custom Orders 未链 `/bespoke`、Contact 未链 `/contact` 与 `/faq`；缺 `WebPage` + `BreadcrumbList` JSON-LD；`force-dynamic` 可改为 tag 缓存。

#### 优化调整建议
- **P0**：按真实品类修正包装表述；明确披露退货寄回目的地国家与退货处理流程说明。
- **P1**：在 Shipping 章节直接由服务端输出 **UK / Europe / US / CA & AU / Asia 区域运费与免邮速查表**；补齐 `/track-order`、`/bespoke`、`/contact`、`/faq` 内链；新增 `WebPage` + `BreadcrumbList` JSON-LD，L16 description 引用 `STANDARD_RETURN_DAYS`。
- **P2**：将 `force-dynamic` 升级为 `unstable_cache` 并在设置/市场保存接口触发失效。

---

### 32–34. 隐私政策、服务条款与 Cookie 政策（`/privacy`、`/terms`、`/cookies`）
**涉及文件**：`app/privacy/page.jsx`、`app/terms/page.jsx`、`app/cookies/page.jsx`、`components/PolicyPage.jsx`

#### 页面定位与现状
三页共享轻量容器 `PolicyPage.jsx`，均为静态 Server Component，配置了 `pageMetadata`，无 JSON-LD，未进 sitemap。

#### 发现的主要问题（合规红线）
1. **`/privacy`（UK GDPR）**：缺数据控制者法定主体名称与地理地址（Art. 13(1)(a)）；**完全缺失国际数据传输保障章节**（Art. 13(1)(f)）；遗漏托管商 Vercel 及联系留言/账户/Sentry 日志保留期；ICO 外链漏 `noreferrer`。
2. **`/terms`（英国电商与消费者法）**：缺法定主体、地址、公司号及 **VAT 注册号**（与页脚 `VAT Registered` 及含 20% UK VAT 声明矛盾）；L24 把自动下单确认邮件写为合同成立（`acceptance`），定价出错/超卖时无法依法撤单；L46–48 责任限制缺英国法法定不可免责保留条款（人身伤亡、欺诈、法定消费者权利）；缺政策互链。
3. **`/cookies` & `PolicyPage.jsx`**：
   - 遗漏真实写入的 5 类浏览器存储：`osr-market-v1`、`osr-language-v1`、`osr_popup`、结账草稿/幂等键、Supabase 登录会话；
   - L24/32/39 子分类误用 `<h2>` 而非 `<h3>`；硬编码 `GA_ID` 未引用常量；正文无直接打开 Cookie 偏好弹窗的按钮；`PolicyPage.jsx` 用 `<div>` 未用 `<article>`，缺统一面包屑、Schema 与底部政策互链。

#### 优化调整建议
- **P0（合规必改）**：
  - 在 `/privacy` 与 `/terms` 补齐法定主体名称、注册/营业地理地址及 **VAT 注册号**（若实际未注册 VAT，立即撤下页脚 `VAT Registered` 与 20% VAT 文案）；
  - 修正 `/terms` L24（区分自动收单确认与发货生效合同）与 L46–48（补英国法不可免责声明）；
  - 在 `/privacy` 补写 **International Data Transfers**（UK IDTA / SCCs）、Vercel 及完整数据保留周期；
  - 在 `/cookies` 补齐全部实际使用的 `localStorage`/`sessionStorage`/Auth 存储项清单。
- **P1**：修正 `/cookies` 子标题为 `<h3>`、引用 `GA_ID` 常量、嵌入点击触发 `OPEN_CONSENT_EVENT` 的客户端按钮；增强 `PolicyPage.jsx` 改用 `<article>`、自动输出面包屑 + `WebPage`/`BreadcrumbList` JSON-LD 与文末政策互链栏。
- **P2**：`/privacy` L81 ICO 链接补齐 `rel="noopener noreferrer"`。

---

## 四、多语言路由与系统异常页（i18n & System）

### 35. 多语言路由（`/[lang]` & `/[lang]/collections/[slug]`）
**涉及文件**：`app/[lang]/layout.jsx`、`app/[lang]/page.jsx`、`app/[lang]/collections/[slug]/page.jsx`、`lib/locale-paths.js`、`lib/localized-seo.js`、`components/Language.jsx`

#### 页面定位与现状
支持 6 种目标语言（`zh/de/fr/es/it/ja`）的 5 个可索引核心路径（`/`、丝带中心页及 3 个丝带集合），由服务端预取 `chromeEntries` 与页面译文渲染。

#### 发现的主要问题
1. **双 `LanguageProvider` 嵌套引发多余网络请求与状态竞争（P0）**：根 `app/layout.jsx` 与 `app/[lang]/layout.jsx` 同时挂载，外层 Provider 在 `/[lang]` 下仍触发 `fetch('/api/translations?lang=...', { cache: 'no-store' })` 并与内层同时写 `document.documentElement.lang`。
2. **白名单断层 & 非翻译页切语言体验破坏（P0）**：见执行摘要第 3 点——遗漏 `/faq` 与布种页；非翻译页切语言不保存偏好且带着当前页 `search/hash` 强行踢回首页。
3. **多语言购物车漏翻商品名 & 缺预渲染/专属异常页（P1）**：`app/[lang]/layout.jsx` L30 `<CartDrawer />` 在 `<LocalizedContent>` 之外，无法读到商品 `name:<id>` 译文；`[lang]/collections/[slug]/page.jsx` `generateStaticParams()` 返回 `[]` 放弃了 24 个核心页构建期预渲染，L23 缺少 `openGraph?.` 防空；`app/[lang]/` 无专属 `not-found.jsx` / `error.jsx`。

#### 优化调整建议
- **P0**：当外层 `LanguageProvider` 处于 `[lang]` 路由且无 `initialEntries` 时直接跳过 `fetch` 与 `lang` 写入（或按路由仅挂载单层）；将 `/faq` 与 `/collections/silk-fabric/types/[^/]+` 加入白名单；非翻译页切换语言先持久化 `localStorage`，跳转前清理旧 `search/hash` 并对表单页给温和提示避免丢草稿。
- **P1**：在 `app/[lang]/collections/[slug]/page.jsx` 的 `generateStaticParams` 返回全部已索引语言×集合组合并补空值防护；为 `CartDrawer` 按需补全已加购商品译名；新增 `app/[lang]/not-found.jsx` 与 `error.jsx` 保留语言上下文。
- **P2**：逐步将 `silk-fabric`、`handcrafted-adornments`、`studio-tools` 纳入 `indexedPaths` 与多语言 sitemap，并探索核心商详页 SSR 翻译消除闪烁。

---

### 36–37. 系统异常页（`not-found` / `error` / `global-error`）
**涉及文件**：`app/not-found.jsx`、`app/error.jsx`、`app/global-error.jsx`

#### 页面定位与现状
提供全站 404 引导、路由级与根级错误边界及 Sentry 上报。

#### 发现的主要问题
1. **管理后台缺少专属异常边界（P0）**：`app/admin/` 无 `error.jsx` / `not-found.jsx`，后台崩页直接露出英文前台页且让店主发邮件联系自己。
2. **缺错误指纹、多语言与 404 挽回能力（P1）**：`error.jsx` 与 `global-error.jsx` 均未展示 `error?.digest` 供客服关联日志；`global-error.jsx` 漏客服邮箱与 `type="button"`；3 页均硬编码英文；404 缺站内搜索或热门系列快捷卡；`minHeight: '100vh'` 在外壳内会产生多余滚动条。

#### 优化调整建议
- **P0**：新增中文管理端风格的 `app/admin/error.jsx` 与 `app/admin/not-found.jsx`（展示 `error?.digest`，提供“重试 / 返回工作台 / 返回订单”，上报 Sentry 附 `area: 'admin'`）。
- **P1**：在 `error.jsx` 与 `global-error.jsx` 轻量展示 `Error reference: {error.digest}`，补齐 `global-error` 邮箱与 `type="button"`；改造 `not-found.jsx` / `error.jsx` 接入 `<T>` 与 `localPath`，404 增补核心系列直达链接并修正容器高度。
- **P2**：对 404 路径做轻量聚合统计，及时发现外部失效引荐并配置 301。

---

## 五、管理后台页面（Admin Backoffice）

### 38–39. 后台登录与全局框架（`/admin-login`、`AdminShell`、`Tools`、`AdminCounts`）
**涉及文件**：`app/admin-login/{layout,page}.jsx`、`admin/middleware.js`、`admin/lib/api.js`、`admin/shell/{AdminShell,AdminCounts,Tools}.jsx`

#### 发现的主要问题
1. **会话过期丢草稿且登录不回跳（P0）**：`admin/middleware.js` L83 与 `admin/lib/api.js` L19 跳 `/admin-login` 均不带 `?next=`，401 强制整页跳转会**瞬间销毁商品/翻译页未保存草稿**；登录后写死跳 `/admin`。
2. **顶栏通知红点漏报高危待办（P1）**：`AdminShell.jsx` L140 仅用 `toShip > 0` 控制铃铛红点，**发生支付争议、失败邮件、缺明细订单或库存预警时铃铛全无提示**；`Notifications` 每次点开都重拉完整 dashboard 接口。
3. **登录细节与导航效率（P1/P2）**：`/admin-login` 输入框 `13px` 在 iOS 触发缩放、MFA 框无 `autoFocus`/满 6 位自动提交、断网误报“邮箱或密码错误”、英文标题不统一；`Ctrl+K` 全局搜索不支持键盘上下键选择且输入字符即并行发 3 个列表请求；顶栏无子页面包屑；侧边栏无「订单核对」直达入口。

#### 优化调整建议
- **P0**：全链路透传经安全校验的 `?next=/admin/...` 回跳；`api.js` 遇 401 时若当前存在未保存修改，先弹窗提示保留内容或内嵌重登，禁止静默整页跳转毁草稿。
- **P1**：合并 `toShip + needsReview + failedEmails + lowStock + openDisputes` 驱动铃铛红点（高危红点/常规橙点）；侧边栏「日常运营」露出「订单核对」及角标；优化 `/admin-login`（16px 防缩放、MFA 自动聚焦与 6 位自动提交、区分网络错误、密码可见切换、中文标题、已登录自动跳 `/admin`）。
- **P2**：给 `Finder` 补键盘上下键+Enter 导航；顶栏补子页面包屑；修复移动端未保存取消后抽屉误关问题。

---

### 40. 后台工作台（`/admin`）
**涉及文件**：`app/admin/page.jsx`、`admin/pages/Workbench.jsx`

#### 发现的主要问题
1. **待办漏高危资金风险（P0）**：`Tasks` 未纳入「支付争议（带举证截止倒计时）」「待处理退款」「待恢复付款」，发生拒付首页无感知。
2. **刷新不同步与分析能力偏弱（P1）**：L44「刷新」仅刷 dashboard 漏刷 `trend.reload()`；缺少环比增减；组件渲染体直接 `new Date().toLocaleDateString` 存在水合隐患；移动端 30 天柱体过窄难点击。

#### 优化调整建议
- **P0**：在待办区块置顶展示高危资金项（支付争议 / 待退款 / 待恢复付款），直达 `/admin/orders/review?tab=payment`。
- **P1**：刷新按钮联动刷新趋势图；增加较上期环比百分比；点击趋势柱跳转对应日期筛选订单；日期改由 `useEffect` 或服务端提供。
- **P2**：移动端 30 天柱图支持横向滚动或按周切换，最近订单表增商品摘要列。

---

### 41. 后台订单列表（`/admin/orders`）
**涉及文件**：`app/admin/orders/page.jsx`、`admin/pages/orders/OrdersList.jsx`、`admin/api/orders.js`

#### 发现的主要问题
1. **批量发货部分成功后关闭不刷新列表（P0 Bug）**：`OrdersList.jsx` L172–176 仅 `allDone` 时调用 `onDone`，部分成功关闭后已发订单仍留“待发货”列表，极易重复操作；且所有勾选单被强制绑定同一快递公司。
2. **运营筛选、备注提示与导出不足（P1）**：列表不显示订单是否有内部 `notes`（易漏发贺卡/改址要求）；缺**订单 CSV 导出**（对账/报关刚需）、日期区间筛选与“超时未发/有备注/有争议”筛选；已支持搜快递单号但占位符未提示；`shipped` 页签缺批量确认送达；超 100 单打印被后端静默截断。

#### 优化调整建议
- **P0**：`BatchShip` 只要有任意 1 单成功，关闭即触发 `reload()` 与 `refreshCounts()`；允许每行独立覆盖快递公司。
- **P1**：新增订单 CSV 导出（防公式注入）、日期区间与异常快捷筛选；列表展示内部备注图标提示；搜索提示补“快递单号”；补「批量确认已送达」。
- **P2**：支持批量粘贴“订单号 + 单号”自动回填；超 100 单打印时前端显式提示分批。

---

### 42. 后台订单详情（`/admin/orders/[number]`）
**涉及文件**：`app/admin/orders/[number]/page.jsx`、`admin/pages/orders/OrderDetail.jsx`

#### 发现的主要问题
1. **防重与退款风控短板（P0）**：确认送达弹窗（L196–207）缺 `loading` 防重；仅支持全额退款无法退部分金额/退运费；Stripe 自动退款点击一次即不可逆扣款，缺乏金额复核确认。
2. **改址与日常操作摩擦（P1/P2）**：`pending/paid` 订单无法后台修正顾客写错的收货地址；快递单号与 `payment_intent_id` 无一键复制；GDPR 抹除客户后利润卡片被隐藏（影响财务复盘）；商品明细不能点回编辑页，时间线失败邮件不能就地重发。

#### 优化调整建议
- **P0**：为 `deliver` 确认框补 `loading` 防重；给 Stripe 自动退款增加金额确认核对，并规划支持部分退款（`amount_gbp`）。
- **P1**：为未发货订单提供“编辑收货地址”弹窗（写审计日志）；单号与付款号增加复制按钮；取消 `!erased` 对订单利润卡片的隐藏。
- **P2**：商品明细支持跳 `/admin/products/[id]`，时间线失败邮件支持就地重发。

---

### 43. 打印装箱单（`/admin/orders/print`）
**涉及文件**：`app/admin/orders/print/page.jsx`、`admin/pages/orders/PrintSlips.jsx`

#### 发现的主要问题
1. **无异常状态拦截（P0 风控）**：URL 中若混入已取消、已退款、未付款订单或超 100 单截断，不弹警示直接可打印，存在发错货风险。
2. **拣货与包装信息不足（P1）**：无多单合并的「汇总拣货单（Pick List）」；表格缺少 `sku_code` 及面料米数 `m` 单位；顶部工具栏无返回订单页按钮与热敏纸/A4 切换。

#### 优化调整建议
- **P0**：打印前非打印区自动检测异常状态订单、缺失单号与截断，红条警示并支持一键剔除异常单。
- **P1**：增加可选首屏「内部拣货汇总单（按 SKU + 内部中文名汇总，不入包裹）」；明细表补 `sku_code` 与 `m` 单位。
- **P2**：补充返回按钮及纸张版式切换。

---

### 44. 订单核对与付款恢复（`/admin/orders/review` & `/admin/payment-recovery`）
**涉及文件**：`app/admin/orders/review/page.jsx`、`app/admin/payment-recovery/page.jsx`、`admin/pages/settings/{PaymentRecovery,SettingsPage}.jsx`

#### 发现的主要问题
1. **3 类资金异常只读无闭环（P0）**：`PaymentRecovery.jsx` L143–184 的三类退款异常卡片没有任何同步或“标记已人工核对（附备注）”操作，异常永远挂起产生告警疲劳。
2. **排查效率低（P1）**：9 个卡片无异常也大片平铺；待恢复行仅显示单号无金额/时间/原因，且不支持批量核对；长期未付款订单单号（`SettingsPage.jsx` L205）不可点击跳转；两页签缺计数角标。

#### 优化调整建议
- **P0**：为 3 类只读退款异常增加“从支付平台重新同步”或“标记已核对（填备注写审计日志）”。
- **P1**：顶部加汇总条并默认折叠 0 条正常卡片；待恢复行补金额、创建时间与异常摘要并支持批量核对；长期未付订单号改为 `<Link>`。
- **P2**：页签补齐待处理数量角标。

---

### 45. 后台商品列表（`/admin/products`）
**涉及文件**：`app/admin/products/page.jsx`、`admin/pages/products/{ProductsPage,ProductList,ProductStockEditor,QuickProduct,FabricTypeManager}.jsx`

#### 发现的主要问题
1. **缺跨商品批量操作（P0）**：无法勾选多款商品执行批量上架/下架、移系列或导出商品/SKU CSV。
2. **检索与编辑入口摩擦（P1）**：搜索框 `minLength={2}` 拦住单字中文搜索（如“红”“白”“金”）；列表无直达 `/admin/products/[id]` 完整编辑页链接；`QuickProduct` 保存后强制关抽屉；跨页库存草稿看不到逐项改动明细；`ProductsPage` `sessionStorage` 依赖漏 `sort`/`layout`/`fabricType`；布种管理藏在面料筛选下且调序每次发请求。

#### 优化调整建议
- **P0**：新增多选复选框与批量操作栏（批量上下架、改系列、设精选、导出商品/SKU CSV）。
- **P1**：对中文输入放宽为 `>= 1` 字搜索；在列表和抽屉头部提供“完整页打开”链接；顶部库存保存条支持展开查看具体改动的 SKU 清单；修复 `sessionStorage` 依赖；抽屉支持「保存」与「保存并关闭」。
- **P2**：顶栏独立提供「布种管理」入口并将排序改为本地调序后一键保存。

---

### 46. 后台商品完整编辑页（`/admin/products/[id]`）
**涉及文件**：`app/admin/products/[id]/page.jsx`、`admin/pages/products/{ProductEditor,ProductBasicCard,BatchSkuModal,ProductImagesCard,SkuMatrix}.jsx`

#### 发现的主要问题
1. **「内部中文名」保存割裂 + 批量停用无风控（P0）**：
   - `ProductBasicCard` 单独 `PATCH` 内部中文名，改完直接点主保存会被阻断，且新建商品时根本不能填；
   - `BatchSkuModal` L146–150 批量启用/停用**无二次确认且不可撤销**，未筛选时一键停用全部 SKU；调价预览最多仅显示 5 项。
2. **长页面导航与表单效率（P1/P2）**：编辑已有商品时核心信息卡默认折叠（`<details open={isNew}>`）；6 大区块无锚点目录；校验遇错即停仅报首个错误；触屏图片排序繁琐。

#### 优化调整建议
- **P0**：合并「内部中文名」入主表单保存流（支持新建时填写，同时保留快捷保存）；给 `BatchSkuModal` 批量启停加受影响数量二次确认并接入 `lastBatch` 一键撤销，预览支持展开全部。
- **P1**：编辑已有商品时顶部展示快捷状态栏（名称、系列、上架开关）+ 分区锚点导航；`SaveBar` 旁增「保存并新建下一款」。
- **P2**：`SkuMatrix` 补键盘方向键/Enter 跨格导航；图片卡移动端增“移至首位”或序号输入。

---

### 47. 后台客户与订阅者（`/admin/customers`）
**涉及文件**：`app/admin/customers/page.jsx`、`admin/pages/customers/CustomersPage.jsx`、`admin/api/customers.js`

#### 发现的主要问题
1. **合规风控漏洞（P0）**：订阅者「标记退订 / 恢复订阅」（L300–312）无确认弹窗无 `loading`（误恢复已退订用户违反 UK PECR/GDPR）；订阅者缺状态筛选，**导出 CSV 默认混入已退订与未验证邮箱**，极易误发营销邮件。
2. **CRM 筛选与上下文偏薄（P1/P2）**：客户列表仅按累计消费固定排序，缺按最近下单/复购/国家/已订阅筛选及导出；客户详情看不到历史邮件记录、内部备注/标签，加载失败无重试按钮。

#### 优化调整建议
- **P0**：订阅者退订/恢复加二次确认（恢复订阅提醒核验用户同意）与行级 `loading`；新增状态筛选（已验证/待验证/已退订），CSV 导出默认仅导出“已验证且未退订”或弹窗勾选范围。
- **P1**：客户列表增排序维度与复购/订阅/国家筛选；客户详情嵌入「历史邮件记录」并补重试按钮。
- **P2**：增加客户备注/标签（如批发客、VIP）及动态来源筛选。

---

### 48. 后台内容管理（`/admin/content`）
**涉及文件**：`app/admin/content/page.jsx`、`admin/pages/content/{ContentPage,JournalEditor}.jsx`

#### 发现的主要问题
1. **文章编辑缺少安全网与预览（P1）**：无草稿预览功能（只能发布后看前台）；删除正文/图片段落无确认无撤销；文章列表无状态/分类筛选；缺自定义 SEO Title/Description。
2. **媒体库清理与网站图校验不足（P1/P2）**：批量删除用前端 `for` 循环逐张发请求无进度；点「批量清理未使用」不自动切至 `usage='unused'`；「图片使用位置」弹窗为纯文本不可点击跳往编辑；网站图片槽位上传不校验分辨率与宽高比。

#### 优化调整建议
- **P1**：文章编辑器增「草稿预览」、非空段落删除确认与列表状态/分类筛选；后端提供 `DELETE /api/admin/media` 批量接口，前端进清理模式自动筛选未使用图，引用位置弹窗支持点击直达对应商品/文章；网站图片上传前校验自然尺寸并给温和预警。
- **P2**：媒体库支持修改分类 `namespace` 与按文件大小排序；文章编辑器补 SEO 字段与推荐商品/系列配置。

---

### 49. 后台营销中心（`/admin/marketing`）
**涉及文件**：`app/admin/marketing/page.jsx`、`admin/pages/marketing/*`、`admin/pages/EmailDeliveryStatus.jsx`

#### 发现的主要问题
1. **发邮件与优惠码风控缺失（P0）**：`ComposeTab` 点击「发送」直接外发真实顾客，**无发送前最终预览与确认**；优惠码启停无确认防重，高折扣（如 >50%）无二次风控提醒。
2. **邮件投递与模板能力受限（P1/P2）**：`EmailDeliveryStatus` 每次需手动点查 Resend 且刷新丢失，无法筛选退信/投诉，记录表不能看正文和一键重发；邮件模板写死 3 套英文在代码中；优惠码缺生效开始时间与单客限用次数。

#### 优化调整建议
- **P0**：为 `ComposeTab` 增加“发送前预览与确认”弹窗；优惠码启停补防重/确认，超过 50% 折扣弹风控提示。
- **P1**：接入 Resend Webhook 将 `delivered`/`bounced`/`complained` 写入 `email_log`，支持按投递状态与近 30 天筛选、查看正文详情与失败一键重发。
- **P2**：将邮件模板迁至后台可配置（支持多语言）；优惠码扩展 `starts_at` 与每客限用次数。

---

### 50. 后台全球市场（`/admin/markets`）
**涉及文件**：`app/admin/markets/page.jsx`、`admin/pages/MarketsPage.jsx`

#### 发现的主要问题
1. **错误不可定位 & 汇率手误高危（P0）**：多国修改校验失败仅在底部笼统报错，不标红出错国家/货币；手动输入汇率无大幅偏离自动汇率（如 ±15%）的防错确认，少打小数点会致前台价格暴涨 10 倍。
2. **批量配置效率低（P1/P2）**：调整多国运费只能逐个点卡片（还每次滚回顶部）；缺区域/状态筛选与搜索；`tab` 未同步 URL；汇率页缺“立即刷新自动汇率”按钮。

#### 优化调整建议
- **P0**：给校验失败的国家卡片与货币输入框精准标红并具名提示；手动汇率偏离自动汇率 >15% 时弹二次确认预警。
- **P1**：增加“批量选择国家/按区域批量套用运费模板”、国家搜索与状态筛选；同步 `tab` 至 URL。
- **P2**：增加手动刷新自动汇率按钮，优化卡片选中后的局部平滑滚动。

---

### 51. 后台成本与利润（`/admin/profit`）
**涉及文件**：`app/admin/profit/page.jsx`、`admin/pages/ProfitPage.jsx`、`admin/pages/products/ProductProfit.jsx`

#### 发现的主要问题
1. **整包提交易多人冲突（P0）**：拉取并整包提交全量 `model.costs` 单一 `revision`，多人同时维护不同系列成本必然冲突。
2. **定价辅助与批量维护不足（P1/P2）**：批量成本仅能补空白、不能覆盖/按比例调价；亏损/低于目标行未反推“建议最低售价（£）”；缺 CSV 导出分析与导入成本；`country`/`quantity`/风险 tab 刷新即丢失。

#### 优化调整建议
- **P0**：后端改造为按变更 `diff` 合并保存成本与参数，消除跨商品并发冲突。
- **P1**：增加「建议最低售价（£）」列；批量工具支持“补空白 / 覆盖 / 按比例调整”（带预览确认）；补齐利润分析 CSV 导出与成本 CSV 批量导入。
- **P2**：将 `country`、`quantity` 与风险 tab 同步至 URL。

---

### 52. 后台翻译管理（`/admin/translations`）
**涉及文件**：`app/admin/translations/page.jsx`、`admin/pages/TranslationsPage.jsx`、`app/api/admin/translations/route.js`

#### 发现的主要问题
1. **纯手工逐框翻 + 上架前无法预翻 + FAQ 失效（P0）**：6 语种 × 大量商品/介绍/FAQ 仅能每页 10 条手敲，无批量导入/导出；下架草稿商品不出现在列表（`.eq('is_active', true)`），新品只能先裸奔英文上架再补翻；已翻 FAQ 前台未生效。
2. **冲突粒度粗与排查不便（P1/P2）**：单语言整包 `revision` 冲突需手抄刷新；搜索不搜未发布草稿 `changes`；校验错误仅截断 45 字无定位跳转；无法一屏纵览 6 语言覆盖率。

#### 优化调整建议
- **P0**：新增待翻译词条 CSV/JSON 导出与带占位符校验的批量导入；放开“包含未上架草稿商品”筛选支持新品上架前预翻；同步修复前台 `/faq` 加载白名单。
- **P1**：发布改为词条 ID 级合并减少冲突；顶部新增 6 语言覆盖率汇总条；错误提示支持点击定位至出错词条；搜索覆盖当前编辑态 `changes`。
- **P2**：分页改用统一 1-based `Pager` 并支持切换每页条数（10/25/50），`#ddd` 替换为 `var(--border)`。

---

### 53. 后台设置、数据维护与审计日志（`/admin/settings`）
**涉及文件**：`app/admin/settings/page.jsx`、`admin/pages/settings/{SettingsPage,AuditLog}.jsx`、`admin/api/audit-log.js`

#### 发现的主要问题
1. **审计日志不可检索且移动端丢失核心字段（P0）**：`AuditLog` 仅纯翻页，无按操作人/类型/对象/日期筛选；`detail` 被截断 120 字无法展开查看；移动端隐藏 `target` 与 `detail` 列导致手机端看不到改了哪笔单/哪个品；加载失败无重试按钮。
2. **影响范围盲区与路由实现瑕疵（P1/P2）**：修改基础运费会联动影响全球市场所有“沿用店铺”国家，保存时无受影响国家数提示；过期日志清理前无预计清理条数预览；`SettingsPage.jsx` L29–30 在客户端渲染体直接调用 `redirect()`，应移至服务端处理。

#### 优化调整建议
- **P0**：为 `AuditLog` 与 `/api/admin/audit-log` 增补操作人、操作类型、对象 ID 与日期筛选；点击行弹窗展示格式化完整 JSON `detail`；移动端保留 `target` 列展示并补失败重试按钮。
- **P1**：修改基础运费保存时提示当前沿用店铺运费的国家数量并确认；数据清理卡片预查并显示预计清理条数。
- **P2**：将旧参数重定向迁至服务端 `app/admin/settings/page.jsx`；设置页补充管理员 MFA 安全状态展示。
