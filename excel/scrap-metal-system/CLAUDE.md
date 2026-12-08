# CLAUDE.md - スクラップ金属リサイクル管理システム（Web版）

## 概要

金属リサイクル業務管理Webシステム。Excel VBA（最新伝票印刷.xlsm）からの全面再構築。
仕入伝票の発行・印刷、顧客管理、価格管理、取引履歴、統計レポート、通知、PDF出力を提供。

**業種**: 金属スクラップ回収・リサイクル
**URL**: recycle-navi.co.jp



> **この文書は常駐する**（`excel/scrap-metal-system/` 配下のファイルを読んだ時点で会話へ入る）。
> だから**規則と、コードから導けない判断だけ**を置く。一覧・流水・派生できる記述は下記へ出した:
> 配布記録 → `docs/RELEASES.md` ／ ディレクトリ構成・DTO/Service 名 → `Glob`・`ls`（腐らない）／
> API 一覧 → `skills/SKILL-backend-api.md` ／ 画面・組件・Utils → `skills/SKILL-frontend.md` ／
> Entity と列 → `skills/SKILL-database.md` と各移行 SQL ／ 身分証写し → `.claude/rules/id-document.md` ／
> レスポンシブ → `.claude/rules/frontend.md`（いずれも該当ファイルを読むと自動で入る）。
> **一覧をここへ戻さないこと** —— 2026-09-07 に 2,124 行から半分以下へ落とした。

## 技術スタック

後端 Spring Boot 3.5.8 / Java 21 / PostgreSQL 15 / MyBatis Plus 3.5.12 / Flyway / Lombok / iText7 / JWT(jjwt) / pinyin4j。
前端 React 19 / TypeScript / Vite 7 / Tailwind 3 / Zustand 5 / React Router 6 / Axios / dnd-kit / Sonner。
通知 Gmail SMTP + LINE Bot API + Slack Incoming Webhook(V34)。版の詳細は `skills/SKILL-backend-api.md` / `SKILL-frontend.md`。

## 起動方法

```bash
# バックエンド (要PostgreSQL)
cd backend && mvn spring-boot:run    # → http://localhost:8080/api

# フロントエンド
cd frontend && npm run dev           # → http://localhost:5173

# Windows npm PATH問題の対処
export PATH="/c/Program Files/nodejs:$PATH"
```

## 計算ルール（⚠️ VBAと完全一致必須）

```
基礎重量     = 総重量 - 皮重(空車重量)
ダスト引     = Round(基礎重量 × ダスト率% / 100, 2)   // 2桁四捨五入 = Web の口径。Excel は丸めない（VBA 同期伝票は Excel の金額をそのまま保存）
正味重量     = 総重量 - 皮重 - ダスト引 - 重量引
品目金額     = Math.floor(正味重量 × 単価)             // ⚠️ 切り捨て(VBA Int())
合計金額     = Σ(品目金額)
消費税       = Math.round(合計 × 10 / 110)            // 四捨五入(内税方式)
税抜金額     = 合計金額 - 消費税
```

**値引き行(負の単価)を許容する。** 運賃・ダスト費の控除を明細行で表現するため、
単価は -9,999,999〜9,999,999(重量は常に非負、ダスト率は 0〜100%)。金額の FLOOR は
**-∞方向**なので負値になり、合計・消費税も負になり得る。前端 `Math.floor` と後端
`RoundingMode.FLOOR` は負数でも一致する。消費税は「整数の合計 ÷ 11」で小数部が
ちょうど .5 になり得ないため、JS `Math.round` と Java `HALF_UP` の差は顕在化しない
(この性質に依存しているので、丸めモードを変えるときは必ず両端同時に)。

計算ロジック同期箇所:
1. `backend/.../util/SlipLineCalculator.java` → `compute()`（行）・`totalsOf()`（伝票の合計・税の編成）。`SlipService.calculateAndBuildItem()` は商品マスタ参照と `SlipItem` の組み立てだけの薄い委譲（2026-10-05 搬出・行為不変。証明は `SlipLineDifferentialTest` の 2,488 入力基線と `SlipLineGoldenVectorsTest`）
2. `frontend/src/utils/calculation.ts` → `calculateLine()`
3. `frontend/src/stores/useSlipTabStore.ts` → `updateTabItem()`(画面表示の合計。
   ここが後端と食い違うと「画面は ¥3,800・DB は ¥-1,200」のような乖離になる)

> ⚠️ **store は「式を持たない4つ目の同期点」**。calculateLine を再利用しているので式は
> 重複しないが、**「計算を呼ぶかどうか」の判断を独自に持つ**(`gross > 0` のゲートと、
> その else が金額を空にする枝)。金の経路を変えるとき、式だけ見て store の分岐を
> 見落とすと「後端は正しいのに画面で消える」になる — 2026-08-07 と 08-08 に各1回起きた。
>
> **「金額のみの調整行」**(運賃・ダスト費の控除を重量なしの1行で入れる)は、
> 重量群・ダスト率・単価がすべて0で金額だけが0でない**形**を署名にしている
> (通常計算では floor(0×p)=0 / floor(n×0)=0 なので絶対に作れない)。
> 述語は `utils/slipItemManual.ts` の `isManualAmountItem` と
> `SlipLineCalculator.compute` の allZero 判定の**2箇所**。片方だけ直すと、
> 画面で入れた額が保存で消えるか、保存できるのに画面から消えるかのどちらかになる。



## API エンドポイント

**一覧は `skills/SKILL-backend-api.md`**（135 Controller、権限注解つき）。ここには置かない。
権限は三層一致（メニュー `navConfig.ts` = ルート `RequireRole` = API `@RequireRole`）で、
`navConfig.test.ts` と `F6PermissionBoundaryTest` が機械で突き合わせる。
操作員の**物理削除の門**（痕跡があれば 409）と**税理士報告の預検 12b/13 の意味**は
同じく `skills/SKILL-backend-api.md` へ移した —— どちらも「なぜそう数えるか」が本体なので消していない。
身分証写し `/customers/{id}/id-document` とスキャナ代理 `/scanner-agent` は `.claude/rules/id-document.md`。
来場カメラ代理 `/yard-agent`（V80）も `skills/SKILL-backend-api.md`。⚠️ **共有鍵の通路は 3 系統
（VBA / スキャナ / 来場カメラ）とも鍵と 403 の本文を分ける** —— 相乗りさせると、片方を止めた日に
もう片方が道連れで死に、現場では「どっちの連携が落ちたか」を切り分けられない。
⚠️ `/yard-agent` は**前方一致を 1 つも持たない**（完全一致の集合 `JwtAuthFilter.YARD_AGENT_PATHS`）。
端点を足すときはそこへフルパスを 1 行足す —— 配下に画面用の端点を置くと共有鍵だけで通る
（`/scanner-agent/jobs/` が前方一致なのは job id のためで、あちらの javadoc 自身が同じ警告を持つ）。

