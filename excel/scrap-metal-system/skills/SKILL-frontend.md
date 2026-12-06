# SKILL: Frontend (React 19 + TypeScript + Vite 7)

## Routes (App.tsx)

> **PinGate**(2026-08-22 起)包在 `/` 路由的 `Layout` 外层(`ProtectedRoute > PinGate > Layout`),
> 对 `pinProtectedRoutes.ts` 指定的敏感画面强制要求 PIN。大王裁定废止了 V49「一次验证24〜72h免验」
> 的宽限方式,验证状态只存在 React state(内存),刷新/切页/无操作超时即失效,ADMIN 也不例外。

| Route | Page | Lazy | 权限 | 说明 |
|-------|------|------|------|------|
| `/login` | LoginPage | No | 公开 | JWT登录 |
| `/change-password` | ChangePasswordPage | Yes | JWT | 密码变更(ProtectedRoute, Layout外) |
| `/set-pin` | SetPinPage | Yes | JWT | 首次登录/强制改PIN(ProtectedRoute, Layout外) |
| `/` (index) | RoleLanding | - | JWT | 按角色跳转: ADMIN→`/dashboard`, OPERATOR→`/new-slip` |
| `/dashboard` | Dashboard | Yes | **ADMIN** | 当日统计仪表板 |
| `/new-slip` | NewSlip | Yes | 全角色 | 核心: 多标签伝票录入 |
| `/history` | TransactionHistory | Yes | 全角色 | 取引履歴 |
| `/customers` | CustomerManagement | Yes | 全角色 | 顾客管理 |
| `/products` | PriceManagement | Yes | 全角色 | 价格管理 |
| `/price-center` | ProductPriceCenterPage | Yes | 全角色 | 商品价格中心(展示方式4択・区间价格・逐品同步)。App.tsx 本地变量名叫 `PriceCenterPage`——**注意**与孤儿文件 `pages/PriceCenterPage.tsx`(未被任何生产代码引用)不是同一页面 |
| `/reports` | Reports | Yes | **ADMIN** | 日/月统计 |
| `/cash` | CashManagementPage | Yes | 全角色 | 现金出纳帐・金种计算 |
| `/ledger` | CashLedgerPage | Yes | 全角色 | 出納帳(月次査帳独立页,与 `/cash` 共用表格组件,只读) |
| `/petty-cash` | PettyCashPage | Yes | 全角色 | 小口现金(经费专用钱包,与手元现金分账) |
| `/payables` | PayablesPage | Yes | 全角色 | 買掛金(F1) |
| `/tax-reports` | TaxReportPage | Yes | **ADMIN** | 税理士報告(F2) |
| `/tax-reports/:year/:month/review` | TaxReportReviewPage | Yes | **ADMIN** | 税理士報告逐条复核 |
| `/sales-records` | SalesRecordsPage | Yes | **ADMIN** | 売鉄記録(F8) |
| `/receivables` | ReceivablesPage | Yes | **ADMIN** | 売掛金(F8) |
| `/public-prices` | PublicPricePage | Yes | **ADMIN** | 官网公開価格(旧版・ADMIN维护用,`hiddenFromNav`不进日常菜单) |
| `/sync-health` | SyncHealthPage | Yes | 全角色 | 同期健全性(F5) |
| `/settings/appearance` | AppearanceSettingsPage | Yes | 全角色 | 外观设置(含导航图标统一/拖拽排序) |
| `/settings/remarks` | RemarkSettings | Yes | 全角色 | 常用备注 |
| `/settings/pin` | PinSettingsPage | Yes | 全角色 | 本人PIN设置(非ADMIN限定——员工要能改自己的PIN) |
| `/settings/pin-policy` | PinPolicySettingsPage | Yes | **ADMIN** | PIN策略设置(受保护路径・空闲锁定秒数・全局暂停) |
| `/settings/company` | CompanySettingsPage | Yes | **ADMIN** | 公司设置 |
| `/settings/expense-accounts` | ExpenseAccountsPage | Yes | **ADMIN** | 経費科目マスタ(F4) |
| `/settings/notifications` | NotificationSettingsPage | Yes | **ADMIN** | 通知设置 |
| `/settings/operators` | OperatorManagementPage | Yes | **ADMIN** | 操作員管理(F6 新增) |
| `*` | NotFound | Yes | - | 404 页面 |

- App.tsx 共 **32 个 `<Route>` 元素**(含 Layout 内嵌套404与顶层兜底 `Navigate`) / `pages/` 目录 **30 个文件**,
  其中 **28 个实际挂载路由**。未挂路由的 2 个: `CustomerInfoTest.tsx`(测试页,从未路由)、
  `PriceCenterPage.tsx`(**孤儿文件** — 未被 App.tsx 或任何生产代码引用,唯一引用者是它自己的
  `PriceCenterPage.test.tsx`;真正在用的价格中心页是上表的 `ProductPriceCenterPage.tsx`,疑似死代码,
  未在本次同步中处理,不要误当正常在用页面)。
- Layout内路由均包裹在 `<ProtectedRoute><PinGate><Layout /></PinGate></ProtectedRoute>` 中;ADMIN 专属路由
  (**共 12 个**,见上表加粗)再包一层 `<RequireRole roles={['ADMIN']}>`,非法访问渲染共用 AccessDenied。
