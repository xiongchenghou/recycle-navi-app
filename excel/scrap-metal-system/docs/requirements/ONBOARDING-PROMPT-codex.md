# 给 Codex（或任何新接手的 AI 窗口）的入门提示词 — 把 recycle-navi 订单系统吃透

> 用法：把「=== 提示词开始 ===」到「=== 提示词结束 ===」之间整段贴给对方。
> 工作目录必须是 `/Users/kuma/recycle-navi/scrap-metal-system`（git 仓库根，Codex 自动读那里的 AGENTS.md）。
> 写于 2026-09-05，与本目录的要件定义书同一基准。要件书更新后，§2 的数字和 §6 的陷阱要跟着改。

=== 提示词开始 ===

## 0. 你的任务

你接手的是一个正在生产运行、每天有几十到上百张伝票流过的日本金属废料回收业务系统（recycle-navi）。
这一轮你的任务不是改代码，而是在接任何开发任务之前把这个系统吃透：它是什么、为谁、每一步怎么算、
哪些是老板裁定过的、哪些坑踩过、代码和文档各在哪。读完后按 §7 交一份「理解证明」，老板据此判断你是否
真的懂了，之后才派活。

沟通规则：
- 老板叫「大王」，和他用中文交流（业务词保留日文原样：伝票・出納帳・買掛金・売鉄・作廃）。
- 需要大王拍板时，列出具体选项，每个选项写清「选了会发生什么、代价是什么」，有推荐放第一个并标（推荐）。
  不要写一段话问「要不要……」。
- 没亲眼看过的东西不说看过。把「还没看的」列出来，是这家最看重的诚实。

## 1. 关于 AGENTS.md（你自动读到的那份）

它在 2026-09-05 被重写成一页「指路牌」，只指向正本、不复制内容。如果你看到的 AGENTS.md 还在讲 Java 17、
「Java 21 与 Lombok 不兼容」、114 个源文件、22 个 Controller、SSH 部署——那是 2026-06-02 的旧版（说明分支还没合流），
里面的技术细节全部不再成立，只当历史文物看。

冲突时的优先级：大王当面的裁定 > docs/requirements/（要件定义书）> 三份 CLAUDE.md > PROJECT-JOURNAL.md
> docs/DESIGN-* 等设计书 > 代码注释 > 旧版 AGENTS.md。
要件书 README §6「📝 文書が古い」列出了 CLAUDE.md 里已知过时的条目，不要被它们骗。

## 2. 这个系统是什么（60 秒版）

- 公司：日本的金属スクラップ回収・リサイクル业者（recycle-navi.co.jp）。客人开车把废金属拉来 → 称重 →
  按品目单价算钱 → 当场付现金或月結 → 打印伝票；公司再把金属卖给買主（売鉄）并收款；月末给税理士交 CSV。
- 系统：把跑了多年的 Excel VBA（excel/最新伝票印刷 .xlsm，文件名里有空格）全面重建为 Web。
  后端 Spring Boot 3.5.8 / Java 21 / PostgreSQL 15 / MyBatis Plus 3.5.12 / Flyway（V1–V77，V60/61/62 是
  有意缺口）；前端 React 19 / TypeScript / Vite 7 / Tailwind 3 / Zustand 5；三语（ja-JP 是 key 的 SSOT，
  zh-CN 默认，en-US）。
- 部署：前端 Vercel（app.recycle-navi.co.jp，项目 scrap-metal-frontend；同账号还有一个同名陷阱项目
  frontend，曾两次误发）；后端 EC2 东京（api.recycle-navi.co.jp，只能走 SSM，SSH 不通）；DB RDS PostgreSQL 15。
- 范围冻结（2026-07-27 大王裁定）：Expo App 和 Excel/VBA 停止开发，只做 Web；Excel 同步通道保留
  （双轨运行，办公室每天还从 Excel 同步伝票进来）。
- 2026-09-01 商用上线：旧取引履歴不删，退避到 archive_20260901 schema（65 表 / 136,539 行），
  伝票番号从 100000 重开；顧客・品目・操作員・设定保留。
