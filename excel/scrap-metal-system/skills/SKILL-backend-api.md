# SKILL: Backend API (Spring Boot 3.5.8 + Java 21)

## Architecture

```
com.scrapmetalrecycling/
  ScrapMetalApplication.java    # @SpringBootApplication
  config/     (13 files)        # CORS, JWT, Role, MyBatis, Exception, DataInit, ResourceNotFound, ResourceLocked, ForbiddenOperation, PinLocked, ExcelImportRejected, PriceCenterAsync
  controller/ (31 controllers)  # REST endpoints（F6 で WeighingCard/Settlement を削除、PriceCenter/PublicPrice 追加・ExcelEmergency は 2026-10-23 撤去）
  service/    (80 services)     # Business logic（F6 で WeighingCard/Settlement を削除。PriceCenter/官网公開価格発布(Catalog*)/競合価格比較可能性/Excel緊急モード等が2026-08に急増、38→80）
  entity/     (60 entities)     # MyBatis Plus @TableName
  mapper/     (67 mappers)      # BaseMapper + custom SQL (SyncHealthMapper は Entity 非対応の集計専用、VbaChannelHeartbeatMapper 追加)
  dto/        (53 DTOs)         # Request/Response objects
  handler/    (1 handler)       # StringArrayTypeHandler
  util/       (27 utils)        # CsvUtil, ExpenseAccountNormalizer, FiscalYearUtil, FuriganaUtil, JwtUtil, JapaneseNameNormalizer, MetalsApiConverter, PaymentDueDateCalculator, PdfFontUtil, PinyinUtil, SlipTaxCalculator, CatalogSigner/CatalogWireBuilder等(官网発布系)
```

> 現状: リポジトリは **V239 / 次の空きは V240**。本番は V235（2026-12-07 00:38 JST SSM 実測・failed0・後端 app-20261206-221806-eb71e27f8.jar・公開仓库 recycle-navi-app へ切替後の初便）。新しい移行は合流時に規則Aで番号を確定し、発布前に本番を再実測すること。
> 本番に何版まで適用済みかは分支からは判定できない（実測が要る）。
> F4(V11/V12)・F5(V13/V14/V15)・F6(V16) は本番稼働済み。本番の適用済みバージョンは
> `flyway_schema_history` で確認すること（推測しない）。
>
> ⚠️ この「次の版番号」を書いた行に、他の `V◯◯__` というファイル名を並べて書かないこと。
> `MigrationVersionRegistryTest` は該当行に現れる **すべての** `V◯◯__` を「配っている番号」として
> 読むので、例示のつもりのファイル名でも赤くなる。

## Config Files

### CorsConfig.java
- `@EnableScheduling` enabled
- CORS: `app.cors.origins` (comma-separated patterns), default `http://localhost:*`
- Interceptor chain: JwtAuthFilter (order=1) -> RoleAuthInterceptor (order=2)

### JwtAuthFilter.java (HandlerInterceptor)
- PUBLIC_PATHS (no JWT required, **完全一致のみ・前方一致なし**):
  - `/auth/login`, `/auth/branding`
  - `/auth/operators` は 2026-07 に非公開化(氏名一覧の公開停止) → **要JWT**
  - 旧 `/customers/migrate-*` 系エンドポイントは削除済み
- VBA_PATHS (VBA/Excel 連携専用, **`X-Vba-Key` ヘッダー必須**, JWT不要):
  - `/slips/vba-sync`, `/slips/vba-sync-batch`, `/slips/vba-pull`, `/slips/vba-today-count`
  - `/slips/vba-max-slip-no`, `/slips/reserve-slip-no`, `/slips/vba-slip-numbers`
  - `/stats/vba-shiire-matrix`
  - `/inventory/outbound/vba-sync`, `/inventory/outbound/vba-pull`, `/customers/vba-pull`
  - 前缀匹配(VBA_PATH_PREFIXES, 2 处): `/slips/vba-ledger-confirm/`、`/slips/by-no/`
    (后者 2026-07-31 追加 — `modManualSync.ManualPushToWeb` 推送后校验只带 X-Vba-Key 来 GET,
    此前不在白名单导致手动工具一直误报「送信失敗」。该前缀下只许挂只读端点)
  - `app.auth.vba-api-key` 未設定なら VBA チャネル全体 403(**fail-closed**);比較は MessageDigest.isEqual(定数時間)
  - **vbaChannel 放行机制**: Key 校验通过后 JwtAuthFilter 在 request 上打 `vbaChannel=true` 属性;
    `RoleAuthInterceptor` 见此属性即放行 `@RequireRole` 检查(VBA 通道无 role,是另一套认证体系)。
    因此 InventoryController 等类级 ADMIN 封存**不影响** VBA 白名单端点。守卫: `JwtAuthFilterVbaPathTest`
- SCANNER_AGENT_PATHS (スキャナ常駐エージェント専用, **`X-Scanner-Key` ヘッダー必須**, JWT不要。V74):
  - 完全一致: `/scanner-agent/poll`
  - 前缀匹配(SCANNER_AGENT_PATH_PREFIXES, 1 处): `/scanner-agent/jobs/`
    (配下は progress / result / print-result / fail の 4 本。
    🔴 **この配下にブラウザ向け端点をぶら下げない** — 足した瞬間に共有鍵だけで通り、role 検査も素通りする)
  - **`/scanner-agent/status` は意図的にこの集合に入れない** = JWT 側。画面が「エージェントは生きているか」を見る端点
  - `app.auth.scanner-agent-key`(env `SCANNER_AGENT_KEY`)未設定ならチャネル全体 403(**fail-closed**);
    比較は MessageDigest.isEqual(定数時間)
  - ⚠️ **VBA 鍵とは別の鍵にする** — 9/1 の切源手順は `VBA_API_KEY` を空にするので、
    相乗りすると同じ日にスキャナ連携も死ぬ
  - **scannerAgentChannel 放行机制**: vbaChannel と同じ 3 行。守卫: `JwtAuthFilterScannerPathTest`
- リクエストボディ上限 20MB(413 返却, Nginx client_max_body_size と二重防御)
- Extracts Bearer token, parses JWT claims -> sets `operatorId`, `operatorName`, `role` as request attributes
- `app.auth.enabled=false` disables all auth

### RoleAuthInterceptor.java
- `@RequireRole({"ADMIN","OPERATOR"})` annotation on method or class(メソッド → クラスの順で検索)
- Reads `role` from request attribute (set by JwtAuthFilter)
- `vbaChannel=true` 属性(X-Vba-Key 検証済み)のリクエストは role 検査をスキップ
- `scannerAgentChannel=true` 属性(X-Scanner-Key 検証済み, V74)も同じくスキップ
- Returns 403 if role not in allowed list

### RequireRole.java
- Custom annotation: `@RequireRole("ADMIN")` or `@RequireRole({"ADMIN","OPERATOR"})`

### MybatisPlusConfig.java
- Standard MyBatis Plus configuration

### GlobalExceptionHandler.java
- `@ControllerAdvice` for unified error responses

### DataInitializer.java
- Seeds 56 products + 3 operators on first run
- Password migration logic (plaintext -> SHA-256)

### ForbiddenOperationException.java
- 403 を投げる専用例外。**エンドポイント単位ではなく操作単位**の権限に使う
- 代表例(F4/V12): `PUT /products/{id}` は誰でも通るが、**名称変更だけ ADMIN 必須** →
  `ProductService.RENAME_FORBIDDEN_MESSAGE`(「商品名の変更には管理者権限が必要です」)をフロントがそのまま出す

## Controller Endpoints (135 Controllers, 2026-12-09 演示套件 DemoController・2026-12-08 Excel 売鉄記録の受け取りと照合 ExcelSaleLedgerController・2026-12-03 競合先の比較する／しない CompetitorSettingController・2026-11-25 開単の「看车牌」YardPlateLookController・2026-11-24 受付の印刷の時機 CounterPrintSettingsController・2026-11-23 価格のお知らせの同意 PriceNotifyController・2026-11-21 本人確認書を探して選ぶ HonninKakuninSearchController・2026-11-21 価格に敏感な客の引き留め RetentionController・2026-11-20 緊急ロック EmergencyLockController・2026-11-19 客向けの相場のうごき頁 MetalTrendController・2026-11-18 受付 iPad 前面カメラの顔照合 CounterFaceController・CounterFaceAgentController・2026-11-17 Excel v4 双方向同期 ExcelSyncController・2026-11-18 本人確認書のまとめ落とし HonninKakuninBulkController・2026-11-16 ログインロックの解除 OperatorLoginLockController・2026-11-16 商品の統合 ProductMergeController・2026-11-16 売鉄の買主の引き方 SaleDeductionTendencyController・2026-11-12 店舗アプリ StoreAgentController・StoreAgentAdminController・2026-11-12 外場新建の橙標 FieldPlateKnownController・2026-11-11 監視カメラの店外中継 CameraAgentController・2026-11-10 売鉄記録の検収 SalesInspectionController・2026-11-10 来場カメラの来車 YardArrivalController・2026-11-10 監視カメラ CameraController・2026-11-10 商品選択の模板 ProductSelectorTemplateController・2026-11-09 外場の「触っている」札 SharedWorkPresenceController・2026-11-07 大秤履歴 ScaleHistoryController・2026-10-31 明細待ちスロット・2026-10-31 金属行情周报 MetalMarketReportController・2026-10-31 OCR の声の人 CounterVoiceSetController・2026-10-30 OCR 熟練モード・2026-10-26 別収費用 OffSlipChargeController・2026-10-27 開単の「✎ 修正」・会社名義の車 SlipCustomerCorrectionController・2026-10-25 5 万以上の特典・2026-10-24 秤の自動読取・2026-10-23 ExcelEmergencyController 撤去・2026-10-22 月の仕入目標 BusinessMonthlyTargetController・2026-10-22 開単軌跡 PcTraceController・2026-10-19 固定端末の登録・2026-10-19 OCR 音声案内の開関・2026-10-18 外場上線 FieldLaunchController・2026-10-18 外場の共有作業の長ポーリング・2026-10-18 OCR 利用統計・2026-10-16 OCR 画面の実況・2026-10-15 お客様の付け替え・2026-10-10 P0 A＋取引履歴の証件列 候補実体)