- **F6 已删除的路由/页面**: `/field-board`(FieldBoardPage)、`/new-shipment`(NewShipment)、
  `/shipments`(ShipmentHistory)、`/accounts-receivable`(AccountsReceivable)、`/inventory`(InventoryPage)。

## Component Tree

```
App (ErrorBoundary + BrowserRouter)
 +-- LoginPage (独立)
 +-- ChangePasswordPage / SetPinPage (独立, ProtectedRouteのみ, Layout外)
 +-- ProtectedRoute > PinGate > Layout (sidebar + Outlet + MobileBottomNav + Toaster)
      |    PinGate: 敏感路径每次强制PIN(2026-08-22 大王裁定, 免除机制已全废) > PinPromptModal
      +-- RoleLanding ("/" index: landingPath(role) 跳转)
      +-- RequireRole (ADMIN 路由守卫 + 共用 AccessDenied, 现共12个路由)
      +-- NewSlip
      |    +-- TabBar (dnd-kit拖拽, Chrome风格, 右键菜单TabContextMenu)
      |    +-- SlipForm (per tab)
      |    |    +-- CustomerSearchDropdown (pinyin/plateNo搜索) > SurnameSuggestPopover
      |    |    +-- PlateCard > MiniRegionPicker, ClassNumPad, KanaPicker
      |    |    +-- MobileSlipItemCard (md以下替代表格)
      |    |    +-- ProductSelector (分类tile式, 搜索, 星标收藏)
      |    |    +-- RemarkDropdown
      |    |    +-- SlipTypeConfirmDialog (PURCHASE/SALE 切换确认)
      |    |    +-- 印刷: utils/printPdf の printSlip()(PDF iframe 印刷 — SlipPrintPreview は廃止)
      |    +-- ConfirmDialog / TabCloseDialog / LedgerConfirmDialog / DraftListDialog
      +-- TransactionHistory
      |    +-- SearchHistoryDropdown / InputHistoryDialog
      |    +-- CustomerDetailModal (统计+月别+品目+取引履歴, 含 FuriganaText)
      +-- PriceManagement
      |    +-- ProductListPanel + BatchPriceModal + ProductCreateModal
      |    +-- CategoryManagePanel + PriceHistoryPanel
      |    +-- MarketPricePanel + CompetitorPricePanel
      |    +-- AutoCreatedProductsPanel (F4 自動作成品目のレビュー)
      +-- ProductPriceCenterPage (/price-center 官网価格中心: 展示方式4択・区间价格・逐品同步隔离)
      +-- PublicPricePage (/public-prices, ADMIN, 旧版官网発布保守用)
      +-- CustomerManagement (高级搜索, CSV导入, PlateCard inline编辑)
      |    +-- CustomerMergeWizard (F4 顧客統合, 取消不可)
      +-- CashManagementPage (现金口径拆示) / CashLedgerPage (/ledger 出納帳月次査帳・只读, 与/cash共用表格)
      |    +-- DayStatusBar / DenominationGrid / BalanceFormulaStrip / LedgerKpiRow
      |    +-- LedgerDailyChart / LedgerWeekdayChart / LedgerProductSummaryList
      |    +-- LedgerPendingList / LedgerMisfiledList / LedgerShareList / LedgerUnconfirmedSalesPartnerList
      +-- PettyCashPage (/petty-cash 小口現金, 与手元現金分账)
      +-- PayablesPage (F1 買掛金: 应付一览+支払登録+前払残高)
      +-- TaxReportPage (F2 税理士報告, ADMIN) > TaxReportReviewPage (/tax-reports/:year/:month/review, 逐条复核)
      +-- SalesRecordsPage (F8 売鉄記録, ADMIN) / ReceivablesPage (F8 売掛金买主别工作台, ADMIN)
      |    +-- receivables/: SummaryCards, ScheduleView, CustomerSummaryView, InvoicesView,
      |         PaymentHistoryView, AllocateModal, RecordPaymentModal, DueDateEditor,
      |         CollectionLogModal, ReceivableBadges
      +-- SyncHealthPage (F5 同期健全性)
      |    +-- SlipRecoveryModal (sync/, F5 補完入力 → POST /slips/recover)
      +-- ExpenseAccountsPage (F4 経費科目, ADMIN) > expense/: AccountSelect, AccountPickerPanel
      +-- OperatorManagementPage (F6 操作員管理, ADMIN) > OperatorDetailPanel
      +-- AppearanceSettingsPage (外观+导航自定义) > nav/: NavOrderEditor(dnd-kit排序), NavOverflowMenu, navIcons
      +-- PinSettingsPage (/settings/pin, 全角色) / PinPolicySettingsPage (/settings/pin-policy, ADMIN)
      +-- PrintTaskQueuePanel (補打キュー = 印刷失敗タスク, 顶层组件)
      +-- Dashboard (含買掛金横幅 + 同期健全性バナー, ADMIN), Reports, ...
```