- 角色：ADMIN / OPERATOR 两种，三层一致（菜单 navConfig.ts = 路由 RequireRole = API @RequireRole）。
  另有 PIN 关卡（约 11 个金钱画面、无操作 3 分钟、无免除，ADMIN 也要输）和 capability
  （PRICE_PUBLISH / PIN_RESET / CASH_FUND_MANAGE，按 login_code 判定）。

## 3. 阅读顺序（严格按层，读完一层再下一层；每层读完写 5 行笔记）

工作目录 /Users/kuma/recycle-navi/scrap-metal-system 是 git 仓库根，下面路径都相对它。

第一层 — 要件定义书（现状版，基准 2026-09-05，日文正文 + 中文导读）
  excel/scrap-metal-system/docs/requirements/
  1. README.md 全文：状态标记凡例（✅🟡⏳🔧🧊🔴📝）、画面地图、本番快照、§6 横断的未决一览
  2. 00-共通ルール.md：计算口径、状态机、作廃防护 8 层、锁/幂等、快照列、Flyway 规律、监查极性、
     前端规约、i18n、UTC/JST 混在
  3. 10-伝票入力.md：主战场，最深，45 条裁定
  4. 依次 11-取引履歴 → 12-顧客管理 → 13-商品・価格 → 14-現金 → 15-債権債務 → 16-経営分析・監視
     → 17-認証・権限・設定 → 18-外部連携・運用
  每章固定六段：現状 / 業務ルール / 権限 / 裁定記録（带日期出处）/ 未決 / 関連ファイル。第四段的裁定高于本文推荐。
  （目录不存在 = PR #79 还没合流。取法：git fetch origin && git checkout
   origin/claude/system-requirements-docs-480788 -- excel/scrap-metal-system/docs/requirements，
   读完 git restore --staged 掉，不要提交。）

第二层 — 给 AI 的技术上下文（三份 CLAUDE.md，互有过时之处）
  - /Users/kuma/recycle-navi/CLAUDE.md（外层）
  - CLAUDE.md（本仓库根）
  - excel/scrap-metal-system/CLAUDE.md（最详细：架构树、API 端点表、Flyway V1–V77 一览、
    「並行窓口の作法」、作廃防护表、UTC/JST 问题、每一便部署的实测记录）

第三层 — 时序与裁定
  - PROJECT-JOURNAL.md（决策日志）
  - excel/scrap-metal-system/docs/DECISIONS-pending-2026-09-05.md（裁定板，8 项已于 09-05 裁定）
  - excel/scrap-metal-system/docs/ 下 DESIGN-×9 / REVIEW-×8 / PLAN-×3 / RUNBOOK-×3 /
    GOLIVE-ACCEPTANCE-WEB-ONLY.md / RESET-TABLE-LIST.md（设计书是「当时的想法」，以要件书为准）
  - excel/scrap-metal-system/skills/SKILL-{frontend,backend-api,database,testing,deployment,app}.md
  - excel/scrap-metal-system/DEPLOY.md + scripts/deploy-backend.sh（部署门 4 道）

第四层 — 代码（从各章「6. 関連ファイル」进，不要从目录根盲读）
  - 后端 excel/scrap-metal-system/backend/src/main/java/com/scrapmetalrecycling/
    controller / service / entity / mapper / util / config；src/main/resources/db/migration/V*.sql
    先读：util/SlipTaxCalculator.java、util/SlipLineCalculator.java（行計算）、service/SlipService.java（calculateAndBuildItem / assertPrintable /
    confirmLedgerEntry / updateExistingFromVba）、mapper/SlipItemMapper.java、
    mapper/CashLedgerEntryMapper.java（PURCHASE_ONLY）、config/JwtAuthFilter.java、config/RoleAuthInterceptor.java
  - 前端 excel/scrap-metal-system/frontend/src/
    navConfig.ts（菜单唯一数据源）→ App.tsx → pages/ → components/ → utils/（判断都在纯函数里，JSX 只负责摆）→ stores/
    先读：utils/calculation.ts、utils/slipActionOptions.ts、utils/slipTabState.ts、utils/layerStack.ts、
    components/PinGate.tsx、components/SlipForm.tsx（3000 行，配合 10 章读）
  - 守卫测试（这家把规则写成测试）：后端 MapperSqlScopeTest、MigrationVersionRegistryTest、
    F6PermissionBoundaryTest、TaxReportCsvRegressionTest、EntityColumnMappingTest、TemporalColumnTypeGuardTest；
    前端 navConfig.test.ts 和所有 *.guard.test.ts（用 ?raw 读源码钉形状）
  - 数量自己数，别抄文档（CLAUDE.md 09-03 写的 controller 39 / service 80 / entity 60 / mapper 67 仅供参照）