🔴 **外場端末（FIELD・V134・未配布）の入口は 2 系統で、資格が別物。** 端末は `/field-agent/*` を **Bearer ではなくデバイス鍵ヘッダ `X-Field-Key`** で叩く
（`JwtAuthFilter` は `FieldDeviceFilter.PATHS` の**完全一致の許可リスト**だけ素通しし、そこで `FieldDeviceFilter` が鍵を検証する。前方一致にしない）。
職員（PC）は `/shared-work/*`・`/field-shifts`・`/field/shared-work/*` を **JWT（ADMIN/OPERATOR）** で叩く。**2 つの資格を共有させない**。
- 鍵の仕様: `/field-agent/join`（6 桁の FIELD 班次コード）が `field1.` + base64url 43 文字を発行する。DB には**平文を置かず** HMAC の検索キーと塩つき検証値だけ（秘密は既存の `app.counter.code-pepper`＝環境変数 `APP_COUNTER_CODE_PEPPER`。**未設定だと 503 `TEMPORARILY_UNAVAILABLE`**）。`/join` は IP ごとに失敗を数えて 429。鍵は端末ごと・班次ごとで、班次が閉じる／端末が離脱すると失効する。
- ブラウザの外場フロントは `fetch` で `X-Field-Key` を付け、**`credentials: 'omit'`**（Cookie・Bearer を送らない）。CORS は `allowedHeaders("*")` なので**ヘッダ自体は通る**が、**外場フロントの origin を `CORS_ORIGINS` に完全一致で足さないと全リクエストがブラウザで止まる**（`https://…` を 1 文字単位で。`*` で広げない）。**外場フロントの本番ドメインは 2026-10-05 時点で未決定**（`docs/` の U4 方針: 配布時に root が登録）。決まったら EC2 の `.env` の `CORS_ORIGINS` へ追加し、`DEPLOY.md` の環境変数表と**同じ便で**直す。
- DB: V134 は現役の `counter_shifts` に `purpose`（`OCR`/`FIELD`・既定 `OCR`）を足し、`uk_counter_shift_open_live`・`uk_counter_shift_open_test` を `purpose` つきで作り直す。**既存行は全部 `OCR` になるので、今の受付の振る舞い（同時に開ける営業回は 1 つ・テスト回は 1 人 1 つ）は変わらない**。

## データベース設計

Entity 60 個と関係図・列定義・現存 130 テーブルは **`skills/SKILL-database.md`** と各移行 SQL が正本。
⚠️ `slip_items.category` は記録時の**スナップショット列**（V12）。集計 3 種は `si.category` だけを読み、
生きた `products` への JOIN に戻すのは禁止（`MapperSqlScopeTest` の V12 系ガードが落ちる）。

> この分岐の V146 は FIELD 五項原値保存の仮番号（未配布）。最終番号は 1.0 が main 合流時に規則 A で確定する。

### Flyway マイグレーション

全表と取号の手順は [docs/FLYWAY-MIGRATIONS.md](docs/FLYWAY-MIGRATIONS.md)（2026-10-13 移設・原文のまま）。移行を足す・改号するときは必ずそちらを読んで更新する。

## 同期ルール

業務ロジック変更時に同期が必要な箇所:

| 変更内容 | 同期先ファイル |
|---------|------------|
| 商品追加/価格 | `backend/.../DataInitializer.java`, 前端はAPI取得 |
| **伝票明細の列幅・入力欄** | `utils/slipItemColumns.ts`(幅の予算書。vitest が予算超過を検知) + `SlipForm.tsx` の thead の `w-*`。**幅を稼ぐためにクリアボタンや表示要素を削ってはいけない** — 2026-08-08 に「値が入ると padding が広がる」病を「クリアボタン廃止」で治し、大王の使っていた機能を 4 欄から奪った。正しい処方は `CellClearButton`(単位サフィックスと同じ位置へ絶対配置、padding は常に一定)。金額の maxContent は負号込み `¥-99,999,999`(運賃・ダスト費の控除行) |
| **単価の税区分表示** | 単価は仕入=税込・販売=税抜(V25)。画面は `SlipForm.tsx` の単価列見出しが `isSaleSlip` で「税込/税抜」を出し分ける。※`PdfService.java:200` は「単価(税込)」を固定で書いており **販売伝票では誤り** — 印刷テンプレート再構築時に slipType + `slips.tax_rate`(NULL=旧内税=税込が正) で分岐すること |
| 計算ロジック | `util/SlipLineCalculator.java` → `compute()` / `totalsOf()`（`SlipService.calculateAndBuildItem()` / `computeItemTotals()` は委譲だけ）, `calculation.ts` → `calculateLine()` |
| 印刷レイアウト | `utils/printPdf.ts` + 印刷CSS, `PdfService.java` |
| 通知内容 | `NotificationService.java` → `buildSlipMessage()`(本文はメール/LINE/Slack 共通) |
| 通知チャネル追加 | `NotificationSettings`(entity) + Flyway + `schema.sql` + `NotificationSettingsController.maskSecrets()`(**手書き列挙。足し忘れると GET が null を返し保存の度に設定が消える**) + `NotificationSettingsService.save()`(マスク値温存) + `NotificationService`(send/isXxxEnabled/notify* 3経路) + `SlipService.executeActions` + 前端 api/型/設定画面/ActionPanel |
| 顧客検索 | `CustomerMapper.java`(SQL) + `CustomerService.java` + `customers.ts`(API) + `CustomerManagement.tsx`(UI) |
| 決済区分 | `SlipService.java`(出納帳記入分流: 理論残高はCASHのみ) + `useSlipTabStore.ts`(タブ単位 paymentMethod) + `SlipForm.tsx`(支払方法セレクタ) |
| 買掛金 | `PayableService.java` + `PaymentDueDateCalculator.java` + `utils/payables.ts` + `PayablesPage.tsx` |
| 税務CSV | `TaxReportCsvGenerator.java` + `CsvUtil.java` + ゴールデンサンプル `tax-samples/202606/`(バイト単位回帰、出力変更禁止) |
| 印刷スナップショット | `SlipPrintService.java`(version 増分・再印刷は生データを読まない) + `utils/printPdf.ts` + `utils/batchPrint.ts` + `components/PrintTaskQueuePanel.tsx` |
| **作廃(VOID)伝票の防護** | **層ごとに出どころは1つだけ**（下表）。⚠️ **条件を各所に書き写さない** — 2026-08-08〜09 に出た欠陥は全部「個別に書いて、書き忘れた場所から漏れた」。生の `=== 'VOID'` が下表以外に現れたら、それが書き写し。守りは `SlipServiceVoidGuardTest` / `PdfServiceVoidGuardTest` / `SlipPrintServiceTest` / `SlipServiceVbaValidationTest` / 前端 `slipActionOptions.test.ts` |
| **権限（ロール）** | 三層一致が原則（F6）: メニュー `navConfig.ts` = ルート `components/RequireRole.tsx`（App.tsx で包む） = API `@RequireRole` 注解。ガードは `navConfig.test.ts` + `F6PermissionBoundaryTest` |
| **重なる層（モーダル・抽屉・インライン編集）の増減** | `utils/layerStack.ts`（＝Escape と戻るの**順序の唯一の出どころ**）へ `hooks/useLayer.ts` で開いている間だけ載せる + 宿主の Escape は `topLayer()` **だけ**を見る。⚠️ **宿主側に「この状態のときは早退する」を 1 件ずつ並べる方式へ戻さないこと** — その方式は**子部品が持つ層に原理的に届かず**、子が層を足した瞬間に宿主が黙って壊れる（2026-09-03 に顧客詳細が登録番号の照会画面を足した時点で再発。それ以前から特徴メモ・インライン編集で同じ壊れ方をしていた）。`useBackClosesLayer` も同じ帳簿を読むので、戻るの順序が Escape と食い違うことはない。<br>⚠️ **他画面から呼ばれる子部品（`CustomerDetailModal` など）は、宿主から `layerToken` を受け取り `isTopLayer(token)` で判定する。** 「最前面が自分の内層で**ない**なら閉じてよい」という白名単で書かないこと — 子の層は守れるが**宿主が自分の上に開いた層**を素通りし、同じ壊れ方が 3 度目として戻る（2026-09-03 に発見・同日修正）。**宿主は渡したトークンと同じ文字列で `useLayer` を呼ぶ**（渡すだけで積み忘れると、その画面は「最前面」に決してならず Escape で閉じなくなる）。守りは `pages/TransactionHistory.escapeLayers.test.tsx` / `components/CustomerDetailModal.layerToken.guard.test.ts`（render している全ファイルを走査してトークンと登記を対にする）/ `components/customer/IdDocumentDialog.escapeLayers.test.tsx`（宿主が上に層を開いたときの挙動）/ `utils/layerStack.test.ts` / `hooks/useLayer.test.tsx` / `hooks/useBackClosesLayer.test.tsx` |
| 経費科目 | `ExpenseAccountService.java` + `util/ExpenseAccountNormalizer.java`(正規化キーは完全一致のみ・あいまい照合しない) + `utils/expenseAccounts.ts` + `ExpenseAccountsPage.tsx` |
| **スキャン派単の長ポーリング** | 後端 `ScannerAgentController.poll`（`DeferredResult`。締め切り 1 秒前からは引き取らない —— 引き取った直後に時間切れの応答が返ると、その仕事は渡す先が無いまま TTL 3 分まで CLAIMED で沈む）+ `CustomerIdScanJobService` の `addJobWaiter` / `removeJobWaiter` / `claimPending`（🔴 **`REQUIRES_NEW`**。`request()` の afterCommit から呼ばれるので既定の伝播だと引き取りの UPDATE が commit 済みの取引へ相乗りして**巻き戻る**）/ `maxLongPollMillis` / `waitableStatus` + `app.scanner-agent.long-poll-ms` + 代理 `api/client.ts` の `POLL_TIMEOUT_MS` + `jobs/loop.ts` の `LONG_POLL_MIN_MS`（空応答の後すぐ繋ぎ直す。**かかった時間で判断する** —— 「空なら即」と書くと長ポーリングを知らない旧サーバー相手に熱いループになる）。**サーバーの待ち・代理のタイムアウト・オフライン判定の 3 つは対で動かす** |
| 顧客統合 | `CustomerMergeService.java`(理由必須・取消不可) + `customer_merges` / `customer_former_identities` + `utils/customerMerge.ts` + `components/customer/CustomerMergeWizard.tsx`。SQL 規律は `MergeSqlScopeTest` で固定 |
| **slip_items.category スナップショット** | `SlipItemMapper.java` の集計3種は **`si.category` のみ**を読む。生きた `products` への JOIN に戻すのは禁止（`MapperSqlScopeTest` の V12 系ガードが落ちる）。書き込み側は `SlipService.calculateAndBuildItem()`（計算は `SlipLineCalculator.compute()`） |
| **身分証 OCR のエンジン（V92）** | 業務側が注入するのは `RoutingIdDocumentOcrClient`（`@Primary`・設定表 `id_document_ocr_provider` を**毎回**読む＝再起動なしで切替）。実装は `AnthropicIdDocumentOcrClient`（`ANTHROPIC_API_KEY`）と `GoogleVisionIdDocumentOcrClient`（`GOOGLE_VISION_API_KEY`・REST 直叩き・SDK なし）+ 臨時解析器 `util/JapaneseIdTextParser`。鍵の有無は `IdDocumentOcrClient.isConfigured()` に聞く（`IdDocumentOcrService` は鍵を見ない。無ければ SKIPPED で理由にエンジン名）。**3 つ目を足すとき**: 実装クラス + `IdDocumentOcrProviderService.KNOWN` + 表の `CHECK (provider IN (...))`（新移行）+ `RoutingIdDocumentOcrClient.pick()` + 前端 `IdDocumentOcrProvider` 型・`IdDocumentOcrProviderPanel` の `ENGINES`・i18n `companySettings.ocrProvider.engine.*`。画面は `CompanySettingsPage` の複合機欄の直下、API は `/company-settings/id-document-ocr-provider`（GET/PUT・ADMIN・`updated_by` は `CurrentActorService.requireAdmin` の login_code、時刻は JST をアプリが書く）。守りは `RoutingIdDocumentOcrClientTest`（同一インスタンスのまま切り替わる）/ `IdDocumentOcrProviderServiceTest` / `JapaneseIdTextParserTest`（推測しない・和暦境界）/ `GoogleVisionIdDocumentOcrClientTest`（ログに PII を書かない） |
| **出納帳の列** | `utils/cashLedgerColumns.ts`(列定義・幅・見出しの文言=**唯一の出どころ**) + `CashManagementPage.tsx` の `LedgerRow` **1箇所**(行レンダラは畳んである) + `utils/cashLedgerRow.ts`(摘要・未払の判断) + `utils/cashLedgerCsv.ts`(CSV の列。見出しは逐字テストで固定) 。**thead の `<th>` は `ledgerColLabel()` から取る** — 手書きに戻すと二重定義になる |
| **出納帳の未払表示** | 後端 `CashManagementService.enrichLedgerSequences`(`payableStatus`/`payableRemaining` の後置充填) + `PurchasePayableMapper.findBySlipIds` + 前端 `utils/cashLedgerRow.ts` + `types.ts` の `CashLedgerEntry` |
| **出納帳の口径（仕入だけ）** | `CashLedgerEntryMapper.PURCHASE_ONLY` が**唯一の述語**。一覧2本＋SUM4本＋`LedgerAnalyticsMapper` 2本の計8本が同じ文字列を持つ。**`existsBySlipId` / `findBySlipId` には足さない**（冪等キーと後始末の入口）。守りは `MapperSqlScopeTest` の3本 + `LedgerScopeReconciliationIntegrationTest`。要確認の窓は `findMisfiled` → `getLedgerMisfiled` → `utils/cashLedgerMisfiled.ts` → `components/cash/LedgerMisfiledList.tsx` |
| **通知チャネルの増減** | `NotificationSettings`(entity) + Flyway + `schema.sql` + `NotificationSettingsController.maskSecrets()` + `NotificationSettingsService.save()` + `NotificationService`(send/isXxxEnabled/notify* 3経路) + **`NotificationController.getNotificationStatus()`**(V34 の Slack で取りこぼした。`NotificationStatusChannelsTest` がリフレクションで守る) + `SlipService.executeActions` + 前端 `utils/slipActionOptions.ts` + api/型/設定画面 |
| 同期健全性 | `SyncHealthService.java`(走査窓タイリング・営業時間しきい値) + `SyncHealthMapper.java` + `utils/syncHealth.ts` + `SyncHealthPage.tsx` + Dashboard バナー + `app.sync-health.*` 設定 |
| **インボイス登録番号（正規化・検証）** | `util/InvoiceRegistrationNormalizer.java`(後端の正本) + `frontend/src/utils/invoiceRegistration.ts`(同じ文字クラス・同じ正規表現を書き写したもの) + `util/SlipPrintLabels.printedCustomerName`(紙に出す形。仕入伝票のみ・顧客名と同じ行に括弧書き) + `components/customer/InvoiceRegistrationPicker.tsx`(国税庁で探して選ぶ画面)。**正規表現を片方だけ直すと前後端で「保存できる/できない」の判定が割れる**（前端で通っても後端の400を踏む、またはその逆） |