> F6 で **WeighingCardController / SettlementController は削除**(現場計量チェーン全撤去)。
> Shipment / Inventory / Payment はクラスレベル `@RequireRole("ADMIN")` で**モスボール(封存)** —
> 本番実績 0 件、データと API は温存。権限は三層一致(メニュー navConfig = ルート RequireRole 組件 = API @RequireRole)。
>
> **実際の Controller は全 135 個**（2026-12-09 演示套件（DEMO_MODE）DemoController＝`GET /public/demo-status`（ログインなしの公開口・読取専用）・`GET /demo/reset/preview`・`POST /demo/reset`（ADMIN・DEMO_MODE でなければ 404）・`POST /demo/test-scan`（ADMIN/OPERATOR・DEMO_MODE でなければ 404）を足した／2026-12-08 Excel 売鉄記録の受け取りと照合（裁定 307〔仮番〕・V236〔仮番〕）ExcelSaleLedgerController＝`POST /excel/sale-ledger/sync`（ADMIN/OPERATOR・Excel の加載項が送る）と `/sales-records/inspection/excel/*`（ADMIN）を足した／2026-12-03 競合先の「比較する／しない」（大王 12-03 問答卡・V233〔仮番〕）CompetitorSettingController＝`GET /competitor-settings`（ADMIN/OPERATOR）・`PUT /competitor-settings/{code}`（ADMIN）を足した／2026-11-25 開単の「看车牌」（大王 11-25「手动先开」・草稿 8mPJ6PHR4LGMuya7x5AJ21）YardPlateLookController＝`/yard/plate-look`（ADMIN/OPERATOR・`app.yard.look.enabled=false` の間は使えないと答える）を足した／2026-11-24 受付（買取）の伝票を刷る時機（V230〔仮番〕・大王 11-24 問答卡）CounterPrintSettingsController＝`GET /counter-print-settings`（ADMIN/OPERATOR）・`PUT /counter-print-settings`（ADMIN・変更の記録つき）を足した／2026-11-23 価格のお知らせ（SMS）の同意（裁定 306〔仮番〕第③便・V228〔仮番〕）PriceNotifyController＝`/customers/{customerId}/price-notify`（GET・`POST /stop`・`/reask`・`/reask-cancel`・ADMIN/OPERATOR・店員は ON にできない）を足した／2026-11-21 本人確認書を「探して選ぶ」（大王 11-21 問答卡 4 問・V224〔仮番〕）HonninKakuninSearchController＝`POST /legal-ledger/honnin-search`（検索・人ごとの束ね・探した監査）・`POST /legal-ledger/honnin-search/file`（選んだ伝票を PDF／ZIP）・ADMIN のみ・条件は POST 本文（URL に個人情報を載せない）を足した／2026-11-21 価格に敏感な客の引き留め（裁定 306・V223〔仮番〕）RetentionController＝`/retention/*`（ADMIN/OPERATOR）を足した／2026-11-20 緊急ロック（裁定 300・V219〔仮番〕）EmergencyLockController＝`/emergency-lock/status`・`/lock`・`/unlock`・`/recovery-code`（ADMIN＋capability EMERGENCY_LOCK）と `/emergency-lock/recover`（ログイン不要・紙の回復コード・回数制限）を足した／2026-11-19 お客様に見せる「相場のうごき」頁（大王 11-19 問答卡）MetalTrendController＝`GET /public/metal-trend`・ログインなしの公開口を足した／2026-11-13 受付 iPad 前面カメラの顔照合（隠形版 v5・V216〔仮番〕）CounterFaceController・CounterFaceAgentController を足した／2026-11-17 Excel v4 双方向同期 ExcelSyncController／2026-11-18 本人確認書を期間でまとめて落とす HonninKakuninBulkController＝`/legal-ledger/honnin-bulk`・ADMIN のみ・大王 11-18／2026-11-16 登録頁の改版（大王 11-16 /evolve「全按推荐」②）OperatorLoginLockController＝`GET /operators/login-locks`・`POST /operators/{id}/login-unlock`（ADMIN）を足した・2026-11-16 商品管理の統合と元に戻す（裁定 284〔仮番〕）ProductMergeController を足した・2026-11-16 売鉄記録 G 買主の引き方（裁定 282〔仮番〕）SaleDeductionTendencyController を足した・2026-11-12 店舗アプリ 第 1 期（裁定 269〔仮番〕）StoreAgentController・StoreAgentAdminController を足した・2026-11-12 PC 開単頁の「外場新建」橙標（裁定 267〔仮番〕）FieldPlateKnownController を足した・2026-11-11 監視カメラの店外中継（大王 11-11 問答卡「自家の程序が外へ繋ぐ」）CameraAgentController を足した・2026-11-10 売鉄記録の検収訂正（裁定 258〔仮番〕）SalesInspectionController を足した・2026-11-10 来場カメラが読んだ「まだ伝票になっていない来車」を開単へ渡す YardArrivalController を足した・2026-11-10 監視カメラの閲覧トークン CameraController を足した・2026-11-10 商品選択の模板（裁定 201）ProductSelectorTemplateController を足した・2026-11-09 外場同時編集の「いま触っている」札 SharedWorkPresenceController を足した・2026-11-07 大秤履歴 ScaleHistoryController を足した・2026-10-31 明細待ちスロット CounterSlotController・CounterAgentSlotController を足した・2026-10-31 金属行情の周报・快报のプレビューとテスト送信 MetalMarketReportController を足した・2026-10-31 OCR の声の人を後台で選ぶ CounterVoiceSetController を足した・2026-10-30 OCR の熟練モード（熟客不播）CounterVoiceFamiliarController・CounterAgentVoiceFamiliarController を足した・2026-10-26 別収費用（ゴミ代など）OffSlipChargeController を足した・2026-10-27 開単の「✎ 修正」と会社名義の車の黄条 SlipCustomerCorrectionController を足した・2026-10-25 5 万以上の特典 CounterPerkController・CounterAgentPerkController を足した・2026-10-24 秤の自動読取 ScaleAgentController・ScaleController・FieldScaleController を足した・2026-10-23 Excel 緊急モード撤去で ExcelEmergencyController を外した・2026-10-22 月の仕入目標 BusinessMonthlyTargetController を足した・2026-10-22 PC 開単の軌跡 PcTraceController を足した・2026-10-19 固定端末の登録 RegisteredTerminalController を足した・2026-10-19 OCR 音声案内の句ごとの開関 CounterAgentVoiceController・CounterVoiceCueController を足した・2026-10-18 外場上線 FieldLaunchController を足した・2026-10-18 外場の共有作業が変わるまで待つ長ポーリングの SharedWorkWaitController を足した・2026-10-18 OCR 利用統計 CounterAgentUxController・CounterUxStatsController を足した・2026-10-16 OCR 画面の実況 CounterAgentScreenController・CounterScreenController を足した・2026-10-15 伝票の「お客様を付け替える」SlipCustomerReassignController を足した・2026-10-12 データ健康の UnattachedScanController を足した・2026-10-12 UiPrefsController＝操作員ごとの画面の好み `/ui-prefs/{key}` を追加・2026-10-10 P0 A 候補＋取引履歴の証件列の候補の実体・SlipHistoryController と CustomerChangeHistoryController（変更履歴・読み取り専用）を足した。`ControllerCoverageGuardTest` がこの数を機械で見る ——
> Controller を足したらこの行と下の一覧も直す）。個別の節が無いものは名前だけここに挙げる:
>
> | Controller | Path | 类级権限 |
> |---|---|---|
> | OffSlipChargeController | `/off-slip-charges`（`GET`＝日・期間の明細と合計・`/types` の `GET`／`POST`／`PUT {id}`・`POST /gomi`（ゴミの種類・無ければ kg 150 円で作る）・`PUT /gomi/price`・`/export.csv`） | メソッドごと: 一覧・種類の読み・`/gomi` は ADMIN・OPERATOR（OPERATOR は本日分だけ・後端で絞る）、種類の作成／変更・ゴミの単価・CSV は ADMIN（V184・裁定 138／151〔仮番〕。画面はゴミの単価 1 つだけ）|
> | BusinessMonthlyTargetController | `/company-settings/monthly-target` | メソッドごとに ADMIN（GET/PUT・V174 仮番・日報の今月の目標）|
> | SalesRecordController | `/sales-records` | ADMIN（売鉄記録の閲覧専用・書込端点なし）|
> | SalesInspectionController | `/sales-records/inspection`（GET `?fiscalYear\|year&month` 明細ごとの一覧＋仕切書・GET `/search?amountLo&amountHi&slipNo&plate&text[&customerId&productName]` 全期間から探す〔読むだけ・`customerId`／`productName`（完全一致）は画面で選んでいる範囲＝上限で切る前に組の単位で当て、`hitGroups` もその中で数える（これだけでは検索にならない）・当たった組（日 × 買主）を丸ごと一覧と同じ形で＋`hitGroups`・`truncated`・組の上限 `app.sales-record.search-group-limit` 既定 200・条件なしは 400・字の読み方は前端 `utils/saleLedgerSearch.ts`〕・PUT `/slips/{id}/items` 明細の置き換え〔版数必須・確認済／請求書済／入金済は 409〕・POST `/checks` 確認済〔全部か無し〕・DELETE `/checks/{slipId}` 修正する・PUT `/statements` 仕切書の合計〔null で消す〕・GET `/originals?slipIds=` 仕切書の原本の一覧〔`originals`＋生きている結び `links`・中身は運ばない〕・GET `/originals/{id}/content` 保存したバイトそのまま・POST `/originals` 取り込み〔JSON base64・5MB・仕切に 20 枚・同じ sha256 は 409〕・POST `/originals/{id}/retire` 取り下げ／差し替え〔理由必須・一度だけ〕・GET `/documents?slipIds=` 売上明細書の版の一覧〔`documents`・`confirmed`・`currentId`〕・POST `/documents` 明細書を刷る〔`audience`＝BUYER／INTERNAL・PDF を返す・確定済は版の写しから／中身が変わっていれば次の版・確定前は写しを作らず「未確定」〕・GET `/documents/{id}/pdf` 出した版を写しのまま刷り直す・POST `/tax-ack` 「税理士資料を作った後だと分かった上で直す」を押した事実を残す〔`slipIds`・書いた枚数を返す・直すのは止めない〕） | ADMIN。売鉄記録の検収訂正（V204 仮番・裁定 258〔仮番〕）。明細の書き換えは `SlipService.correctSaleRecord`（開単と同じ計算・売掛金・統計・監査 `SALE_CORRECT`）。当社の計量は初回だけ `sale_record_baselines` へ写す。仕切書の原本（V207 仮番）は `SaleStatementOriginalService`：保存したら変えられず消せない（DB の trigger が止める）・先頭のバイトで種類を確かめる。売上明細書（V208 仮番・裁定 261）は `SaleStatementDocumentService`＋版面 `SaleStatementDocumentPdf`：版は買主へ見せた数字の写しで書き換えも削除もできない・請求書を作らず伝票を錠しない・社内用の下半分（当社の計量・差・変えた所）は刷った時点の事実で版に写さない |
> | SaleDeductionTendencyController | `/sales-records/inspection/deduction-tendency`（GET `?customerId\|buyer&before=YYYY-MM-DD&products=…` 読むだけ。品名ごとに `count`・`median`・`max`・`excluded`（20% 超・マイナスで数えなかった行）＋`buyerKnown`・`excelRows`・`systemRows`・品名は 50 まで）＋ GET `/buyers?customerIds=…&before=…`（買主の札の下 2 行: 買主ごとに回数の多い品名 2 つ・字は一番多い書き方・`buyerKnown`・買主は 200 まで・聞いた順で返す） | ADMIN。売鉄記録 G「買主の引き方」（裁定 282〔仮番〕）。母数は Excel 売鉄台帳の最後の取り込み（`ledgerStart` より前・ダスト列）＋`ledgerStart` から確認済の売り伝票（うちで抜いた公斤は引きに入れない）・どちらも `before` の日より前だけ。寄せ方は `util/SaleTendencyKeys`（買主＝`SameNameKey`・品名＝NFKC＋空白除去）の 1 か所。画面は参考の 1 行だけで何も入れない・止めない（124） |
> | ExcelSaleLedgerController | `POST /excel/sale-ledger/sync`（ADMIN/OPERATOR・Excel の加載項が台帳を丸ごと送る・`snapshotId` で冪等・同じ本の写しは保留して要確認へ）＋`/sales-records/inspection/excel`（GET `?fiscalYear\|year&month` 期間の照合〔日 × 買主の組・札・`reviewGroups` は期間の外も含む要確認〕・PUT `/aliases` 会社名を買主へ結ぶ・POST `/review/accept` 入れ替わった行を受け取る・POST `/deleted/remove` 消えた行を伝票から外す・POST `/deleted/dismiss` 伝票はそのまま・POST `/duplicate/ignore` 2 つの本に同じ行のうちこの本の行を数えない・POST `/choose` Excel の数にする／手入力のまま・POST `/copies/{snapshotId}` 写しを受け取る／受け取らない） | sync は ADMIN/OPERATOR・ほかは ADMIN。Excel 売鉄記録の照合（裁定 307〔仮番〕・V236〔仮番〕）。判定は `util/ExcelSaleLedgerJudge` の純関数・書き込みは `ExcelSaleLedgerService`。人が直した伝票は上書きしない（`HAND_DIFF` で要確認へ）・作廃・確認済・確定済・入金済の伝票には当てない |
> | PcTraceController | `/pc-trace/events`（`POST` 受け口）・`/pc-trace/settings`（`GET`／`PUT`）・`/pc-trace/traces/{traceId}`（`GET`） | JWT。受け口と設定の読みは全ロール、設定の更新と軌跡の読み出しは ADMIN だけ（後端で 403・客の資料をそのまま持つため）。記録の失敗は開単を止めない・password／PIN／OCR 自動入力の値は持たない・値 2KB／meta 4KB／1 回 200 件・既定 90 日で毎時自動削除・顧客を消すとその伝票の軌跡も消す（V170 仮番号・大王 2026-10-22）|
> | SlipDraftController | `/slip-drafts` | JWT のみ・所有者本人だけ読み書き |
> | SlipCustomerCorrectionController | `/slip-customer`（`GET /preview`・`POST /apply`・`GET /plate-owner`・`POST /attach-driver`） | JWT + ADMIN/OPERATOR。勾選した欄だけ主档へ（旧値は変更履歴 SLIP_CORRECTION・証明書の原文は不変）・印刷済みは 409 SLIP_PRINTED・会社名義の車は車号＋詳細 3 つが 1 社の法人と全一致のときだけ返す（大王 2026-10-27・裁定 148）|
> | SlipCustomerReassignController | `/slips/{id}/customer-reassign`（`GET` 文脈・`POST` 付け替え） | JWT + ADMIN/OPERATOR。原档は消さない・伝票監査と法定台帳の変更履歴を残す・出納帳の金額は動かさない。作廃・販売・分割・消込済み・同じ受付に複数枚は止める（大王 2026-10-15）|
> | SlipController（事後の訂正・裁定 266） | `/slips/{id}/after-change`（`GET` 文脈）・`/slips/{id}/payment-method`（`PATCH` 現金/月結/振込）・`/slips/{id}/slip-type-after`（`PATCH` 仕入↔販売） | JWT + ADMIN/OPERATOR。伝票の日付・時刻は動かさない・出納帳の行は伝票の日・現金にすれば買掛金を取り消す・日結済みの日は `cash_audit_log` LEDGER/AFTER_CHANGE（expectedDelta）で「結算後の変更」に出る・紙は刷り直さない。作廃・買掛金に本当の支払・分割の区分変更・請求書/入金のある売掛金は 409 |
> | MetalTrendController | `GET /public/metal-trend`（引数なし） | 🔴 **公開（JWT なし）**・`JwtAuthFilter.PUBLIC_PATHS` の完全一致 1 行。お客様に見せる「相場のうごき」頁の材料（大王 2026-11-19 問答卡）。出すのは相場の日付と円/kg（銅＝JX 金属の建値・アルミ/ニッケル＝LME 換算・400 日ぶん）と、官网で公開済み（`website_public_active`）の品目の名前・いまの買取価格（見せ方は官网と同じ 単価／幅／店頭で）・直近 30 日の「前回より」の差額だけ。買取価格の履歴の線は出さない。応答は 5 分覚える（`MetalTrendService`）。何を出さないかは `MetalTrendControllerTest` が逐字で守る |
> | MetalMarketReportController | `/metal-report/weekly/preview`（`GET` HTML・`asOf` 任意）・`/metal-report/flash/preview`（`GET`）・`/metal-report/weekly/test-send`（`POST`・件名に「[测试]」） | JWT + ADMIN だけ（クラスに `@RequireRole`・菜単なし）。周报は毎週月曜 07:30・快报は大変動のときだけ送信台帳で 1 回（裁定 165〔仮番〕） |
> | UiPrefsController | `/ui-prefs/{key}` | JWT のみ・本人の行だけ読み書き（操作員ごとの画面の好み・V153）|
> | CounterAgentScreenController | `/counter-agent/screen`（`POST` 画面の録画束・応答で録る/止めるを返す）・`/counter-agent/screen/config`（`GET` 録り始める前に聞く） | `X-Counter-Key`（受付端末）のみ。`JwtAuthFilter.COUNTER_AGENT_PATHS` の完全一致・単束 3MB 上限・V156 |
> | CounterScreenController | `/counter/screen/devices`・`/live`・`/recordings`・`/recordings/{pageId}` | JWT。実況（devices/live）は ADMIN/OPERATOR、録画（recordings 系）は ADMIN だけで回放ごとに監査を残す。48 時間で毎時自動削除。`/status`（ADMIN/OPERATOR・容量 90% の横幅用）・`PUT /settings`（ADMIN・開関と容量の上限）・`POST /purge`（ADMIN・過去の録画を削除、直近 3 分は残す）。100% でも管理者が止めても、止まるのは録画だけで生中継は続く（`live_only` 束・5 分で消す・大王裁定 2026-10-16） |
> | RegisteredTerminalController | `/counter/terminals`（`GET` 一覧）・`GET /ocr-status`（開単頁の帯: 営業中か・つながっている OCR 端末・0 台なら同じ権限の PC に同じ 6 桁・2026-10-20）・`/register-code`・`/today-code`・`/{terminalId}/rekey-code`・`/codes/{codeId}/cancel`・`/{terminalId}/rename`・`/{terminalId}/revoke`・`/today/{todayId}/cut`・`PUT /settings` | JWT。一覧・帯の状況・今日だけのコード・コードの取り消し・今日だけを切るは ADMIN/OPERATOR、登録コード・鍵の作り直し・改名・作廃・「未登録の端末を通さない」は ADMIN だけ（後端で 403）。6 桁コードは 1 回だけ・10 分・hash で保存。平板側の入口（`/counter-agent/enter`・`/code`・`/enroll`）は CounterAgentController（V166・大王 2026-10-19 草稿 v2）|
> | ScaleAgentController | `/scale-agent/reading`・`/commands`・`/command-result` | 樹莓派だけ。`X-Scale-Key`（`app.auth.scale-agent-key`・空なら全部断る fail-closed）。読数はメモリだけ・取り入れ記録は scale_takes（V172 仮番）|
> | ScaleAgentController（履歴） | `/scale-agent/history-batch` | 同じ `X-Scale-Key`。秤のそばの PC の控えを受ける（uuid＋uid で冪等・返事に消す範囲 `purges`）。`journaled:true` の読数はサーバ側の記録を飛ばす。裁定 229 |
> | ScaleAgentController（線の口） | `/scale-agent/port-status` | 同じ `X-Scale-Key`。秤のそばの PC が線の口を探している（SEARCHING）・見つからない（NOT_FOUND）・繋がった（CONNECTED）を知らせる。30 秒以内の知らせだけ画面の `line` に出す（11-09 USB の差し口替えで COM3→COM4） |
> | ScaleHistoryController | `/scale/history/search`・`/day`・`/trucks`（按车看・裁定 247）・`/by-plate`・`/by-cam-plate`（カメラが秤の上に見た車番で引く・V231〔仮番〕）・`/by-slip`・`/trust`・`/gaps`・`/use`・`/use-undo`・`/settings`・`/retention-preview`・`/purge-preview`・`/purge`・`/purges` | 見るのは全登録員。期限の変更と削除は ADMIN（`@RequireRole`）。裁定 229 |
> | RetentionController | `/retention/overview`・`/gaps`・`/customers/{id}`（札と今日の価格差）・`PUT/DELETE /customers/{id}/watch`・`POST /customers/{id}/review`（YES/NO/LATER・NO は 90 日・LATER は既定で翌朝）・`GET /customers/{id}/order-hint`（開単の 1 行・第②便。今日の官網価がまだ無い朝だけ 7 日以内の前の官網価で比べる＝`RetentionMath.competitorCarried`。候補・朝の知らせはその日の値だけのまま）・`POST /customers/{id}/review/{reviewId}/undo`（最新の答えだけ・YES で付いた札は消す）・`GET /customers/{id}/quotes`・`GET/POST /customers/{id}/contacts`・`GET/POST /quotes`・`POST /quotes/{id}/void`・`/stats?month=YYYY-MM` | JWT + ADMIN/OPERATOR。価格に敏感な客の引き留め（裁定 306〔仮番〕第①便・V223〔仮番〕）。単価・伝票には触れない。朝の知らせは `RetentionAlertService`（09:40/10:40/11:40・1 日 1 通・#経営日報の Webhook だけ・未設定なら送らない・客は姓＋様だけ（`util/RetentionNames`）で電話を載せない・新栄が 11 時まで取れなければ「取れませんでした」を送る・毎回「一覧に入った日」を `retention_absence_episodes` へ記録＝拉回の起点）。設定 `app.retention.*`（`max-median-gap-days` 21・`candidate-min-gap-yen` 20・`no-suppress-days` 90・`fetch-give-up-hour` 11・`page-url`） |
> | PriceNotifyController | `GET /customers/{customerId}/price-notify`（状態・誰がいつ・変更の記録）・`POST /stop`（理由は任意: お客様が不要と言った／番号が本人のものではない／その他）・`POST /reask`（止めている客だけ・次回 iPad でもう一度聞く）・`POST /reask-cancel` | JWT + ADMIN/OPERATOR。価格のお知らせ（SMS）の同意（裁定 306〔仮番〕第③便・V228〔仮番〕）。🔴 店員は ON にできない（ON は客が受付 iPad で自分で押したときだけ＝`/counter-agent/price-notify`）。誰に聞くかは `PriceNotifyConsentService.decide` の 1 か所。SMS の番号はその来店で iPad で確かめた携帯（Q4）。表 `price_notify_consents`・`price_notify_consent_events` は顧客統合で移る |
> | CameraController | `/camera/view-token?ref=slip:N`（複数可・最大 20） | JWT + ADMIN/OPERATOR（大王 11-10 ⑤「登录的员工都能看」）。写真は店内の camera-agent にだけ在り、ここは短命トークン（`cam1.*`・10 分）と代理の URL を渡すだけ。トークンに `"del":true`（写真の削除）を付けるのは**今の**操作員が ADMIN のときだけ（`CurrentActorService` で引き直す）。撮る・消すは画面が代理へ直接。`CAMERA_VIEW_KEY`／`CAMERA_AGENT_URL` が無ければ `configured=false`（画面は「監視カメラ未接続」・伝票は止めない）。形は代理の `view_token.py` と同一（`CameraViewTokenServiceTest` の見本） |
> | CameraController（中継） | `POST /camera/relay`・`GET /camera/relay/{id}`・`/camera/relay/{id}/image`・`/camera/relay-agent` | JWT + **ADMIN だけ**。店外から店内の camera-agent へ命令（白名単 SNAPSHOT / GOTO_PRESET 1–16 / PTZ_MOVE 向き:100–3000ms（必ず止める）/ SET_PRESET 1–16 / READ_CONFIG Snap・Encode / PING。NVR の設定を書く命令は無い——書くのはカメラの預置点だけ（大王 11-28「2・6 号を一番読める向きに固定」））。同時 1 本（409 BUSY）・30 秒で TIMEOUT。画像は `CameraRelayQueue` のメモリに 5 分だけ・`no-store`（大王 11-11「中转但不存」） |
> | CameraAgentController | `/camera-agent/commands`・`/command-result`・`/command-image`・`/look-frame`・`/look-end`（「看车牌」の写しと終わりの報告・代理に `CAMERA_LOOK` が要る） | 事務所 Windows の camera-agent だけ。`X-Camera-Key`（`app.auth.camera-agent-key`・空なら全部断る fail-closed・完全一致・他の鍵と 403 文言を分ける）。長ポーリング 20 秒・画像は JPEG の頭と 9MB 上限（nginx の 10M より下） |
> | ScaleController | `/scale/status`・`/wait`（長ポーリング）・`/take`・`/discard`（画面が値を捨てた＝「未反映」の印・同じ人の行だけ・番号がまだ今なら取り直せる・V178 仮番）・`/command`・`/command/{id}`・`/settings` | JWT + ADMIN/OPERATOR、`PUT /settings` は ADMIN だけ。開関（scale_settings・既定は両方 OFF）が閉じている間は読数を見せず・take は DISABLED・T/Z は 409。`/take` の `mode`（大秤だけ・空＝今までどおり）: `JUST_LEFT`＝車が降りて 60 秒以内の直前の安定値（`seq` はその値の番号・次の車が乗れば即 MOVED）／`UNSTABLE`＝揺れが 10 秒続いた間に一番長く出ていた値（`value` に画面が見た値・サーバが数え直して違えば MOVED）。状態の `truck.justLeft {value, seq, agoMs, remainMs}`・`truck.swing {min, max, mode}` が出ている間だけ取れる。記録は `scale_takes.take_mode`（V206 仮番） |
> | FieldScaleController | `/field-agent/scale/wait`・`/field-agent/scale/take`・`/field-agent/scale/discard` | 外場端末の資格（FieldDeviceFilter・X-Field-Key）。中身は ScaleController と同じ判定・開関が閉じていれば同じく断る |
> | FieldLaunchController | `/field-agent/shared-work/remark`・`/extras`・`/history`（外場端末）・`/shared-work/extras`・`/return-to-field`・`/cancel-return`・`/mark-printed`・`/customer-label`（内場） | 外場の口は端末の資格（FieldDeviceFilter）、内場の口は JWT + ADMIN/OPERATOR。`app.field.enabled` が閉じていれば無い。外場メモ・按日期の履歴（1 回 300 件・続きは `next`→`after`）・内場→外場「戻す」・初回印刷で印刷済み（V162）・外場に見せる客の名（名前だけ・V206〔仮番〕）|
> | CounterPerkController | `/counter-perks`（GET 一覧・POST・`PUT /{id}`・`DELETE /{id}`・`PUT /{id}/enabled`・`PUT /order`・`/categories`・`PUT /video`・`GET /{id}/photo`・`POST /photo-assist`・`GET /{id}/name-voice`） | JWT。一覧・写真・名前の声・`/enabled`（出す／止める）は ADMIN/OPERATOR、ほかは ADMIN だけ。5 万以上の特典の品・分類・開場動画（V178 仮番・大王 2026-10-25） |
> | CounterPrintSettingsController | `/counter-print-settings`（GET・PUT） | JWT。GET は ADMIN/OPERATOR、PUT は ADMIN だけ。受付（買取）の伝票を刷る時機 `SIGNED`（署名＋明細送信済み・既定）／`CONFIRMED`（客の確認後）と変更の記録（V230 仮番・大王 2026-11-24）。PC は受付の行の `printTrigger` で読む |
> | CounterSlotController | `PUT /counter/sessions/{id}/draft-total`・`GET /counter/sessions/{id}/perk-lottery`・`GET /counter/perk-lottery/pending`・`POST /counter/perk-lottery/{drawId}/handed`・`GET/PUT /company-settings/counter-perk-lottery` | JWT。設定は ADMIN だけ（PUT は `requireAdmin`）、ほかは ADMIN/OPERATOR。草稿合計はその受付のタブだけ・抽いた後は `accepted:false`。明細待ちスロット（V190 仮番・大王 2026-10-28 v8）。草稿合計が負なら 0 として受ける。設定は `{enabled, kgPerTruck, bands:[{fromYen, normalRatePct, colaRatePct}]}`＝金額の段（大王 2026-11-01・`bands` を送れば丸ごと置き換え・先頭 0 円・普通は 0 円の段だけ・20 段まで） |
> | CounterVoiceCueController | `GET /counter/voice-cues`・`PUT /counter/voice-cues` | JWT。GET は ADMIN/OPERATOR（見るだけ）、PUT は ADMIN だけ（`CurrentActorService.requireAdmin`）。日本語と英語は同じ開関・既定は全部オン（大王 2026-10-18 裁定・V165） |
> | CounterVoiceFamiliarController | `GET/PUT /counter/voice-familiar/person`・`GET /counter/voice-familiar/people`・`PUT /counter/voice-familiar/people/bulk`・`GET/PUT /counter/voice-familiar/settings` | JWT。person の GET/PUT と people・settings の GET は ADMIN/OPERATOR、bulk と settings の PUT は ADMIN だけ（`requireAdmin`）。熟客の判定は「OCR へ渡す」でサーバが行い display の `voiceFamiliar` へ（V186〔仮番〕・裁定 15x） |
> | CounterVoiceSetController | `GET/PUT /counter/voice-set`・`GET /counter/voice-set/options` | JWT。GET と options は ADMIN/OPERATOR、PUT は ADMIN だけ（`requireAdmin`）。案内（日本語だけ替わる）・スロット日本語・スロット英語の 3 つ。既定 bp_bonnie／bp_poppy／bp_poppy。端末は `/counter-agent/voice-cues` の guideVoice・slotVoice・slotVoiceEn で受け取る（V188〔仮番〕） |
> | CounterAgentVoiceFamiliarController | `POST /counter-agent/voice-familiar/page-seen` | `X-Counter-Key`（受付端末の鍵・`JwtAuthFilter` の完全一致）。熟客が版の上がった頁を聞き終えた控え |
> | CounterUxStatsController | `/counter/ux-stats`（GET `from`・`to`・`includeTest`）・`/counter/ux-stats/versions` | JWT・ADMIN だけ。OCR 平板の使用統計（頁ごとの停留 中央値／P90・離脱・釦と欄・日別／週別／期間全体・版ごとの初見）。開くたびにその場で集計（締めは無い）。客の資料は持たない（V159 仮番号・大王 2026-10-18） |
> | UnattachedScanController | `/sync-health/unattached-scans` | 証件の挂け漏れ一覧・挂ける・別の方として外す(类级 ADMIN+OPERATOR・大王 2026-10-12) |
> | SlipAgentPrintController | `/slips/{slipId}/agent-print` | JWT + ADMIN/OPERATOR（#430・依頼/状態。印刷成功記録は別経路）|
> | SlipPrintSnapshotController | `/slips/{id}/print-snapshots`・`/{version}/pdf` | JWT（通常PDFと同じ）。保存済み印刷版の一覧（version/createdAt/source/slipType のみ・客情報や署名は返さない）と、版を厳密に指定した冻結PDF。保存JSON・会社設定だけから描き、現在情報で補完しない。重要源不足・未対応の拡張項目は409、作廃は409、`X-PDF-Source`/`X-PDF-Snapshot-Version` を返す（C08）|
> | FieldAgentController | `/field-agent`（`/join`・`/qualification`・`/leave`・`/catalog`） | 🔴 **`app.field.enabled=true` のときだけ存在する**（既定 false。下の 4 つの外場 controller も同じ・JWT 迂回の許可リストも同じ条件）。**Bearer を使わない**。`/join` だけ無資格（6 桁の FIELD 班次コード・IP ごとの失敗回数制限・429）、他は `X-Field-Key`（`field1.` + 43 文字）を `FieldDeviceFilter` が完全一致の許可リストに対して検証（V133・未配布）|
> | FieldSharedWorkController | `/field-agent/shared-work/*` | `X-Field-Key`（同上）。外場端末が共有作業（create/line/lease/query/business-*）を読み書きする。本文は厳密な JSON（未知の非 null 項目は拒否）|
> | StaffSharedWorkController | `/shared-work/*` | JWT + ADMIN/OPERATOR。職員側（PC）が同じ共有作業を読み書きする。端末の鍵は使わない。`/catalog-item` は PC が外場の読取を直す（correctReading）ときの品目 1 件（単位・masterRevision だけ・読むだけ） |
> | FieldOutcomeProxyController | `/field/shared-work/query`・`/business-query` | JWT + ADMIN/OPERATOR。外場の結果を職員画面へ読み出す代理（読むだけ）|
> | FieldPlateKnownController | `GET /field/plate-known?number&region&class&kana` | JWT + ADMIN/OPERATOR。外場から来た車牌の 4 要素が過去の伝票・顧客に在るかだけ返す（`{known}`・読むだけ・客の資料は返さない）。PC 開単頁の「外場新建」橙標（裁定 267〔仮番〕）。形が不正な番号は 400 |
> | SharedWorkWaitController | `/shared-work/wait`・`/field-agent/shared-work/wait`（`POST`・本文 `{after}`） | 🔴 `app.field.enabled=true` のときだけ存在。職員（PC）は JWT + ADMIN/OPERATOR、外場端末は `X-Field-Key`（`FieldDeviceFilter` に加えここでも `FieldTerminalService.verify`）。長ポーリング（`DeferredResult`）で「変わった」という番号だけを返し、作業の中身もどの作業かも返さない —— 中身は今までどおり一覧・snapshot・events で取りに行く（大王 2026-10-17「こちらで直せば向こうがすぐ変わる」）|
> | SharedWorkPresenceController | `/shared-work/presence`・`/field-agent/shared-work/presence`（`POST`・本文 `{workId,lineId,action:enter|renew|leave}`） | 🔴 `app.field.enabled=true` のときだけ存在。職員は JWT + ADMIN/OPERATOR、外場端末は `X-Field-Key`（`FieldDeviceFilter.PATHS` に完全一致 1 行）。「いま触っている」札（V200〔仮番〕の presence 列）だけを書き、events・作業の seq・行の version/fence を動かさない。自分の班次の open な作業だけ（2026-11-09 外場同時編集 ②）|
> | ProductSelectorTemplateController | `/product-selector-templates`（GET 一覧・POST 作成〔`import:true` は同じ中身の模板があれば作らない〕・`/{id}/versions` POST 保存 GET 版一覧・`/{id}/revert`・`/{id}/name` PUT・`/{id}/lock`・`/unlock`・`/trash`・`/restore`・GET `/events`） | JWT + ADMIN/OPERATOR。商品選択の模板（V201 仮番・裁定 201・全店共用）。**HTTP DELETE は無い**（回収箱だけ）。同じ中身（`layout.cats` を除いた正規化 JSON の SHA-256）なら版を増やさず `changed:false`。錠・回収箱への書き込みは 409 `TEMPLATE_LOCKED`／`TEMPLATE_DELETED` |
> | ProductMergeController | `/products/{id}/merge-preview?targetId=` GET・`/products/{id}/merge-into` POST・`/products/merges?days=` GET・`/products/merges/{mergeId}/restore` POST | JWT + **ADMIN のみ**。打ち間違いの商品を正しい商品へ統合（V213 仮番・裁定 284〔仮番〕）。明細と在庫の product_id・品名・分類だけ付け替え、重量・単価・金額・印刷快照は触らない（`ProductMergeSqlScopeTest`）。行ごとの旧値は `product_merge_items`、統合元は `product_merges.source_snapshot`。台帳の行が在る伝票は `SlipLegalLedgerService.upsertFor` で組み直す。後から直された明細があれば戻しは 409 |
> | CounterFaceController | `/counter/sessions/{sessionId}/face-check`（GET・`/photo?which=probe|selected|suggested`）・`/counter-face/settings`（GET/PUT・ADMIN）・`/counter-face/customers/{id}`・`/opt-out`（POST 停止＋削除／DELETE 取消） | JWT＋ADMIN/OPERATOR（設定は ADMIN）。結果は推測・人を自動で替えない。今回の写真はメモリ 10 分だけ・no-store。告示の日時が無いと開けない（V210 CHECK）。**C（V217〔仮番〕）**: `/counter/sessions/{id}/face-search`（GET・客が未選択の受付だけ候補 1〜3 人）・`/face-search/photo?customerId=&contactId=`（候補の顔・証明書由来は顔だけ切り出し＋監査 `FACE_VIEW`・OPERATOR も可＝大王 11-18）・`/counter-face/search-settings`（GET/PUT・ADMIN・C 用告示と A が開いていることが条件）。停止の申し出は顔庫からも消す |
> | CounterFaceAgentController | `/counter-agent/face-enabled`・`/face-probe`・`/face-reference` | `X-Counter-Key`（`COUNTER_AGENT_PATHS` 完全一致）。この端末の受付だけ。結果は返さない（204）—— iPad の画面は変えない。`/face-probe` は客が未選択（A の理由 `NO_CUSTOMER`）なら C の顔庫検索も呼ぶ（失敗は黙る） |
> | FieldShiftController | `/field-shifts` | JWT + ADMIN/OPERATOR。FIELD 班次の開閉（V134 の `counter_shifts.purpose='FIELD'`）。OCR の受付班次とは別 |
> | SamePlateSurnameMergeController | `/customers/merge/same-plate-surname`（`GET /plan`・`POST /execute`） | JWT + **ADMIN**（Q-20261008-14）。同じ車号の「姓だけの老档案」と「全名の新档案」を同一人として合併する。`/plan` は読み取りだけ（組・単列の理由）。`/execute` は承認された老档案の番号だけを、数え直したうえで実行（バックアップ表→`CustomerMergeService.merge`→老档案の名前・かな・車牌詳細を最新へ）。生産では 1.0 が大王の承認済み一覧で呼ぶ |
> | DuplicateCustomerWorkbenchController | `/customers/duplicates`（`GET /plan`・`POST /execute`） | JWT + **ADMIN**（大王 2026-10-10「合，往死合」）。重複客户工作台: 同車号＋姓／同証件／同登録番号の組を並べ、groupKey つき承認だけを数え直して実行（最大 50 組・控え表の行数照合・組ごと独立事務・回読）。合併ロジックは CustomerMergeService。 |
> | CustomerChangeHistoryController | `/customers/{customerId}/change-history`（`GET ?limit=`） | JWT + **ADMIN／OPERATOR**。客户資料面板「変更履歴」折叠区の読み取り専用口。`customer_events` の CONTACT_INFO_CHANGE（⑦・E・重複客工作台が項目ごとに {field,from,to,source} で書く）を新しい順に返す。書き込みなし・証件番号は書込側で伏せ字済み。 |
> | TempWeighSlipController | `/temp-slips`（発行・一覧・詳細・`/{id}/print`・`/{id}/pdf`・`/{id}/link`・`/{id}/void`） | JWT + ADMIN/OPERATOR ＋ DB の現在の role（`CurrentActorService.requireActor`）。**一時計量票**（正式な伝票ではない計量の紙）。独立の表・独立の序列で、**伝票・現金・台帳・正式番号に触れない**。正味・金額・税・合計は**サーバーが `SlipLineCalculator`（正式伝票と同一実装）で出す**（金額・正味・行ごとの税区分は本文に載せても捨てる／販売は整単の `salePriceTaxMode`・`taxRate`、仕入は内税 10 固定）。全行に単価がある（0 を含む）ときだけ税額・合計を出す。紙の番号は「仮No. 0042」。印刷回数は `POST /print` だけが増やす（GET は数えない）。同じ `clientRequestId` の再送は冪等（内容が違えば 409）。`link` は比較して更新で冪等（V133 仮番号・1.1）|
> | CounterHandwritingController | `/counter-agent/handwriting-name` | `X-Counter-Key` 設備資格＋同じ端末のSTANDARD・PROFILE受付。客が明示押下した手書き氏名だけをGoogleで読取り、確認前は資料へ反映しない。 |
> | CounterVisitVerificationController | `/counter/quick-requirements`・`/counter/visit-verifications` | JWT + ADMIN/OPERATOR。実品目に基づく対象判定、当日の確認事実と控え参照を登録。 |
> | CounterDisplayNameChoiceController | `/counter/sessions/{sessionId}/display-name-choice` | JWT＋元のADMIN/OPERATORとPCタブ、現在の署名・証件版。旧二択互換の取引宛名選択のみ、主档変更なし。 |
> | CounterTransactionProfileController | `/counter/sessions/{sessionId}/transaction-profile-choice` | JWT＋元のADMIN/OPERATORとPCタブ。署名済み・収下済み資料の姓名/住所三択、出所・四版CAS、保存済み伝票版を検証し、本人資料と主档は変更しない。 |
> | CounterStoredFrontDocumentController | `/counter/sessions/{sessionId}/stored-front`・`/adopt` | JWT＋元のADMIN/OPERATORとPCタブ。指定した個人顧客・端末・全車牌版・TEST領域・期限・確認済み旧表写しの版を検証し、本次の明示同人判断で新預かりへ採用。自動採用なし、主档と旧写しは変更しない。 |
> | CounterPendingIdentityController | `/counter/sessions/{sessionId}/identity`（GET 候補・POST SAME/NEW） | JWT＋元のADMIN/OPERATORとPCタブ。P0 A（大王 2026-10-10「客人先签字，打印前在电脑上认人」）: 認人が決まらず署名へ進んだ受付（待認）を PC が決める。SAME＝証件を挂ける（主档不改・本次証件と硬く食い違う客は 409）／NEW＝確認済み申告で新規。取消の受付は 409 NOT_PENDING。決まるまで保存・結び付け・初回印刷は 409 COUNTER_IDENTITY_PENDING。 |
> | CounterDocumentCustomerChoiceController | `/counter/sessions/{sessionId}/document-customer-choice` | JWT + ADMIN/OPERATOR。受付所有者・PCタブ・現在の証件と版を照合し、本次の顧客更正だけを明示採用。設備資格の通路には公開しない。 |
> | CounterController | `/counter` | なし（受付セッション本体・V93〜）|
> | CounterContactCorrectionController | `/counter/sessions/{id}/contact-info`・`/contact-correction` | `@RequireRole({ADMIN,OPERATOR})`（受付の「客户资料」弹窗・⑦ 2026-10-09。押した保存だけが主档と受付の訂正層を書く。署名済み申告は書き換えない）|
> | CustomerIdDocumentFillController | `/customers/{id}/id-document/fill-preview`・`/fill` | `@RequireRole({ADMIN,OPERATOR})`（E「証件補全老档」2026-10-10。空欄補全＋食い違う欄は並べて勾選。**客の同意 customerConsent 必須（無ければ 400）**・マイナンバーカードの番号は拒否・個人客のみ。値は証件セットから後端が読む）|
> | CounterSplitController | `/counter/sessions/{id}/split-same-person`（`GET`・同じ方か比べる）・`/split-resign`（`POST`・1 人目の受付を開き直す）| なし（拆単 B2-3・裁定 194〔仮番〕）|
> | CounterAgentController | `/counter-agent` | なし（`X-Counter-Key` の共有鍵通路）|
> | CounterAgentPerkController | `GET /counter-agent/perks`・`POST /counter-agent/perk-choice` | なし（`X-Counter-Key` の共有鍵通路・受付の平板）。特典の盆と客の選び（V178 仮番） |
> | CounterAgentSlotController | `POST /counter-agent/perk-lottery/draw` | なし（`X-Counter-Key` の共有鍵通路・受付の平板）。自分の買取の受付で 1 来場 1 回だけ抽く・再送は同じ結果・来店記録を同じ応答で返す（金額は返さない）（V190 仮番） |
> | CounterAgentSlotController | `POST /counter-agent/perk-lottery/status` | なし（`X-Counter-Key`）。明細待ち頁を開いた時に「スロットを出すか」{show, drawn} だけ返す・抽かない・段も結果も返さない（段は抽く瞬間の合計で決まるため）。閉・販売は show=false、抽いた後は閉でも show=true |
> | CounterAgentController | `POST /counter-agent/price-notify`（客が iPad のスイッチで ON/OFF・本人だけが ON にできる）・`POST /counter-agent/price-notify-shown`（カードが隠れずに 5 秒載った＝「聞いた」・1 受付 1 回）・`GET /counter-agent/price-notify-state`（結果が分からないとき 1 回だけ読み直す）・`/counter-agent/current` の `priceNotify`（ASK＝カード／CHIP＝受取中の札／無し） | なし（`X-Counter-Key`・`JwtAuthFilter` に完全一致で足した）。価格のお知らせ（SMS）の同意（裁定 306〔仮番〕第③便・V228〔仮番〕）。番号はその来店で iPad で確かめた携帯（Q4） |
> | CounterAgentVoiceController | `GET /counter-agent/voice-cues` | なし（`X-Counter-Key` の共有鍵通路・受付の平板）。止めた句の一覧だけを返す（`JwtAuthFilter.COUNTER_AGENT_PATHS` の完全一致）。平板は 30 秒ごとに読み直す＝再起動なしで効く・V165 |
> | CounterAgentUxController | `POST /counter-agent/ux-events` | なし（`X-Counter-Key` の共有鍵通路・受付の平板）。束で受ける（1 回 200 件まで）・`eventUid` で冪等・頁名／控件名は機械の語の白名単だけ（数字 5 連続は弾く）。失敗しても平板は握りつぶす＝営業を止めない |
> | CounterAgentRegistrationController | `/counter-agent/registration` | なし（受付 iPad の登録形式・会社選択・担当者選択）|
> | CounterAgentPostalController | `/counter-agent/postal` | なし（`X-Counter-Key` の通路・客の iPad 側。日本郵便の公開データだけ／顧客は引けない・便4）|
> | CounterAgentCompanyController | `/counter-agent/company-lookup` | なし（`X-Counter-Key` の通路・法人の会社頁から社名で国税庁を探す。<b>生きた受付が要る</b>・会社名と所在地だけ（番号は返さない）・最大 3 件。探し方は `CompanyCandidateService`・BOARD #55/#61）|
> | PostalAddressController | `/postal` | なし（住所の選択肢・操作員の PC 側。判断と SQL は `PostalAddressService` に 1 本・便4/V112）|
> | FieldPcTabController | `/shared-work/register-pc-tab`・`/field-agent/shared-work/discard-eligibility` | register-pc-tab は ADMIN + OPERATOR（PC が外場の作業の標签を開いた不可逆の事実を登録）／discard-eligibility は外場端末の X-Field-Key（削除できるかの読み取り）。旧い PC 画面の一覧に見せた作業は `FieldPcTabService#afterStaffList` が同じ事実として記録（過渡期）・批2 |
> | CustomerIdDocumentIntakeController | `/id-document-intake` | なし（顧客が決まる前の預かり・V77）。`GET /triage`（ログインした誰でも）= 顧客管理の「登録が必要な身分証の写し」：人の手が要る行と、機械が片付ける件数（振り分けは `util/IntakeTriage` 1 か所）。`POST /sweep?dryRun=true` は ADMIN だけ＝夜の整理を今すぐ（既定は試し走りで何も書かない）。夜 03:40 JST の自動整理は `app.id-document.intake.sweep.enabled`（既定 false）・大王 2026-10-30 |
> | CustomerContactController | `/customers/{customerId}/contacts` | ADMIN + OPERATOR（法人の担当者・V85/V108）|
> | CustomerProfileGapController | `/customer-profile-gaps` | なし（顧客情報の欠けを数える）|
> | LegalLedgerController | `/legal-ledger` | ADMIN（法定台帳・V101/V105）|
> | HonninKakuninSearchController | `/legal-ledger/honnin-search` POST・`/legal-ledger/honnin-search/file` POST・`/legal-ledger/honnin-search/totals` POST・`/legal-ledger/honnin-search/totals/file` POST | **ADMIN のみ**。本人確認書を探して選ぶ（V224〔仮番〕）。探した記録は条件の種類と件数だけ（値・下数桁は持たない・裁定 210）・90 日で自動削除。ファイルは 1 枚ごとの既存監査＋まとめ落としの記録（種類 SELECT）。`/totals`＝選んだ伝票の合計（回数・単位別の重量・台帳の金額・品目別・月別。出せる伝票だけを数える・`HonninTotalsService`）、`/totals/file`＝同じ数字の Excel（監査 `TOTALS_FILE`） |
> | HonninKakuninController | `/honnin-kakunin` | ADMIN / OPERATOR（本人確認書 A4・`GET /slips/{slipId}/pdf`・刷るたびに監査 `HONNIN_PRINT`＋写しを載せた便は `INTAKE_VIEW`・大王 2026-09-26）|
> | HonninKakuninBulkController | `/legal-ledger/honnin-bulk` | **ADMIN のみ**（本人確認書を期間でまとめて落とす・大王 2026-11-18）。`GET /plan?from&to`＝日ごとの枚数と除いた数／`POST /day?date&format=PDF\|ZIP&batchId&from&to&files`＝その日 1 ファイル（合併 PDF は取引時刻順・ZIP は伝票ごと 1 PDF）・応答頭 `X-Honnin-Count`／`X-Honnin-Skipped`／`GET /history`＝いつ誰がどの期間を何枚。対象は印刷済みの仕入だけ（作廃・販売・未印刷・テストは除く）・期間は 366 日まで。版面は `HonninKakuninPdfService` をそのまま使う。移行なし：記録は 1 枚ごとの `slip_audit_log`（`HONNIN_PRINT`）の `new_data.bulk` に載せ、`batchId` で 1 行にまとめる。同時に 1 本だけ（`Semaphore(1)`・重なれば 409）・一時ファイルは流し終えたら消す |
> | CompanyLookupController | `/company-lookup` | なし（会社しらべ・端末令牌で通す・V98/V100）|
> | LookupDeviceAdminController | `/lookup-devices` | ADMIN（会社しらべの端末管理）|
> | StoreAgentController | `/store-agent` | なし（店舗アプリ・V212〔仮番〕。`enroll` は公開の口で 6 桁を自分で照合・回数制限は受付と共有／`config`・`heartbeat` は `X-Store-Agent-Key`＝固定端末の登録の鍵（用途 STORE）を端点が DB で照合・`@AgentChannelOnly("storeAgentChannel")`）|
> | StoreAgentAdminController | `/store-agents` | ADMIN（店舗アプリの一覧・6 桁・移す・モジュール設定・暗証番号〔値は返さない〕・写す・停止）|
> | YardAgentController | `/yard-agent` | なし（`X-Yard-Key` の共有鍵通路・V80）|
> | YardArrivalController | `/yard/arrivals` | メソッド単位で全部 ADMIN/OPERATOR（開単の預填。来車の並び・変わるまで待つ長ポーリング・ナンバーの小図・外す／戻す。`app.yard.read.enabled=false` の間は空を返す・大王 2026-11-10）|
> | YardPlateLookController | `/yard/plate-look` | メソッド単位で全部 ADMIN/OPERATOR（開単の「看车牌」・人が押した時だけ大秤の 2 台を続けて写して読む。`GET` 使えるか／`POST` 始める（`excludeSlipId`・`fresh`＝撮り直し。新しい伝票で fresh でなければ大秤の先読み `YardPlatePrefetcher` を即返す・`app.yard.look.prefetch`）／`GET /{id}` 途中経過／`POST /{id}/stop`／`GET /{id}/image/{channel}` 写し。記憶だけで 5 分で忘れる・DB に残さない・日次上限 `app.yard.look.daily-cap`・既定は切 `YARD_LOOK_ENABLED=false`。伝票へは書かない＝書くのは画面の「填入」）|
> | CashBusinessContextController | `/cash-control` | なし |
> | PostalAddressController | `/postal` | なし（郵便番号から住所を引く）|
> | CounterAgentPostalController | `/counter-agent/postal` | なし（受付 iPad 用・`X-Counter-Key` の共有鍵通路）|