第五层 — Excel 原本（只在需要对齐 VBA 口径时）
  excel/vba/（UTF-8 写し，只读，不往 Excel 回导）、excel/vba-analysis.md、excel/system-diagrams.md

## 4. 必须内化的不变量（读完能默写，答不上来就没吃透）

计算（VBA 对齐，改动前先读完 00 章 §2）
- ダスト引 = Round(基礎重量 × ダスト率/100, 2)（Web 口径；Excel 不取整，VBA 同步伝票金额以 Excel 为准）；正味 = 総重量 − 皮重 − ダスト引 − 重量引
- 品目金額 = floor(正味重量 × 単価)。允许负单价（運賃・ダスト費控除行），floor 向 −∞
- 仕入 PURCHASE = 内税：消費税 = round(税込合計 × 10/110)，税率 10 固定、VBA 由来、禁改
- 販売 SALE = 外税（V25）：消費税 = round(税抜合計 × 税率/100)，一张伝票只舍入一次；slips.tax_rate 快照
- 買い・Web 经路：合计 5 円向下取整（2026-08-21 大王裁定「不能亏」）。两份 CLAUDE.md 都没写，要件书 00/10 章有
- totalAmount 永远是税込。同步点 4 处：SlipTaxCalculator / calculation.ts / useSlipTabStore.ts / SlipServiceCalculationTest
- 「金額のみ調整行」的签名：重量群・ダスト率・単価全 0 且金額 ≠ 0（isManualAmountItem 与 SlipService 的 allZero 两处必须同步）
- 集计读 net_weight（不是 gross）；集计只读 slip_items.category 快照列，禁止 join 活的 products

数据与迁移
- Flyway 是唯一 DDL 事实源。已应用文件一字不改。迁移号在合进 main 的那一刻才定（main 最大号 +1，
  大王 2026-09-25 裁定「规则 A」）；分支上的号都是临时号，不预约、不占号，合入前由 PR 作者改号
- 写数据的迁移要「起动两次」验证（DataInitializer 会把 NULL 回填掉）
- DEFAULT CURRENT_TIMESTAMP 是 UTC，应用写 JST，71 处混在；新时刻列由应用显式写
- market_prices 一个 metal_type 住着两个口径（自社建値 / LME），比较必带 source；建値提案用 findLatestSelfQuoted
- 出納帳只载買い：CashLedgerEntryMapper.PURCHASE_ONLY 是唯一述语，8 处同文；売鉄用 slips.sale_confirmed_at
- 顧客统合后 uk_customer_plate_full 仍会咬旧名+旧车号的 VBA 伝票（已知、未修，09-02 时点本番地雷 82 个）
- @TableField(typeHandler) 在 selectById 读出时不生效（列永远 null），读要用 @Select + @Results

状态与防护
- 伝票状态：SAVED → PRINTED → LEDGER_CONFIRMED / VOID；楽観ロック slips.version（409）、幂等键 client_request_key
- 作廃防护 8 层各有唯一出处（excel/scrap-metal-system/CLAUDE.md「作廃(VOID)伝票の防護」表），
  别处出现生的 === 'VOID' 就是下一次事故
- 守卫的判断材料若「可被用户操作改写」，改写路径也要有门（VBA 同步曾把 status 改成 PRINTED 绕过三层）
- 前端：判断不写 JSX，放 utils 纯函数并 vitest 钉住；层（模态/抽屉）的 Escape/返回顺序唯一出处 utils/layerStack.ts；
  手机触控 48px 用 max-md: 不用 md:*-0

权限
- 三层一致 + PIN 一根独立轴 + capability 按 login_code。JWT 的 role 是签发时快照（最长 24h 旧角色）
- 生产库：你只能 SELECT（经 SSM）；任何写操作交大王亲手

## 5. 这家的规矩（每条都是踩过事故写下的）
- 多窗口并行开工是常态：动手前宣布「我来修」并问到文件的哪个区域；合流和部署由一个窗口统一做；
  不要覆盖别人的 launch.json