组件总计(共 **114 个 .tsx**: 40 顶层 + 27 cash/ + 13 customer/ + 2 expense/ + 9 product/ + 1 sync/ + 8 ui/ +
10 receivables/ + 3 nav/ + 1 slip/,另有 ui/index.ts。2026-09-07 ls 实测,不含 *.test.tsx。旧记载 84 个是 2026-08-31 的值;
cash/ 12→27 是 V71/V72 三勘定現金締め那批对话框,customer/ 1→13 是身分証写し(V74〜V76)与インボイス登録番号照会):
- SlipForm 内含**支払方法选择器(仅 PURCHASE 伝票显示)**, CASH/MONTHLY/TRANSFER
- AuthShell (认证页外壳), GlobalToaster (全局 Toast), PlateDetailModal (车牌详情大窗・裁定 233，候选行编辑/客户管理/客户详情共用), ShortcutHelpOverlay (快捷键帮助)
- **RequireRole**(F6 新增, 路由级 role 守卫+共用 AccessDenied, 现守卫 12 个 ADMIN 路由), **RoleLanding**(F6 新增,
  "/" 按角色跳转), **PrintTaskQueuePanel**(原 field/ 组件, F6 后提升到顶层, 供通常伝票的補打キュー)
- **PinGate**(⚠️ 重要, 新增): 包在 "/" 路由 `Layout` 外层,守住整个登录后区域。2026-08-22 大王裁定废止
  V49「一次验证24〜72h免验」的宽限方式,验证状态只存在 React state(内存,不写 localStorage/sessionStorage),
  刷新/切页/无操作超时(默认180秒)即需重验,ADMIN 也不例外。搭配 `PinPromptModal` 使用
- 新增顶层(约12个, 时间点不一, 多数在 F8/F9 前后, 未逐个深挖用途): BackButton, DraftListDialog,
  FuriganaText, InputHistoryDialog, OperatorDetailPanel, PageHeader, PageTransition,
  PinPromptModal, SlipTypeConfirmDialog, SurnameSuggestPopover(推测: 拼音输入的日本姓氏候补弹层,配 useSurnameSuggest)
- customer/ (13): CustomerMergeWizard(F4 顧客統合, 取消不可) + **身分証写し(V74〜V76)**: IdDocumentBadge(徽章) / IdDocumentDialog(三按钮弹窗〔複合機でスキャン＋コピー/ファイルを選ぶ/コピー済にする〕) / IdDocumentPanel(详情面板,ADMIN 且 `allowIdDocumentImages` 双门才出图) / IdDocumentIntakePanel / IdScanBanner / IdScanDriver / IdScanLauncher / IdScanTray / OcrApplyPanel / ProfileGapPanel(後 6 つは名前のみ、用途は未精読。判断は全部 `utils/idDocument.ts`) + **インボイス登録番号**: InvoiceRegistrationBadge / InvoiceRegistrationPicker(国税庁照会, `NtaLookupController`)
- expense/ (2, F4): AccountSelect(科目选择器の殻, props 与旧 select 时代不变), AccountPickerPanel(商品选择器风格
  的科目选择面板: 搜索/10分类卡片/常用/键盘导航/IME防护)
- product/ (8): ProductListPanel, BatchPriceModal, CategoryManagePanel, MarketPricePanel, PriceHistoryPanel, ProductCreateModal, CompetitorPricePanel, **AutoCreatedProductsPanel(F4)**
- sync/ (1, F5): SlipRecoveryModal(補完入力)
- slip/ (1): SlipPhotoPanel(V73 伝票の写真: 缩略图/原图/追加/削除(ADMIN))
- **cash/ (27。下記 12 は 8/21 出納帳统计区大改造で新增、残り 15 は V71/V72 三勘定現金締めのダイアログ群 — 2026-09-02 以降メニュー・ルートから外れているが温存)**: DayStatusBar, DenominationGrid,
  BalanceFormulaStrip, LedgerKpiRow, LedgerDailyChart, LedgerWeekdayChart, LedgerProductSummaryList,
  LedgerPendingList, LedgerMisfiledList, LedgerShareList, LedgerUnconfirmedSalesPartnerList, LedgerStatsPanel
- **receivables/ (10, F8 売掛金买主別ワークベンチ, 仅 `ReceivablesPage` 使用)**: SummaryCards, ScheduleView,
  CustomerSummaryView, InvoicesView, PaymentHistoryView, AllocateModal, RecordPaymentModal, DueDateEditor,
  CollectionLogModal, ReceivableBadges(此前完全未被本文档记录)
- **nav/ (3, 导航自定义, 仅 `AppearanceSettingsPage` 使用)**: navIcons(导航图标唯一表,归一此前3处重复实现),
  NavOrderEditor(dnd-kit拖拽排序导航项), NavOverflowMenu(横栏/侧栏放不下时的统一溢出口,原「設定下拉」泛化而来)
  (此前完全未被本文档记录)
- ui/ 原语 (8): Alert, Badge, Button, Card, Input, **Modal**(新增, Escape统一关闭壳, 只换壳不改内容结构), Skeleton, Spinner (+index.ts)
- **F6 已删除**: `field/` 目录整体(WeighingCardDetail/WeighingCardStatusBadge/SettlementModal/BatchPrintRunner)、
  ShipmentForm、ShipmentPhotoUpload、ShipmentStatusBadge、NumPad、SlipPrintPreview

## Zustand Stores (12个)