### 作廃(VOID)伝票の防護 — 層ごとの唯一の出どころ

2026-08-08〜09、4つの窓口が並行して作廃の防護を直し、**同じ判定を別の場所に書き写して
片方だけ直す**事故を繰り返した。以下が現在の正本。**ここに無い場所で生の
`"VOID"` / `=== 'VOID'` を書いたら、それが次の事故になる。**

| 層 | 唯一の出どころ | そこを通る経路 |
|---|---|---|
| 後端・紙 | `SlipService.assertPrintable()` | `SlipPrintService.renderPrintPdf`（reprint 両方）/ `PdfService.generateSlipPdf`（`GET /slips/{id}/pdf`） |
| 後端・通知 | `SlipService.isVoided()` | `executeActions` の email / line / slack |
| 後端・出納帳記入 | `confirmLedgerEntry` の `VOID_NOT_ALLOWED` | 出納帳へ記入 |
| 後端・同期 | `updateExistingFromVba` 冒頭（V41 後・`19ccb88`） | `POST /slips/vba-sync(-batch)`。**JWT 不要・`X-Vba-Key` のみ**なので、ここが抜けると他3層が全部素通りになる |
| 前端・紙 | `utils/slipActionOptions.ts` の **`canPrintSlip()`** | `TransactionHistory`（一覧 / モバイルカード / 詳細モーダル）、`CashManagementPage` 出納帳詳細（**到達不能・予防**） |
| 前端・完了伝票の操作 | 同ファイルの `visibleLockedActions()` | `SlipForm` **のみ**（他ページには効かない。これを見落として 2026-08-09 の欠陥が出た） |
| 後端・写真 | `SlipService.assertPhotoMutable()`（内部は `isVoided()`） | `POST /slips/{id}/photos` / `DELETE /slips/{id}/photos/{photoId}`。**`assertPrintable` を流用しない** — あれは「作廃済みのため**印刷**できません」を投げるので、カメラを押した人に印刷の話をしてしまう |
| 前端・写真 | `utils/slipActionOptions.ts` の `canEditSlipPhotos()` | `TransactionHistory`（一覧 / モバイルカード / 詳細モーダル）、`SlipForm`、`SlipPhotoPanel` |

> ⚠️ **その端点を叩く画面を「全部数えたか」が要点。** 数えるときは
> **メソッド名ではなく URL 文字列で grep** すること — `slipApi.pdf` で探して 0 件と
> 誤断した実例がある（実際の関数名は `downloadPdf`）。
>
> 🔴 **ガードの前提が「後から書き換えられる列」になっていないか。** 2026-08-09 に
> **同じ形の穴が2回**出た:
> - VBA 同期が `status` を PRINTED に書き換える → 作廃の防護3層が全部素通り（`19ccb88`）
> - 売り側の作廃ガードを `slipType == "SALE"` で判定 → **先に SALE→PURCHASE へ訂正してから
>   作廃すれば素通り**（`6f2e949` で「生きた派生出荷が在るか」へ変更）
>
> - 出納帳の売りガードを記帳<b>する瞬間</b>の `slipType` で判定 → **VBA の再 push が
>   `is_sales_partner` から区分を引き直して後から SALE へ反転**させ、出納帳の行だけが残った
>   （2026-08-22。V19 でフラグを立てた 8 社の売りが `/ledger` に並んでいた）。
>   直し方も同じ形 —— ①読む側にも口径を置く（`CashLedgerEntryMapper.PURCHASE_ONLY`）
>   ②書き換える経路にもガードを置く（`updateExistingFromVba` は記入済みの区分を凍結し
>   `VBA_SALE_FLIP_BLOCKED` を残す）
>
> どれも「ガードは正しく書かれていたが、**ガードが見ている値のほうを先に変えられた**」。
> 新しいガードを足すときは必ず問うこと — **この判定材料は、利用者の操作で書き換えられるか？**
> 書き換えられるなら、書き換える経路の側にもガードが要るか、
> **書き換えられない事実**（行の存在・履歴・外部キー）で判定し直す。
>
> 🔴 **未解決（2026-08-09 時点）**: `PrintTaskQueuePanel`（補打キュー）の印刷ボタンは
> 同じ `GET /slips/{id}/print-pdf` を叩くのに `canPrintSlip()` が当たっていない。
> さらに**作廃しても `print_tasks` は閉じない**（`SlipService.delete` / `batchVoid` は
> print_tasks に一切触れず、`CLOSED` を書くのは手動 `closeTask` 1箇所のみ）ため、
> 印刷に失敗した伝票を後で作廃すると**手動でしか消せない行がキューに残る**。売掛金窓が担当。
>
> 🔴 **未解決（同）**: **売り側には作廃の門番が無い。** SALE 伝票を作廃しても、
> 派生出荷が請求書紐付き or 入金済みなら保持されるうえ `shipments.status` が
> `awaiting_payment` / `partial_paid` のまま残る。`ShipmentMapper.findAllUnpaid` は
> `slips` を見ないので**売掛金の母数・毎朝9時の自動催収・税理士の売上CSV に生き残る**。
> しかも `SlipController` は 204 を返し、痕跡は `shipments.notes` だけで
> `ReceivableShipmentDTO` に無く API にも出ない＝**操作者は気づけない**。
> 仕入側は `assertSlipVoidableForPayable` が 409 で作廃自体を止めるのに、売り側は無音。

## 🔴 時刻列に UTC と JST が同居している（2026-08-22 本番実測。未解決・横展開調査が要る）

**RDS も EC2 も UTC で動いているが、JVM は Asia/Tokyo。** 列の型は `TIMESTAMP`
（時区を持たない）ので、**同じ瞬間なのに 9 時間ずれた値が同じ表に同居する**。

| 誰が書くか | 入る時刻 |
|---|---|
| アプリ（`LocalDateTime.now()`） | **JST の壁時計** |
| DB の `DEFAULT CURRENT_TIMESTAMP` / `now()` | **UTC の壁時計** |

本番で実測した行（V50 直後の `operators`）:

```
qaadmin | created_at 10:49（DB DEFAULT = UTC）| last_login_at 19:50（アプリ = JST）
```

実際には **1 分差**の出来事。朝 8 時に作ったものは**前日 23 時**と表示される。