### AuthController `/api/auth`
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/auth/operators` | JWT | 操作員一覧(2026-07 非公開化) |
| GET | `/auth/branding` | Public | ログイン画面用ブランディング情報 |
| POST | `/auth/login` | Public | JWT登录 -> {token, operatorId, operatorName, role, mustChangePassword} |
| GET | `/auth/me` | JWT | 現在の認証情報 |
| POST | `/auth/change-password` | JWT | パスワード変更 |

### SlipController `/api/slips`
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/slips/today` | JWT | 今日の伝票一覧 |
| GET | `/slips/{id}` | JWT | ID指定取得(明細含む) |
| GET | `/slips/by-no/{slipNo}` | JWT or VBA Key | 伝票番号で取得(2026-07-31 起 VBA 前缀白名单, 只読) |
| GET | `/slips/{id}/print` | JWT | 印刷用データ(SlipPrintDTO) |
| GET | `/slips/continuation-plan?rows=n` | JWT | 超 7 行の分け方(各枚の行数・V124・`SlipContinuationController`)。🔴 切り方の唯一の正本 `util/SlipContinuationPlan`、前端に同じ計算を置かない |
| GET | `/slips/{id}/continuation-group` | JWT | 続き伝票の束(1 枚目が先頭・作廃を除く・`groupTotal` は後端の各枚合計の和)。作るのは `POST /slips` の `continuationOfSlipId`(同じ客・同じ種別・作廃でない 1 枚目だけ) |
| GET | `/slips/search` | JWT | 検索(page指定時はPageResult返却) |
| GET | `/slips/check-duplicate` | JWT | 重複チェック(customerName+amount) |
| POST | `/slips` | JWT | 伝票作成(自動通知+顧客統計更新) |
| POST | `/slips/{id}/execute-actions` | JWT | 一括アクション(印刷+メール+LINE+Slack+記帳) |
| PUT | `/slips/{id}` | JWT | 伝票更新 |
| PATCH | `/slips/{id}/mark-printed` | JWT | 印刷済みマーク(paymentType optional) |
| PATCH | `/slips/{id}/cancel-print` | JWT | 印刷取消 |
| PATCH | `/slips/{id}/restore` | ADMIN/OP | 作廃復元 |
| DELETE | `/slips/{id}` | ADMIN/OP | 論理削除(作廃)。body `unprintedOnly:"true"` は紙が出た枚を 409 で断る（拆単を元へ戻すときの自動の作廃） |
| GET | `/slips/unprinted-check?ids=` | ADMIN/OP | 紙が出た伝票が無ければ 204、あれば番号つき 409 |
| POST | `/counter/sessions/{id}/split-return-void` | ADMIN/OP（担当者か管理者） | 拆単を元へ戻す: 元の受付の開き直し・2 人目の取り消し・枚の作廃を 1 つの取引で（`CounterSplitReturnService`）。断られたら何も動かない |
| POST | `/counter/slips/{slipId}/link-signature-for-print` | ADMIN/OP | 取引履歴から刷る直前に、署名済みで未結び付けの受付（同じ客＋同じ車号＋同じ日）が**ちょうど 1 件**なら伝票（束ごと）へ結び、開単頁の `attach-slip` と同じ後始末を通す（`HistoryPrintSignatureLinkService`・裁定 252〔仮番〕）。**断らない**: 常に 200 で `{linked, reason, count, slipIds}`（`NO_CANDIDATE`／`AMBIGUOUS`／`EXCLUDED`／`VOIDED`／`FORCED_PRINT`／`ALREADY_LINKED`／`SALE`／`REFUSED`） |
| DELETE | `/slips/{id}/permanent` | ADMIN | 物理削除 |
| POST | `/slips/batch-void` | ADMIN/OP | 一括作廃 |
| DELETE | `/slips/batch-delete` | ADMIN | 一括物理削除 |
| POST | `/slips/recover` | ADMIN | **F5 補完入力**: 欠番伝票の復旧(409=番号使用済み/有効予約/RECYCLED_OR_MISSING, 201=status:PRINTED・通知なし・`vba_sync_logs.source='web-recovery'`) |
| POST | `/slips/vba-sync` | VBA Key | VBA単件同期(幂等) |
| POST | `/slips/vba-sync-batch` | VBA Key | VBA一括同期 |
| POST | `/slips/vba-ledger-confirm/{slipNo}` | VBA Key | VBA出納帳確認 |
| GET | `/slips/vba-today-count` | VBA Key | 今日の件数 |
| GET | `/slips/reserve-slip-no` | VBA Key | 伝票番号予約(SEQUENCE) |
| GET | `/slips/vba-max-slip-no` | VBA Key | 最大伝票番号(消費なし) |
| GET | `/slips/vba-pull` | VBA Key | VBA拉取(slipNoFrom, dateFrom/To) |
| GET | `/slips/vba-slip-numbers` | VBA Key | 全伝票番号リスト |
| GET | `/slips/{id}/pdf` | JWT | PDF伝票ダウンロード(iText7) |

