# One Silk Ribbon 全站代码审查发现清单（2026-12-14）

> 由 49 个审查/验证代理对约 3.3 万行运行时代码逐文件通读后产生；每条发现都经过独立代理回到代码对抗核实。
> 统计：24 个维度，283 条原始发现，保留 276 条（驳回 7 条，存疑 7 条）。

## 维度与覆盖

| 维度 | 说明 | 保留 | 完整读取文件数 | 备注缺口数 |
|---|---|---:|---:|---:|
| product-editor-logic | 核心：后台商品编辑器逻辑正确性 | 15 | 53 | 7 |
| product-editor-ux | 核心：后台商品编辑器 UX、可访问性与交互性能 | 19 | 36 | 9 |
| product-server-api | 核心：商品服务端 API、校验与数据完整性 | 11 | 54 | 6 |
| db-schema | 核心：数据库 schema、RLS、事务函数与迁移 | 11 | 45 | 8 |
| money-pricing | 核心：价格、利润、SKU 变体与金额一致性 | 8 | 88 | 11 |
| storefront-catalog-seo | 前台：商品/系列页、目录、图片与 SEO | 12 | 59 | 8 |
| checkout-payments | 前台：购物车、结账、支付、库存预占与订单状态 | 11 | 67 | 8 |
| accounts-auth-security | 前台：账户、认证、隐私与权限 | 9 | 70 | 9 |
| admin-other-modules | 后台：订单、客户、营销、内容、设置等其它模块 | 19 | 71 | 8 |
| admin-shell-ui | 后台：外壳、共享 UI 组件、配置与路由 | 10 | 39 | 7 |
| i18n-storefront-chrome | 前台：国际化、导航、首页与全局组件 | 14 | 48 | 12 |
| email-notifications | 邮件与通知子系统 | 12 | 63 | 10 |
| platform-security | 平台安全与构建配置 | 11 | 80 | 7 |
| shared-libs | 共享库、工具函数与 Core 包 | 7 | 46 | 7 |
| content-pages | 内容页、Journal、政策与静态页面 | 15 | 61 | 9 |
| tests-tooling | 测试、CI、备份恢复与工程化 | 20 | 54 | 8 |
| product-e2e-adversarial | 核心：商品编辑端到端对抗推演 | 13 | 47 | 8 |
| product-preview-consistency | 核心：后台预览、前台展示、搜索与 Feed 的口径一致性 | 16 | 53 | 8 |
| gap-data-cutover-scripts | 一次性目录切分/媒体回填/内容种子脚本补审 | 9 | 30 | 10 |
| gap-unread-migrations | 未读迁移：工作台聚合、客户汇总、物流归档补审 | 8 | 48 | 12 |
| gap-product-query-semantics | 商品/库存 PostgREST 查询语义与分页一致性验证 | 7 | 20 | 7 |
| gap-payment-refund-pii-tests | 支付/退款/隐私未读测试规范补审 | 6 | 36 | 9 |
| gap-abuse-rate-limiting | 反滥用、限流与公开端点安全维度补审 | 10 | 33 | 14 |
| gap-unread-client-logic | 未读前台小逻辑与薄路由补审 | 3 | 32 | 8 |

## 发现明细

### product-editor-logic · 核心：后台商品编辑器逻辑正确性

#### [P1] 改选项值不会迁移已有 SKU，前台变体全部选不中

- 位置：`apps/onesilkribbon/admin/pages/products/ProductOptionsCard.jsx:32`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：updateOpt 只更新 attrConfig，SKU.attributes 保留旧值。前台 productOptionGroups 用 attribute_config 渲染选项（lib/product-selection.js 4-6 行），matchSku 用 SKU.attributes 匹配（lib/product-variants.js 59-73 行）：把 Colour 的 Red 改成 Crimson 后，下拉里只有 Crimson，但所有 SKU 仍是 Red；顾客选完仍无法命中 SKU，hasSelected 为 false，商品无法加入购物车。编辑器保存和 API 都不校验这种不一致。
- 建议：把 setSkus 传入 ProductOptionsCard，在 updateOpt(ai, oi, {value}) 中先取 old 和 attr.name，再迁移 SKU：setSkus(prev => prev.map(k => String(k.attributes?.[name] ?? '') === old ? {...k, attributes:{...k.attributes,[name]:value}, ...(colourField(name)?{colour:value}:{})} : k))；如果不自动迁移，trySave 必须校验每个 SKU 的每个属性值都存在于 options 并阻止保存；服务端 admin_save_product 加同等校验。补组件测试。

#### [P2] 空价格确认后必被服务端拒绝，停用 SKU 也无提示

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:199-202`
- 类别：validation · 验证：CONFIRMED
- 影响：弹窗（340-342 行）承诺可以仍然保存，但 save() 会把 price_gbp:'' 原样发给 API；admin/api/products.js 421-433 对空字符串一律返回 400，而且不区分启用/停用 SKU。新加但未定价的 SKU、或把未定价 SKU 取消启用后保存，都会被服务端拒绝；停用 SKU 根本不会触发这个确认。商家看到的是自相矛盾的提示，关键保存流程被阻塞。
- 建议：二选一：a) trySave 对全部 SKU（含停用）用 matrixValue(k.price_gbp,'price_gbp',false) 校验，空值给出行级错误并阻止保存；b) 服务端在非面料保存时把空 price 归一化为 0（仅允许停用或草稿状态），并跳过停用 SKU 的价格/库存校验。弹窗文案只描述 0 价格，不再承诺空白值能保存。补 API 测试覆盖停用 SKU 空价格。

#### [P2] 在 SKU 表直接改属性只写 attributes，不补选项，变体前台不可售

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:147-161`
- 类别：validation · 验证：CONFIRMED
- 影响：非面料产品（丝带）的 Colour/Width/Length、面料的非颜色属性都只改 SKU，attrConfig 不会增加该值；而前台选项来自 attribute_config，选中后 matchSku 找不到 SKU。addSku 创建的空属性行（createSku 把每个属性设为 ''）保存后同样不可选；保存两个属性组合完全相同的 SKU 也不会被拦截，前台只会命中第一个，另一个库存永远不可售。
- 建议：不要直接要求所有启用 SKU 的每个属性非空：先对加载的 SKU 用 skuAttributes（含 sku_code 唯一恢复）回填 attributes，或只对本次编辑/新增的行做子集与唯一性校验；否则会拦住 cinnamon-rose 这类 attributes 为空、仅靠 sku_code 恢复的现有商品。

#### [P2] 面料草稿的重复/空色号只在编辑当次校验，之后可带病上架

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:176-178`
- 类别：validation · 验证：CONFIRMED
- 影响：_shadeEdited 只存在于当前编辑会话；草稿保存后重新打开，所有 SKU 的该标记都丢失。把草稿改成上架时校验被跳过；fabricPublishErrors（lib/fabric.js 549-575 行）只要求至少一个具名可售 SKU，不查重、不要求每个启用 SKU 有色号。发布后 fabricView 的 seen 去重（lib/fabric.js 593-597 行）会隐藏重复色号的第二个 SKU，其价格和库存无法售出；空色号 SKU 会以 Natural 出现在前台。
- 建议：trySave 的 fabric 上架分支去掉 _shadeEdited 过滤，检查所有 is_active !== false 的 SKU：色号 trim 后非空且小写后唯一；fabricPublishErrors 增加同样的唯一性和非空校验，并返回具体字段。草稿保存时保留原色号，下次上架仍能触发校验。补草稿→重新打开→上架的回归测试。

#### [P2] parseInt 解析英寸/码属性，保存时写坏 width_mm/length_m

- 位置：`apps/onesilkribbon/admin/pages/products/product-editor-helpers.js:91-92`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：手工毛边丝带使用 1/3/5 Yard、0.5 英寸等选项（tests/product-shopping.test.cjs 48-58 行）。保存时 parseInt('0.5"') 得到 0、parseInt('1 Yard') 得到 1，直接覆盖 SKU 原有的 width_mm/length_m，单位和精度全部丢失。后续 legacy 回退展示（lib/product-variants.js 16-17 行）会把 1 Yard 显示成 1m，利润搜索也会使用错误尺寸。
- 建议：除前端 helper 外，必须同时修改 admin_insert_sku/admin_save_product：仅当属性值严格匹配 mm（宽度）或 m（长度）格式时才写列，英寸/码显式换算或保留 null；否则 SQL 的 admin_parse_leading_int 仍会把 attributes 重新解析成 0/1。

#### [P2] 选项名 trim 后与 SKU 属性键不一致，前台匹配失败

- 位置：`apps/onesilkribbon/admin/pages/products/product-editor-helpers.js:69`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：编辑器允许选项名带前后空格；buildCombos 用未 trim 的 attr.name 作为 SKU 属性键，而 buildProductPayload 把 attribute_config.name trim 后保存。前台 configuredAttributes 按 attribute.name 精确取 saved[name]（lib/product-variants.js 21-25 行），取不到就无法完成选择，商品不可购买。输入 Colour（尾随空格）并生成 SKU，一次保存就能造成这种不一致。
- 建议：在保存前同时 trim SKU.attributes 的键（冲突时报错），或在加载时归一化；对键集合不一致的旧 SKU 先用 sku_code 恢复结果判定，避免误伤现有仅靠 sku_code 恢复的商品。

#### [P2] 未保存离开提示不拦浏览器后退/popstate

- 位置：`apps/onesilkribbon/admin/ui/index.jsx:421-439`
- 类别：state-management · 验证：CONFIRMED
- 影响：useUnsavedWarning 只监听 beforeunload 和带 href 的点击；App Router 的浏览器后退、手机侧滑返回走 popstate，不会触发这两个事件。编辑商品（ProductEditor.jsx 89 行）或库存表格（ProductsPage.jsx 26 行）时后退会直接卸载页面，未保存的价格、库存或规格修改无提示丢失。
- 建议：在 dirty 时增加 popstate 监听：确认离开则放行，否则 history.pushState 回到当前 URL 并显示 ConfirmDialog；或用 Next 的导航拦截 API 覆盖历史导航。注意与现有 click 捕获逻辑去重，避免一次后退弹两次确认。补浏览器后退手动测试。

#### [P2] 改选项后重新生成会清空所有价格与库存，确认框没说明

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:127-139`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：在选项卡修正一个色号错别字后点按选项生成 SKU，所有旧组合都会进入 dropping。确认后 buildSkuRows 为每个新组合创建 price_gbp:''、stock_qty:0 的新行（helpers 38-45 行），价格、库存、图片、is_active 全部重置；确认框只说旧 SKU 会被删除/停用，没有说明价格和库存要从零重填。非面料商品随后会因空价格保存失败，面料草稿则会直接把库存存成 0。
- 建议：让 buildSkuRows 支持唯一映射：若旧行与新组合只有某个属性值不同、其余属性相同且旧值→新值 1:1，则新行继承 price_gbp/stock_qty/images/is_active/colour_hex；否则保持新建行，并把确认文案改为「这 N 行的价格与库存将从 0 开始，需要重新填写」。补选项改名场景的单元测试。

#### [P2] 新建商品手改网址后，改名称会把 slug 重置；非拉丁名称生成空 slug

- 位置：`apps/onesilkribbon/admin/pages/products/ProductBasicCard.jsx:56-59`
- 类别：seo · 验证：CONFIRMED
- 影响：slug 输入框在高级设置里可编辑，但之后任何名称修改都会无条件 slugify(name) 覆盖手填值。slugify 只保留 [a-z0-9]（admin/lib/format.js 34-36 行），中文名称会得到空串并清空网址；trySave 只校验非空。新建商品很容易发布出与预期不符的 SEO 网址。
- 建议：在 ProductEditor 增加 slugTouched 状态，ProductSidebar 的 slug onChange 置 true；ProductBasicCard 名称 onChange 仅在 isNew && !slugTouched && (!p.slug || p.slug === slugify(previousName)) 时写 slug。slugify 对非拉丁名称返回空时不要覆盖原 slug 并提示手填；trySave 增加 /^[a-z0-9]+(?:-[a-z0-9]+)*$/ 校验（已有商品也校验，服务端同步）。

#### [P3] save() 在 try 之外构建 payload，异常会让编辑器永久 saving

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:206-214`
- 类别：state-management · 验证：UNCERTAIN（save() 209-214 确实在 try 之外构建 payload，setSaving(true) 后抛错会永久卡住且无提示；但触发需要 specifications 出现非对象或非字符串项，生产备份 492 条规格全为字符串键值、编辑器也不会产生该形状，无法复现，故按 P3 加固处理。）
- 影响：buildProductPayload 的 specifications.filter(x => x.key.trim() && x.value.trim()) 假设每一项都是字符串 key/value。历史数组若含字符串项、缺少 key 的项或数值 value（lib/fabric.js 的 specificationEntries 专门跳过非对象项，说明这类数据可能存在），会抛 TypeError。此时 setSaving(true) 已执行且异常发生在 try 之外，编辑区永久 inert、没有错误提示，只能刷新并丢失全部草稿。
- 建议：把 payload 构建放进 try，并用 try/finally 确保 setSaving(false)；同时对 specifications 的 key/value 用 String() 包一层，避免历史脏数据抛错。

#### [P3] 复制商品漏掉 care_instructions，slug 截取毫秒后 4 位易撞唯一约束

- 位置：`apps/onesilkribbon/admin/pages/products/product-duplicate.js:8-18`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：复制请求没有携带 care_instructions，而 admin_save_product 的 create 分支也不插入该列，复制出的面料/丝带在详情页和订单里缺保养说明，和「复制出一个内容相同的新商品」的承诺不符。slug 只取当前毫秒的后 4 位，同一商品在 10 秒同相位再次复制会生成相同 slug；服务端返回 409，用户只看到复制失败。
- 建议：duplicateProduct 的 product payload 增加 care_instructions，并让 admin_save_product 的 create/update 分支支持该列（或创建后补一次更新）；slug 改为 -copy- + 完整时间戳/随机短串，遇到 409 自动重新生成一次。给 duplicate 增加字段级测试。

#### [P3] 批量调整价格静默四舍五入，与矩阵的精度规则不一致

- 位置：`apps/onesilkribbon/admin/pages/products/BatchSkuModal.jsx:33-38`
- 类别：money-math · 验证：CONFIRMED
- 影响：批量设为 1.005 或倍数结果带 3 位小数时会被 toFixed(2) 静默改成另一个价格；矩阵编辑使用 matrixValue 明确拒绝 3 位小数（sku-matrix.js 33 行）。同一价格有两个入口、两套精度规则，商家输入的价格可能被悄悄改错。
- 建议：应用前用 matrixValue(String(value),'price_gbp')（库存用 parseStockQuantity）校验；无效时 toast.error 并 return，不应用。multiply/add 的结果若超过两位小数，先显示预览（复用 planMatrix）再确认；不要用 toFixed 静默改价。

#### [P3] 保存不校验选项名/选项值唯一，前台出现重复下拉与重复 option

- 位置：`apps/onesilkribbon/admin/pages/products/ProductOptionsCard.jsx:43`
- 类别：validation · 验证：CONFIRMED
- 影响：trySave 没有校验 trim 后选项名唯一，也没有校验同一选项下 value 唯一（只有 askGenerate 在生成时检查）。服务端同样不检查。保存后前台会渲染两个同名下拉框、重复 option，selectedAttrs 共用同一个键，选择状态错乱；React 还会因重复 key 报 warning。
- 建议：trySave 增加：attrConfig.filter(a=>a.name.trim()) 的名称唯一；每个 attr 的 options.map(o=>o.value.trim()) 非空且唯一；不满足时定位到选项卡并报出具体名称。buildProductPayload 去重或拒绝；服务端 admin_save_product/API 增加同样校验，防止绕过编辑器。ProductOptionsCard 添加选项/值时即时提示重复。

#### [P3] 删除单个 SKU 无确认/撤销

- 位置：`apps/onesilkribbon/admin/pages/products/ProductSkuTable.jsx:68-71`
- 类别：ux · 验证：CONFIRMED
- 影响：单击垃圾桶会立即从草稿移除该变体；保存后没有订单记录的 SKU 被物理删除，价格、库存、图片和属性无法恢复，有订单的也只是停用。这里没有 ConfirmDialog，也没有撤销；而批量重新生成和删除商品都有确认，防护等级不一致，误点一次就可能丢掉变体数据。
- 建议：复用 ConfirmDialog（或 ProductEditor 的 confirm 状态）在删除单个 SKU 前确认；或在 removeSku 后显示带「撤销」的 toast，撤销时从 deletedSkuIds 移除 id 并恢复原行。批量删除/生成继续使用现有确认。

#### [P3] 成本加载失败时「重试」按钮实际打开成本编辑器

- 位置：`apps/onesilkribbon/admin/pages/products/StockView.jsx:119-121`
- 类别：ux · 验证：CONFIRMED
- 影响：/api/admin/profit?view=model 加载失败时，成本列显示「重试」，但按钮 onClick 固定执行 setCostSku(k)，只打开成本编辑器，不会重新请求 profit；表格里的「重试」文字会一直存在，重试承诺落空，商家容易误以为已经重新加载。
- 建议：costError 时点击可调用 reloadProfit，或在 ProductProfit onClose 时 reloadProfit；把可见文案改为「编辑成本」并单独提供重试入口，避免与 aria-label 不一致。

<details><summary>本维度未能覆盖/存疑</summary>

- 未能连接真实 Supabase 数据库核对历史数据形状（specifications 为对象、attribute_config 中数值/空值、SKU 属性键大小写或空格、旧订单分布）；相关 finding 的数据前提来自代码路径、迁移注释和测试夹具，置信度已逐条标注，建议在生产副本上抽样验证。
- 本次为只读审查，未启动应用做浏览器端复现，也未运行 npm test / e2e；建议先为 findings 中的 A-D、H-J 写组件/API 回归测试，再执行现有 node --test 套件。
- 只审查了后台商品编辑器及其直接依赖。支付、结账、优惠券、邮件、库存 API（admin/api/stock.js）和成本模型细节未逐行审查；成本/库存与编辑器的口径只做了接口层交叉检查。
- app/collections/[slug]/[productSlug]/ProductClient.jsx 和 components/fabric/FabricProductClient.jsx 只读了选项与购买判断相关片段（ProductClient 1-420 行及 grep），前台结论基于 lib/product-selection.js、lib/product-variants.js、lib/fabric.js 的完整阅读。
- 未上报的其他观察：ProductEditor 的 catalogueOnly 与 fabricView.catalogueOnly 在「启用但价格为 0 的 SKU」上口径不同；ProductImagesCard 的图片失败状态按 URL 缓存，替换图片后可能残留；ProductSkuTable 在搜索过滤时 addSku 的滚动索引按完整 skus.length 计算，可能滚不到新行；FabricCategoryManager 编辑 position 为 null 的类目保存时会 Number(null)=0。影响较小或依赖未确认数据，留作人工验证。
- 未对嵌套 Modal（商品编辑器 + 确认框 + 成本弹窗）的焦点锁定、滚动锁定和 Escape 顺序做组合测试；Modal 基础实现已完整阅读。
- 未审查 .claude/worktrees/**、node_modules、.next、backups、output(s)、public 静态资源，符合任务排除范围；Next.js 的 useSearchParams + history.replaceState 同步行为查过 node_modules/next/dist/docs/01-app/02-guides/single-page-applications.md，未发现 useUrlState 的逻辑问题。

</details>

### product-editor-ux · 核心：后台商品编辑器 UX、可访问性与交互性能

#### [P1] 空白价格会进入「仍然保存」确认，但服务端必然拒绝保存，错误文案还指向库存

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:199-203`
- 类别：validation · 验证：CONFIRMED
- 影响：新增 SKU 的 price_gbp 默认是空字符串，这里把「价格为 0」和「价格没填」都送进确认框，第 340-342 行文案明确说仍可保存。但 admin/api/products.js 第 421-434 行对任何 SKU（含停用）的 price_gbp 为空都返回「规格价格或库存无效；库存请填写 0 或正整数」，不指明行号。商家点「仍然保存」只会反复失败，且错误文案误导到库存；停用的空白价格 SKU 同样无法保存。
- 建议：在 trySave 中把空字符串价格作为阻塞校验：先按面料草稿规则 normalize（仅 normalizeFabricDraftSkus 允许），否则找出第一个空价格行 index，reveal 到该行并聚焦价格 Input，setError(`第 ${index+1} 行（${规格标签}）还没有价格`)。确认框只保留启用中的 0 价格。同步修改 admin/api/products.js 的 400 响应，返回带 SKU 标签的 fields 文案。

#### [P1] 在 SKU 行里修改选项值不会同步到「选项」配置，保存后新值在店面不可选

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:147-162`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：只有面料商品的 Colour 会回写 attrConfig；非面料商品以及面料的 Width/Length 等属性，在 SKU 行直接输入新值只改 skus。保存后 attribute_config 仍是旧值，而店面 productOptionGroups/selectionIsComplete 只按 attribute_config 生成下拉项（lib/product-selection.js 3-6），新值无法被顾客选中；旧选项下也可能只剩空 SKU，库存汇总与真实可售状态不一致。
- 建议：二选一：(1) 当 attribute_config 中存在该属性时，把 SKU 行属性 Input 设为只读并在 hint 里说明去「选项」修改；或 (2) 在 updateSkuAttr 中把 value upsert 进 attrConfig.options（旧值无其他 SKU 使用时重命名，有则保留），面料颜色逻辑可复用。保存前对每个 SKU 属性值做 exists-in-options 校验，不通过时定位到该行并阻止保存。边界：兼容旧数据中不在选项里的值，允许一次性加入选项并提示。

#### [P2] 每次输入都 JSON.stringify 全部 SKU 并与快照比较，2000 SKU 时逐键卡顿

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:83-88`
- 类别：performance · 验证：CONFIRMED
- 影响：任意 SKU 价格/库存输入（甚至商品名称输入）都会改变依赖，useMemo 随即对整个 skus 数组做深序列化；2000 个 SKU、每个含 attributes/images 时，每次按键都全量 JSON.stringify。同时 258-260 行的 presentation()/collectPhotos() 也随 skus 变化全量重算（多次遍历、排序、Map 构建），叠加在每次输入上。
- 建议：不要在 render 期序列化：用 dirty revision（每个 setForm/setSkus/setImages/setAttrConfig/setSpecifications 包装器里 revision++，加载或保存成功时 reset），或者把 JSON.stringify 推迟到 close/beforeunload 时按需执行。presentation/collectPhotos 可按区块拆 memo 或用 useDeferredValue；updateSku 改为按 id/索引 Map 更新，避免整数组 map。注意保留 aliasDirty 与 deletedSkuIds 的变更。

#### [P2] SKU 列表一次性渲染全部行，2000 SKU 时首屏与每次按键都要 reconcile 上万个输入框

- 位置：`apps/onesilkribbon/admin/pages/products/ProductSkuTable.jsx:36-74`
- 类别：performance · 验证：CONFIRMED
- 影响：rows.map 没有虚拟化、分页或行级 memo；每行包含多个受控 Input、Checkbox、缩略图，面料行还有两个色值控件。2000 SKU 时首屏 DOM 巨大，任何一次价格输入都会触发整张表重渲染（并叠加 ProductEditor 的全量 snapshot/presentation 计算），移动端会明显卡顿。p.variants 也没有 max-height，下面的「选项/参数/高级设置」必须滚过全部行才能到达。
- 建议：超过阈值（建议 100 行）启用分页或窗口化：默认只渲染可视区与搜索过滤后的行；把行拆成 React.memo 的 SkuRow，回调使用 useCallback/稳定 key。搜索输入用 useDeferredValue。给 .variants 加 max-height + overflow:auto 或分页条；矩阵视图保留现有 10000 格上限并降低上限阈值。

#### [P2] 重复的规格组合只在「按选项生成」时检查，手动新增/编辑后可保存两条相同组合

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:121-126`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：重复检查只存在于 askGenerate；trySave（170-204 行）没有同等的 attributeKey 去重，数据库 product_skus 对 attributes 也没有唯一约束（supabase/schema.sql 31-45）。商家手动「添加规格」并填入与现有行相同的 Colour/Width/Length 后保存会成功，产生两条同组合 SKU：店面下拉只能匹配到其中一条，另一条库存永远卖不出去，列表库存汇总却仍包含它。
- 建议：在 trySave 入口用 attributeKey 建 Map<key, firstIndex> 扫描全部 skus（含停用行）；发现重复时记录后出现的行号，reveal 到该行并 setError(`第 ${duplicateIndex+1} 行与第 ${firstIndex+1} 行规格相同`)，聚焦其属性输入。建议同时在 RPC admin_save_product 中做同样校验并返回 400，避免其他调用方绕过；允许单行空 attributes 的默认规格。

#### [P2] 删除选项或选项值不会处理已有 SKU，保存后这些 SKU 在店面不可选

- 位置：`apps/onesilkribbon/admin/pages/products/ProductOptionsCard.jsx:30-37`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：这里（以及第 26 行删除整个选项）只改 attrConfig，ProductEditor 的 skus 不变，保存时两边各自提交。非面料商品的店面下拉来自 attribute_config，被删的值不再出现，但对应 SKU 仍 active、仍有价格库存；多属性商品中这些 SKU 无法被顾客选到，库存统计与可售状态脱节。面料商品虽由 SKU 生成颜色，但选项配图和目录模式的色号同样会受影响。
- 建议：删除前扫描 skus 中属性名/值与待删项匹配的行：有引用时弹确认并列出受影响 SKU 数量，提供「同时停用/删除这些 SKU」或「取消」；确认后同步更新 skus 和 deletedSkuIds。删除整个选项时同理。若选择保留 SKU，则不要把该值从 attribute_config 移除，或强制先重新生成规格。

#### [P2] 未命名的选项，或只有图片没有值的选项，在保存时被静默丢弃

- 位置：`apps/onesilkribbon/admin/pages/products/product-editor-helpers.js:67-69`
- 类别：validation · 验证：CONFIRMED
- 影响：cleanConfig 直接过滤掉 name 为空的属性，并丢弃 value 为空的选项（连同 image）。编辑器界面不会提示；商家填了选项值和配图后点保存会收到「已保存」toast，重新加载后该选项/图片消失。非面料商品还没有「有图片的选项缺名称」的前置校验（ProductEditor 183-186 只对启用中的面料商品执行）。
- 建议：在 trySave 增加阻塞校验：任何属性只要存在非空 option.value、option.image，或已被 SKU 使用，但没有 name，就定位到「规格选项与批量生成」并提示具体属性序号；任何有 image 但 value 为空的选项同样报错。若产品确实允许暂存，则 buildProductPayload 不要静默 filter，而是返回可展示的警告并在保存成功页列出被忽略项。

#### [P2] 批量改价/库存点击即生效，无预览、无范围复核、无撤销

- 位置：`apps/onesilkribbon/admin/pages/products/BatchSkuModal.jsx:24-41`
- 类别：ux · 验证：CONFIRMED
- 影响：默认筛选是「全部」，applyValue 直接 onApply(skus.map(...))；选错模式或「乘以 0.1 / -1」会立即改掉所有目标 SKU 的价格，界面只弹 toast。编辑页没有「放弃未保存修改/撤销本次批量调整」，唯一的恢复办法是手工改回或离开页面丢弃全部修改。对比 SkuMatrix 有 diff 预览，这里没有，对非技术商家风险高。
- 建议：在 modal 内先计算 diff（目标行数、前 5 行 before→next），展示在确认步骤，用户点「应用 N 项」后再 onApply；multiply 要求 value>0，add 显示会被夹到 0 的行数。保存上一次批量操作的 skus 快照，提供「撤销本次批量调整」。默认范围提示改为「全部 N 个（含停用）」。

#### [P2] 单行 SKU 删除是即时且不可撤销的小图标按钮

- 位置：`apps/onesilkribbon/admin/pages/products/ProductSkuTable.jsx:68-71`
- 类别：ux · 验证：CONFIRMED
- 影响：trash 按钮没有确认，点一下行就消失；有 id 的 SKU 会被加入 deletedSkuIds，保存后无订单历史的规格会被永久删除（价格、图片、色值全部丢失；有订单的只会停用）。密集列表 + 30px 图标很容易误触，页面没有撤销/恢复入口。
- 建议：onRemove 对 k.id 存在的行先弹 ConfirmDialog（列出规格值），或删除后显示「已删除 N 个规格 [撤销]」toast，把被删对象暂存并支持恢复；未保存的新行可以直接删除。ProductSkuTable 第 75 行的待删除计数旁增加「恢复全部」入口。

#### [P2] 保存失败只显示 e.message，丢弃服务端返回的 fields，也不会定位到具体行/字段

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:218-221`
- 类别：validation · 验证：CONFIRMED
- 影响：admin/api/products.js 多个 400 会返回 fields（面料上架缺项、specifications 错误等），ApiError 也保存了 data，但这里只拼接 message，因此 SaveBar 只有一句笼统文案。trySave 的价格/库存错误也只 reveal(variantsRef) 整个区块，2000 行时无法知道是哪一行；选项图片缺名称的分支（183-186）甚至不滚动。
- 建议：catch 中读取 e.data?.fields，映射到「基本信息/选项/参数/规格」区块并 reveal + 聚焦第一个错误控件；trySave 的 invalid/blank 分支返回具体 index，滚动到 `[data-variant]` 第 index 行并把焦点放到对应 Input。给这些 Input 加 aria-invalid/aria-describedby；错误修正后即时清除（与 P3 的 stale error 一并处理）。

#### [P2] 中文商品名自动生成空 slug，且每次改名称都会覆盖手填的网址

- 位置：`apps/onesilkribbon/admin/pages/products/ProductBasicCard.jsx:54-59`
- 类别：ux · 验证：CONFIRMED
- 影响：slugify 只保留 [a-z0-9]（admin/lib/format.js 34-35），中文名称会得到空串；新建商品输入中文名后网址为空，保存被 trySave 拦下并把错误指向折叠的「高级设置」。商家随后手填英文网址，再回头改一次商品名，onChange 又用 slugify(name) 覆盖手填值。字段提示却写「根据商品名称自动生成，一般不用改」。
- 建议：新增 slugTouched 状态：只有用户没手动改过 slug 时才随名称生成；对非 ASCII 名称给出稳定回退（拼音库或 `product-<tempId>`），不要把空串写进表单。新建时把「商品网址」放到基本信息或允许保存时自动生成；名称变化时若 slug 已被手改则不覆盖。

#### [P2] 浏览器后退/历史导航不会触发未保存确认

- 位置：`apps/onesilkribbon/admin/ui/index.jsx:421-439`
- 类别：ux · 验证：CONFIRMED
- 影响：useUnsavedWarning 只监听 beforeunload（刷新/关标签）和文档捕获阶段的 <a> 点击；Next App Router 的浏览器后退是 popstate 客户端导航，不触发 beforeunload。商品编辑页或 QuickProduct 抽屉里改了价格后按浏览器后退会直接丢修改，没有确认。
- 建议：dirty 时向 history push 一个哨兵 state，并监听 popstate：用户取消时用 history.pushState 恢复当前地址，确认后才允许后退；封装 useNavigationGuard 同时处理 popstate 与 Next Link 点击。抽屉场景（非路由）在打开时也 push 哨兵。补一条 E2E：改价格→后退→出现确认，取消后仍在原页。

#### [P2] 加载失败会整体替换已加载的编辑器，且没有重试按钮

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditorPage.jsx:41-49`
- 类别：ux · 验证：CONFIRMED
- 影响：error 判断在 data 判断之前；保存成功后 onSaved 调 load() 重新取数，一次瞬时网络失败就 setError，页面从编辑器变成只有标题 + 错误文字的页面（数据其实还在内存），商家无法继续编辑，也没有「重试」。首次加载失败同样只能返回列表。
- 建议：仅在 !data 时渲染全屏错误，并加「重试」按钮调用 load()；有 data 时把错误渲染成编辑页顶部的 Notice（保留编辑器），或在保存后刷新失败时用 toast 并保留当前表单。把初始加载错误和后台刷新错误分成 loadError/refreshError 两个 state，避免保存后的刷新失败清空界面。

#### [P2] 全页保存栏的错误没有 aria-live，读屏用户收不到保存失败提示

- 位置：`apps/onesilkribbon/admin/ui/index.jsx:56-65`
- 类别：a11y · 验证：CONFIRMED
- 影响：SaveBar 把 error 渲染成普通 span.textDanger，没有 role=alert/aria-live；而 ProductEditor 抽屉 footer（第 328 行）用了 role="alert"，两条路径行为不一致。全页编辑（主要入口）保存失败时视觉上能看到红字，但键盘/读屏用户没有播报，错误又离焦点很远。
- 建议：给错误容器加 role="alert" aria-live="assertive" aria-atomic="true"（clean/dirty 文本可用 aria-live="polite"）；错误出现后把焦点移到第一个无效控件或错误摘要（tabIndex=-1）。把抽屉的 alert 与 SaveBar 抽成同一个 ErrorSummary 组件，保证两条路径一致。

#### [P3] 「SKU / 规格 / 选项」混用，批量弹窗对于面料还显示错误的计价单位

- 位置：`apps/onesilkribbon/admin/pages/products/BatchSkuModal.jsx:78-83`
- 类别：ux · 验证：CONFIRMED
- 影响：同一概念在界面里叫「规格」（ProductSkuTable）、「SKU」（本弹窗标题、ProductEditor 139 的 toast、删除 aria-label、成本按钮）、「选项」（ProductOptionsCard）；非技术商家难以判断「批量调整 SKU」会不会动到选项。面料模式（fabricMode）下批量弹窗仍写「价格 (£)」和「库存」，没有 /米 与（米），而列表里是「价格 (£/米)」。
- 建议：统一面向商家的术语为「规格」，SKU 只放在括号或技术字段；批量弹窗按 fabricMode 传入 label：价格（£/米）、库存（米），步长提示一致；选项卡片里的按钮改为「按选项生成规格」。同步替换 ProductEditor/ProductSkuTable/BatchSkuModal 的 title、aria-label、toast 文案。

#### [P3] 商品图排序只有 HTML5 拖拽，触屏和键盘无法排序，提示却只写「拖动」

- 位置：`apps/onesilkribbon/admin/pages/products/ProductImagesCard.jsx:40-44`
- 类别：a11y · 验证：CONFIRMED
- 影响：draggable/onDragStart/onDrop 是桌面鼠标方案，iOS/Android 上不会触发，键盘也无法拖动；卡片副标题写「拖动商品图排序」。虽然图片弹窗里有前移/后移，但入口隐蔽且要求先打开图片，手机商家实际上无法方便排序。
- 建议：在每个商品图 tile 上增加前移/后移图标按钮（移动端至少两个 40px 按钮），或提供上下箭头并保留拖拽；副标题改为「拖动或使用箭头排序」；给 tile 加 tabIndex 与方向键支持，焦点样式沿用 .root :focus-visible。

#### [P3] 2000 行 SKU 表里价格/库存/删除控件的可访问名称完全相同，没有行上下文

- 位置：`apps/onesilkribbon/admin/pages/products/ProductSkuTable.jsx:59-66`
- 类别：a11y · 验证：CONFIRMED
- 影响：价格和库存 Input 只用 label 包裹「价格/库存」，删除按钮统一 aria-label="删除 SKU"，色值控件统一「选择色值/色值」。读屏用户逐格 Tab 时无法知道当前是哪个颜色/宽度；2000 行场景几乎不可用。
- 建议：给每个 Input 加 aria-label，组合当前规格值：aria-label={[label, ...Object.values(attrs).filter(Boolean)].join(' ')}；删除按钮加删除 ${shade || attrs}；或每行用 role="group" aria-label。保留现有可见 label 文本。

#### [P3] 规格参数行用 placeholder 当标签，读屏和回填时无法辨认字段

- 位置：`apps/onesilkribbon/admin/pages/products/ProductSpecificationsCard.jsx:42-52`
- 类别：a11y · 验证：CONFIRMED
- 影响：每个参数行只有两个裸 Input + 占位符「名称，如 Material / 内容，如 …」，没有 label/aria-label；占位符是英文示例，多行时读屏只能听到重复的「名称，如 Material」，删除/添加后行序变化更难辨。FabricTypeSelect 的 aria-label 还是英文 'Fabric type'。
- 建议：为每行加 aria-label={`参数名称 ${i+1}`}、`参数内容 ${i+1}`，或行内加视觉隐藏 label；把 FabricTypeSelect 的 aria-label 改为中文「面料类型」，并在选择框前显示可见标签；保持 placeholder 只作示例。

#### [P3] 保存错误只在再次保存或改内部中文名时清除，修正其它字段后红字仍然保留

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:272-273`
- 类别：ux · 验证：CONFIRMED
- 影响：onAliasDirty 里顺手 setError('')，但修改商品名称/网址/价格/库存不会清 error；商家看到「请填写商品名称」后补上名称，底部仍显示同一错误，可能以为仍未通过或反复点保存。
- 建议：把错误状态改为字段级，或至少在 setForm/updateSku/updateSkuAttr 的入口清除对应该字段的错误；SaveBar 的错误只在 dirty 状态变化或下一次 trySave 时重新计算。保守做法：在这些 mutator 中统一 setError('')。

<details><summary>本维度未能覆盖/存疑</summary>

- 未在浏览器中用真实 2000 SKU 商品压测首屏、滚动与输入延迟；性能结论来自代码路径，建议在预发环境用 2000 行数据测量 p95 输入延迟。
- 未完整审查相邻组件 ProductProfit、MediaPicker、FabricCategoryMove、product-duplicate、Categories，它们超出本次分配文件范围，可能还有批量/成本流程问题。
- 生产数据库是否另有 supabase/schema.sql 之外的 product_skus 唯一索引或触发器未核实；重复规格组合 finding 基于 migrations 与 schema.sql 的静态阅读。
- 未运行 E2E 或 axe；浏览器后退拦截、Modal 焦点恢复、iOS 拖拽与 container query 行为建议在 Chrome/Safari 移动端实测。
- 未验证 React 19 inert 在当前浏览器下对焦点丢失/恢复的实际影响。
- 新建商品允许「上架但无规格」保存，且待核对提示只在 !isNew 时显示（ProductEditor 265 行）；这是否为有意的草稿流程未确认，因此未列为 finding。
- 只对样式 token 做了语义检查，没有做完整 WCAG 对比度计算；warning/soft 组合接近 4.5:1，建议用 axe/pa11y 复核。
- lib/fabric.js 只阅读了草稿归一化与 fabricPublishErrors 相关片段，未全量审查面料视图逻辑。
- 未检查后台接口权限、CSRF、请求体大小等安全维度，不在本审查维度内。

</details>

### product-server-api · 核心：商品服务端 API、校验与数据完整性

#### [P2] 库存搜索把整个匹配目录和全部 SKU 载入内存后再分页

- 位置：`apps/onesilkribbon/admin/api/products.js:210-233`
- 类别：performance · 验证：CONFIRMED
- 影响：`GET /api/admin/products?view=stock&q=…`（或有面料类目筛选时）会先用 fetchAll 读完所有匹配商品，再按 80 个商品一组串行调用 productSkus 拉取每个商品的全部 SKU（每个分块还带 count:'exact'），最后在 Node 里排序并 slice 当前页。搜索词很宽（单个字母、Silk）时会发起数十次串行 PostgREST 往返、持有上万行 JSON；pageSize 最大 100 完全限制不了内部工作量，容易触发 serverless 超时/内存告警，搜索输入期间每次请求都会重复。
- 建议：把过滤、排序、分页下推到 SQL：对 product_skus 使用 products!inner，在 .or() 中同时匹配 products.name / products.slug / sku_code / colour（内部名仅在有权限时加入），然后 .order(...).range(from,to) 一次取当前页并用 count:'exact' 取总数；sort=qty 也放进 ORDER BY。若保留内存实现，必须限制 ids.length（如 500，超限返回 400 提示缩小搜索），并对分块使用受控并发（如 4 个 Promise.all 批次）；q 仍必须经过 cleanSearch/escapeLike。

#### [P2] 「待完善」视图每次请求全量扫描所有商品与 SKU

- 位置：`apps/onesilkribbon/admin/api/products.js:128-147`
- 类别：performance · 验证：CONFIRMED
- 影响：列表页的「待完善」视图每次都通过 fetchAll 取回全部商品（含 images/specifications/attribute_config），再以 50 个商品为一批串行读取全部 SKU 并逐个执行 presentation()。page 参数只影响最后的 slice，翻页、刷新、修改筛选都会重做全量工作；商品上千时会长时间占用 Node 内存和数据库连接，容易超时，而且该视图正是商家用来做目录体检的入口。
- 建议：把 issues 判定下沉到数据库并分页：新增 RPC 返回当前页商品 + issues + total（或在 products 上维护派生列/物化视图，写操作失效）。若暂时保留 JS 判定，至少只 select id,name,slug,collection,images,attribute_config,specifications，分块改为受控并发，并对一次处理商品数设上限（超限返回「结果过多，请先按系列筛选」）。

#### [P2] 商品保存缺少幂等键，重试或并发保存会插入重复 SKU

- 位置：`apps/onesilkribbon/admin/api/products.js:461-465`
- 类别：race-condition · 验证：CONFIRMED
- 影响：请求没有幂等键；编辑器新加的 SKU 不带 id，admin_save_product 对无 id 行一律 perform admin_insert_sku(...)。保存响应丢失（超时/断网）后商家再点保存，或两个窗口同时保存同一组合，会为相同 attributes 插入两条 SKU（sku_code 随机且只有它唯一，product_skus 没有 (product_id, attributes) 唯一约束），前台变体选择器出现重复规格；同理，已提交成功的库存修改在重试时会因 loaded_stock_qty 仍是旧值而误报 stock_conflict。
- 建议：编辑器每次保存生成 requestId（crypto.randomUUID）放入 body；admin_save_product 增加 p_request_id，事务内先写入 product_save_requests(product_id, request_id) 并借助唯一约束判断重放，重放时直接返回上次结果。或给新 SKU 增加客户端生成的 client_sku_id，表中加 unique(product_id, client_sku_id) 并用 upsert。不要仅按 attributes 自动合并（合法改名会被误判）。库存分支可借鉴 admin_apply_stock_updates：当前 stock_qty 已等于提交值时返回 ok/already。

#### [P2] images/attribute_config/attributes 类型不合法时会被静默清空

- 位置：`apps/onesilkribbon/admin/api/products.js:348-353`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：只有 specifications 做了「键存在但类型不对就拒绝」的保护；images、attribute_config 和每个 SKU 的 attributes 没有同等校验。admin_save_product 中 admin_text_array('null'::jsonb)/admin_json_array 会把任何非数组值变成 {}/[]，SKU 的 v_attr 对非对象也回退为 {}，且这些键存在时会无条件覆盖旧值。任何客户端漏传/类型错误的更新（如 images: null、attribute_config: {}、attributes: null）都会在返回 200 的同时清空商品图片、选项配置或规格属性。
- 建议：在调用 RPC 前按 specifications 的模式校验：Object.hasOwn(product,'images') 时必须 Array.isArray 且元素全是 string；attribute_config 必须数组；每个 sku.attributes 必须是非 null、非数组的普通对象；非法直接 400 并返回字段名。数据库侧让 admin_text_array/admin_json_array 在「键存在但 jsonb_typeof 不是 array」时 raise exception 'invalid_images'/'invalid_attribute_config'，同时保留键缺失时「保持不变」的语义；补 images:null、attribute_config:{} 的 API 测试。

#### [P2] 复制商品遇 null 库存 SKU 必然失败

- 位置：`apps/onesilkribbon/admin/api/products.js:421-425`
- 类别：validation · 验证：CONFIRMED
- 影响：这里允许「已有 SKU（有 id）且 stock_qty 与 loaded_stock_qty 同时为 null」保持 null，但新建 SKU（无 id）传 stock_qty:null 会被拒绝。admin/pages/products/product-duplicate.js 的复制流程把每个 SKU 的 stock_qty 原样回传且不带 loaded_stock_qty，所以只要被复制商品存在 null 库存的规格（更新路径明确支持的合法状态），「复制商品」就整体返回 400「规格价格或库存无效；库存请填写 0 或正整数」，复制按钮对该商品失效。
- 建议：在 create 分支把无 id SKU 的 stock_qty == null 归一化为 0（与 admin_insert_sku 的 coalesce((p_sku ->> 'stock_qty')::numeric,0) 一致）；只有 sku.id 存在的 SKU 保留 null 语义。或在 duplicateProduct 中发送 stock_qty: k.stock_qty ?? 0。补一条测试：含 null 库存 SKU 的商品 create 成功且该 SKU stock_qty 落库为 0。

#### [P2] 商品 slug/name 缺少服务端格式与长度校验

- 位置：`apps/onesilkribbon/admin/api/products.js:447-456`
- 类别：validation · 验证：CONFIRMED
- 影响：服务端只校验了 specifications、SKU 价格/库存和 id；slug、name、description、collection 等字段原样传给 RPC。数据库只要求 slug 非空且唯一（text unique not null），没有字符/长度约束；编辑器对已有商品的 slug 只是自由输入、仅检查非空。含 /、?、#、空格或超长的 slug 会被保存并直接用于 /collections/<collection>/<slug>、sitemap.xml 和旧 slug 跳转表，产生 404、错误 canonical 或脏 URL；name 也没有长度上限。
- 建议：在 POST 入口校验：name 必须 string 且 1–200 字符；slug trim 后必须非空、≤80 字符并匹配 /^[a-z0-9]+(?:-[a-z0-9]+)*$/（拒绝空白、斜杠、#、?，拒绝保留字如 new）；description 限制长度（如 20000）；更新时校验 RPC 实际将写入的值。兼容旧数据可在渲染/跳转层对 slug 做 encode，但新写入必须收紧，并补 slug 非法值的 400 测试。

#### [P3] is_active 使用真值判断，null/0/'no' 会被当作上架

- 位置：`apps/onesilkribbon/admin/api/products.js:375-379`
- 类别：validation · 验证：CONFIRMED
- 影响：只要不是 false 或 'false'（例如 null、0、'no'、{}）都会被当成 true；更新一个已下架商品时若调用方传 is_active:null 想表达「不修改」，商品会被重新上架；新建时省略该字段也会默认上架。这是请求体类型校验缺口，且上架是影响门店可见性的实质状态变更。
- 建议：只接受 boolean（或显式 'true'/'false' 字符串）；null 视为未提供（走 existingProduct 的保留逻辑）或直接 400；在 effectiveProduct/rpcProduct 中传规范化后的 boolean。补测试覆盖 null/0/'no'/{} 四种值。

#### [P3] 价格未校验两位小数，数据库会静默四舍五入

- 位置：`apps/onesilkribbon/admin/api/products.js:421-423`
- 类别：money-math · 验证：CONFIRMED
- 影响：没有两位小数精度校验：'10.999' 通过后由 price_gbp numeric(10,2) 静默四舍五入成 11.00（实际售价与提交值不一致）；'1e3'、'0x10' 也能通过 Number()，但 PostgreSQL ::numeric 转换会失败，最终返回与价格无关的「规格价格或库存无效／规格列表有无效或重复记录」400，难以排查。客户端 matrixValue 有两位小数校验，客户端与服务端规则不一致。
- 建议：增加 parsePrice 校验（可放在 admin/lib/stock-quantity.js 旁）：字符串必须匹配 /^\d{1,8}(?:\.\d{1,2})?$/，拒绝科学计数法/十六进制；number 输入校验 Math.abs(price*100 - Math.round(price*100)) < 1e-6。错误文案带上 SKU 标签与收到的价格字段，并补 '10.999'、'1e3' 的测试。

#### [P3] cleanSearch 未处理 ILIKE 的 _ 通配符

- 位置：`apps/onesilkribbon/admin/api/_helpers.js:34-36`
- 类别：validation · 验证：CONFIRMED
- 影响：_ 没有处理，而它是 ILIKE 的单字符通配符：products.js 的 .or()（name/slug/alias）以及 .ilike('sku_match.sku_code')、.ilike('colour_match.colour') 中，搜索 a_b 会命中 axb 等无关商品，也无法按字面搜索 _。media.js:67 的 filename 搜索同样没有处理 %/_; 另外 %/* 是被删除而不是按字面搜索，50% 会被悄悄变成 50，与 escapeLike 的转义策略不一致。
- 建议：统一后台模糊搜索策略：把 _ 与 %/* 一起替换为空格（保持「不允许通配符」的现有语义），或在列级 .ilike 场景使用 escapeLike；.or() 字符串内不要使用反斜杠转义（会被 PostgREST 语法吞掉）。给 cleanSearch 补单测：a_b、50%、a,b(c)"d\e 的输出，并同步 media GET 的 filename 搜索。

#### [P3] 非法 JSON、非 UUID 参数与超大 page 被映射为 500

- 位置：`apps/onesilkribbon/admin/api/products.js:333`
- 类别：error-handling · 验证：CONFIRMED
- 影响：非法 JSON 会在这里抛出并被外层 catch 当成服务器错误，返回 500 并写入 Sentry；admin/api/stock.js:23 的 await req.json()、admin/api/media.js:193 的 await req.json() 有同样问题（同仓库的 products PATCH、fabric-categories 已用 .catch(() => null)）。另外 GET ?id=（249 行）与 view=stock&productId=（200 行）没有 UUID 校验，会触发 Postgres 22P02 变成 500；pageRange 对 page 没有上限，可产生巨大 offset。
- 建议：所有 req.json() 统一 .catch(() => null) 后走现有 400 分支；对 id/productId/deletedSkuIds 复用 PATCH 中的 UUID 正则先校验（400/404）；pageRange 给 page 设上限（如 10000）或按 totalPages 校正。补测试：非法 JSON、?id=abc、?page=999999999 均返回 4xx。

#### [P3] 工作台库存预警计数与库存视图筛选用不同口径

- 位置：`apps/onesilkribbon/admin/api/products.js:180`
- 类别：data-consistency · 验证：CONFIRMED
- 影响：本次改动给所有库存预警筛选加了 price_gbp > 0；但工作台「库存预警」数字来自 admin_paid_dashboard/admin_dashboard 的 lowStock（coalesce(s.stock_qty,0) <= threshold 且 s.is_active is not false 且 p.is_active is not false，见 supabase/migrations/2026-12-13-admin-profit.sql:122-129 与 2026-11-07-admin-dashboard.sql:34-41），没有价格条件。工作台卡片链接到 /admin/products?view=stock&status=warning&stockSort=qty，零价草稿 SKU 会让卡片数字大于点进去的列表总数，商家会追查不存在的预警。
- 建议：二选一并同步两处口径：在 admin_paid_dashboard 和 admin_dashboard 的 lowStock 查询加 and s.price_gbp > 0，或从 availability 去掉价格条件（若希望零价 SKU 也算库存预警）。加一条测试断言 dashboard.lowStock 与 view=stock&status=warning 的 total 在相同数据下相等。

<details><summary>本维度未能覆盖/存疑</summary>

- 未能用真实 PostgREST 验证两个关键语义：1) 顶层 .or() 中 sku_match.not.is.null / colour_match.not.is.null 是否把嵌入过滤提升为父行过滤（决定商品搜索是否只返回命中 SKU 的商品）；2) !inner 下 count:'exact' 是否按父行计数（若按 join 行计数，view=counts 的 out/low 会偏大）。本地无 PostgREST 服务，外网文档抓取被拦截（postgrest.org 不可访问，WebSearch 返回异常），只能依据 postgrest-js 注释确认 () 为空嵌入、!inner 为内联过滤。
- 未运行完整测试套件，也未连接生产 Supabase 执行任何查询/写入；本报告为只读静态审查，并用仓库内 PGlite 测试和 Next 16 文档辅助核对。未验证生产数据中是否确实存在 stock_qty=null 的 SKU，因此「复制商品失败」的置信度标为 medium。
- 未审查非本维度的后台模块（admin/api/orders.js、customers.js、journal.js、coupons.js、maintenance.js、site-images.js 等）和前台 storefront 全部代码；lib/fabric.js 只按需读了 180-299、500-619 两个片段（文件共 904 行），未逐行审查。Node_modules 中的 Next 16 docs 只核对了 revalidateTag、unstable_cache、proxy、sitemap 等相关条目。
- 以下已发现但未列入 findings 的较小风险建议一并修复：1) admin/api/media.js DELETE 先删 Storage 再删 media 记录，且 select 未解构 error（196、213-216），DB 删除失败会留下指向已删文件的坏记录；2) admin/api/products.js 内部中文名 PATCH 的「存在性检查→upsert」不在同一事务（301-309），商品并发删除时外键 23503 会变成 500；3) productSkus 多页读取按可变 stock_qty 排序（products.js 44-57、206-207），两次分页间订单扣库存可能造成重复/漏行而 count 校验发现不了；4) admin/api/audit-log.js GET 无 try/catch（17-21），网络错误会成为未处理的 500；5) admin/api/media.js 上传在 req.formData() 完整缓冲后才检查 4MB（79、88-93），实际内存上限依赖代理/平台；6) collection=silk-fabric 的列表请求每次都 fetchAll 全部面料商品再在 JS 过滤（products.js 108-121）；7) productSkus 设了 10 万行硬上限（products.js 47），大批量商品页超过时会直接报 Incomplete SKU read。
- product_internal_name_access 表以 id boolean primary key 设计（supabase/migrations/2026-11-23-internal-product-names.sql），实际只能存在一行 owner_email_hash，即只有单个后台账号能访问内部中文名；本报告按「预期设计」处理，未作为 finding。
- 未验证 admin/api/products.js 中 productList 的 fabric 分支在「category/type 过滤 + 排序」时，第二次 .in('id', ids) 查询返回顺序与 filterFabricCatalog 顺序是否在所有排序模式下都一致；静态推断默认排序一致，但未实测。

</details>

### db-schema · 核心：数据库 schema、RLS、事务函数与迁移

#### [P2] admin_media_usage 在 jsonb 图片列上运行时报错，媒体删除 500

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-08-admin-backoffice.sql:121-127`
- 类别：compatibility · 验证：CONFIRMED
- 影响：2026-11-21-product-image-column-types.sql 专门兼容了“线上 images 是 jsonb、基线是 text[]”的两种布局，但 admin_media_usage 仍按 text[] 写 `= any(...)`；在 jsonb 列上执行会报类型错误（operator does not exist / op ANY/ALL requires array），而 admin/api/media.js 的 findUsage 只对 PGRST202 回退 legacy，其余错误直接抛出，导致 DELETE /api/admin/media 返回 500，所有图片都无法删除（SITE_MAP_2026-11-25.md:247 也记录了该已知问题）。
- 建议：把两处改成对两种列型都成立的写法：`exists (select 1 from jsonb_array_elements_text(to_jsonb(p.images)) img where img = v_url)`（to_jsonb(text[]) 会得到字符串数组），或 `to_jsonb(p.images) ? v_url`（jsonb 的 ? 对数组元素同样生效，且避免子串误匹配）。同时给 tests/admin-backoffice.test.cjs 增加 product/sku images 为 jsonb 的建表用例，覆盖 jsonb±text[] 四种组合。

#### [P2] 备份/恢复表清单漏掉内部名和面料类目 5 张表

- 位置：`apps/onesilkribbon/scripts/backup-tables.mjs:3-37`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：TABLES 中没有 product_internal_names、product_internal_name_access、admin_fabric_categories、admin_fabric_category_types、admin_fabric_category_overrides。backup-export 只遍历 TABLES，restore-import 的 RESTORE_ORDER（63-74 行）也只覆盖这些表，因此备份会静默不含内部中文名、面料类目/布种规则/商品手动归类；换库或灾难恢复后这些后台配置全部丢失且没有任何报错。文件头注释“新增表时只改这里”说明这是遗漏而非有意排除。
- 建议：在 TABLES 增加：product_internal_names（order: ['product_id']）、product_internal_name_access（order: ['id']）、admin_fabric_categories（order: ['id']）、admin_fabric_category_types（order: ['fabric_type']）、admin_fabric_category_overrides（order: ['product_id']）；在 restore-import 的 RESTORE_ORDER 中按父表在前插入：admin_fabric_categories → admin_fabric_category_types → products → admin_fabric_category_overrides，并把 product_internal_names 放在 products 之后、product_internal_name_access 放在 settings 附近。再加一个测试：查询 information_schema.tables 中 public 下所有业务表，与 TABLES 名称集合做双向差集，缺一即失败。

#### [P2] 部分 SKU 负载会清空颜色/属性/图片并重新启用已停用规格

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-06-product-save-atomic.sql:242-301`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：商品字段用 `p_product ? 'name'` 之类的存在性判断保留缺省值，但 SKU 字段没有：只传 `{id, loaded_stock_qty, stock_qty, price_gbp}` 这类小更新时，colour 会被重置为“默认”、colour_hex 重置为 #D4C5B0、width_mm/length_m 变 null、attributes 和 images 清空，且 `is_active = coalesce((v_sku ->> 'is_active')::boolean, true)` 会把一个因订单历史被停用的规格重新上架。tests/product-save-atomic.test.cjs:129-131 已经用这种部分负载调用并复现（只断言了 images/stock，没断言颜色和属性）。
- 建议：对已有 SKU 的每个可省略字段都用存在性守卫，例如 `colour = case when v_sku ? 'colour' or v_attr ? '颜色' or v_attr ? 'Colour' or v_attr ? 'Color' then coalesce(...) else v_existing_sku.colour end`，attributes/images/width_mm/length_m/is_active/price_gbp 同样处理；或者显式约定“更新已有 SKU 必须带全字段”，在循环开头校验 `v_sku ?& array['colour','colour_hex','price_gbp','is_active','images','attributes']`，缺失时 `raise exception 'sku_partial_payload'` 并由 API 返回 400。两种方案选其一，不要保持当前“缺字段就写默认值”的行为。

#### [P2] admin_save_product 按提交顺序锁 SKU，可能与结账事务死锁

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-06-product-save-atomic.sql:242-253`
- 类别：race-condition · 验证：CONFIRMED
- 影响：结账 prepare_payment_checkout 按 `order by sku_id` 逐行更新库存/加锁（2026-10-14-inventory-coupons.sql:92-99），而这里按编辑器提交顺序逐个 `for update`，删除列表也按 JSON 数组文本顺序（第 222 行）。同一商品保存与结账并发、且两边顺序相反时会形成锁环，PostgreSQL 检测死锁后回滚其中一笔——后台保存随机失败并返回通用 500。2026-11-30-admin-stock-batch.sql 的注释明确写了要用稳定锁序避免和结账死锁，说明这是团队已认可的风险。
- 建议：在加锁前排序：删除循环改为 `select distinct value from jsonb_array_elements_text(p_deleted_sku_ids) order by value`；更新循环改为 `for v_sku in select value from jsonb_array_elements(p_skus) order by (value->>'id') nulls first loop`（新 SKU 无 id 排最前，不需要锁）。这样已有 SKU 的加锁顺序与结账的 sku_id 升序一致。补一个并发测试：一侧按 A,B、另一侧按 B,A 同时保存/结账，断言不再出现 40P01。

#### [P3] 小数米迁移在按文件名执行时会因 complete_payment_checkout 守卫中止

- 位置：`apps/onesilkribbon/supabase/migrations/20261130074929_fabric_decimal_metres.sql:34-55`
- 类别：migration-ordering · 验证：CONFIRMED
- 影响：该迁移必须早于 2026-11-30-payment-refund-ordering.sql 执行；后者已把 complete_payment_checkout 改写成不带 `::int` 的 `sum(quantity)`（2026-11-30-payment-refund-ordering.sql:189）。紧凑时间戳文件名 `20261130074929_...` 在字典序上排在所有 `2026-...` 连字符文件之后（Supabase CLI、`for f in *.sql` 都会这样执行），此时本迁移找不到旧文本，抛 'Unexpected definition for public.complete_payment_checkout(text,text)' 并整体回滚，部署卡住；若有人为跳过该迁移，而 admin_apply_stock_updates 已按 #31 建好，0.1 米库存会写进仍是 integer 的列（赋值转换四舍五入，2.5→3），静默改库存。MANIFEST 顺序本身是正确的，但顺序只靠文字约束，没有工具校验。
- 建议：不要按建议新增“按目录字典序执行”的测试或重命名文件——仓库的 inventory/payment 迁移本来就要求 MANIFEST 顺序，文件名排序不成立。只需让守卫容忍已升级库：`if position(change.old_sql in definition) > 0 then execute replace(...); elsif position(change.new_sql in definition) = 0 then raise exception ...; end if;`。注意原文建议的 `if position(new_sql) > 0 then continue` 有 bug：new_sql=‘sum(quantity)’ 是 old_sql=‘sum(quantity)::int’ 的子串，会在旧函数上误判为已迁移而跳过替换，必须像上面这样先查 old_sql。

#### [P3] products/product_skus 只清理读策略，写权限与非 SELECT 策略未收口

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-30-sku-public-visibility.sql:10-21`
- 类别：security · 验证：CONFIRMED
- 影响：schema.sql 只对 anon/authenticated 执行 `grant select on products, product_skus`（line 409），但整个仓库从未 `revoke insert, update, delete, truncate` 这两张表；若目标库沿用建表角色的默认授权（Supabase 对 postgres 在 public 新建的表默认 grant all 给 anon/authenticated，这也是本仓库其他迁移都显式 revoke 的原因）或历史授权，表级写权限仍在，只靠 RLS 默认拒绝兜底。该迁移只枚举清理 product_skus 的 SELECT/ALL 策略，products 完全没有同等清理，product_skus 上非 SELECT 的遗留策略也不会被删除（本项目 coupons 已被证明出现过遗留放行策略）；一旦存在这样的策略，登录客户即可改写商品/规格。现有测试只断言 anon 能读商品、不能读 orders，没有断言商品表无写权限。
- 建议：先 `revoke all on public.products, public.product_skus from anon, authenticated` 再显式 `grant select`（revoke all 会连 select 一起收回）；同时清理两张表上 roles 含 public/anon/authenticated 且 cmd 不为 SELECT 的策略，并在 database-bootstrap 测试里加 has_table_privilege 断言。上线前先查线上 pg_policies 和 has_table_privilege，若有遗留写策略则按 P1 处理。

#### [P3] 利润与面料类目迁移不可重复执行，重跑即失败

- 位置：`apps/onesilkribbon/supabase/migrations/2026-12-13-admin-profit.sql:6-39`
- 类别：migrations · 验证：CONFIRMED
- 影响：仓库约定迁移尽量可重复（schema.sql、baseline、pii 等都有 repeatable 测试），但本文件用裸 `create table`/`create function`/`create trigger`；20261204033631_admin_fabric_categories.sql（3-16、35-54 行）同样没有 if not exists / on conflict 的 seed。在 SQL Editor 超时后重试、或有人按 DEPLOY.md “逐个执行全部迁移文件”在已有库重跑时，会在 42P07/42710/23505 处中断整批执行，运维需要人工判断哪些对象已存在。
- 建议：改为 `create table if not exists`、`create or replace function`，并在 create trigger 前加 `drop trigger if exists osr_sync_sku_costs on public.settings;`；面料 seed 改为 `insert ... on conflict (lower(name)) do nothing`（或 `where not exists`），fabric_type 映射用 `on conflict (fabric_type) do nothing`；在 tests/database-bootstrap.test.cjs 的 repeatable 用例中加入这两份迁移。

#### [P3] orders_guest_email_idx 表达式与查询不一致，索引永远用不上

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-07-customer-identity.sql:23-38`
- 类别：performance · 验证：CONFIRMED
- 影响：索引表达式是 `lower(customer_email)`，查询条件是 `lower(btrim(customer_email))`，两者不是同一个表达式，规划器无法使用该索引；注释声称“Speeds up the claim”，实际每次 claim_guest_orders 都顺序扫描 orders。2026-11-25-customer-directory-and-erasure.sql 的订单查找也使用 lower(btrim(...))，同样无法命中。订单量增长后登录/删除客户会明显变慢。
- 建议：把索引改成查询的精确表达式：`create index orders_guest_email_idx on public.orders (lower(btrim(customer_email))) where user_id is null;`（btrim(text) 是 immutable，可建表达式索引），删除旧索引后重建；或统一把查询改为 lower(customer_email)（但存量大写/空格邮箱会漏匹配，优先改索引）。在 tests 中用 explain 断言该条件走 Index Scan。

#### [P3] finish_order_refund 用 int 累加小数米回补，返回数量被四舍五入

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-20-payment-recovery-fixes.sql:95-121`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：20261130074929_fabric_decimal_metres.sql:38 已把该函数里的 `sum(quantity)::int` 改成 `sum(quantity)`，于是 v_row.qty 变成 numeric，但 v_qty 仍是 int；`v_qty := v_qty + v_row.qty` 走 numeric→int 赋值转换会四舍五入，接口返回的 restocked.ok 对 0.1 米面料退款是错的（0.4→0、2.5→3），后台会显示错误回补数量。实际 stock_qty 的写入是 numeric，库存本身正确。
- 建议：把变量改为 `v_qty numeric := 0;`，返回 `jsonb_build_object('ok', v_qty, 'failed', 0)`（或显式 `round(v_qty,1)`），前端按一位小数展示；补一个 1.5 米面料整单退款测试，断言 restocked.ok = 1.5 且 stock_qty 精确增加 1.5。

#### [P3] stock_qty 缺少非负约束，保存 RPC 可写入负库存

- 位置：`apps/onesilkribbon/supabase/migrations/20261130074929_fabric_decimal_metres.sql:9`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：该约束只限制 0.1 米精度，没有 `stock_qty >= 0`；admin_save_product 与 admin_insert_sku 直接把客户端 numeric 写入（product-save-atomic.sql:274、81 行），负值可以落库。后台页面有校验，但数据库保存函数是“唯一保存路径”，脚本或其他 service_role 调用方可写入 -5，之后该 SKU 因 `stock_qty >= qty` 永远不满足而无法售出，报表也会出现负库存。admin_apply_stock_updates 反而有 `v_qty < 0` 校验，两条路径不一致。
- 建议：新增 `alter table public.product_skus add constraint stock_qty_nonnegative check (stock_qty >= 0);`（先清洗已有负值）；在 admin_save_product 的 v_new 计算后与 admin_insert_sku 中加 `if v_new is not null and v_new < 0 then raise exception 'invalid_stock'; end if`，并在 admin/api/products.js 的 atomicProductError 映射为 400。

#### [P3] SKU 价格超过两位小数会被数据库静默四舍五入

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-06-product-save-atomic.sql:273-297`
- 类别：money-math · 验证：CONFIRMED
- 影响：product_skus.price_gbp 是 numeric(10,2)，而 RPC 直接强转客户端 numeric；admin/api/products.js:421-425 只校验类型、有限性、0..99999999.99 范围，不校验小数位，输入 9.999 会被存成 10.00，后台看到的价格与录入不一致，影响报价/利润核算。admin_insert_sku 的新建路径同样没有 scale 校验。
- 建议：两端任选其一并保持一致：API 侧增加 `Math.abs(price * 100 - Math.round(price * 100)) > 1e-9` 拒绝；或在 RPC 中 `v_price := (v_sku ->> 'price_gbp')::numeric; if v_price is null or v_price < 0 or v_price <> round(v_price, 2) then raise exception 'invalid_price'; end if`，insert/update 两条分支都调用，并映射为 400 文案。

<details><summary>本维度未能覆盖/存疑</summary>

- 生产库实际的 pg_policies 与表级授权无法从仓库读取：products/product_skus 是否残留遗留 permissive 策略、anon/authenticated 是否仍有建表时默认授予的写权限，只能按仓库代码与历史事故推断（见 products 写权限收口那条 finding，置信度 medium）。
- product_internal_name_access 的 owner_email_hash 行没有任何迁移 seed、API 或文档说明；若生产未手工插入对应 SHA-256，内部中文名功能会对所有管理员返回 403，且该表不在备份清单中（见备份 finding），新环境无法自行启用。
- admin_stock_page RPC 在 admin/api 中已无调用方（库存页改走 admin/api/products.js 的 PostgREST 直查），但仍被 20261130074929 迁移做字符串替换维护，属死代码；是否有仓库外调用未验证。
- decrement_sku_stock / increment_coupon_uses 已无调用方，但其 revoke 列表不含 service_role，Supabase 默认函数授权下 service_role 可能仍可执行；greatest(0, ...) 的静默归零语义未清理，建议直接删除这两个函数。
- 2026-12-13-admin-profit.sql 中的面料类目 seed 字符串与线上 products.specifications 的实际 fabric type 是否完全一致无法验证；admin_read_fabric_categories 只返回规则，匹配在 Node 端做，任何字符串差异都会让商品静默落到“待分类”。
- MANIFEST.md 表格已核对：40 个 .sql 文件全部出现且无重复（正文里的同名提及除外）；但迁移顺序仅靠文字文档约束，没有 CI 校验文件顺序/幂等性（见小数米迁移那条 finding）。
- 本次为只读静态审查，未连接生产 Supabase/PostgreSQL 执行任何 SQL；死锁、外键 23503、numeric→int 四舍五入等结论基于 PostgreSQL 语义推断，未在真实库复现。
- anonymize_customer_payment_evidence 未覆盖 payment_refunds.evidence；当前 Stripe/PayPal webhook 只写入 refund id/status 等非 PII 字段，故未列为 finding，但未来若把会话/账单对象写入该字段，GDPR 删除会留下客户信息，需要同步扩展脱敏函数。

</details>

### money-pricing · 核心：价格、利润、SKU 变体与金额一致性

#### [P2] 利润试算只读取店铺全局运费，忽略分市场自定义运费

- 位置：`apps/onesilkribbon/admin/lib/profit.js:42-43`
- 类别：money-math · 验证：CONFIRMED
- 影响：后台 MarketsPage 可以为美国、欧洲等市场设置 custom 运费和免邮门槛（lib/markets.js 的 deliveryFor，结账时 readShippingSettings 会按国家覆盖）。但 app/api/admin/profit/route.js:22,33 只读取 shipping_rate、free_shipping_threshold、free_shipping_enabled 三个全局键，ProductProfit 又把同一个 data.shipping 传给所有市场。已经设置美国 £9.90/满 £79 免邮时，成本页仍按全局 £3.95/£45 计算“收运费、预计订单利润、亏损风险和低于目标”，可能把可盈利 SKU 误判为亏损，或把实际亏损的 SKU 判为达标。
- 建议：在 GET /api/admin/profit 增加 country（或一次性返回 store_markets_v1 的 rules），用 readShippingSettings(db, undefined, country) 或 deliveryFor + marketDocument 解析市场规则；把 ProductProfit.jsx 的“配送地区”从“英国及普通/美国”改为国家或市场选择，并把对应的 { shippingRate, freeShippingThreshold, freeShippingEnabled } 传给 estimateProfit。inherit 时沿用全局，custom 时用规则，closed 时禁用试算并提示；estimateOrder 继续使用订单实际 total_gbp，不要改。

#### [P2] 顾客订单详情缺少优惠折扣行，金额无法与商品小计加运费对上

- 位置：`apps/onesilkribbon/app/account/orders/[id]/page.jsx:197-210`
- 类别：money-math · 验证：CONFIRMED
- 影响：app/api/user/orders/route.js:8 的 ORDER_FIELDS 没有选择 discount_gbp，订单详情页也没有任何折扣行，只显示 Subtotal、Shipping、Total。使用优惠券的订单 total_gbp 是折后净额，顾客会看到 subtotal + shipping 与 total 对不上，也无法知道优惠码是否生效；后台 OrderDetail.jsx:113 已有折扣行，前台缺失。
- 建议：在 app/api/user/orders/route.js 的 ORDER_FIELDS 增加 discount_gbp（如仍需要可加 coupon_code），并在账号订单详情 Subtotal 与 Shipping 之间，按 parseFloat(order.discount_gbp) > 0 渲染“Discount −£...”行，使用现有 fmtGBP；无折扣时隐藏，与后台订单页保持一致。同时检查订单列表接口是否也需要该字段。

#### [P2] 商品编辑器“有 SKU 没填价格仍要保存”的确认按钮必然保存失败

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:199-203,340-342`
- 类别：validation · 验证：CONFIRMED
- 影响：非面料商品只要有启用 SKU 价格为 0 或为空，就会弹出“仍然保存”确认，确认后直接调用 save()；product-editor-helpers.js:93 原样发送 price_gbp，而 admin/api/products.js:421-423 明确拒绝空字符串，所以价格留空时点击“仍然保存”必然返回 400。停用 SKU 的空价格不会进入 noPrice 检查，也会直接触发同一个 API 错误；商家无法按界面承诺“先建规格、后补价格”保存商品。
- 建议：二选一：在 save() 里把确认涉及的空价格归一化为 0（例如 price_gbp: String(v).trim() === '' ? '0' : v，仅对非面料商品），或修改 trySave 不弹出可保存的空价格确认，直接定位并提示具体 SKU 填价；停用 SKU 应允许空价格（API 映射为 0/null）或在客户端先行校验。保留发布时“至少一个在售 SKU 价格大于 0”的服务端校验，避免静默把在售规格保存成 0 元。

#### [P3] 无折扣订单邮件总是显示 Discount −£0.00

- 位置：`apps/onesilkribbon/lib/payment-orders.js:76-79`
- 类别：money-math · 验证：CONFIRMED
- 影响：deliverNotifications 固定把 discount 传成 order.discount_gbp || 0；lib/email.js:158 和 204 只在 totals.discount != null 时隐藏该行，因此数字 0 或字符串 '0.00' 都会让每封无优惠券订单邮件出现“Discount −£0.00/£0”。顾客可能误以为有折扣或发生过扣费，也影响邮件金额观感。
- 建议：改为 discount: Number(order.discount_gbp) > 0 ? order.discount_gbp : null，或在 orderMailDetails/email 模板中改为 Number(totals.discount) > 0 才渲染折扣行；有折扣订单继续显示负数行，免邮显示逻辑不变。

#### [P3] 面料退款回补计数仍用 int，0.5 米会被报成 1 件

- 位置：`supabase/migrations/20261130074929_fabric_decimal_metres.sql:38`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：该迁移只把 finish_order_refund 的 sum(quantity)::int 替换为 sum(quantity)，但 2026-11-20-payment-recovery-fixes.sql:95 的 v_qty int 和 115 行的 v_qty := v_qty + v_row.qty 没改。PostgreSQL 把 numeric 赋给 int 会四舍五入，退款 0.5 米会提示“已加回 1 件库存”，多条小数行还会累计误差；实际库存增加数量正确，但后台回执和 OrderDetail.jsx:328 的“件”单位都错误。
- 建议：新增迁移 create or replace function public.finish_order_refund，把 v_qty 改为 numeric（或直接用 sum(v_row.qty) 构造 jsonb_build_object），让 restocked.ok 返回真实小数；同时把 OrderDetail.jsx:328 的提示按商品单位显示“米/件”。保留 failed 计数和 restock=false 分支。

#### [P3] 利润面板“全部系列”时数量只收整数，面料无法按 0.1 米试算

- 位置：`apps/onesilkribbon/admin/pages/products/ProductProfit.jsx:75-76`
- 类别：ux · 验证：CONFIRMED
- 影响：只有把系列筛选为 silk-fabric 时才接受小数米；在“全部系列”下 fabric=false，而候选行包含面料 SKU，estimateProfit 本身是按每行 collection 判断是否允许小数的（profit.js:34-35）。商家在成本总表无法输入 1.5 米查看面料利润，必须先切换系列，容易漏算或误用整数米试算。
- 建议：让数量校验跟随候选范围：const fabricMode = collection === 'silk-fabric' || (!collection && source.some(r => r.products.collection === 'silk-fabric'))；或统一接受 /^\d{1,3}(?:\.\d)?$/，由 estimateProfit 对非面料小数返回 null。混合模式下把标签改为“面料按 0.1 米，其他按整数”，继续限制 1–999。

#### [P3] 利润页每次按键对全部在售 SKU 重算并两次序列化成本模型

- 位置：`apps/onesilkribbon/admin/pages/products/ProductProfit.jsx:47,82-84`
- 类别：performance · 验证：CONFIRMED
- 影响：每次 render 都执行两次 JSON.stringify(model)（成本对象可能有上千个键）；82-84 行又对 data.skus 全部调用 estimateProfit，即使表格只显示 30 行。app/api/admin/profit/route.js:23-25 用 fetchAll 拉取所有启用 SKU，输入成本、数量或搜索时每个字符都会触发 O(N) 计算和序列化，SKU 较多时成本表会明显卡顿。
- 建议：用 useMemo 缓存 JSON.stringify/dirty 结果（保存时再计算），把 estimateProfit 只应用到当前页 rows（或采用虚拟列表），并以 [model, data, quantity, market, collection, search] 为依赖缓存 candidates/groups；成本输入和数量加 150–300ms debounce；API 可按需分页而不是一次返回全部启用 SKU。

#### [P3] 面料库存不足 1 米时店面已售罄，后台仍显示有货或偏低

- 位置：`apps/onesilkribbon/admin/pages/products/product-presentation.js:52-58`
- 类别：inventory · 验证：CONFIRMED
- 影响：lib/fabric.js:680 规定面料可用库存小于 1 米时返回 0，components/fabric/FabricProductClient.jsx:178 也只在剩余至少 1 米时允许购买；但后台 presentation 直接用原始 stock 生成 previews，ProductList.jsx:95 的 out_count 因此不把 0.1–0.9 米计为售罄，admin/api/products.js:181-184 的 out 过滤也只匹配 stock_qty <= 0。商家会看到“0.5 米 / 偏低”，而顾客页面是 Sold Out，容易漏补货。
- 建议：在 presentation 中对面料 previews 使用 fabricQuantityLimit(c.stock, fabric.maxCutM) >= 1 ? c.stock : 0 参与 out_count/low_count（物理库存可另设字段展示）；把库存列表的 out 过滤改为按 collection 识别面料或以 previews 计算；若业务允许小于 1 米的零售切段，则需同步修改 fabricQuantityError 和店面提示，而不是只改后台。

<details><summary>本维度未能覆盖/存疑</summary>

- 本次为只读审阅，未修改任何文件、未运行写数据库或部署命令；结论来自代码、迁移和已有测试的静态核对。
- 未连接真实 Supabase/生产库查询实际数据，未核对 store_markets_v1 当前是否真的配置了 custom 市场运费；发现 A 的影响在全部市场为 inherit 时不会出现，属于潜在问题。
- app/api/user/orders/route.js 只逐行核对了 ORDER_FIELDS 和查询构造，未完整通读；admin/pages/MarketsPage.jsx 只检查了配送、运费和模板相关行，未完整审阅。
- 未运行完整测试套件和浏览器 E2E；发现 G 的卡顿程度取决于实际启用 SKU 数量，未做 profiling。
- 未验证 Stripe/PayPal 生产账户的最低收款金额。Stripe 的 GBP 最低金额边界（约 30p）未作为 finding；pricing.js 的优惠券 30p 上限可能与此有关，建议单独核实。
- 未验证 product-variants.js 中 matchSku 的属性值 string/number 混用、旧 SKU sku_code 解析歧义；缺少真实数据证据，未报告。
- finish_order_refund 的 numeric 赋给 int 会四舍五入，已用 PGlite 验证；迁移顺序按 MANIFEST.md 静态判断，未在目标 Postgres 版本实际执行整套迁移。
- 未检查所有后台库存入口（例如 dashboard 的 lowStock 计数）是否与发现 H 的面料不足 1 米分类一致，可能还有同类位置。
- 未对优惠券使用次数、支付回调与库存预留的并发竞态做压力测试；数据库 prepare_payment_checkout 已有 coupon 行锁和 reservation 检查，但未做真实并发验证。
- 按要求排除 .claude/worktrees/**、node_modules、.next、backups、outputs、public 静态资源，未把这些目录纳入审阅。
- 未引用或验证 Next.js 16 的缓存、Route Handler、revalidate、middleware 等框架行为；本报告的发现不依赖这些语义。

</details>

### storefront-catalog-seo · 前台：商品/系列页、目录、图片与 SEO

#### [P2] 商品搜索只检索 name/description/collection，SKU 颜色与规格搜不到

- 位置：`apps/onesilkribbon/app/api/search/route.js:5, 24-27`
- 类别：search · 验证：CONFIRMED
- 影响：面料/丝带的颜色（product_skus.colour）、自定义属性（attributes）、宽度和长度只存在 SKU 表。商品名为 "Silk Chiffon" 之类时，搜索 "Peacock Blue" 或 "13mm" 完全不会命中，而前台确实在卖这些规格，顾客会以为没有货。
- 建议：在 route 中增加 product_skus 查询：对 colour、attributes 里的 Colour/Width/Length 值以及 fabricColourDisplayName 生成的英文色名做 ilike，收集 product_id 后再批量读取 active products 并按名称命中优先合并去重；或建立包含颜色/规格文本的搜索列/视图。补一个按 SKU 颜色搜索的 API 测试。

#### [P2] 可选色系/木轴分组读取失败会让整个商品详情页 500

- 位置：`apps/onesilkribbon/app/collections/[slug]/[productSlug]/page.jsx:209-219`
- 类别：reliability · 验证：CONFIRMED
- 影响：readProductSplit/splitProductChoices 在 settings 查询失败时 throw；色板和木轴尺寸导航只是可选增强，但 Promise.all 任一拒绝就让整个商品页进入错误边界（500），把一次设置表抖动放大成核心购买页不可用，而 getSettings 本身已经做了 catch 降级。
- 建议：对这两个可选项做降级：`const familyRequest = ... .catch(() => null)`，并把后续 `.then(family => ...)` 链也 catch；失败时 family=null、colours=[]、spoolSizes=[]，页面照常渲染。redirect 使用的 fineSilkLegacyTarget/splitLegacyTarget 保持抛错语义。

#### [P2] 商品详情页 await searchParams 使路由强制动态渲染，revalidate=60 形同虚设

- 位置：`apps/onesilkribbon/app/collections/[slug]/[productSlug]/page.jsx:27, 179-181`
- 类别：performance · 验证：CONFIRMED
- 影响：Next 16 文档（node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/page.md）明确 searchParams 是 Request-time API，读取后会 opt into dynamic rendering。商品页因此每个请求都要服务端渲染，无法进入 ISR/全路由缓存；getSettings()、readFineSilkFamily()、splitProductChoices() 又没有 unstable_cache，每次访问都会查 settings，流量上来后 TTFB 和数据库负载都会明显上升。
- 建议：要恢复 ISR 必须同时移除页面与 generateMetadata 中的 searchParams（把 ?sku 选择移到客户端，带 ?sku 的旧链接 301 放到 proxy 处理）；否则只能接受动态渲染，并给 getSettings、readFineSilkFamily、splitProductChoices 加 unstable_cache 与 revalidateTag。

#### [P2] 改名商品重定向映射吞掉数据库错误，旧 URL 会变成 404

- 位置：`packages/core/lib/product-redirects.js:5-11, 19`
- 类别：seo · 验证：CONFIRMED
- 影响：readMap 和 findRenamedProduct 都只取 data、不检查 error；settings 或 products 查询失败时 data 为 null，就被当成"没有改名记录"，调用方 notFound()。一次瞬时数据库错误会让所有旧商品链接 404（本应 301），搜索引擎和外链会永久丢失旧地址。
- 建议：两处都解构 { data, error }，查询出错时 throw（让 error boundary 返回 5xx 供爬虫稍后重试），不要把 error 回退成空 map。

#### [P2] 所有商品的 Care 标签都显示真丝洗护说明，且从不使用 care_instructions

- 位置：`apps/onesilkribbon/app/collections/[slug]/[productSlug]/ProductClient.jsx:470-481`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：ProductClient 同时用于 studio-tools（木轴、绣架）和 handcrafted-adornments（胸针），这些页面也会显示"冷水手洗/低温熨烫丝绸"；而后台录入的 product.care_instructions 只在面料页的 fabricSpecRows 中使用，非面料商品页完全忽略。错误护理建议可能损坏商品并引发售后。
- 建议：在 care 标签优先渲染 safeProductHtml(product.care_instructions)；只有 ribbonProduct（fine/hand-frayed/vintage）才回退到内置真丝说明；对 studio-tools 和 handcrafted-adornments 隐藏该标签或改用材质专属说明。

#### [P2] sitemap <loc> 未转义，slug 含 & 会让整份 sitemap 解析失败

- 位置：`apps/onesilkribbon/app/sitemap.js:72-74`
- 类别：seo · 验证：CONFIRMED
- 影响：Next 16 的 sitemap 序列化器把 item.url 原样插入 <loc>（node_modules/next/dist/build/webpack/loaders/metadata/resolve-route-data.js 第 114 行），不做 XML escape。后台保存 RPC/ProductEditor 只校验 slug 非空，slug 含 & 或 < 就会生成非法 XML，Google 整份 sitemap 报错，所有 URL 一起掉出 sitemap。
- 建议：根因：商品保存 RPC (admin_save_product) 和 ProductEditor 校验 slug 必须匹配 ^[a-z0-9]+(?:-[a-z0-9]+)*$。防御：构造 URL 时对 collection/slug 做 encodeURIComponent，并在写回对象前 XML escape &、<、>；journal/collection URL 同样处理。

#### [P3] 系列页 OG 图直接使用 first_image/site_images 原值，遗留 127.0.0.1 图片会进入分享卡

- 位置：`apps/onesilkribbon/app/collections/[slug]/page.jsx:54-57`
- 类别：seo · 验证：UNCERTAIN（getHeroImage 直接返回 site_images.url 原值、firstProductImage 返回 images->>0 原值，metadata 不经过 next/image loader，normalizeProductMedia 也只处理 images/attribute_config——代码路径属实。但现网所有系列/hub/type 页的 og:image 都是 https 公共地址，未见 127.0.0.1；只有 first_image 或 site_images 真存了遗留回环地址时才触发，属潜伏风险。）
- 影响：getHeroImage 返回 site_images.url 原值，firstProductImage 返回 images->>0 原值；storefrontProduct 只归一化 images 数组，不改 first_image。渲染时 next/image loader 会 normalizeMediaUrl，但 metadata/OG 不会：库里遗留的 http://127.0.0.1:8100 或 localhost:8100 媒体会原样写进 og:image/twitter:image。silk-ribbons/page.jsx:48 与 silk-fabric/types/[type]/page.jsx:42 是同样问题。
- 建议：仍是合理的防御性修复：在 getHeroImage/firstProductImage（或 normalizeProductMedia 的 first_image 分支）调用 normalizeMediaUrl，并在 metadata 中统一输出绝对 displayImageUrl；补一条遗留回环 URL 的测试。

#### [P3] sitemapImages 不限制主机，会把回环/内网图片地址写进 image:loc

- 位置：`apps/onesilkribbon/app/sitemap.js:21-26`
- 类别：security · 验证：UNCERTAIN（sitemapImages 只校验协议/用户名，不校验 host，URL.parse 会把 http://127.0.0.1:8100 或私有 IP 原样加入 image:loc——代码属实。但现网 sitemap 的 177 个 image:loc 全是 onesilkribbon.com 与 cdn.shopify.com，当前没有内部地址被写出；只有产品/文章图片字段存在遗留回环 URL 时才成立。）
- 影响：只校验协议，不校验 host。任何产品/文章图片字段中的 http://127.0.0.1:8100、http://localhost:8100 或私有 IP 都会成为 sitemap 的 <image:loc>；lib/media-url.mjs 注释明确这类回环地址 "must never become a customer's URL"。Google 抓不到这些图，同时内部地址被公开。
- 建议：先 normalizeMediaUrl，再用允许列表校验 origin（onesilkribbon.com、NEXT_PUBLIC_SUPABASE_URL 的 https origin、cdn.shopify.com），拒绝 loopback/私有 IP；注意保留现有 Shopify CDN 图片。

#### [P3] fabricCollectionCard 丢失 product.id，面料系列卡片无法应用商品名翻译

- 位置：`apps/onesilkribbon/lib/fabric.js:664-675`
- 类别：i18n · 验证：CONFIRMED
- 影响：返回值没有 id；FabricCollectionClient.jsx:230 使用 <ProductName id={product.id}>，CollectionPage 的 JSON-LD productTitle(words,p.id,p.name) 也读 p.id，结果都是 undefined。语言切换后 name:<uuid> 翻译永远命中不了，silk-fabric 系列卡片始终显示英文，与商品详情页翻译不一致。
- 建议：返回对象增加 `id: product.id`；在 FabricCollectionClient 与 CollectionPage JSON-LD 测试中断言 id 存在且能命中 name:<id> 翻译。

#### [P3] 商品详情页大量英文硬编码绕过 T()，多语言页面出现混杂语言

- 位置：`apps/onesilkribbon/app/collections/[slug]/[productSlug]/ProductClient.jsx:378-381, 548`
- 类别：i18n · 验证：CONFIRMED
- 影响：库存提示、"No specifications listed."、Care 全部内容、配送 tab 部分段落、"More from this Collection" 及若干 aria-label 都未包 <T> 或使用 t()；用户切到 de/ja 后这些仍是英文，而邻近按钮已翻译，体验混杂。
- 建议：把这些字符串改为 <T> 或 t()，在 lib/translation-catalog.js 增加对应条目（库存用 {count} 占位符），Care 文案改用 product.care_instructions/翻译键；加渲染测试断言非 en 页面不出现这些英文字符串。

#### [P3] Google Feed 商品主表查询未分页，超过 PostgREST 行上限会静默丢商品

- 位置：`apps/onesilkribbon/app/api/google-feed/route.js:82-85`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：SKU 查询按 500/页游标分页，但 products 一次拉全；Supabase/PostgREST 默认 max_rows=1000 时，第 1001 个起的商品不会出现在 feed，且没有任何告警，Merchant Center 会把缺项当作下架处理。sitemap.js 的 readPublishedRows 已实现了分页，feed 没有复用。
- 建议：复用 sitemap 的分页模式：order('id').limit(500) + gt('id', cursor) 循环；或先分页取 product id，再按 100/批取完整行。加一个 >1000 商品的单元测试断言 feed item 数量。

#### [P3] display-image-manifest.json 124 KB 被打进客户端包

- 位置：`apps/onesilkribbon/lib/display-image.js:2`
- 类别：performance · 验证：CONFIRMED
- 影响：manifest 实测 123,175 bytes / gzip 19,041 bytes；display-image.js 被客户端组件的 FullResolutionImageLink.jsx 引用，同时 next.config.js 的 custom loader 也指向 display-image-loader.js，每个商品/列表页都会把整份映射下载到浏览器，增加 LCP 前的 JS 体积。
- 建议：把 manifest 限定在服务端：FullResolutionImageLink 改为由服务端传入已解析的 displayUrl/原图，客户端 loader 通过 URL 规则或一个小接口解析；若必须客户端使用，拆分/压缩映射（只保留商品图 URL）并按路由懒加载。

<details><summary>本维度未能覆盖/存疑</summary>

- 任务给出的 `apps/onesilkribbon/packages/core/lib/product-redirects.js` 不存在；实际文件是仓库根 `packages/core/lib/product-redirects.js`，已按实际路径完整审查（findings 中使用实际路径）。
- 审查为只读且未连接生产 Supabase，无法验证库内真实数据：遗留 127.0.0.1/localhost 媒体 URL、含 & 的 slug、SKU 颜色分布、商品总数是否超过 1000。相关 finding（OG 图、sitemapImages、sitemap 转义、feed 分页、相对图片 URL）标为 medium；若生产数据已清洗，可降级。
- 用户特别提到的后台商品编辑界面（admin/pages/products/*、商品保存 RPC）不在本维度文件清单内，未逐行审查；仅在搜索/媒体/slug 交叉引用时查看了 admin/pages/products/product-presentation.js、ProductEditor.jsx 和 supabase/migrations/2026-11-06-product-save-atomic.sql 的片段。
- 未运行 dev/build/Playwright，也未启动应用；关于 searchParams 动态渲染、next/image preload 的结论来自 node_modules/next/dist/docs 的 Next 16 文档，sitemap 序列化行为来自 node_modules 源码，而非运行时复现。
- 未完整阅读 components/Navbar.jsx、components/Market.jsx、components/Language.jsx 等辅助 UI 文件（只读取了相关片段），购物车、结账、账户、支付等其他维度未覆盖。
- lib/translation-catalog.js 未逐条核对；i18n finding 基于代码中未包 T() 的字符串和 translation-catalog 的既有覆盖范围。
- sitemap.js:89-98 的 collectionPages 直接使用 products.collection，未过滤 COLLECTION_META；隐藏或遗留 collection 可能生成 404 集合 URL，但因缺少真实脏数据未列为 finding。
- app/collections/[slug]/page.jsx:143-146 的 fabric 系列不稳定缓存没有 tag，后台保存后最多 60 秒才更新；这属于有意的共享缓存取舍，未列为 finding。

</details>

### checkout-payments · 前台：购物车、结账、支付、库存预占与订单状态

#### [P1] PayPal 捕获被拒（如 INSTRUMENT_DECLINED）会让订单和库存永久停在 capturing 状态

- 位置：`apps/onesilkribbon/lib/paypal-payment.js:200-227`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：捕获请求的失败响应体被直接丢弃；随后第 210 行要求重新读取的订单里必须恰好有 1 个 capture，否则抛错。真实 PayPal 的 INSTRUMENT_DECLINED 会返回 422 错误体、订单进入 PAYER_ACTION_REQUIRED 且没有 capture 对象，因此这里必然抛错。此时 `begin_paypal_capture` 已把 checkout_reservations 置为 capturing（supabase/migrations/2026-10-14-inventory-coupons.sql:138-150），而 `release_expired_paypal_reservations` 只扫描 active（同文件 180-198），`release_checkout_reservation` 又拒绝释放非 active 预占（同文件 153-164）。结果：订单永久 pending、库存永久预占；买家在 /api/paypal/capture 只看到 503 “Payment verification is pending / do not pay again”；后台 cancelUnpaidOrder 与 payment-recovery 都走同一释放函数，同样失败，只能人工 SQL 解锁。
- 建议：在 !response.ok 时也解析失败响应体；对 INSTRUMENT_DECLINED/ORDER_NOT_APPROVED/PAYER_ACTION_REQUIRED 先用 readProvider() 确认没有 capture，再 release_failed_paypal_capture 并返回 {status:'declined'}。若要返回 payer-action 链接让买家换卡重试，必须同时修改 app/api/paypal/capture/route.js 处理 status='open' 并 303 到 approvalUrl（现在该路由只识别 declined，否则会误走 confirmationResponse）。另为 capturing 超时预占增加需经 PayPal 查询确认无 capture 的后台释放入口。

#### [P2] Stripe 已创建会话的库存预占没有本地过期兜底，webhook 漏投会永久占用库存

- 位置：`apps/onesilkribbon/lib/stripe-reservations.js:202-207`
- 类别：reliability · 验证：CONFIRMED
- 影响：这个清理只在两个结账入口被调用（app/api/stripe/create-checkout-session/route.js:21、app/api/paypal/create-order/route.js:22），且 Stripe 只清 `provider_started_at is null` 的准备记录（supabase/migrations/2026-10-16-audit-security.sql:81-94），仓库内没有任何定时任务。已创建会话的预占只能靠 `checkout.session.expired` webhook 释放（app/api/stripe/webhook/route.js:37-62）；一旦该 webhook 漏投、endpoint 超过 Stripe 重试期仍失败、或 Stripe key/scope 轮换导致 96 行 scope 校验不通过，pending 订单和已被扣减的 product_skus.stock_qty 会无限期保留，只能后台人工处理。Stripe 会话在 expires_at 之后不可支付，本可安全本地释放。
- 建议：释放 RPC 限定 expires_at 已过宽限期、订单 pending、无 payment_receipts 且 state='active'；释放前（可放在后台恢复/维护任务，而非每次结账）retrieve Stripe session 确认 status='expired' 且 payment_status!=='paid'，避免 webhook 延迟时误释放已付款会话。

#### [P2] 未登录即可无频控创建结账订单并扣减库存，存在库存耗尽型 DoS

- 位置：`apps/onesilkribbon/app/api/stripe/create-checkout-session/route.js:19-25`
- 类别：security · 验证：CONFIRMED
- 影响：该接口及 `app/api/paypal/create-order/route.js:20-64` 无鉴权、无验证码、无频率限制；`requestKey` 只需符合 UUID v4 格式（lib/checkout-requests.js:13），任何人都能用随机 UUID 反复提交。`prepareStripeOrder`/`prepareOrder` 会立即扣减 product_skus.stock_qty（迁移 2026-10-14-inventory-coupons.sql:92-100）并保留 45 分钟（Stripe）或 2 小时（PayPal）。攻击者用真实 SKU 反复请求即可把热销商品全部标成售罄，阻断正常销售，同时向 orders/checkout_requests/stripe_checkout_attempts 写入大量垃圾记录。仓库内没有别的限流层（proxy.js 只做后台鉴权）。
- 建议：在 proxy/边缘或 API 内按 IP（可再加邮箱/会话指纹）做令牌桶限流，只对 `/api/stripe/create-checkout-session` 与 `/api/paypal/create-order` 生效；要求匿名结账先获取一个站内签发、短期有效的 checkout intent（HMAC nonce 绑定 cookie，服务端校验后一次性使用）；限制同一 IP/邮箱的并发 pending 预占数量（例如每 IP 同时最多 3 单，每邮箱最多 5 单）；并考虑把未支付 Stripe 会话的库存保留时间从 45 分钟缩短到 15 分钟。

#### [P2] 支付回调/取消地址直接拼接 NEXT_PUBLIC_SITE_URL，未复用 publicOrigin，www 或尾斜杠会丢购物车或使回调失效

- 位置：`apps/onesilkribbon/app/api/stripe/create-checkout-session/route.js:74-75`
- 类别：configuration · 验证：CONFIRMED
- 影响：`lib/public-origin.js` 专门处理 www 与尾斜杠，但这里和 PayPal 的 return_url/cancel_url（app/api/paypal/create-order/route.js:112-113）、取消重定向（lib/checkout-cancel-response.js:4）都绕过了它。若线上同时服务 www 与 apex（public-origin.js 与 tests/public-origin.test.cjs 表明 www 是有效别名），从 www 结账的买家会被送到另一个源；购物车（localStorage `osr-cart`）和 `osr-checkout-basket`/草稿（sessionStorage）按源隔离，取消支付回到 /checkout 时会看到“Your basket is empty”，成功支付后旧源购物车也无法被确认页清理，买家可能再次购买同一批商品。若 NEXT_PUBLIC_SITE_URL 带尾斜杠（tests/public-origin.test.cjs 正是用带斜杠值测试），还会生成 `//api/payment-confirmation`，回调可能 404。
- 建议：新增一个 `paymentOrigin(req)`（直接复用 `publicOrigin`，并保证去掉尾斜杠），用请求生成 Stripe success_url/cancel_url、PayPal return_url/cancel_url 以及 `checkoutCancelRedirect` 的目标地址；或者在边缘层把 www→apex 做 308 统一源，并确保结账只在一个规范域提供。为 www Host 与带尾斜杠 env 各加一条断言测试。

#### [P2] 退款订单在确认页显示 “Order not confirmed”，可能诱导买家重复付款

- 位置：`apps/onesilkribbon/app/api/order-status/route.js:21-22`
- 类别：order-state · 验证：CONFIRMED
- 影响：`refunded`（以及 `cancelled`）都被归为 `not-confirmed`，OrderConfirmedClient 对 not-confirmed 渲染 “Order not confirmed / Please use the confirmation link from checkout or check your order in your account.”（app/order-confirmed/OrderConfirmedClient.jsx:76-80）。当退款早于支付完成（`complete_payment_checkout` 的 refund-first 分支会把订单直接置为 refunded）或支付后立即退款时，买家从 Stripe/PayPal 返回会落到这个页面，看到的不是“已退款”而是“订单未确认”；页面没有“不要再次付款”的提示，购物袋也因 status 不是 confirmed 而不会被清理，存在再次下单、重复扣款的现实风险。
- 建议：`app/api/order-status/route.js` 增加 `refunded` 与 `cancelled` 两个独立状态；`OrderConfirmedClient` 增加对应文案（refunded: “Your payment was refunded — no further action is required”，cancelled: “This order was cancelled”），并在这两种状态下不渲染 “Thank you for your order”，同时提供账户/客服入口。保留 checkoutReference 供已确认订单清理购物车。

#### [P2] 结账页在购物袋变更后沿用旧优惠券折扣，展示总价与服务器不一致

- 位置：`apps/onesilkribbon/app/checkout/page.jsx:270-276`
- 类别：state-management · 验证：CONFIRMED
- 影响：优惠券自动重校验只发生在 welcome code 场景（110-129 行的 effect 遇到 `manualCoupon.current` 直接 return）。手动应用优惠券后，用户在结账页打开购物袋抽屉改数量或删商品时，`items` 变了但 `coupon.discountAmount` 仍是旧购物袋的金额，`totals` 用本地 `calculateTotals(subtotalValue, shippingSettings, discountAmount)` 重算，于是小计、折扣、免邮门槛和按钮上的总价都可能与服务器不一致。提交时 `checkoutPriceChange` 会以 409 拦下并要求再点一次，用户先看到错误价格并多一次确认；优惠券失效/低于最低消费同样只在提交时暴露。
- 建议：在 `app/checkout/page.jsx` 里把已应用优惠券与购物袋快照绑定（例如 `couponForItems` 引用），当 `items` 变化且 `coupon` 存在时防抖调用 `/api/coupon`（用 `coupon.code` + 当前 items）重新校验并 `setCoupon`、`setUpdatedQuote(null)`；在重校验完成前禁用 Place Order。更简单的做法：任何购物袋变更都执行 `removeCoupon()`（清 coupon、couponCode、updatedQuote），要求用户重新 Apply。请求失败时保留旧券但显示错误并保持提交禁用。

#### [P3] PayPal 建单在 prepare 后缺少 claim 复核，可把已释放订单的 approval URL 交给买家

- 位置：`apps/onesilkribbon/app/api/paypal/create-order/route.js:60-68`
- 类别：race-condition · 验证：CONFIRMED
- 影响：Stripe 路由在 prepare 之后、创建会话之前会再次 `assertCheckoutClaim`（app/api/stripe/create-checkout-session/route.js:63-66），PayPal 路由只在 prepare 之前检查一次，之后直接取 token 并向 PayPal 建单。若 prepare 或取 token 卡住超过 2 分钟（CLAIM_LEASE_MS，lib/checkout-requests.js:9），另一个重试会通过 `recoverPayPalCheckout` 释放预占并把订单置为 cancelled；慢请求随后仍会创建 PayPal 订单、写入 paypal_sessions 并返回 approvalUrl。买家批准后本地 hold 已是 released，捕获被拒，只能看到 503/核对状态，并留下一个无法结算的 PayPal 订单。
- 建议：在 `await prepareOrder(...)` 之后、`getPayPalToken()`/创建 PayPal 订单之前再次执行 `if (!await assertCheckoutClaim(claimKey, orderNumber)) return checkoutRestarted()`；保存 `paypal_sessions` 前再确认订单仍为 pending。这样与 Stripe 路由的双重心跳防线一致。

#### [P3] prepare 阶段优惠券被拒只返回通用 “库存或优惠变化”，前端不清券也不刷新价格

- 位置：`apps/onesilkribbon/lib/order-pricing.js:139-151`
- 类别：state-management · 验证：CONFIRMED
- 影响：预览只检查 `uses_count`，不包含 checkout_reservations 中 active/capturing 的预占；真正的 `prepare_payment_checkout` 用 `uses_count + reserved >= max_uses` 拒绝（supabase/migrations/2026-10-14-inventory-coupons.sql:75-79）。当并发结账抢到最后一用、或优惠券在预览和 prepare 之间被改价/停用时，prepare 抛 P0001，两个创建路由统一映射成不含 code 的 `checkoutStockChanged()`（app/api/paypal/create-order/route.js:166、stripe 路由:105），前端走 `stockError` 分支（checkout/page.jsx:503-506）。优惠券仍保持 applied、价格仍是旧报价，重试会再次失败，用户只能自己猜到去点 Remove。
- 建议：在 `computeAuthoritativeOrder` 中查询 `checkout_reservations` 的 active/capturing 计数并纳入 max_uses 判断，预览即返回 `coupon_unavailable` 与重算 totals，让现有 `handlePricingConflict` 正常清券；或者给 prepare 的优惠券类异常使用独立 SQLSTATE/消息，在两条创建路由中映射为带 `code:'coupon_unavailable'` 的 409 和更新后的 totals/lineItems。

#### [P3] 运费加载失败后结账按钮永久显示 Loading，没有重试入口

- 位置：`apps/onesilkribbon/app/checkout/page.jsx:146-156`
- 类别：ux · 验证：CONFIRMED
- 影响：失败后 `shippingSettings` 仍为 null，Continue/Place Order 按钮被禁用且文案始终是 “Loading delivery charges…”（471、510-512 行）；真正的错误只渲染在右侧订单摘要里（579 行），移动端在表单下方很远，按钮旁没有任何提示或重试。一次 /api/settings 抖动就会阻塞结账，用户只能刷新整页，而草稿只在已经生成支付链接后才保存。
- 建议：在 checkout/page.jsx 增加 `shippingStatus: 'loading'|'ready'|'error'` 状态；失败时在按钮旁渲染 role=alert 的错误文案，并把按钮改成可点击的 “Retry delivery charges” 调用同一个 fetch；只有 loading 时显示 “Loading delivery charges…”。成功/失败/加载三态互斥更新 `deliveryQuote` 与 `shippingError`。

#### [P3] 结账地址不收集州/省，US/CA/AU 订单缺少 admin_area_1

- 位置：`apps/onesilkribbon/app/checkout/page.jsx:42-49`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：结账表单只有 city/postcode/country，没有 address-level1（state/province）。PayPal 建单映射也只传 admin_area_2 与 postal_code（app/api/paypal/create-order/route.js:98-107），orders 表和确认邮件同样没有州/省。CHECKOUT_COUNTRIES 明确支持 US/CA/AU，这些国家的承运商和地址校验通常要求州/省；订单可能需要店主二次联系客户补全，存在发货延误、承运商拒收或 AVS 校验失败的风险。
- 建议：在 `lib/checkout-countries.js` 为需要州/省的国家增加 `adminAreaLabel`（以及可选的状态列表/正则）；在 `app/checkout/page.jsx` 的 deliveryFields 增加 `adminArea1` 输入并标注必填；`lib/checkout-form.js` 做对应服务端校验与长度限制；orders 增加 `shipping_state` 列（或受控写入 shipping_line2）并在订单邮件/后台显示；PayPal purchase_unit.address 传 `admin_area_1`。

#### [P3] 购物车水合前结账页把有货购物袋渲染成 “Your basket is empty”

- 位置：`apps/onesilkribbon/app/checkout/page.jsx:196-204`
- 类别：ux · 验证：CONFIRMED
- 影响：`useCart` 使用 `skipHydration: true`（lib/cart.js:59-63），CartProvider 在挂载后的 effect 才调用 `persist.rehydrate()`（components/CartProvider.jsx:6）。服务端和首次客户端渲染的 items 都是 []，因此有已保存购物袋的用户访问 /checkout 时会先看到“空购物袋”和 Continue Shopping，随后才切换为结账表单；慢设备上闪烁明显，可能让用户误以为购物袋丢失。这段空渲染还会触发一次无意义的 /api/settings 请求。
- 建议：在 `lib/cart.js` 暴露 `persist.hasHydrated()`（或订阅 onFinishHydration），checkout/page.jsx 在水合完成前渲染中性的 loading 占位；只有 `hasHydrated && items.length === 0` 才显示空购物袋。把 shipping settings/welcome coupon 的 effect 改为在水合完成且 items 非空后执行。

<details><summary>本维度未能覆盖/存疑</summary>

- PayPal 官方文档站点被网络策略阻断，无法核对 INSTRUMENT_DECLINED 的确切错误体以及 PAYMENT.CAPTURE.REVERSED 事件的 resource.status；第 1 条 finding 标为 confidence=medium。另外 app/api/paypal/webhook/route.js:117-122 的 `if (resource.status && resource.status !== 'COMPLETED') return received()` 可能会直接丢弃 PAYMENT.CAPTURE.REVERSED（若其 capture.status 为 REVERSED），现有测试只覆盖 REFUNDED，需在 PayPal 沙箱核实后再决定是否列为 finding。
- 未运行浏览器 E2E 或真实 Stripe/PayPal 沙箱支付；findings 全部来自静态代码、迁移文件和仓库内单元测试的交叉验证。
- 未审查后台商品编辑、SEO、邮件内容等其它维度；本子任务限定前台结账/支付/库存预占/订单状态。
- 未在生产或 PGlite 数据库执行本次涉及的 RPC；SQL 行为依据迁移文件与 tests/*.test.cjs 推断，迁移部署状态未核实。
- NEXT_PUBLIC_SITE_URL 的生产值（是否带尾斜杠、www 是否直接提供服务）无法从仓库确认；第 4 条 finding 依赖该部署配置，已标 confidence=medium。
- 只完整读取了 files_read 中列出的文件；app/layout.jsx、lib/email.js、lib/fabric.js、ProductClient.jsx、FabricProductClient.jsx 等只读了片段，未纳入结论。
- 未列为 finding 的打磨项：手动输入的优惠券没有随 saveCheckoutDraft 保存，PayPal/Stripe 取消返回后需要重新输入；订单确认 proof 24 小时后过期，邮件链接返回 JSON 400 而非友好页面；手机号校验偏宽松（GB 接受任意 10-11 位数字），且服务端允许空手机号而客户端必填；checkout_requests 表没有 TTL 清理；购物车持久化没有 schema 校验/版本迁移。
- 未覆盖的支付边界：Stripe 异步支付方式（当前只启用 card）、多张卡/费用币种退款对账、真实 3DS 失败与 Stripe 重试策略、PayPal 多 funding source 重试流程的端到端行为。

</details>

### accounts-auth-security · 前台：账户、认证、隐私与权限

#### [P1] 密码重置链接换设备/换浏览器后无法完成（PKCE code verifier 只存在发起请求的浏览器）

- 位置：`apps/onesilkribbon/app/account/reset-password/page.jsx:38-43`
- 类别：auth · 验证：CONFIRMED
- 影响：用户在 A 设备申请重置后，只要在手机/另一浏览器打开邮件就会失败：`@supabase/ssr` 0.5.2 的 `createBrowserClient` 强制 `flowType: "pkce"`，`resetPasswordForEmail`（app/login/page.jsx:67）把 code verifier 写进发起请求的浏览器 cookie；邮件链接回跳的 `?code=` 只能由该浏览器兑换，换设备会抛 `AuthPKCECodeVerifierMissingError`，页面显示「This reset link could not be verified」，重置被阻塞。若 Supabase 邮件模板改用 `token_hash`（SSR 推荐做法），当前页面完全不处理，同样失败；只有在目标浏览器本来就有登录会话时才绕过（此时链接本身也没被校验）。
- 建议：新增服务端验证路由（建议把现有 app/auth/confirm/page.jsx 改成 app/auth/confirm/route.js，或新建 /api/auth/confirm）：用 `createServerClient(...)` 读取 `token_hash`/`type`，调用 `supabase.auth.verifyOtp({ type: 'recovery', token_hash })`，把返回的 session 通过 `setAll` 写入重定向响应的 cookie（照抄 apps/onesilkribbon/app/api/auth/callback/route.js 的写法），再 302 到 `/account/reset-password`；同时把 Supabase Reset Password 邮件模板改为 `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery`。在 reset-password/page.jsx 中，只有 `PASSWORD_RECOVERY` 事件或服务端 verifyOtp 产生的会话才进入可改密状态；捕获 `AuthPKCECodeVerifierMissingError` 时显示「请在申请重置的同一浏览器打开，或在此设备重新申请」，不要当成过期链接。

#### [P2] 退订链接把邮箱和退订令牌放在 URL 中，会被 GA4 与 Referer 带出站外

- 位置：`apps/onesilkribbon/lib/unsubscribe.js:34-36`
- 类别：privacy · 验证：CONFIRMED
- 影响：`/unsubscribe` 不在 `isPrivateAnalyticsPath`（apps/onesilkribbon/lib/storefront-analytics.js:8-11），所以 `components/Analytics.jsx:47-48` 会在用户已同意 Cookie 后在该页加载 GA4；GA4 的 `gtag('config', ...)` 默认把 `page_location` 设为完整 URL（含 query）发给 Google，退订链接里的完整邮箱和 HMAC token 因此外泄。`next.config.js:42-44` 的 no-referrer 列表也没有 `/unsubscribe`，用户从退订页点站内链接时完整 URL 会作为 Referer 传给下一页，并进入该页 GA 的 `page_referrer` 和服务器访问日志。所有点过营销邮件退订链接的已同意用户都会受影响。
- 建议：三处一起改：1) 在 lib/storefront-analytics.js 的 `isPrivateAnalyticsPath` 数组加入 `'/unsubscribe'`；2) 在 next.config.js 的 no-referrer source 列表加入 `'/unsubscribe'` 和 `'/api/unsubscribe'`；3) 更根本地，不要把邮箱放进 URL：`unsubscribePageUrl` 改为只带随机一次性退订 token（DB 存 token→email），或保留 HMAC 但只带 token、由 `/unsubscribe` 服务端反查邮箱。若必须保留现有链接，退订页不要渲染 `Analytics`，或给 GA 配置去掉 query 的 `page_location`，并在 app/unsubscribe/page.jsx 设置 `metadata.referrer = 'no-referrer'`。

#### [P2] Cookie 政策与实际实现不符：写的是 Vercel Analytics，实际运行 GA4，Sentry 也未披露

- 位置：`apps/onesilkribbon/app/cookies/page.jsx:31-35`
- 类别：privacy · 验证：CONFIRMED
- 影响：实际加载的是 GA4（lib/storefront-analytics.js:5 的 `GA_ID = 'G-D48ERTWL0R'`，components/Analytics.jsx:4-6,48），同意后会写入 `_ga`/`_ga_<container>` 等 first-party cookie；政策却告诉用户只有 Vercel Analytics。`instrumentation-client.js:6-21` 还在未征询 Cookie 同意时就初始化 Sentry；app/privacy/page.jsx 第 5 节只列了支付、物流、邮件服务商和执法机构，没有 Google（登录/分析）、Sentry、Supabase、Resend。用户基于不准确的信息作出同意，属于 UK GDPR/PECR 透明度问题，也会让对外 DPA/政策与实际处理记录不一致。
- 建议：重写 app/cookies/page.jsx 的 Analytics Cookies：列出 Google Analytics 4（G-D48ERTWL0R）、`_ga`/`_ga_<container>`、约 2 年有效期、提供方 Google LLC，并链接 Google 隐私政策；若不打算用 Google，则删除 GA 改用 Vercel Analytics。同步更新 app/privacy/page.jsx 第 5 节的处理者列表，加入 Google（登录 + 仅同意后的分析）、Sentry（错误/性能监控）、Supabase（托管与认证）、Resend（邮件）；并把 cookies 页面里 Basket / Cookie consent 的「Cookie」措辞改为 localStorage（购物车来自 lib/cart.js 的 zustand persist）。

#### [P2] Cookie 同意无法撤回或修改：横幅只在首次访问出现，全站没有设置入口

- 位置：`apps/onesilkribbon/components/CookieBanner.jsx:12-17`
- 类别：consent · 验证：CONFIRMED
- 影响：`CookieBanner` 只在 localStorage 没有 `CONSENT_KEY` 时显示；`setConsent` 的唯一调用点就是横幅的 Accept/Decline，页脚只有 `/cookies` 链接（components/Footer.jsx:66），没有「Cookie settings」入口。用户一旦点过 Accept，就无法在站内撤回或改为 Decline（只能手工清 localStorage）；而 app/cookies/page.jsx:45 还声称可「随时通过 Cookie 横幅管理偏好」。同意记录没有时间戳/版本，政策更新后也不会重新征询。
- 建议：在 components/Footer.jsx 的 legal 链接旁增加「Cookie settings」按钮，点击后重新打开 CookieBanner（可在 lib/consent.js 增加 `OPEN_CONSENT_EVENT` 自定义事件或在 Footer 用共享 store 控制 `visible`）；打开时按 `hasConsented()` 预选当前选项，保存仍走 `setConsent`（Analytics.jsx 已监听 `CONSENT_EVENT`，无需额外接线）。把 lib/consent.js 的存储值改为 `{ value: 'accepted'|'declined', ts, version }`，版本变化时让横幅重新出现；更新 app/cookies/page.jsx 文案说明设置入口的位置。

#### [P3] Supabase 会话 Cookie 未设置 Secure（且为 JS 可读），与站内其他 Cookie 的做法不一致

- 位置：`packages/core/lib/supabase-browser.js:4-9`
- 类别：security · 验证：CONFIRMED
- 影响：这里没有传 `cookieOptions`；`@supabase/ssr` 0.5.2 的默认值是 `path=/; SameSite=Lax; HttpOnly=false; Max-Age=400 天`，且整个库没有 `Secure`（node_modules/@supabase/ssr/dist/main/utils/constants.js）。因此 access/refresh token cookie 在域名的任何明文 HTTP 请求中都会发送（HSTS 尚未建立/未预加载、代理放行时），网络攻击者可截获有效期约 400 天的 refresh token；cookie 又可被 JS 读取，任何 XSS 都能直接盗号。服务端 `createServerClient`（app/api/auth/callback/route.js:28-43、packages/core/lib/get-auth-user.js:16-34、admin/middleware.js:32-46、admin/auth.js:29-40）同样没传 cookieOptions；站内自己的确认 cookie 反而设置了 `httpOnly:true,secure:...`（lib/confirmation-response.js:12），说明这里是遗漏。
- 建议：给 `createBrowserClient` 传 `cookieOptions: { path: '/', sameSite: 'lax', secure: process.env.NODE_ENV === 'production' }`；同样给 app/api/auth/callback/route.js、packages/core/lib/get-auth-user.js、admin/middleware.js、admin/auth.js 里每个 `createServerClient` 传相同 `cookieOptions`（服务端只影响写回的刷新 cookie）。用 `process.env.NODE_ENV === 'production'` 条件避免本地 http 开发失效；部署层确认 http→https 301，并核实 HSTS preload 是否已提交。

#### [P3] 用户资料/地址 GET 接口返回 PII 却没有 Cache-Control: private, no-store

- 位置：`apps/onesilkribbon/app/api/user/profile/route.js:20-25`
- 类别：privacy · 验证：CONFIRMED
- 影响：这两个接口返回 email、phone、完整收货地址等 PII，却没有任何缓存头；同目录的 app/api/user/orders/route.js:9 明确使用 `private, no-store`。前端 accountRequest 虽然用了 `fetch(..., cache: 'no-store')`，但用户直接打开 `/api/user/profile`、浏览器启发式缓存或中间缓存（nginx/CDN）仍可能留存响应，退出登录后在共用设备上可看到上一个用户的资料/地址。app/api/user/addresses/route.js:31-32 的 GET 同样缺少该头。
- 建议：在 packages/core/lib/api-error.js 或新文件加 `export const privateJson = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' } })`，然后把 app/api/user/profile/route.js、app/api/user/addresses/route.js 的所有 `Response.json(...)`（GET/POST/PATCH/DELETE）和 app/api/user/orders/route.js 的 reply 统一替换成它；`errorResponse` 也应带 `Cache-Control: private, no-store`。

#### [P3] 订单/地址接口未校验 UUID，非法 id 会返回 500 并产生 Sentry 告警

- 位置：`apps/onesilkribbon/app/api/user/orders/route.js:25-30`
- 类别：validation · 验证：CONFIRMED
- 影响：`orderId` 直接传给 `.eq('id', ...)`（uuid 列），任何非 UUID 字符串都会让 PostgREST 返回 `22P02 invalid input syntax for type uuid`，随后 `errorResponse` 把它变成 500 并记 Sentry；`/api/user/orders?id=x` 因此成为扫描器可反复触发的错误源。地址 PATCH/DELETE 的 `body.id`（app/api/user/addresses/route.js:65,91）同样会把非 UUID 交给 RPC 并回 500。没有越权或数据泄露（查询仍带 `user_id`），但 API 语义错误、监控噪音大。
- 建议：在 app/api/user/orders/route.js 定义 `const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i`；在查询前 `if (!UUID_RE.test(orderId)) return Response.json({ error: 'Order not found' }, { status: 404 })`。app/api/user/addresses/route.js 的 PATCH/DELETE 对 `body.id` 做同样校验：不是字符串或不匹配 UUID 时返回 400，且必须在调用 `save_user_address`/`delete_user_address` 之前。

#### [P3] user_metadata.full_name 非字符串时账户页与导航栏会崩溃

- 位置：`packages/core/lib/auth.js:15-20`
- 类别：react-correctness · 验证：CONFIRMED
- 影响：`user_metadata` 是用户可写的 JSON：任意登录用户可调用 `supabase.auth.updateUser({ data: { full_name: 123 } })`（或注册时直接调 auth 接口）。之后 `user.name` 是数字，app/account/page.jsx:27 的 `user.name.split(' ')[0]`、packages/core/components/AccountLayout.jsx:8 和 components/Navbar.jsx 里 `userInitial` 的 `.charAt(0)` 都会抛 `TypeError`，账户区和导航栏整块崩溃。lib/user-records.js:41-51 对同一字段已做 `typeof === 'string'` 保护，auth.js 漏掉了。
- 建议：在 `buildUser` 中先取 `const fullName = session.user.user_metadata?.full_name; const avatar = session.user.user_metadata?.avatar_url`，再写 `name: typeof fullName === 'string' ? fullName : ''`、`avatar: typeof avatar === 'string' ? avatar : ''`（与 lib/user-records.js 的 ensureUserProfile 一致）；`userInitial` 改为 `String(user.name || user.email || '?').charAt(0)`；app/account/page.jsx:27 的 greeting 先 `String(user.name || '')` 再 split。

#### [P3] PATCH /api/user/profile 缺少服务端类型与长度校验，地址接口却有严格限制

- 位置：`apps/onesilkribbon/app/api/user/profile/route.js:33-34`
- 类别：validation · 验证：CONFIRMED
- 影响：`first_name`/`last_name`/`phone` 没有类型、trim 或长度限制；可写入超长字符串或数字，随后显示在账户页与后台客户目录（admin/api/customers.js:162 及 `customer_directory` 视图），造成布局破坏和数据质量下降；对象值会让 PostgREST 报错并回 500。地址接口的 `save_user_address` 已对 line1/city/postcode/phone 等设了硬上限（supabase/migrations/2026-11-30-user-address-defaults.sql:42-48），资料接口却没有，约束不一致。
- 建议：在 PATCH 开头校验：`const str = v => v == null ? null : typeof v === 'string' ? v.trim() : undefined`；`first_name`/`last_name` trim 后超过 100 字符、`phone` 超过 40 字符，或任一字段为 `undefined`（非 string/null）时返回 `Response.json({ error: 'Please check your profile details.' }, { status: 400 })`；只有通过后才 upsert。限制值与 save_user_address 保持一致。

<details><summary>本维度未能覆盖/存疑</summary>

- 任务给出的 apps/onesilkribbon/packages/core/** 路径在仓库中不存在；@osr/core 实际位于仓库根 packages/core/**，上述 core 文件均按实际路径完整读取。
- 未运行应用或连接数据库；Supabase 项目侧的邮件模板、Confirm email 开关、PKCE 配置、redirect allow-list 及线上 RLS 策略不可见，因此注册确认邮件是否会命中 /auth/confirm?token_hash=...、email_confirmed_at 是否可靠，无法从仓库严格确认（与 finding 1、8 相关）。
- 本维度未逐行审查用户特别关注的商品编辑功能（apps/onesilkribbon/admin/pages/products/**、app/api/admin/products/route.js）以及 product.descriptionHtml 的 dangerouslySetInnerHTML 输出；这需要另一次针对商品编辑器/XSS 的专项审查。
- PII 删除对 tracking_events.message/location、payment_refunds.evidence、admin_audit_log.detail 等自由文本或第三方负载没有清理；这些字段是否实际含地址/姓名需查线上数据，无法仅凭代码判定。
- 部署层是否缓存 /api/user/*（nginx/CDN）、是否强制 http→https 301、HSTS 是否真的提交了 preload，仓库内不可验证；这直接影响 finding 5、6 的实际风险。
- GA4 默认把含 query 的完整 URL 放进 page_location 属第三方 gtag 行为（@next/third-parties 只注入 gtag('config', ...)），仓库中没有对应测试；未通过真实浏览器验证请求 payload。
- 未执行登录/重置密码/退订的端到端流程；相关结论基于 next 16.4.6、@supabase/ssr 0.5.2、@supabase/auth-js 2.100.1 的源码与实际代码路径推断。
- admin/api/customers.js 的客户搜索把 q 直接拼进 .or(...) 过滤表达式（仅管理员可用），未在本维度评估其注入/健壮性。
- 第三方（Resend、Sentry、Supabase）侧的日志/备份保留与删除传播无法从代码审计确认。

</details>

### admin-other-modules · 后台：订单、客户、营销、内容、设置等其它模块

#### [P2] 修改已发货订单的快递单号不会重算追踪链接

- 位置：`apps/onesilkribbon/admin/pages/orders/ShipFields.jsx:13-15`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：已发货订单进入「修改快递信息」时，只要订单原来有 tracking_url（包括系统自动生成后保存的链接），urlTouched 恒为 true，ShipFields 的 effect 就不会在单号变化时重算链接；保存后订单和发货通知邮件仍带旧单号生成的追踪地址，顾客点开看不到正确包裹。
- 建议：在 initialShipValue 里比较 order.tracking_url 与 trackingUrlFor(order.tracking_carrier, order.tracking_number)：只有两者不同（说明是手填链接）才把 urlTouched 设为 true。注意 tracking_carrier 是未知自定义公司时 trackingUrlFor 返回空串，此时应保留 urlTouched=true。也可在 ShipFields 中记录上一次自动生成的 URL，单号变化且当前 URL 等于旧 auto 值时重算。

#### [P2] 退款失败后重试会永久复用失败退款，流程卡死

- 位置：`apps/onesilkribbon/app/api/admin/refund/route.js:31-46`
- 类别：money-math · 验证：CONFIRMED
- 影响：begin_order_refund 会锁定 manual/restock 选项；本路由在 request.provider_id 存在时只 retrieve 旧退款，不会新建。Stripe 退款状态变为 failed/canceled 时，重试永远走到 `refund.status !== 'succeeded'` 的 409；finish_order_refund 因 order_items.sku_id 为空抛 Missing refund SKU 时也会一直失败，而切换手动退款或取消回补库存会因选项不同被 RPC 拒绝。结果是支付平台已退款但订单仍显示已付款，或退款无法完成且后台没有恢复入口。
- 建议：retrieve 到 failed/canceled 退款时，先在 refund_requests 以审计方式清空 provider_id/provider_status，再用每次尝试唯一的新幂等键新建退款。注意 refund_requests 主键是 order_id、没有 id 列，不能使用 request.id 拼幂等键，需新增 attempt 标识列并存库。另为 sku_id 为空导致 finish_order_refund 报 Missing refund SKU 的场景提供受审计的「改为不回补库存」恢复入口（仅 completed_at 为空时允许）。

#### [P2] 订阅者 CSV 把已退订用户导出为 Pending

- 位置：`apps/onesilkribbon/admin/pages/customers/CustomersPage.jsx:329`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：退订接口会把 subscribers.verified 置为 false，导出时却只看 verified，于是 status='unsubscribed' 的用户被写成 Pending（恢复过订阅的写成 Verified）；导出的 CSV 无法区分退订状态，店主把它用于营销时会误发给已退订客户。
- 建议：第 329 行改为按 status 优先：`r.status === 'unsubscribed' ? 'Unsubscribed' : r.verified ? 'Verified' : 'Pending'`；或把 Status 与 Verified 拆成两列。若导出目的只是可营销名单，导出前应过滤 status==='unsubscribed' 并在提示中说明过滤人数。

#### [P2] 优惠码「有效期至」只存到所选日期 00:00，当天即失效

- 位置：`apps/onesilkribbon/admin/pages/marketing/CouponsTab.jsx:148-151`
- 类别：money-math · 验证：CONFIRMED
- 影响：coupons.expires_at 是 timestamptz，而表单第 189 行的 date input 只提交 'YYYY-MM-DD'。Postgres 会把它存成所选日期的 00:00（UTC）；checkout 的 `new Date(coupon.expires_at) >= new Date()` 与 RPC 的 `expires_at < now()` 都按时间戳比较，所以选“有效期至 12-31”的优惠码在 12-31 当天一开始就失效，列表也立即显示已过期，与“有效期至（含当天）”的文案不符。
- 建议：在 CouponForm.save 中把日期转成当天结束时刻再提交，例如 `expires_at: form.expires_at ? `${form.expires_at}T23:59:59.999Z` : null`；若要求严格按 Europe/London 日历，改为存 date 字段并在 order-pricing.js、begin_payment_checkout/相关 RPC 和 listCoupons 中统一使用“到期日当天仍有效”的比较，并对已存的 00:00 历史数据做迁移。同时在 UI 注明按哪个时区计算。

#### [P2] 付款恢复页一键重试退款/补记退款没有二次确认

- 位置：`apps/onesilkribbon/admin/pages/settings/PaymentRecovery.jsx:62-87`
- 类别：ux · 验证：CONFIRMED
- 影响：「重试退款」「补记退款」按钮单击即调用 /api/admin/refund：自动退款会立即向 Stripe 续做退款，手动补记会把订单标记为已退款并按 refund_requests.restock 回补库存；这里没有像订单详情页退款那样的确认弹窗，误点会直接改变资金/库存记录。
- 建议：在 PaymentRecovery 中把 retryRefund 包进 ConfirmDialog：展示订单号、订单金额、自动退款还是手动补记、是否回补库存；确认后才发请求，busy 时禁用按钮。手动补记的文案要明确“仅在支付平台已完成退款时使用，这里不会向支付平台发退款”。

#### [P2] 优惠码列表每次请求全量读取 coupons 与 claims 后在内存分页

- 位置：`apps/onesilkribbon/admin/api/coupons.js:82-92`
- 类别：performance · 验证：CONFIRMED
- 影响：欢迎优惠码按订阅者数量自动增长，但 GET /api/admin/coupons 每次打开列表、搜索或翻页都 fetchAll 全部 coupons 和全部 welcome_coupon_claims 到 Node，再在内存里过滤和 slice；延迟、内存与数据传输随数据量线性上升。详情接口（第 57-72 行）同样把该优惠码的全部 checkout_reservations 与订单 fetchAll 后再 slice，热门优惠码会越来越慢。
- 建议：把过滤/分页下推到数据库：coupons 用 `.select('*', {count:'exact'}).order(...).range(from,to)`；或新增 `admin_coupon_page(filter,q,limit,offset)` RPC，用 exists/join welcome_coupon_claims 计算 automatic/archived 并返回 total。claims 只查当前页的 code。详情接口用 `.range(from,to)` 加 count 分页订单，不要先取全量。

#### [P2] 优惠码、文章、网站图片的破坏性变更没有审计日志

- 位置：`apps/onesilkribbon/admin/api/coupons.js:122-132`
- 类别：auditing · 验证：CONFIRMED
- 影响：recordAdminAction 在 admin/api/coupons.js、admin/api/journal.js、admin/api/site-images.js 中完全未调用：新建/修改/停用/删除优惠码、创建/发布/删除文章、更换/清空网站图片都不进 admin_audit_log。出现误删文章、错误优惠码或图片被换时，无法从「操作记录」追溯操作人和时间，违背敏感操作审计的设计。
- 建议：在上述三个文件的所有写操作成功路径调用 recordAdminAction：coupon.create/coupon.update/coupon.toggle/coupon.delete、journal.create/journal.update/journal.delete、site-image.set/site-image.clear；targetType 用 coupon/journal_post/site_image，detail 只放非 PII 的标识与关键字段（如 code、slug、key）。同时在 AuditLog.jsx 的 ACTIONS 增加对应中文标签。

#### [P2] 订单列表与装箱单的商品明细查询未分页，超 1000 行会被静默截断

- 位置：`apps/onesilkribbon/admin/api/orders.js:50-52`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：PostgREST 单次响应受项目 Max rows（仓库 _helpers.js 注释写明为 1000 行）限制，而 attachItemSummary 与打印分支（第 131-134 行）都用一次 `.in('order_id', ids)` 且没有稳定排序或分页。一页 30 单（或打印 30 单）合计明细超过 1000 行时，后面的订单会被静默截断：列表显示“无明细”，装箱单显示“没有商品明细，请先核对”，运营可能漏配货。
- 建议：两处都改用 admin/api/_helpers.js 的 fetchAll，并带稳定排序：`fetchAll(() => supabaseAdmin.from('order_items').select(...).in('order_id', ids).order('id'))`；或把 ids 按 50 个分块后逐块 fetchAll。打印前统计每个请求单号是否有明细，缺失的单号单独提示而不是静默丢弃。

#### [P3] 订阅者列表请求无取消/顺序保护，旧响应会覆盖新筛选

- 位置：`apps/onesilkribbon/admin/pages/customers/CustomersPage.jsx:294-303`
- 类别：race-condition · 验证：CONFIRMED
- 影响：异步请求没有 abort 或请求序号检查；快速翻页、连续修改搜索词/来源时，先发出的慢请求可能后返回并覆盖最新结果，列表与 URL 不一致；行内“标记退订/恢复订阅”随后作用在这批已经过时的行上。CustomerList 已使用 useListRequest 处理同类问题，这里没有。
- 建议：改用 useListRequest，或在 effect 中创建 AbortController 并把 signal 传给 api；cleanup 时 abort，只有 `!controller.signal.aborted` 时才 setData/setLoading，并在 catch 中忽略 AbortError。若保留手写 effect，可加一个递增的 requestId，仅接受最新请求的响应。

#### [P3] 重发确认/发货邮件确认框无 loading，可重复发送

- 位置：`apps/onesilkribbon/admin/pages/orders/OrderDetail.jsx:172-178`
- 类别：race-condition · 验证：CONFIRMED
- 影响：两个 ConfirmDialog（重发确认邮件、重发发货通知）都没有传 loading，确认按钮在请求期间仍可点击；网络慢时双击“发送”会对同一订单连发两封邮件。resend-order-email / resend-shipping-email 接口也没有幂等键或时间窗去重。
- 建议：在 OrderDetail 为两类重发各加 `resending` state：onConfirm 开始时 setResending(true)，finally 中 setResending(false)，同时给 ConfirmDialog 传 `loading={resending}`（loading 时 Modal 会禁用关闭/取消）。成功后再 done() 关闭。服务端可再加 order+kind 的短时间窗去重（如 60 秒内重复请求返回已发送）作为兜底。

#### [P3] 订阅者 CSV 未防公式注入

- 位置：`apps/onesilkribbon/admin/pages/customers/CustomersPage.jsx:275-278`
- 类别：security · 验证：CONFIRMED
- 影响：公开订阅接口允许把任意 80 字符的 source 和符合宽松正则的 email 写入 subscribers；导出 CSV 时 csvField 只处理引号和换行，以 =、+、-、@ 开头的值会被 Excel/Sheets 当作公式执行（CSV formula injection）。
- 建议：在 csvField 内部先做公式防护：`if (/^[=+\-@\t\r]/.test(str)) str = "'" + str`，再按现有规则加引号/转义；所有列（email、source、status、date）都走同一函数。补一个以 `=HYPERLINK(...)` 为输入的单测。

#### [P3] 优惠码写接口完全信任前端 payload

- 位置：`apps/onesilkribbon/admin/api/coupons.js:117-131`
- 类别：validation · 验证：CONFIRMED
- 影响：POST 直接 insert/update(payload)，只校验了 code；绕过前端即可写入负数折扣、超过 100% 的百分比、负数 min_order_gbp、非法 max_uses，以及任意 coupons 列（例如 uses_count），造成结账价格错误或优惠码统计失真。
- 建议：不要 spread payload。定义 allowlist（code/description/discount_type/discount_value/min_order_gbp/max_uses/expires_at/active）并逐项校验：discount_type 只能是 percentage|fixed；percentage 时 0<discount_value<=100；fixed 时 discount_value>0；min_order_gbp>=0；max_uses 为 null 或 >=1 的整数；expires_at 为合法日期或 null；active 为布尔；拒绝未知字段。PATCH/DELETE 校验 id 为 UUID。

#### [P3] 订阅者页面与 CSV 漏掉旧 newsletter_subscribers 表的人

- 位置：`apps/onesilkribbon/admin/api/subscribers.js:25-31`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：客户目录和客户详情会读取 newsletter_subscribers（旧订阅表），但订阅者列表/导出接口只查 subscribers；旧表里的订阅者既不出现在页面也不在 CSV 中，店主会以为名单完整。
- 建议：在 GET 中合并两张表：把 newsletter_subscribers 的邮箱规范化为小写，映射 source='newsletter_subscribers'、status='active'、verified=true，与 subscribers 按邮箱去重（以 subscribers 的退订状态优先），再统一分页/导出；或先做一次性迁移把旧表行 upsert 到 subscribers 后只保留旧表只读。补测试覆盖旧表订阅者出现在列表和 CSV。

#### [P3] 清理 PayPal 临时数据不校验过期状态，只按客户端 ids 删除

- 位置：`apps/onesilkribbon/admin/api/maintenance.js:112-118`
- 类别：validation · 验证：CONFIRMED
- 影响：POST 只把客户端传来的 ids 直接删除，没有重新校验 expires_at < now() 或该 session 是否正在结账；除数据库触发器保护的“有支付证据”记录外，误传/伪造 ids 可以删除尚未过期、正在使用的 PayPal session，打断顾客结账。GET 已经计算了可删除集合，但 POST 没有沿用同一条件。
- 建议：删除前用服务端条件重新查询：`.in('id', ids).lt('expires_at', new Date().toISOString())`，并排除出现在 payment_checkouts / payment_receipts 中的 order_number（与 GET 相同）；只删除交集，返回 deleted/skipped 列表并在 UI 提示。不要信任客户端 ids。

#### [P3] 部分后台接口返回英文错误，中文 UI 直接展示

- 位置：`apps/onesilkribbon/admin/api/orders.js:186`
- 类别：i18n · 验证：CONFIRMED
- 影响：admin/lib/api.js 只会把固定的通用英文（Something went wrong. Please try again.）翻成中文；路由里自定义的 'Missing id/action'、'Unknown action'（同文件第 239 行）、'Order not found'（resend-email.js、ship/route.js）、'Missing key or url'/'Missing key'（site-images.js）、'Missing id'（coupons.js）、'Invalid refund options'（refund/route.js）会原样作为 toast/弹窗显示在中文后台。
- 建议：把这些路由内的英文错误统一改成中文（如“缺少订单 ID 或操作类型”“不支持的操作”“找不到这个订单”“缺少 key 或图片地址”“缺少 ID”“退款参数无效”）；或抽一个后端错误文案常量文件，避免各路由中英混写。保持 errorResponse 的通用英文兜底由 api.js 翻译。

#### [P3] 邮件类型字典缺少新邮件类型

- 位置：`apps/onesilkribbon/admin/lib/email-kinds.js:1-5`
- 类别：ux · 验证：CONFIRMED
- 影响：订阅确认邮件 kind='subscription_verification'（app/api/subscribe/route.js）和欢迎优惠码邮件 kind='welcome_coupon'（app/api/verify-email/route.js）不在 EMAIL_KIND 中；邮件记录页会显示原始英文 kind，类型筛选下拉也没有这两个选项，店主无法按这两类邮件筛选。
- 建议：在 EMAIL_KIND 增加 `subscription_verification: '订阅确认邮件'` 和 `welcome_coupon: '欢迎优惠码邮件'`；最好把服务端发送用的 kind 收口到共享常量，并用测试断言 lib/email.js、subscribe、verify-email 等使用的 kind 都存在于字典中。

#### [P3] 操作记录缺少部分动作的中文标签

- 位置：`apps/onesilkribbon/admin/pages/settings/AuditLog.jsx:7-33`
- 类别：maintainability · 验证：CONFIRMED
- 影响：send-email、subscribers、products 分别记录了 email.send、subscriber.unsubscribe/subscriber.resubscribe、product.internal_name.update，但 ACTIONS 没有对应标签；操作记录页会把这些条目直接显示成英文 action code，降低可读性。若按上一条建议补上 coupon/journal 审计，也会有同样问题。
- 建议：在 ACTIONS 增加 'email.send'、'subscriber.unsubscribe'、'subscriber.resubscribe'、'product.internal_name.update'（以及新增的 coupon.*、journal.*、site-image.*）。更稳妥的做法是把 action→label 字典与 recordAdminAction 的 action 常量放到同一共享模块，避免新增操作时漏配。

#### [P3] 翻译管理页的筛选与页码只存在组件内，刷新/返回丢失

- 位置：`apps/onesilkribbon/admin/pages/TranslationsPage.jsx:14-22`
- 类别：ux · 验证：CONFIRMED
- 影响：语言、搜索词、分类、状态、页码都只存在组件 state；刷新页面或从浏览器返回后全部丢失，链接也不能分享当前筛选。其它列表页（订单/客户/优惠码/邮件记录/操作记录）已统一把查询状态同步到 URL，这里不一致。
- 建议：改用 useUrlState（默认 lang='zh', group='', filter='', page='0', q=''）并替换对应 setter；搜索框用 useDebouncedQuery 做 300ms 防抖；切换语言时保留现有的 dirty 确认逻辑，改 URL 前先确认或先清空 changes。注意 page 是 0-based，与现有 setPage(index) 语义保持一致。

#### [P3] 文章列表没有搜索，DEFAULTS 里的 q 从未被使用

- 位置：`apps/onesilkribbon/admin/pages/content/ContentPage.jsx:46-52`
- 类别：ux · 验证：CONFIRMED
- 影响：ContentPage 的 DEFAULTS 定义了 q，但 JournalList 只读 page，也没有搜索框；文章数量增加后店主只能逐页查找，与订单/客户/邮件列表的体验不一致。
- 建议：在 JournalList 加 SearchInput（useDebouncedQuery 写入 URL 的 q），请求改为 `/api/admin/journal?page=${page}&q=${q}`；admin/api/journal.js 的 GET 用 cleanSearch 处理 q，并对 title/slug 做 `.or('title.ilike.%q%,slug.ilike.%q%')`（与列表 count 同一过滤条件），q 变化时 page 重置为 1。

<details><summary>本维度未能覆盖/存疑</summary>

- 未启动应用、连接 Supabase/Stripe 沙箱做端到端复现；所有 finding 基于静态代码与仓库内 SQL 迁移（如 coupons.expires_at timestamptz、begin_order_refund/finish_order_refund 语义），线上库结构可能领先或落后于 supabase/migrations。
- 未逐行审查共享 UI（admin/ui/index.jsx 仅核对 ConfirmDialog/DataTable）、lib/email.js、Stripe/PayPal webhook、payment-orders、translations-server 等辅助实现；部分结论依赖这些文件的相关片段。
- 未运行 npm test / npm run build；Supabase PostgREST Max rows=1000 依据 admin/api/_helpers.js 的注释，Stripe 退款 failed/canceled 状态下的 retry 语义依据 Stripe API 常识，已在 confidence 中标注。
- Next.js 行为已对照仓库根 node_modules/next/dist/docs：redirect 可在 Client Component 渲染阶段调用、window.history.replaceState 会同步 useSearchParams、revalidatePath('/journal/[slug]','page') 用法正确，因此未列为问题。app 目录下没有 next/dist/docs 副本，若部署环境版本不同需复核。
- 商品/产品编辑模块不在本审查维度，未覆盖；后台权限模型只核对了 proxy.js + admin/middleware.js + admin/auth.js 的主链路，未逐一验证定金/优惠码相关 RPC 的完整实现。
- P3 中的英文错误提示、审计标签、URL 状态同步、文章搜索属于一致性与打磨项；如按更严格口径可降级或合并。
- 未验证旧 newsletter_subscribers 表在线上是否仍有数据；若无数据，相关 finding 可视为兼容性清理项。
- 未检查 .claude/worktrees/**、node_modules、.next、backups、output、outputs、public 静态资源，按要求不在审查范围。

</details>

### admin-shell-ui · 后台：外壳、共享 UI 组件、配置与路由

#### [P2] 未保存提醒只拦截 <a> 点击，浏览器返回和退出登录会静默丢弃修改

- 位置：`apps/onesilkribbon/admin/ui/index.jsx:421-439`
- 类别：state-management · 验证：CONFIRMED
- 影响：该 hook 只在 document 捕获阶段拦截 <a> 点击，beforeunload 只在真正卸载页面时触发。App Router 中浏览器返回/前进是 popstate 客户端导航，点击 AdminShell 的「退出登录」按钮（apps/onesilkribbon/admin/shell/AdminShell.jsx:80-84 的 router.push）也不是 anchor 点击，这两种情况都不会出现确认，商品编辑、订单备注、利润试算等未保存内容会被直接丢弃。
- 建议：先把「是否有未保存修改」集中到模块级 dirtySources（见下一条），由它提供统一的 confirmNavigation()。在 hook 内监听 window 的 popstate：dirty 时 confirm，取消则用 history.pushState 恢复当前 URL（必要时再 router.push(currentPath)）并恢复滚动位置；AdminShell.signOut 在 dirtySources 非空时先 confirmNavigation() 再 signOut。Next 16 App Router 没有官方 navigation blocker，需在 Chrome/Firefox/Safari 实测 popstate 恢复，并为无法拦截的场景提供自动草稿。

#### [P2] 同一页面多个 useUnsavedWarning 调用会连续弹出两次确认框

- 位置：`apps/onesilkribbon/admin/ui/index.jsx:432-437`
- 类别：state-management · 验证：CONFIRMED
- 影响：每个调用者都独立注册一份 document 捕获监听。OrderDetail 同时挂载 NoteCard（apps/onesilkribbon/admin/pages/orders/OrderDetail.jsx:264）和 OrderProfit（同文件:389），ProductEditor（apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:89）与内嵌的 ProductProfit（apps/onesilkribbon/admin/pages/products/ProductProfit.jsx:49）也会同时 dirty。此时点击「客户详情」或侧边栏链接会依次弹出两次 window.confirm；第一次点确定、第二次点取消会阻止导航，与用户刚才的选择矛盾。
- 建议：在模块级维护 dirtySources: Set<string> 和单一监听器：hook 用 useId() 生成 id，effect 内 add/delete；第一个 dirty 源出现时注册一次 document click + beforeunload，最后一个移除时注销，监听器只弹一次 confirm。或者由页面父组件统一汇总 dirty（OrderDetail 把备注和利润草稿提升到父级）后只调用一次 hook。

#### [P2] 全局搜索/通知中心模态不随路由变化关闭，Back 后会遮挡新页面

- 位置：`apps/onesilkribbon/admin/shell/Tools.jsx:93-119`
- 类别：state-management · 验证：CONFIRMED
- 影响：Tools 位于持久化的 AdminShell 布局中，tool 状态只在按 Esc、点遮罩或点结果链接（onClickCapture）时清空。打开搜索或通知中心后按浏览器 Back/Forward，或页面代码执行 router.push，AdminShell 不会卸载，也没有 pathname effect，Modal（第 114 行 open={!!tool}）会继续覆盖在新页面上，用户必须先手动关闭。
- 建议：在 Tools 内引入 usePathname()，加 useEffect(() => { open('') }, [pathname])；或在 AdminShell 中渲染 <Tools key={pathname} ...>。同时保留现有 onClickCapture 关闭逻辑，并补一条「打开通知中心后按浏览器后退」的回归测试。

#### [P2] Modal 与页签键盘处理未忽略输入法组合态，Esc 会关闭弹窗

- 位置：`apps/onesilkribbon/admin/ui/index.jsx:249-259`
- 类别：react-correctness · 验证：CONFIRMED
- 影响：没有检查 e.isComposing / keyCode 229。Windows Chrome 中文输入法下按 Esc 取消候选词时，keydown Escape 仍会冒泡到 document，正在输入的 Modal（发货、退款、图片选择等）会被直接关闭，弹窗内本地 state 的输入随之丢失；focusHorizontalOption（第 103-115 行）同样未过滤组合态，输入法中用方向键选词会移动 Tabs/Segmented 焦点甚至切换选中项。
- 建议：在 Modal 的 onKey 开头和 focusHorizontalOption 开头加 if (e.isComposing || e.keyCode === 229) return。Tools 的 Ctrl+K 已有同样的 e.isComposing 保护（apps/onesilkribbon/admin/shell/Tools.jsx:97），保持一致；补一条「在发货弹窗输入单号时按 Esc 取消中文候选词」的手工回归测试。

#### [P2] 订单角标刷新不可靠：无定时刷新，且 cleanup 会取消别处发起的 refresh

- 位置：`apps/onesilkribbon/admin/shell/AdminCounts.jsx:17-42`
- 类别：race-condition · 验证：CONFIRMED
- 影响：计数只在挂载/路由变化时 load()，没有 interval 或 visibilitychange 刷新：管理员停在工作台或订单列表时，新付款订单不会更新侧边栏「待发货」角标（30 秒缓存也只在下次 load 时检查）。同时 controllerRef 被所有 load 共享（第 23-25 行），订单页保存后 refresh() 发起的请求会被很快发生的路由变化 cleanup 中止；新一次 load() 若命中 30 秒缓存则不会重发，刚变化的计数被丢掉。
- 建议：去掉 pathname 依赖，改为：挂载时 load()；document.visibilitychange 且页面可见时 load(true)；每 60 秒在 !document.hidden 时 load(true)；订单变更后仍调用 refresh()。每次 load 用局部 const controller = new AbortController() 存入 inflightRef.current；请求结束仅在 inflightRef.current === controller 时清空。refresh(true) 时先 cachedAt = 0，避免命中旧缓存。

#### [P3] 紧凑模式下侧边栏待发货角标被 CSS 隐藏，读屏也听不到数量

- 位置：`apps/onesilkribbon/admin/ui/admin.module.css:378`
- 类别：a11y · 验证：CONFIRMED
- 影响：AdminShell.jsx:101 的角标是 <span className={s.navBadge}>{toShip}</span>，位于 .navItem 链接内，因此折叠成图标模式后整个角标被 display:none，而这正是最需要看到待办数的场景。另外该链接第 99 行设置了 aria-label={label}，ARIA 名称计算会覆盖链接内容，读屏在任何模式下都只读「订单」，听不到待发货数量。
- 建议：给文字标签单独一个类（如 <span className={s.navLabel}>），CSS 改为 .compact .navItem .navLabel{display:none}，不要隐藏 .navBadge；再补 .compact .navBadge{display:inline-flex}。同时改为 aria-label={toShip > 0 ? `${label}，${toShip} 个待发货` : label}，或去掉 aria-label 让可见文字和角标参与名称计算。

#### [P3] useUnsavedWarning 对 mailto: 和同页链接误弹「确定离开」

- 位置：`apps/onesilkribbon/admin/ui/index.jsx:426-431`
- 类别：ux · 验证：CONFIRMED
- 影响：只排除 target=_blank、修饰键和 # 锚点，没有判断协议或是否真正离开当前页。OrderDetail.jsx:139 的顾客邮箱是 <a href="mailto:...">；订单备注 dirty 时点邮箱会弹出「有修改还没保存，确定离开吗？」，取消还会 preventDefault 掉 mailto。点击当前页面的侧边栏链接或同 URL 链接也会误弹。
- 建议：解析真实 URL 后再决定：const url = new URL(a.href, location.href); if (!/^https?:$/.test(url.protocol) || url.origin !== location.origin || a.hasAttribute('download')) return; if (url.pathname === location.pathname && url.search === location.search) return; 然后再 confirm。mailto/tel/javascript 协议和同页链接直接放过。

#### [P3] Tabs 未建立 tab 与 tabpanel 的关联，Segmented 也没有可访问名称

- 位置：`apps/onesilkribbon/admin/ui/index.jsx:119-146`
- 类别：a11y · 验证：CONFIRMED
- 影响：所有页签只有 role=tab/aria-selected，没有 id、aria-controls，页面内容也没有 role=tabpanel/aria-labelledby，读屏无法知道哪个面板属于当前页签，也无法在页签间用快捷键跳转到面板。Segmented（第 189-206 行）的 role=radiogroup 同样没有 aria-label/aria-labelledby，配合 Field 时 label 只是视觉上的 span（第 151-160 行），读屏只听到「开启/关闭」。
- 建议：在 Tabs 内 const baseId = useId()；每个 tab 加 id={`${baseId}-tab-${t.key}`} 和 aria-controls={`${baseId}-panel-${t.key}`}；新增导出的 TabPanel 组件渲染 role="tabpanel"、对应 id、aria-labelledby 和 tabIndex={0}，各页面用它包裹页签内容。Segmented 增加可选 label/aria-labelledby prop，由 Field 在 group 模式下生成 label id 传入。

#### [P3] SaveBar 的脏状态与保存错误没有 aria-live，读屏用户收不到反馈

- 位置：`apps/onesilkribbon/admin/ui/index.jsx:56-65`
- 类别：a11y · 验证：CONFIRMED
- 影响：「有修改还没保存」、保存错误和 cleanMessage 的切换不在任何 live region 中；保存失败时很多页面只通过 SaveBar 的 error 显示文字（例如 ProductEditor.jsx:321），读屏用户点击保存后不会被告知失败，仍以为已保存。
- 建议：给 .saveBarMsg 加 role={error ? 'alert' : 'status'}（alert 自带 assertive，status 自带 polite），或显式 aria-live={error ? 'assertive' : 'polite'}、aria-atomic="true"。保存按钮已有 Button 的 aria-busy，无需重复；错误时保留现有视觉样式。

#### [P3] 警告徽章文字对比度 4.46:1，未达到 WCAG AA 的 4.5:1

- 位置：`apps/onesilkribbon/admin/ui/admin.module.css:17`
- 类别：a11y · 验证：CONFIRMED
- 影响：.tone_warning（第 153 行）用 #9A6412 文字配 #FCF1DD 背景，计算对比度约 4.46:1；该组合用于 12px 的 Badge（如待发货、库存预警）和 13px 的 Notice，低于 WCAG AA 对普通文字 4.5:1 的要求。
- 建议：把 --warning 加深到 #8A5A0F（对 #FCF1DD 为 5.29:1，对白色 5.92:1），或 #87560C（5.57:1），保持 --warning-soft 不变；更新后复核 Badge、Notice 以及 .dot/.dirtyDot 的使用处。

<details><summary>本维度未能覆盖/存疑</summary>

- 只读审查：未运行 npm build/dev、未做浏览器实测，也未写入任何文件；Next 16 行为依据 node_modules/next/dist/docs 的 useSearchParams、redirect、proxy、page 文档核对（params/searchParams 为 Promise、client redirect 可用、proxy.js 命名与 matcher 正确）。
- IME 结论为代码级推断：未在 Windows Chrome 实测 Esc 取消中文候选词时的 isComposing 值，故该条 confidence=medium；建议用发货弹窗做一次手工回归。
- ProductEditor/ProductProfit/OrderDetail/SettingsPage 等页面内部只按需阅读了与 shell/共享组件交互的片段，未逐行审查其业务逻辑；这些页面的完整编辑流程属于其他审查维度。
- 受 P3 上限（5 条）限制，以下已识别但未单列的 P3：所有后台页面共用 metadata.title='店铺后台'（apps/onesilkribbon/app/admin/layout.jsx:5-8），浏览器标签和历史无法区分页面；AdminShell.signOut（AdminShell.jsx:80-84）没有 try/finally 与 loading 态，signOut 失败时无提示也不跳转；app/admin 下没有 error.jsx/loading.jsx，任一页面渲染异常会卸载整个后台外壳；Modal 和移动端导航未对背景设置 inert，读屏虚拟光标仍可访问背景；Toast 定时器未在卸载时清理且 toast 不可手动关闭。
- 配置与路由核对未发现 P0-P2：site-config.imageSlots 的 key 与前台 home_col_*/hero_*/about_* 一致；subscriberSources 与欢迎弹窗/首页订阅两个入口一致；ADMIN_REDIRECTS 的目标 tab 均存在；所有薄路由页面的 params/searchParams 均按要求 await，useSearchParams 由 AdminShell 的 Suspense 包住，构建产物 .next/server/app/admin 也存在。
- Segmented 选中态白底与 #e5ece9 轨道对比度约 1.2:1，但选中项同时有 font-weight:600 的非颜色线索，未判定为确定违规；后台未实现暗色模式（无 prefers-color-scheme），本轮未视为缺陷。
- 按要求忽略了 .claude/worktrees/**、node_modules（除 Next 文档）、.next、backups、output(s) 和 public 静态资源；部分工具输出误扫到 .next 文件已排除，不影响结论。

</details>

### i18n-storefront-chrome · 前台：国际化、导航、首页与全局组件

#### [P2] 本地化路由首屏的导航与页脚始终是英文，语言要等客户端二次请求后才切换

- 位置：`apps/onesilkribbon/components/Language.jsx:37-74`
- 类别：i18n · 验证：CONFIRMED
- 影响：根布局里的 Navbar/Footer/MarketSelector 在 SSR 时 loaded 为 null，entries 恒为 {}；只有 app/[lang]/page.jsx 第 14 行用 LocalizedContent 翻译了页面主体。线上 https://onesilkribbon.com/zh 的 SSR HTML 中 nav 仍是 “Shop / About / Bespoke / Journal”，页脚是 “Shop / Silk Ribbons / Our Story / © 2026 One Silk Ribbon…”；实测 /api/translations 往返 0.66–0.83 秒，期间中文用户看到半中半英的整页；接口失败时导航将永久保持英文。
- 建议：不要把希望寄托在仅新增 app/[lang]/layout 上，它包不住当前根 layout 里的 Navbar/Footer。建议拆成 app/(store)/layout.jsx 与 app/[lang]/layout.jsx 两个根布局，把 Navbar/Footer/MarketSelector 放进各自根布局，并在服务端 dictionary(lang) 后作为 LanguageProvider 的 initialEntries 传入；若坚持单根布局，可由 proxy.js 写入 x-osr-lang 请求头再由 layout 读取，但根 layout 使用 headers() 会使所有 revalidate 页面转为动态渲染，需要评估代价。

#### [P2] 页脚与 Mega 菜单绕过 localPath，本地化页面点回英文 URL

- 位置：`apps/onesilkribbon/components/Footer.jsx:21, 85-88`
- 类别：navigation · 验证：CONFIRMED
- 影响：线上 https://onesilkribbon.com/zh 的页脚品牌链接是 `/`，Shop 列输出 `/collections/silk-ribbons`、`/collections/fine-silk-ribbons`、`/collections/vintage-inspired-ribbons` 等英文 URL；这些路径都有对应的 `/zh/...` 页面，但页脚从不使用 localPath。点击后离开本地化 URL，站内链接权重和 canonical 都回到英文页；Navbar 中 The Ribbon House 卡片（Navbar.jsx:428）同样硬编码 `/collections/hand-frayed-silk-ribbons`。
- 建议：Footer/FooterCol 改用 `const { lang } = useLanguage()`，品牌链接写 `href={localPath('/', lang)}`，列表链接写 `href={localPath(link.href, lang)}`（localPath 对非 indexedPaths 会原样返回，不会把 /about 等英文页误加前缀）；Navbar.jsx:428 的 Mega tile 同样用 `localPath('/collections/hand-frayed-silk-ribbons', lang)`。验收：在 /zh、/de 点击页脚和 Mega 中所有 indexed 链接，URL 必须保留语言前缀。

#### [P2] 本地化首页和大屏触控设备上没有任何欢迎优惠入口

- 位置：`apps/onesilkribbon/components/WelcomePopup.jsx:62-86`
- 类别：ux · 验证：CONFIRMED
- 影响：自动弹窗只在 pathname 严格等于 '/' 时启动，/zh、/de 等本地化首页永远不会自动显示；唯一手动入口 WelcomeInvite 在 HomeClient.jsx:39 用 `!lang` 渲染，线上 /zh 页面完全没有这个按钮（grep ‘View welcome offer’：英文首页 1 处，/zh 0 处）。同时自动弹窗对任何 pointer: coarse 设备一律关闭，而 WelcomeInvite 的 CSS 只在 ≤900px 显示，导致 1440px 触控笔记本既没有自动弹窗也没有按钮，10% 欢迎优惠在这些场景无法领取。
- 建议：把首页判断改成语言无关，例如 `const isHome = pathname === '/' || targets.some(code => pathname === '/' + code)`（从 lib/languages 导入 targets）；HomeClient 不再用 `!lang` 门控 WelcomeInvite，并为 “10% off your first order”“View welcome offer” 增加 catalog 键/包 `<T>`；自动弹窗的抑制条件改为只排除小屏 `(max-width: 900px)`，或对 coarse pointer 保留入口按钮。注意 WelcomeInvite 当前用 window.dispatchEvent('osr:welcome-open')，与弹窗监听已对齐。

#### [P2] 市场接口返回前所有价格固定显示 GBP，随后整页价格跳变

- 位置：`apps/onesilkribbon/components/Market.jsx:17-45`
- 类别：performance · 验证：CONFIRMED
- 影响：SSR 与 hydration 首帧固定 country='GB'、money=formatGBP，线上 /zh 的 hero 直接输出 “满 £49.00 免邮”，所有卡片起价也是 £；/api/markets 返回后才整体换成 USD/EUR/CNY 等。非 GBP 访客会看到价格文字和宽度跳变（价格区 CLS），且首帧展示的币种并不是最终结算参考币种，导购信息短暂失真。
- 建议：在服务端确定市场：让 proxy.js 读取 cf-ipcountry/vercel-ip-country 或 osr-market cookie，写入请求头；根 layout/页面用 headers()/cookies() 读取并作为 MarketProvider 的 initialCountry/preference/rates 传入，客户端不再从 GB 起步。若坚持客户端猜国家，则在 data 未就绪时用固定宽度 skeleton 或 `visibility:hidden` 占位，并给价格容器设置 min-width，避免 GBP→外币的文字重排；不要在首帧渲染未确定币种的价格。

#### [P2] 欢迎弹窗第 2 步起全部是硬编码英文

- 位置：`apps/onesilkribbon/components/WelcomePopup.jsx:227-307`
- 类别：i18n · 验证：CONFIRMED
- 影响：表单步骤用了 <T>（Welcome / Join our community… / Get My 10% Off / No thanks），但 sent、success、already、expired、invalid 五个结果页、表单错误（Please enter a valid email address、We could not subscribe…）以及 “Sending…” 全部没有目录键且未包 T。中文用户订阅成功或点击验证邮件（verify-email 永远重定向到英文 /?verified=success）后突然看到整页英文，品牌体验割裂。
- 建议：在 lib/translation-catalog.js 为以下字符串补齐 6 种语言并全部用 <T>/t() 渲染：Check your inbox、We've sent a confirmation link to、Click the link…24 hours、Your code is ready、Use this code at checkout…、We've also sent it…、Start Shopping、You're already subscribed、This email has already…、Link expired、Your verification link has expired…、Try Again、Something went wrong、We couldn't verify this link…、Got It、By subscribing you agree…、Sending…、以及 Close welcome offer/aria-label。subscribeEmail 返回的服务端 error 不要直接 setError，映射到本地化的通用错误句。

#### [P2] 本地化首页整块缺失品牌故事、SilkNotes、Journal、Newsletter 和 Studio Tools 内容

- 位置：`apps/onesilkribbon/app/HomeClient.jsx:148, 181-206`
- 类别：i18n · 验证：CONFIRMED
- 影响：线上 /zh 的渲染结果中 osr-story、osr-notes、osr-journal、osr-newsletter、osr-tools-feature 全部不存在，只保留 hero、doors、ribbon houses、cabinet；而这些本地化 URL 在 sitemap.xml 和 hreflang 中被当作英文首页的翻译版本提交。结果是本地化首页内容深度、品牌信任信息和订阅转化路径都显著弱于英文页，SEO 也拿不到等值内容。
- 建议：把这些区块的文案加入 catalog（Our story / Made by hand… / About our silk / How to choose… / Journal 标题与 Read more / Newsletter 标题与说明 / Studio Tools 标题与正文），去掉 `!lang &&` 门控或改成 `lang ? 翻译 : 英文回退`；至少始终渲染 NewsletterSection 与 Journal 入口。若短期内不翻译长文，可为本地化页保留带英文 fallback 的区块并加 lang="en" 标注；在测试中断言 /zh 页面包含这些 section。

#### [P2] Mega/移动菜单副标题和备注不翻译，且写死 £0.40 价格

- 位置：`apps/onesilkribbon/components/Navbar.jsx:411-425, 587-608`
- 类别：i18n · 验证：CONFIRMED
- 影响：lib/storefront-nav.js 的 note 和 adornments/studio-tools 的 link.label 大多不在 translation-catalog 中，且 note 没有包 T：德语/日语页面会显示 “Three ribbon houses”“Mini bows & brooches”“For the workbench”“All cloths by the metre”“Hand-tied · 1.5 cm”等英文。storefront-nav.js:74 的 `Beechwood · from £0.40` 还写死了 GBP，与页面其他已换算成 USD/EUR 的价格并排出现（例如美国用户看到 “from $0.52” 的商品列表旁边 Mega 菜单写 £0.40），价格来源也容易过期。
- 建议：给 Denote 和所有 link.label/link.note 增加 catalog 键，并把 Navbar.jsx:414/589 的 group.note、421/607 的 link.note 包 `<T>`；把含价格的 note 改为从实时商品数据计算（例如在 Navbar 中用 useMarket().money(minPrice)），不要写死 £0.40。建议给 shopGroupsFor 加一个测试：所有 label/note 必须命中 catalog 的 source 集合，防止以后新增分组又漏翻译。

#### [P3] 首页 SKU 查询未分页，SKU 总量超过 PostgREST 行上限后起价与色点会静默失真

- 位置：`apps/onesilkribbon/app/page.jsx:47-56`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：单次请求既没有 range() 分页也没有明确的 limit；Supabase/PostgREST 默认每次最多返回 1000 行，项目里 app/collections/[slug]/page.jsx:94-111 已按 500 行分页、lib/translations-server.js 也按 250 分页，说明该限制被项目认可。首页一旦 SKU 总数过千，minPrice 会偏高、skuCount 偏小、hexes 缺少部分颜色；`product_id=in.(uuid,...)` 的 URL 也会随商品数线性增长，商品数到数百时可能超过网关 URL 长度而使首页 500。
- 建议：照抄 CollectionPage 的分页模式：`.order('id').range(offset, offset+499)` 循环直到返回不足 500 行；把 `.in('product_id', productIds)` 按 ≤80 个 id 分批（或按商品逐一查询）；对 products 主查询也加明确上限/分页。增加一个测试：造 1200 行 SKU，断言首页取到全局最低价与正确颜色数。当前 1000 行上限是平台默认值，仓库里没有 supabase/config.toml 可核对，故置信度 medium。

#### [P3] 滚动锁只改 body overflow、不补偿滚动条宽度，欢迎弹窗 3 秒后出现时造成布局偏移

- 位置：`apps/onesilkribbon/lib/use-body-scroll-lock.js:8-18`
- 类别：performance · 验证：CONFIRMED
- 影响：Windows/Linux 默认经典滚动条下，body overflow:hidden 会让约 15px 的滚动条消失，页面内容横向位移；WelcomePopup 在首页 3 秒后自动显示（WelcomePopup.jsx:84 的 setTimeout + :22 的 useBodyScrollLock(show)），购物车和移动菜单共用同一 hook，都会触发同样的 CLS，关闭时再反向抖一次。CLS 发生在用户可见的首屏之后，仍会计入布局偏移。
- 建议：在 app/globals.css 的 html 规则加 `scrollbar-gutter: stable;`（对全部滚动锁生效且无额外 JS）；若需兼容不支持该属性的浏览器，在 hook 锁定时计算 `const gap = window.innerWidth - document.documentElement.clientWidth`，设置 `document.body.style.paddingRight = gap + 'px'` 并保存原值，解锁时恢复。加 Playwright 断言：打开/关闭弹窗前后 `main.getBoundingClientRect().x` 不变。

#### [P3] Market 弹窗、搜索错误态、页脚版权与 Hero 兜底文案仍是英文硬编码

- 位置：`apps/onesilkribbon/components/Market.jsx:98-102`
- 类别：i18n · 验证：CONFIRMED
- 影响：非英文界面的市场弹窗混入 “Please choose another destination.”“Local rate unavailable. Showing GBP.”“Currency options are unavailable…”。同类问题还有 Navbar 搜索的 “No products found for …”“Retry search”“Search is unavailable right now…”“Some search sources are unavailable…”（Navbar.jsx:171/179/518-535）、页脚 ‘Silk ribbons and carefully chosen materials…’ 与 © 行（Footer.jsx:24-26/62）、Hero 关闭免邮时的 “International shipping to N destinations”（GalleryHero.jsx:122），以及 aria-label “Search”“Basket”“Close region settings”等。
- 建议：为这些句子在 catalog 增加键并全部用 <T>/t()；带数量的句子用 `t('International shipping to {count} destinations',{count})`；服务端错误码映射为本地化通用句；所有 aria-label 用 `t('Search')`、`t('Basket')`、`t('Close region settings')` 等键；`LanguageSelect` 的 failed 提示 “Translations unavailable…” 也应翻译。建议加 lint/脚本扫描 storefront 组件中未包 T 的可见英文文本节点。

#### [P3] 价格与汇率说明固定使用 en-GB 格式和 “£1 ≈”，不随界面语言变化

- 位置：`apps/onesilkribbon/lib/markets.js:59-62`
- 类别：money-math · 验证：CONFIRMED
- 影响：德语界面显示 “USD 1.27” 而不是 1,27；日语界面仍按英文逗号分组；Market.jsx:99 硬编码 “£1 ≈”，在 de/fr/ja 界面不翻译；lib/pricing.js:56-61 的 formatGBP 同样固定 en-GB。价格是比较性最强的信息，格式不随语言变化会降低本地化可信度，也会让切换语言后的同一金额看起来不一致。
- 建议：给 localPrice/formatGBP 增加 locale 参数（默认 en-GB，后台不变），从 useLanguage().lang 经 languageTag() 传入 Intl.NumberFormat，并把 '£1 ≈ {rate}' 改为 catalog 模板；同时把 Market.jsx:98 传给 translatedDelivery 的 formatGBP 换成当前市场的 money，否则非英文界面即使选 USD/EUR，运费与免邮门槛仍显示 GBP。

#### [P3] 商品名自动翻译只覆盖两种丝带后缀，其余商品名在本地化页面回退英文

- 位置：`apps/onesilkribbon/lib/languages.js:14-24`
- 类别：i18n · 验证：CONFIRMED
- 影响：线上 https://onesilkribbon.com/zh/collections/vintage-inspired-ribbons 的商品卡仍显示 “10mm Vintage Crinkle Silk Ribbon on Wooden Spool”，首页 cabinet 同样英文；而手撕/超细丝带因为名字以两种后缀结尾能组合翻译。当前 /api/translations 各语言只返回 224 条 catalog 默认值、0 条 name:/description: 覆盖，因此 vintage、蝴蝶结、工具等商品名在中文/日文页全部英文，页面语言混杂。
- 建议：运营侧在后台翻译编辑器补齐每个 active 商品的 `name:<id>` 覆盖，并增加“未翻译商品名”列表/导出；代码侧在 override 缺失时回退 `translate(entries, name)` 并允许后台以完整商品名作为 source 键，或对无法自动翻译的名字加 `lang="en"` 标记保证读屏语言正确。补测试：构造 “10mm Vintage…” 这类非两种后缀的名字，填入 override 后断言 zh 页面返回中文。

#### [P3] 首页丝带屋数量文案不区分单复数，已有单数键却始终用复数

- 位置：`apps/onesilkribbon/app/HomeClient.jsx:90-100`
- 类别：i18n · 验证：CONFIRMED
- 影响：英文下 vintage 屋当前 count=1 显示 “1 ribbon” 正确，但 fine/hand-frayed 屋的 count 或 vintage 的 skuCount 一旦为 1 会显示 “1 colourways”；vintage count 变成 2 时会显示 “2 ribbon”。catalog 已经定义了 “ribbons”（第 225 行）和 “colourway”（第 226 行）单数/复数键却没有使用，德语、法语、日语的数量语法也会错误。
- 建议：按计数选择键：`<T>{house.count === 1 ? 'ribbon' : 'ribbons'}</T>`、`<T>{house.count === 1 ? 'colourway' : 'colourways'}</T>`、`<T>{house.skuCount === 1 ? 'colourway' : 'colourways'}</T>`；为 'ribbons'/'colourway' 补齐 6 种语言（当前目录已有这两个键，确认翻译存在即可），并排查 CartDrawer 之外是否还有 `{count} products/items` 的同类硬编码。

#### [P3] 动态 FAQ 答案被排除在翻译目录之外，配送类问答在非英文界面始终英文

- 位置：`apps/onesilkribbon/lib/translations-server.js:26-31`
- 类别：i18n · 验证：CONFIRMED
- 影响：app/faq/faq-data.js 中两条最关键问答（Do you offer free shipping?、Do you ship internationally?）标记为 dynamic，被 `if (!item.dynamic)` 跳过，后台翻译编辑器里没有可翻译行；app/faq/FAQContent.jsx:19 用 `<T>{a}</T>` 渲染时只能回退英文。语言切到 de/fr/ja 后，用户看到英文的运费和国际配送政策，属于最需要准确理解的合规/交易信息。
- 建议：把动态答案拆成带占位符的模板：如 `'UK shipping is {shipping}. For other destinations, select your delivery country to see rates and free shipping thresholds.'` 与 `'We ship to {destinations}. …'`，让 translations-server 对 dynamic item 也 addSource 模板文本；getFaqs 返回 `{a, values}`，FAQContent 渲染 `<T values={values}>{a}</T>`。保持实时运费/国家列表作为 values，不进入可翻译文本，避免翻译与数据漂移。

<details><summary>本维度未能覆盖/存疑</summary>

- 未在真实浏览器中执行客户端 JS（只通过代码和 https://onesilkribbon.com/zh 的 SSR HTML 验证）；实测 /api/translations 往返 0.66–0.83s，但 CLS 数值没有实验室测量。
- 仓库内没有 supabase/config.toml，无法确认 PostgREST 的 Max Rows 配置；首页 SKU 分页风险按默认 1000 行推断，confidence=medium。
- 未核对 storefront-nav.js 中硬编码的商品 slug（如 handcrafted-1-5cm-mulberry-silk-mini-bows、artisan-wooden-spool-2-3-x-3cm）在当前数据库是否仍存在；若被改 slug 依赖 product_slug_redirects。
- 本次维度不包含后台管理界面与商品编辑代码（另有审查维度覆盖），因此未检查 admin 商品编辑、翻译编辑器写库和保存流程。
- 线上 /api/translations 目前各语言只返回 224 条 catalog 默认值、0 条 name:/description: 覆盖；未逐一检查所有页面实际露出的未翻译内容（FAQ、系列说明、商品描述等仍会回退英文）。
- 未验证外部社交链接（Instagram/Pinterest/TikTok @miaowsilkribbons/Facebook）与品牌归属是否正确。
- 未测试 window.history.replaceState({}, '', '/') 与 Next 16 router 在 /zh 或其他带 query/hash 页面上的边界行为；验证链接目前固定生成英文 /?verified=...。
- WelcomePopup 的 3 秒自动弹出会主动聚焦并锁定滚动，可能打断正在阅读/操作的用户；这属于产品交互决策，未作为独立 bug 报告。
- Analytics.jsx 仅凭 hasConsented() 就加载 GA，未判断 hostname；预览/预发布域名接受 cookie 后可能把 pageview 写入同一生产 GA property（product 事件有 origin 保护，pageview 没有）。
- Language.jsx 与 Market.jsx 用 `pathname.startsWith('/admin')` 判定后台，/admin-login 也会被当作 admin（html lang 被设为 zh、跳过翻译/市场初始化），是否可接受取决于后台语言设计。
- 未审查 Next.js 的 Cache Components 模式：本仓库 next.config.js 未启用 cacheComponents，因此 revalidate/fetchCache/dynamic 导出仍按旧模型有效；若未来开启，相关缓存行为需重新评估。
- 首页内部 <style>、Reveal 动画和 hero 滚动动画的性能上限未做 Lighthouse/CPU 测量，只审阅了实现方式。

</details>

### email-notifications · 邮件与通知子系统

#### [P2] 退订后重新订阅时，欢迎券领取因唯一约束永久失败

- 位置：`apps/onesilkribbon/supabase/migrations/2026-12-14-welcome-coupons.sql:41-44`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：订阅者领取过欢迎券后，从营销邮件退订时，unsubscribe 只把 subscribers 行改成 unsubscribed/verified=false 并清空 verify_token，welcome_coupon_claims 行仍保留。之后同一邮箱重新订阅会拿到新的 verify_token；claim_welcome_coupon 仍尝试为同一个 subscriber_id 插入第二行，而该列带 unique 约束（2026-10-14-inventory-coupons.sql 第 29 行），触发 23505。verify-email 只把 P0001 当作无效链接，23505 走 errorResponse 503；事务回滚后 subscribers 仍是 pending，重试永远失败。已用 PGlite 执行真实迁移复现：first claim 成功，second claim error code 23505，subscriber verified=false。
- 建议：在 claim_welcome_coupon 生成新 code 前，先按 subscriber_id 查已有 claim：select * into v_claim from welcome_coupon_claims where subscriber_id = v_sub.id; 若找到，直接把 subscribers 置为 verified=true、status='active'、清空 verify_token/token_expires_at，然后 return to_jsonb(v_claim)，不要插入第二行（emailed_at 为空时现有 verify-email 逻辑仍会用原 deliveryKey 重发）。如果业务允许重新订阅再领一张券，则改为移除 welcome_coupon_claims.subscriber_id 的 unique 约束并明确防刷规则；不能把唯一冲突留在 503 路径。补一个 PGlite 用例：claim → unsubscribe → prepare_subscription_email 新 token → claim 应成功且不产生第二张欢迎券。

#### [P2] 订阅者 CSV 导出存在公式注入，source 可由公开订阅接口控制

- 位置：`apps/onesilkribbon/admin/pages/customers/CustomersPage.jsx:275-277`
- 类别：security · 验证：CONFIRMED
- 影响：csvField 只处理双引号、逗号和换行，不中和以 =、+、-、@、Tab 开头的单元格。公开的 POST /api/subscribe 直接把请求体的 source 存入数据库（app/api/subscribe/route.js 第 74 行，最长 80 字符，无白名单或字符校验）；导出时第 329 行把 sourceLabel(r.source) 原样写进 Source 列，未知 source 会原样返回。攻击者可用带公式的 source 订阅，管理员用 Excel 打开导出的 CSV 时可能执行公式、外部链接或 DDE；email 本地部分也允许以 =、+、- 开头，同样会进入 Email 列。
- 建议：在 csvField 里对 /^[=+\-@\t\r]/ 开头的值加单引号前缀（再按需 quote），并同样处理 email；所有 CSV 导出统一走这个函数。服务端同时收紧 p_source：只接受 siteConfig.subscriberSources 的已知值，或匹配 /^[a-z0-9_-]{1,80}$/，未知值存 welcome_popup。加测试：source 为 =cmd|' /C calc'!A0 时导出单元格以 '= 开头，Excel 不把它当公式。

#### [P2] 联系表单限流是 check-then-send，并发请求可绕过 30/小时与 2/天限制

- 位置：`apps/onesilkribbon/app/api/contact/route.js:68-79`
- 类别：race-condition · 验证：CONFIRMED
- 影响：计数查询和真正发信之间没有原子占位；多个并发 POST 会同时读到 0，全部通过检查，然后各自发送站主邮件和自动回复。email_log 又只在 Resend 成功后才写入，窗口更大。攻击者可用几十个并行请求突破 ENQUIRIES_PER_HOUR=30、AUTOREPLIES_PER_HOUR=20、AUTOREPLIES_PER_ADDRESS_PER_DAY=2，向站主灌垃圾邮件，或借店铺域名向任意地址发自动回复。
- 建议：按现有配置拆分并发断言：全站留言 30/h、自动回复 20/h、同地址自动回复 2/24h。若 RPC 统一拦截整个请求，同地址 8 个并发应放行 2 个；若要验证仅 1 个通过，先把该地址计数预置到 2/24h 上限减 1。

#### [P2] 订单邮件金额丢失两位小数，且无折扣时也显示 −£0

- 位置：`apps/onesilkribbon/lib/email.js:157-160`
- 类别：money-math · 验证：CONFIRMED
- 影响：orders 的 numeric 经 jsonb/PostgREST 序列化成 JSON number，supabase-js 解析后 45.00 变成 45、12.50 变成 12.5、0.00 变成 0（已用 PGlite 的 to_jsonb 与 JSON.parse 验证）。邮件直接插值，导致小计、运费、总额显示 £45、£12.5；sendOwnerNotification 的主题 New Order £${totals.total} 同样丢小数。orderMailDetails 始终传入 discount（0 也会渲染），所以每封确认邮件都出现 Discount −£0。商品行用 penceToGBP 显示 £12.50，同一封邮件格式不一致。
- 建议：在 lib/email.js 增加 const money = v => { try { return penceToGBP(gbpToPence(v)) } catch { return '0.00' } }（gbpToPence/penceToGBP 从 lib/pricing 导入），Subtotal、Discount、Shipping、Total 和 sendOwnerNotification 的主题全部用 money()；discount 只在 gbpToPence(discount) > 0 时渲染（相应修改 tests/content-security.test.cjs 中 including zero 的断言）。边界：null/undefined/非法值返回 0.00，number 与 string 都接受；shipping 为 0 且 freeShipping=false 时显示 £0.00 而不是 £。

#### [P2] 订阅者 CSV 把已退订联系人导出为 Pending，可能被再次群发

- 位置：`apps/onesilkribbon/admin/pages/customers/CustomersPage.jsx:327-329`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：退订路径（app/api/unsubscribe/route.js 第 59 行、admin/api/subscribers.js 第 67 行）都会把 verified 设为 false，但 CSV 的 Status 只看 verified，所以所有 status='unsubscribed' 的联系人在导出里显示为 Pending，与界面 SubscriberStatus 的「已退订」不一致。订阅者列表的主要用途就是导出名单；店主若把该 CSV 导入外部邮件工具，可能把已退订的人当成待验证联系人再次发送，造成营销合规风险。
- 建议：把 329 行改成 r.status === 'unsubscribed' ? 'Unsubscribed' : r.verified ? 'Verified' : 'Pending'，并额外导出 r.status 原始值或在同一函数里复用 SubscriberStatus 的判断；加测试：status='unsubscribed' 且 verified=false 的行必须导出 Unsubscribed，不得出现 Pending。

#### [P2] 发送前只检查退订状态，没有退信/投诉抑制与 Resend 事件回调

- 位置：`apps/onesilkribbon/app/api/admin/send-email/route.js:98-105`
- 类别：deliverability · 验证：CONFIRMED
- 影响：手工群发的抑制判断只有 subscribers.status='unsubscribed'；仓库里没有 Resend webhook route（现有 webhook 只有 Stripe/PayPal），email_log 也只有 sent/failed，bounced/complained 只能由管理员在 EmailDeliveryStatus 里逐封点按钮查询。硬退信或已投诉的地址仍会留在名单中，继续接收营销邮件和订阅验证邮件，持续损害发件域名信誉；这些事件也不参与保留期/删除策略。
- 建议：新增 app/api/resend/webhook/route.js，用 RESEND_WEBHOOK_SECRET 按 Resend/Svix 签名验签；对 email.bounced/email.complained 按 provider_id 更新 email_log，并 upsert email_suppressions(email, reason, provider_event_id unique, created_at)，email 统一 normalizeEmail。POST /api/admin/send-email 发送前查该表：营销邮件命中返回 409；带 orderNumber 的订单邮件给出明确警告或允许人工覆盖；POST /api/subscribe 发验证信前跳过 suppressed。事件处理按 event id 幂等，避免 webhook 重放重复写。

#### [P2] 邮件日志与订阅限流表没有保留期清理，收件人地址和主题无限期留存

- 位置：`apps/onesilkribbon/supabase/migrations/2026-09-02-email-log.sql:8-18`
- 类别：privacy · 验证：CONFIRMED
- 影响：email_log 永久保存 to_email、subject、error；subscription_email_attempts/requests 也永久保存地址、验证 token 和发送时间（attempts 只用于 1 小时/24 小时窗口）。仓库没有 purge/cron/删除接口；SUBSCRIPTION-SAFETY.md 明确写着保留任务是刻意延后。结果是 GDPR 存储限制只能靠管理员逐个删除客户来触发，备份中也会保留这些地址；营销主题里可能含姓名等个人信息。
- 建议：新增迁移并调度每日任务（pg_cron 或后台维护接口）：delete from subscription_email_attempts where created_at < now() - interval '48 hours'；delete from subscription_email_requests where created_at < now() - interval '30 days' and (sent_at is not null or token_expires_at < now())；update email_log set subject=null, error=null where created_at < now() - interval '12 months'（或按政策删除，保留 kind/status/order_number 做统计）。把保留期写进隐私政策；admin_erase_customer_data 仍按邮箱即时清理。保留月数是建议值，需店主/合规确认。

#### [P3] 邮件类型映射缺少 subscription_verification 和 welcome_coupon，后台无法筛选和识别

- 位置：`apps/onesilkribbon/admin/lib/email-kinds.js:1-5`
- 类别：maintainability · 验证：CONFIRMED
- 影响：sendEmail 实际写入 kind='subscription_verification'（app/api/subscribe/route.js 第 45 行）和 kind='welcome_coupon'（app/api/verify-email/route.js 第 46 行），但 EMAIL_KIND 没有这两项。EmailLogTab 的「全部类型」下拉和 kindLabel、订单详情时间线都会回退成原始英文 key；管理员不能按这两类筛选，排查订阅验证或欢迎券发送失败时只能翻全部记录。
- 建议：在 EMAIL_KIND 增加 subscription_verification: '订阅验证邮件'、welcome_coupon: '欢迎优惠券'（以及 other: '其他'）。加一个测试或脚本扫描代码里所有 kind: '...' 字面量，断言它们都能在 EMAIL_KIND 找到；不要只靠人工维护。

#### [P3] 邮件模板硬编码生产域名，预览/测试环境链接指向错误站点

- 位置：`apps/onesilkribbon/lib/email.js:116-125`
- 类别：maintainability · 验证：CONFIRMED
- 影响：admin/site-config.js 明确注释预览/测试环境用 NEXT_PUBLIC_SITE_URL 避免邮件和链接指到生产，但订单确认的 track-order/admin 链接（第 174、217 行）、邮件 layout 的站点/privacy/terms、contact 自动回复、欢迎券的 Shop Now（app/api/verify-email/route.js 第 32 行）都硬编码 https://onesilkribbon.com。预览环境发出的测试邮件会把管理员和客户带到生产；同时 subscribe 的验证链接又直接拼 process.env.NEXT_PUBLIC_SITE_URL（app/api/subscribe/route.js 第 24 行），未配置时生成 undefined/api/verify-email。
- 建议：抽一个 siteBase()（优先 siteConfig.siteUrl / NEXT_PUBLIC_SITE_URL，回退 https://onesilkribbon.com，去掉尾斜杠），lib/email.js 的 layout、track/admin 链接、verify-email 的 Shop Now、contact 自动回复、subscribe 的验证 URL 全部用它。邮件测试设置 NEXT_PUBLIC_SITE_URL=https://preview.example，断言所有 href 都是 preview 域名且没有 undefined。

#### [P3] 联系表单触发自动回复限流时把客户邮箱写入服务端日志

- 位置：`apps/onesilkribbon/app/api/contact/route.js:146`
- 类别：privacy · 验证：CONFIRMED
- 影响：达到 AUTOREPLIES_PER_HOUR 或每地址每日上限时，console.error 附带 { email }。邮箱因此进入 Vercel/Sentry/服务器日志，脱离 email_log 的按客户删除和保留期管理，也无法被管理员按客户清除；攻击者可故意触发限流把任意地址写进日志。app/api/subscribe/route.js 已明确避免记录地址，这里的行为不一致。
- 建议：只记录限流作用域和结果，例如 console.error('[contact] 自动回复已达频率上限，本次跳过', { scope: 'autoreply', limited: true })，或使用 admin/lib/audit.js 的 auditEmail(email) 写 16 位哈希。不要记录原始地址、主题或正文；需要关联时使用 request id 或哈希。

#### [P3] 邮件附件只校验扩展名，不校验真实文件类型或恶意内容

- 位置：`apps/onesilkribbon/admin/lib/email-attachments.js:24-25`
- 类别：security · 验证：CONFIRMED
- 影响：允许 .pdf/.jpg/.jpeg/.png/.gif/.webp/.docx/.xlsx/.txt/.csv，但校验只看 name 的后缀。把 .exe/.html/.svg/.js 改名成 .pdf 或 .txt 就能通过；大小、文件名控制字符、路径穿越、私有 bucket 都已处理，但没有 MIME/魔数校验或病毒扫描。管理员账号被钓鱼或滥用时，可从店铺域名向客户发送可执行或 HTML 附件。
- 建议：在服务端 validateEmailAttachmentDetails 或读取文件缓冲区后做签名/魔数校验：PDF 检查 %PDF-，PNG/JPEG/GIF/WebP 检查各自头，DOCX/XLSX 检查 PK\x03\x04 且包含 [Content_Types].xml；.txt/.csv 检查是否含 MZ、<script、<html 等可执行/HTML 特征，命中返回 400。拒绝 SVG/HTML/JS，即使扩展名在白名单内；可再接入 ClamAV 或第三方扫描。文本类无法完全签名，保留扩展名加内容扫描。

#### [P3] 客户删除会把 owner_notification 等内部邮件日志也改写成 deleted-customer@invalid

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-06-pii-erasure-and-order-closing.sql:103-107`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：anonymize_customer_payment_evidence(v_numbers) 按 order_number 更新 email_log；同一订单的 owner_notification（发给 song@onesilkribbon.com）和 dispute_alert 也带 order_number，会被改成 to_email='deleted-customer@invalid' 并清空 subject/error。删除客户后，后台订单时间线会错误显示「新订单通知」发给了已删除客户，丢失店主已收到通知的审计证据；客户本身的邮件日志本可以由 admin_erase_customer_data 第 8 步按 to_email 清理。
- 建议：把这次更新限制为收件人就是该客户的记录，例如 update email_log set ... where order_number = v_number and lower(to_email) = (select lower(customer_email) from orders where order_number = v_number)，或显式排除 kind in ('owner_notification','dispute_alert')。联系表单等没有 order_number 的行继续由 admin_erase_customer_data 按 to_email 清。加测试：擦除后 owner_notification 行仍保留 song@onesilkribbon.com 地址和 subject。

<details><summary>本维度未能覆盖/存疑</summary>

- 部分文件只读了局部，未逐行覆盖：apps/onesilkribbon/admin/api/orders.js、app/api/stripe/webhook/route.js、lib/paypal-payment.js、supabase/schema.sql、app/api/admin/payment-recovery/route.js、admin/pages/orders/OrderDetail.jsx、tests/inventory-coupons.test.cjs；相关上下文可能影响周边结论。
- 未联网验证 Resend 的真实行为：相同 Idempotency-Key 在不同 payload/失败响应下的语义、附件总大小上限、bounce/complaint webhook 事件字段与 Svix 验签细节；相关 finding 已标 medium。
- 未在真实生产库执行查询：欢迎券 23505 是用 PGlite + 真实迁移函数复现的，但生产 welcome_coupon_claims 现有行数、受影响的退订用户数量未知；owners 也需确认是否接受每个邮箱只发一次欢迎券的策略。
- 未做真实发信与邮件客户端渲染测试（Outlook/Gmail 对 flex 布局、附件、List-Unsubscribe 一键退订的实际表现）；未使用真实 Resend key。
- GET /api/verify-email 会在邮件安全扫描器预取链接时完成验证并触发欢迎券邮件，使 verified 不严格代表人工点击；没有列为 finding，因为对用户无直接损害且是否改为确认页 POST 属产品/合规取舍。
- 附件只做了扩展名/大小/路径/私有 bucket 检查，真实 MIME/病毒扫描未实现（finding 已列出）；基础设施是否另有扫描无法从仓库确认。
- email_log / subscription_email_attempts / subscription_email_requests 的保留期在 SUBSCRIPTION-SAFETY.md 中被明确标注为刻意延后；finding 中的 12 个月/48 小时/30 天是建议值，需店主与合规确认。
- 未核验生产 Storage bucket admin-email-attachments 是否存在、是否 public:false、RLS 和生命周期规则；代码中的 ensurePrivateBucket 只是运行时检查。
- Next.js 16 只按 AGENTS.md 查了 Route Handlers 缓存（默认不缓存）和 redirect 的相关文档；未通读全部 breaking changes，涉及 Next 行为的结论仅限已查章节。
- 前端联系表单、订阅弹窗、退订页的客户端防重、错误提示和可访问性未逐行审查；本轮主要覆盖服务端邮件链路与后台邮件 UI。

</details>

### platform-security · 平台安全与构建配置

#### [P2] 订阅者 CSV 导出存在公式注入（CSV injection），公开订阅接口可直接投毒管理员 Excel

- 位置：`apps/onesilkribbon/admin/pages/customers/CustomersPage.jsx:275-278`
- 类别：security · 验证：CONFIRMED
- 影响：csvField 只处理逗号、引号、换行，不中和以 = + - @ 或制表符开头的单元格；第 292 行 sourceLabel 对未识别的 source 原样返回 v，第 329 行直接把 email/source 写入 CSV。/api/subscribe 会把请求体里的 source 原样存进 subscribers.source（app/api/subscribe/route.js:74，最多 80 字符），邮箱正则也允许本地部分以 = 或 + 开头。匿名攻击者无需验证邮箱即可插入一行 pending 订阅，管理员导出 CSV 并用 Excel 打开时，攻击者控制的单元格会被当作公式执行（DDE/外链/数据外泄），威胁管理员电脑。
- 建议：在 admin/pages/customers/CustomersPage.jsx 的 csvField 中先中和再转义：let str = String(value ?? '').replace(/[\u0000-\u001f]/g,' '); if (/^[=+\-@\t\r]/.test(str)) str = "'" + str; 然后再做原有引号转义。另把 /api/subscribe 的 source 限制为白名单（当前前端只会传 welcome_popup 等固定值），未知值统一落库为 unknown。

#### [P2] Supabase 会话 Cookie 未设置 Secure，库默认 HttpOnly=false

- 位置：`packages/core/lib/supabase-browser.js:4-8`
- 类别：security · 验证：CONFIRMED
- 影响：@supabase/ssr 0.5.2 的默认 cookie 选项是 { path:'/', sameSite:'lax', httpOnly:false, maxAge:400天 }，不含 secure；admin/middleware.js:32-46、admin/auth.js:32-43、app/api/auth/callback/route.js:28-43 的 createServerClient 也都没有传 cookieOptions。于是生产环境的 sb-*-auth-token 在 HTTPS 页面写入时没有 Secure 属性：在 HTTPS 建立前（首次访问、HSTS 状态被清除、或反向代理前的 HTTP 段）的明文请求会携带会话 JWT；HttpOnly=false 又意味着任何 XSS 可直接读取会话。
- 建议：在 createSupabaseBrowserClient()（packages/core/lib/supabase-browser.js）以及 admin/middleware.js、admin/auth.js、app/api/auth/callback/route.js 的 createServerClient 调用中统一传入 cookieOptions: { path: '/', sameSite: 'lax', secure: process.env.NODE_ENV === 'production' }。HttpOnly 因浏览器端 SDK 需要读 cookie 无法开启，必须用 CSP（见另一条 finding）与 XSS 修复补偿；同时在反向代理层强制 HTTP→HTTPS，并确认 HSTS preload 已正式提交。

#### [P2] tracking / search / coupon 公开接口没有任何速率限制，可放大数据库与付费物流 API 调用

- 位置：`apps/onesilkribbon/app/api/tracking/route.js:80-88`
- 类别：rate-limiting · 验证：CONFIRMED
- 影响：每次 POST 至少执行一次 orders 查询；命中订单后还会调用 AfterShip（8 秒超时，消耗付费配额）、写 tracking_events 并可能更新订单状态。app/api/search/route.js:22-29 每个请求并发 3-9 条 ilike 模糊查询；app/api/coupon/route.js:3-13 每次执行完整权威定价查询，并且可用于无限枚举优惠码（无效返回 400，有效返回 discountAmount）。匿名脚本可低成本耗尽 Supabase 连接与 AfterShip 配额，也能持续试探优惠码。
- 建议：增加统一限流：可复用 supabase/migrations/2026-10-14-subscription-safety.sql 里 subscription_email_attempts + pg_advisory_xact_lock 的 SQL 计数模式，或使用 Upstash Ratelimit。建议 /api/tracking 5 次/分/IP、/api/search 30 次/分/IP、/api/coupon 20 次/分/IP，超限返回 429 + Retry-After。IP 只从受信反代头读取（Vercel 的 x-vercel-forwarded-for、Cloudflare 的 cf-connecting-ip），不要直接信任客户端 x-forwarded-for。search 对同一 q 加 60 秒短缓存，tracking 对同一 order 60 秒内复用最近一次 carrier 响应。

#### [P2] Next 16 Proxy 全路径缓冲请求体，公开接口在解析前没有大小上限

- 位置：`apps/onesilkribbon/proxy.js:19-21`
- 类别：performance · 验证：CONFIRMED
- 影响：Next 16 文档（node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/proxyClientMaxBodySize.md）说明：使用 Proxy 时 Next 会在内存中复制并缓冲请求体，默认上限 10MB。当前 matcher 覆盖除两个 _next 前缀外的所有路径，而 /api/contact、/api/subscribe、/api/coupon、/api/tracking 都在 await req.json() 之后才校验长度；/api/admin/media 的 4MB 检查也发生在 await req.formData() 之后（admin/api/media.js:79-93）。在自托管/VPS 部署（代码保留 SUPABASE_INTERNAL_URL 与 public-origin 的 VPS 处理）没有 Vercel 4.5MB 请求上限时，匿名并发大 body 请求会放大内存与 JSON 解析 CPU。
- 建议：在 next.config.js 增加 experimental: { proxyClientMaxBodySize: '6mb' }（4MB 图片 + multipart 开销，留余量）。在 tracking/contact/subscribe/coupon 的 handler 开头检查 req.headers.get('content-length')，超过 64KB 直接 413；chunked 无长度时依赖上面的 6MB 缓冲上限。media POST 同样先看 content-length 再调用 formData()。

#### [P3] 管理员授权只比对邮箱字符串，未校验邮箱确认状态或服务端角色

- 位置：`apps/onesilkribbon/admin/auth.js:10-13`
- 类别：authorization · 验证：UNCERTAIN（admin/auth.js:10-13 与 admin/middleware.js:50 确实只做邮箱字符串比对，没有角色或邮箱确认状态校验；但抢占管理员邮箱的前提是 Supabase 关闭 Confirm email 且该邮箱尚未注册，仓库没有 Supabase 项目配置，站内还存在 /auth/confirm 确认流程，无法从代码严格推断可接管，属于依赖外部配置的纵深防御问题。）
- 影响：admin/middleware.js:50 与 verifyAdmin 慢路径都只把 user.email 交给这个函数。若 Supabase 项目关闭了 Confirm email，公开注册页（app/login/page.jsx:84-88）允许任何人用 ADMIN_EMAILS 里尚未注册的邮箱（例如新加的员工邮箱）抢先注册并立刻获得有效会话，从而通过全部 /api/admin/* 鉴权；即使开启确认，也没有服务端角色这一层，任何邮箱确认或账号恢复流程的失误都会直接升级为后台权限。
- 建议：把 isAdminEmail(email) 改为接收 user 对象并检查 user.email_confirmed_at || user.confirmed_at；更稳妥的做法是在 Supabase app_metadata.role === 'admin'（只能服务端设置）上建管理员角色，middleware 与 verifyAdmin 同时校验，ADMIN_EMAILS 只作过渡白名单。另对 ADMIN_EMAILS 中的邮箱禁止公开 signUp（或预创建用户）。

#### [P3] 全站缺少 Content-Security-Policy，内联脚本与潜在 HTML 注入面无最终防线

- 位置：`apps/onesilkribbon/next.config.js:27-45`
- 类别：security · 验证：CONFIRMED
- 影响：当前只有 X-Frame-Options、nosniff、HSTS 等头，没有任何脚本来源限制。任何遗漏或新增的服务端 HTML 注入（商品 description 的 sanitize-html 白名单若被放宽、FAQ JSON-LD 接入自由文本等）都会以站点源执行任意 JS；而 @supabase/ssr 0.5.2 的会话 cookie 默认 HttpOnly=false，脚本可直接读取管理员/客户会话，等于绕过全部后台鉴权。
- 建议：按 Next 16 CSP 指南在 proxy.js 每请求生成 nonce，把 Content-Security-Policy（先 Report-Only）同时写入请求头与 response.headers；Next 会自动给框架内联脚本加 nonce，自己的 JSON-LD <script> 从请求头取 nonce 手动加。next.config.js 的静态 headers 无法承载每请求 nonce，不要按原建议写 nonce 占位符。

#### [P3] 联系表单只有全站级配额，单个客户端即可让真实客户 1 小时内无法提交

- 位置：`apps/onesilkribbon/app/api/contact/route.js:12-14`
- 类别：rate-limiting · 验证：CONFIRMED
- 影响：计数只按 kind（全站），没有按 IP 或提交者维度。攻击者一个脚本在一分钟内提交 30 次，随后一小时内所有真实客户都会收到 429 并被告知改用邮箱，直接切断店铺主要咨询入口；429 还会明确告诉攻击者何时已打满，可持续维持封锁。
- 建议：增加按 IP 的桶（例如 5 次/10 分钟/IP，只信反代提供的 IP 头）和按邮箱的桶（3 次/24h/邮箱，可复用 autoreply 计数）。全站 30/h 保留为最终兜底并适当提高（如 100/h）。蜜罐命中仍直接返回成功且不计入任何桶。

#### [P3] FAQ JSON-LD 使用裸 JSON.stringify，绕过项目已有的 safeJsonLd

- 位置：`apps/onesilkribbon/app/faq/page.jsx:36-39`
- 类别：html-injection · 验证：CONFIRMED
- 影响：当前 jsonLd 的问答文本来自静态常量与格式化后的运费数字，暂不可注入；但同项目的商品/系列 JSON-LD 都用了 safeJsonLd（lib/safe-json-ld.js 会把 < 转成 <）。FAQ 一旦接入后台自由文本（可编辑 FAQ、店铺公告）或翻译字典，字符串里的 </script><script>... 会立即逃逸成存储型 XSS。app/layout.jsx:106-109 也存在同样的裸 JSON.stringify 写法（当前为纯静态）。
- 建议：将 app/faq/page.jsx:38 改为 dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}（import { safeJsonLd } from '@/lib/safe-json-ld'）；app/layout.jsx:108 同样改用 safeJsonLd，防止未来把静态对象替换为动态数据时漏掉转义。

#### [P3] 媒体删除的引用检查与存储删除不是原子操作，且先删文件后删数据库

- 位置：`apps/onesilkribbon/admin/api/media.js:213-215`
- 类别：race-condition · 验证：CONFIRMED
- 影响：第 200 行的引用检查与第 213 行的 storage.remove 之间没有任何锁：商品保存（admin_save_product RPC）可以在两步之间把这张图写进商品/SKU/文章，文件随后被删，前台立刻裂图。若第 215 行数据库删除失败，记录会指向已不存在的文件，且无法再从后台清理。多标签页同时编辑时这是可复现的竞争窗口。
- 建议：把删除收进 SQL RPC：先删 media 行，在同一事务内用 pg_advisory_xact_lock(hashtext(url)) 校验无引用，提交成功后再删 storage（失败只记日志重试）；保存商品/文章/SKU 的 RPC 也必须对每个引用的 media URL 获取同一把 advisory lock 后再写入，或改用 media 引用连接表 + FK/触发器，否则锁只能串行化删除、挡不住保存。

#### [P3] Next 16 Proxy 默认 Node runtime，Sentry edge 的 0 采样配置失效，且 matcher 让静态资源也经过 Proxy

- 位置：`apps/onesilkribbon/sentry.edge.config.js:15-19`
- 类别：performance · 验证：CONFIRMED
- 影响：Next 16 文档（node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md，v16.0.0 变更）明确 Proxy 默认使用 Node.js runtime，instrumentation.js 会加载 sentry.server.config.js（tracesSampleRate: 0.1）而不是 edge 配置，因此这里的 0 采样不会作用到 Proxy。Proxy 的 matcher 又只排除了 _next/static 与 _next/image，/images/*、/storage/*、favicon、robots 等每次请求都会进入 Proxy 并被 Sentry 自动包装，Sentry 配额与函数调用成本被放大。
- 建议：确认线上实际 runtime 后删除无效的 sentry.edge.config.js 或更新注释；在 sentry.server.config.js 用 tracesSampler 对 samplingContext.transactionContext.name 形如 middleware * 的事务返回 0（保留页面/API 的 0.1 采样）。同时把 proxy.js 的 matcher 收窄为 ['/((?!_next/static|_next/image|images/|storage/|favicon.ico|robots.txt|sitemap.xml).*)']——这些前缀下没有调用 verifyAdmin 的 route handler，删头防线不受影响；收窄后用 scripts/verify-framework.cjs 里的伪造头测试回归。

#### [P3] ESLint 脚本未覆盖 packages/core 安全工具模块

- 位置：`apps/onesilkribbon/package.json:13`
- 类别：build-config · 验证：CONFIRMED
- 影响：safe-next.js（开放重定向防护）、api-error.js（错误信息脱敏）、escape-html.js、supabase.js（service role）这些安全敏感模块位于仓库根 packages/core/lib，不在 lint 目标里；CI 的 npm run lint -w apps/onesilkribbon 因此永远不会检查它们，ESLint 规则升级（react-hooks 新规则、no-eval 等）也覆盖不到。
- 建议：给 packages/core 建自己的 eslint.config.mjs 与 lint script，并在根 npm run lint 中与 app lint 串行执行；若要从 app 目录统一 lint，必须显式加 --config <app>/eslint.config.mjs（ESLint 10 会从被 lint 文件所在目录向上查找配置，找不到会直接报错）。

<details><summary>本维度未能覆盖/存疑</summary>

- 任务清单中的 apps/onesilkribbon/packages/core/lib/{api-error,escape-html,safe-next}.js 并不存在；实际文件位于仓库根 packages/core/lib/，已按实际路径完整审阅。
- 无法读取 Supabase 项目端配置（Confirm email 开关、Storage bucket public 策略、RLS 策略、ADMIN_EMAILS 实际值），因此“管理员授权只比对邮箱”这一条的可利用性取决于这些外部配置；若所有管理员邮箱都已在 Supabase 注册且开启邮箱确认，则当前不可利用，仅属加固缺口。
- 无法确认生产实际托管形态：DEPLOY.md 指向 Vercel，但代码保留 SUPABASE_INTERNAL_URL 与 public-origin 的 VPS/反代处理逻辑。该不确定性影响“会话 Cookie 缺 Secure”和“Proxy 10MB 请求体缓冲”两条的实际暴露面。
- 未验证 onesilkribbon.com 是否已正式加入浏览器 HSTS preload 列表；若已加入，缺 Secure 的残余风险会显著降低，但首次访问与用户清除 HSTS 状态时仍存在。
- 以下文件只读取了与安全相关的区段，未逐行完整审阅，区段之外的业务逻辑不作结论：apps/onesilkribbon/admin/pages/customers/CustomersPage.jsx（CSV 导出区段 265-344）、apps/onesilkribbon/admin/pages/products/ProductsPage.jsx（搜索/会话存储区段）、apps/onesilkribbon/app/collections/[slug]/[productSlug]/page.jsx（JSON-LD 与描述净化区段）、apps/onesilkribbon/app/api/stripe/webhook/route.js 与 apps/onesilkribbon/app/api/paypal/webhook/route.js（仅签名验证与金额校验区段）、apps/onesilkribbon/app/api/paypal/create-order/route.js（前 140 行）。
- 本次为静态审查，未启动应用或发起真实请求；并发、限流、Proxy 运行时等结论均基于代码路径与 Next.js 16.4.6 内置文档。npm audit --omit=dev 当前报告生产依赖 0 个漏洞。
- 商品编辑的业务校验（admin_save_product 等 SQL RPC）、支付金额计算、库存一致性、数据库 RLS 策略属于其他审查维度；本报告只覆盖其安全边界（鉴权、上传 MIME/魔数/大小、HTML 净化、CSV 导出）。

</details>

### shared-libs · 共享库、工具函数与 Core 包

#### [P2] 市场配置 JSON 损坏会让公开运费接口 500，结账无法获取运费

- 位置：`apps/onesilkribbon/lib/markets.js:33-37`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：settings 表 value 是 text，任何手工 SQL、迁移或部分写入造成的非法 JSON、'null'、缺字段规则（例如 {mode:'closed'}）都会在这里抛出。readShippingSettings（apps/onesilkribbon/lib/read-shipping-settings.js:10）在带 country 的请求里直接调用 marketDocument，而 /api/settings 路由没有 try/catch：所有 ?country= 运费查询返回 500，结账页 fetchShippingSettings 失败后无法继续付款；/api/markets 变为 503，FAQ 页（app/faq/page.jsx:18 另写了一遍 JSON.parse）同样 500。readFx 对损坏 FX 已做降级，market 文档没有同等保护。
- 建议：在 marketDocument 内 try/catch：JSON.parse 失败或 validMarkets 为 false 时上报 console.error/Sentry，并返回 { revision: null, model: emptyMarkets }（或抛带 code 的受控错误，让 readShippingSettings 捕获后只用基础运费）；同时把 app/faq/page.jsx 第 18 行改为调用 marketDocument 取 model.rules；补一条 corrupted store_markets_v1 的单测断言 /api/settings 仍返回基础运费。

#### [P2] 前台搜索只反向映射 2 个供应商词，搜展示名 Classic Red/Buttonhole 可能零结果

- 位置：`apps/onesilkribbon/lib/storefront-copy.js:6-11`
- 类别：ux · 验证：CONFIRMED
- 影响：展示层由 storefrontCopy 把供应商写法改写成顾客文案，但搜索端 app/api/search/route.js:8 只反向展开 crepe→crêpe 和 vivid blossoms→Chazi Yanhong 两种；顾客按页面看到的 'Classic Red'、'Buttonhole' 搜索时，ILike 只匹配展示词，数据库里名为 'China Red'、'Boutonnière' 的商品不会命中。后台 admin/pages/products/product-presentation.js 的 supplierSearchTerms 有完整双向映射，前台搜索却是另一套口径。
- 建议：在 storefront-copy.js 里导出唯一的别名表（例如 SUPPLIER_ALIASES: [['China Red','Classic Red'],['Chazi Yanhong','Vivid Blossoms'],['Crêpe','Crepe'],['Boutonnière','Buttonhole']]）并提供 catalogueSearchSpellings(query) 双向展开；app/api/search/route.js 的 searchTerms 改用它，并补测试断言 searchTerms('Classic Red') 含 'China Red'、searchTerms('Buttonhole') 含 'Boutonnière'、searchTerms('Crepe') 含 'Crêpe'。

#### [P3] collections.js 声称唯一配置源，丝带导航却在 storefront-nav.js 另存一份，增改系列会漂移并可能 500

- 位置：`apps/onesilkribbon/lib/collections.js:1-3`
- 类别：maintainability · 验证：CONFIRMED
- 影响：lib/storefront-nav.js:8-30 的 RIBBON_HOUSES 自带 slug/label/href/note/blurb，与 collections.js 中的三个丝带系列重复维护；app/[lang]/collections/[slug]/page.jsx:17-18 先由 nav 派生的 indexedPaths 放行，再直接读 COLLECTION_META[slug].seoTitle/.desc，没有 notFound 保护。只按注释改 collections.js 时丝带 hub 不会更新；反过来先加 nav 而漏加 collections 时，本地化系列页会抛 TypeError 变成 500 而不是 404。
- 建议：在 COLLECTIONS 里标记丝带 hub 成员（如 hub: true 与顺序字段），由 COLLECTIONS 派生 RIBBON_HOUSES 的 slug/label/href，仅把展示性 note/blurb 留在 storefront-nav；app/[lang]/collections/[slug]/page.jsx 的 generateMetadata 改为 const meta = COLLECTION_META[slug]; if (!meta) notFound() 后再取字段；collection-config 测试增加 nav 与 COLLECTIONS 的双向一致性断言。

#### [P3] formatJournalDate 未固定 UTC 也未校验日期，月名会随服务器时区偏移并可能显示 Invalid Date

- 位置：`apps/onesilkribbon/lib/journal-text.js:1-4`
- 类别：seo · 验证：CONFIRMED
- 影响：app/journal/page.jsx:54、app/journal/[slug]/page.jsx:159、app/HomeClient.jsx:298 直接渲染该结果。时间戳在月初月末附近（如 2026-11-01T00:30:00Z）会按服务器时区落到上个月；同一仓库的 components/journal/HalloweenArticle.jsx:37 已有正确写法：先 Number.isFinite(date.getTime()) 校验并显式传 timeZone:'UTC'，两处口径不一致。CMS 时间非法时页面会显示字面 'Invalid Date'。
- 建议：代码改为先校验 Number.isFinite(date.getTime()) 并在 toLocaleDateString 显式传 timeZone:'UTC'；测试请用跨月边界的 '2026-11-30T20:00:00.000Z' 期望 November 2026——建议里的 '2026-11-01T00:30:00.000Z' 在 UTC+8 下不修复也会显示 November，抓不到回归。

#### [P3] journalInlineParts/journalTextBlocks 把 null 渲染成文本 'null'

- 位置：`apps/onesilkribbon/lib/journal-text.js:17`
- 类别：validation · 验证：CONFIRMED
- 影响：默认参数只覆盖 undefined：journalInlineParts(null) 返回 [{text:'null'}]，journalTextBlocks（同文件第 31 行 String(value).replace(...)）会生成 {type:'paragraph', text:'null'}。当前调用方大多用 section.body || '' / post.intro && 做了保护，但任何新增调用或 CMS 字段为 null 时，文章/首页会显示字面 'null' 而不是空段。
- 建议：两处统一改成 const text = String(value ?? '')（journalTextBlocks 同样 String(value ?? '')）；补 null/undefined 单测，断言返回 []（空数组）而不是包含 'null' 的块。

#### [P3] 旧商品网址映射读取吞掉数据库错误，改版后旧链接会静默 404 且无告警

- 位置：`packages/core/lib/product-redirects.js:4-12`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：查询 error 被完全忽略，JSON 损坏或值不是对象时也返回 {}；findRenamedProduct 随后返回 null。products 表正常但 settings 读失败/映射损坏时，/collections/<old-slug>/<slug> 与 /products/<old-slug> 会静默 404，丢失应有的 301 与 SEO 权重，且 console/Sentry 没有任何记录，运维无法发现重定向失效。
- 建议：读取时检查 error 并 console.error/Sentry 上报；JSON.parse 失败同样上报并返回 {}；对解析结果要求非数组对象，且对 map[slug] 做 UUID 形状校验（/^[0-9a-f-]{36}$/i）。如需区分“无映射”和“读取失败”，可返回 { map, error } 让调用方仅在 error 时降级并留痕。

#### [P3] subscribeEmail 返回的 already 字段服务端从不返回，'already subscribed' 分支永远不可达

- 位置：`packages/core/lib/client/subscribe.js:21-23`
- 类别：maintainability · 验证：CONFIRMED
- 影响：app/api/subscribe/route.js:81、86 只返回 {ok:true}，且注释明确“不暴露地址是否已验证”；因此 components/home/HomeInteractions.jsx:33 与 components/WelcomePopup.jsx:141 的 result.already 分支永远不会执行，'You're already subscribed' 文案不可达，也误导后续维护者以为服务端会下发该状态。
- 建议：只删除 subscribeEmail 返回值里的 already 字段以及 HomeInteractions.jsx:33、WelcomePopup.jsx:141 两处 result.already 三元分支；保留 WelcomePopup 的 'already' 步骤和文案，因为它同时服务 ?verified=already 邮件确认流程，整段删除会让该流程失效。

<details><summary>本维度未能覆盖/存疑</summary>

- 任务给出的路径 apps/onesilkribbon/packages/core/lib/*.js 在仓库中不存在；实际源码在仓库根 packages/core/lib/*，本次已按实际路径完整读取 api-error.js、escape-html.js、safe-next.js、product-redirects.js、client/subscribe.js。
- 为遵守只读要求未运行完整测试套件（避免生成 test-results 等写入）；结论来自逐行源码阅读、git 历史核对和针对性 node 只读探测（已用内存 mock 复现 marketDocument 对非法/缺字段 JSON 抛错、readShippingSettings 抛错）。
- 无法访问生产数据库，未能确认 products.name/description 中 'China Red'、'Boutonnière' 等供应商写法的实际分布；搜索反查 finding 的复现依赖这类数据存在（storefrontCopy 与后台 supplierSearchTerms 的存在说明很可能存在），故 confidence=medium。
- 未核对 PayPal 官方 dispute status 枚举（例如是否存在 'CANCELED' 拼写）及 Stripe due_by 极端越界值的 toISOString 行为；dispute-shapes.js 未发现其它可确证缺陷。
- 低置信或影响较小、未单列 findings 的观察：checkoutPostcodeError 对未知国家代码回退 GB 规则；GB postcode 正则不接受 GIR 0AA；homeCount/homeBg 字段无任何消费方；market-server FX 刷新失败只 console.warn 且丢弃 error（无 Sentry）；useShippingSettings 重试固定请求 /api/settings（GB 基础值）；lib/email.js skuDesc 未经过 storefrontCopy。
- 按任务要求未审查 .claude/worktrees、node_modules、.next、backups、output/outputs、public 静态资源；仅在 grep 时误扫到 .next 一次，未据此下结论。
- 范围内文件没有直接使用 Next.js Route Handler/metadata/cache/params 等行为 API（相关路由文件只作为消费方阅读），因此无需按 AGENTS.md 查阅 node_modules/next/dist/docs 才能下结论。

</details>

### content-pages · 内容页、Journal、政策与静态页面

#### [P1] Bespoke/Wholesale 表单提交失败时没有任何提示，用户会以为已发送

- 位置：`apps/onesilkribbon/app/bespoke/page.jsx:11-24, 89-106`
- 类别：validation · 验证：CONFIRMED
- 影响：API /api/contact 要求 message 非空并限制 name/email/subject/message 长度（route.js 约 60-68 行），但这里只检查 name/email；空留言或超长输入会返回 400，代码把 sent 设为 'error' 后页面没有任何错误文案（只有 sent==='done' 的分支），按钮恢复原状，用户无法知道提交失败。整页没有 <form>，回车不会提交，输入框也缺少 required、type=email、maxLength。
- 建议：按 app/contact/page.jsx 的写法改：用 <form onSubmit={handleSubmit}> 包裹，输入框加 required、email type、maxLength={100/254/5000} 和隐藏 website 蜜罐；新增 errorMsg 状态，在 sent==='error' 时渲染 role='alert' 文案，并把 data.error 显示给用户；提交失败后 focus 第一个无效字段；只有 data.success 为 true 才显示成功提示。

#### [P1] FAQ 把 cut-to-length 笼统列为不可退，与 Shipping & Returns 的固定目录长度可退政策冲突

- 位置：`apps/onesilkribbon/app/faq/faq-data.js:34`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：这段答案会让顾客理解为所有按长度裁剪的丝带（包括固定目录的 1/3/5 码规格）都不能退；而 app/shipping-returns/page.jsx 第 53 行明确写固定目录颜色、宽度、长度都可退，只有第 76-82 行所述标准目录之外特别要求的定制长度才排除。该矛盾可能导致错误拒绝退货、争议，并弱化法定的 14 天取消权说明。
- 建议：把答案改为：标准目录中的颜色、宽度和长度可退；只有按客户规格定制/个性化且事先明确排除的商品不可退，法定权利不受影响。更稳妥的是把退货摘要抽成共享常量或函数，让 faq-data.js 与 app/shipping-returns/page.jsx 共用，加测试断言两边对 cut-to-length/固定目录的措辞一致。

#### [P2] Journal 标准布局不解析空行分段和 [文字](链接)，同一 CMS 内容切换布局后显示不同

- 位置：`apps/onesilkribbon/app/journal/[slug]/page.jsx:183-186, 207-214`
- 类别：react-correctness · 验证：CONFIRMED
- 影响：JournalEditor 默认 layout 是 standard；标准页把 section.body 直接放进单个 <p>，HTML 会折叠换行，空行分段被连成一段，> 引用和 [文字](https://...) 按原文显示。HalloweenArticle 则用 journalTextBlocks/journalInlineParts 解析同样的数据。把文章从 autumn 切到 standard 会改变已发布内容的段落结构，编辑在 standard 模式按习惯写多段也会被压成一段。
- 建议：抽出共享的 JournalText 渲染组件（server/client 均可），对 intro、每个 section.body 和 closing 统一使用 journalTextBlocks + journalInlineParts；标准布局至少加 whiteSpace:'pre-line' 并解析链接；admin JournalEditor 的 standard 模式也显示与 autumn 相同的语法提示；补一个布局切换测试。

#### [P2] FAQ 忽略运费设置读取错误，并裸 JSON.parse 市场配置：失败时显示默认运费或整页 500

- 位置：`apps/onesilkribbon/app/faq/page.jsx:17-18`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：readShippingSettings 返回的 error 被丢弃；数据库读取失败时 settings={}，FAQ 继续展示硬编码默认值（£3.95、满 £45 免邮等），与真实后台设置和 app/shipping-returns/page.jsx（会抛错）矛盾。若 store_markets_v1 内容异常，JSON.parse(...).model.rules 会在渲染前抛出 TypeError，整页 500。
- 建议：改为 const { settings, error } = await readShippingSettings(...)；if (error) throw new Error('Unable to load delivery settings') 或渲染明确错误状态。市场配置改用 lib/markets.js 的 marketDocument(settings)/validMarkets 并包 try/catch；只有 key 不存在时才用空 rules，解析失败不要静默展示默认运费。补读取失败和损坏 JSON 的测试。

#### [P2] Bespoke 页的 No minimum 与 FAQ 的定制色 10 米起订量直接矛盾

- 位置：`apps/onesilkribbon/app/bespoke/page.jsx:26-31`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：FAQ 第 42 行写 Minimum order is typically 10 metres per colourway，本页却写 Bespoke Minimum/Wholesale Minimum 都是 No minimum。顾客按页面理解可以 1 米起订，实际沟通/报价按 10 米执行，造成预期与订单争议；两个页面都是对外承诺。
- 建议：把起订量抽到共享模块（例如 lib/bespoke.js 导出 BESPOKE_MINIMUM_M/WHOLESALE_MINIMUM_M），bespoke/page.jsx 与 faq/faq-data.js 引用同一值；确认实际政策后统一显示 10 m per colourway 或 No minimum；加测试断言两处文案一致。

#### [P2] 追踪页的预计送达 7–15 working days 与政策页/FAQ/条款的 5–14 days 不一致

- 位置：`apps/onesilkribbon/app/api/tracking/route.js:283-285`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：app/shipping-returns/page.jsx 第 41 行、app/faq/faq-data.js 第 14 行、app/terms/page.jsx 第 31 行都承诺 dispatch 后 5–14 天到达；tracking API 在没有 carrier ETA 时返回 7–15 working days（约 9–21 个自然日），订单追踪结果会显示不同且更长的窗口，顾客会认为政策前后不一。
- 建议：新增单一常量（如 lib/delivery.js 的 DELIVERY_ESTIMATE_TEXT/DAYS），tracking API、faq-data.js、shipping-returns/page.jsx、terms/page.jsx 全部引用；先确认承诺是自然日还是工作日，再统一 5–14 days / 7–15 working days 措辞；加测试断言四处完全相同。

#### [P2] Cookie Policy 写的是 Vercel Analytics，实际加载的是 Google Analytics 4

- 位置：`apps/onesilkribbon/app/cookies/page.jsx:31-35`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：components/Analytics.jsx 渲染的是 GoogleAnalytics，GA_ID 为 G-D48ERTWL0R（lib/storefront-analytics.js 第 5 行）；但 cookies 页把分析 cookie 提供方写成 Vercel Analytics，privacy 页也没有披露 Google/GA4。英国/欧盟访客看到的处理者信息错误，属于 PECR/UK GDPR 透明度问题，也可能影响同意记录的有效性。
- 建议：二选一：把 app/cookies/page.jsx 第 34 行改为 Google Analytics (GA4)，并在 privacy 的 Sharing Your Data 列出 Google LLC；或者把 Analytics.jsx 换成 Vercel Analytics 并保持策略一致。保留 consent gate，并加测试断言 policy 中出现的分析提供方与 Analytics.jsx 的 import 一致。

#### [P2] Cookie Policy 声称可随时通过横幅修改同意，但横幅只在首次访问出现且没有重新打开入口

- 位置：`apps/onesilkribbon/app/cookies/page.jsx:45`
- 类别：ux · 验证：CONFIRMED
- 影响：components/CookieBanner.jsx 只在 localStorage 没有 osr_cookie_consent 时显示（第 13 行）；点击 Accept/Decline 后 setVisible(false)，全站没有按钮清除该 key 或重新打开横幅，footer 的 Cookies 只是链接到政策文本。用户在同意后无法撤回或切换，与 cookies 页第 45 行的承诺不符，也不满足撤回同意应和给予同意一样容易的要求。
- 建议：在 Footer legal 区或政策页增加 Cookie settings 按钮，点击后触发自定义事件让 CookieBanner 重新显示（或在 /cookies 提供 essential only / analytics / all 三态选择）；保存时更新同一条 localStorage 并通知 Analytics；同步修改政策文案。加测试覆盖 accept → reopen → decline 流程。

#### [P2] 选择非英语后，英文内容页的 <html lang> 会被改成 fr/de/…，语言标注与实际内容不符

- 位置：`apps/onesilkribbon/components/Language.jsx:61-64`
- 类别：a11y · 验证：CONFIRMED
- 影响：只有 /、/collections/silk-ribbons 等 5 个 indexedPaths 有本地化版本；/about、/faq、/journal、/care-guide、/ribbon-guide、/bespoke、/shipping-returns、/terms 等正文仍是英文。LanguageProvider 只要 localStorage/浏览器语言是 fr 就把 document.documentElement.lang 设为 fr，导致读屏软件按法语发音、搜索引擎收到错误的语言信号；LanguageSelect 还会显示法语已选中。
- 建议：在 LanguageProvider 中区分有本地化内容的路由与普通页面：只有 useParams().lang 存在（或 path 在 indexedPaths）时才把 document lang 设为该语言；非本地化页面强制 en-GB，并且 choose() 不要在非 indexedPaths 上持久化语言（或跳转到对应的本地化首页/集合页）。如需本地化内容页，另建 [lang] 路由并提供 hreflang。加 /about + 已保存 fr 的单测。

#### [P2] 订单追踪结果直接显示物流内部状态码，未发货订单还会出现空分隔

- 位置：`apps/onesilkribbon/app/track-order/page.jsx:94-99`
- 类别：ux · 验证：CONFIRMED
- 影响：tracking API 的 status 可能是 AfterShip tag（InfoReceived、InTransit、OutForDelivery、AttemptFail 等）或小写 refunded/cancelled，页面直接输出 d.status，顾客会看到内部代码。未生成运单时 API 返回 carrier:null、trackingNumber:null，第 98 行仍渲染 {null} · {null}；退款/取消订单的 statusStep 还是 0，进度条看起来像订单刚下单。
- 建议：在页面维护 STATUS_LABELS（或让 API 返回 displayStatus）：InfoReceived→Label created、InTransit→In transit、OutForDelivery→Out for delivery、AttemptFail→Delivery attempt failed、refunded/cancelled→Refunded/Cancelled；只有 d.trackingNumber 存在时才渲染 carrier/trackingNumber 行；对 closed 状态隐藏进度条或显示终态说明；estimatedDelivery 为空/To be confirmed 时单独展示。

#### [P3] Shipping & Returns 服务端渲染的目的地列表包含已被市场规则关闭的国家

- 位置：`apps/onesilkribbon/app/shipping-returns/page.jsx:20-24, 34`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：checkout 与 FAQ 都按 store_markets_v1 的 rules 过滤 mode==='closed' 的国家（order-pricing/read-shipping-settings 会以 422 拒绝），但政策页的 fallback destinations 直接 CHECKOUT_COUNTRIES.map，把全部 20 个国家写进首屏 HTML。未加载 /api/markets、JS 失败或爬虫抓取时，页面会承诺配送到实际无法下单的国家。
- 建议：页面读取 store_markets_v1（或复用 readShippingSettings 的市场逻辑），计算 const available = CHECKOUT_COUNTRIES.filter(c => rules[c.code]?.mode !== 'closed')，把 available 同时用于 fallback 文案和传给 MarketDelivery。更新 tests/checkout-countries.test.cjs 的断言并增加关闭国家用例。

#### [P3] 条款页使用 hello@，追踪页使用 orders@，与站内实际客服邮箱 song@ 不一致

- 位置：`apps/onesilkribbon/app/terms/page.jsx:21`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：同一份条款第 37 行退货又用 song@；contact API、lib/email.js OWNER_EMAIL、admin/site-config.js ownerEmail、contact/faq/error 等页面全部使用 song@。hello@ 只出现在 terms/privacy/cookies，orders@ 只出现在 track-order（第 148 行）。若这两个地址没有转发，法务/数据权利/订单支持邮件会无人处理。
- 建议：在 lib 下新增纯数据模块（如 lib/contact.js）导出 OWNER_EMAIL/SUPPORT_EMAILS，admin/site-config.js 与 lib/email.js 从该模块引用，terms/privacy/cookies/track-order 也统一使用；不要把 admin/site-config 或含 Resend/服务端依赖的 lib/email.js 直接引入前台或客户端页面。先确认 hello@/orders@ 是否为真实别名，若不是则统一替换为 song@。

#### [P3] FAQ 分类标题使用 <p> 而非 heading，页面只有 h1，读屏无法按分类跳转

- 位置：`apps/onesilkribbon/app/faq/FAQContent.jsx:38`
- 类别：a11y · 验证：CONFIRMED
- 影响：FAQContent 的 13 组问答按 category 分组，但分类标签是 styled <p>（第 38 行），问题按钮之前也没有 h2/h3。屏幕阅读器用户的标题大纲只有 Frequently Asked Questions，无法快速跳到 Orders & Delivery、Products、Returns & Care 等分组。
- 建议：分类用 <h2>（保留现有样式或加 className），每个问题用 <h3><button aria-expanded...>…</button></h3> 的 disclosure 模式；确保 aria-controls 仍指向答案面板，并用 CSS 重置 h2/h3 的默认 margin/font。加一个 axe/heading outline 测试。

#### [P3] 护理指南声称适用于所有 One Silk Ribbon 产品，但目录还包括木制卷轴和胸针

- 位置：`apps/onesilkribbon/app/care-guide/page.jsx:60`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：COLLECTIONS 中 studio-tools 是木制卷轴，handcrafted-adornments 包含带金属别针的胸针。按页面指示手洗/低温熨烫这些非丝带商品会损坏木头或金属件，属于错误护理建议。
- 建议：把句子改为 These guidelines apply to our silk ribbons；对木制卷轴和胸针单独给出护理说明（干布擦拭、避免浸泡），或在产品页链接到各自的 care_instructions；加内容测试断言该页不出现 all products 的绝对表述。

#### [P3] About 页多个分组标题和卡片标题不是 heading，H2/H3 大纲不完整

- 位置：`apps/onesilkribbon/app/about/page.jsx:73, 126, 157`
- 类别：a11y · 验证：CONFIRMED
- 影响：Where it began 和 A World of Colour 是视觉标签 <p>，Weddings/Gifting/Making 卡片标题也是 <p>；页面只有部分 h2。读屏用户无法跳到这些区块，SEO 也缺少清晰的小节结构。
- 建议：把分组标签改为 <h2>（视觉样式不变），卡片标题改为 <h3>；care-guide 的步骤标题同理改为 <h3>；保留一个 h1，按 h2→h3 顺序组织。加 heading outline 测试（例如断言 About 页至少包含 5 个 h2 和 6 个 h3）。

<details><summary>本维度未能覆盖/存疑</summary>

- 没有读取生产 Supabase 数据：无法确认当前是否有 standard 布局的已发布文章包含空行/链接/引用、store_markets_v1 关闭了哪些国家、FAQ 的 1/3/5 码与 10 米卷描述是否与现有 SKU 完全一致。
- 没有运行应用或浏览器：MarketDelivery 在 client hydration 后的目的地更新、语言切换、CookieBanner 重开流程均由代码推断；建议在桌面/移动端各跑一次 /faq、/shipping-returns、/journal/<slug>、/track-order。
- 没有确认 hello@onesilkribbon.com 与 orders@onesilkribbon.com 是否真实存在或转发，因此邮箱 finding 的 confidence=medium；若为真实别名应更新 site-config 与测试。
- FAQ JSON-LD 仍使用裸 JSON.stringify（app/faq/page.jsx:38）；当前数据源不可注入，但与 journal/collection 使用 safeJsonLd 的约定不一致，建议后续统一并补 content-security 测试。
- lib/journal-text.js:3 的 formatJournalDate 未固定 timeZone，而 HalloweenArticle 使用 UTC；非 UTC 部署时月界日期可能显示成前一天/月。
- HalloweenArticle 的内部链接硬编码 https://onesilkribbon.com 并使用 <a>，预览环境会跳出本站且失去 Next 预取；目标 slug 在历史索引数据中存在，但产品下架/改 slug 时不会在构建期报错。
- app/sitemap.js 未列入 /terms、/privacy、/cookies；如果希望政策页参与搜索收录需补充，当前可能是有意排除。
- 未验证隐私政策中 Royal Mail、7 年数据保留、VAT Registered 等法务/运营陈述；也未审查 admin 商品编辑（用户特别提到），属于其他审查维度。
- 错误页和 404 已检查：没有堆栈泄露，404 提供返回首页与系列页导航；Footer 社交链接和 ICO 外链均带 rel。FAQ 页使用 force-dynamic 每次请求查询 Supabase，若追求 TTFB 可改为短 revalidate 并在 settings/markets 保存时 revalidatePath('/faq')，但需接受运费信息最多延迟一个周期。

</details>

### tests-tooling · 测试、CI、备份恢复与工程化

#### [P1] 生产 E2E 失败产物会把管理员密码和客户 PII 上传为 CI artifact

- 位置：`.github/workflows/ci.yml:111-119`
- 类别：security · 验证：CONFIRMED
- 影响：e2e-public 在 schedule/workflow_dispatch 时用生产 E2E_BASE_URL 和 E2E_ADMIN_* 登录后台。playwright.config.js 的 trace: 'on-first-retry' 会记录网络请求体（已在 playwright-core coreBundle 中确认 postData 会被写入 trace），admin-smoke.spec.js 先填密码再点登录，清空输入框不会删除已发出的 Supabase /auth/v1/token 请求；screenshot: 'only-on-failure' 还会截下 Workbench 最近订单中的 shipping_name/customer_email（Workbench.jsx:76）。失败时整个 playwright-report/test-results（含 trace.zip 和截图）上传并保留 7 天，任何有仓库读取权限的人都能下载，等于泄露管理员凭据与客户 PII。
- 建议：不要把生产管理员凭据交给自动上传产物的任务：登录型 smoke 改为在本地/临时 Supabase + 种子数据上运行（CI 用 next build/start，E2E_BASE_URL=http://127.0.0.1:3000），生产只跑匿名公开页并把 trace/screenshot 设为 off。若必须保留生产登录 smoke，为 admin 项目单独 test.use({ trace: 'off', screenshot: 'off' })，上传前删除 test-results 下的 trace.zip 和 png，并只上传脱敏后的 HTML 报告；同时用无客户数据权限的专用测试管理员。

#### [P1] 备份表清单漏掉面料分类与内部商品名等表，灾难恢复会静默丢数据

- 位置：`apps/onesilkribbon/scripts/backup-tables.mjs:3-37`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：schema.sql 与 migrations 里还有 admin_fabric_categories、admin_fabric_category_types、admin_fabric_category_overrides、product_internal_names、product_internal_name_access 五张表，TABLES 一个都没有。备份并恢复后，后台自建面料分类、自动归类规则、商品手动归类、内部中文名全部丢失，面料筛选会回退到默认规则；其中 product_internal_name_access 只有 service_role SELECT 权限，即使加入清单也需要额外授权才能恢复。ops-integrity.test.cjs:37-51 只检查硬编码的少数表名，所以发现不了这个缺口。
- 建议：在 backup-tables.mjs 增加：admin_fabric_categories(order:['id'])、admin_fabric_category_types(order:['fabric_type'])、admin_fabric_category_overrides(order:['product_id'])、product_internal_names(order:['product_id'])、product_internal_name_access(order:['id'])，并在 restore-import.mjs 的 RESTORE_ORDER 中把 categories 放在 types/overrides 前、products 放在 overrides/internal_names 前；product_internal_name_access 用迁移或 SQL 以表 owner 权限恢复，并在 DEPLOY.md 说明。把 ops-integrity 测试改成从 schema.sql + migrations/*.sql 解析 public 表清单，与 TABLES 比较（只允许显式 allowlist 排除表），再补一次导出到临时目录的 round-trip 测试。

#### [P1] 导出失败的备份仍会生成 manifest，恢复时缺失表被当作旧备份跳过

- 位置：`apps/onesilkribbon/scripts/restore-import.mjs:183-193`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：backup-export.mjs 在单表失败时只把错误写进 manifest.errors 并继续，最后仍写 manifest.json（218-259 行），失败表不会出现在 manifest.tables。restore 只读取 manifest.tables，完全不检查 manifest.errors；失败表的 JSON 不存在时就被判定为“旧备份没有这张表”，继续恢复其余表并报告成功。结果可能是 product_skus、orders、payment_refunds 等整表静默缺失；如果 --out 复用了旧目录，还会把上一次的旧 JSON 当作本次数据恢复。
- 建议：backup-export 在 manifest 中写入 formatVersion、expectedTables、complete:false、failedTables；失败时默认不生成可恢复清单，或至少让 restore 拒绝。restore 启动时先检查 manifest.complete !== false 且 manifest.errors 为空，否则必须显式 --allow-incomplete；对当前 TABLES 中任何缺文件的表一律 fatal，不再用“文件不存在”推断旧备份。旧版本兼容只能通过 --allow-missing-tables=a,b 显式声明；补测试：删除一张表的 JSON、manifest 含 error、normalize 三种情况都必须失败。

#### [P2] 恢复脚本不校验备份来源环境，错误备份可直接覆盖生产

- 位置：`apps/onesilkribbon/scripts/restore-import.mjs:169-175`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：backup-export.mjs:210 已把 supabaseUrl 写进 manifest，但 restore 从不读取或打印来源库。用 --force --yes 可以把 staging 备份恢复进生产（按主键 upsert 覆盖现有行），或把生产客户数据恢复到 staging；脚本只打印目标 URL 和备份时间，操作员无法确认来源环境。
- 建议：在 restore-import.mjs main() 中解析 `new URL(manifest.supabaseUrl).origin` 与 `new URL(url).origin`，同时打印来源库和目标库；两者不同则默认中止，必须额外传 --cross-environment 才能继续。若来源是 onesilkribbon.com 而目标不是，或反之，要求输入项目名二次确认。为 naturalKeyConflicts/环境检查补单元测试。

#### [P2] 恢复按表逐段 upsert，不是单个事务，失败会留下半恢复数据库

- 位置：`apps/onesilkribbon/scripts/restore-import.mjs:238-252`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：每张表、每个 500 行 chunk 都是独立的 PostgREST 请求，失败前已提交的表不会回滚。恢复中途出错会留下部分商品、部分订单或部分支付记录，前端可能读到不一致数据；重新执行时 admin_audit_log 走 append-only insert 且丢掉原 id，会重复插入审计行，没有幂等/断点恢复机制。
- 建议：把恢复写成单个数据库事务：用 `pg` 直连 `SUPABASE_DB_URL` 执行 BEGIN、按 RESTORE_ORDER upsert、COMMIT，失败 ROLLBACK；或用服务端 RPC 一次接收全部表数据。admin_audit_log 改为保留原 id 的 upsert 或先按 id 去重；在写入前写 checkpoint 文件/进度，失败后可安全重跑。补一个“第二张表中途报错后第一张表也不存在”的测试。

#### [P2] 备份用 offset 分页读取活动库，导出期间的数据变化会漏行或重复

- 位置：`apps/onesilkribbon/scripts/backup-export.mjs:99-112`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：每一页都是独立的 PostgREST 查询，没有事务快照；导出 orders、payment_refunds 等活表时，新增行会让后续 offset 偏移，导致某些行被跳过或重复读取。manifest 只记录实际导出的 rows.length，不与数据库 exact count 对比，因此不完整的备份看起来完全正常，恢复后可能少订单/少退款。
- 建议：改为数据库内单次快照导出：增加 SQL/RPC（`set transaction isolation level repeatable read` 后返回整表 JSON，或用 pg 的 COPY/cursor），或至少改用 keyset 分页（`where id > last_id order by id limit 1000`）并在导出前后各取一次 exact count，不一致则中止重试。manifest 记录开始/结束 count 和主键范围，restore 校验。

#### [P2] CI 只在定时任务/手动触发跑 E2E，PR 和 push 没有前端回归门禁

- 位置：`.github/workflows/ci.yml:86-91`
- 类别：testing · 验证：CONFIRMED
- 影响：checks 和 build 只覆盖 lint、单元测试和构建；Playwright 不跑 pull_request 或 push。商品页、购物篮、后台列表/编辑器等前端回归只能在每天一次的生产 smoke 中发现，或者根本发现不了；合并前没有任何浏览器级门禁。
- 建议：增加 `e2e-local` job，在 pull_request 和 push 上运行：复用 build job 的本地 Supabase 启动与迁移，执行 `next build` + `next start`，设置 E2E_BASE_URL=http://127.0.0.1:3000，只跑不写数据的 storefront/admin-smoke 用例。保留生产 e2e-public 作为独立巡检，并把它加入 master 分支保护。

#### [P2] 后台写 E2E 永远被跳过，商品编辑器 UI 没有任何自动化测试

- 位置：`apps/onesilkribbon/e2e/admin-write.spec.js:12-22`
- 类别：testing · 验证：CONFIRMED
- 影响：仓库里没有任何 workflow 设置 E2E_WRITE=1；CI 唯一 E2E 的 E2E_BASE_URL 默认生产域名（ci.yml:94），与 !onesilkribbon.com 冲突，所以这个 spec 永远 skip。该 spec 本身用 page.request.post 直接打 API（35-91 行），从不操作 ProductEditor；admin-smoke 只访问列表页。新建/编辑/发布、SKU 生成与删除、价格库存校验、图片、复制、软删除、利润面板在浏览器层完全没有回归测试。
- 建议：单独增加 staging/ephemeral e2e job：先起本地 Supabase + 种子数据，设 E2E_WRITE=1、E2E_BASE_URL=http://127.0.0.1:3000、测试管理员；把 admin-write.spec.js 扩展为 UI 驱动：/admin/products/new 填名称/网址、添加 SKU、保存并重新打开、改库存、矩阵粘贴、复制、删除，并断言页面提示与数据库结果；测后清理。保留 API 用例做补充。

#### [P2] 商品 POST 的价格、库存与重复 SKU 校验分支没有测试

- 位置：`apps/onesilkribbon/admin/api/products.js:421-426`
- 类别：testing · 验证：CONFIRMED
- 影响：现有测试只覆盖 fabric 发布时 price_gbp='0'（fabric-admin-publish.test.cjs:110）和独立库存解析；没有用例覆盖负价格、NaN/Infinity、超过 99999999.99、非数字字符串、非面料小数库存、重复 SKU id、id 同时出现在 skus 与 deletedSkuIds、缺少 loaded_stock_qty、超过 2000 个 SKU、atomicProductError 的 23505/sku_duplicate/sku_conflict 映射。回归时可能写入错误金额/库存或错误地放行保存。
- 建议：新增 tests/product-api-validation.test.cjs，用与 fabric-admin-publish 相同的 api() harness 表驱动：对每种非法 body 断言 status 400/409 且 `supabase.rpc` 调用次数为 0；对每种合法边界（0 价格、面料 0.1 库存、null 基准）断言传给 RPC 的值；再补 23505 slug、23505 sku_code、product_not_found、sku_duplicate、sku_conflict 的错误映射用例。

#### [P2] 商品保存原子测试使用整数库存的简化 schema，未覆盖迁移后的 numeric 库存

- 位置：`apps/onesilkribbon/tests/product-save-atomic.test.cjs:17-62`
- 类别：testing · 验证：CONFIRMED
- 影响：该测试手写 products/product_skus 简化表，只应用 2026-11-06-product-save-atomic.sql 和 2026-11-21-product-image-column-types.sql（61/67 行），没有 schema.sql 和 MANIFEST 其余迁移。生产在 20261130074929_fabric_decimal_metres.sql 中把 stock_qty 改为 numeric 并重写 admin_save_product/admin_insert_sku；因此这个测试实际跑的是旧的 integer 函数与简化约束，面料 1.1/997.8 米库存经商品保存（而不是库存 PATCH）的路径没有覆盖。
- 建议：复用 database-bootstrap/catalog-write-safety 的 boot helper，按 schema.sql + MANIFEST 顺序建库，再跑 admin_save_product；新增用例：fabric SKU loaded_stock_qty=997.8、stock_qty=997.9 保存后 stock_qty 仍为 997.9；loaded=997.8/stock=997.7 返回 stock_conflict；非面料 1.1 被拒绝。保留现有 image-column 测试作为独立 legacy 场景。

#### [P2] revalidation 和 P0 合规测试只做源码正则匹配，无法证明行为

- 位置：`apps/onesilkribbon/tests/admin-revalidation.test.cjs:35-40`
- 类别：testing · 验证：CONFIRMED
- 影响：这些断言只检查文件里出现过函数名，不验证调用发生在写入成功之后、失败时不会失效缓存、参数/tag 是否正确；把调用移到不可达分支、放在校验之前、或改成空函数体，测试仍然全绿。ops-integrity.test.cjs:60-85 同样用正则检查支付争议、PII、订阅路由等 P0 路径，属于假阳性安全网。
- 建议：把 products/site-images/settings/journal 路由测试改成行为测试：用 stub supabase 和 spy revalidate，分别模拟成功写入、RPC 报错、校验失败，断言成功时恰好调用一次且参数正确、失败时 0 次。支付/PII 路由也改为调用 handler + fake request/db 的行为断言；源码正则只保留在文档或 import 级别检查。

#### [P2] product-save-rpc 测试用自写库存解析器替代真实实现，mock 与生产分叉

- 位置：`apps/onesilkribbon/tests/product-save-rpc.test.cjs:12-16`
- 类别：testing · 验证：CONFIRMED
- 影响：真实 admin/lib/stock-quantity.js 会拒绝 true、数组、'1e2'、超过 2147483647 的值，并支持 allowFraction/allowNegative；这个内联函数会接受 true、'1e2' 和超大数。product-save-rpc 把该函数绑进编译后的 products 路由，所以路由的库存校验在测试里和生产里行为不同，库存校验回归可能测试通过但上线失败或反之。
- 建议：像 catalog-write-safety.test.cjs:11 那样从 `admin/lib/stock-quantity.js` 读取源码并 new Function 导出 parseStockQuantity，或直接 require/import 真实模块，删除内联实现。补断言：true、[]、'1e2'、2147483648、1.5（非面料）、1.5（面料 allowFraction）与真实函数一致。

#### [P2] backup --out 允许把含客户 PII 的备份写进 public/ 等可公开目录

- 位置：`apps/onesilkribbon/scripts/backup-export.mjs:203-205`
- 类别：security · 验证：CONFIRMED
- 影响：备份内容包含 customer_email、shipping_name、地址等 PII。--out 没有限制，`npm run backup -- --out public/backup` 会把 JSON 写进 Next 的 public 目录，部署后可被匿名下载；`--out .` 或 `--out app` 会把客户数据写进源码树，而 .gitignore 只忽略 backups/。
- 建议：在 mkdir 前校验：拒绝 outDir 位于 `public`、`.next`、`app`、`admin`、`components`、仓库根目录或任何 git 跟踪目录；默认和显式输出都限制在 `backups/` 或仓库外。写入后 `fs.chmod(dir, 0o700)`、文件 0o600，并打印是否被 .gitignore 覆盖（`git check-ignore`）。补单元测试覆盖 `--out public/x` 和 `--out .`。

#### [P2] 备份/恢复只有字符串断言，没有导出-校验-恢复的 round-trip 测试

- 位置：`apps/onesilkribbon/tests/ops-integrity.test.cjs:37-51`
- 类别：testing · 验证：CONFIRMED
- 影响：这个测试只验证硬编码的十几张表在 TABLES 里，以及 backup/restore 文件 import 了 backup-tables；没有测试 manifest 的 SHA/行数校验、缺表、manifest.errors、自然键冲突、--force 覆盖、admin_audit_log 重跑去重、恢复中途失败。上面的表清单漏表和失败备份静默跳过因此没有被 CI 捕获。
- 建议：把 backup-export/restore-import 的解析、校验、冲突检测拆成可测试纯函数，新增 tests/backup-restore.test.cjs：用 fake Supabase client + 临时目录做导出→dry-run 校验；再构造缺文件、SHA 错误、manifest.errors、非空目标 + 自然键冲突、admin_audit_log 重跑等 case，断言失败而不是“跳过/成功”。另加 schema/migrations 解析出的全表覆盖断言。

#### [P3] 复制商品流程没有测试，slug 仅用 4 位毫秒后缀，10 秒内会冲突

- 位置：`apps/onesilkribbon/admin/pages/products/product-duplicate.js:10-11`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：Date.now() 的后 4 位每 10 秒重复一次，同一商品在 10 秒内被复制两次会生成相同 slug，后端返回 409“这个商品网址已经被另一个商品用了”。全仓库没有任何测试引用 product-duplicate.js；文件注释提到的历史缺陷（复制时丢 colour/width_mm/length_m）也没有回归测试。
- 建议：把后缀改为 crypto.randomUUID().slice(0, 8) 或让服务端生成唯一 slug；遇到 409 slug 冲突自动重试。新增 tests/product-duplicate.test.cjs：mock api() 断言复制 payload 不含 id、name 为“(Copy)”、is_active=false，SKU 的 colour/colour_hex/width_mm/length_m/images/price/stock 全部保留且不带 id/_loaded_stock_qty，并覆盖同一毫秒及相隔整 10 秒的重复调用。

#### [P3] ESLint 只覆盖 app/admin/components/lib，测试、E2E 和备份脚本未纳入

- 位置：`apps/onesilkribbon/package.json:13`
- 类别：maintainability · 验证：CONFIRMED
- 影响：tests/*.test.cjs、e2e/*.js、scripts/*.mjs、scripts/backup-tables.mjs 和根目录 scripts/site.js 都不在 lint 范围；CI 的 lint 门禁只保护前台/后台源码。备份/恢复脚本和测试 harness 里的未定义变量、未使用变量、可疑异步代码不会在合并前暴露。
- 建议：lint 脚本改为 `eslint .`（并在仓库根或通过 ../scripts 同时覆盖根 scripts/site.js），在 eslint.config.mjs 中忽略 .next、out、test-results、playwright-report、backups、outputs，并确保 flat config 覆盖 .js/.jsx/.mjs/.cjs；同时为 scripts/tests/e2e 的 Node 文件启用 eslint:recommended 或显式 no-undef/no-unused-vars（eslint-config-next 本身不带这些规则）。更新 framework-compatibility.test.cjs 里对 `--ext .js,.jsx` 的断言。

#### [P3] 本地 E2E 默认启动连生产 Supabase 的 dev server

- 位置：`apps/onesilkribbon/playwright.config.js:28-32`
- 类别：security · 验证：CONFIRMED
- 影响：不设 E2E_BASE_URL 时 npm run test:e2e 会启动 next dev；admin-write.spec.js:8-9 明确说明本地 dev server 连的是生产 Supabase。admin-smoke 会用 E2E_ADMIN_* 登录生产后台；任何新增的未加 route abort 保护的写测试都会直接改生产数据。reuseExistingServer 还可能连接到开发者正在运行、指向生产的 dev server。
- 建议：默认拒绝这种组合：playwright.config.js 检测 `NEXT_PUBLIC_SUPABASE_URL` 是否等于生产 URL，若相等且没有 E2E_ALLOW_PRODUCTION=1 就 throw；或让 webServer 自己启动本地 Supabase 并注入测试环境变量。写测试只允许显式 E2E_WRITE=1 + 非生产 URL；reuseExistingServer 改为必须 E2E_REUSE=1。

#### [P3] React Hooks 新规则只降级为 warning，60 条警告仍能通过构建

- 位置：`apps/onesilkribbon/eslint.config.mjs:10-12`
- 类别：react-correctness · 验证：CONFIRMED
- 影响：实际运行 npm run lint 得到 0 errors、60 warnings（其中包含多条 set-state-in-effect），build 脚本仍以 0 退出。React 19/React Hooks 7 的严格规则不会阻止合并，effect/ref 正确性问题会持续累积，且 warning 噪音掩盖新问题。
- 建议：先对现有 warning 建立 baseline（逐文件 eslint-disable-next-line 或单独配置），然后把这三条规则恢复为 error，或在 CI 使用 `eslint ... --max-warnings 0`；优先清理 ProductEditor/ProductProfit 等商品编辑相关文件，再逐步扩大。

#### [P3] 线上 smoke 依赖真实库存，售罄或改名会导致每日误报

- 位置：`apps/onesilkribbon/e2e/storefront.spec.js:15-49`
- 类别：testing · 验证：CONFIRMED
- 影响：chooseRibbon 只抽前 3 张 fine-silk-ribbons 卡片；如果这些商品全部售罄、下架或改名，定时任务直接失败，而不是报告真实代码回归。该 smoke 也只覆盖 ribbon 系列，面料/新商品流程没有线上巡检，误报会降低告警可信度。
- 建议：优先在 staging + 种子商品上跑；如果必须巡检生产，把“无可售规格”视为环境条件并 test.skip，而不是 throw，并输出被跳过的商品信息。另增加一个独立只读检查：系列页至少有一个可售 SKU、图片可加载；面料系列单独加 smoke，避免只覆盖 ribbon。

#### [P3] 测试没有覆盖率统计和门槛，关键编辑器路径缺失无法量化

- 位置：`apps/onesilkribbon/package.json:9`
- 类别：testing · 验证：CONFIRMED
- 影响：当前 615 个测试全部通过，但没有 coverage 输出或阈值；admin/pages/products/ProductEditor.jsx、ProductProfit.jsx、SkuMatrix.jsx、product-duplicate.js 等编辑器路径没有测试也看不出来，无法在 CI 上阻止覆盖率继续下降或确认修复后新增了测试。
- 建议：在 package.json 增加 `test:coverage` 使用 `node --experimental-test-coverage --test ...`（或 c8），至少对 `admin/pages/products/**`、`admin/api/products.js`、`admin/lib/profit.js` 设分支/行覆盖率门槛（例如 70%），并在 CI 上传 coverage 报告；先把编辑器 UI 与复制流程补到门槛内。

<details><summary>本维度未能覆盖/存疑</summary>

- 任务清单中的 apps/onesilkribbon/scripts/site.js 不存在；实际同名脚本位于仓库根 scripts/site.js（git ls-files 确认），已读取根目录文件。
- 未运行 Playwright E2E：公开用例会访问生产站点，登录用例需要 E2E_ADMIN_EMAIL/PASSWORD，本地默认 dev server 连接生产 Supabase；结论来自源码和配置的静态审查。
- 未执行真实的 backup/restore 写入（需要 SUPABASE_SERVICE_KEY，恢复会修改数据）；仅做静态审查，并用内存 PGlite 跑完整 MANIFEST 验证了面料小数库存经 admin_save_product 能保存为 numeric。
- 未完整读取非必读文件：ProductProfit.jsx 只读前 200/227 行，ProductSkuTable.jsx/SkuMatrix.jsx/BatchSkuModal.jsx 未读，payment-reliability/audit-security 迁移只读前 60 行；这些 UI 与支付细节可能影响商品编辑利润/支付路径。
- 未在真实 Supabase/PostgREST 上复现备份分页竞态或 CI artifact 内容；trace 记录请求体依据 playwright-core coreBundle 的 postData 实现确认，但未实际生成 trace 文件。
- 未确认 GitHub 仓库是否配置 E2E_ADMIN_* secrets；若未配置，admin-smoke 登录用例会 skip；若配置，P0 artifact 泄露问题成立。
- 已运行 npm test（615/615 通过，约 48 秒）、npm run lint（0 errors/60 warnings）、npm audit --omit=dev（0 vulnerabilities）；未运行 next build 和 Playwright。
- 工作树在审查前后保持 clean，未修改任何文件。

</details>

### product-e2e-adversarial · 核心：商品编辑端到端对抗推演

#### [P1] 旧格式 specifications 在编辑器保存时被清空，异常值还会让保存永久卡住

- 位置：`apps/onesilkribbon/admin/pages/products/product-editor-helpers.js:12-16,84`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：admin/api/products.js 442-459 明确要保留非数组的旧 specifications，lib/fabric.js 的 specificationEntries 与 20261204064703 迁移也兼容对象格式；但编辑器只认数组：打开这类旧商品时 specifications 状态变成一行空白，任何保存（哪怕只改价格）都会经第 84 行变成 [] 写入数据库，Fabric type/Weight/Width/Composition 等参数全部丢失，之后面料无法通过上架校验、前台参数区变空。数组元素若含数字或字符串值，x.key.trim()/x.value.trim() 会抛 TypeError；save() 在 try 外调用 buildProductPayload（ProductEditor.jsx 209-211），saving 会一直为 true，按钮永久转圈且没有错误提示，只能刷新丢草稿。
- 建议：在 initialSpecifications 或 GET ?id 返回前统一归一化：对象用 Object.entries(...).map(([key,value])=>({key,value:String(value ?? '')}))，数组元素同样用 String() 包裹 key/value 后再过滤；只有用户明确清空时才发送 []。把 buildProductPayload 移入 save() 的 try 块并在 finally 复位 saving、catch 里 setError。补单测：对象形 specifications + 数字 value 的保存。

#### [P1] 整商品保存没有版本校验，旧标签页会覆盖另一位管理员的价格、上下架和网址

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-06-product-save-atomic.sql:284-301`
- 类别：race-condition · 验证：CONFIRMED
- 影响：库存未变的分支只保护 stock_qty，price_gbp、attributes、is_active、images 全部按旧快照覆盖；商品本身的 update（同文件 159-171）也无条件覆盖 name/slug/description/is_active。场景：管理员 A 打开编辑器后，管理员 B 调价或紧急下架；A 只改了名称再保存，B 的价格/下架状态被静默回滚，商品可能被重新上架；B 修改的 slug 也会被 A 的旧 slug 覆盖，并写入 new→id 重定向。
- 建议：GET ?id 已返回 products.updated_at；把它放进编辑器 state 并随 buildProductPayload 发送 loaded_updated_at。admin_save_product 在 select * ... for update 之后比较 v_existing.updated_at，不一致 raise exception 'product_conflict'；atomicProductError 映射为 409（提示刷新并合并）。版本戳放在商品行即可覆盖所有并发保存；如要更细粒度可加 loaded_price_gbp。

#### [P2] 修改/删除选项后保存不会同步 SKU，非面料商品会变成无法购买或库存搁浅

- 位置：`apps/onesilkribbon/admin/pages/products/ProductOptionsCard.jsx:26-43`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：保存只写 attribute_config 与当前 SKU（ProductEditor.jsx 209-214），没有任何一致性校验。丝带等非面料 PDP 的选项组来自 attribute_config（lib/product-selection.js 3-5），而 matchSku 用 SKU attributes 匹配（lib/product-variants.js 59-73）：删除一个选项值后对应 SKU 仍存在但选择器里选不到（库存/价格搁浅）；新增或重命名选项后所有 SKU 都缺少新键值，Add to Basket 永远停在 Please Select Options，商品不可购买，直到人工重新生成。面料 PDP 用 SKU 颜色，但选项图、颜色名校验和 feed 变体仍会与配置漂移。
- 建议：校验需限定作用域：attribute_config 为空、PDP 按 SKU 推导选项的旧商品不应套用“每个选项值必须有 SKU”；面料目录展示（isFabricCatalogueListing）也允许选项值暂时没有 SKU。核心是 SKU→config 方向：非面料商品的启用 SKU 其 attributes 键/值必须出现在保存后的配置里，否则阻断并提示重新生成。

#### [P2] “有 SKU 没填价格，仍要保存”确认后必然失败；停用的 SKU 也会因空价格被整单拒绝

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:199-203`
- 类别：validation · 验证：CONFIRMED
- 影响：确认框（340-342 行）承诺“这些规格不会出现在商品详情页。仍要保存吗？”，onConfirm 直接调用 save()；但 buildProductPayload 发送 price_gbp: ''，admin/api/products.js 421-424 对所有 SKU（不论 is_active）都拒绝空价格。因此点“仍然保存”必定收到 400“规格价格或库存无效；库存请填写 0 或正整数”，SKU 一个也不会保存。反过来，新增一个 SKU 后取消启用但没填价格时客户端不会提示，保存却会被同一条服务端规则拒绝。
- 建议：统一在 buildProductPayload 把空价格规范为 0（或在 API/RPC 内 nullif/coalesce 为 0）。如果服务端要跳过 is_active===false 的 SKU，也必须同时规范化空串，否则 RPC 的 (v_sku->>'price_gbp')::numeric 会因空串抛 22P02，变成 500；同步修改确认文案和测试。

#### [P2] 重新生成 SKU 后再把删掉的选项加回来，原 SKU 的价格库存会丢失并产生重复组合

- 位置：`apps/onesilkribbon/admin/pages/products/product-editor-helpers.js:35-50`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：generateSkus 只拿当前 skus 数组匹配组合（ProductEditor.jsx 134-137），被删掉的 SKU 只留下 id 追加进 deletedSkuIds，原对象没有保留。误删一个选项值再生成、随后把同一个值加回来再生成时，原始 SKU 已不在数组里，于是创建一条 price ''/stock 0 的新行，deletedSkuIds 仍含原 id；保存后原 SKU 被硬删（或按订单历史停用），价格/库存/色值/图片丢失，同一组合出现一条停用旧行和一条空白新行。确认框只说明会删除/停用，没有说明重新加回也不能恢复。
- 建议：在编辑器 state 里保留 removedSkuByKey（attributeKey→原 SKU 对象）；generateSkus 遇到重新出现的组合时复用原对象并从 deletedSkuIds 移除对应 id。更简单：不要用 append-only 的 deletedSkuIds，改为保存时用 initialSkus 的 id 集合减去当前 skus 的 id 集合推导删除列表，并在页面打开期间保留被移除的对象以便撤销。同步更新 regen 确认文案。

#### [P2] 面料上架校验只看本次编辑过的 SKU，空色号/重名 SKU 仍会上架并变成 Natural

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:175-182`
- 类别：validation · 验证：CONFIRMED
- 影响：_shadeEdited 只存在于组件状态，任何保存/重新加载后都消失。复现：面料草稿里新增一个空色号 SKU 并填价格，先以草稿保存（客户端不跑上架校验），重新加载后把商品改为上架；altered 为空，检查全部跳过，而后端 fabricPublishErrors（lib/fabric.js 568-574）只要求“至少一个”可售 SKU，只要还有一条正常颜色就能通过。fabricView 会把空色号回退成 'Natural'（fabric.js 502、594）并按价格/库存出售，Google feed 的 merchantVariantAttributes 也回退成 Natural；重名颜色则被 fabricView 的 seen 去重（595-597）静默隐藏，第二个 SKU 的库存既不出现在前台也不计入列表汇总。
- 建议：把客户端条件改成遍历所有 is_active!==false 的 SKU（不只是 _shadeEdited），要求色号非空且归一化后唯一。后端 fabricPublishErrors 同样改为每个启用 SKU 都必须有 explicitColour 且颜色名唯一（或自动停用空色号 SKU）；补一个“一个正常颜色 + 一个空/重名 SKU”的上架测试。

#### [P2] 非面料商品可以在没有任何可售 SKU 的情况下保持上架

- 位置：`apps/onesilkribbon/admin/api/products.js:398-409`
- 类别：validation · 验证：CONFIRMED
- 影响：只有面料走 publishErrors。POST {action:'create', product:{...,is_active:true}, skus:[]} 会成功（tests/product-save-rpc.test.cjs 的 create 用例就是 skus: [] + is_active: true），而新建商品表单默认 active=true；管理员只填名称和网址就点保存，就会上架一个空商品：它进入系列页和 sitemap（app/sitemap.js 只按 is_active 选商品），卡片没有价格，PDP 无法加入购物车。把全部 SKU 停用或价格全为 0 时也一样。
- 建议：上架校验要排除面料目录展示：isFabricCatalogueListing(effectiveProduct) 且没有启用 SKU 的商品按设计允许 active 且无 SKU。对其余商品，effectiveActive 时要求至少一个 is_active!==false 且 price_gbp>0 的 SKU；客户端 trySave 也应按 !catalogueOnly 做同样的提示，避免误伤目录展示模式。

#### [P2] 保存响应丢失后重试会把新 SKU 再插入一遍

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:213-225`
- 类别：race-condition · 验证：CONFIRMED
- 影响：代码依赖保存成功后的 onSaved→load 重新挂载来给新 SKU 拿到数据库 id。若 RPC 已提交但 HTTP 响应超时/连接被代理断开，走 catch 分支不会重新加载；用户重试时新 SKU 仍然没有 id，admin_save_product 的插入分支（2026-11-06-product-save-atomic.sql 307-309）会再次插入。product_skus 对 (product_id, attributes) 没有唯一约束，于是重复 SKU 被写入；面料重复行会被 fabricView 按颜色去重隐藏且库存不计入销售，非面料会在 feed/结构化数据里出现重复变体，必须手工删除。create 重试会撞 slug 唯一键（相对安全），update 重试没有幂等保护。
- 建议：给保存加幂等键：ProductEditor 每次保存生成 crypto.randomUUID() 的 request_id 随 body 发送，API/RPC 在同一事务里记录已处理的 request_id（小表或以 product_id+request_id 唯一约束），重复请求直接返回上次结果。兜底方案：插入新 SKU 前在相同 attributes 上查重，重复则 raise sku_duplicate 或复用；网络错误后先 GET ?id 重新对齐再允许重试。

#### [P2] SKU 同时带旧“颜色”键时，管理员改的 Colour 会被旧值覆盖

- 位置：`apps/onesilkribbon/admin/pages/products/product-editor-helpers.js:89`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：updateSkuAttr（ProductEditor.jsx 147-161）只把新值写进当前配置的属性名（如 'Colour'）和 sku.colour，不会清掉 SKU 里已有的 '颜色' 键。buildProductPayload 又以 '颜色' 优先，于是 RPC 写入的是旧色号；重新加载后 explicitColour（lib/fabric.js 491-504，先看 sku.colour）显示旧名，管理员会看到重命名被“还原”。同时选项值/选项图已改成新名，SKU 颜色与选项、feed 颜色不一致。触发条件是历史面料 SKU 的 attributes 里带 颜色 键而当前 attribute_config 用 Colour（fabric.js 明确同时兼容这两种键）。
- 建议：只保留一个颜色来源：updateSkuAttr 在颜色字段变更时同时更新/删除 颜色、Colour、Color 旧键（用配置的颜色属性名写入），或在保存前按配置颜色属性名重建 attributes 并删除旧键。buildProductPayload 改为从配置的颜色属性名取值（再回退 k.colour），不要固定 颜色 优先。补一个两键并存的单测。

#### [P3] 复制商品不复制成本、内部中文名和洗护说明，并原样复制库存

- 位置：`apps/onesilkribbon/admin/pages/products/product-duplicate.js:8-25`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：确认框说“会复制出一个内容相同”的商品，但 care_instructions（products 的真实列，fabricSpecRows 在 PDP 显示，20261204064703 迁移写入过）、product_internal_names 内部中文名、admin_sku_costs 成本都没有复制；复制品的“成本与利润”全部显示待填写。stock_qty 原样复制，复制品一旦启用上架，两个 listing 都宣称同一份物理库存，可能出现超卖。
- 建议：product payload 增加 care_instructions，并在 admin_save_product 的 INSERT 中写入该列（目前 create 不写）；创建成功后用 PATCH 复制 internal_name；服务端新增复制成本逻辑，用旧 SKU id→新 SKU id 映射批量插入 admin_sku_costs。复制库存默认置 0，或在确认框明确提示“库存与成本不会复制”；若确实要共享库存需单独设计。

#### [P3] 矩阵筛选后“批量调整”默认作用于全部 SKU

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:303-304`
- 类别：ux · 验证：CONFIRMED
- 影响：SkuMatrix 自己的 filters/group（SkuMatrix.jsx 8-9、39-42）没有传给 BatchSkuModal；弹窗拿到完整 skus，默认“不选 = 全部”（BatchSkuModal.jsx 15-17、60-76）。管理员在矩阵里按 Length=5m 或某分组筛选后点“批量调整”，很容易把“乘以 1.1”“设为 20”“停用”应用到整个商品的所有规格；虽然弹窗显示已选中 N/Y，但矩阵上下文丢失，误操作只能靠保存前的撤销。
- 建议：把 SkuMatrix 当前的 filters/group 作为 BatchSkuModal 的 initialFilter 传入（或传当前可见 SKU id 集合并默认只选这些），在弹窗顶部显示“当前范围：Length=5m，共 N 个”，并在应用前用一次确认列出属性条件。没有筛选时保持“全部”。

#### [P3] 中文商品名生成空网址；slug 没有格式校验

- 位置：`apps/onesilkribbon/admin/pages/products/ProductBasicCard.jsx:58`
- 类别：seo · 验证：CONFIRMED
- 影响：admin/lib/format.js 的 slugify（34-35 行）只保留 [a-z0-9]，中文商品名全部被删成空字符串；提示却写“根据商品名称自动生成，一般不用改”，保存时又报“请填写网址”。手动输入的 slug 只要唯一就通过（API 只依赖数据库唯一约束），含 '/' 会把 /collections/[slug]/[productSlug] 路由拆成多段导致 404，含大写/空格则产生 canonical、sitemap 与重定向的不一致。
- 建议：新建时用英文标题/拼音生成 slug，为空则用稳定兜底（如 product-${Date.now().toString(36)}）；在 trySave 和 POST 里用 /^[a-z0-9]+(?:-[a-z0-9]+)*$/ 校验并给出字段级错误，保存前统一 lowercase。保留现有 old-slug→new 重定向逻辑。

#### [P3] 2000 个 SKU 时每次按键都全量重渲染并序列化整个草稿

- 位置：`apps/onesilkribbon/admin/pages/products/ProductEditor.jsx:83-86`
- 类别：performance · 验证：CONFIRMED
- 影响：ProductSkuTable 会渲染全部 SKU（ProductSkuTable.jsx 36-74），attrNames 每次渲染新建数组，导致 SkuMatrix 的 useMemo([skus,names,filters])（SkuMatrix.jsx 14）每次按键都重算矩阵；再加上这里每次修改都 JSON.stringify 整个 skus 数组，2000 个 SKU 的编辑会明显卡顿。保存端 admin_save_product 对新 SKU 逐个调用 admin_insert_sku（SQL 307-309），大商品保存也更接近语句/网关超时（未实测）。
- 建议：SKU 列表超过阈值（如 100）时分页或虚拟化，搜索仍作用于全量；用 useMemo(() => ..., [attrConfig]) 缓存 attrNames；dirty 检测改为防抖或只比较变化字段。数据库端把新 SKU 的逐行调用改成 set-based INSERT（jsonb_to_recordset + insert ... select），并在真实 2000 SKU 环境压测保存耗时。

<details><summary>本维度未能覆盖/存疑</summary>

- 生产数据形状未验证：F1/F7 的触发依赖旧对象形 specifications 或同时含 颜色/Colour 的 SKU；仓库中的 fabric.js specificationEntries、admin/api/products.js 442-459、20261204064703 迁移显示出兼容意图，但没有查询生产库确认实际行数。非数组 attribute_config、options/specifications 里的 null/数字值也未验证；若存在，loadAttributeConfig/buildProductPayload 还会抛错。
- 2000 SKU 的保存/渲染只做了代码推演，没有在真实 Supabase、反向代理和浏览器压测请求体大小、RPC 语句超时、内存和输入延迟；F14 为推断而非实测。
- F2/F9 的并发与断网场景没有用两个管理员会话或网络故障注入实测，结论来自前端控制流和 SQL 事务逻辑；F2 中另一位管理员修改 slug 的具体重定向结果未在数据库回放。
- ProductProfit 的金额公式、revision 乐观锁和 /api/admin/profit 路由已按代码核对，但没有用真实订单、汇率和运费设置回归，也没有验证订单 webhook 与商品保存同时运行时的库存/成本快照顺序。
- MediaPicker 上传、媒体库删除、RLS 匿名读和 app/collections 与 PDP 的完整浏览器流程未端到端执行；F5/F6/F8 的前台影响由已读的 product-selection.js、product-variants.js、fabric.js、sitemap.js 代码推断。
- 只运行了 product-editor-helpers、product-matrix、product-presentation、product-profit、product-save-atomic、product-save-rpc、fabric-admin-publish、product-stock-views 测试（全部通过），没有运行全仓测试；Checkout、支付回调、Google Feed 和库存并发未回归。
- ProductEditorPage 加载失败无重试、slug 重定向 settings 的并发写入丢失等更小的点未列入 findings，仅在此记录。
- deletedSkuIds 的重复 id 在 UI 展示、API 的 Set 去重和 SQL 的 select distinct 三处都做了处理，未发现重复删除导致的错误；这一项确认不是缺陷。

</details>

### product-preview-consistency · 核心：后台预览、前台展示、搜索与 Feed 的口径一致性

#### [P1] 商品选项与 SKU 属性缺少双向同步，前台会出现永远选不中的规格

- 位置：`apps/onesilkribbon/lib/product-variants.js:59-73`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：后台 ProductOptionsCard.jsx 第 8-13 行改名/编辑选项只修改 attribute_config；ProductSkuTable.jsx 第 47-50 行在规格行直接编辑属性只修改 sku.attributes；ProductEditor.jsx 第 147-162 行仅在面料颜色场景回写 attr_config。保存后 productOptionGroups（lib/product-selection.js 第 3-6 行）仍按 attribute_config 生成下拉，而 matchSku 用 SKU 属性做精确字符串比较。重命名一个选项后，旧 SKU 全部匹配不到，前台按钮一直显示 Please Select Options，无法加入购物车；反向直接改 SKU 属性时，该规格值又不在下拉选项中，永远选不到。Feed/JSON-LD 仍会提交这些前台买不到的变体，后台商品列表/编辑器预览也没有对应告警。admin/api/products.js 第 401-409 行只有面料上架校验，非面料完全不检查。
- 建议：在 ProductEditor.jsx 建立单一数据源：ProductOptionsCard 改选项值时同步更新 sku.attributes 和 sku.colour；ProductSkuTable 改某行属性值时同步 attr_config.options（新增值/改名），并保留旧值 SKU 的迁移提示。保存 API 增加跨字段校验：每个 is_active!==false 且 price_gbp>0 的 SKU，其 skuAttributes(product, sku) 的每个键值都必须能在 attribute_config.options 中找到；每个选项值至少有一个启用 SKU，否则返回 400 指出具体 SKU。presentation() 增加同样的 issue，供列表/编辑器预览显示。

#### [P2] 面料系列卡展示全系列最低每米价，详情页默认颜色可能更贵且没有 From 提示

- 位置：`apps/onesilkribbon/components/fabric/FabricProductClient.jsx:112-114, 268-271`
- 类别：money-math · 验证：CONFIRMED
- 影响：lib/fabric.js 第 655 行 priceFrom 取所有可售颜色的最低每米价，components/fabric/FabricCollectionClient.jsx 第 245 行把 priceFrom 直接显示为卡片价格且没有 From 前缀。详情页的 initialSku 来自 app/collections/[slug]/[productSlug]/page.jsx 第 220 行，而 getProductSkus 第 70 行对 cap 料调用 orderFabricSkus（lib/fabric.js 第 515-530 行）按后台配置的颜色顺序排序，不是按价格。只要各颜色价格不同，卡片显示 £最低价/米，点进去却按第一个颜色显示更高的价格，且 FabricProductClient 不显示 From/区间；page.jsx 第 292 行的 product:price:amount 也使用 initialSku 价格，与系列卡口径不同。
- 建议：统一策略二选一：(a) 无 ?sku= 时 initialSku 选价格最低的可售颜色（颜色块仍按配置顺序展示），保证卡片和详情首屏同价；(b) 详情页当 colour.price > product.fabric.priceFrom 时显示 From £priceFrom，并在系列卡明确写 From。同时决定 og:product:price:amount 使用 initialSku 还是 priceFrom，并在 presentation() 中增加“不同颜色价格不同”提示供后台预览。

#### [P2] 系列页与相关商品把 £0 的启用 SKU 当成最低价，导致卡片不显示价格并排错序

- 位置：`apps/onesilkribbon/app/collections/[slug]/page.jsx:96-101, 124`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：ProductEditor.jsx 第 199-203 行和第 340-342 行明确允许保存“启用但价格为 0”的 SKU（只提示这些规格不会出现在详情页），所以该数据真实可达。readCollectionCards 只按 is_active=true 取 SKU，没有 price_gbp>0 过滤，第 124 行把全局升序结果中的第一条当作 lowestPrice；最低价为 0 时 CollectionClient.jsx 第 135 行整段价格不渲染，第 38-41 行按价格排序还会把它排到最前。首页 app/page.jsx 第 66 行和详情页 validSkus（lib/product-variants.js 第 5 行）都排除了 <=0 的 SKU，因此同一商品在首页/详情页有 From 价格、系列页却没有。相关商品也有同样问题：app/collections/[slug]/[productSlug]/page.jsx 第 86-99 行没有价格过滤，FabricProductClient.jsx 第 385 行会把 0 价商品显示成 View the cloth。
- 建议：在 app/collections/[slug]/page.jsx 的 readCollectionCards 查询和 app/collections/[slug]/[productSlug]/page.jsx 的 getRelatedProductPrices 查询都加上 .gt('price_gbp', 0)；这样 lowestPrice/相关价与 validSkus 口径一致。再加一个边界测试：同一商品有 £0 和 £5 两个启用 SKU 时，系列卡应显示 From £5，price-asc 排序不应把它当 0。

#### [P2] 面料重复颜色：后台仍可见、前台被隐藏，Feed/JSON-LD 与 ?sku= 链接却继续提交

- 位置：`apps/onesilkribbon/lib/fabric.js:593-597`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：fabricView 用 normalizeColourName（NFKC+小写+合并空白）去重，第二条同色 SKU 被静默跳过：它的库存、价格不进入 previews/priceFrom/系列过滤，前台颜色块也选不到。但 Feed 和 JSON-LD 走 validSkus + merchantVariantAttributes（lib/product-variants.js 第 87-89 行、第 146-188 行），会把两条都提交成同一 g:color/color；Feed 的 ?sku=<被隐藏 SKU> 链接在 FabricProductClient.jsx 第 112 行找不到该 skuId，会回落到 colours[0]，显示另一个颜色的价格和库存。另一种情况：不同原始色名映射到同一英文名（如 1#珍珠白/2#珍珠白）时，fabricView 第 623-633 行会加 (Shade N) 后缀，而 merchantVariantAttributes 没有后缀，Feed/JSON-LD 两个变体同名。后台 ProductEditor.jsx 第 176-181 行只在 _shadeEdited 行上检查重复且用 trim().toLowerCase()（不合并内部空白、不做 NFKC），fabricPublishErrors 第 549-575 行完全不检查重复，所以保存不会被阻止。
- 建议：在 fabricPublishErrors 中对所有启用 SKU 用 normalizeColourName(fabricSkuColour(sku)) 做唯一性校验（状态为上架时返回 400），编辑器保存前也执行同一校验；对“不同原始名、同一英文名”的情况，把 fabricView 第 623-633 行的后缀逻辑抽成共享函数（例如 fabricColourLabels(product, skus)），让 swatch、Feed g:color、JSON-LD color 使用同一份带后缀的标签；或者在 Feed/JSON-LD 中直接跳过被 fabricView 去重的 SKU，避免提交前台不可购买的变体。

#### [P2] 未映射的面料颜色会把供应商中文色名直接暴露到前台与 Feed

- 位置：`apps/onesilkribbon/lib/fabric.js:479-484`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：FABRIC_COLOUR_NAMES 是硬编码的 133 个色名，storefrontCopy 只翻译 China Red、Chazi Yanhong、Crêpe、Boutonnière 等少数词。业主在 ProductOptionsCard 里新增一个中文色号时，只要该值没进代码映射，fabricView 第 603 行的 name 就是原始中文：前台颜色块、系列页 Colour 过滤标签、FabricProductClient 的色名、JSON-LD color 和 Feed 的 g:color/title 都会显示供应商中文色名。FABRIC_COLOUR_NAMES 的 needsReview 字段（第 331-333 行注释）从未被读取，发布校验 fabricPublishErrors 也不检查是否命中映射，ProductSkuTable 第 55 行会把原始中文当作“显示名”。
- 建议：不要把中文原文作为默认展示名。给每个颜色选项/ SKU 增加可编辑的英文展示名（attribute_config option 增加 label 或独立 colour_names 设置），fabricColourDisplayName 只读该值；没有英文名时返回“未命名”并通过 presentation() issue 提示。fabricPublishErrors 增加边界条件：上架面料任一启用颜色的展示名缺失或包含 CJK 字符时拒绝发布（目录展示商品可保留中文色号但页面同样不能直接显示中文）。

#### [P2] 前台搜索与商品页展示口径不一致：翻译名搜不到，颜色和规格也不建索引

- 位置：`apps/onesilkribbon/app/api/search/route.js:5-10, 24-27`
- 类别：search · 验证：CONFIRMED
- 影响：storefrontCopy 把数据库中的 China Red 展示为 Classic Red（lib/storefront-copy.js 第 7 行），但 searchTerms 只反向映射 crêpe 和 Vivid Blossoms，没有 Classic Red→China Red。顾客搜索卡片上显示的 Classic Red 时，查询条件是 %Classic Red%，永远匹配不到 DB 名称 China Red；后台 product-presentation.js 第 6-17 行的 supplierSearchTerms 已处理这个方向，前后台搜索口径因此不同。其次 COLUMNS 只有 name/description/collection，没有 SKU colour、attributes、specifications：面料页和系列筛选显示 Peacock Blue、19 momme 等，但站内搜索这些词通常无结果；后台搜索却查询 colour（admin/api/products.js 第 89-90 行）。HTML 转义描述（如 Cr&ecirc;pe）也无法被 Crêpe 命中。
- 建议：把搜索词构造抽成共享函数：由 storefrontCopy 的映射表自动生成双向词（含 Classic Red→China Red、Buttonhole→Boutonnière、Crêpe/实体形式），前台和后台共用。搜索列增加 product_skus.colour、product_skus.attributes 的文本、products.specifications 的文本值（可用数据库生成列/视图或一次 join 查询），或建立统一的 search_text 列并在写入商品时维护，保证顾客能按页面看到的色号、姆米和材质找到商品。

#### [P2] 没有任何可售 SKU 的上架商品仍进入 sitemap/系列/搜索，Feed 却完全没有条目

- 位置：`apps/onesilkribbon/app/sitemap.js:67-74`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：readPublishedRows 只按 is_active=true 取商品，不要求存在 is_active=true 且 price_gbp>0 的 SKU。非面料商品在后台可以直接以“上架”保存，即使没有 SKU 或所有启用 SKU 价格为 0（ProductEditor.jsx 第 199-203 行只弹确认框；admin/api/products.js 第 401-409 行只有面料发布校验）。这类商品：详情页 canPurchase=false（ProductClient.jsx 第 190-192 行），系列页卡片无价格但仍可点击（CollectionClient.jsx 第 135 行），搜索也可能命中；Google Feed 的 buildItemXml 第 34 行直接丢弃 price<=0 的 SKU，商品完全没有条目。面料非目录商品在所有 SKU 停用/未定价时，系列卡仍显示 Sold by the metre 徽章（FabricCollectionClient.jsx 第 227 行），点进去却是 This fabric has no available colour（FabricProductClient.jsx 第 161-169 行）。
- 建议：定义一个共享谓词 productIsPubliclySellable(product, skus)：active 且（存在 active+price>0 的 SKU，或 isFabricCatalogueListing(product) 且至少一个目录色号）。sitemap、系列页、搜索和 Feed 都用它；非面料商品上架时 API 若无任何可售 SKU 应返回 400（目录展示面料除外）；非目录面料无颜色时不要显示 Sold by the metre，并在 presentation() 中沿用“无启用规格/缺少有效价格”告警。

#### [P2] sitemap 和系列页 OG 图片没有做媒体 URL 规范化，可能输出 127.0.0.1 地址

- 位置：`apps/onesilkribbon/app/sitemap.js:17-31`
- 类别：seo · 验证：CONFIRMED
- 影响：lib/media-url.mjs 第 1-2 行明确 legacy VPS 的 http://127.0.0.1:8100 / localhost:8100 地址“绝不能成为顾客 URL”，第 27-33 行提供 normalizeMediaUrl 来恢复历史媒体引用。sitemapImages 只用 URL.parse 解析原始值，没有调用 normalizeMediaUrl/displayImageUrl，历史 loopback 图片会通过 http(s) 校验并写进 <image:loc>，Google 无法抓取。系列页 generateMetadata 的 socialImage 同样使用原始 first_image（app/collections/[slug]/page.jsx 第 56-57、75 行；getActiveProducts 第 34 行只 select images->>0，normalizeProductMedia 只处理 row.images），Fabric type 页第 42 行也直接用 raw first_image，而页面 <Image> 通过自定义 loader（lib/display-image-loader.js）会规范化。
- 建议：在 sitemapImages 内先 normalizeMediaUrl(value)，再 URL.parse；仍不是公网 http(s) 的直接跳过。系列页/类型页 metadata 的 socialImage 也要 normalizeMediaUrl，并且优先使用 displayImageUrl 或与渲染相同的 loader 解析结果；render 侧保留现有 loader。给 legacy 127.0.0.1 媒体补一条 sitemap/OG 测试。

#### [P2] 商品 slug 无格式校验，sitemap 的 <loc> 未转义，含 & 等字符会让整个 sitemap 失效

- 位置：`apps/onesilkribbon/app/sitemap.js:72-74`
- 类别：seo · 验证：CONFIRMED
- 影响：Next 16 的 sitemap 序列化器原样写入 <loc>${item.url}</loc>（node_modules/next/dist/build/webpack/loaders/metadata/resolve-route-data.js 第 112 行），而这里把数据库 slug 直接拼进 URL。后台 ProductSidebar.jsx 第 33 行的商品网址是自由文本，buildProductPayload（product-editor-helpers.js 第 76 行）只 trim，admin_save_product 也没有格式校验；slug 含 & 会生成非法 XML（需 &），含 <、空格或 #/? 也会产生不可抓取的 loc。sitemapImages 第 28 行专门处理了图片 URL 的 &，说明作者知道序列化器不转义，但页面 URL 漏了这一步；一条坏 slug 可能让整个 sitemap 被 Google 拒绝。
- 建议：在 admin/api/products.js 保存前校验 slug（以及 collection）格式，例如 /^[a-z0-9]+(?:-[a-z0-9]+)*$/，返回 400；历史数据在发布/生成 sitemap 时跳过不合法 slug。sitemap 中页面 URL 用 encodeURI/new URL(...).href 生成后再按 sitemapImages 的方式替换 & 为 &（或复用同一 xmlEscape 函数），不要直接插值原始 slug。

#### [P3] 颜色选项名大小写不一致：UI 认可 color/colour，保存和发布只认固定拼写

- 位置：`apps/onesilkribbon/admin/pages/products/product-presentation.js:19`
- 类别：validation · 验证：CONFIRMED
- 影响：colourField 是大小写不敏感的正则，所以选项名 color、colour、COLOR 都会被 UI 当成颜色（ProductEditor.jsx 第 91-92 行因此不会再补一个 Colour 选项，SKU 表第 47 行也按颜色显示）。但 lib/fabric.js 第 491-501 行 explicitColour 只检查固定键 ['Colour','Color','颜色']，product-editor-helpers.js 第 89 行也只用这三个键写入 legacy colour 列；fabricPublishErrors 第 568-573 行又依赖 explicitColour 判断是否有可售颜色。结果：颜色选项叫 colour/color 的面料商品保存后 colour 变成“默认”，fabricView 只剩一个 Natural 颜色，上架时报错“至少一个启用的颜色 SKU”，前台也无法按颜色售卖。非面料商品的 legacy colour 列同样不会同步，后台以固定键取值的地方会读不到。
- 建议：除统一 explicitColour、buildProductPayload、ProductSkuTable 的属性键读取外，还要同步修改 admin_insert_sku/admin_save_product 的 colour 兜底键（SQL 目前也是固定三键）；或在 loadAttributeConfig 与保存前把颜色属性键统一规范成 Colour。

#### [P3] is_active 为 NULL 的历史行在后台按上架处理、在前台和 Feed 完全不可见

- 位置：`apps/onesilkribbon/admin/api/products.js:178-185`
- 类别：data-integrity · 验证：UNCERTAIN（后台确实统一用 is_active is not false / !== false（列表、库存、编辑器、dashboard、profit），而前台、Feed、sitemap 与 RLS 用 is_active = true，两套谓词不一致属实；但 schema 只是允许 NULL，代码中没有任何证据表明线上存在 NULL 历史行，且编辑保存会用 coalesce 写回 true，实际影响取决于数据，故判 UNCERTAIN 并降为 P3。）
- 影响：supabase/schema.sql 第 20、40 行的 is_active 是 boolean default true，但允许 NULL。后台多处把 NULL 当启用：ProductList.jsx 第 100 行 product.is_active !== false、ProductSkuTable.jsx 第 69 行 k.is_active!==false、库存统计 products.js 第 180 行 .not(...,'is',false) 和 admin_dashboard 迁移里的 is_active is not false。前台/ Feed / sitemap 却都要求严格 true：产品详情页 page.jsx 第 53、62 行 .eq('is_active', true)、google-feed 第 85、100 行、sitemap 第 40 行、RLS 策略同样使用 is_active = true。若历史导入留下 NULL，后台显示上架/可补货、编辑器预览也认为在售，但顾客打开商品或选择 SKU 时该行完全不可见，Feed/sitemap 也缺失，属于同一行在不同表面上的状态不一致。
- 建议：先做一次数据归一化迁移：update products set is_active=true where is_active is null; update product_skus set is_active=true where is_active is null; 然后 alter column ... set default true, set not null（或至少统一约定 NULL=启用）。后台查询统一改成 .eq('is_active', true) 或统一改成 .not('is_active','is',false) 并把前台/Feed/RLS 一并修改，不能两套谓词并存。

#### [P3] 后台商品搜索按英文色名找不到面料 SKU

- 位置：`apps/onesilkribbon/admin/api/products.js:87-90`
- 类别：search · 验证：CONFIRMED
- 影响：ProductList.jsx 第 110 行的搜索框提示支持“名称、颜色、SKU”，但面料 SKU 的 colour 列保存的是供应商中文色名（FABRIC_COLOUR_NAMES 的 raw 值），后台界面通过 fabricSkuColour/fabricColourDisplayName 显示英文（ProductSkuTable.jsx 第 55 行）。业主按界面看到的 Peacock Blue / Classic Red 搜索时，colour_match.colour 只做 %Peacock Blue%，匹配不到 孔雀蓝/中国红；supplierSearchTerms（product-presentation.js 第 6-17 行）只覆盖 Chazi Yanhong、China Red、Crêpe、Boutonnière 四个词，没有接入 FABRIC_COLOUR_NAMES。编辑器里的 SKU 本地搜索（ProductSkuTable.jsx 第 30 行）反而包含 fabricColourDisplayName，导致两处搜索口径不同。
- 建议：新增共享的 colourSearchTerms(query)：用 FABRIC_COLOUR_NAMES 的 english→raw 反向生成中文色名（以及 37#/Shade 37 这类编码），admin/api/products.js 把每个 term 都加入 colour_match.colour 的 or 过滤；如果同时支持多色名冲突，再用 attribute_config 里的选项。最好把前台搜索也接入同一个 helper。

#### [P3] 后台 SKU 缩略图的颜色匹配规则比前台严格，造成同色后台无图、前台有图

- 位置：`apps/onesilkribbon/admin/pages/products/ProductSkuTable.jsx:23-26`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：这里只做 trim+NFKC+小写，保留内部连续空白；lib/fabric.js 第 469 行的 normalizeColourName 还会把 \s+ 合并成一个空格，fabricView 第 588-608 行用它建立 optionImages。若 SKU 颜色是 Pearl  White（两个空格）而选项值是 Pearl White，前台/顾客预览能匹配到选项图，ProductSkuTable 第 44 行却显示“＋图”，业主可能重复上传图片或误以为图片丢失。编辑器预览与前台用的是 fabricView，SKU 行用的是另一套规则，图片口径不一致。
- 建议：从 lib/fabric.js 导出 normalizeColourName，ProductSkuTable 第 25 行两侧都调用它；更彻底的做法是抽一个共享的 fabricColourImage(product, sku) 供 ProductSkuTable、presentation 预览和 FabricProductClient 共用，避免三处各自实现匹配。

#### [P3] FabricProductClient 没有按商品或 ?sku= 重置状态，站内切换后颜色和米数可能与 URL 不符

- 位置：`apps/onesilkribbon/app/collections/[slug]/[productSlug]/page.jsx:308-317`
- 类别：react-correctness · 验证：CONFIRMED
- 影响：FabricProductClient.jsx 第 116-118 行用 useState 初始化 colourId/metres，之后没有根据 product/initialSkuId 变化的 reset effect；第 128 行 colour 找不到旧 skuId 时直接回落到 colours[0]。同一个 route segment 内客户端导航（例如从 Google Feed 打开的 ?sku= 面料链接，站内切到另一款面料后再前进/后退）会复用组件实例，旧的 colourId 不在新 colours 中，initialSkuId 被忽略，面板显示 colours[0] 的颜色/价格，而 URL、metadata、JSON-LD 仍指向 ?sku= 指定的变体；metres/error/added 等状态也会从上一件商品带过来。对比同一文件第 317 行非面料 ProductClient 专门加了 key，这里明显漏了。
- 建议：给 FabricProductClient 同样加 key={`${product.id}:${initialSkuId}`} 强制重置；或者在组件内 useEffect(() => { setColourId(initialColour?.skuId || ''); setMetres('1'); setError(''); setAdded(false); setImageResult(null) }, [product.id, initialSkuId])，并确保 initialColour 在 effect 内按最新 props 计算。

#### [P3] 非面料商品详情页忽略商品级 care_instructions，木制工具也显示丝绸洗涤说明

- 位置：`apps/onesilkribbon/app/collections/[slug]/[productSlug]/ProductClient.jsx:470-483`
- 类别：ux · 验证：CONFIRMED
- 影响：这个 Care 标签对所有非面料系列写死了丝绸洗涤/熨烫/存放说明，包括 studio-tools 的木制线轴和 handcrafted-adornments；而面料页 fabricSpecRows（lib/fabric.js 第 901 行）会显示 product.care_instructions，storefront-copy.js 第 20 行也专门复制 care_instructions，说明数据是存在的。后台 buildProductPayload（product-editor-helpers.js 第 71-99 行）和 ProductBasicCard.jsx 第 50-66 行没有编辑 care_instructions 的字段，业主无法修正这些错误文案；同一商品在面料页和非面料页的 Care 口径完全不同。
- 建议：在 ProductEditor 的 ProductBasicCard 增加 care_instructions 文本域，buildProductPayload 带上该字段（RPC 已支持保留/写入未知字段？需要确认 admin_save_product 列清单，若没有需补迁移）；ProductClient 的 Care 标签优先渲染 safeProductHtml(product.care_instructions)，为空时才按 collection 显示对应文案（studio-tools 不应出现丝绸洗涤说明）。

#### [P3] 面料导航可用性用精确 JSONB contains 判断目录商品，与页面的规范化判断不一致

- 位置：`apps/onesilkribbon/lib/storefront-availability.js:16-19`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：FABRIC_CATALOGUE_SPEC 是 {key:'Catalogue only', value:'Yes'}（lib/fabric.js 第 10 行），.contains 要求 JSONB 中的 key 精确匹配大小写和空白；而 isFabricCatalogueListing（lib/fabric.js 第 254-257 行）通过 specificationValue/normalizeKey（第 72-79、207-215 行）做 NFKC、小写、去冒号/空白。ProductSpecificationsCard.jsx 第 43-44 行的规格 key 是自由文本，业主输入 Catalogue Only、Catalogue only: 等变体时，产品页/系列页会进入目录展示模式（不可下单），但导航和页脚的 getStorefrontAvailability 查不到，面料入口被隐藏，前台页面存在却导航不可达。
- 建议：保留现有在售 SKU 查询；目录兜底改为查询 active 面料商品后按 isFabricCatalogueListing 过滤，或在保存时把匹配 Catalogue only 的规格统一成 {key:'Catalogue only', value:'Yes'}，不要只依赖 JSONB 精确 contains。

<details><summary>本维度未能覆盖/存疑</summary>

- 未连接线上/生产数据库：无法确认实际是否存在 £0 启用 SKU、重复面料颜色、未映射中文色名、legacy 127.0.0.1 媒体 URL 或 is_active 为 NULL 的行。相关 finding 均基于代码路径和后台允许的操作推导；建议先在只读 SQL 中按这些边界统计后再决定迁移优先级。
- Google Feed 的商品查询没有分页（apps/onesilkribbon/app/api/google-feed/route.js 第 82-88 行直接 select 全部 active products），而 SKU 查询自己实现了 500/页的游标分页（第 94-108 行）。Supabase/PostgREST 默认有行数上限（项目 admin/api/_helpers.js 第 14-17 行专门记录了 1000 行静默截断的坑），商品数超过上限时 Feed 会静默少商品；未在真实规模下验证，且属于规模性问题，故未单列 finding。
- Feed 对没有图片的变体直接 return ''（apps/onesilkribbon/app/api/google-feed/route.js 第 35-36 行），而 variantImage 用属性精确匹配（lib/product-variants.js 第 102-112 行），fabricView 用 normalizeColourName 匹配选项图（lib/fabric.js 第 588-608 行）。如果存在 attributes 缺失、仅靠 sku.colour 保存颜色的历史面料 SKU，页面能显示颜色图并正常售卖，Feed 却会整条丢弃；无法确认历史面料 SKU 是否存在 attributes={} 的情况，故放入 gaps。
- app/api/admin/profit/route.js 与 admin/lib/profit.js 已逐行审查：verifyAdmin、revision 乐观锁、actual_shipping/actual_fee 校验、英镑分×汇率=人民币分的换算未发现可复现错误；未连库验证 settings.value 的 revision 文本格式（POST 用 LIKE 前缀匹配）以及 admin_sku_costs/admin_order_costs 迁移是否已在生产执行。
- lib/product-content.js 的 safeProductHtml 未发现脚本注入路径，但会丢弃 img/h2/iframe 等；如果供应商富文本描述依赖图片或标题，前台会静默丢内容。这属于内容展示损失而非跨表面不一致，未单列。
- 未列入最多 5 条 P3 的其余打磨项：ProductList 库存视图默认包含 inactive SKU（后台范围，非前台泄露）；FabricCatalogueDetail 选中无图颜色时不再回退封面（FabricProductClient.jsx 第 47-48 行）；ProductClient 面包屑用 collectionSlug.replace(/-/g,' ') 生成小写系列名，与 JSON-LD/COLLECTION_META 的名称不同（ProductClient.jsx 第 182-183、256 行）；非面料 SKU 若历史库存为 0.1 米小数（DB 的 stock_qty 迁移允许），ProductClient 的整数校验会让 Add to Basket 静默无反应；FABRIC_COLOUR_NAMES.needsReview 字段从未被读取；ProductImagesCard 删除规格后预览索引可能指向另一条；Feed 的 xmlEscape 未处理控制字符。
- 审查为只读静态检查，未运行 npm build、Playwright 或实际浏览器；admin 商品导入/复制脚本、退款订单流程、Stripe/PayPal 支付接口不在本次核心维度内，未逐行审阅。
- app/sitemap.js 中商品的 collection 若不在 COLLECTION_META 中，会生成 404 的 /collections/<collection> 系列 URL（第 89-98 行按 products.collection 推导）；ProductSidebar 允许后台写入任意 collection 值，但未确认生产是否存在未知 collection 数据，故未单列 finding。

</details>

### gap-data-cutover-scripts · 一次性目录切分/媒体回填/内容种子脚本补审

#### [P1] backfill --apply 会删除 553 条站内存量图片的 WebP 映射，且脚本无法重建

- 位置：`apps/onesilkribbon/scripts/backfill-display-images.mjs:41-48,86-96`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：当前 lib/display-image-manifest.json 共 579 条，其中 553 条的 key 是 /storage/v1/object/public/{media,products}/...（manifest 第 28、533 行起）。线上商品页 https://onesilkribbon.com/collections/fine-silk-ribbons/mulberry-silk-ribbon-black 正依赖这些相对 key 命中映射（抽样原图 788,805 B，WebP 1600 变体仅 200,584 B）。但 addCandidate 对 onesilkribbon.com 站内 URL 直接 return（第 41 行），addLocalImages 只扫描 public/images，所以这 553 条源永远不会进入 candidates；saveManifest 只保留 candidates 里存在的 key，执行一次 --apply 就会把 553 条映射全部删除，商品/文章/JSON-LD/Google feed 退化为原图。更严重的是 convert 把任何以 / 开头的源当本地文件读取 public/storage/...（第 92-96 行），--sample 的 shared-fabric 过滤（第 137-140 行）也永远命中不了这些源，因此该脚本自身无法再生成这些条目。
- 建议：在原有 fix 上补两点：addTableImages 目前正则只匹配 http(s) 绝对 URL，还需提取行内相对 /storage/v1/object/public/... 字符串；addCandidate 应先调用 lib/media-url.mjs 的 normalizeMediaUrl 归一化 127.0.0.1:8100/localhost:8100 等 legacy 源，再对所有 storage public URL 取 url.pathname 作为 key。其余（convert 对 storage 源改用 fetch、publicBase 用 publicMediaUrl、保留旧值并单独 --prune）按原建议执行。

#### [P2] display-image-manifest 整表被打进客户端，每个页面多加载约 122 KB JS（gzip 约 21 KB）

- 位置：`apps/onesilkribbon/lib/display-image.js:2`
- 类别：performance · 验证：CONFIRMED
- 影响：next.config.js 第 10-15 行把 loaderFile 指向 lib/display-image-loader.js，后者 import displayImageUrl；根布局的 StorefrontNavbar 使用 next/image，因此每个前台页面都会加载该 loader。实际构建产物 .next/static/chunks/1534-b7b53f6b7f25b076.js 为 122,449 B（gzip 21,359 B），含 580 个 display-webp-v1 字符串，首页 index.html 直接 async 引用该 chunk。移动端每页多下载并解析约 21 KB 压缩 JS，且 manifest 条目增长会线性增加包体。
- 建议：把 manifest 查找从客户端路径移除：1) lib/display-image.js 改为 server-only（或抽成 display-image-server.js 保留 manifest import），新增 display-image-client.js 只保留 hasUploadDisplayImages/uploadDisplayImageBase 等不依赖 manifest 的确定性改写；lib/display-image-loader.js 改为 import 该 client 模块。2) 在 server data layer（app/collections/[slug]/[productSlug]/page.jsx、app/page.jsx、app/journal/[slug]/page.jsx、app/api/google-feed/route.js）查询后先对所有 legacy 图片调用服务端 displayImageUrl，把最终 URL 作为 src 传给 <Image>/JSON；ProductClient 等客户端组件使用随 props 传入的已解析 URL。3) 增加构建后断言：客户端 chunk 中不得出现 display-webp-v1 映射，或用 bundle 体积预算测试防止回退。

#### [P2] --apply 按 is_active/is_published 裁剪 manifest，下架或草稿内容重新上架后丢失优化映射

- 位置：`apps/onesilkribbon/scripts/backfill-display-images.mjs:16-21,57-59,86-89`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：candidates 只收集 is_active=true / is_published=true 的行，saveManifest 又把 manifest 过滤为 candidates 的交集。后台正常下架商品、停用 SKU 或把文章改为草稿后，下一次 --apply 会删除这些源的全部映射；重新上架/发布时页面回退原图，而 /storage/... 源因 finding 1 无法再生。saveManifest 覆写前也没有备份或 diff 确认，删除是静默的。
- 建议：把“保留集合”和“转换队列”拆开：1) 保留集合扫描四张表时不要加 is_active/is_published 过滤（草稿、下架行也要计入 referenced），saveManifest 用 referenced 与现有 manifest 的并集，而不是交集；2) 转换队列仍可只取活跃源；3) 如确需清理失效条目，新增显式 --prune，先写 manifest.bak、打印待删除清单，并要求确认；4) 在 saveManifest 前对将删除的条目做数量上限保护（例如超过 10% 直接中止并提示用 --prune）。

#### [P2] backfill 脚本不加载 .env，直接运行在读取 Supabase 配置前就崩溃

- 位置：`apps/onesilkribbon/scripts/backfill-display-images.mjs:30-31`
- 类别：reliability · 验证：CONFIRMED
- 影响：package.json 没有 backfill 入口，仓库和文档也没有 --env-file 用法；同目录的 seed-seo-guides.cjs:2,7 与 sync-halloween-journal.cjs:5,8 都显式调用 @next/env 的 loadEnvConfig，而本脚本直接读 process.env。在未手工 export 的终端运行 node scripts/backfill-display-images.mjs --inventory 会得到 TypeError [ERR_INVALID_URL]: Invalid URL（Node 24 实测），连数据库都连不上，且错误不会指出缺少哪个变量。
- 建议：在读取 env 之前加入：import { loadEnvConfig } from '@next/env'; loadEnvConfig(APP)；或新增 npm script "backfill": "node --env-file=.env.local scripts/backfill-display-images.mjs"。然后显式校验 if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_KEY are required')，再做 new URL/createClient。

#### [P3] split-wooden-spools 未校验 specifications 类型，旧对象形会被静默拼成混合数组

- 位置：`apps/onesilkribbon/scripts/split-wooden-spools.sql:72-75`
- 类别：data-integrity · 验证：UNCERTAIN（已核实第 72-75 行确实是 jsonb_build_array(...) || coalesce(specifications,'[]')，PostgreSQL 会把非数组输入转成单元素数组后拼接；但 schema 默认 '[]'，三份备份共 489 行 specifications 全为数组，artisan-wooden-spools 在 2026-11-06/12-01/12-04 快照中也均为 []，没有任何旧对象形态证据，混合数组、旧规格丢失和后台保存崩溃无法复现。属未触发的防御性建议，若保留应降为 P3。）
- 影响：PostgreSQL 的 jsonb || jsonb 对“数组 + 对象”不会报错，而是把非数组输入转成单元素数组后拼接（官方文档：All other cases are treated by converting a non-array input into a single-element array），于是结果为 [Size, Material, {旧对象}]。商品页 ProductClient 只渲染带 s.key 的元素，旧规格被静默丢弃；后台保存时 admin/pages/products/product-editor-helpers.js:84 的 specifications.filter(x => x.key.trim() && x.value.trim()) 会对无 key 元素抛 TypeError，该商品无法再保存。当前归档快照和线上该商品 specifications 均为 []，本次未触发；但脚本没有 preflight 守卫，换环境/恢复旧备份会中招。
- 建议：在循环前加 preflight：if jsonb_typeof(source_product.specifications) is distinct from 'array' then raise exception 'Wooden spool specifications must be a JSON array'; end if; 或者用 case when jsonb_typeof(specifications)='array' then specifications else '[]'::jsonb end，并显式把旧对象形式的键值对转换成 {key,value} 行。另建议按 key 去重，避免源数组已含 Size/Material 时出现重复规格。

#### [P3] 已登记 manifest 的源不再校验变体对象是否存在，缺失 WebP 永远不会修复

- 位置：`apps/onesilkribbon/scripts/backfill-display-images.mjs:131`
- 类别：reliability · 验证：CONFIRMED
- 影响：只要源已在 manifest 中，就不会进入 pending，脚本既不检查 4 个宽度对象是否存在，也没有 --verify 模式。若 storage 迁移/恢复只带回原图而漏掉 display-webp-v1/*，脚本仍会打印 complete:0 的成功结果；而 lib/display-image.js 对命中的 key 无条件返回变体 URL，前台会出现 404 裂图且没有回退。本次抽样 2 个变体返回 200 image/webp，但无法保证 553 条 × 4 个宽度全部存在。
- 建议：增加 --verify 模式：遍历 manifest，对每个 value 用 bucket.list 前缀或 HEAD 校验 -160/-480/-960/-1600.webp 是否存在；缺失的源加入转换队列（convert 已有 409/upsert:false 容忍逻辑），转换后更新 value。也可在 --apply 结束时输出缺失对象清单并以非零退出码结束，避免把“未验证”误报成成功。

#### [P3] 两个切分 SQL 未预检生成 slug 冲突，冲突只会以 unique_violation 整体回滚

- 位置：`apps/onesilkribbon/scripts/split-fine-silk-ribbons.sql:72`
- 类别：maintainability · 验证：CONFIRMED
- 影响：products.slug 有 UNIQUE 约束（supabase/schema.sql:16）。若目标 slug 已存在，或两个颜色经正则后得到同一 slug（例如 Blue Grey 与 Blue-Grey），INSERT 会抛 duplicate key value violates unique constraint "products_slug_key" 并回滚整个 DO 块。数据不会半写（这点是安全的），但报错不指出冲突颜色，操作者需要在整库中自行排查。split-wooden-spools.sql:66 的 artisan-wooden-spool- 系列同样没有预检。
- 建议：在循环前预先计算全部目标 slug（29 个/11 个），检查：1) 组内重复；2) select slug from public.products where slug = any(目标数组)。任一冲突直接 raise exception 'Slug conflict for colour/size %: %' 并列出所有冲突值，让迁移在执行写入前明确失败；同时在说明中提示先处理冲突再重跑。

#### [P3] seed-seo-guides 的 ignoreDuplicates 会把同 slug 的异文当作已存在而静默跳过

- 位置：`apps/onesilkribbon/scripts/seed-seo-guides.cjs:15-17`
- 类别：maintainability · 验证：CONFIRMED
- 影响：若生产库已有相同 slug 但标题/正文不同的文章（手工创建、旧种子或历史文章占用了 slug），脚本不会发布预期 guide，也不会报错，只在日志打印 Kept existing <slug>；操作者容易误以为两篇 guide 已上线，实际 SEO 页面缺失。种子 JSON 后续修订也永远不会生效（这符合“已有文章不覆盖”的意图，但缺少冲突识别）。
- 建议：在 upsert 前先 select slug,title,category from journal_posts where slug in (种子 slugs)；若已有行的 title/category 与种子不一致，throw 明确错误或至少 console.warn 并列出标题差异；如需受控覆盖，增加 --update-existing 参数，用 ignoreDuplicates:false 的 upsert 并打印将覆盖的字段。

#### [P3] sync-halloween-journal 只校验 service key，未校验 Supabase URL

- 位置：`apps/onesilkribbon/scripts/sync-halloween-journal.cjs:12-13`
- 类别：reliability · 验证：CONFIRMED
- 影响：缺少 NEXT_PUBLIC_SUPABASE_URL 时 createClient 会抛 supabaseUrl is required.，该错误被 main().catch 打印，信息不如显式校验明确；与 seed-seo-guides.cjs:10 的成对校验不一致，排查时要翻源码才知道缺的是 URL 而不是 key。
- 建议：改成与 seed-seo-guides 相同的成对校验：if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) throw new Error('The app Supabase URL and service key are required.')；校验放在 mkdir/DB 读取之前。

<details><summary>本维度未能覆盖/存疑</summary>

- 无生产数据库/Storage 只读凭据：无法逐条核对 553 个 /storage/... 映射对应的 -160/-480/-960/-1600 四个 WebP 对象是否都存在（仅抽样 2 个，均返回 200 image/webp），也无法确认当前 145/22 个 SKU 行的全部字段；前置假设主要用 2026-10-28 的 merchant-data 归档页面和线上页面验证。
- 两个 split SQL 已于 2026-11-19 应用并上线（线上存在 fine-silk-ribbons 的 29 个颜色页和 studio-tools 的 11 个尺寸页，源商品 URL 308 跳转集合页），本次无法在生产重放；失败模式来自代码、归档快照与 PostgreSQL 文档推断。settings 标记与 is_active=false 位于同一个 DO 语句事务，未发现独立提交窗口。
- 未运行 backfill/seed 脚本（任务要求只读，且脚本会写文件或写库）；--apply 的删除规模 553/579 来自对 addCandidate/saveManifest 的静态模拟，未实际执行。
- node_modules/next/dist/docs 在 Next 16.4.6 安装中不存在（AGENTS.md 所述文档目录未随包提供），关于 custom loader 进入客户端包的结论依据实际构建产物 .next/static/chunks/1534-b7b53f6b7f25b076.js（122,449 B，gzip 21,359 B，含 580 个 display-webp-v1 字符串）及 index.html 的 script 引用，而非官方文档。
- wooden 商品线上与归档快照的 specifications 均为 []，旧对象形风险未触发；fine silk 的 29 个颜色名、5 个宽度值、描述中的 Color Inspiration/Applications 与 Width: 2mm 标记与归档一致，slug 无重复；wooden 的 11 个尺寸、2 个 finish 与 22 个 SKU 一致。
- 未展开审计 .claude/worktrees/**、node_modules、.next（仅把构建产物作为打包证据）、backups、output/outputs、public 静态资源；未审计本维度之外的页面、支付或后台保存逻辑。
- sync-halloween-journal.cjs 的审计目录 path.resolve(app, '../../.codex-remote-attachments/...') 实际位于仓库根（并非任务描述中的“仓库外”），但根 .gitignore 第 17 行已忽略且 git check-ignore 确认；未发现密钥或客户信息写入。
- 种子 JSON 与 JournalEditor/净化逻辑按代码核对兼容（journal-text.js、admin/lib/journal-content.js、JournalEditor.jsx、HalloweenArticle.jsx），但未在后台实际打开并保存；journal_posts 字段与 schema.sql 一致，两篇 guide 和 Halloween 文章线上均返回 200。
- 无法验证 seed-seo-guides.cjs 中 Supabase upsert(ignoreDuplicates) 的返回值在生产 PostgREST 版本下的精确行为，只按官方语义推断“仅插入行被返回”；未连库实测。
- manifest 中 553 条相对 key 的值是按旧绝对 Supabase URL 计算的 hash，与当前 key 的 sha256 不一致；若按修复方案重建会产生新对象名并遗留旧对象，本次未做 storage 清理或存在性全量核对。

</details>

### gap-unread-migrations · 未读迁移：工作台聚合、客户汇总、物流归档补审

#### [P1] 客户删除后物流轨迹仍保留姓名/地址等 PII

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-30-tracking-archive-integrity.sql:42-51`
- 类别：privacy · 验证：CONFIRMED
- 影响：archive_tracking_events 把承运商原文 message/location 直接存档；后台手动送达还会把 shipping_city 写进 location（admin/api/orders.js:217-218），承运商 message 也可能含收件人姓名/街道。但 admin_erase_customer_data（2026-11-25-customer-directory-and-erasure.sql:138-149）只清洗 orders，anonymize_customer_payment_evidence（2026-11-06-pii-erasure-and-order-closing.sql:63-113）也不更新 tracking_events。我在 PGlite 复现：删除客户后 orders 已变为 deleted-customer@invalid，tracking_events 仍保留 'Delivered to Jane Doe at 12 Secret Road'/'London'，UK GDPR 的删除请求并未覆盖该表，后台和备份仍可读到这些 PII。
- 建议：新增一条在 2026-12-01 之后执行的迁移，create or replace admin_erase_customer_data(text,uuid[],text[])，在更新 orders 的同一事务里按订单 id 脱敏：update public.tracking_events t set message = null, location = null where t.order_id in (select id from public.orders where order_number = any(v_numbers));。保留 event_time/status/tracking_number 供对账；若认定 tracking_number 也是个人数据，同时把 orders.tracking_number/tracking_carrier/tracking_url 置空。同步修改 admin/api/customer-erase.js 的 eraseCustomerLegacy 第 5 步，对该用户全部订单执行同样的 tracking_events 更新。补充 tests/pii-erasure.test.cjs：插入一条 message 含姓名/地址的 tracking_events，删除后断言 message/location 为空且行仍存在。

#### [P2] 物流去重键不含 status/location，on conflict do nothing 会让状态修正永久丢失

- 位置：`apps/onesilkribbon/supabase/migrations/2026-12-01-tracking-parcel-identity.sql:14-19,60`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：唯一键和升级时的去重只比较 order_id、tracking_number、carrier、event_time、message，不包含 status/location。承运商对同一 checkpoint 修正 tag 或 location（时间与 message 不变）时：迁移中的 DELETE 会把两行当成重复，并保留 ctid 较小（物理位置）而不是较新的行；运行期 on conflict ... do nothing（第 60 行）永远保留第一次写入的 status/location。后台或承运商故障回退读取归档时，可能长期显示 InTransit 而实际已 Delivered。tracking-archive.test.cjs 只测了不同包裹和完全相同的重放，没有覆盖同时间同 message、status 变化的场景。
- 建议：把冲突动作改成 on conflict on constraint tracking_events_parcel_identity_key do update set status = excluded.status, location = excluded.location；升级 DELETE 改为保留最新行，例如用 (a.created_at, a.id) < (b.created_at, b.id) 的 null-safe 比较，而不是 ctid。若业务要求每次状态变化都保留，则把 status/location 加入唯一键和 archive_tracking_events 的冲突列，并同步更新 11-30 与 12-01 两处函数。补充测试：同一 event_time/message、status 从 InTransit 变 Delivered，归档后应读到 Delivered 且只有一行。

#### [P2] 非法 event_time 会让整批物流轨迹回滚

- 位置：`apps/onesilkribbon/supabase/migrations/2026-12-01-tracking-parcel-identity.sql:46-58`
- 类别：reliability · 验证：CONFIRMED
- 影响：校验只要求 event_time 非空，随后第 58 行直接 (v_item->>'event_time')::timestamptz。任一元素为 'not-a-date' 会抛 SQLSTATE 22007，PL/pgSQL 函数整体回滚，同批合法 checkpoint 一条都不会写入。我在 PGlite 用一条合法 + 一条非法事件复现：error 22007，tracking_events count=0。app/api/tracking/route.js 虽会把 AfterShip 时间转成 ISO 后调用，但其他 service_role 调用方或手工脚本传原始时间即可触发；且该 route 第 54/187 行对无效日期调用 toISOString()，第一个 try 内会吞掉归档错误，第二个 carrierEvents 调用在 try 外会抛出并返回 500。
- 建议：在 archive_tracking_events 循环内用子块捕获转换错误并跳过该元素，例如 declare v_time timestamptz; begin v_time := (v_item->>'event_time')::timestamptz; exception when others then continue; end;，insert 使用 v_time；或先校验 event_time 是严格 ISO 且日期有限。route 端在 map 前过滤 Number.isNaN(new Date(cp.checkpoint_time).getTime()) 的元素，carrierEvents 同样跳过无效日期。补充测试：合法+非法混合应写入合法行并返回 1，而不是整批 0 行。

#### [P3] claim_guest_orders 的索引表达式与查询条件不一致，claim 仍扫描全部无主订单

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-07-customer-identity.sql:26,36-38`
- 类别：performance · 验证：CONFIRMED
- 影响：查询条件是 lower(btrim(customer_email)) = lower(btrim(p_email))（第 26 行），索引却是 lower(customer_email)（第 37 行）。PostgreSQL 不能用该表达式索引定位邮箱，只会用 partial predicate user_id is null 做 Bitmap Index Scan，再对全部无主订单逐行 btrim/filter；claimGuestOrders 在每次打开账户订单页都会调用（app/api/user/orders/route.js:19），历史访客订单越多越慢。我用 PGlite EXPLAIN 验证：计划为 Bitmap Index Scan on orders_guest_email_idx + Filter: lower(btrim(customer_email)) = ...。
- 建议：将索引改为与查询完全一致的表达式：先 drop index if exists public.orders_guest_email_idx; 再 create index orders_guest_email_idx on public.orders (lower(btrim(customer_email))) where user_id is null;（不能用同名 if not exists 跳过旧定义），或用新索引名并在迁移中并发重建。改完用 EXPLAIN 确认 Index Cond 包含 lower(btrim(...))，并补一个含大小写/首尾空格的 claim 测试。

#### [P3] 工作台 lowStock 与库存预警列表的筛选条件不一致

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-07-admin-dashboard.sql:34-40`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：工作台统计所有在售 SKU（sku.active/product.active/库存≤阈值），但点击队列进入 /admin/products?view=stock&status=warning 时，admin/api/products.js:178-184 的 availability 额外要求 price_gbp > 0。面料草稿允许保存 price_gbp=0 的 SKU（lib/fabric.js:538-546），active 面料商品也可以同时存在 0 价和正价 SKU（fabricPublishErrors 只要求至少一个正价 SKU）；这些 0 价 SKU 会被工作台计入“库存预警”，却在列表中被过滤掉，导致徽标数字与打开后的行数/分页总数对不上。
- 建议：统一口径：在 2026-11-07-admin-dashboard.sql 的 admin_dashboard() 和 2026-12-13-admin-profit.sql 的 admin_paid_dashboard() 的 lowStock 子查询加 and s.price_gbp > 0；或从 availability() 去掉 .gt(prefix + 'price_gbp', 0)（后者会影响商品计数，需同时评估）。建议前者，并加测试：active product + price 0 + stock 0 的 SKU 不计入 lowStock。

#### [P3] 11-30 迁移去重与建唯一索引之间可被并发写入插入重复行

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-30-tracking-archive-integrity.sql:10-20`
- 类别：race-condition · 验证：CONFIRMED
- 影响：11-30 在 DELETE 之后才 create unique index（第 19-20 行），两条语句之间事务只持有 RowExclusive 锁，不阻塞并发 INSERT。若发货接口（app/api/admin/ship/route.js 直接 insert tracking_events）或旧归档代码在此期间插入与现有行完全相同 key 的记录，CREATE UNIQUE INDEX 会因重复值失败，整个迁移回滚。12-01 的 DROP INDEX 会拿 ACCESS EXCLUSIVE，反而没有这个窗口。
- 建议：在 11-30 的 DELETE 前执行 lock table public.tracking_events in access exclusive mode;（或 share row exclusive），把去重与建索引置于同一排他窗口；迁移前也可短暂停写 tracking_events。12-01 重新加约束时同样建议显式 lock table ... in access exclusive mode 并设置 set local lock_timeout，避免排队阻塞线上 tracking 查询。

#### [P3] customer_summary 创建与权限回收不在事务中，revoke 也未覆盖 PUBLIC

- 位置：`apps/onesilkribbon/supabase/migrations/2026-09-02-customer-summary.sql:12-36`
- 类别：security · 验证：UNCERTAIN（文件确实没有 begin/commit，revoke 也只点名 anon/authenticated；但 Supabase SQL Editor/CLI 通常把多语句作为单个隐式事务执行，且新环境先跑的 schema.sql 末尾已 revoke，真正的暴露窗口取决于是否用 psql -f 等逐条执行且 revoke 失败，无法从仓库严格证实。原修复（加事务、补 public）作为 P3 加固建议仍然合理。）
- 影响：迁移没有 begin/commit，create view（第 12 行）与 revoke（第 32 行）是两条独立语句；用 psql -f 等自动提交方式执行，或 revoke 因权限/锁失败时，视图会保留 Supabase 默认授予 anon/authenticated 的 SELECT，暴露全部客户邮箱、姓名、消费额。revoke 只点名 anon/authenticated，若历史上有人 GRANT 给 PUBLIC，重跑不会收回。SQL Editor/CLI 若把整个文件包成一个事务则窗口不存在，因此概率取决于执行方式。
- 建议：在文件首尾加 begin;/commit;，并把回收改为 revoke all on public.customer_summary from public, anon, authenticated;；2026-11-07-customer-identity.sql:57 和 schema.sql:416 的同样语句也加 public。最好 create view 后立刻 revoke，再做其他 DDL，并在 database-bootstrap.test 中断言 anon/authenticated 对 customer_summary 的 SELECT 为 false。

#### [P3] 四个测试未覆盖跟踪轨迹脱敏和客户视图权限

- 位置：`apps/onesilkribbon/tests/pii-erasure.test.cjs:136`
- 类别：testing · 验证：CONFIRMED
- 影响：pii-erasure.test 只验证 orders/payment_* 等表的脱敏，测试夹具从未插入 tracking_events，表清单也不含它，所以 Finding 1 的 PII 残留不会被发现。另外没有测试断言 anon/authenticated 不能 SELECT customer_summary/customer_directory、不能 EXECUTE admin_dashboard/admin_paid_dashboard/archive_tracking_events；database-bootstrap.test 只检查 orders/products 的权限。权限回收写错时 CI 仍会全绿。admin-dashboard.test 的 route harness 还把 admin_paid_dashboard mock 成 PGRST202，生产实际使用的 RPC 路径没有被这四个测试覆盖（profit-migration.test 只断言 sales.today 一个值）。
- 建议：在 pii-erasure.test 插入一条含姓名/地址的 tracking_events，删除后断言 message/location 已清空且行仍存在；在 database-bootstrap.test 增加 has_table_privilege('anon','customer_summary','select') = false、has_table_privilege('authenticated','customer_directory','select') = false、has_function_privilege('anon','admin_dashboard()','execute') = false，以及 service_role 对应为 true；在 admin-dashboard.test 增加 admin_paid_dashboard 存在的分支和 paid_at 跨窗口用例。

<details><summary>本维度未能覆盖/存疑</summary>

- 未读取生产数据库，无法确认迁移是否已执行、是否存在重复 tracking_events、customer_email 是否曾为 NULL、实际 PostgreSQL 版本；所有结论基于仓库代码与 PGlite 复现。
- orders.customer_email 在 schema.sql:65 及历史 schema 中均为 NOT NULL，coalesce(o.customer_email,'unknown') 在合规库中不可触发；若旧库曾手工放开 NULL，这些订单会被 customer_summary 合并为 'unknown'，再被 customer_directory 的 order_rollup（2026-11-25-customer-directory-and-erasure.sql:23）过滤掉，后台既看不到也无法按邮箱删除，需单独确认。
- admin/api/_helpers.js:5-7 的 isMissingRpc 同时覆盖 PGRST202 和 42883，dashboard.js 的回退不止 PGRST202；但 admin-dashboard.test 只 mock 了 PGRST202，42883 分支无测试。
- schema.sql 未定义 admin_dashboard/admin_paid_dashboard/claim_guest_orders/customer_directory；新库必须按 MANIFEST 跑完 40 条迁移（CI 与 DEPLOY 均如此），仅执行 schema.sql 时 /api/admin/dashboard 与 /api/admin/customers 会 500，目前没有运行时探测或降级。
- 未在后台代码中找到独立的“面料库存 < 1 米”判定；StockView/ProductEditor 只校验 0.1 米精度，low_stock_threshold 是同时用于件与米的单一整数（默认 3）。若业务希望面料按 1 米安全线预警，需要单独口径。
- NULLS NOT DISTINCT 需要 PostgreSQL 15+；仓库未声明生产 PG 版本（CI 使用 supabase CLI 2.65.5），低于 15 时两条 tracking 迁移会直接失败。
- tracking_events_unique_point 的 btree 条目包含最多 1000 字符的 message；多字节 CJK/emoji 可能超过 PostgreSQL 约 2704 字节的 btree 上限并导致插入失败，未做运行验证。
- customer_directory 每次后台客户列表请求被查询 3 次（列表 + all/registered count），每次都会重新聚合全部 orders/user_profiles/subscribers；当前数据量小，未做性能基准，数据量大时可考虑 lower(btrim(customer_email)) 表达式索引或物化视图。
- MANIFEST.md:53 的“所有迁移只新增表、列、索引、函数和策略”与 2026-11-30/2026-12-01 会 DELETE tracking_events 重复行并 DROP INDEX 不符；已作为文档风险记录，未单列为 finding。
- customer_summary 在 schema.sql:270-283、2026-09-02-customer-summary.sql:12-27、2026-11-07-customer-identity.sql:42-55 三处重复定义，存在口径漂移风险；已作为可维护性风险记录，未单列为 finding。
- admin/api/products.js（只读到 1-350、380-470）、admin/pages/products/ProductEditor.jsx（只读了库存/精度相关片段）、admin/api/maintenance.js（前 60 行）、admin/api/orders.js（部分）、lib/fabric.js（部分）、lib/product-variants.js（前 100 行）、lib/payment-orders.js（前 60 行）、admin/pages/settings/SettingsPage.jsx（60-110 行）、.github/workflows/ci.yml（55-95 行）、DEPLOY.md（150-190 行）未完整读取，商品编辑器和面料库存语义仍可能有未覆盖分支。
- 只运行了任务指定的四个测试文件（15 项全部通过），未运行全量测试套件；tracking-archive.test、migration-upgrade-paths.test 等仅静态阅读。

</details>

### gap-product-query-semantics · 商品/库存 PostgREST 查询语义与分页一致性验证

#### [P2] Google Feed 商品查询未分页，活跃商品超过 1000 时静默丢失商品

- 位置：`apps/onesilkribbon/app/api/google-feed/route.js:82-85`
- 类别：pagination · 验证：CONFIRMED
- 影响：Supabase/PostgREST 项目默认 Max Rows=1000（apps/onesilkribbon/admin/api/_helpers.js:14-16 也明确按 1000 行上限处理），这里没有 range/limit/keyset 分页，products 会被静默截断；后续第 98-101 行的 SKU 查询又只针对这最多 1000 个 productId。结果：活跃商品超过 1000 时，Feed 仍返回 200 且 XML 合法，但被截掉的商品及其全部变体从 Merchant Center 消失，没有任何报错。另外第 98-101 行把全部 productIds 一次拼进 .in()，1000 个 UUID 约 37KB URL，可能触发 Supabase 网关的 URL 长度限制并使整个 feed 回退为空 RSS。
- 建议：按 apps/onesilkribbon/app/sitemap.js:31-45 的 keyset 模式分页读取商品：.order('id').limit(500)，循环用 .gt('id', cursor)，直到 data.length < 500。SKU 侧不要全量 .in(productIds)：改为 .order('id').limit(500) 的 keyset 遍历全部 is_active SKU（.gt('id', lastId)），再按活跃 productId 集合分组；若保留 .in()，每批最多 100-200 个 id。新增测试：fake 客户端返回 1001 个 active 商品时断言第二页被请求且 feed 包含全部变体。

#### [P2] 库存搜索按可变 stock_qty 排序做 offset 分页，跨页读取会重复或漏行

- 位置：`apps/onesilkribbon/admin/api/products.js:203-216`
- 类别：pagination · 验证：CONFIRMED
- 影响：库存表格选择“库存从低到高”并带搜索词/面料筛选时，stockList 走内存分支（第 216 行），用 productSkus 按 80 个商品一批读取 SKU。productSkus（第 48 行）在 stock_qty 排序之上追加 id，并以 offset 分页；两次分页请求之间只要订单扣库存或后台补货，行的排序位置就会跨过页边界。用仓库内 PGlite 复现：2000 行、offset 0/1000 两次读取之间把第 1 页的一行补货到队尾，得到重复 id=2000、缺失 id=1000，而两次 count 相等，productSkus 的 expected===count 校验检测不到，直接返回“完整”数据。页面会显示重复/缺失 SKU，管理员可能漏补货；非搜索的服务器分页（第 229 行，sort=qty）在用户翻页之间也有同类漂移。
- 建议：在该分支不要用可变排序键做分页：给 stockList 的 query() 增加 scan 参数，scan=true 时跳过 .order('stock_qty') 和 .order('sku_code')，只保留过滤条件，由 productSkus 统一追加不可变的 .order('id')；取全后继续用第 224-225 行的 results.sort 在内存排序。sku_code 也可被编辑，不能作为分页排序键。若保留服务器端 sort=qty 分页，应改为以 (stock_qty, sku_code, id) 为游标的 keyset 分页，或用单条 RPC 在数据库内完成过滤+排序+分页。补充测试：模拟两次分页之间修改 stock_qty。

#### [P2] 集合页全量拉取活跃商品未分页，超过 1000 行时集合计数和集合可见性静默失真

- 位置：`apps/onesilkribbon/app/collections/page.jsx:22-23`
- 类别：pagination · 验证：CONFIRMED
- 影响：该查询把全部 active 商品读进内存后按 collection 计数并决定哪些集合出现在 /collections。Max Rows=1000 时会静默截断：每个集合的 count 偏小；某个集合的商品若全部落在截断之外，整个集合入口会消失。同类未分页扫描还出现在 app/page.jsx:24（商品）与 49（SKU）、app/collections/silk-ribbons/page.jsx:20、app/collections/silk-fabric/types/[type]/page.jsx:24、app/collections/[slug]/page.jsx:32 与 97，规模超过 1000 时都会悄悄少商品/少计数。search-discovery.test.cjs 的集合测试用 mock 直接返回全部商品，无法发现截断。
- 建议：给集合页加 keyset 分页（参考 app/sitemap.js:31-45 的 readPublishedRows：.order('id').limit(500)，.gt('id', cursor) 直到不足一页），再在内存聚合计数；或对每个集合单独 select('id', {count:'exact', head:true}) 取计数。对首页、丝带 hub、面料类型页、系列页的同类查询一并分页。补一个 fake 客户端返回 >1000 行的回归测试，断言 counts 和集合列表完整。

#### [P2] 库存搜索对单字符查询执行全目录商品+SKU 扫描，按键即触发

- 位置：`apps/onesilkribbon/admin/api/products.js:209-216`
- 类别：performance · 验证：CONFIRMED
- 影响：ProductList 的 SearchInput（admin/ui/index.jsx:178-184）没有最小长度，只做 250ms 防抖；q 为单个字符时 stockList 会 fetchAll 拉取所有匹配商品（每页 1000），再按 80 个商品一批把所有 SKU 全部读入内存（第 215-223 行），排序后只切片显示 30 行。商品/SKU 越多，单次请求越慢、内存越大，且每次输入都会重复；可能在 Supabase 超时或拖慢后台。
- 建议：在 stockList 服务端加最小查询长度（与 /api/search 的 q.length >= 2 一致）：q.length === 1 时返回空结果并附提示，或返回 400；前端 SearchInput 同步加 minLength=2 提示。中长期把“过滤+排序+分页”下沉到 RPC/视图，例如 admin_stock_page(q, status, sort, offset, limit) 一次返回当前页和 total，避免把全目录读进 Node。

#### [P3] productSkus 的 10 万行硬上限会让大型 SKU 读取直接 500，且错误信息不可操作

- 位置：`apps/onesilkribbon/admin/api/products.js:47-56`
- 类别：pagination · 验证：CONFIRMED
- 影响：当单个查询（例如一个超大规格商品，或库存搜索的一批 80 个商品）超过 100,000 个 SKU 时，循环退出并返回 'Incomplete SKU read'（第 56 行）；调用方抛错，GET /api/admin/products 变成 500，后台只看到“加载失败”。这是硬上限而非暂时错误，重试无法解决，且上限没有在 UI 或错误消息中说明。
- 建议：把上限提为命名常量，超限时返回 422/400 和明确 code/message（如 {code:'sku_result_too_large', error:'结果超过 10 万行，请缩小搜索范围'}），不要用通用 Error；或在 RPC/视图里完成分页，取消应用层全量缓冲。为超限路径加测试（fake 返回 count=100001）。

#### [P3] 后台商品/库存搜索只查 product_skus.colour，旧数据的 attributes 颜色搜不到

- 位置：`apps/onesilkribbon/admin/api/products.js:89-91`
- 类别：search · 验证：CONFIRMED
- 影响：前台把 SKU 颜色解析为 colour 列优先、attributes.Colour/Color/颜色 兜底（lib/fabric.js:491-499），lib/product-variants.js:82-85 也注明旧导入 SKU 可能只在 attributes 里存 COLOR/WIDTH。后台搜索却只 ILIKE colour 列；库存搜索的 JS 过滤（第 220 行）也只检查 row.colour，不检查已经选出的 row.attributes。因此搜索框承诺的“名称、颜色、SKU”对这类 SKU 会返回空，商品可能被误判不存在。
- 建议：在数据库增加稳定的搜索列（generated column 或索引视图），统一覆盖 colour 与 attributes 的 Colour/Color/COLOR/color/颜色 等旧键（product-variants.js:81-82 明确旧导入可能用全大写 COLOR），让 sku_match/colour_match 与 stockList 的 JS 过滤都使用它；补充测试：SKU colour='默认'、attributes={COLOR:'China Red'} 时搜 'China Red' 能命中。

#### [P3] 三个测试文件没有固定 PostgREST 嵌入/计数/分页语义，回归不会被发现

- 位置：`apps/onesilkribbon/tests/product-stock-views.test.cjs:12-18`
- 类别：testing · 验证：CONFIRMED
- 影响：fake fetch 永远返回 Content-Range: */data.length，count 与返回行数相等，所以 productSkus 的多页逻辑、10 万上限、跨页 stock_qty 漂移从未被执行；现有断言只覆盖 URL 参数（stock_qty 区间、offset、order），没有断言 q 搜索的 or=(sku_match.not.is.null,colour_match.not.is.null)、!inner 计数或 Google Feed 分页。search-discovery.test.cjs 完全没有引用 app/api/search/route.js；storefront-data-reliability.test.cjs 也没有后台商品搜索。实际运行这三个文件共 22 个测试全部通过，但没有一个能发现上述问题。
- 建议：扩展 product-stock-views.test.cjs 的 fake fetch：按 offset/limit 切片返回，并让 Content-Range 的 total 大于当前页，模拟两页；增加断言 or 参数包含 sku_match.not.is.null/colour_match.not.is.null；增加 view=counts 断言 empty_sku 为 !inner 且总数直接来自 count；增加 google-feed 测试（1001 个 active 商品时断言第二页请求）；用 @electric-sql/pglite 加集成测试复现 EXISTS 父行计数与分页漂移（或在 CI 跑真实 PostgREST）。

<details><summary>本维度未能覆盖/存疑</summary>

- 已验证（非缺陷）：顶层 .or('sku_match.not.is.null,colour_match.not.is.null') 会把嵌入过滤提升为父行过滤。依据是 PostgREST 官方文档 resource_embedding.rst 的 “Null filtering on Embedded Resources / OR filtering across Embedded Resources”（actors=not.is.null 等价于 !inner，且 or=(directors.not.is.null,actors.not.is.null) 直接过滤顶层 films），以及 PostgREST v16.8 Plan.hs 的 addNullEmbedFilters 会把嵌入别名的 is.null/not.is.null 改写为 CoercibleFilterNullEmbed，主查询渲染为嵌入聚合别名 IS DISTINCT FROM NULL（SqlFragment.hs:425），count 查询渲染为 EXISTS。用仓库内 @electric-sql/pglite 复现：两个商品分别靠 SKU colour 与 product.name 命中时父行计数为 2/2。后台商品搜索因此只返回命中 SKU/颜色/名称的商品，分页和计数按商品行，不会因一商品多 SKU 而膨胀。
- 已验证（非缺陷）：PostgREST !inner + count:'exact' 按父行计数。依据是 PostgREST v16.8 QueryBuilder.hs readPlanToCountQuery 的注释与实现——INNER JOIN 在 count 查询里改写为 WHERE EXISTS，嵌套的 null-embed 也走 EXISTS。PGlite 复现：一个商品有 3 个匹配的售罄 SKU 时，EXISTS 父行计数=1，朴素 inner join=3。因此库存视图 out/low（根表 product_skus）和 view=counts（根表 products）的计数不会被一对多 join 放大。
- 语义验证方式说明：仓库根 @supabase/postgrest-js 2.100.1 只是 URL 构造器，无法验证服务端语义；本次以上游 PostgREST v16.8 源码/文档 + 仓库内 PGlite 复现为准。线上 Supabase 的 PostgREST 版本未能直接查询，但这两项行为自 v9/v10 起长期稳定，风险低。另：/api/search 完全没有使用嵌入过滤（只对 name/description/collection 做 ilike），所以“是否只返回命中 SKU 的商品”这个问题对它不适用；如果希望前台搜索也能按 SKU 编码/颜色命中，需要另行扩展该 route。
- 未完整逐行覆盖的同类风险：除集合页和 Google Feed 外，首页（app/page.jsx:24、49）、丝带 hub（app/collections/silk-ribbons/page.jsx:20）、面料类型页（app/collections/silk-fabric/types/[type]/page.jsx:24）、系列页（app/collections/[slug]/page.jsx:32、97）也存在未分页的商品/SKU 全量查询，超过 Max Rows=1000 会静默少数据；系列页 SKU 价格循环还按可变的 price_gbp 做 offset 分页。本维度只逐行核实了集合页与 Feed，其余按同一模式列入修复建议。
- 观察（未列为 finding）：后台商品搜索的响应会把 sku_match/colour_match/empty_sku 三个嵌入的完整 SKU 行（含 attributes/images 等全部列）原样返回，而列表实际用 skuGroups 另取 SKU；大商品会显著增大 JSON。建议把只用于过滤的嵌入裁剪为 id 或空嵌入。
- 观察（未列为 finding）：库存表格 sort=qty 的搜索路径在内存里用 Number(stock_qty) 排序（null 变成 0），服务器路径用 stock_qty.asc.nullsfirst；同一批数据在两条路径下 null 库存的先后顺序不一致。
- 文件覆盖说明：admin/pages/products/ProductList.jsx、product-presentation.js、lib/fabric.js、app/collections/[slug]/page.jsx、app/page.jsx、app/sitemap.js、admin/ui/index.jsx 等仅按需读取了相关片段，未完整通读，因此只把它们用作交叉证据，没有据其单独下结论。

</details>

### gap-payment-refund-pii-tests · 支付/退款/隐私未读测试规范补审

#### [P1] PayPal PAYMENT.CAPTURE.REVERSED 事件被 status!='COMPLETED' 分支 200 静默丢弃

- 位置：`apps/onesilkribbon/app/api/paypal/webhook/route.js:117-122`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：PayPal 撤销已捕获款项时，PAYMENT.CAPTURE.REVERSED 的 resource 是 capture 且 status='REVERSED'，会命中第 122 行直接 200 ACK：payment_refunds、refund_requests、orders 状态全不更新，订单仍是 paid/shipped 可继续发货，而钱已被 PayPal 退回，后台退款列表/对账完全看不到。11 个测试文件没有任何 REVERSED 用例（全仓库仅 DEPLOY.md:145 与该行出现该字符串），此分支无断言。附带的 capture lookup 状态白名单（第 209-212 行）同样不含 REVERSED，若 REFUNDED 事件引用的 capture 已撤销会抛出 503 并反复重试直至 PayPal 停止重投，证据仍然丢失。
- 建议：按 finding 的方向拆分 REFUNDED/REVERSED 状态门并用 resource.id 取 capture；额外用 capture 维度做幂等（例如记录前查该 capture 已有全额退款，或以 cumulative checkpoint 形式写入），避免 PayPal 同时投递 REFUNDED 与 REVERSED 时同笔钱被计两次。

#### [P1] Stripe 退款映射时 paymentIntents.retrieve/查库失败被 catch 吞掉，事件以 200 确认后不再重投

- 位置：`apps/onesilkribbon/app/api/stripe/webhook/route.js:103-112`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：退款在 checkout.session.completed 之前到达时，本地订单只存 cs_ id，只能靠 paymentIntents.retrieve 的 metadata 找到订单；该调用或其中 stripeOrderForPayment 的数据库查询一旦瞬时失败（超时/5xx/DB 错误），异常被第 110 行吞掉，第 112 行 continue，循环结束仍返回 {received:true} 200。Stripe 把 200 视为已处理，不会重投，这笔退款永远不会写入 payment_refunds，订单保持 paid 并可能发货；注释声称会靠 Stripe redelivery 重试，与实际 200 行为矛盾。refund-webhook-mapping.test.cjs:6-45 只覆盖 retrieve 成功路径，失败分支无断言。
- 建议：仅吞掉表示 PaymentIntent 不存在的 Stripe 404/resource_missing；其它异常重新抛出由外层返回 503，让 Stripe 重投（可先记标志，循环结束后统一 503）。补 retrieve 超时→503 且 refunds 为空、retrieve 404→200 不记账两条测试。

#### [P2] PayPal INSTRUMENT_DECLINED 422 响应体被丢弃，买家无法改用其他付款方式

- 位置：`apps/onesilkribbon/lib/paypal-payment.js:200-212`
- 类别：payment-flow · 验证：CONFIRMED
- 影响：PayPal capture 返回 422 且 details[].issue='INSTRUMENT_DECLINED' 时（PayPal 官方要求让买家回到 PayPal 重新选择付款方式），代码只用 response.ok 判断、完全不读错误体；随后 readProvider 仍返回 APPROVED 且没有 capture，第 210-212 行抛 'PayPal payment not completed or identity mismatch'，/api/paypal/capture 给买家 503 文案 'Payment verification is pending… Do not pay again'。订单保持 pending，库存与优惠券预占持续占用，买家刷新只会用同一资金源重复失败，无法在本单换卡支付。全仓库 grep 不到 INSTRUMENT_DECLINED，11 个测试文件均无该分支。
- 建议：除解析 422+INSTRUMENT_DECLINED 并 303 回 PayPal 重新选资金源外，还应在失败时把 checkout_reservations 从 capturing 回退为 active（或增加 stale-capturing 清理），否则买家不返回时库存/优惠券永不过期；测试应断言回退后的 active、订单仍 pending、无 payment_receipts。

#### [P2] PII 清除未覆盖 payment_notifications/payment_checkouts 里 order.notes 自由文本

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-06-pii-erasure-and-order-closing.sql:69-87`
- 类别：privacy · 验证：CONFIRMED
- 影响：payment_notifications.payload 由 {order: to_jsonb(orders), items} 生成（2026-10-14-payment-reliability.sql:138-139），to_jsonb 包含 notes；历史 Stripe 订单被重新 prepare 时 payment_checkouts.snapshot 也会带 notes。v_pii 不含 'notes'，erasure 只把 orders.notes 置 null（第 98 行），payload.order.notes 与 snapshot.order.notes 里的自由文本（管理员可能写入客户邮箱、电话等）在 GDPR 删除后仍永久保留。pii-erasure.test.cjs:92-129 只断言 orders.notes=null，未断言这两份 JSON。
- 建议：在 v_pii 数组加入 'notes'（若备注有对账价值，可先迁移到无 PII 的独立列再删除）。对 snapshot/payload 的 order 对象统一执行 - v_pii。补测试：把 payload.order.notes 与 snapshot.order.notes 设为 'VIP customer@example.com'，erasure 后两者均为 undefined。

#### [P2] PII 清除未覆盖 tracking_events.message/location，手动送达会把客户城市写入 location

- 位置：`apps/onesilkribbon/supabase/migrations/2026-11-06-pii-erasure-and-order-closing.sql:78-107`
- 类别：privacy · 验证：CONFIRMED
- 影响：anonymize_customer_payment_evidence 只清 payment_checkouts/payment_notifications/payment_receipts/paypal_sessions/orders.notes/refund_requests/email_log，没有 tracking_events。后台手动标记送达时把客户城市写进 location（admin/api/orders.js:218），AfterShip 归档还写入 cp.message/cp.location（app/api/tracking/route.js:178-193）。erasure 后 orders.shipping_city='—'，但 tracking_events 仍保留城市和轨迹自由文本，属于未删除的个人数据；pii-erasure.test.cjs 与 gdpr-erasure-coverage.test.cjs 都没有创建 tracking_events 行。
- 建议：清洗 tracking_events 时不要把所有 message 统一置为 '[redacted]'：tracking_events_parcel_identity_key 含 message，同一 order/tracking_number/carrier/event_time 下多条不同 message 会撞唯一键导致整个删除事务失败；应删除轨迹行，或使用含行 id 的唯一脱敏值，location 置 null。

#### [P3] 退款排序测试的固定迁移清单停在上线前，未加载零元守卫版 order_has_full_refund

- 位置：`apps/onesilkribbon/tests/refund-payment-ordering.test.cjs:61-71`
- 类别：maintainability · 验证：CONFIRMED
- 影响：两个核心退款排序/去重测试手工列迁移且止于 2026-12-01-refund-evidence-dedup.sql；MANIFEST #36 的 2026-12-01-refund-zero-total-guard.sql 会再次替换 order_has_full_refund（零元订单不得判满）。测试库函数与生产最终函数不同，后续对零元守卫的修改不会在这些用例中生效，测试全绿不能证明生产语义；零元场景目前只在 migration-upgrade-paths.test.cjs:117 覆盖。refund-payment-ordering-fabric.test.cjs:28-40、payment-refunds.test.cjs:23-28 同样漏载。
- 建议：最小改动是在三个清单末尾追加 2026-12-01-refund-zero-total-guard.sql 并补 total_gbp=0 用例；若改为像 paypal-refund-recovery.test.cjs 从 MANIFEST 全量执行，需先加载 supabase/schema.sql 并创建 auth 角色/schema，否则现有手工最小 schema 会因缺少对象失败。

<details><summary>本维度未能覆盖/存疑</summary>

- 已由本组测试固定的风险（总报告可去重）：PayPal 退款先于支付完成时经 session/PaymentIntent metadata 映射；capture lookup 超时/5xx/400/非法 JSON 均 503 可重试、404 视为无关、无 related order 503；重复回调保持同一 refund id；整单退款先于/晚于支付完成、多笔部分退款求和、外部退款不回补库存、重复回调不降级、PayPal 重复退款；checkpoint 与逐笔退款不重复相加、跨路径同 id 去重、金额/币种/渠道不符拒绝；Stripe claim 活跃时 recovery 不释放、claim 过期后可重试、begin_stripe_creation 拒绝已释放订单；退款状态不一致列表与缺 RPC 回退；争议通知去重/新状态/失败重试/claim 令牌/超时重试；订单快照、收据 evidence、paypal_sessions、refund_requests.reason、email_log 的 PII 脱敏以及零订单账号/纯订阅客户删除。
- 未断言分支清单：PayPal 无 captureId、金额/币种非法被静默 ACK；capture lookup 返回 body.id 与事件不符（503）；Stripe refund.updated 事件与 charge.refunded 内联 refunds 数组分支；退款回调落在 shipped/delivered 状态、订单已 refunded 后的再次回调；非 GBP 退款与 p_full=true 的组合；record_external_refund 返回的 refund_kind/provider_full/refunded_pence 未被所列测试直接断言（仅被 order_effective_refund_pence 间接覆盖）。
- PGlite 单连接会串行执行：paypal-refund-recovery.test.cjs:393-412 与 dispute-alert-retry.test.cjs:303-307 的 Promise.all 并非真正并发，AUDIT-FIXES.md:23 也已声明这一点。这些“并发”用例只验证顺序语义，生产中的交错竞态仍依赖 SQL 行锁/原子 UPDATE，未在测试中锁死。
- payment_refunds.evidence 目前只写入 charge_id/refund_id/status（Stripe）与 event_id/capture_id/refund_status、cumulative_refunded_pence（PayPal），未发现 PII；erasure 函数确实不更新该表，pii-erasure 测试也未断言它。admin_audit_log.detail 只写 auditEmail 的 16 位哈希或计数（admin/lib/audit.js:6-21、admin/api/customers.js:44-46），未发现客户明文 PII，同样未纳入 erasure 测试。
- payment-recovery-mismatch.test.cjs 只覆盖 GET 的 refund_state_mismatches 与缺 RPC 回退，未覆盖 verifyAdmin 鉴权、POST 的 dispute 重试与 payment review 分支。
- refund_state_mismatches 与 order_effective_refund_pence 的 SQL 实现由 migration-upgrade-paths.test.cjs（不在本轮文件清单）覆盖，含零元订单与 legacy checkpoint 缺 payment_id 的分组，因此这些风险不是完全无测试。
- 未发现其它测试断言与已审源码直接矛盾；唯一明显矛盾是 Stripe route 第 110 行注释声称会靠 webhook redelivery 重试，但实际路径返回 200（已列为 finding）。
- PAYMENT.CAPTURE.REVERSED 的 resource 形状按 PayPal webhook 约定（resource_type=capture、status=REVERSED）判断，仓库内没有该事件样例/测试可核对；代码层面该 status 门必定丢弃，故 finding 1 置信度标 high，但事件形状依据外部 API 约定。
- 按任务要求未执行 npm test、未修改任何文件；全部为只读静态核对。

</details>

### gap-abuse-rate-limiting · 反滥用、限流与公开端点安全维度补审

#### [P1] 未认证的 /api/stripe/create-checkout-session 可批量创建会话并锁死库存

- 位置：`apps/onesilkribbon/app/api/stripe/create-checkout-session/route.js:20-25`
- 类别：anti-abuse · 验证：CONFIRMED
- 影响：接口不要求登录，requestKey 由客户端提供且只用于同一请求的幂等；攻击者每次换一个 UUIDv4 就能生成新订单并调用 prepareStripeOrder → prepare_payment_checkout，后者在 supabase/migrations/2026-10-14-inventory-coupons.sql:90-101 立即扣减 product_skus.stock_qty 并写入 checkout_stock_reservations。Stripe 会话有效期 45 分钟，攻击者用合法 SKU 循环下单但不付款即可把热门 SKU 库存扣到 0；此后真实买家在 order-pricing 的库存检查处直接看到 only N left，无法结账。45 分钟后 Stripe 会话过期、库存释放，攻击者再重复一轮即可长期阻塞销售；同时会产生大量 pending 订单、占用 max_uses 优惠码的预留额度（inventory-coupons.sql:75-78）并消耗 Stripe 会话创建配额。
- 建议：在 app/api/stripe/create-checkout-session/route.js 的 POST 入口、claimCheckout 之前加服务端配额：1) 新增 SQL RPC `consume_checkout_budget(p_ip_hash,p_email_hash)`，用 pg_advisory_xact_lock 串行化，限制每个 IP 10 分钟最多 5 次、每 IP 同时 active/pending 预占最多 5 个、每个邮箱 45 分钟内最多 2 个 pending 订单；2) IP 从部署层可信的 x-forwarded-for 首跳取，只存加盐哈希，缺失时归入 unknown 桶；3) 匿名请求要求 Cloudflare Turnstile token 并由服务端调 siteverify 验证；4) 超限返回 429 + Retry-After，且不要先插入 checkout_requests，避免限流拒绝也留下记录。边界：已登录且邮箱已验证的用户可放宽到 10 次/10 分钟；已付款订单不计入 pending；限流检查失败时应 fail-closed（拒绝）而不是放行。

#### [P2] 联系表单的“先查后发”频率限制可被并发绕过，全站配额也可被单人耗尽

- 位置：`apps/onesilkribbon/app/api/contact/route.js:68-72`
- 类别：race-condition · 验证：CONFIRMED
- 影响：三道限制都在发送前独立查询 email_log，而 email_log 要等 sendEmail 收到 Resend 响应后才写入（lib/email.js:44-70），检查与写入不在同一事务。并发 N 个请求会同时读到 0，全部越过 ENQUIRIES_PER_HOUR=30、AUTOREPLIES_PER_HOUR=20、AUTOREPLIES_PER_ADDRESS_PER_DAY=2；攻击者一次并发即可给同一邮箱灌几十封自动回复，并给 song@onesilkribbon.com 灌大量垃圾留言、消耗 Resend 配额与发件声誉。另因 30/h 是全站配额，单个 IP 发满 30 条后所有真实客户在接下来一小时都会收到 429；而 `victim+1@example.com`、`victim+2@example.com` 这类 plus 地址会被当作不同地址，进一步绕过按地址上限（仍受全站 20/h 限制）。
- 建议：新增 `contact_rate_events(kind,key,created_at)` 表与 `consume_contact_budget(p_kind,p_key,p_window_seconds,p_limit)` SECURITY DEFINER RPC：在事务内 `perform pg_advisory_xact_lock(hashtextextended(p_kind||':'||p_key,0))`，count 后若无超限则 insert 并返回 true；发送前先成功消费配额，发送失败不回滚（否则失败重试可绕过）。至少配置：owner 全局 60/h、owner per-IP 5/h、autoreply 全局 40/h、autoreply per-email 2/24h、autoreply per-IP 5/h。IP 取可信 x-forwarded-for 首跳并加盐哈希，缺失时用 unknown 桶。超限时自动回复静默跳过（保持现有对外响应），owner 配额返回通用 429；再加 Turnstile 或轻量挑战，蜜罐保留。边界：plus 地址应归一化（去掉 @ 前的 +tag）后再计入 per-email 桶。

#### [P2] 订阅接口只有全站 100 封/小时的松上限，可向任意邮箱发信并耗尽 Resend 配额

- 位置：`apps/onesilkribbon/app/api/subscribe/route.js:72-76`
- 类别：anti-abuse · 验证：CONFIRMED
- 影响：prepare_subscription_email（supabase/migrations/2026-10-14-subscription-safety.sql:35-43）只有全站 100 次/小时和同一邮箱 60 秒/3 次每天两道限制，调用方没有传 IP，也没有验证码。攻击者用脚本轮换 100 个任意邮箱，每小时可让本站向这些地址发送订阅验证邮件，24 小时可达 2400 封；`victim+1@`、`victim+2@` 等 plus 地址还能让同一收件箱在一天内收到多封。这会消耗 Resend 配额（低档/免费套餐很快耗尽）、制造退信和投诉，损害发件域声誉，进而影响订单确认、发货通知等事务邮件；单个攻击者也能耗尽全站 100/h 配额，让真实订阅者收到 429 与 Retry-After 3600。
- 建议：给 subscription_email_attempts 增加 `ip_hash text` 与索引；prepare_subscription_email 增加 `p_ip_hash` 参数，在现有 advisory lock 内增加 per-IP 5/h 和全局 30/h 上限（返回 limited + retry_after）；路由从可信 x-forwarded-for 首跳计算 `sha256(ip + 每日盐)` 后传入，只存哈希。同时在 POST 中校验 Cloudflare Turnstile（服务端调用 siteverify），未配置时至少保留 per-IP 上限。边界：已验证邮箱仍走 skip、不消耗发信额度；ip 缺失归入 unknown 桶；限流检查必须在 RPC 事务内完成，不能像 contact 那样先查后发。

#### [P2] 公开的 /api/coupon 是无频率限制的优惠码有效性/折扣预言机

- 位置：`apps/onesilkribbon/app/api/coupon/route.js:10-13`
- 类别：anti-abuse · 验证：CONFIRMED
- 影响：任何未登录请求都能用任意 items 试码，响应直接区分有效（valid:true + 规范化后的 code + discountAmount）与无效（400），且没有 IP/频率限制。营销码由店主在 admin/api/coupons.js:118-120 手工录入，没有最小长度或随机性要求（UI 占位符就是 SUMMER20），短字典码可被逐个验证；即使码不可猜，也能持续探测活动码是否启用/过期/达到 max_uses。每次请求还会产生最多 200 个 SKU 的 IN 查询及运费、优惠券查询，可被用于只读查询放大和 Serverless 成本消耗。
- 建议：在 app/api/coupon/route.js 的 POST 开头加 per-IP 限流（例如 20 次/分钟、200 次/小时，复用统一限流 RPC），超限返回 429 + Retry-After；失败响应统一为 `{valid:false}` 400，不区分“码不存在/过期/超次数”。更彻底：把优惠码预览并入结账流程，要求携带服务端签名的 cart key，公开接口只返回“将在结账时核验”。同时在 admin/api/coupons.js 创建/改名时拒绝长度 < 8 且不含随机段的营销码（保留存量码），并记录连续失败用于告警。边界：正常用户手输码最多几十次，阈值不要过低；不要按 code 单独限流，避免攻击者用限流封杀公共码。

#### [P2] 支付确认接口对任意 session_id 先调 Stripe，缺少本地预校验和限流

- 位置：`apps/onesilkribbon/app/api/payment-confirmation/route.js:26-30`
- 类别：anti-abuse · 验证：CONFIRMED
- 影响：这是一个未认证 GET；只要参数符合 `cs_` + 20-250 字符的正则，服务端就先向 Stripe 发起 checkout.sessions.retrieve（15 秒超时、重试 1 次），之后才查本地 orders。攻击者用随机 cs_ 字符串大量请求即可把本站当作 Stripe API 放大器：消耗 Stripe 读接口速率、占用 Next 实例连接和 CPU，在 Stripe 触发 429 时真实客户的支付成功回跳也会进入 503 pending 页面，影响订单确认与通知邮件。当前没有任何 IP 限流、负缓存或 success_url 签名。
- 建议：在 app/api/payment-confirmation/route.js 中把本地校验移到 Stripe 调用之前：先 `select payment_method,payment_intent_id,total_gbp,status from orders where order_number=?`；若 payment_method!=='stripe' 直接 failure；若 payment_intent_id 已等于传入 sessionId（创建流程 route.js:82-84 会写入 session.id）才继续；只有 payment_intent_id 为 null 且订单 pending 的 legacy 记录才允许 Stripe 查询，并对这类查询加 per-IP 限流（如 20/min）和 60 秒负缓存（同 sessionId 直接 400，不再请求）。success_url 可再加 `sig=HMAC(orderNumber|session_id)` 并先校验。边界：已 paid/shipped/delivered 的订单直接返回 confirmed，不再调 Stripe；5xx 不要做负缓存，避免把 Stripe 故障变成长期错误。

#### [P2] 物流查询每次请求都实时调用 AfterShip，无缓存/冷却，可放大外部成本与轨迹写入

- 位置：`apps/onesilkribbon/app/api/tracking/route.js:147-152`
- 类别：anti-abuse · 验证：CONFIRMED
- 影响：订单号+下单邮箱的双因子设计本身正确（订单不存在与邮箱不符返回同一 404），但校验通过后每次 POST 都会请求 AfterShip（8 秒超时），并把所有 checkpoints 通过 archive_tracking_events 逐条 upsert（单次最多 500 条；唯一约束保证幂等，但每次仍执行最多 500 次 INSERT ... ON CONFLICT）。任何下过单的客户（或拿到订单号+邮箱的人）循环请求即可持续消耗 AfterShip 配额/速率、拖慢 Next 函数并给数据库制造无意义的 upsert；当前没有按订单的缓存时间、请求冷却或 per-IP 限制，本地轨迹足够新时也不会跳过外部查询。
- 建议：在 tracking/route.js 的 POST 中：1) 先按订单+IP 限流（例如每订单 6 次/分钟、每 IP 10 次/分钟），超限时用本地 tracking_events/order 状态返回并带 stale:true，不要报错；2) 给 orders 增加 tracking_checked_at（或独立 tracking_cache 表），距上次 AfterShip 查询 < 10 分钟且订单未 delivered 时直接用缓存；3) 只有 checkpoints 产生新事件时才调用 archive_tracking_events，并只传新增点；4) 长期改为订阅 AfterShip webhook 推送，实时 GET 作为兜底。边界：缓存必须按 tracking_number+carrier 区分（沿用 currentShipment 规则）；外部失败时不要更新检查时间；管理员手动刷新可绕过冷却。

#### [P2] 退订后重新订阅时，welcome_coupon_claims.subscriber_id 唯一约束让 verify-email 永久 503

- 位置：`apps/onesilkribbon/supabase/migrations/2026-12-14-welcome-coupons.sql:41-42`
- 类别：data-integrity · 验证：CONFIRMED
- 影响：welcome_coupon_claims.subscriber_id 在 supabase/migrations/2026-10-14-inventory-coupons.sql:29 被定义为 `uuid not null unique references subscribers(id)`；而退订（app/api/unsubscribe/route.js:58-59 以及 admin/api/subscribers.js 的 PATCH）只把 subscribers.verified 置 false、清空 verify_token，不会删除 claim。用户退订后重新订阅会复用同一个 subscribers.id，verify-email 调用 claim_welcome_coupon 时按新 token 查不到旧 claim，走到这里插入时触发 23505 唯一冲突；verify-email 只把 P0001 当作无效 token（route.js:58-60），23505 会被外层 catch 转成 503。结果是该用户每次点击验证链接都返回“Verification is pending”，永远无法完成重新验证，也拿不到新欢迎券。
- 建议：在 claim_welcome_coupon（2026-12-14-welcome-coupons.sql）生成新码之前，先 `select * into v_claim from welcome_coupon_claims where subscriber_id=v_sub.id`；若已存在，则把 subscribers 置为 verified=true、status='active'、verify_token=null，并返回 `to_jsonb(v_claim)||jsonb_build_object('reused',true)`（不再发第二张券）。verify-email 路由需处理 reused=true：redirect 到 `/?verified=success`（不带 osr-promo）或发送“欢迎回来”而非券邮件。若产品上确实要重新发券，则把唯一约束改为 (subscriber_id) 的历史记录表并单独记录“每邮箱只发一次”，不要直接放开。边界：并发请求仍用 token advisory lock 串行；老 claim 已被客户数据删除则走正常插入；管理员手动恢复订阅（verified=true）不应再触发验证链接。

#### [P3] verify-email 用 GET 完成验证并发放欢迎券，邮件安全扫描器预取即触发

- 位置：`apps/onesilkribbon/app/api/verify-email/route.js:52-57`
- 类别：anti-abuse · 验证：CONFIRMED
- 影响：验证链接是邮件里的 GET URL，而 GET 会直接调用 claim_welcome_coupon：把 subscribers.verified 置 true、生成 coupons 记录，并在首次领取时发送欢迎券邮件（route.js:63-67）。Outlook/企业邮件网关/杀毒软件常会预取或沙箱打开链接，因此订阅可能在用户本人点击前就被确认，营销欢迎邮件被提前发出，影响同意（PECR/UK GDPR）语义并可能让扫描器日志/重定向记录里出现带券码的最终 URL。好消息是 claim_welcome_coupon 对已领取 token 幂等（2026-12-14-welcome-coupons.sql:10-13），用户之后再点仍会拿到同一 code，不会丢券；风险主要是未经人工动作完成订阅/发信。
- 建议：参照 lib/unsubscribe.js:33-36 的“先展示确认页”模式：GET /api/verify-email 只渲染一个带按钮的确认页（或 200 HTML 表单，method=POST action=/api/verify-email，隐藏 token），POST 才执行 claim_welcome_coupon 和发券；GET 不写库、不发信，并设置 Cache-Control: no-store。POST 保留现有幂等：已有 claim 时直接 redirect 到 `/?verified=success#osr-promo=<code>`，不重复发信。边界：旧邮件里的 GET 链接要能打开确认页而不是 400；POST 校验 Origin/Sec-Fetch-Site 防跨站触发；token 校验失败仍 redirect invalid。

#### [P3] 订阅接口的 skip 快路径造成可测量的响应时间差，可枚举已验证订阅邮箱

- 位置：`apps/onesilkribbon/app/api/subscribe/route.js:80-85`
- 类别：privacy · 验证：CONFIRMED
- 影响：注释明确想隐藏“该地址是否已验证”，但已验证地址走 request.skip 立即返回，未验证地址要额外执行一次 Resend HTTP 调用（lib/email.js:44-62）和一次 DB update，二者通常相差数百毫秒。攻击者对同一邮箱最多探测 3 次/天（RPC 的 per-email 上限），取最小值即可稳定判断该邮箱是否是本站已验证订阅者，形成客户名单枚举/隐私泄露；探测本身还会消耗该邮箱当天的订阅配额，并可使真实用户暂时收到 429。
- 建议：让响应时间与是否 skip 无关：在 POST 中统一把发信工作交给 next/server 的 after() 或队列（例如写入 subscription_email_jobs，由后台任务处理，deliveryKey 保持幂等），RPC 返回后立即返回相同的 `{ok:true}`；若必须同步发信，则对 skip 分支也等待固定基准时间并加随机抖动，但队列方案更可靠。边界：发信失败的重试仍依赖 deliveryKey；不要为时间一致而向已验证地址重复发信；per-email 3/24h 限制保留。

#### [P3] 后台登录依赖 Supabase 默认限流，缺少失败审计、告警与本地锁定

- 位置：`apps/onesilkribbon/app/admin-login/page.jsx:23-28`
- 类别：security · 验证：CONFIRMED
- 影响：登录完全在浏览器里直接调用 Supabase Auth，失败只在本地显示错误，不写 admin_audit_log（admin/lib/audit.js 仅提供业务操作记录，登录路径未调用），也不通知站主；仓库没有 Supabase Auth 的 rate-limit/锁定配置，实际防护取决于托管项目的外部设置。攻击者可用分布式 IP 对 ADMIN_EMAILS 里的邮箱做密码喷洒/撞库，站主无法从现有后台看到失败次数或异常来源；verifyAdmin（admin/auth.js:15-47）只校验邮箱，不检查 JWT 的 aal，若账号启用了 MFA 也不会被强制。
- 建议：1) 新增服务端 /api/admin-login（或 Supabase Auth hook）记录失败：以 sha256(email+ip+日期盐) 为键写入 auth_failures 表，5 次/15 分钟返回通用错误并邮件告警 song@onesilkribbon.com；成功登录写 admin_audit_log（action='auth.login'）。2) 在 admin/auth.js 的快/慢路径读取 JWT 的 aal 或调用 getAuthenticatorAssuranceLevel()，要求 aal2 才放行（若启用 MFA）。3) 在 Supabase 项目设置确认 sign-in rate limit 并开启 CAPTCHA/Turnstile，登录页连续失败后展示挑战。边界：按 IP+账号组合限流而不是硬锁账号，避免攻击者用错误密码锁死站主；告警按 IP 去重；不要记录明文邮箱。

<details><summary>本维度未能覆盖/存疑</summary>

- 未覆盖的公开/后台端点：app/api/paypal/*、app/api/settings、app/api/email、app/api/search、app/api/google-feed、app/api/markets、app/api/translations、app/api/user，以及除 coupons/subscribers/payment-recovery 外的 admin API 写路由未逐行审查；这些端点是否有限流/幂等未验证。
- 未完整读取：app/track-order/page.jsx（仅 1-80 行）、app/api/stripe/webhook/route.js（仅 1-40 行）、supabase/migrations/2026-10-14-inventory-coupons.sql（仅 1-174 与 250-297 行）、supabase/migrations/2026-10-14-payment-reliability.sql（仅 55-144 行）；相关结论只基于已读部分。
- 仓库内没有 nginx/Cloudflare/Vercel/WAF 配置，无法确认边缘是否有 IP 限流、DDoS 防护或 Turnstile；本报告按请求可直达 Next Route Handler 评估，若边缘已有严格限流，部分 P2 的实际影响会降低。
- Resend 与 AfterShip 的套餐/配额未知，相关 P2 的成本影响取决于实际配额；需在部署平台确认免费/付费档位的每日/每月上限。
- Supabase Auth 的登录限流、MFA、审计配置不在仓库中（无 supabase/config.toml），admin-login 失败告警结论为代码层缺失，实际风险需核对托管项目设置。
- 已验证 order-status/payment-confirmation 的 proof 猜测空间：HMAC-SHA256 + 64 hex MAC + base64url payload，order-status cookie 名为 SHA-256(order) 前 24 hex，未发现可枚举/伪造路径；但 HMAC 复用 SUPABASE_SERVICE_KEY，建议改用独立密钥。
- 已验证 verify-email token 为 64 hex（256-bit）且 claim_welcome_coupon 对已领取 token 幂等；未发现 token 猜测或重复点击导致丢券的问题，主要风险是 GET 副作用（已单列 finding）。
- 已验证 tracking 的双因子（order number + customer_email），订单不存在与邮箱不符返回同一 404；当前 newOrderNumber 为 OSR-年份-UUIDv4，未发现订单号枚举；历史订单号格式未核实。
- admin CSRF：@supabase/ssr 默认 sameSite:'lax'（代码未覆盖），admin 写操作均为 POST/PATCH/PUT/DELETE，未发现 GET 写操作，当前未发现可利用的跨站写；但路由没有 Origin/Sec-Fetch-Site 校验，属防御纵深缺口。
- proxy matcher 覆盖除 _next/static 与 _next/image 外的全部路径，未发现能到达 admin route handler 的排除路径；verifyAdmin 的 x-osr-admin-email 快路径依赖该 matcher 持续全量覆盖，且 Next 文档明确 Proxy 不应作为完整鉴权方案，建议加集成测试与 header HMAC，避免未来 matcher 改动造成越权。
- contact 的 countRecent 在 email_log 查询失败时返回 0（fail-open）；若表缺失/权限异常，限流会完全失效。建议监控计数失败并在连续失败时降级为保守限流。
- payment-confirmation 的 recordPayment/completeOrder 依赖 payment_receipts 唯一约束与数据库行锁，未发现同一 session 并发确认导致重复记账或重复扣库存；deliverNotifications 依赖 Resend deliveryKey 去重。
- 未做运行时并发压测；contact 竞态与 checkout 批量下单结论来自代码路径（count→send→log / requestKey 每次新建），建议在 staging 用并发脚本复现并验证限流修复。
- 未发现 proof 泄露、越权读取他人订单或未认证修改订单状态的路径；order-status 只有持有效 proof cookie 才查库，未加限流但影响低。

</details>

### gap-unread-client-logic · 未读前台小逻辑与薄路由补审

#### [P2] silk-fabric 商品页没有任何电商事件埋点，整条面料产品线在 GA4 中不可见

- 位置：`apps/onesilkribbon/components/fabric/FabricProductClient.jsx:208-213`
- 类别：analytics · 验证：CONFIRMED
- 影响：FabricProductClient 的导入区（1-14 行）没有 useProductAnalytics/trackProductEvent，成功加购分支也没有任何上报；全仓只有 ProductClient.jsx 和 use-product-analytics.js 调用这两个埋点。collection 为 silk-fabric 的商品页因此不发 view_item，按米加购也不发 add_to_cart，GA4 中该产品线的浏览与加购恒为 0，广告归因和选品报表缺失整类可售商品。
- 建议：按方案传入 orderedSkus 并在组件内按 colour.skuId 映射完整 SKU 后接 useProductAnalytics 与加购上报；但需先处理 lib/storefront-analytics.js:40 的 Number.isSafeInteger(quantity) 限制——按米加购的 parsed 常为 1.5 等小数（0.1 米步进下价格×米数也可能不是整数便士），直接传 parsed 会被静默丢弃。建议给面料事件允许小数米数并仍用整数便士校验 value（或 quantity 用 1、把米数写入自定义参数）；catalogueOnly 页面不发事件；并给 FabricProductClient 加随 initialSkuId 变化的 key，避免面料商品间客户端跳转时沿用旧 colourId。

#### [P3] view_item 以 product.id 去重，切换 SKU 后不再上报，变体级漏斗数据失真

- 位置：`apps/onesilkribbon/lib/use-product-analytics.js:9-12`
- 类别：analytics · 验证：CONFIRMED
- 影响：同一商品页内切换颜色/宽度等 SKU 时 effect 会因 sku 变化重跑，但 product.id 已在 viewed 集合里，view_item 不会重发，也没有任何 select_item；首次 view_item 又是用 initialSku（skus 按价格升序后的 skus[0]，通常是价格最低的默认款）发出的。GA4 item 级报表会把该商品的所有浏览都记在默认 SKU 上，而 add_to_cart 使用实际选中的 SKU，导致浏览→加购转化率和变体偏好严重失真。
- 建议：建议在 ProductClient 用 effect 监听 [product.id, selectedSku?.id, selectionComplete]，用 ref 标记首个 view_item，之后 sku 变化且有效时发 select_item；不要直接在 handleAttrChange 内使用当前渲染的 selectedSku/selectionComplete（那是 state 更新前的旧值，恰好由该次选择补全时会漏发），若必须在 handler 内发，先用 nextAttrs 调 matchSku 并重新判断完整性。是否把 view_item 改为按 product+sku 去重属产品取舍，需同步修改现有测试与 PRODUCT_SHOPPING 文档。

#### [P3] /auth/confirm 缺少页面标题，继承首页默认 title

- 位置：`apps/onesilkribbon/app/auth/layout.jsx:1`
- 类别：seo · 验证：CONFIRMED
- 影响：该布局没有 title，/auth/confirm 的浏览器标签、历史和书签会显示根布局默认的 "Handmade Silk Ribbons & Mulberry Silk Fabric | One Silk Ribbon"，与登录确认过渡页内容不符；同类工具页（login/account/track-order）都设置了独立 title，这里与既有约定不一致。
- 建议：在 auth/layout.jsx 的 metadata 增加 `title: 'Signing In'`（根布局的 title.template 会自动补 " | One Silk Ribbon"）；如需完全自定义可用 `title: { absolute: 'Signing In' }`。app/auth/confirm/page.jsx 是 client component，不能导出 metadata，所以标题只能放在 layout，或拆一个 server wrapper 承载 metadata。

<details><summary>本维度未能覆盖/存疑</summary>

- 已核实关闭（journal 薄路由/鉴权）：apps/onesilkribbon/app/api/admin/journal/route.js 仅 re-export GET/POST；admin/api/journal.js 的 GET（第 20-21 行）与 POST（第 74-75 行）都调用 verifyAdmin()；proxy.js 的 matcher 覆盖除 _next 静态资源外的全部路径，admin/middleware.js 在非后台路径删除伪造的 x-osr-admin-email，只在鉴权通过后注入；未发现双重导出或鉴权旁路，jsconfig 的 @/* 别名可正常解析 @/admin/api/journal。
- 已核实关闭（三个 layout 的 SEO 元数据）：Next 16 文档确认 metadata 在 layout/page 间浅合并、同名顶层字段由更近的 segment 覆盖，因此 auth/checkout/order-confirmed 的 robots(index:false,follow:false) 会覆盖根布局；sitemap.js 未收录这三个路径，page-metadata.js 的 canonical 约定不会被这些 layout 覆盖。checkout 与 order-confirmed 的 self canonical 在 noindex 页面上属冗余但无害，且与 account/track-order/login 的既有做法一致；auth 的 canonical:null 经 Next 类型（null 合法）与 resolveCanonicalUrl 实现确认表示不输出 canonical，不构成冲突。
- 已核实关闭（jsconfig）：apps/onesilkribbon/jsconfig.json 是合法 JSON，baseUrl "." + paths "@/*" -> "./*" 能正确解析 @/admin/api/journal 等别名，且 "@/*" 前缀不会遮蔽 @osr/core 包名。
- 已核实关闭（useProductAnalytics 生命周期）：该 hook 只在 useEffect 内访问 window，SSR/hydration 安全；依赖 sku 的 effect 每次重跑都会成对移除/注册 CONSENT_EVENT 与 storage 监听器，无泄漏；setConsent 先写 localStorage 再同步派发事件，与 Analytics.jsx 的 pending 队列 + 250ms flush 机制兼容。已运行 node --test tests/product-shopping.test.cjs tests/order-status.test.cjs，16 项全部通过，其中明确把“每个商品只上报一次 view_item、选项变化不重复计数”固化为预期行为。
- 未完整读取 apps/onesilkribbon/components/fabric/FabricProductClient.jsx（只读了 1-60 行与 109-219 行）；据导入区和全仓 grep（trackProductEvent/useProductAnalytics/gtag 仅出现在 ProductClient、use-product-analytics、storefront-analytics）判定它完全没有 analytics 调用，据此给出 P2 finding，但该组件其余逻辑未审查。
- OrderStatusBadge 边界评估：当前所有订单写路径只产生 pending/paid/shipped/delivered/cancelled/refunded 六个 key，与 admin/lib/status.js 完全一致；未知值回退为原始 status 字符串（中性色），status 为 null/空字符串时会渲染一个空气泡，属可接受的降级，现有测试未覆盖该回退分支。
- 本次为静态审查：未运行开发服务器、未做浏览器/GA 网络抓包验证 view_item 是否实际发出，也未连接真实 Supabase/Vercel；Next.js 元数据与 proxy 结论基于 node_modules/next/dist/docs 中的 16.x 文档和源码。
- 未审查 .claude/worktrees/**、node_modules、.next、backups、output/public 等排除目录；apps/onesilkribbon/lib/product-variants.js、tests/product-shopping.test.cjs 只做了局部阅读/运行，未计入 files_read。

</details>

## 覆盖补漏记录

- 未被任何维度读取、后经补漏代理审查的文件：apps/onesilkribbon/app/api/admin/journal/route.js、apps/onesilkribbon/app/auth/layout.jsx、apps/onesilkribbon/app/checkout/layout.jsx、apps/onesilkribbon/app/order-confirmed/layout.jsx、apps/onesilkribbon/components/OrderStatusBadge.jsx、apps/onesilkribbon/lib/use-product-analytics.js、apps/onesilkribbon/jsconfig.json、packages/core/package.json、apps/onesilkribbon/lib/display-image-manifest.json、apps/onesilkribbon/scripts/split-fine-silk-ribbons.sql、apps/onesilkribbon/scripts/split-wooden-spools.sql、apps/onesilkribbon/scripts/backfill-display-images.mjs、apps/onesilkribbon/scripts/seed-seo-guides.cjs、apps/onesilkribbon/scripts/sync-halloween-journal.cjs、apps/onesilkribbon/supabase/migrations/2026-09-02-customer-summary.sql、apps/onesilkribbon/supabase/migrations/2026-11-07-admin-dashboard.sql、apps/onesilkribbon/supabase/migrations/2026-11-30-tracking-archive-integrity.sql、apps/onesilkribbon/supabase/migrations/2026-12-01-tracking-parcel-identity.sql
- 说明：审查口径：以 find 生成的源码清单为基准（apps/onesilkribbon/{app,admin,components,lib} + packages/core，共 329 个文件，排除 node_modules/.next/backups/output(s)/public），把 18 个维度的 files_read 取并集（419 个唯一路径，其中 316 个在清单内）后逐文件求差，因此 missing_files 是精确差集，不是人工目测。清单内共 13 个未读：5 个样式文件（fabric-categories.module.css、fabric.css、gallery.css、globals.css、market.module.css，按指示忽略）、1 个由 backfill-display-images.mjs 生成的 579 条映射 lib/display-image-manifest.json、1 个 packages/core/package.json 配置，以及 6 个逻辑/路由文件（journal route、auth/checkout/order-confirmed 三个 layout、OrderStatusBadge、use-product-analytics）。jsconfig.json 是 find 目录之外的 app 根配置，也从未被读取，一并列出。

关键结论：商品编辑、支付、结账、安全这些重点面没有任何关键逻辑文件漏读。商品编辑器全套（ProductEditor 及全部卡片、SKU 表/SkuMatrix/BatchSkuModal、product-editor-helpers/sku-matrix/product-duplicate、成本与库存口径）已被 product-editor-logic、product-editor-ux、product-e2e-adversarial、product-preview-consistency 四个维度交叉覆盖；支付/退款 lib 与 Stripe/PayPal webhook、结账表单、鉴权/RLS/上传/CSV、邮件与库存 API 均至少被一个维度完整读过。清单内剩余的 6 个文件都很小，本次补读确认：app/api/admin/journal/route.js 只是一行 `export { GET, POST } from '@/admin/api/journal'`（真实逻辑 admin/api/journal.js 已被 admin-other-modules 完整读过，鉴权由 proxy 的 x-osr-admin-email + admin/auth.js 承担）；三个 layout 只有 metadata（noindex；checkout/order-confirmed 的 canonical 指向自身）；OrderStatusBadge 是 ORDER_STATUS 映射展示组件，未知状态回退 mist/taupe；唯一有实质逻辑的是 lib/use-product-analytics.js，它按 product.id 去重，切换 SKU 不会再次上报 view_item，依赖 consent/storage 事件。补读未发现与已审页面口径冲突的新缺陷。

清单外补充比对（这些目录不在 find 命令范围内，但确属未读源码，已列入 missing_files）：supabase/migrations 40 个 .sql 中 4 个从未被任何维度读取。其中 2026-11-07-admin-dashboard.sql 的 admin_dashboard() 只存在于该迁移、schema.sql 完全没有定义（dashboard.js 有 isMissingRpc 回退），lowStock 用 coalesce(stock_qty,0)<=阈值，面料按米时 0.5m 也算缺货，与 StockView/ProductEditor 的“面料<1米”口径是否一致正是商品编辑维度留下的未决点；2026-11-30/2026-12-01 两条 tracking 迁移是“先建唯一索引、后 drop index 改 add constraint”的演进，archive_tracking_events 只在这两个迁移中定义（schema.sql 无此函数），event_time::timestamptz 非法值会抛异常而 route 只判非空，message/location 的 PII 不在任何 erasure 覆盖清单中；2026-09-02-customer-summary.sql 与 schema.sql:270 重复（风险较低），但 coalesce(customer_email,'unknown') 会把所有无邮箱订单并成一个客户，array_agg(user_id) 无排序。scripts/ 9 个文件中 5 个未读：两个一次性目录切分 SQL、backfill-display-images.mjs、seed-seo-guides.cjs、sync-halloween-journal.cjs；split-wooden-spools.sql 用 jsonb_build_array(...) || specifications，假设 specifications 为数组，若生产存在旧对象形数据（多个维度反复标注的未验证数据形状风险）会失败；backfill 保存 manifest 时会裁掉 inactive 内容的映射。tests/ 78 个中 37 个未读，按指示未计入 missing_files；其中 11 个支付/退款/隐私测试已放入补漏任务，因为 checkout-payments/accounts/db-schema 的 gaps 反复标注 PayPal REVERSED、退款 ordering、claim 竞态与 PII 删除仍未验证。

gaps 中反复出现、但仍无法靠再读代码闭合的问题，建议作为执行项而非再派读代码任务：(1) 18 个维度全部未能连接生产 Supabase/PostgREST 或跑浏览器；PostgREST 顶层 .or(...not.is.null) 是否把嵌入过滤提升为父行过滤、!inner+count:'exact' 是否按父行计数仍是未决，直接影响后台商品搜索、库存 out/low 与集合计数，需用 node_modules/postgrest-js 源码或本地 PostgREST/PGlite 复现；(2) 生产数据形状（specifications 对象、attribute_config 非数组、SKU 属性键大小写/空格、stock_qty=null 或小数、£0 启用 SKU、重复颜色、127.0.0.1 媒体 URL）只能用只读 SQL 抽样确认；(3) 2000 SKU 性能、axe/a11y、嵌套 Modal 焦点组合未实测（tests-tooling 已跑 npm test 615/615 全绿、lint 0 errors，但未跑 build/Playwright）。另外反滥用/限流/CSRF 是唯一完全没有专门维度覆盖的安全面，已列为补漏任务。

范围说明：5 个样式文件与 37 个测试文件按任务指示忽略、未计入 missing_files；display-image-manifest.json 是生成产物但承载全部媒体 URL 映射，故列出；packages/core/package.json 为配置清单，按要求一并列出。本次审计为只读，未修改仓库任何文件，工作树保持 clean。