⚠️ **`DEFAULT CURRENT_TIMESTAMP` は全移行に 71 箇所ある。**
**アプリが値を入れずに INSERT している経路はすべて同じズレを持つ。**
2026-08-22 時点で直したのは `OperatorController.createOperator`（1 箇所）だけ。
**残りは未調査** —— 表示専用の列なら実害は小さいが、
**期限・経過日数の判定に使っている列があれば 9 時間ぶん早く/遅く効く**
（例: V51 の `pin_set_at` は移行の回填が UTC なので、makoto の PIN 有効期限が
9 時間早く切れる。PIN 窓が実害小と判断して V52 は出していない）。

**新しく時刻列を足すときの規則**: このリポジトリの流儀は**アプリ側で入れる**
（`last_login_at` 等と同じ）。移行の DEFAULT はアプリを通らない経路（VBA 等）の
保険としてだけ置き、**アプリ経路では必ず明示的に値を入れる**。

⚠️ `TemporalColumnTypeGuardTest` が守るのは**型**（`TIMESTAMP` ↔ `LocalDateTime` /
`TIMESTAMPTZ` ↔ `OffsetDateTime`）であって、**時区の基準ではない**。
この問題はあの守衛では捕まらない。


## 🔴🔴 本番へ出すのは 1 つの窓だけ（大王の裁定 2026-09-20・**全窓に効く**）

> 大王:「**你发，其他窗口你自己去说，给你全部授权**」（問答カードへの回答）

**合流と配布は 1.0 だけ**（2026-12-07〜。流れは下の「PR から本番までの流れ」）。他窓は分支を push して PR を開くまで —— **自分で合流も配布もしない**。出したいときは 1.0 へ<b>一声</b>。<br>
〔履歴: 09-20〜09-24 は `顾客信息补全系统 [e9d6dd]`、09-25〜は `[a78c3e]` が押す窓だった（根の CLAUDE.md 裁定表 09-25 行）〕
緊急時はこの限りではないが、押した窓が**その場で** `docs/COUNTER-COORDINATION.md` §0.0 へ 1 行書く。

### なぜ —— 同じ日に 2 回撞って、1 回は本当に消えた

2026-09-20 16:1x、後端の配布が **2 本同時に走った**。どちらも `origin/main` の尖端ではなく、
**互いの便を含んでいなかった**（`86340931` は #232 を、`7669b8f1` は #228 を欠く）。
後から symlink を切ったほうが先の便を<b>静かに落とした</b>。`ps` で偶然気づいたときには
**両方とも着地済み**で kill は間に合わず、救ったのは「尖端から出し直す」だけ。
同日 17:4x にもう 1 回（同じ commit だったので無害）。**1 日に 41 窓が動いている。**

### 出す前の 4 つ（どれも 10 秒で済む）

1. **他窓が走っていないか数える**: `pgrep -f "[d]eploy-backend.sh"`。居たら押さない。
   ⚠️ 止めるのは<b>自分の PID だけ</b>（`pkill -f` 禁止 —— 他窓の同種プロセスを巻き込む）
2. **`behind` が 0 か**: 1 でもあれば、その分が<b>本番から消える</b>。門はその一瞬しか証明しない
3. **後端と前端を同じ commit で揃える**（片方だけ出すと口径がずれる）
4. **出したら台帳へ 1 行**（何を出したか・そのとき main に何が載っていたか）

### 🔴 CI だけ赤くなる 2 つ（2026-09-20 時点・**常時ではなく時々**）

**自分の変更が原因か先に切り分ける。**「赤い＝自分のせい」で直しに行くと、居ない欠陥を追う。
⚠️ **「CI が壊れている」前提で動かないこと** —— 別窓の実測（同日）では main `e3453306` の
Frontend CI は緑で、この 2 本も本地 27 例が一度で通っている。<b>時々赤い</b>のであって、
止まってはいない。単発の緑が flaky を反証しないのと同じで、単発の赤も「壊れた」ではない。

- `CustomerDetailModal.writes.render.test.tsx`「未保存の入力があります」—— **PR #211 が記録済み**。
  09-18・09-20 に各 1 回、いずれも <b>CI だけ</b>。本地は連続 12/12 緑
- `PettyCashPage.cashControl.test.tsx`（`expected '900' to be ''`）—— 同日 main と 2 枝で各 1 回。
  ⚠️ **「負荷が高いほど赤い」は反証済み**（同じコードが load 8.26 で緑・5.60 で赤）。
  ⚠️ **`waitFor` の待ち時間を伸ばして直さないこと**

**切り分け方**: 自分の diff からその部品への参照数を数える（0 なら自分ではない・陽性対照を添える）。
1 回目は再実行してよい。**同じ試験が 2 回赤なら刷り直さず調べる。**

### 🔴 本地 `npm run typecheck` が緑でも CI は赤くなる（2026-09-20 実測）

前端の `tsconfig` は Node 型を含まないが、**本地は上位ディレクトリの `node_modules` から
`@types/node` を解決してしまう**ので本地のほうが緩い。
→ **`frontend/src` の下で `node:fs` / `node:url` / `node:path` を import しない**（CI で `TS2307`）。
ソースを読む守衛は<b>読む相手がどこに居るかで作法が変わる</b>:

| 読む相手 | 作法 |
|---|---|
| **前端パッケージの中** | `import.meta.glob(..., {query:'?raw'})`（手本 `deadThemeClasses.guard.test.ts`） |
| **パッケージの外**（後端の Java を読む等） | 🔴 **後端の Java テストから両端を読む**（手本 `PlateConstantsFrontEndParityTest` / `CounterStepStampGuardTest`） |

⚠️ **パッケージ外を `?raw` で読むと Vercel だけ赤くなる** —— `vercel --prod` は
<b>そのディレクトリしか上げない</b>ので、包外の import が Vercel の `tsc -b` で `TS2307` になる
（memory `vercel-cli-uploads-package-dir-only`）。CI が緑でも配布で落ちる。

⚠️ glob が空振りすると<b>後続の断言が全部空転して緑</b>になるので、
**母数の断言（何ファイル読めたか・長さが何字以上か）を必ず添える**。
⚠️ さらに **「句式を書き換えて守衛を盲にする」変異でも赤くなること**を確かめる ——
措辞を直しただけで静かに素通りする守衛は、守っていない。

### 実務の罠 3 つ（2026-09-20 実測）

- 🔴 **`vercel --prod` は `--scope jinwas-projects` が要る。** `vercel whoami` が通っていても
  `Not authorized` で落ちる —— プロジェクトが team の持ち物だから
- 🔴 **到達確認に i18n の文言を陰性対照で使わない。** 描画する側を消しても<b>語彙は語彙として残る</b>。
  `data-testid` / className のように<b>描画コードにしか現れない</b>物で数える
- **数え方は `出現回数（ファイル数）` で書く**（窓ごとに単位が違って突き合わせが壊れた）

---

## 🔴 カウンター iPad 線を触るなら、先に協調台帳を読む（2026-09-20・大王の指示）

〔**2026-09-25〜 取りまとめは両項目とも [a78c3e]**（根の CLAUDE.md 裁定表 09-25 行）。以下は 09-20 当時の記録〕<br>
大王がこの線の取りまとめを **`顾客信息补全系统 [e9d6dd]`** に任せた（原文「你作为总指挥、总大脑
去协调所有应该做的事……**请不要产生冲突或者是覆盖任何的问题**」）。
台帳は **`docs/COUNTER-COORDINATION.md`** —— 誰がどの枝を持っているか・熱いファイル・
移行番号・<b>配布してよい条件</b>が 1 か所に在る。