注: Slip 从 V7 起携带 `paymentMethod`(CASH/MONTHLY/TRANSFER)与 `slipType`(PURCHASE/SALE);POST/PUT 请求仅 PURCHASE 伝票发送 paymentMethod,SALE 由后端派生。

### CustomerController `/api/customers`
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/customers/plate-suggestions?customerId=` | JWT | 車牌の「よく使う」分類番号・地域を最多 18・20 個（その客の値 → 店全体の「最近よく使う」順＝伝票を半減期 30 日で薄めて数える・365 日以内・作廃とテスト伝票を除く → 足りなければ顧客主档の多い順で穴埋め。大王 2026-10-11）。画面ごとに出す数は前端 `rankPlateSuggestions` の limits（開単の車牌詳細と候補行の編集は 18／20、他は 12／16）。**別の Controller `PlateSuggestionController`**（同じ `/customers` の下。CustomerController は試験が手で new するため分けた）。穴埋めは前端 `rankPlateSuggestions`。iPad 用は `CounterAgentPlateController` の `GET /counter-agent/plate-suggestions`（設備資格・店全体だけ・客の id を受け取らない） |
| GET | `/customers` | JWT | 全顧客一覧 |
| GET | `/customers/{id}` | JWT | ID指定 |
| GET | `/customers/{id}/payment-method-reminder?slipType=PURCHASE\|SALE` | ADMIN/OPERATOR（現在のDB役割も確認） | `PaymentMethodReminderController`。明示選択した取引相手の主档設定と直近90日・最大100取引束の記録済支払方法分布。cash既定を変更しない・合并归属不明は履歴を返さない・履歴推薦なし。主档のMONTHLY/TRANSFERはPURCHASEのみ適用。只読・no-store・姓名/電話/金額なし |
| GET | `/customers/search` | JWT | 高級組合せ検索(plateNo,name,region,dateFrom/To) |
| GET | `/customers/by-plate` | JWT | 車号精確一致 |
| GET | `/customers/by-plate-exact` | JWT | 車号精確一致(別名) |
| GET | `/customers/category-guess?name=` | JWT | 名前だけの区分推定（`CustomerCategoryResolver`・何も保存しない）。開単の「個人／法人／その他」の既定用（大王 2026-10-14） |
| GET | `/customers/by-region` | JWT | 地域検索 |
| GET | `/customers/regions` | JWT | 全地域一覧 |
| GET | `/customers/{id}/detail` | JWT | 顧客詳細(統計+月別+品目構成) |
| GET | `/customers/{id}/transactions` | JWT | 取引履歴(ページング) |
| POST | `/customers` | JWT | 新規登録 |
| POST | `/customers/import` | JWT | CSV一括インポート |
| PUT | `/customers/{id}` | JWT | 更新 |
| DELETE | `/customers/{id}` | ADMIN | 削除 |
| POST | `/customers/migrate-pinyin` / `migrate-kana` / `sync-stats` | ADMIN | 一括メンテ |
| GET | `/customers/{targetId}/merge-preview?sourceId=` | JWT | F4 統合プレビュー(食い違い警告) |
| POST | `/customers/{targetId}/merge` | JWT | F4 統合実行。`reason` 必須・取消不可。**ADMIN 限定にはしない** — 名寄せは現場作業で、責任は統合ログ(`customer_merges`)で追う |

### ProductController `/api/products`
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/products` / `/products/all` | JWT | 全商品(sortOrder順) |
| GET | `/products/categories` | JWT | カテゴリ一覧 |
| GET | `/products/category/{name}` | JWT | カテゴリ別 |
| POST | `/products` | JWT | 新規商品作成 |
| PUT | `/products/{id}` | JWT※ | 価格・ダスト率・分類・並び順の更新。**エンドポイント全体は ADMIN 限定ではない**(伝票入力の商品セレクタから毎日行う現場業務・監査は PriceHistory に残る)。※ただし**名称変更のみ ADMIN 必須** — `callerRole != ADMIN` なら `ForbiddenOperationException`(F4/V12) |
| GET | `/products/auto-created` | JWT | F4 伝票から自動作成されたレビュー待ち品目 |
| GET | `/products/tax-material-unconfirmed` | ADMIN | 税務材質区分が未確認の品目（裁定 207）。区分の確定は `PUT /products/{id}` |
| POST | `/products/{id}/confirm` | ADMIN | F4 自動作成品目の確認 |
| PUT | `/products/batch-price` | ADMIN | 一括価格更新 |
| PUT | `/products/{id}/deactivate` / `/activate` | JWT | 有効/無効切替 |
| DELETE | `/products/{id}` | ADMIN | 削除 |
| PUT | `/products/batch-move` / `/reorder` | JWT | 分類移動 / 並べ替え |
| GET | `/products/{id}/price-history` / `/products/price-history/recent` | JWT | 価格履歴 |