| Store | 持久化 | 关键State | 关键Actions |
|-------|--------|----------|------------|
| `useAuthStore` | localStorage | token, operatorId, operatorName, role, mustChangePassword, hasPin, pinExpired | login, logout, restore |
| `useSlipTabStore` | draftStorage | tabs[], activeTabId, tabOrder[]; 每 tab 含 paymentMethod(CASH/MONTHLY/TRANSFER) + slipType(PURCHASE/SALE) | addTab, closeTab, updateTabItem, markTabSaved(可回写 slipType/paymentMethod), addTabFromSlip/Copy |
| `useSlipSearchStore` | No | searchQuery, plateNo, customerName, timeRange, dateFrom/To, page | setSearchQuery(智能解析:4位以下=车号,5位以上=伝票No), setTimeRange |
| `useCustomerSearchStore` | No | 顾客搜索条件 | - |
| `useProductStore` | No | products[], categories[] | fetch, updatePrice |
| `useLayoutStore` | zustand/persist('layout-settings') | collapsed, pinned, position(left/right/top/bottom), theme(light/dark), slipBgColor | toggleTheme, setPosition |
| `useCompanySettingsStore` | No | logo, companyName, slogan | fetch |
| `useFavoriteStore` | No | favoriteIds[] | toggle, fetch |
| `useSlipActionStore` | zustand/persist('slip-action-flags') | doPrint, doEmail, doLine, **doSlack**, doLedger | toggle, setAll, reset |
| `useTourStore` | No | onboarding状态 | - |
| `usePinPolicyStore`(新增) | **刻意不 persist**(每次读服务器) | protectedPaths[], idleLockSeconds, pinMaxAgeDays, pausedUntil/pausedBy | fetch;取得失败时 **fail-closed**(倒向"仍在保护中",不是"未暂停") |
| `useSlipEditLogStore`(新增) | localStorage(经 slipEditLogStorage) | 伝票输入的撤销/重做日志(diff形式, per tab) | 单点订阅 `useSlipTabStore` 记录差分;undo/redo;**不修改 `useSlipTabStore` 本身**(20个写入口逐一包会漏,改走订阅差分) |

## API Client (api/client.ts)

- baseURL: `import.meta.env.VITE_API_URL || '/api'`
- Request interceptor: `Authorization: Bearer {token}` from localStorage
- Response interceptor: 401 → clear auth + redirect `/login`,但 **`config.skipAuthRedirect: true`** 的
  请求例外(`shouldForceLogout()`)——目前仅 `POST /auth/pin/verify` 用它: PIN 输错也是 401,但登录状态
  不该被打断,否则 `PinPromptModal` 的"PIN不正确"提示永远显示不出来
- **`decodeBlobErrorBody()`**(新增): `responseType:'blob'` 的请求失败时,后端返回的 JSON 错误体会以
  Blob 原样到达,同步的 `getApiErrorMessage()` 读不了 Blob。响应拦截器统一尝试把 json/text 类型的
  Blob 解码回对象,调用方(PDF・请求书・買掛明细书・CSV 等全部 blob 端点)无需各自处理;真正的二进制不受影响
- 错误处理辅助函数(新增,供各页面 catch 统一调用): `getApiErrorMessage(err, fallback, statusMessages?)`
  (优先取後端 `{message}`/`{error}`,否则按状态码给通用文案) / `isForbidden()`(403) /
  `isEndpointUnavailable()`(404或网络错误,用于新功能后端未部署时降级为空态而非报错) / `isNotFound()`(404)
- Vite proxy: dev server proxies `/api` to `http://localhost:8080/api`

## API Modules (28个)

**F6 已删**: weighingCards.ts / settlements.ts / inventory.ts。**F6 后新增/复活**: operators.ts(F6)、
payments.ts(F8-C 売掛金复活,与 F6 删除的旧实现不同)、shipments.ts(F8 売掛金买主别工作台新增,仅
`patchDueDate` 一个方法)、priceCenter.ts / publicPrices.ts(商品价格中心与官网公開価格旧版)、
salesRecords.ts(F8-B4)、slipDrafts.ts(V18)。