- **宣言は台帳へ 1 行足して push**。窓口間の伝言は届かないことがあるので、口頭の約束は無効
- 🔴 **同じ関数の「意味」と「形」を同時に変えない** —— 2026-09-20 に実際に衝突した。
  別窓が段の順を入れ替え、当窓が同じ関数へ引数を足した。<b>どちらも正しい</b>ので、
  片方を採るともう片方が<b>テストが通ったまま静かに消える</b>
- 合流は「マーカーが消えた」で終わりにしない。**相手のテストが通るか**で確かめる

## 並行窓口の作法（2026-08-08 に二重作業と衝突を実際に起こして決めた）

大王は複数の Claude Code 窓口を同時に走らせる。同じ日に **5 便デプロイ・3 窓が同じ
ファイルを触る**ということが起きる。以下は**事故を起こしてから決めた**規則なので、
「面倒だから省く」と同じ事故が再現する。

### ① 直す前に「自分が直す」と宣言する — 二重作業の防止

2026-08-08、**打印窓と別窓が同じ 2 つのバグを同時刻に独立して直した**（`a3d8077` と
`e09057c`+`1e38f84`）。大王が両窓へ「要修」と伝え、両方が善意で着手したため。
どちらの落ち度でもないが、**衝突解決に 30 分**を使った。

- 査読で他窓のバグを見つけたら、**「直すのは誰か」を先に決めてから**手を動かす
- 見つけた側が直さないなら「当方は触りません」と**明示**する（黙って待つと両方が動く）
- 大王から「要修」と言われたら、**他窓にも同じ指示が行っている前提**で確認する

### ② ファイル単位で「いま誰が持っているか」を聞く

`SlipForm.tsx` は 3000 行あり、複数窓が別々の領域を同時に触れる。
**ファイル名だけで「重なる/重ならない」を判断しない** — 領域まで聞く。

> 実例: 打印窓は `isLocked === true` の枝、当方は `isLocked === false` のトグル配列。
> 同じファイルだが重ならず、`git` が自動で解けた。逆に**同じ関数を直すと必ず衝突する**。

### ③ 合流は 1 つの窓口に一本化する

各窓が `main` へ直接 push すると、誰も全体を把握できない。
**合流・デプロイは 1.0 だけ**が担当し、他窓は分支を push して PR を開き、連絡するだけ
（旧「最後まで動いている窓口が担当」は 2026-12-07 に廃止）。

### ③-a PR から本番までの流れ（2026-12-07〜）

1. `origin/main` から分支を切る → PR の base は**必ず `main`**（叠放 PR＝別の枝を base にした PR は禁止）
2. CI は GitHub の無料 runner で走る。必須チェックは 6 件、うち 1 件は 1.0 の合流門 `1.0-merge-gate`
3. A／A2 審査の PASS コメントは 1 行目を `## A 審査: PASS @ <head9>`（head sha の 9 桁）の形で書く
4. 合流は 1.0 が統合 PR 経由で行う（`main` は管理者にも保護が効く・force push 不可）
5. デプロイも 1.0 だけ。各窓は自分で合流・デプロイしない

### ③-b 合流の前に**4行だけ測る**（2026-08-16、同じ日に統括窓と実装窓が片方ずつ外した）

「本番はこうなっているはず」「あの枝はもう出したはず」は**記憶であって実測ではない**。
統括窓は**本番**を測らずに古い jar 名を配り、実装窓は**待機列**を測らずに
「後端の変更はゼロ」と言った。**片方だけ測ると、測った側の自信が測っていない側にまで及ぶ。**

```bash
# ① 本番で実際に動いている実体（SSM。git 側の推測より強い）
aws ssm send-command --instance-ids <infra.env:INSTANCE_ID> --document-name AWS-RunShellScript   --parameters 'commands=["readlink -f /opt/scrap-metal/app.jar"]'
curl -s https://app.recycle-navi.co.jp/ | grep -oE 'index-[^"]+\.js' | head -1
# ② 待機列の各枝: 本番に入っているか / 後端を触るか
for b in <branches>; do
  git merge-base --is-ancestor origin/$b <本番のcommit> && echo "在る" || echo "未デプロイ"
  git diff --name-only <本番のcommit>...origin/$b | grep -c "backend/"
done
```

②の後端カウントが 0 なら Vercel だけ、1 以上なら **EC2 への jar 配布も要る**。
ここを間違えると「出したつもりで後端だけ古い」または「もう直っているのに未修理と報告」になる。

⚠️ **①と②は対でしか意味を持たない。** `merge-base --is-ancestor` は「その枝が本番の commit に
入っているか」は答えるが、**本番で動いている実体がその commit から作られたか**は答えない
（同じ commit の jar が配られていない状態を見逃す）。逆に①だけでは待機列の中身が分からない。
**①だけ・②だけで済ませると、2026-08-16 に統括窓と実装窓が片方ずつ外したのと同じ形になる。**

⚠️ **出す前に `git log --oneline origin/main -1` で基点の鮮度を見る**（2026-08-16 の実例）。
main が 1 日に 5〜6 回動く日があり、**基点が古いまま出すと、他窓が直したばかりの修正を
静かに巻き戻す**ことがある（同じファイルの別の行なら 3-way merge が守ってくれるが、
**同じ行なら守ってくれない**）。合流側も、**両窓が同じファイルを触っていたら
「相手の修正が合流後も生きているか」を実物で確認**してから出すこと
（この日は `CustomerManagement.tsx` で 2 窓が重なり、片方の修正の生存を目視で確かめて出した）。

### ④ 分支名は**入れ子リポジトリ側**を見る

外側 `recycle-navi` の worktree 分支（`claude/*`）は**空のことがある**。
コードは入れ子の `scrap-metal-system` 側にある。
`git branch -r` で実物を確かめてから合流すること（2026-08-08 に 2 窓が同じ誤認をした）。

### ⑤ 本番の版は**その場で実測**する。人から聞いた数字は陳腐化している

| 情報源 | 答えられること | 答えられないこと |
|---|---|---|
| `readlink -f app.jar` | **いまの本番**（唯一の正） | 過去 |
| `.prev_release` | rollback の戻し先（**1世代・上書き**） | 履歴・回数 |
| `ls -t releases/*.jar` | 直近の履歴（**`KEEP_RELEASES=5` の窓**） | それ以前 |
| 前端バンドル名の変化 | **何かが出たこと** | **自分の変更が載ったか**（→ 実物を取って固有文字列を grep する） |
| `strings <jar>` \| grep | ASCII の文字列 | **日本語**（既定で非 ASCII 列を落とす。→ `grep -a` で生バイトを見る） |