### Other Controllers (Summary)

| Controller | Prefix | 主要機能 |
|-----------|--------|---------|
| ProductCategoryController | `/product-categories` | 商品分類CRUD |
| StatisticsController | `/stats` | dashboard, daily, monthly, customer-contribution, product-margin, copper-correlation(**F6: 6 端点全部 ADMIN**)+ dashboard-v2(下記)+ vba-shiire-matrix(VBA Key)+ purchase-period(現金日結の月／四半期／年まとめ・ADMIN・`?unit=MONTH/QUARTER/YEAR &anchor=YYYY-MM-DD`・未来の期間は 400・未印刷（SAVED）は合計に入れず `unprintedSlipCount`/`unprintedAmount`/`unprintedSlips`（今日を除く・一覧は古い順 200 枚まで）で添える) |
| OperatorController | `/operators` | 入力者公開列表(JWT)+ 操作員管理(ADMIN, F6, 下記) |
| NotificationController | `/notifications` | 通知状態 + `/slips/{id}/pdf` |
| NotificationSettingsController | `/notification-settings` | 通知設定 GET/PUT + テスト送信 `test-email` / `test-line` / `test-slack`(**テスト送信は全て ADMIN** — 発信器化の防止。`F6PermissionBoundaryTest` が `test-*` を機械的に全部拾って検査する)。⚠️ GET だけ `@RequireRole` が無く、ADMIN 以外でも SMTP ホスト・送信元・宛先・LINE グループ ID が読める(V1 からの既存の穴、未対応) |
| FavoriteProductController | `/favorites` | お気に入りCRUD(operatorId別) |
| CommonRemarkController | `/common-remarks` | 常用備考CRUD |
| CompanySettingsController | `/company-settings` | 会社設定(ロゴbase64, 印鑑, 伝票タイトル)。`GET/PUT /company-settings/yard-plate-reader`（ADMIN・V234〔仮番〕）＝「看车牌」・F8 の読み取りモデル（Haiku／Sonnet）。次の読み取りから効く（`RoutingYardPlateReader` が毎回読む） |
| MarketPriceController | `/market-prices` | 市場参考価格CRUD |
| CashManagementController | `/cash` | 現金管理(入金/出金/出納帳/金種計算)。削除系(deposits/ledger/ledger by-slip/expenses)と経費科目付与 `PATCH /cash/expenses/{id}/account` は **ADMIN**(F6)。8/21 出納帳統計区で追加: `GET /cash/ledger/product-summary`・`/cash/ledger/daily-totals`(口径は cash_ledger_entries 本体、PRINTED 未記入は含まない)、印刷済未記入の提醒 floor date は本番実測で 2026-04-01 |
| BackupController | `/backup` | DB備份(pg_dump, 类级 ADMIN) |
| InventoryController | `/inventory` | 在庫管理 — **F6 モスボール: 类级 ADMIN**(本番実績 0 件, データ/API 温存;VBA 白名单端点は vbaChannel で通過) |
| BillingRuleController | `/billing-rules` | 請求ルールCRUD(**RequireRole 注解なし = JWT のみ**) |
| CompetitorPriceController | `/competitor-prices` | 競合価格CRUD |
| InvoiceController | `/invoices` | 請求書CRUD(**类级 ADMIN ではない** — 方法级 ADMIN 1 处のみ) |
| PaymentController | `/payments` | 入金管理(売掛金側) — **F6 モスボール: 类级 ADMIN** |
| ShipmentController | `/shipments` | 出荷管理CRUD + photo — 类级 ADMIN(F6 モスボール扱い)。⚠️ 旧記載「本番実績 0 件」は誤り: 2026-08-22 20:58 SSM 実測 **14 件 ¥46,796,992**(2026-04-06〜08-20)で、しかも増え続けていた(同日 20:38 は 12 件)。数据与 API 温存 |
| PayableController | `/payables` | F1 買掛金(应付/支払/充当)。後日払い（PAY_LATER）の待ちは一覧・支払・自動充当から外す |
| PayLaterController | `/pay-later` | 後日払い（大王 2026-09-27）: 未払い一覧 `GET ?state=open|paid`・`GET /summary`（今日期日・期限切れ）・`GET /slip/{slipNo}`・`POST /{slipId}/pay`（払った日に出納帳へ現金で 1 行・待ちを支払済み・担当は JWT）。役割注釈なし（全操作員） |
| TaxReportController | `/tax-reports` | F2 税理士月次報告(类级 ADMIN) |
| PrintController | `/slips/{id}/print-*`, `/print-tasks` | 印刷スナップショット・結果記録・補打キュー(类级注解なし=JWT;F6 後も通常伝票印刷用に**保留**) |
| ExpenseAccountController | `/expense-accounts` | F4 経費受控科目(**F6: 読み書き含め全端点 ADMIN**) |
| SyncHealthController | `/sync-health` | F5 同期健全性(类级 ADMIN+OPERATOR) |
| PriceCenterController | `/price-center` | 商品価格中心(**类级role制限なし=JWTのみ**): 品目/商品一覧・価格連動関係CRUD・履歴・Excel一括インポート・一括patch(下記詳細) |
| PublicPriceController | `/public-prices` | 官网公開価格の編制・発布(**类级 ADMIN**、発布系操作はさらに `PRICE_PUBLISH` capability 必須=二層権限、下記詳細) |
| CashControlController | `/cash-control` | 三勘定现金的类型化API(V71): 概况/事件详情/账户间移动/金库外部现金/保管交接(确认・取消;紧急接管限 ADMIN)。旧 `/cash` 系原封不动 |
| CashBusinessController | `/cash-control` | 现物现金的业务命令(V71): 伝票的现金交付/出金事件的现金返还(支持 Idempotency-Key)。**只有现金返还从日常导线在用**(買掛金・取引履歴・小口現金) |
| CashClosingController | `/cash-control` | 三勘定的现金締め(V71/V72): workspace/管理者概况/切换基准/盲点检会话・裁定・差异结算・金库确定・实查・重新开封(大半 ADMIN)。⚠️ `CashWorkspacePage`/`CashOverviewPage` 已不在路由与 navConfig 上(代码与 DB 温存,2026-09-02 大王裁定) |
| PurchaseMatrixController | `/purchase-matrix` | 仕入記録(Excel「仕入統計」表相当, 类级 ADMIN): 矩阵/内訳/覆盖率/仕入先别/未分类/单元格明细。**只有 GET,无写入端点** — 数据源是 `cash_ledger_entries` 本体,无同步代码 |
| SlipPhotoController | `/slips/{id}/photos` + `/slips/photo-thumbs` | 伝票本身的照片(V73): 列表缩略图批量/元数据/原图1张/追加/删除。阅览・追加仅需登录,**删除限 ADMIN**(物证不可逆) |
| NtaLookupController | `/nta` | 国税庁 Web-API 中継: 法人番号检索/登录状况照会/设定确认/`GET /company-candidates`（会社候補: 番号→名前→会社種類を外す→簡体字→英語表記、当たるまで最大 4 回・上位 5 件に登録状況。`CompanyCandidateService`・BOARD #55/#61）/`GET /company-name-reviews`（法人客の社名点検の一覧・読むだけ・出網しない。裏のジョブ `CompanyNameReviewJob` が車道 BATCH 8/分・200/日で貯める、既定停止 `app.company-lookup.batch.enabled=false`。規則で 0 件の社は AI の読みも使うが、<b>別枠</b> `app.company-lookup.ai.batch-daily-limit`（既定 100/日）で数え、開単・柜台の `app.company-lookup.ai.daily-limit`（既定 300/日）は減らない）(无角色限制,仅 JWT;未配置时 503) |

> **F6 dashboard-v2 の当日クランプ**: `GET /stats/dashboard-v2` は注解なしだが、非 ADMIN は
> サーバ側で from/to を**当日に強制クランプ**する。取引履歴の今日ヘッダ(件数/合計)だけは
> OPERATOR にも必要だが、from/to 自由指定を許すと全期間の経営集計が API 経由で引き出せてしまうため。

### PayableController `/api/payables` (F1 買掛金)
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/payables` | JWT | 应付一览(status, customerId, dueFrom/dueTo 过滤) -> PayableDTO[] |
| GET | `/payables/summary` | JWT | 汇总 {unpaidCount, unpaidAmount, ..., prepaidTotal} |
| GET | `/payables/payments` | JWT | 支払履歴(customerId, from/to 过滤) |
| POST | `/payables/payments` | JWT | 支払登録（🔴 振込は 銀行・支店・種別・口座番号・名義の 5 欄が必須・V125）-> 201 {id, allocations, prepaidUsed, prepaidAdded} |
| GET | `/payables/customers/{customerId}/last-transfer-account` | JWT | 同じ客の前回の振込先（有効な振込のうち口座番号まで揃った最新）。無ければ 204（BOARD #42・V125） |
| POST | `/payables/payments/{id}/void` | ADMIN | 支払取消 |

### TaxReportController `/api/tax-reports` (F2 税理士報告, 类级 @RequireRole("ADMIN"))
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/tax-reports/{year}/{month}/status` | ADMIN | 月次ステータス+データ状況(送付後変化検知込み) |
| POST | `/tax-reports/{year}/{month}/preflight` | ADMIN | プリフライト検査(12検査) |
| POST | `/tax-reports/{year}/{month}/generate` | ADMIN | 生成(ERROR常にブロック, WARNINGはforce必須) body:{force?, correctionReason?} |
| GET | `/tax-reports/{year}/{month}/files/{fileType}` | ADMIN | ダウンロード(fileType∈SALES\|PURCHASE\|EXPENSE\|ZIP\|PENDING_OUTBOUND\|VOIDED_PURCHASE, ?version=指定可) |
| POST | `/tax-reports/{year}/{month}/mark-sent` | ADMIN | 送付済みマーク(GENERATED/CORRECTION_GENERATED からのみ, 他は409) |
| POST | `/tax-reports/{year}/{month}/backfill-shipments?dryRun=` | ADMIN | 預検12(派生出荷なし売鉄)の補完。dryRun=true は列挙のみ書き込みゼロ。作成は既存 createFromSaleSlip(冪等・REQUIRES_NEW)再利用 |
| GET | `/tax-reports/{year}/{month}/mail-draft` | ADMIN | メール草稿(宛先は notification_settings.email_to) |
| GET | `/tax-reports/history` | ADMIN | 生成履歴(?limit=, 默认24) |

### OperatorController `/api/operators` (F6 操作員管理)
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/operators` | JWT(角色不限) | 入力者下拉用公開列表(active な操作員の id/name のみ) |
| GET | `/operators/manage` | ADMIN | 管理列表(無効者含む + role/loginCode/lastLoginAt) |
| POST | `/operators` | ADMIN | 操作員作成(loginCode 唯一校验, 默认 role=OPERATOR, mustChangePassword=true) |
| PATCH | `/operators/{id}/role` | ADMIN | ロール変更(**自己降格禁止** — 最後の ADMIN を失わない) |
| PATCH | `/operators/{id}/active` | ADMIN | 有効/無効切替(**自己無効化禁止**) |
| POST | `/operators/{id}/reset-password` | ADMIN | パスワードリセット(次回ログイン時強制変更) |

> 注: JWT の role は**発行時のスナップショット** — ロール変更後も旧トークンは最長 24h 旧ロールで通る(クラス頭注釈)。

> **F6 で削除**: WeighingCardController(`/weighing-cards`)と SettlementController(`/settlements`)は
> 現場計量チェーンごと撤去(V16 で DB 3 テーブルも DROP。本番 0 行を 2026-07-31 の本番コピーで検証済み)。

### PrintController (类级注解なし = JWT のみ。F6 後も通常伝票印刷用に保留)
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/slips/{id}/print-pdf?reprint=` | JWT | 印刷用PDF。`reprint=false`: 内容が変わっていればスナップショットを新版で保存して描画。`reprint=true`: 最新スナップショットからのみ描画(**生データは読まない**・無ければ404) |
| GET | `/slips/{id}/print-pdf-group?reprint=` | JWT | 続き伝票の**束ごと**の印刷用PDF（1/2・2/2… を紙の順に 1 つの PDF・作廃は除く・束でなければ 1 枚）。各枚は print-pdf と同じ道でスナップショットを積む。刷った id を `X-Slip-Group-Ids`（CORS 公開済み）。🔴 前端が 1 枚ずつ印刷すると Chrome が 2 回目の印刷画面を捨てる（2026-09-27 本番 JW-100109） |
| POST | `/slips/{id}/print-result` | JWT | 印刷結果記録(SUCCESS/FAILED/MANUAL_FAILED -> `print_logs`、失敗は `print_tasks` へ) |
| GET | `/print-tasks` | JWT | 失敗タスク一覧(補打キュー) |
| GET | `/print-tasks/count` | JWT | 失敗タスク件数(バッジ用) |
| POST | `/print-tasks/{id}/close` | JWT | タスクのクローズ(理由付き) |