| Module | 主要方法 |
|--------|---------|
| auth.ts | login, getOperators, changePassword, getMe |
| operators.ts | F6 `operatorAdminApi`(ADMIN): list(`/operators/manage`), create, changeRole, changeActive, resetPassword |
| slips.ts | create, update, search/searchPaged, getTodaySlips, getById, markPrinted, cancelPrint, delete, restore, batchVoid, batchDelete, downloadPdf, executeActions, **recover**(F5 補完入力, ADMIN) |
| customers.ts | getAll, search, advancedSearch, getAllPaged, advancedSearchPaged, searchByPlateNo/Exact, getRegions, getPlateRegions, getById, getDetail, getTransactions, create, update, delete, updatePhoto, bulkImport, **mergePreview, merge**(F4) |
| products.ts | getAll, getByCategory, update, batchUpdate, create (+F4: 自動作成品目の一覧/確認) |
| statistics.ts | getDashboard, getDaily, getMonthly |
| favorites.ts | getAll, add, remove |
| remarks.ts | getAll, create, update, delete |
| companySettings.ts | get, update |
| categories.ts | getAll, create, update, delete |
| marketPrices.ts | getAll, create, update, delete |
| cashManagement.ts | getLedger, createEntry, getExpenses, getDailyCashCount |
| billingRules.ts | CRUD |
| competitorPrices.ts | CRUD |
| invoices.ts | CRUD |
| notificationSettings.ts | get, save, testEmail, testLine, **testSlack** |
| payables.ts | F1: list, getSummary, listPayments, recordPayment, voidPayment |
| taxReports.ts | F2: getStatus, preflight, generate, downloadFile, markSent, getMailDraft, getHistory |
| printTasks.ts | `printTaskApi`: listFailed, countFailed, close(F6 后保留, 供通常伝票印刷的補打キュー) |
| expenseAccounts.ts | F4 `expenseAccountApi`: getAccounts, createAccount, updateAccount, deleteAccount, getAliases, createAlias, deleteAlias, classify, getUnclassified, assignAccount(`PATCH /cash/expenses/{id}/account`)(F6 起全端点 ADMIN) |
| syncHealth.ts | F5 `syncHealthApi`: getByDate, getRange, snapshot, getSummary |
| priceCenter.ts | `priceCenterApi`(新增): getItems/getProductItems, patchItem/patchProductItem(s), sync, getProductHistory(Global), getProductPriceRelations/saveProductPriceRelation/deleteProductPriceRelation, previewProductImport(Xlsx)/saveProductImport(Xlsx)/downloadProductImportTemplateXlsx |
| publicPrices.ts | `publicPriceApi`(官网発布旧版, ADMIN, 新增): getStatus, createDraft, issuePreview, confirm, getDiff, getRevisionGaps, createRollbackCandidate, getRollbackTargets;`excelEmergencyApi`: open, close, issueGrant, getMode, getReminders, acknowledgeReminder |
| shipments.ts | `shipmentApi`(新增): 仅 `patchDueDate`(入金予定日单笔变更,供 `ReceivablesPage` 用;出荷搜索/详情属于 payments.ts 一侧) |
| payments.ts | F8-C `paymentApi`(売掛金侧,新增/复活): list, record, allocate, autoAllocate, void, addCollectionLog, receivableShipments, receivableSummary |
| salesRecords.ts | F8-B4 `salesRecordApi`(只读,无写入端点,新增): list, summary, byCustomer, byProduct, monthly |
| slipDrafts.ts | V18 `slipDraftApi`(仅需登录,所有者校验在Service层,新增): create, get, list, update, remove |

## Utils (97个源文件;下表仅列主要者,2026-08-31 实测,新增太多不逐一列出)

> F6 已删: `weighing.ts`、`shipmentCalculation.ts`(及各自测试)。
> 另有 `src/navConfig.ts`(导航/权限唯一数据源)+ `src/navConfig.test.ts`,以及 `src/navPrefs.ts`
> (手机底部tab与并排顺序,2026-08-17 从 navConfig.ts 分出)+ `src/pinProtectedRoutes.ts`(PIN关卡受保护
> 路径清单的既定值)—— 均在 `src/` 根目录, 不在 utils/ 下。