> 実例: 売掛金窓は「自分が出した版＝本番」と思い込み **2世代古い rollback 先**を配った。
> 別窓は `.prev_release` を履歴として読み「今日は2回」と言った（**実際は5回**）。
> `strings | grep` で日本語の例外文言が 0 件になり「載っていない」と報告しかけた例もある
> （実際は載っていた。`grep -a` で1件ずつ確認できた）。
> **方向は違うが根は全部同じ** — その道具が何を答えられるのかを確かめずに読んだ。
>
> ✅ **0 件を見たら、まず手法の妥当性を先に取る。** 「前からある文言」で同じ検索を掛けて
> それが拾えるかを確かめる。拾えないなら道具の問題で、対象の問題ではない。

### ⑥ 出す前後に**第三者の窓口**へ実測を頼む

読む場所が違うと片方だけが取りこぼす。出す前 = 版・flyway・health、
出した後 = それに加えて**前端ハッシュの変化**と定番4連査。
> **前端ハッシュを出す前に控えておく**こと。後端だけ出て前端が出ていない事故
> （8/7）は health だけ見ていると気づけない。

### ⑦ 判断を JSX に直書きしない — 描画テストの守備範囲はまだ狭い
> 2026-08-15 に jsdom+@testing-library を導入(大王裁定)。ただし守衛が居るのは
> PlateCard/ClassNumPad の2ファイルだけ — それ以外のページ群は依然として裸なので、
> この規則(判断は純関数へ出す)は引き続き有効。新しい描画守衛は
> **変異テストで「壊せば赤」を確認してから**数えること。

2026-08-08 の 2 件（作廃の集金指示 / 印刷済のロック外れ）は**どちらも
「条件が JSX の中にあり、テストで守れなかった」**ことが原因。
純関数へ出して vitest で固定する。既存の置き場: `utils/slipItemManual.ts` /
`slipTabState.ts` / `slipExit.ts` / `slipNoteRow.ts` / `cashLedgerRow.ts` /
`slipActionOptions.ts`。

> **回帰テストは「バグを戻すと落ちる」ことまで確かめる。** 落ちない断言は飾り。

### ⑧ 「見ていない」を、見たと言わない — 未検証の範囲を申告する

**今日いちばん効いたのはこれ。** 打印窓が「印刷済・作廃の顔は実機で見ていない」と
申告し続け、売掛金窓が**その申告を欠陥の在り処として読んで**そこを狙って査読し、
critical（印刷済のロック外れ）を捕まえた。

逆に、打印窓は「暗色も見た」と報告したが、`.slip-paper` の地色が Tailwind の
`dark:bg-gray-800` に詳細度で負けて**出ていないことに気づいていなかった**。
**「見た」と「見えていた」は別。**

- 目視できていない状態を**列挙して渡す**（隠すと、そこが最後まで誰にも検証されない）
- **コード読解の所見と目視の所見を区別して書く**（「コードではこうなるはず」と
  「実際にこう見えた」は証拠の強さが違う）
- ログイン壁などで見られないときは、**認証の外側に使い捨てルートを一時的に足して
  本物のコンポーネントを偽データで描く**。パスワード入力もトークン偽造も要らない。
  終わったら削除して `grep` で残骸ゼロを確認する
- **他窓の「見ていない」を読んだら、そこを優先して査読する**

### ⑨ 道具の改善は、外层 worktree には**自動では届かない**

2026-08-11 に実測した外层の状況:

```
外层 main                                    cd97380
claude/accounts-receivable-window-d21fed     main より 16 遅れ
claude/aug-7-bug-fixes-bf3964                21 遅れ
claude/slip-entry-page-testing-fb05aa        23 遅れ
claude/vba-daily-email-send-895b2a           20 遅れ
```

**外层 worktree は自分の分支の HEAD を見る**ので、`.claude/` 配下の道具
（`launch.json` / `agents/` / `commands/` / `scenarios/`）を main に入れても、
worktree で作業している窓口には**存在しないのと同じ**。

[[nested-repo-branch-invisible]]（外层分支は空殻）の裏返し —
**空殻だからこそ、主分支の改善も入ってこない**。

**作法**: worktree で道具を使う前に、main から明示的に取る。

```bash
git checkout origin/main -- .claude/agents .claude/commands .claude/scenarios
```

⚠️ **`launch.json` だけは上書きしないこと。** 実測すると、各窓口は
**自分の環境に合わせて意図的に別物へ書き換えていた**:

| 窓口 | 中身 |
|---|---|
| 7個bug修改 | **後端(8080, JWT_SECRET付き) + 前端**。自分の入れ子 worktree を絶対パスで指す |
| 配色/伝票入力テスト | scratchpad の**シミュレーション環境**をポート 5191 で |
| 売掛金 | main と同一 |

つまり `launch.json` は**事実上「窓口ごとの作業環境設定」**であって共有設定ではない。
**「みんな同じ物を欲しがっている」と決めつけて main の版を配ると、2つの窓口の環境が壊れる。**
（差分を見ずに「重複した修正だ」と判断しかけた — 開いて中身を読んだら別物だった）

### ⑩ 大王への確認は**問答（AskUserQuestion）**で聞く — 全窓口共通（大王指示 2026-08-16）

大王の確認・裁定が要るとき（業務判断の分岐 / タスクを実行してよいか / 複数案の選択 /
不可逆操作の放行）は、**長文で聞かず AskUserQuestion の選択式で出す**。
長文の方案は「看不明白」で止まる。選択式は秒で答えが返る — 8/15 に bug 窓が
4 連問で 4 裁定を一度に取ったのを見て、大王が全窓口の規矩に格上げした。

- 選択肢は**業務の損得に翻訳**する（手本:「資料を直す=1手で5箇所 / 程式を直す=5箇所を個別に」）
- 推奨があれば先頭に置いて「（推荐）」を付ける
- 純粋な報告（完了・発見の共有）は普通の文章でよい — 問答は「決めてもらう」ときだけ

2026-08-08、大王が何年も使ってきた実物の Excel 出納帳を見せて言った:
「这才应该是出纳账原来的样子啊…一目了然就知道这单是谁，收了啥」。
**摘要を丸ごと落としていた** — 表には「誰」しか無く、「何を」を見るには行ごとに
モーダルを開く必要があった。1日50〜90行なら50〜90回。

| 決めごと | 中身 | 理由 |
|---|---|---|
| **摘要** | 顧客名 + 品目名（「、」結合）+ 「仕入」。折り返し可（行高可変） | 一行で「誰から何を買ったか」が読めるのが帳簿の要点 |
| **呼び名** | 顧客名→**摘　要** / 金額→**貸方金額** / 現金累計→**差引残高** | 大王の帳簿の呼び名に合わせる |
| **差引残高** | **現金の行だけ・負数・日ごとにリセット**（2026-10-30 裁定 179 で「全支払方法を混ぜる」から改定。月結・振込の行と時刻以外の並び／検索中は「—」） | 「客に金を渡した＝会社から出た」。符号は記入の癖ではなく事実。時刻順の端の現金行が式の「− 現金伝票」と一致する |
| **借方金額** | 画面には出さない（CSV には持つ） | 仕入では構造的に常に空。画面は狭い／Excel は列がずれないほうが大事 |
| **未払の区別** | 支払列に 現金 / 月結・済 / 月結・一部 / 月結・未払 / 取消 / **債務なし** | 大王「万一有没付清的，在业务上你也要能分的清」 |
| **表頭の警告** | 「未払 N件 ¥X」を**有るときだけ**。買掛金への導線つき | 常時「0件」と書くと、有る日の重さが伝わらない |