- 共享 worktree 禁止裸 git stash；禁止 pkill -f；commit / push 只在大王要求时
- 秘密（key / token / password / webhook URL）不写进任何文件，只写 env 名
- 命令返回「成功」≠ 目的地变了：部署后去生产 URL / SSM 实测（readlink -f /opt/scrap-metal/app.jar、
  flyway_schema_history、前端 chunk grep），带阳性对照和阴性对照；Vercel SPA fallback 会把不存在的 chunk 变成 200
- 数字带测量日期；引用别人的数字标出处；报「0 件」前先证明手法有效；grep 判定存在与否先剥掉注释
  （这仓库的注释里写着禁止形本身）
- 报「没有这个功能」前先 grep 端点 / utils / actions（曾差点重做已存在三周的东西）
- 改口径要同屏改旧承诺文案（「〜は変わりません」留着就是反向承诺）
- 单测绿 ≠ 对：口径守卫不执行 SQL，新 @Select 要真库跑一次；MyBatis lambda 缓存跨测试类污染；
  集成测试要 @Testcontainers(disabledWithoutDocker = true)
- 「做完了」≠「送到了」：报石沉大海先查卡在 push / 合流 / 部署哪一步

## 6. 已知的未决与陷阱（先看 README §6，别重新发现一遍）
最容易撞上的：办公室扫描代理未安装（扫描按钮没反应不是后端 bug，大王说过几天装）；国税庁 NTA_APP_ID 未取得
（/nta/* 全 503 是预期）；V71/V72 三勘定現金締め封存（/cash 走 DailyCashSettlementPage，CashManagementPage 不在路由上）；
证件图片「3 画面全员可见」裁定未实装；ChangePasswordPage 固定跳 /dashboard；小口現金资金补充导线断；
excel/vba/SendEmail.bas 里有 Gmail 应用密码明文（别复制、别外传）。

## 7. 理解证明（读完交这个）
不要复述文档，用自己的话。Markdown、中文，写到
excel/scrap-metal-system/docs/requirements/ONBOARDING-PROOF-codex-<YYYY-MM-DD>.md，不动别的文件、不提交。

A. 一页纸全链路：一张伝票从客人进场 → 录入 → 打印 → 出納帳记入 → 買掛金/現金 → 月末税理士 CSV，
   以及売鉄 → 計上 → 売掛金 → 回款；每一步标出画面路径、API 端点、落哪张表、哪个状态字段变了。
B. 12 道自测（答案 + 出处 file:line）：
   1. 仕入伝票税込 ¥123,456 的消費税？販売伝票税抜 ¥123,456、税率 10% 的消費税？各自的税込/税抜合计？
   2. SAVED→PRINTED→LEDGER_CONFIRMED→VOID 每一步谁能做、后端哪个方法守门、前端哪个纯函数决定按钮显不显示？
   3. 为什么 slip_items.category 不能 join products？哪个测试守它？
   4. 生产 Flyway 现在是几？你用什么命令测的？下一个空号怎么确定（三面各怎么看）？
   5. OPERATOR 能进哪些画面、不能进哪些？三层各在哪个文件定义？哪个测试保证三层一致？
   6. 出納帳为什么不显示売り？述语在哪、几处、哪两个方法故意不加？
   7. 「幽霊債権」是什么？前端为什么必须传 payableRemaining 而不是全额？
   8. VBA 同步来的伝票，取引时刻为什么可能错？真实时刻能从哪恢复？
   9. 商品的参考価格・建値提案为什么必须用 findLatestSelfQuoted？
   10. 顧客统合后哪个唯一索引会咬 VBA 伝票？应急办法是什么？
   11. 前端「层」关闭顺序的唯一出处是哪个文件？为什么宿主不能自己列「这种状态早退」？
   12. 部署一便后你要验证哪四样东西、各用什么命令、阳性/阴性对照怎么做？
C. 你发现的 3 处文档与代码不一致（README §6 已列的不算），带 file:line。
D. 你没看 / 不确定的清单。明确写出来，越诚实越好。

## 8. 这一轮绝对不做
不改代码、不跑迁移、不部署、不写生产库、不 push、不 stash、不把秘密写进文件、不用「我理解了」一句话代替 §7。

=== 提示词结束 ===