> 既存の `GET /slips/{id}/pdf`(ライブプレビュー)は不変。印刷済み状態機の権威は従来どおり `PATCH /slips/{id}/mark-printed`。

### ExpenseAccountController `/api/expense-accounts` (F4 経費受控科目。**F6: 読み取り含め全端点 ADMIN**)
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/expense-accounts` | ADMIN | 科目一覧(フラット配列。大分類グルーピングはフロント `groupAccountsByMajorCategory` の責務) |
| POST | `/expense-accounts` | ADMIN | 科目作成 |
| PUT | `/expense-accounts/{id}` | ADMIN | 科目更新 |
| DELETE | `/expense-accounts/{id}` | ADMIN | 科目削除(参照されている科目は物理削除せず無効化) |
| GET | `/expense-accounts/aliases` | ADMIN | 別名一覧 |
| POST | `/expense-accounts/aliases` | ADMIN | 別名追加 |
| DELETE | `/expense-accounts/aliases/{id}` | ADMIN | 別名削除 |
| POST | `/expense-accounts/classify?yearMonth=` | ADMIN | 一括分類 -> `ClassifyResult` |
| GET | `/expense-accounts/unclassified?yearMonth=` | ADMIN | 人手判断が要る経費一覧(提案は完全一致で引けた場合のみ・null もある) |
| PATCH | `/cash/expenses/{id}/account` | ADMIN | 個別の科目付与(CashManagementController 側。F6: 経費の科目付けは管理側の仕事) |

### SyncHealthController `/api/sync-health` (F5, 类级 `@RequireRole({"ADMIN","OPERATOR"})`)
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/sync-health?date=` | ADMIN/OP | 指定業務日の `DayReport`(欠番・同期ラグ・件数内訳・OK/WARN/ALERT・notes) |
| GET | `/sync-health/range?from=&to=` | ADMIN/OP | 期間の `DaySummary[]` |
| POST | `/sync-health/snapshot?date=` | ADMIN/OP | スナップショット手動採取(夜間ジョブと同じ処理) |
| GET | `/sync-health/summary` | ADMIN/OP | Dashboard バナー用サマリ |

### ExcelSyncController `/api/excel` (Excel v4 双方向同期・V214 仮番・2026-11-17・未配布)
> 認証は **本人ログインの JWT**（Excel 起動時に login_code＋パスワード）。旧 `X-Vba-Key` の `/slips/vba-*` とは別物で、旧端点には触れない。
> 口径は持たない: 作成は `SlipService.createFromVba`（状態は印刷済・証件は Excel 経由＝未確認）、修正は Web と同じ `update`（印刷済は cancelPrint→update→markAsPrinted を 1 取引）。Excel の正味・ダスト引・金額は捨てて後端が算出（調整行だけ金額を残す）。
> 変更行 `sync_changes` は**表の触発器**が同じ取引で書く（source は `app.sync_source`・無ければ WEB）。游標は `<xid>.<seq>`（seq でなく取引番号＝遅れて commit した行を飛ばさない）。

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/excel/changes?cursor=` | ADMIN/OP | 游標以後の変更（最大 200・`hasMore`・`resetRequired`）。空なら今の游標だけ |
| GET | `/excel/slips/{slipNo}` | ADMIN/OP | 伝票 1 枚（取り直し用） |
| POST | `/excel/slips/lookup` | ADMIN/OP | `{slipNos:[≤200]}` → `{slips, missing}`。changes 1 頁分を 1 回で伝票に（作廃は status=VOID のまま・無い番号は missing） |
| GET | `/excel/snapshot?from=&to=` | ADMIN/OP | 初回・`resetRequired` の全量（既定 今日を含む 7 日・最大 31 日・5,000 枚超は新しい方から `truncated`）。**游標を先に取ってから読む**ので返る `cursor` から changes を続ければ取りこぼさない |
| POST | `/excel/slips` | ADMIN/OP | `{clientId(UUID), slip, notify?}`。同じ clientId は 200 `duplicate:true`。番号はサーバーだけが振る（大王 11-18「断网一律用临时号」・Excel は番号を持たない）: `slip.slipNo` を付けると 400 `SLIP_NO_NOT_ALLOWED`・`slipNos` は 400 `SLIP_NOS_NOT_ALLOWED`（何も作らない）。通知は commit 後にサーバーが送る（再送では送らない）。新規は Web と同じ **SAVED**（印刷時刻なし）—— 面板の確認框で Enter → `print-result`・`PATCH /slips/{id}/mark-printed` で初めて印刷済（旧 vba-sync は PRINTED のまま）。`createLedgerEntry` は効かない（記入は Web の「出納帳へ記入」で） |
| POST | `/excel/slips`（有網の開単） | ADMIN/OP | `slip.slipNo=null`・`provisionalNo` なし → Web の開単と同じ序列（`slip_no_seq`）から次の番号をサーバーが振る（開単の順に並ぶ・Web→Excel→Web で連続）。7 行超の続きも枚ごとにサーバーが振る。🔴 届いたのに面板が timeout とみなし、同じ clientId を `provisionalNo` 付きで送り直しても 1 枚のまま（200 `duplicate:true`）・その仮番を同じ伝票に記す（他の clientId に同じ仮番が在れば撞号として両方要確認・`provisionalConflict`）。既に<b>別の</b>仮番が記してあれば上書きせず要確認を立て（版が上がる）・`provisionalConflict:[{slipNo,deviceId,provisionalNo＝記してある方}]`。仮番は「仮-」で始まる 40 字以内なら形を問わない（手書き台帳の `仮-K7Q2M9-H261118-01` も可） |
| POST | `/excel/slips`（仮番） | ADMIN/OP | `{clientId, provisionalNo:"仮-…", deviceId?, slip(slipNo=null)}` 断網中に開いた伝票の来網後の補発 → 正式番号を Web と同じ序列からサーバーが振る（続き伝票は枚ごと）・`slip.excelProvisionalNo`。同じ仮番で clientId の違う伝票が在っても**断らない**: 201＋`provisionalConflict:[{slipNo,deviceId}]`・撞いた全部に `excelProvisionalConflict=true`（先の伝票は版が上がる）。400 `PROVISIONAL_NO_INVALID`/`PROVISIONAL_NO_WITH_SLIP_NO`（番号も仮番も無いのは有網の開単＝400 にしない） |
| POST | `/excel/slips`（7 行超） | ADMIN/OP | 番号は送らない。`SlipContinuationPlan.split` で切り（8→5+3・15→5+5+5）1 取引で全枚を作り、番号は枚ごとにサーバーが振る・2 枚目から `continuation_of_slip_id`＝1 枚目・鍵は clientId／clientId#k・再送は全枚。応答 `slips:[SlipDTO+seq]`。仮番は紙と同じく 1 枚目＝基号・n 枚目＝「基号-n」（どの紙でも完全一致で引ける・撞号は両方の束の全枚が要確認）。通知は 1 枚目だけ（Web と同じ） |
| POST | `/excel/slips`（断網の補発） | ADMIN/OP | `printedLocally:true`＋`localPrintedAt:"yyyy-MM-ddTHH:mm:ss"`（JST・断網中に本地で刷った時刻）→ 全枚を Web の mark-printed と同じ関数で PRINTED にし `printed_at`＝本地の時刻（当日の未記入一覧に出る）・重複の再送は何もしない。既定値には頼らない（無ければ SAVED）。400 `LOCAL_PRINTED_AT_REQUIRED`/`LOCAL_PRINTED_AT_WITHOUT_FLAG`/`LOCAL_PRINTED_AT_INVALID`/`LOCAL_PRINTED_AT_FUTURE`（今＋10 分より先）。断網中の「出納帳へ記入」は来網後 `POST /cash/ledger/confirm {slipId, confirmedAt}` で補記（後端の変更なし） |
| GET | `/excel/slips/by-provisional/{仮番}` | ADMIN/OP | `{matches:[SlipDTO]}`。完全一致（大小・前後の空白は無視）・撞号なら複数 |
| PUT | `/excel/slips/{slipNo}` | ADMIN/OP | `{baseVersion, force?, slip}`（`slipNos` は 400 `SLIP_NOS_NOT_ALLOWED`）。版違いは 409 `VERSION_CONFLICT`＋`server`＋`diff`。force は監査 `EXCEL_FORCE_OVERWRITE`。1 枚目の番号へ束の全行を送ると Web の continuationSave と同じく切り直す: 在る枚は更新・増える枚はサーバーが Web と同じ序列から番号を振って SAVED を作る（作廃した枚の番号は使い回さない）・減る枚は作廃（理由「続き伝票の行が減ったため」・番号は戻さない）。🔴 減る枚が 1 枚でも紙に出ていれば 409 `CONTINUATION_PRINTED`＋`slipNos`・1 枚も直さない（自動で作廃しない・Web で作廃してもらう）。続き伝票の番号へ直接は 7 行まで（400 `TOO_MANY_ITEMS`）。応答は 1 枚目の SlipDTO＋`slips:[…+seq]`＋`voided:[番号]` |
| GET | `/excel/plate-roster` | ADMIN/OP | 手元名簿用 `[{plateNo, customerId}]`＝伝票で使った車号 × 客（档案と違う車も・作廃/テスト/0 号を除く・新しい組から最大 20,000）。断網中に別の車号から客を引く。読むだけ |
| GET | `/excel/stats/daily?date=` | ADMIN | Web `/stats/daily` と同じ集計 |

### ~~ExcelEmergencyController `/api/excel-emergency`~~（撤去）
> 〔2026-10-23 大王裁定で撤去：前端の横幅・毎分の状態問い合わせ・後端の開閉/grant/取込/毎時提醒/423 の門はすべて無い。表 V44 系は履歴として残す〕
> 通常の Web 改価は `PriceWriteGateService.beginNormalWebPriceWrite()`（全体の価格版を +1・commit 後に下書きを再計算）だけを通る。

### PriceCenterController `/api/price-center` (商品価格中心。类级 role 制限なし = JWT のみで可)
| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/price-center/items` | JWT | 品目級の一覧(旧版。移行期の突き合わせ用に保留) |
| GET | `/price-center/products` | JWT | 商品級の一覧(新しい日常読取入口) |
| GET | `/price-center/product-price-relations` | JWT | 価格連動関係一覧 |
| POST | `/price-center/product-price-relations` | JWT | 価格連動関係の作成/更新 |
| DELETE | `/price-center/product-price-relations/{dependentProductId}` | JWT | 価格連動関係の削除 |
| GET | `/price-center/products/{productId}/history` | JWT | 単品の価格変更履歴 |
| GET | `/price-center/history?source=&actorName=&limit=` | JWT | 全体の価格変更履歴 |
| GET | `/price-center/products/import/template.xlsx` | JWT | 一括インポート用テンプレートDL |
| PATCH | `/price-center/items/{productId}` | JWT | 品目級の単項更新(旧版) |
| PATCH | `/price-center/products/{productId}` | JWT | 商品級の単項更新 |
| PATCH | `/price-center/products` | JWT | 商品級の一括更新 |
| POST | `/price-center/products/import/preview` | JWT | 一括インポートのプレビュー(JSON本文) |
| POST | `/price-center/products/import/xlsx/preview` | JWT | 一括インポートのプレビュー(xlsxアップロード, multipart) |
| POST | `/price-center/products/import/xlsx` | JWT | 一括インポートの確定保存(xlsxアップロード, multipart) |
| POST | `/price-center/products/import` | JWT | 一括インポートの確定保存(JSON本文) |
| POST | `/price-center/sync` | JWT | 官网との全量同期を手動トリガー |

### PublicPriceController `/api/public-prices` (官网公開価格の編制・発布。类级 `@RequireRole("ADMIN")`)
> **権限は二層**: クラスに `@RequireRole("ADMIN")`(メニュー/ルート/API 三層一致の F6 規則)。
> その上で**発布に関わる操作**(下表 ADMIN+PRICE_PUBLISH)はサーバ側で `CurrentActorService.requirePublisher()`
> が `OperatorCapability.PRICE_PUBLISH` も確かめる二重チェック — **ADMIN であることは capability を自動的には含意しない**。
> 状態閲覧・差分・回滚候補一覧・欠番一覧・shadow証拠は ADMIN だけで通す(見るだけなら発布権限は不要)。

| Method | Path | Auth | 说明 |
|--------|------|------|------|
| GET | `/public-prices/status` | ADMIN | 画面最上段の状態(mapping状況・官网基線・head状態・outbox滞留件数・`canPublish`判定を1本で返す) |
| POST | `/public-prices/drafts` | ADMIN+PRICE_PUBLISH | 内部価格から完全18項の草稿を生成(自動では発布しない) |
| GET | `/public-prices/candidates/{candidateId}/diff` | ADMIN | 候補と現行版の差分(只読・未終結の事象がある間も見られる) |
| POST | `/public-prices/candidates/{candidateId}/previews` | ADMIN+PRICE_PUBLISH | 提出可能な previewId 発行(10分有効・同一actor限定・head をロック) |
| POST | `/public-prices/publications` | ADMIN+PRICE_PUBLISH | 確認して凍結(受理するのは previewId・reason・commandId の3つだけ) |
| GET | `/public-prices/rollback-targets?limit=` | ADMIN | 回滚可能な過去バージョン一覧(官网で実際に生きたものだけ) |
| POST | `/public-prices/rollback-candidates` | ADMIN+PRICE_PUBLISH | 回滚候補を生成(以後は通常の preview→confirm と同じ経路) |
| GET | `/public-prices/revision-gaps` | ADMIN | 監査可能な欠番(放棄された予約)一覧 |
| POST | `/public-prices/state-queries` | ADMIN+PRICE_PUBLISH | 官网 active-state 問い合わせを Outbox へ積む |
| POST | `/public-prices/shadow-candidates` | ADMIN+PRICE_PUBLISH | shadow候補を生成し Outbox へ積む(官网が shadow 未対応なら止まる) |
| GET | `/public-prices/shadow-receipts?limit=` | ADMIN | shadow差異証拠の一覧(読み取りのみ) |
| POST | `/public-prices/outbox/{outboxId}/retry` | ADMIN+PRICE_PUBLISH | 401/403等で停止したOutbox行を再送列へ戻す(人手介入。自動では二度と再送されない仕様) |
| POST | `/public-prices/outbox/{outboxId}/projection-follow-up` | ADMIN+PRICE_PUBLISH | RECEIPT_ACCEPTED後、同じ生バイトを意図して再送し官网の公開投影が ready になったか取り直す |

### CustomerIdDocumentController `/api/customers/{customerId}/id-document` (V74 身分証写し)
> **権限は「画像の閲覧は両ロール・削除だけ ADMIN」**（大王裁定 2026-09-05）。
> 画像 GET は `@RequireRole({"ADMIN","OPERATOR"})`、DELETE は `@RequireRole("ADMIN")`。
> 状態・標記・登録・スキャン依頼は現場が使うので JWT のみ（クラス級の一括 ADMIN は掛けない）。
> どちらも注解に加えて `CurrentActorService` で**DB からロールを引き直す**
> （閲覧は `requireActor`、削除は `requireAdmin`）— JWT の role は最長 24 時間前のスナップショット。
> 割り当てを<b>列挙で</b>固定しているのは `CustomerIdDocumentControllerSecurityTest`
> （増えると現場が使えなくなり、減ると画像が誰でも見られる。両方向に間違えられる）。

| Method | Path | Auth | 監査 | 说明 |
|--------|------|------|------|------|
| GET | `/customers/{id}/id-document` | JWT | — | 状態（写しの有無・表裏・OCR 状態）。**SQL は image_bytes を 1 バイトも選ばない** |
| PUT | `/customers/{id}/id-document/mark` | JWT | MARK / UNMARK | 「写しを取った」標記。3 列を必ず一緒に書く |
| PUT | `/customers/{id}/id-document/{side}` | JWT | UPLOAD | 画面からの登録（jpeg/png・3MB 上限）。標記が無ければ同時に立てる → コミット後に OCR |
| GET | `/customers/{id}/id-document/{side}/image` | **ADMIN 二重門** | **VIEW（先に監査→同一トランザクション）** | 画像本体。監査が書けなければ 1 バイトも出ない |
| DELETE | `/customers/{id}/id-document/{side}` | **ADMIN 二重門** | DELETE | 画像を消す。**「写しを取った」標記は消さない** |
| GET | `/customers/{id}/id-document/{side}/ocr` | JWT | — | 読み取り結果。生 JSON は返さない。番号は伏せ字 `docNoMasked` と**全号 `docNo` の両方**（大王裁定 2026-09-03「画面へ全号を出す」— 伏せ忘れではない） |
| POST | `/customers/{id}/id-document/{side}/ocr/apply` | JWT | OCR_APPLY | `CustomerService.update` 経由で反映（拼音・ふりがなが再生成される） |
| POST | `/customers/{id}/id-document/scan-jobs` | JWT | SCAN | 複合機へ依頼。ハートビートが 30 秒より古い / scanner_status=ERROR なら **409** |
| GET | `/customers/{id}/id-document/scan-jobs/{jobId}` | JWT | — | 状態照会（読むついでに時間切れを反映する） |
| POST | `/customers/{id}/id-document/scan-jobs/{jobId}/cancel` | JWT | — | 人が止める（活動中の依頼にだけ効く） |