> ⚠️ **`payableStatus` の null と 'PAID' は意味が違う。** null は「そもそも債務が
> 立っていない」（現金、または**顧客未登録で計上できなかった**）、'PAID' は
> 「立った債務を払い終えた」。月結なのに null の行は**幽霊債権の signal** なので
> 「済」と混ぜてはいけない — 混ぜると事故の行ほど正常に見える。画面では赤の「債務なし」。

> ⚠️ **未払の残額は `amount − paid_amount` を足す。** 伝票金額で数えると一部払いが
> 満額で数えられ、実際より多く見える（実測: 38,200 が 48,200 になる）。

> ⚠️ **行レンダラは `LedgerRow` 1つだけ。** 以前は期間表示と単日でほぼ同じ JSX が
> 2つ並び、日付列の有無しか違わないのに全セルが二重だった。この画面には描画テストが
> 無いので「片方だけ直す」を機械で検出できない。**列を触るなら1箇所を触ること。**
> 判断（摘要の組み立て・未払の見分け）は `utils/cashLedgerRow.ts` の純関数が持ち、
> JSX は並べるだけ。見出しの文言も `ledgerColLabel()` 経由で列定義から取る
> （手書きとの二重定義で、改名したとき定義だけ変わって画面が旧名のままだった）。

> ⚠️ **見出しの日付は全画面表示の生命線。** 単日モードは行の時刻が HH:mm しか無く、
> 日付は上部の日付ピッカーにしかない。全画面にするとそこが丸ごと隠れるので、
> `formatLedgerTitle()` が無いと画面のどこにも日付が無くなる。曜日は**自前配列** —
> `toLocaleDateString('ja-JP',{weekday:'short'})` は Node の ICU 版で `(金)` と `金` が揺れる。

> ⚠️ **出納帳CSV と税理士CSV は別物。** 出納帳は `utils/cashLedgerCsv.ts`
> （BOM + CRLF + RFC4180 引用 = 前端の流儀）。税理士は後端 `CsvUtil`
> （BOM + LF + 引用符なし）で実物をバイト単位に再現し、ゴールデンサンプル回帰が
> 1バイトの変化も許さない。**混ぜると税理士向けの回帰が落ちる。**
> なお後端が返す `confirmedAt` は ISO + マイクロ秒なので、CSV では
> `formatCsvDateTime()` で「日付 時刻」へ均す（そのままだと Excel が文字列扱いする）。

### ⑪ Codex と組むときの作法（2026-09-06、直結を実測して決めた）

Claude Code と Codex は 2026-09-06 から**大王を介さず直接**やり取りできる（実測記録と落とし穴は
`docs/RUNBOOK-claude-codex-collaboration-2026-09-06.md`）。Claude→Codex は公式プラグイン
`codex@openai-codex`（`/codex:review` 読み取り専用査読・`/codex:rescue` 委任・`/codex:transfer` 会話の引継ぎ）、
Codex→Claude は `claude mcp serve` 経由の SendMessage（生きている Claude 窓へ直接届く）。
**通ったからこそ**、以下を守らないと 8/8 の二重修正が窓の数だけ増える。

- **1 タスク = 1 実行者 = 1 worktree。** 相手に振った仕事は別 worktree で。同じファイルを両側で触らない
- **査読は読み取り専用**（`/codex:review` `/codex:adversarial-review`）。査読側はコードを直さない。直すのは実行者
- **「査読→修正」は 1 件につき 2 往復まで。** 3 回目は大王へ
- **Flyway の番号は main へ合流する瞬間に決まる（規則 A・大王裁定 2026-09-25）。** 枝の番号は仮番号で、Codex 側も予約・登録はしない。合流と配布は従来どおり 1 窓に一本化（③）
- **相手に「自分が拒否された操作」を代行させない**（権限のロンダリング）。拒否されたら大王へ報告する
- **窓口間メッセージ（SendMessage・交接ファイル）には必ず書く**: タスク／分支／worktree パス／push 済みか／まだ見ていない範囲（⑧）
- 入れ子リポジトリ根の `.codex/config.toml` に**全局 `~/.codex/config.toml` と同名で伝送方式が違う MCP 条目を書かない**
  （context7 の url/stdio 衝突で、このリポジトリ内では Codex が丸ごと起動できなくなっていた。9/6 に削除）
- スクリプトから `codex exec` を呼ぶときは **stdin を閉じる（`</dev/null`）**。開いたままだと "Reading additional input from stdin..." で永久に待つ


## 約束事

- 金額: 日本円(¥)、税込表示
- 重量: kg(小数1桁)
- タイムゾーン: Asia/Tokyo
- 伝票番号: 連番(欠番なし)。起点は正式運用のリセットで決める — `scripts/reset-for-golive.sh` の開始番号と `app.slip.no-floor` を同値にする。38850 は Excel 時代の既定で、コードからは撤去済み
- 車両番号: 0〜9999の数字、顧客識別キー
- 分類番号: 1〜3桁（国土交通省ルール）
  - 1桁目: 数字のみ(0-9, 車種区分)
  - 2・3桁目: 数字 or 指定英字(A,C,F,H,K,L,M,P,X,Y)
  - 例: 300, 30A, 3C7, 5FH, 3AA
- 全角→半角自動変換: 全数字入力フィールドで `toHalfWidthNum()` を適用（将来の新機能でも必須）



## 詳細文書（必要なときだけ読む。ここへ写し戻さないこと）

- **skills/** `SKILL-backend-api.md`（API 一覧・Service・認証）/ `SKILL-frontend.md`（ルート・組件・Store・Utils・Hook・CSS）/
  `SKILL-database.md`（Entity・関係図・移行表・Mapper）/ `SKILL-testing.md` / `SKILL-deployment.md`（SSM・RDS・Vercel・デプロイの門）/ `SKILL-app.md`
- **.claude/rules/**（該当ファイルを読むと自動で入る）: `frontend.md`（`frontend/src/**`・レスポンシブ含む）/
  `migrations.md`（`db/migration/**`）/ `vba.md`（`excel/vba/**`）/ `id-document.md`（身分証写し・スキャナ代理）
- **docs/** `RELEASES.md`（配布記録）/ `DESIGN-color-system.md`（配色宪法）/ `DESIGN-cash-page-redesign.md` /
  `DESIGN-customer-id-document-2026-09-03.md` / `RUNBOOK-scanner-agent-setup.md` / `RESET-TABLE-LIST.md` /
  `DECISIONS-pending-2026-09-05.md` / `requirements/`（系统要件定义书 11 章）
- 部署 `DEPLOY.md` ／ 決定日誌は仓库根の `PROJECT-JOURNAL.md` ／ 仓库根 `CLAUDE.md`（全体の規則・已知的坑・並行窓口の要点）

V128（#430）は 2026-09-29 の main 合流で番号・内容とも確定（規則A）。本番へ適用した後は一字も変えない。本番は 2026-09-30 の引継ぎ時 SSM 只読で V128 を実測、後端 df848726。本候補 V130/V131 は未配布。配布前には再実測し、規則Aで番号を確定する。