| File | 用途 |
|------|------|
| calculation.ts | 核心计算: calcDustDeduction, calcNetWeight, calcItemAmount, calcTax, calculateLine |
| draftStorage.ts | localStorage下书保存(伝票tabs自动保存) |
| remarkStorage.ts | localStorage常用备注缓存 |
| plateValidation.ts | 分类番号バリデーション(数字+指定英字ACFHKLMPXYルール) |
| toHalfWidth.ts | 全角->半角数字变换(所有数字input必须适用) |
| productSearch.ts | 商品名搜索ロジック |
| romajiKana.ts | ローマ字->ひらがな変换 |
| recentRegions.ts | 最近使用地域localStorage |
| imageCompress.ts | 画像压缩(上传前) |
| searchHistory.ts | 搜索履歴localStorage(最大10件), addHistory/getHistory/clearHistory |
| tourSteps.ts | オンボーディングツアー定义 |
| payables.ts | F1 買掛金前端逻辑(+payables.test.ts) |
| taxReport.ts | F2 税理士報告前端逻辑(+taxReport.test.ts)。⚠️ **不再导出 `createEpochGuard`** — 已提到 epochGuard.ts |
| batchPrint.ts | 連続印刷的状态迁移纯函数(+batchPrint.test.ts)(F6 后保留, 供通常伝票印刷) |
| printPdf.ts | PDF iframe 打印工具(F6 后保留)。SlipForm / 批量打印 / 补打队列共用;`afterprint` 触发即清理,未触发的浏览器保留 60 秒(旧实现 3 秒 revoke 会丢 PDF) |
| expenseAccounts.ts | F4 経費科目分组纯函数(+expenseAccounts.test.ts)。10 大分类按正典顺序,未知分类按初出顺序置尾 |
| customerMerge.ts | F4 顧客統合向导纯函数(+customerMerge.test.ts)。统合不可撤销 → 事前警告生成与可执行判定集中于此 |
| syncHealth.ts | F5 同期健全性纯函数(+syncHealth.test.ts)。SyncHealthPage 与 Dashboard 横幅共用: 标签/色调/新鲜度判定/期间默认值与 clamp |
| **epochGuard.ts** | **共用的过期(stale)响应守卫**(+epochGuard.test.ts)。从 `taxReport.ts` 提出的通用工具:切换目标(月/顾客/选中)时调 `next()` 推进 epoch,回来的响应 epoch 不符即丢弃。使用方 3 处: `TaxReportPage` / `SyncHealthPage` / `CustomerMergeWizard` |
| cashLedgerColumns.ts | 出納帳列定义・宽度・表头文言的**唯一出处**(`ledgerColLabel()`),含见出しの日付 `formatLedgerTitle()` |
| cashLedgerRow.ts | 出納帳1行的判断: 摘要组装(顾客名+品目+仕入)・未払区别(月結済/一部/未払/**债务なし**=幽灵债权) |
| cashLedgerCsv.ts | 出納帳CSV(前端流仪 BOM+CRLF+RFC4180引用,与税理士CSV是完全独立的两套口径,不可混用) |
| receivables.ts / receivableSchedule.ts | F8 売掛金买主别工作台的纯函数(汇总・催收排程) |
| salesRecords.ts | F8 売鉄記録前端逻辑(明细/月次/买主别/品目别) |
| priceCenterDisplayMode.ts / priceCenterTemplate.ts | 商品价格中心: 展示方式4択的判定・区间价格模板 |
| publicPrice.ts | 官网公開価格(旧版)前端逻辑 |
| pinExit.ts | PIN関卡: 安全退出目的地判定(`safeExitPath()`),取代早期"仅登出/仅改PIN"两个出口 |
| pinPause.ts | PIN関卡的全局暂停判断(`pin_policy.paused_until`,配 usePinPolicyStore) |
| surnameSuggest.ts / surnameFullDict.ts / surnameMerge.ts | 拼音→日本姓氏候补(tier0固定200件+tier1全量约9.8万件合流,配 useSurnameSuggest) |
| navFit.ts | 导航横栏収纳个数实测(`planInlineCount()`,配 useTrackFit,用 offsetLeft/offsetWidth 而非 getBoundingClientRect) |
| slipEditLog.ts / slipEditLogStorage.ts | 伝票输入撤销/重做日志的diff构建与localStorage持久化(配 useSlipEditLogStore) |
| money.ts | 金额显示口径统一(F8 起从各处零散格式化逐步收拢至此) |
| **現金** cashBalance / cashBalanceStrip / cashDayStatus / cashManualEntries / cashWriteGuard / denominations / priceFromAmount / priceAlertLabel | 現金管理・出納帳の純関数群(残高・残高帯・日の状態・手入力・書き込み守衛・金種・金額からの単価逆算・建値アラート表示)。ファイル名のみ列挙、個別の用途は各テスト参照 |
| idDocument.ts | **身分証写し(V74)の判断は全部ここ**: 徽章状态(`customerId` 为空一律 hidden、取状态失败绝不显示未コピー)/ OCR 反映的默认勾选(只有当前值为空才勾)/ job 状态与超时 / 代理在线判定 / 番号遮蔽显示。JSX 不许直接写判断,`idDocumentSlipWiring.guard.test.ts` 用 `?raw` 钉住 SlipForm 的接线 |
| serverDraft.ts / slipDraftSave.ts | サーバ側の伝票下書き(V18)。`draftStorage.ts` の `DRAFT_EPOCH` は本番リセット時にブラウザ内の旧下書きを捨てる世代番号 — 番号を上げた版を**リセット前に**配ること |
| taxReportBackfill.ts | 預検12の補完の純関数(件数は後端の `count` を通す。作廃済み派生出荷は `blocked` として成功数から外す — 混ぜると偽成功ループに戻る) |
| slipTabState.ts / numberInput.ts / requestKey.ts / customerBoost.ts / paymentSchedule.ts | タブ状態・数値入力・保存の冪等キー(V21 `client_request_key`)・顧客候補の重み付け・支払予定(名前のみ、詳細は各テスト) |

## Hooks (13个, 2026-09-07 ls 实测)

| Hook | 用途 |
|------|------|
| useCustomerSearch | 车号精确検索 + 拼音名前搜索, 返回matches + isSearching |
| useIsMobile | matchMedia(768px) 返回 boolean |
| useSurnameSuggest(新增) | 拼音→日本姓氏候补(tier0固定200件同步 + tier1全量约9.8万件异步合流)。仅当输入像拼音时才下载约2MB全量词典,日语输入的操作员一次都不下载 |
| useBackClosesLayer(新增) | 用浏览器"返回"关闭叠加层(弹窗/详情),避免 `PageTransition` 按 pathname 做 key 导致整页重挂载吞掉筛选条件与页码 |
| useLedgerStats(新增) | 出納帳统计区6项数据的独立获取,互不拖累(1项失败不影响其余);图表4项仅展开时才发起请求,印刷済未确认1项常驻请求 |
| useTrackFit(新增) | 横向排列容器的溢出个数实测(配合 utils/navFit.ts),用 offsetLeft/offsetWidth 而非 getBoundingClientRect(避免 transform:scale 干扰采寸) |
| useIdDocumentStatus / useScanJob(V74) | 身分証写しの状態取得(键在 `tab.customerId`,七个进出口全走一处)/ スキャン作業の 1.5s ポーリング(终态・200s 超时・卸载即停) |
| useScannerAgentStatus / useCashCommandKey / useCashManagerOverview / useCashWorkspace / useLayer | 扫描代理在线状态 / V71 現金締めの命令キー・管理者概況・workspace(ルートから外れているが温存)/ 叠加层管理(名前のみ、用途は未精読) |

## CSS Theme System (index.css)

> **配色宪法（必读）**: 任何 UI 改动前先读 `docs/DESIGN-color-system.md`（2026-08-08 大王批准）。
> 五条规则速记: ①一屏一主色(蓝=可交互,实心主按钮每屏≤1) ②语义色只说语义(红=破坏/琥珀=警告/绿=确认,装饰无彩)
> ③数据色只上6px点(永不全涂+白字,图表除外) ④数字无彩(字重+tabular-nums立层次,涨跌只染箭头)
> ⑤状态色以 TabBar STATE_COLORS 为唯一正本。emoji 不作 UI 图标。禁止 raw 色类表达语义,走 accent-*。

### CSS Variables (空格分隔RGB值)
```css
:root {
  --layout-bg: 243 244 246;      /* gray-100 */
  --content-bg: 255 255 255;
  --card-bg / --card-alt / --text-primary / --text-secondary / --text-tertiary
  --border-color / --border-strong / --hover-bg / --input-bg / --input-border
  --table-header / --table-stripe / --badge-bg / --skeleton
}
.dark { /* 全部覆盖为暗色值 */ }
```

### Theme Utility Classes

🔴 **かつての `t-*` 工具類（`t-bg-card` 等）は死んでいる** —— どの CSS にも定義が無く、
付けても何も起きない。2026-09-19 に残っていた 17 か所を現行トークンへ直し、
`utils/deadThemeClasses.guard.test.ts` が再発を止めている。

現行は Tailwind の素のトークン:

```
背景   bg-surface-card / bg-surface-alt / bg-surface-table-header
文字   text-content / text-content-secondary / text-content-tertiary
枠     border-line
hover  hover:bg-surface-hover   ← JSX に :hover を書く（昔と逆）
```

### Usage Pattern
```tsx
<div className="bg-surface-card border border-line rounded-lg hover:bg-surface-hover">
  <span className="text-content-secondary">...</span>