### 顧客管理の一覧の証明書の小図（`CustomerController` 内・V194・大王 2026-10-25 問答卡②）
> 写真列を特徴写真（`/customers/photo-thumbs`・ロールなし）から証明書の表の小図へ替えた。`CustomerController` は既存テストが `new` で組むので、`SlipIdEvidenceService`・`CurrentActorService` は setter 注入（休眠と同じ作法）。
> 「証明書あり」の口径は状態条 `CustomerDataStatusSql.ID_IMAGE_HAS`（表・非テスト）と同じ（`SlipIdEvidencePostgresIntegrationTest#customerThumbsWriteOneAuditRow` が突き合わせる）。権限は `F6PermissionBoundaryTest#customerIdThumbsAllowsOperationalRoles`。

| Method | Path | Auth | 監査 | 说明 |
|--------|------|------|------|------|
| GET | `/customers/id-thumbs?ids=1,2,…` | `@RequireRole({"ADMIN","OPERATOR"})` + `requireActor` | **CUSTOMER_THUMB_VIEW 1 頁 1 行（V194・customer_ids）** | 証明書を持つ顧客だけ返る（疎ら・長辺 160px JPEG・`no-store`）。顧客 id 以外・100 件超は 400。取引履歴と同じ 2 段（短い取引で選んで監査を確定 → 取引の外で 1 枚ずつ縮める）・同じ小図の控え。拡大の原図は従来の `/customers/{id}/id-document/FRONT/image`（`?contactId=`・VIEW） |

### SlipHistoryController `/api/slips` (取引履歴の改版・2026-10-10 v8。类级 `@RequireRole({"ADMIN","OPERATOR"})`)
> `SlipController` に相乗りしない（`CurrentActorService` を持たないため。`SlipPhotoController` と同じ判断）。
> リテラルの `/slips/id-thumbs` はテンプレートの `/slips/{id}` より優先される（`SlipHistoryControllerTest` が代役で確かめている）。
> 権限は `F6PermissionBoundaryTest#slipHistoryIdThumbsAllowsOperationalRoles` と `#slipHistoryControllerAllowsOperationalRolesAndHasOnlyReads` が固定。CSV は後続の便でここへ足す予定。

| Method | Path | Auth | 監査 | 说明 |
|--------|------|------|------|------|
| GET | `/slips/search/customer-known?customerName=` | `@RequireRole({"ADMIN","OPERATOR"})`。0 件の画面の案内用。`{known}` だけ返す（`NameSearchKey` の判定で現役のお客様に当たるか・名前も件数も返さない）。 |
| GET | `/slips/search/summary?dateFrom&dateTo&…` | `@RequireRole({"ADMIN","OPERATOR"})`（金額は OPERATOR にも見せる・大王 2026-10-10 R1。日付の裁剪なし） | — | 取引履歴の期間集計。条件は一覧 `/slips/search` と同じ `SlipSearchConditions`。集計は既定でテスト伝票を除く（一覧 API 自体の既定は含む＝画面は `excludeTest` を両方へ明示で渡す）。金額・件数・正味は「金額に数える伝票」だけ、下書きは仕入の `savedCount` に別掲 |
| GET | `/slips/id-thumbs?slipIds=1,2,…` | `@RequireRole({"ADMIN","OPERATOR"})` + `requireActor` | **THUMB_VIEW 1 頁 1 行（V145・slip_ids）** | 取引履歴の「証件」列の小図（長辺 160px JPEG）。**伝票 id だけ受ける**・100 件超は 400・態は後端が `SlipIdEvidenceSql.STATE` で計算し直す・出せる物が無ければ空で監査も書かない・`Cache-Control: no-store`。監査を短い取引で確定してから取引の外で 1 枚ずつ `id + sha256` で読む（`SlipIdEvidenceService`）。総開関 `app.id-document.thumb.enabled`・控え `app.id-document.thumb.cache-size`（既定 2000） |

> 一覧（`GET /slips/search`）の各行には `idEvidence`（8 態）・`idFrontIntakeId`・`idEvidenceAt`・`idExpired`・`idCheckMethod`・
> `idOnFileAfterTxn`・`idBackOnly`・`idBackViewable` が載る（`SlipIdEvidenceMapper.findForSlips` 1 頁 1 本。失敗した頁は項目ごと消える＝「なし」と言わない）。
> `idFrontIntakeId` は台帳の預かりが**表のときだけ**。`idBackViewable` は個人客で、控えの**個人の枠の裏自身**の種別が分かり、表裏ともマイナンバーカードでない時だけ true
> （番号法。表と裏は別々に上書きされるので表の種別から裏を推さない）。小図で一度縮められなかった絵（同じ sha256）は次から監査の `slip_ids` に載せない。
> 拡大の原図は従来の `/id-document-intake/{id}/image`（INTAKE_VIEW・2026-10-10 から `no-store`）と `/customers/{id}/id-document/{side}/image`（VIEW）。

### ScannerAgentController `/api/scanner-agent` (V74 常駐エージェント)
> `/poll` と `/jobs/**` は **X-Scanner-Key**、`/status` だけ **JWT**（画面用）。
> 順序は「**先に画像を上げ、紙の印刷結果は別便**」（大王裁定）—— 印刷が詰まっても保存は済み、OCR も早く始まる。
> 前端は `printError != null` で印刷の失敗を判断する（`printed=false` 単独は「まだ印刷していない」）。

| Method | Path | Auth | 说明 |
|--------|------|------|------|
| POST | `/scanner-agent/poll` | X-Scanner-Key | 生存報告 + **READY のときだけ** 最も古い依頼を 1 件原子的に引き取る（`FOR UPDATE SKIP LOCKED`）。応答は `@JsonInclude(ALWAYS)` なので `job` キーは常に在る（`non_null` で消えない） |
| POST | `/scanner-agent/jobs/{id}/progress` | X-Scanner-Key | `{status:'SCANNING'}` のみ受け付ける |
| POST | `/scanner-agent/jobs/{id}/result` | X-Scanner-Key | 画像を保存（source=SCANNER・身元は依頼した人）→ 依頼 DONE → OCR。**EXPIRED でも受け取る**（200 `late:true`）／**CANCELLED は 410** |
| POST | `/scanner-agent/jobs/{id}/print-result` | X-Scanner-Key | `printed` / `print_error` だけ書く。依頼の状態は動かさない |
| POST | `/scanner-agent/jobs/{id}/fail` | X-Scanner-Key | 短い符号で FAILED（PII を送らせない） |
| GET | `/scanner-agent/status` | **JWT** | `{online(last_seen<30s), lastSeenAt, scannerStatus, agentVersion, scannerModel}` |


### IdDocumentOcrService（V74 身分証 OCR）と scanner-agent の実行環境
- OCR は Anthropic Java SDK で Claude を呼ぶ(`claude-opus-5`、env `ID_DOC_OCR_MODEL` で差し替え可)。**`ANTHROPIC_API_KEY` が空なら SKIPPED**(落ちない)。afterCommit の非同期、ログに PII を書かない
- 常駐エージェント `excel/scrap-metal-system/scanner-agent/`: Node.js >=22.13 + TypeScript(CommonJS)、実行時依存は `fast-xml-parser` / `jpeg-js` / `pdf-lib` / `pdfjs-dist` / `@napi-rs/canvas`。事務所の Windows PC で動き、**出站 HTTPS の `/scanner-agent/poll` 輪詢のみ**(受信ポート無し)。eSCL または WIA(PowerShell)で EPSON PX-M791FT をスキャン、IPP で写しを印刷。#430は凍結PDFを300dpi画像へ変換して送る。**現場探測 `npm run probe` がスキャン協定と導入方式を決める**、runbook は `docs/RUNBOOK-scanner-agent-setup.md`。鍵は env `SCANNER_AGENT_KEY`(空なら 403)


> ⬇️ 以下は 2026-09-07 に `excel/scrap-metal-system/CLAUDE.md` から移した（常駐文書を軽くするため）。

### 操作員管理 `/api/operators`（F6）
| Method | Path | 権限 | 説明 |
|--------|------|------|------|
| GET | `/operators` | JWT（ロール制限なし） | 入力者ドロップダウン用の公開リスト（activeのみ、id/name） |
| GET | `/operators/manage` | ADMIN | 管理リスト（無効者含む + role/loginCode/lastLoginAt） |
| POST | `/operators` | ADMIN | 操作員作成（loginCode 一意チェック、デフォルト role=OPERATOR、mustChangePassword=true） |
| PATCH | `/operators/{id}/role` | ADMIN | ロール変更（自己降格は禁止 — 最後のADMIN喪失防止） |
| PATCH | `/operators/{id}/active` | ADMIN | 有効/無効切替（自己無効化は禁止） |
| POST | `/operators/{id}/reset-password` | ADMIN | パスワードリセット（次回ログインで強制変更） |
| GET | `/operators/{id}/detail` | ADMIN | 詳細パネル（人事档案 + 業務実績 + **削除可否と理由**を1往復で。V50） |
| PUT | `/operators/{id}/profile` | ADMIN | 人事档案の保存（作成時は空でよく後から足せる。V50） |
| DELETE | `/operators/{id}` | ADMIN | **物理削除**。痕跡が1つでもあれば **409 + 理由（件数つき）** で止め、1行も消さない（V50） |

> **物理削除の門（V50）**: このシステムは伝票・出納帳・監査ログのいずれも操作員を
> `operator_name` の**文字列スナップショット**で持ち、`operators` への外部キーは 1 本も無い。
> だから行を消しても帳簿は壊れないが、「誰が入力したか」を辿る手がかりが名前だけになる。
> **痕跡があれば消させず無効化に誘導する**（`OperatorDeletionService`）。
>
> | 消させない痕跡 | 一緒に消す付属データ |
> |---|---|
> | 伝票 / 伝票の監査記録 / 現金操作の監査記録 | お気に入り商品 |
> | 公開価格の操作記録・Excel 緊急モードの記録（V44 系） | 書きかけの下書き |
> | **権限の付与履歴（撤回済みを含む）** | 人事档案そのもの |
>
> ⚠️ **最後の行が要点**: `operator_capabilities` は **`login_code` で権限を判定する**（id ではない）。
> PRICE_PUBLISH を持っていた「makoto」を物理削除すると、後から同じ login_code で作られた
> **別人**が官網価格の発布権を継承する。`countCapabilityRecords` は **`revoked_at` で絞らない** ——
> 「撤回済みは数えなくてよい」は最適化として入れられやすいが、入れた瞬間に穴が開く。
> `OperatorFootprintSqlScopeTest` が SQL 文字列を見て固定している。

> JWT の role は発行時点のスナップショット。ロール変更後も旧トークンは最長24h旧ロールのまま通る。


### 税理士報告 `/api/tax-reports`（F2、クラスレベルADMIN限定）
| Method | Path | 説明 |
|--------|------|------|
| GET | `/tax-reports/{year}/{month}/status` | 月次レポート状態 |
| POST | `/tax-reports/{year}/{month}/preflight` | 生成前チェック（**14検査**。ERROR が1件でもあると生成は止まる／WARNING は通る） |
| POST | `/tax-reports/{year}/{month}/generate` | CSV生成 |
| GET | `/tax-reports/{year}/{month}/files/{fileType}?version=` | CSVファイル取得 |
| POST | `/tax-reports/{year}/{month}/mark-sent` | 送付済みマーク |
| POST | `/tax-reports/{year}/{month}/backfill-shipments?dryRun=` | 預検12(派生出荷なし売鉄)の補完。dryRun=true は列挙のみ・書き込みゼロ。作成は既存 `createFromSaleSlip`(冪等)を再利用。実行時の本文 `{expectedSlipIds}` = 人が一覧で確認した伝票ID — 後端が引き直した対象集合と食い違えば **409**(1件も書かない) |
| GET | `/tax-reports/{year}/{month}/mail-draft` | メール下書き取得 |
| GET | `/tax-reports/history` | 生成履歴 |

> **補完の件数は `count` を読む（`rows.length` ではない）。** 検出側 SQL は作廃済み出荷を
> 「無い」と数えるので、作廃済み派生出荷しか持たない伝票が対象に現れる。しかし
> 部分ユニーク索引 `uk_shipment_slip_derived`(V6・status 条件なし)が作り直しを拒むので直せない。
> そういう行は `blocked=true` で `blockedCount/blockedAmount` に分離される —
> 混ぜると「押すたび N件補完しましたと出るのに売上記録CSVも預検12も変わらない」偽成功に戻る。

> **預検12b(`DRAFT_SALE_EXCLUDED`)は「下書きだから売上記録CSVに載せなかった分」を数える**(2026-08-14 追加)。
> 売上記録CSVの母数は `MonthData.settledShipments()` = 作廃出荷に加えて**母伝票が下書き(SAVED)の派生出荷も外す**。
> 仕入側 `settledPurchases()` と対の関係で、根拠も同じ ——「印刷＝金が動いた／SAVED は一円も動いていない下書き」。
> ⚠️ **外すだけでは足りない。黙って金額が消えるのは今より悪い**ので、外した分をこの検査が件数と金額と伝票番号で名指しする。
> 既存の預検12(`SALE_NOT_IN_REPORT`)は「派生出荷が**無い**売鉄」を見るので、「出荷は**ある**が母伝票が下書き」は拾えない。
> ⚠️ **検査側(`activeShipments()`)は下書きを見続ける** — 集計から外すのと検査で拾うのは別の仕事
> (仕入側で1つに兼ねて預検3本が同時に盲目になった事故がある)。
> ⚠️ 母伝票が引けない出荷は**落とさず載せる** — 過大計上より**過少計上**のほうが重いため。
>
> **預検13(`UNPAID_PAYABLE`)は「未払のまま提出していないか」を数える。** 仕入CSVは支払方法を
> 問わず全部入る（大王の運用が「全額決済してから生成」だから成り立っている）ので、
> 未払が混ざっていても見た目は完成品になる — 事故が起きた月ほど静かに通る。
> 残額は `amount - paid_amount` の合計で、**一部払いは払った分を引いて数える**。
> WARNING に留めるのは、月末締め直後など「まだ払っていなくて当然」の時期にも生成したいため。
> 画面から買掛金へ渡す導線つき。
>
> **預検19(`SALE_CORRECTED_AFTER_REPORT`)は「前の版を作った後に直した売鉄伝票」を数える**（第 3 便 B・裁定 261）。
> 数えるのは**売上記録 CSV の中身を変え得る動作だけ**（`SaleTaxNoticeService.TAX_ACTIONS`＝明細・金額・区分・計入・作廃・後から足した伝票。
> 印刷・確定の印・入金は数えない）で、対象は**前の版を作った時刻より前の日時の伝票**。新しい表は無く、`slip_audit_log` を読む。
> WARNING で**生成は止めない**が、1 枚でも在れば「送付済」でなくても**訂正理由を必須**にする（理由は `correction_reason` へ残す。
> 状態とファイル名は変えない＝「修正版」にはしない）。売鉄記録の抽屉は同じ口径で帯を出し、1 度「分かった、直す」を押させて
> 監査 `SALE_TAX_ACK` を残す —— **後端は「分かった」が無いことを理由に訂正を断らない**（宁可记错，也不能挡营业）。
> 版を作り直せば基準の時刻が進み、帯も預検も自然に白紙へ戻る。

> **F6 で削除**: `/weighing-cards`（計量カード）と `/settlements`（一括精算）は Controller ごと削除済み（V16 でテーブルも DROP）。


## Service Layer Key Logic

### SlipService
- `create()`: nextSlipNo(SEQUENCE) -> calculateAndBuildItem()（計算は SlipLineCalculator.compute）-> insert slip+items -> 更新顧客統計 -> 自動通知
- `calculateAndBuildItem()` → `util/SlipLineCalculator.compute()`（2026-10-05 搬出・行為不変）: ダスト引=Round(base*rate/100,2), 金額=floor(net*price), 税=round(total*10/110)
- `createFromVba()`: VBA同期用(幂等: 同slipNo存在なら既存返却)
- `executeActions()`: 印刷+メール+LINE+Slack(`"slack"` キー)+記帳を一括処理
- `searchPaged()`: MyBatis Plus LambdaQueryWrapper + ページング

### AuthService
- SHA-256パスワードハッシュ(salt=operatorId)
- JWT生成: subject=operatorId, claims={name, role}, expiration=24h
- LoginAttemptService: ブルートフォース防止

### NotificationService
- Email: Gmail SMTP (spring-boot-starter-mail)
- LINE: Bot API (HttpClient direct call)
- Slack: Incoming Webhook (`sendSlackMessage()` が `{"text":…}` を POST。`notifySlipCreated`/`notifyPriceAlert`/`notifySyncHealthAlert` の3経路とも Email・LINE と並べて呼ぶ。Webhook URL は実質パスワードなので例外ログは伏字、API 返却時のマスクは NotificationSettingsController 側。connect 5s / request 10s のタイムアウト明示)
- `buildSlipMessage()`: 伝票内容をテキスト化

### PdfService / ShipmentPdfService
- iText7 + font-asian(日本語フォント)
- A4三連票PDF生成

### CopperPriceScraperService / CompetitorPriceScraperService
- Scheduled web scraping

### PayableService (F1 買掛金)
- 月結(MONTHLY)/振込(TRANSFER)伝票から応付(purchase_payables)を生成
- `recordPayment()`: 支払登録 + 充当(purchase_payment_allocations) + 前払残高(customer_prepaid_balances)処理
- `voidPayment()`: ADMIN限定の支払取消
- 支払期日は PaymentDueDateCalculator(customers.closing_day/payment_day)で算出
- **記帳分流规则**: 現金出納帳の理論残高は CASH 伝票のみ集計(MONTHLY/TRANSFER は買掛金チェーンへ)

### TaxReportService / TaxReportCsvGenerator (F2 税理士報告)
- 月次報告の status/preflight(11検査)/generate/mark-sent/mail-draft/history
- TaxReportCsvGenerator + CsvUtil で 売上/仕入/経費 CSV 生成(黄金样本逐字节回归で固定)
- 生成物は monthly_tax_reports / monthly_tax_report_files(V8)に版本管理で保存

> **F6 で削除**: WeighingCardService(T-001 採番・分割/統合)と SettlementService(7行分割・`B-YYYYMMDD-NNN`)は
> 現場計量チェーンごと撤去。印刷スナップショットチェーン(下記 SlipPrintService)は通常伝票印刷用に保留。

### SlipPrintService (印刷スナップショット。F6 後も保留)
- `renderPrintPdf(id, reprint, operator)`: 初回は SlipPrintDTO + 会社設定を JSON 化して `slip_print_snapshots` に **version 増分**で保存
- **再印刷は生データを読まない** — 最新スナップショットからのみ描画(無ければ 404)
- 印刷結果は `print_logs`(FIRST/REPRINT × SUCCESS/FAILED/MANUAL_FAILED)、失敗は `print_tasks` に積んで**受付を止めない**(1伝票につき未処理タスクは1件)

### ExpenseAccountService / ExpenseAccountNormalizer (F4 経費受控科目)
- `expense_accounts`(10大分類・`is_fallback` は判断保留の受け皿) + `expense_account_aliases`
- 正規化キー: NFKC -> 空白除去 -> 長音記号統一 -> ASCII小文字化 -> 末尾「代」「料」の反復除去
- **照合は完全一致のみ**(あいまい照合はしない — 誤分類の代償は税理士が払う)
- `classify(yearMonth)` で一括付与、引けなかった分は `listUnclassified()` で人手判断へ
- `cash_expenses.description` / `category_name`(原文)は**不変**、付与は `account_id` 側

### CustomerMergeService (F4 顧客統合)
- `preview(target, source)`: 左右比較 + 食い違い(支払条件など)の警告
- `merge(target, source, reason, operator)`: **取消(undo)は無いため理由必須**。ADMIN 限定にはせず、`customer_merges`(source 行の全体スナップショット + テーブル別付け替え件数)で責任を追う
- 消込側は `customers.merged_into_customer_id` / `merged_at`、旧名・旧車号は `customer_former_identities` に退避して「旧: ○○」で引けるようにする
- SQL 規律は `MergeSqlScopeTest` で固定

### SyncHealthService (F5 同期健全性)
- **走査窓**: `[前日までの高水位 + 1, 当日の最大番号]`。当日の min から始めない — 日をまたいで番号軸を**隙間なく・重複なく敷き詰める(タイリング)**
- 欠番判定: 走査窓内で伝票も有効予約も無い番号。有効な予約(飛行中)は欠番に数えない(予約境界は SlipService と同じ 24 時間)
- 期限切れ予約が残る番号は `RECYCLED_OR_MISSING`(再利用され得るため断定しない)、実体の無い番号は `MISSING` -> ALERT
- 走査省略: 番号幅が異常に広い日 / 当日の番号が丸ごと前日高水位より下(遡り入力)は走査せず、OK とも言わない
- 状態: 欠番 > エラー。営業時間内のラグ 30分超で WARN、60分超で ALERT(境界は「超」)。営業時間外・非営業日はラグでは鳴らさない
- 欠番検査は Java 側でループしない(SQL 1〜2本で完結)
- `@Scheduled(cron = "${app.sync-health.scheduled.cron:0 30 23 * * *}", zone = "Asia/Tokyo")` = **毎晩 23:30 JST** に `sync_health_snapshots` へ採取
- V14(F5 追補)で3点を実効化: ①push 時点の欠番検出(`vba_sync_logs` 2列、`SlipServicePushGapDetectionTest`)
  ②通知の重複抑止(`sync_health_snapshots` 2列 — 悪化時/クールダウン超過時だけ鳴らす)
  ③VBA 経路の生存ハートビート(下記)

### VbaHeartbeatService (V14 / F5 追補)
- 読み取り系 VBA 端点(vba-pull / vba-max-slip-no / vba-today-count / vba-slip-numbers)の到達を
  `vba_channel_heartbeat` **単一行に上書き**記録 — 「経路が生きている証拠」を DB に残す
- プロセス内で間引き(既定 60 秒, `app.vba-heartbeat.min-interval-seconds`)、`REQUIRES_NEW` で独立コミット、
  失敗は握って log.debug(**監視の書き込みが業務端点を落とさない**)
- 現状 VBA の定期プルは誰も起動していないため**補助信号**扱い — 無ければ従来の同期ラグ判定にフォールバック

## application.properties Key Settings

```properties
server.port=${SERVER_PORT:8080}
server.servlet.context-path=/api
spring.datasource.url=${DB_URL:jdbc:postgresql://localhost:5432/scrapmetaldb}
spring.flyway.enabled=${FLYWAY_ENABLED:true}    # Flyway V1-V239候補 が唯一の DDL 事実源(次の新 DDL は V240__)
spring.flyway.baseline-on-migrate=true
spring.flyway.locations=classpath:db/migration
spring.sql.init.mode=never                      # 旧 schema.sql 直接実行は無効（Flyway が唯一の事実源）
spring.jackson.time-zone=Asia/Tokyo
spring.jackson.default-property-inclusion=non_null
app.auth.enabled=${AUTH_ENABLED:true}
app.auth.jwt-secret=${JWT_SECRET:}
app.auth.jwt-expiration=${JWT_EXPIRATION:86400000}  # 24h
app.auth.vba-api-key=${VBA_API_KEY:}               # 未設定=VBA端点全体403(fail-closed)
app.cors.origins=${CORS_ORIGINS:http://localhost:*}
app.backup.cron=${BACKUP_CRON:0 0 2 * * *}         # 毎日02:00
app.slip.no-floor=${SLIP_NO_FLOOR:0}               # 伝票0件で末尾を物理削除した時に戻す番号帯の下限(0=未設定なら序列に触れない)

# F5 同期健全性(SyncHealthService)
app.sync-health.business-days=${SYNC_HEALTH_BUSINESS_DAYS:MON,TUE,WED,THU,FRI,SAT}
app.sync-health.business-hours.start=${SYNC_HEALTH_START:08:00}
app.sync-health.business-hours.end=${SYNC_HEALTH_END:17:00}     # 両端を含む(17:00 は営業時間内、17:01 は時間外)
app.sync-health.stale-warn-minutes=${SYNC_HEALTH_STALE_WARN:30}
app.sync-health.stale-alert-minutes=${SYNC_HEALTH_STALE_ALERT:60}
app.sync-health.scheduled.enabled=${SYNC_HEALTH_SCHEDULED:true} # false で夜間スナップショット停止
app.sync-health.scheduled.cron=${SYNC_HEALTH_CRON:0 30 23 * * *} # 既定 23:30 JST

# V14 VBA 生存ハートビート(VbaHeartbeatService)
app.vba-heartbeat.enabled=true
app.vba-heartbeat.min-interval-seconds=60   # プロセス内間引き。0 以下で間引きなし
```

> しきい値は `SyncHealthDTO` で**フロントに公開する**(ハードコードさせない)。

## Auth Flow

```
1. Frontend: POST /api/auth/login {loginCode, password}
2. Backend: AuthService.login() -> SHA-256 verify -> JWT generate
3. Frontend: Store token in localStorage, set in Axios interceptor
4. All subsequent requests: Authorization: Bearer {token}
5. JwtAuthFilter: Parse JWT -> set operatorId/name/role in request
6. RoleAuthInterceptor: Check @RequireRole annotation
7. 401 response -> Frontend interceptor -> clear auth -> redirect /login
```

## Pagination Pattern

```java
// Controller
@GetMapping("/search")
public ResponseEntity<PageResult<SlipDTO>> search(
    @RequestParam int page, @RequestParam int size) {
    return ResponseEntity.ok(service.searchPaged(..., page, size));
}

// Service: MyBatis Plus Page
Page<Slip> pageObj = new Page<>(page, size);
IPage<Slip> result = slipMapper.selectPage(pageObj, queryWrapper);
return new PageResult<>(result.getRecords(), result.getTotal(), page, size);
```

### 店舗アプリの通路 `/api/store-agent`（V212〔仮番〕・裁定 269〔仮番〕・大王 2026-11-11）

4 代理（スキャナ・来場カメラ・監視カメラ・秤）を Windows の 1 アプリへまとめる第 1 期。**今の 4 代理と共有鍵には触れていない**（第 5 期まで並走）。

| Method | Path | 説明 |
|--------|------|------|
| POST | `/store-agent/enroll` | 公開の口（`PUBLIC_PATHS`）。`{code, name}` の 6 桁で登録して鍵（`term1.`）を 1 回だけ返す。鍵の作り直しのコード（画面の「別の PC へ移す」）なら同じ行の設定のまま鍵が替わり、古い鍵は効かない。間違いは `CounterJoinAttemptLimiter`（受付・外場と共有）で 429 |
| GET | `/store-agent/config` | `X-Store-Agent-Key`。モジュールの入切と設定＋暗証番号の平文（その端末の鍵でしか取れない・取り出し時刻を `store_agent_secrets.last_read_at` に残す） |
| POST | `/store-agent/heartbeat` | `X-Store-Agent-Key`。`{agentVersion, modules:{M:{state,message}}}`。入れてあるモジュールの租約（`app.store-agent.lease-seconds`・既定 45 秒）を 1 本の `INSERT … ON CONFLICT … WHERE` で取る／延ばす。応答は各モジュール `ACTIVE`／`STANDBY`（`heldBy`＝持ち主の名前）／`OFF` と `configRevision`（変わったら設定を取り直す）・`heartbeatSeconds`（租約の 1/3） |

> 🔴 **モジュールの一覧は `StoreAgentModule`（enum）が唯一の出どころ**。設定名・暗証番号名は白名単で、それ以外は 400。画面の写し `frontend/src/utils/storeAgents.ts` の `STORE_MODULES` とは `StoreAgentModuleFrontEndParityTest` が突き合わせる。新しい代理はここに 1 行足すだけ（DB の CHECK に一覧を書かない）。
> 🔴 暗証番号は `StoreAgentSecretCipher`（AES-256-GCM・AAD＝端末|モジュール|名前・鍵は env `STORE_AGENT_SECRET_KEY` 32 文字以上）。鍵が無ければ保存・写すを 503 で断る（fail-closed）。管理 API は「設定済みの名前」（`secretsSet`）しか返さない。
> 作廃・鍵の作り直しで `StoreTerminalPurpose.onRevoked` がその端末の租約を即座に放す。
> 🔴 **第 2 期**: `/scanner-agent/*` は `X-Scanner-Key`（共有鍵・旧来の代理）に加えて `X-Store-Agent-Key` も受ける —— ただし `StoreAgentService.holdsModule(鍵, PRINT_SCAN)`＝**いま印刷・スキャンの租約を持つ PC の鍵だけ**（`JwtAuthFilter.checkScannerKey`・守りは `StoreAgentScannerChannelTest`）。店舗アプリ（`store-agent/`）が scanner-agent を子で起こし、`STORE_AGENT_KEY` で名乗らせる。

### 来場カメラ代理通路 `/api/yard-agent`（V80。`X-Yard-Key`、env `YARD_AGENT_KEY`。未設定なら通路全体が 403 = fail-closed。VBA 鍵ともスキャナ鍵とも別）

| Method | Path | 説明 |
|--------|------|------|
| POST | `/yard-agent/heartbeat` | 15 秒ごとの生存痕跡。`agent_id` が主キーの upsert —— **単一行にしない**（場内・門外・〔D-2〕窓口で同じ PC に複数の実例が同時に走るので、単一行だと互いを上書きして画面に最後の 1 つしか出ない）。応答は `@JsonInclude(ALWAYS)` で `captureRequested` が常に在る（いまは常に false・席だけ先に作ってある） |
| POST | `/yard-agent/events` | 作業位に車が停まった 1 件 + 画像 1〜3 枚（原図 1MB / サムネ 24KB）。`ON CONFLICT (event_key) DO NOTHING` で**冪等** —— 再送は 2 枚目を作らず画像も書かない。⚠️ **上書きにしない**（人が「この客」と決めた行が OPEN へ巻き戻る）。同じカメラの前の OPEN は `SUPERSEDED` へ |
| POST | `/yard-agent/waiting` | 待機エリア（門外含む）の広角 1 枚。**日次上限**（既定 場内 150 / 門外 60・カメラ単位・`received_at` の日境界で数える）を超えたら **429**（400 ではない —— 内容は正しいので spool から捨てず翌日へ）。応答の `capReached` は心跳にも将来載せて、**撮る前に**止まれるようにする |

> 🔴 **この通路は前方一致を 1 つも持たない**（`JwtAuthFilter.YARD_AGENT_PATHS` は完全一致の集合だけ）。
> スキャナ側が job id のために `/scanner-agent/jobs/` を前方一致にしていて、その Javadoc 自身が
> 「配下に画面用の端点を足すと共有鍵だけで通る＝ロール検査も素通りする」と警告している。
> こちらは id を URL に持たない設計（全部 POST + ボディ）なので、**端点を足すときは
> `YARD_AGENT_PATHS` にフルパスを 1 行足す**。ブラウザ向けの `/yard/**` はこの通路の外（JWT + ロール）。
>
> 🔴 **鍵は 4 系統（VBA / スキャナ / 来場カメラ / カウンター）とも別にする。**
> VBA と相乗りすると 9/1 の切源手順（`VBA_API_KEY` を空にする）で
> 同じ日に死に、スキャナと相乗りすると事務所の複合機を止めた日にカメラも止まる（逆も同じ）。
> 403 の本文も分ける（「来場カメラ連携キーが無効です」）—— 現場で「どっちの連携が落ちているか」を
> 切り分けられないと調査が倍になる。
>
> ⚠️ **画像は申告された mime と先頭バイト（magic）の一致まで見る**（`YardImagePayload`）。
> 既存の身分証写しは申告を信じているが、あちらは人が上げて人が見る経路。こちらは機械が無人で
> 1 日何百枚も投げ、そのバイトは後で外部の視覚モデルへ送られる。**ImageIO は使わない**
> （-Xmx512m で 4MP の JPEG を復号すると 1 枚 16MB 級）。
>
> ⚠️ **読み取り（視覚モデルで車種・車号を読む）はまだ入っていない。** 受け取った行は
> `read_status='PENDING'` / `resolution='OPEN'` で置かれ、画面には「読取なし」として並ぶ ——
> **それでも人は客を選べる**。読み取りが止まっても運用が止まらないのは、この順で作ったから。

#430 待审代理传票：`GET /scanner-agent/jobs/slip-print/{id}/validity` 以 claim owner、CLAIMED、期限、全续单可印及自动态确认版复核，返回 `expiresAt` / `serverTime`（Instant，no-store）。手动也记录当时已确认版的 SHA256；自动送纸对同组同版的所有手动/自动历史任务防重，失败/不明不重派，手动新 requestKey 显式重印沿用原门。PDF的确认版重验只适用于 automatic 任务。