</div>
// 生の変数を使うときは空白区切り RGB: bg-[rgb(var(--card-bg))]
```

### Accent Colors (light/dark aware)
accent-{indigo,emerald,blue,amber,red,green,purple,cyan,teal}-{bg,border,text}

### SlipForm Specific
section-label, calc-field-bg/text, amount-field-bg/text, active-row-bar
slip-section-bar-{indigo,emerald}, slip-section-title-{indigo,emerald}
slip-calc-field, slip-amount-field, slip-row-active-data
confirmed-field, plate-no-input, customer-name-input, furigana-badge

## Responsive Patterns

- **Breakpoint**: `md:` (768px) Tailwind prefix + `useIsMobile()` hook
- **Display toggle**: `hidden md:block` / `md:hidden`
- **Table->Card**: TransactionHistory, SlipForm items -> MobileSlipItemCard
- **Modal fullscreen**: `w-full h-full md:w-[Xpx] md:h-auto rounded-none md:rounded-2xl`
- **MobileBottomNav**: fixed bottom, 4 tabs(默认候选顺序,可在`/settings/appearance`拖拽改排序) + その他 dropdown menu, safe-area padding
- **Touch targets**: **48px** — `min-h-touch md:min-h-0`（`--touch-min` in `index.css` is the source of truth）
  - ⚠️⚠️ **`md:min-h-0` / `md:min-w-0` を使わず `max-md:min-h-touch` を使う。**
    `md:xxx-0` は PC 側に宣言を出すので**呼び出し側の指定を打ち消す**
    （実測: ログイン送信が PC で 50 → 44px／▼ が 38 → 36.7px）
  - 共通部品に下限を足す前に、**呼び出し側が自前の寸法を渡していないか grep する**
  - 「0 件」と書くときは**射程も書く**（走査は伏せてある物を数えない＝「既定の姿で 0 件」）
  - **インライン style は class に必ず勝つ**。効かないときは `getAttribute("style")` を見る
  - 小さいまま残したい物（チェック等）は **`<label>` で包んで的だけ 48px**
  - ⚠️ `onClick` を持つ `<p>/<tr>/<div>`（role 無し）は **走査から見えない幽霊**。
    `findGhostTargets()` で別途数える（`cursor` は継承するので最外側だけ）
  - ⚠️ 表の行の高さは **`<td>` に `h-touch md:h-auto`**（`tr` の height も `td` の min-height も効かない）
  - ⚠️ `tailwind.config.js` を変えたら **dev server を再起動**（設定は熱更新されない）
  - 検算は `utils/touchTarget.ts` の `findSmallTouchTargets()` を **375px の実ブラウザ**で
    （jsdom は寸法を測れない／**一覧は行が在る状態で**測る）
  - 検査は `utils/touchTarget.ts` の `findSmallTouchTargets()` を 375px の実ブラウザで。**class 走査では足りない**
    （幅が親に奪われる型は class からは見えない）
- **Safe area**: `viewport-fit=cover` + `env(safe-area-inset-bottom)`

## Key Patterns

### Form Pattern (SlipForm)
1. SlipTabStore manages multi-tab state (max 7 item rows per tab)
2. `updateTabItem()` triggers auto-calculation via `calculateLine()`
3. ProductSelector opens as modal, writes productName/unitPrice/dustRate to row
4. Save: POST/PUT -> markTabSaved -> status INPUTTING->SAVED->PRINTED->LEDGER_CONFIRMED(画面上の状態語は empty→入力中→保存可→saved→modified→printed→confirmed)
5. Draft auto-save to localStorage via draftStorage

### Popup Mutual Exclusion
PlateCard popups (MiniRegionPicker, ClassNumPad, KanaPicker) use custom event `plate-popup-close` to close siblings.

### Navigation — `src/navConfig.ts` 是唯一数据源(F6)

- **所有菜单项与角色限制只写在 `navConfig.ts`**(`ROUTE_ENTRIES` / `NAV_ENTRIES`),PC 纵侧栏 / PC 横栏 /
  设置下拉 / 移动端底部导航全部从它派生(`visibleGroups`)。F6 之前菜单常量在 Layout.tsx 与
  MobileBottomNav.tsx 双重管理,实际发生过两处"一边隐藏一边泄漏"的缺口。
- 角色控制用 **`NavEntry.roles?: string[]` 白名单**(`roles` 省略 = 全角色 ADMIN+OPERATOR);
  `role === null` 时 **fail-closed**(隐藏所有带 roles 限制的项)。
- `NavEntry.hiddenFromNav?: boolean`(新增): 保留路由/PIN/直达信息但不进日常菜单,目前仅
  `/public-prices` 使用(旧版官网発布保守用,日常操作已转到 `/price-center`)。
- CTA 项只剩一个: 伝票入力(`/new-slip`, `CTA_ENTRY`)。
- `landingPath(role)`: ADMIN→`/dashboard`,其他→`/new-slip`("/" index 由 RoleLanding 渲染跳转)。
- `canAccess(pathname, role)` 供 RequireRole 路由守卫使用。
- ⚠️ **移动端底部 tab 不再是硬编码固定4个** — 2026-08-17 起移到 `src/navPrefs.ts` 的
  `mobileTabEntries()`,并配 `components/nav/NavOrderEditor.tsx`(dnd-kit拖拽)让使用者在
  `/settings/appearance` 自行排序。旧版"ADMIN=伝票/履歴/ダッシュ/顧客,OPERATOR=伝票/履歴/顧客/現金"
  只是**默认候选顺序**,不再是唯一结果。
- 横栏/侧栏放不下的项目由 `components/nav/NavOverflowMenu.tsx` 统一收纳(原"設定下拉"泛化而来);
  导航图标改为 `components/nav/navIcons.tsx` 单一表(此前 Layout.tsx / MobileBottomNav.tsx / 各页面
  标题共3处各写一份图标,现已归一)。

分组与角色白名单(以 `navConfig.ts` ROUTE_ENTRIES 为准,2026-08-31 实测):

| 分组(area) | 项目 | 路径 | `roles[]` |
|------|------|------|-----------|
| 業務(daily) | 取引履歴 / 顧客管理 / 商品管理 / **官网価格中心** / 現金管理 / **出納帳** / **小口現金** / 買掛金 / 同期健全性 | `/history` `/customers` `/products` `/price-center` `/cash` `/ledger` `/petty-cash` `/payables` `/sync-health` | —(全角色) |
| 経営・分析(management) | ダッシュボード / 統計レポート / 税理士提出資料 / **売鉄記録** / **売掛金** / 官网公開価格(旧版) | `/dashboard` `/reports` `/tax-reports` `/sales-records` `/receivables` `/public-prices`(`hiddenFromNav`不进菜单) | **`['ADMIN']`** |
| 設定(settings) | **外観設定** / 備考設定 / **PIN設定**(本人用,非ADMIN限定) | `/settings/appearance` `/settings/remarks` `/settings/pin` | —(全角色) |
| 設定(settings) | **PINの方針** / 会社設定 / 経費科目 / 通知設定 / 操作員管理 | `/settings/pin-policy` `/settings/company` `/settings/expense-accounts` `/settings/notifications` `/settings/operators` | **`['ADMIN']`** |

> **三层一致原则(F6)**: 菜单(navConfig)= 路由(RequireRole 组件)= API(`@RequireRole` 注解)。
> "只在菜单里隐藏"不是权限分离 — 三层必须同步修改,守卫用例在 `src/navConfig.test.ts` 与后端
> `F6PermissionBoundaryTest`。**当前 ADMIN 专属路由(RequireRole)共 12 个**,比 navConfig 里带
> `roles:['ADMIN']` 的 11 条菜单项多1个 —— `/tax-reports/:year/:month/review` 是税理士報告的下钻
> 子页,不单独出现在菜单里,但同样受 RequireRole 保护。
- Mobile: MobileBottomNav replaces sidebar (fixed bottom bar),顺序可在 `/settings/appearance` 自定义
- React Router 6 with React.lazy code splitting

### Print
- 印刷已迁移到 **PDF iframe 方式**(`utils/printPdf.ts` 的 `printSlip()`),SlipPrintPreview 组件已废止
- 后端 `GET /slips/{id}/print-pdf`(快照渲染)/ `GET /slips/{id}/pdf`(实时预览)
- 印刷失败进入補打キュー(PrintTaskQueuePanel + `printTasks.ts`)
