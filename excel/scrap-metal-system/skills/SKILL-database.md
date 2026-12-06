# SKILL: Database (PostgreSQL 15 + MyBatis Plus 3.5.12)

> ## ⚠️ 最重要: `slip_items.category` はスナップショット列 (V12 / F4)
>
> `slip_items.category` は**明細を insert した時点のカテゴリを凍らせた列**であり、外部キーでも
> 導出列でもない。`SlipItemMapper` の集計3種(カテゴリ日別集計 / カテゴリ別構成 / 品目ランキングの
> カテゴリラベル)は**この列だけを読む**。
>
> **生きた `products` への JOIN(`COALESCE(p.category,'その他')` など)に戻してはならない** —
> 品目を改名した瞬間に過去の集計が別カテゴリへ飛ぶ、これが V12 で直したバグそのもの。
> 凍結前の旧行は `category IS NULL` なので SQL 側は必ず `COALESCE(si.category,'未分類')` で受け止め、
> 行を捨てない。`product_categories` への LEFT JOIN は**色(表示属性)を引くためだけ**に使い、
> 消えた分類でも行を落とさないこと。
>
> ガード: `MapperSqlScopeTest` の V12 系ケース(「products に結合しない」「改名で構成比を狂わせない」
> 「消えた分類でも行を落とさない」)。書き込み側は `SlipService.calculateAndBuildItem()`（計算は `SlipLineCalculator.compute()`）。

## Entity Summary (60 entities; DB全体では97テーブル)

> F6(V16)で WeighingCard / WeighingCardLine / SettlementBatch の 3 Entity は**削除**(テーブルごと DROP)。
> V14 の `vba_channel_heartbeat` は Entity 非対応(VbaChannelHeartbeatMapper の直接 SQL のみ)。
> ⚠️ V44〜V59・V63(官网公開価格・価格中心・Excel緊急モード等)で新設した約40テーブルは**大半が Entity 非対応**
> — `ControlledProductMapper`/`SalesRecordMapper`/`OperatorFootprintMapper`/`OperatorStatsMapper`/
> `LedgerAnalyticsMapper` 等、直書き SQL の Mapper のみで読み書きする(詳細は末尾の「Mapper Custom SQL」)。
> **Entity が無い = テーブルが無い、ではない**(2026-08-31 静的集計: Entity 60 / Mapper 67 / テーブル 97)。

### Core Business Entities

| Entity | @TableName | Key Fields | 说明 |
|--------|-----------|------------|------|
| Slip | `slips` | id, slipNo, transactionDate, customerId, customerName, plateNo, region, plateRegion/Class/Kana, operatorName, remarks, totalNetWeight, totalAmount, taxAmount, slipType, status, paymentType, paymentMethod(V7: CASH/MONTHLY/TRANSFER), printedAt, ledgerConfirmedAt, cancelledAt/By/Reason, createdAt(V9) | 伝票(items via @TableField(exist=false)) |
| SlipItem | `slip_items` | id, slipId, lineNo, productId, productName, grossWeight, emptyWeight, dustRate, dustDeduction, weightDeduction, netWeight, unitPrice, amount, **category(V12: 記録時スナップショット)** | 伝票明細 |
| Customer | `customers` | id, region, plateNo, plateRegion/Class/Kana, name, nameKana, features, pinyin, pinyinInitial, tags(TEXT[]), photo(TEXT/base64), totalTransactions, totalAmount, paymentTerms, creditLimit, creditRating, invoiceRegistration, qualityRequirements, defaultPaymentMethod/closingDay/paymentDay(V7), merged_into_customer_id/merged_at(V11) | 顧客 |
| Product | `products` | id, name(UNIQUE), unitPrice, category, categoryId, dustRate, sortOrder, priceDirection, isActive, unit, marketMetalType, recoveryRate, processingFee, updatedAt, auto_created/created_from_slip_no(V11), created_at(V12) | 商品 |

### Supporting Entities

| Entity | @TableName | Key Fields | 关系 |
|--------|-----------|------------|------|
| Operator | `operators` | id, name, loginCode(V2, UNIQUE), passwordHash, role(ADMIN/OPERATOR), active, mustChangePassword, lastLoginAt, createdAt(V50) | 独立。⚠️ **FIELD_OPERATOR は V16 で退役** — 該当行(op4/op5/op6)は `active=FALSE` にして**行は監査用に温存**(削除しない)。`active` はログイン可否と入力者公開列表の表示可否を兼ねる |
| OperatorProfile | `operator_profiles` | operatorId(PK), postalCode, address, phone, email, birthDate, hiredOn, retiredOn, jobTitle, department, idDocumentType/No, 緊急連絡先系 | Operator 1:1(V50)。**operators に列を足さず別表** — `CurrentActorService` が毎リクエスト `selectById()` するため、写真等の重い列を混ぜない設計 |
| ProductCategory | `product_categories` | id, name, sortOrder, color | Product.categoryId FK |
| PriceHistory | `price_history` | id, productId, oldPrice, newPrice, changeReason, changedBy, createdAt | Product FK(CASCADE) |
| FavoriteProduct | `favorite_products` | id, operatorId, productId | Operator+Product |
| CustomerEvent | `customer_events` | id, customerId, eventType, content, createdAt | Customer FK(CASCADE) |
| CustomerBillingRule | `customer_billing_rules` | id, customerId, conditionType, conditionOperator, conditionValue, actionDescription, priority, isActive | Customer FK(CASCADE) |
| SlipAuditLog | `slip_audit_logs` | id, slipId, action, operatorName, detail, createdAt | Slip FK |
| CommonRemark | `common_remarks` | id, text, sortOrder | 独立 |
| CompanySettings | `company_settings` | id, key, value | 独立(key-value) |

### Cash Management

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| CashLedgerEntry | `cash_ledger_entries` | id, slipId, entryDate, customerName, amount, balance, operatorName, paymentMethod(V7) | Slip FK(CASCADE) |
| CashExpense | `cash_expenses` | id, categoryId, amount, description, expenseDate, accountId/classifiedAt/classifiedBy(V11) | ExpenseCategory + ExpenseAccount FK |
| ExpenseCategory | `expense_categories` | id, name, sortOrder | 独立 |
| CashDeposit | `cash_deposits` | id, amount, depositDate, bankName, operatorName | 独立 |
| DailyCashCount | `daily_cash_counts` | id, countDate, denomination data, totalAmount | 独立 |
| CashAuditLog | `cash_audit_log` | id, entityType(DEPOSIT/EXPENSE), entityId, action(DELETE), entryDate, amount, detail(削除行スナップショット), operatorName, createdAt | 独立(V22。入金/経費の削除監査。削除と同一トランザクションで書く) |

### Inventory

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| InventorySnapshot | `inventory_snapshots` | id, snapshotDate, notes | 1:N items |
| InventorySnapshotItem | `inventory_snapshot_items` | id, snapshotId, productName, weight, unitPrice, amount | FK |
| InventoryTransaction | `inventory_transactions` | id, productName, transactionType, weight, date | 独立 |
| OutboundShipment | `outbound_shipments` | id, shipmentDate, destination, totalWeight, totalAmount | 1:N items |
| OutboundShipmentItem | `outbound_shipment_items` | id, shipmentId, productName, weight, unitPrice, amount | FK |

### Shipment (出荷管理)

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| Shipment | `shipments` | id, shipmentNo, customerId, customerName, shipmentDate, status, totalWeight, totalAmount | 1:N items |
| ShipmentItem | `shipment_items` | id, shipmentId, productName, weight, unitPrice, amount | FK |
| ShipmentAdjustment | `shipment_adjustments` | id, shipmentId, adjustmentType, amount | FK |
| ShipmentPhoto | `shipment_photos` | id, shipmentId, photoData, takenAt | FK |

### Invoice & Payment

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| Invoice | `invoices` | id, invoiceNo, customerId, customerName, status, notes | Customer FK(CASCADE) |
| Payment | `payments` | id, customerId, amount, paymentDate, paymentMethod | Customer FK |
| PaymentAllocation | `payment_allocations` | id, paymentId, shipmentId, allocatedAmount, kind（V210: PAYMENT＝通帳の入金を充てた分／FEE＝少なく入った差額を振込手数料として締めた分・入金の側の合計には数えない） | FK |

### Payables (F1 買掛金, V7)

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| PurchasePayable | `purchase_payables` | id, slipId, customerId, customerName, dueDate, amount, paidAmount, status | Slip/Customer |
| PurchasePayment | `purchase_payments` | id, customerId, customerName, paymentDate, method, bankName, amount, note, operatorName, status | Customer |
| PurchasePaymentAllocation | `purchase_payment_allocations` | id, paymentId, payableId, amount | FK |
| CustomerPrepaidBalance | `customer_prepaid_balances` | customerId(PK), balance, updatedAt | Customer |

### Tax Report (F2 税理士報告, V8)

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| MonthlyTaxReport | `monthly_tax_reports` | id, yearMonth, version, status, generatedAt, sentAt, operatorName, correctionReason, checkResultJson, sourceSnapshotHash | 1:N files |
| MonthlyTaxReportFile | `monthly_tax_report_files` | id, reportId, fileType, fileName, content | FK |

### Price & Market

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| MarketPrice | `market_prices` | id, metalType, price, source, priceDate | 独立 |
| CompetitorPrice | `competitor_prices` | id, competitorName, productName, price, priceDate, +V64: prefecture/taxBasis/priceForm/sourceUpdatedAt/unit/normalizedPrice | 独立 |
| CompetitorProductMapping | `competitor_product_mappings` | id, competitorCode, competitorProductName, ourProductId(nullable), confirmationStatus(CONFIRMED/UNCONFIRMED/NOT_APPLICABLE), confirmedBy/At, note | Product FK(nullable、V64建表/V65でオーナー確定分を反映) |
| CompetitorDailyReportLog | `competitor_daily_report_log` | id, reportDate, signature(しきい値超過品目を連結した文字列), gapCount, createdAt | 独立(V66。日報の防重複 — 顔ぶれが変わった日にだけ送る) |
| CopperPrice | `copper_prices` | id, price, priceDate, source | 独立(JX Metal scraping) |
| PriceAlert | `price_alerts` | id, productId, alertType, threshold, isActive | 独立 |
| PriceAlertConfig | `price_alert_configs` | id, productId, alertEnabled, thresholdPercent | 独立 |

### 印刷スナップショット (V10 で追加。F6/V16 後も通常伝票印刷用に保留)

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| SlipPrintSnapshot | `slip_print_snapshots` | id, slipId, slipNo, snapshotJson(SlipPrintDTO), companySettingsJson, **version**(伝票ごとに増分) / **UNIQUE(slip_id, version)** |
| PrintLog | `print_logs` | id, slipId, slipNo, snapshotId, printType(FIRST/REPRINT), result(SUCCESS/FAILED/MANUAL_FAILED), errorMessage |
| PrintTask | `print_tasks` | id, slipId, slipNo, status(FAILED/COMPLETED/CLOSED), failureReason, closedReason — 1伝票につき未処理タスクは1件 |

> ⚠️ **現場計量(F3)は F6/V16 で撤去**: `weighing_cards` / `weighing_card_lines` / `settlement_batches` の
> 3 テーブルを DROP、`slips.settlement_batch_id` と `print_tasks.settlement_batch_id` の 2 列も削除
> (本番 0 行を 2026-07-31 の本番コピーで検証済み)。対応する Entity / Mapper / Service / DTO も削除済み。

### Master Data Governance (F4 主データガバナンス, V11/V12)

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| ExpenseAccount | `expense_accounts` | id, **code(UNIQUE)**(V01/K01…), majorCategory(10大分類), name, sortOrder, isActive, **isFallback**(判断保留の受け皿) |
| ExpenseAccountAlias | `expense_account_aliases` | id, alias(元の表記), **normalizedAlias(UNIQUE)**(NFKC→空白除去→長音統一→ASCII小文字化→末尾「代」「料」反復除去), accountId, source(SEED/MANUAL) — 照合は**完全一致のみ** |
| CustomerMerge | `customer_merges` | id, sourceCustomerId, targetCustomerId, sourceSnapshotJson(統合時点の source 行全体), movedCountsJson(テーブル別付け替え件数), operatorName, **reason(必須)** |
| CustomerFormerIdentity | `customer_former_identities` | id, customerId(統合先), formerName, formerPlateNo, formerRegion, sourceCustomerId — 統合後も「旧: ○○」で引ける本体 |

### Sync Health (F5 同期健全性, V13/V14)

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| SyncHealthSnapshot | `sync_health_snapshots` | id, **businessDate(UNIQUE)**, generatedAt, slipNoMin/slipNoMax, **scanFrom/scanTo**(実走査窓 = 前日高水位+1 〜 当日最大), scanSkipped(true なら gapCount=0 は無意味), gapCount, gapNumbers(カンマ区切り最大200件), vbaSyncedCount, webCreatedCount, vbaErrorCount, lastVbaSyncAt, staleMinutes(表示専用), syncLagMinutes(判定用), status(OK/WARN/ALERT), notes + **V14: notified_at / notified_status(通知重複抑止)** |
| (Entity なし) | `vba_channel_heartbeat` | **V14**: VBA 読み取り経路の生存ハートビート(単一行に上書き)。VbaChannelHeartbeatMapper の直接 SQL のみ |

V14 は既存テーブルにも追記: `vba_sync_logs` に **gap_detected_count / gap_detected_numbers**(push 時点欠番検出)。

### Misc

| Entity | @TableName | Key Fields |
|--------|-----------|------------|
| SlipNoReservation | `slip_no_reservations` | slipNo(PK), reservedAt | 独立(伝票番号予約) |
| VbaSyncLog | `vba_sync_logs` | id, slipNo, slipId, status, source, updateIfExists, message, requestSummary, responseSummary | 独立(VBA同期監査) |
| CollectionLog | `collection_logs` | id, fields... | 独立 |
| NotificationSettings | `notification_settings` | id, emailEnabled, emailTo, smtpHost, smtpPort, smtpUsername, smtpPassword, smtpSslEnabled, lineEnabled, lineBotToken, lineGroupId, **slackEnabled, slackWebhookUrl**(V34), autoNotifyOnCreate, updatedAt | 独立(**シングルトン行** — key-value ではない。1行制約は UNIQUE ではなくサービス層の規約) |
| SlipDraft | `slip_drafts` | id, operatorId/Name, plateNo, customerName, itemCount, totalAmount, payloadJson(検証しない生DTO), version(楽観ロック) | 独立(V18。サーバ側の伝票下書き。端末を変えても続きが書ける) |
| PinPolicy | `pin_policy` | id(=1固定・単一行), protectedPaths(TEXT[]), idleLockSeconds(既定180・30〜3600), pinMaxAgeDays(既定10・1〜365), pausedUntil(V52追加), updatedAt/By | 独立・シングルトン(V51/V52)。role=「誰が見てよいか」/ PIN=「いま本人がそこに居るか」で役割が直交 |
| OperatorCapability | `operator_capabilities` | id, **loginCode**(鍵はidではなくlogin_code、UNIQUE with capability), capability, grantedAt/By, revokedAt, note | 独立(V44。権限付与履歴。⚠️物理削除の可否判定は `revoked_at` で絞らず全件を痕跡として数える — 絞ると撤回済み権限が別人に継承され得る) |

## Entity Relationships

```
Slip 1 ──── N SlipItem         (slipId FK, ON DELETE CASCADE)
Slip N ──── 1 Customer         (by name/plateNo, NOT FK - 冗余快照)
SlipItem N ──── 1 Product      (by productName, NOT FK - 交易时快照)
Customer 1 ──── N CustomerEvent     (customer_id FK, CASCADE)
Customer 1 ──── N CustomerBillingRule (customer_id FK, CASCADE)
Customer 1 ──── N Invoice           (customer_id FK, CASCADE)
Product N ──── 1 ProductCategory    (category_id)
Product 1 ──── N PriceHistory       (product_id FK, CASCADE)
CashLedgerEntry N ──── 1 Slip       (slip_id FK, CASCADE)
CashExpense N ──── 1 ExpenseCategory (category_id FK)
InventorySnapshot 1 ──── N InventorySnapshotItem
OutboundShipment 1 ──── N OutboundShipmentItem
Shipment 1 ──── N ShipmentItem
Slip 1 ──── 1 PurchasePayable       (slip_id, MONTHLY/TRANSFER 伝票のみ生成)
PurchasePayment 1 ──── N PurchasePaymentAllocation (payment_id FK)
PurchasePayable 1 ──── N PurchasePaymentAllocation (payable_id FK)
Customer 1 ──── 1 CustomerPrepaidBalance (customer_id PK)
MonthlyTaxReport 1 ──── N MonthlyTaxReportFile (report_id FK)

-- 印刷スナップショット (V10。F6/V16 後も保留)
Slip 1 ──── N SlipPrintSnapshot             (slip_id + version UNIQUE)
Slip 1 ──── N PrintLog                      (slip_id; snapshot_id で版も辿れる)
Slip 1 ──── N PrintTask                     (slip_id; 未処理は1伝票1件)
-- ※ 現場計量3テーブル(weighing_cards/weighing_card_lines/settlement_batches)は V16 で DROP 済み

-- F4 主データガバナンス (V11/V12)
ExpenseAccount 1 ──── N ExpenseAccountAlias (account_id)
CashExpense N ──── 1 ExpenseAccount         (account_id; description/category_name の原文は不変)
Customer(source) ──── Customer(target)      (customers.merged_into_customer_id, 統合の消込)
CustomerMerge N ──── 1 Customer×2           (source_customer_id / target_customer_id, 監査)
Customer 1 ──── N CustomerFormerIdentity    (customer_id = 統合先; 旧名・旧車号)
SlipItem.category                            (V12: 記録時スナップショット列。products への JOIN ではない)

-- F5 同期健全性 (V13)
SyncHealthSnapshot (独立, business_date UNIQUE)

-- 操作員拡張・PIN 関卡 (V44/V49-V52)
Operator 1 ──── 1 OperatorProfile            (operator_id PK, V50。人事档案は別表)
OperatorCapability                            (独立, login_code がキー。V44)
PinPolicy                                     (独立・シングルトン, V51/V52)

-- 競合価格の比較可能性 (V64/V65/V66)
CompetitorProductMapping N ──── 1 Product    (our_product_id FK, nullable)
CompetitorDailyReportLog                      (独立、日報の防重複)

-- サーバ側下書き・監査 (V18/V22)
SlipDraft                                     (独立、operator 単位の伝票下書き)
CashAuditLog                                  (独立、入金/経費の削除監査)

-- 顧客の身分証写し (V74〜V76。Entity なし — CustomerIdDocumentService / CustomerIdScanJobService が JdbcTemplate 直書き)
customer_id_documents / customer_id_scan_jobs / customer_id_document_audit(+VIEW・V145 で THUMB_VIEW と slip_ids BIGINT[]：取引履歴の小図は 1 頁 1 行で対象は伝票) / scanner_agent_heartbeat(単一行)
  ── 画像 BYTEA は ADMIN 端点だけが出庫、閲覧は監査を先に書いてから取る。V14 vba_channel_heartbeat も同じく Entity なし
-- 伝票の写真 (V73) slip_photos ── SlipPhotoController、削除は ADMIN
-- 売掛金 (F8/V26) Payment N ──── 1 Customer / Invoice(payments に取消列は V26)、Customer に売掛の締日/入金日(仕入側とは別列)、shipments.tax_rate

-- 官网公開価格・価格センター (V44〜V59, V63。約40テーブル、ほぼ Entity 非対応)
(Entity なし)                                 website_price_center_* / product_price_relations /
                                               excel_import_batch* / price_publish_outbox 等
                                               ── 詳細は各移行ファイル本文と Mapper 直書き SQL を参照
```

**Important**: Slip->Customer and SlipItem->Product are NOT foreign keys. They store snapshot values at transaction time.
V12 以降は `slip_items.category` も同じ思想の**スナップショット列**であり、集計は必ずこの列を読む（冒頭の警告を参照）。
V42 の `slips.customer_category`(顧客区分の控え)も同じ思想 — 顧客マスタを後から直しても過去の伝票は動かさない。

## Key Indexes (from schema.sql)

```sql
-- customers
idx_customer_plate(plate_no), idx_customer_name(name), idx_customer_region(region)
idx_customer_pinyin(pinyin), idx_customer_pinyin_initial(pinyin_initial)
idx_customer_last_tx(last_transaction_at), idx_customer_created(created_at)
-- name_trgm GIN index for trigram search (if pg_trgm extension enabled)

-- products
idx_product_name(name), idx_product_category(category)

-- slips
idx_slip_no(slip_no), idx_slip_date(transaction_date), idx_slip_customer(customer_name)

-- invoices
idx_invoice_no(invoice_no), idx_invoice_customer(customer_id), idx_invoice_status(status)

-- customer_billing_rules
idx_billing_rule_customer(customer_id)

-- purchase_payables (V7)
idx_payable_status(status), idx_payable_customer(customer_id), idx_payable_due(due_date)

-- purchase_payments / purchase_payment_allocations (V7)
idx_ppayment_customer(customer_id), idx_ppayment_date(payment_date)
idx_ppa_payment(payment_id), idx_ppa_payable(payable_id)

-- monthly_tax_reports / monthly_tax_report_files (V8)
idx_tax_report_month(year_month), idx_tax_report_file_report(report_id)

-- 印刷スナップショット (V10。計量カード/精算系の索引は V16 のテーブル DROP と共に消滅)
idx_snapshot_slip(slip_id), uk_snapshot_slip_version(slip_id, version)
idx_plog_slip(slip_id), idx_ptask_status(status), idx_ptask_slip(slip_id)

-- 主データガバナンス (V11/V12)
idx_product_auto_created(auto_created)
idx_expacct_major(major_category, sort_order), uk_expense_account_code(code)
idx_expalias_account(account_id), uk_expense_alias_norm(normalized_alias)
idx_cashexp_account(account_id)
idx_customers_merged_into(merged_into_customer_id)
idx_cmerge_target(target_customer_id), idx_cmerge_source(source_customer_id)
idx_cfi_customer(customer_id), idx_cfi_name(former_name), idx_cfi_plate(former_plate_no)
idx_slipitem_category(category)

-- 同期健全性 (V13/V14)
uk_sync_health_business_date(business_date)            -- 専用の business_date 索引は作らない(重複)
idx_vba_sync_logs_status_created_at(status, created_at) -- findErrorStats が実際に使う形
-- ⚠️ V13 は意図的に索引を増やしていない: status 単独索引も slips(slip_no) の3本目も
--    欠番検査を速くせず、VBA同期の INSERT を毎回遅くするだけ
-- V14: vba_channel_heartbeat は単一行テーブル(索引不要)
```

## TypeHandler

### StringArrayTypeHandler
- Maps PostgreSQL `TEXT[]` <-> Java `String[]`
- Used by: `Customer.tags` field
- Registration: `@TableField(typeHandler = StringArrayTypeHandler.class)`

## Mapper Custom SQL

> 現存 Mapper は **67** 個(`backend/.../mapper/`)。うち 60 個は上記 Entity と一対一、残り **7 個は Entity 非対応**の
> 集計・監査専用 Mapper: `ControlledProductMapper` / `LedgerAnalyticsMapper` / `OperatorFootprintMapper`
> (V50 物理削除門の痕跡集計) / `OperatorStatsMapper` / `SalesRecordMapper`(F8-B4 売鉄記録) /
> `SyncHealthMapper`(F5、下記) / `VbaChannelHeartbeatMapper`(V14、下記)。

### SlipMapper
```java
@Select("SELECT nextval('slip_no_seq')")
Integer nextSlipNo();

@Select("SELECT last_value FROM slip_no_seq")
Integer currentSlipNo();

// search with dynamic conditions, date range, pagination
// selectList/selectPage with LambdaQueryWrapper
```

### SlipItemMapper （⚠️ V12 スナップショット口径）
```java
// 集計3種はいずれも slip_items.category だけを読む。products への JOIN は禁止。
@Select("SELECT COALESCE(si.category, '未分類') as category_name, ... " +
        "LEFT JOIN product_categories pc ON pc.name = COALESCE(si.category, '未分類') " +  // 色を引くためだけ
        "GROUP BY COALESCE(si.category, '未分類') ...")
// 1) カテゴリ日別集計(銅価連動) — PURCHASE のみ・VOID除外
// 2) カテゴリ別構成       — 色は master 由来、行はスナップショット名で LEFT JOIN(消えた分類でも落とさない)
// 3) 品目ランキング       — カテゴリラベルも COALESCE(MIN(si.category),'未分類')
```

### CustomerMapper
```java
// Advanced search with multiple optional conditions
// Pinyin search, plate exact match
// Statistics aggregation queries
// V11/F4: 統合済み顧客(merged_into_customer_id IS NOT NULL)の扱いと
//         customer_former_identities による旧名・旧車号の引き当て — MergeSqlScopeTest が規律を固定
```

### SyncHealthMapper （F5、Entity 非対応の集計専用）
```java
// 走査窓 [前日高水位+1, 当日最大] 内の欠番、有効予約(24時間)、
// vba_sync_logs の当日 CREATED/ERROR 件数、最終同期時刻 を SQL 1〜2本で取る。
// 欠番検査は Java 側でループしない。
// 口径は SyncHealthMapperSqlScopeTest が固定。
```

### VbaChannelHeartbeatMapper （V14、Entity 非対応）
```java
// vba_channel_heartbeat の単一行 UPSERT / SELECT のみ(VbaHeartbeatService から使用)
```

### PriceHistoryMapper
```java
@Select("SELECT * FROM price_history WHERE product_id = #{productId} ORDER BY created_at DESC LIMIT #{limit}")
List<PriceHistory> findByProductId(Long productId, int limit);

@Select("SELECT * FROM price_history WHERE created_at >= #{since} ORDER BY created_at DESC")
List<PriceHistory> findRecent(LocalDateTime since);
```

### CopperPriceMapper
```java
@Select("SELECT * FROM copper_prices ORDER BY price_date DESC LIMIT 1")
CopperPrice findLatest();
```

## Schema Initialization (Flyway)

**Flyway `db/migration/` V1–V235 是唯一的 DDL 事实源**(`spring.flyway.enabled=${FLYWAY_ENABLED:true}`, baseline-on-migrate=true)。旧 `schema.sql` 直接执行默认关闭(`spring.sql.init.mode=never`)。

> ⚠️ **仓库 = V235 / 下一个可用号V236。** 生产 2026-12-07 00:38 JST SSM 只读实测为 V235、failed0，后端 app-20261206-221806-eb71e27f8.jar（切换到公开仓库 recycle-navi-app 后的第一便）。新合流时仍按规则A核main最大号、全部分支/worktree与生产；发布前必须再实测生产版本。
> F1–F8 系列功能(买掛金/税理士报告/主数据治理/同期健全性/権限三层分离/断流修复/売鉄管理等)均已合流本仓库,
> **不要再当作待部署** — 但生产**实际应用到哪一版仍需现查**:`SELECT max(version::int) FROM flyway_schema_history
> WHERE success` (连接步骤见 `SKILL-deployment.md`),不要照抄文档里的数字。
> ⚠️ **V60/V61/V62 是有意缺失的号段,不是欠番 bug**: V60 由分支 `codex/cash-closing-main-v60` 预留(三账户现金结算,
> 未合流、生产未适用);V61/V62 原本是竞合价格相关的两个迁移,因生产已先推进到 V63,于 2026-08-30 被振替为
> V64/V65(文件内容 1 字未改)。此缺口受 `MigrationVersionRegistryTest` 保护,不要试图"补号"。
> 下表已补齐到 V67;新的号段变动请优先信 `backend/src/main/resources/db/migration/` 目录本身而不是本表。

| Version | 内容 |
|---------|------|
| V1__baseline.sql | 基线(既有全表) |
| V2__operator_login_code.sql | operators.login_code 登录方式 |
| V3__ledger_consistency.sql | 記帳一致性修正 |
| V4__vba_sync_log.sql | vba_sync_logs 表 |
| V5__chain_fixes.sql | 链路修正 |
| V6__ar_chain.sql | 売掛金チェーン |
| V7__payment_method_and_payables.sql | slips/cash_ledger_entries.payment_method + purchase_payables/purchase_payments/purchase_payment_allocations/customer_prepaid_balances + customers 三列 |
| V8__monthly_tax_reports.sql | monthly_tax_reports / monthly_tax_report_files |
| V9__slips_created_at.sql | slips.created_at |
| V10__field_operations.sql | F3 現場作業: weighing_cards / weighing_card_lines / settlement_batches / slip_print_snapshots / print_logs / print_tasks + slips.settlement_batch_id — **計量/精算表与 settlement_batch_id 列已被 V16 撤销,印刷快照三表保留** |
| V11__master_data_governance.sql | F4 主数据治理: products.auto_created + created_from_slip_no、expense_accounts / expense_account_aliases、cash_expenses.account_id + classified_at + classified_by、customers.merged_into_customer_id + merged_at、customer_merges / customer_former_identities |
| V12__slip_item_category_snapshot.sql | **slip_items.category(快照列)** + products.created_at |
| V13__sync_health_snapshots.sql | F5 同期健全性: sync_health_snapshots + vba_sync_logs(status, created_at) 复合索引 |
| V14__sync_hazard_hardening.sql | F5 追补(同期ハザード実効化): ①vba_sync_logs.gap_detected_count/gap_detected_numbers(push 时点欠番检测) ②sync_health_snapshots.notified_at/notified_status(通知重复抑止) ③新表 vba_channel_heartbeat(VBA 通道生存心跳) |
| V15__slip_item_category_backfill_rescue.sql | V12 回填取りこぼし救济: 生产演练发现 43,438 行 category=NULL(product_id 已失效,一二段回填都没挂上),按品名一致再回填约 36,996 行 — 防止 V12 切换后旧行集计退化为「未分類」 |
| V16__remove_field_operations.sql | **F6 現場計量撤去**: DROP weighing_cards / weighing_card_lines / settlement_batches + 删 slips.settlement_batch_id / print_tasks.settlement_batch_id 两列(生产 0 行验证);`UPDATE operators SET active=FALSE WHERE role='FIELD_OPERATOR'`(行保留供审计)。印刷快照三表**保留** |
| V17__slips_optimistic_lock.sql | 楽観ロック `slips.version`。PUT 的后胜覆盖用 409 检测(F7) |
| V18__slip_drafts.sql | サーバ側伝票下書き `slip_drafts`(换端末也能续写) |
| V19__customer_sales_partner.sql | `customers.is_sales_partner`(买家旗标)。表记揺れで ¥5.55亿売却计入仕入的事故救济 — 历史不改写,只订正判定 |
| V20__customer_sales_partner_onishi_kogyo.sql | 大西工业单独指定为买家(与西田金属是不同法人) |
| V21__slips_client_request_key.sql | 保存的幂等键,重发不再产生第二枚 |
| V22__cash_audit_log.sql | 現金操作监查日志 `cash_audit_log`(入金/経費の削除记录) |
| V23__cash_deposit_denominations.sql | 入金的金种明细 |
| V24__price_alert_subject.sql | 建值警报的对象名 |
| V25__sale_external_tax.sql | **販売を外税化**。`slips.tax_rate` 快照列。仕入维持内税10%固定 |
| V26__sales_receivable_foundation.sql | F8-A: 顾客加売掛の締日/入金日 + `shipments.tax_rate` + `payments` 加取消列 |
| V27__customer_sales_partner_index.sql | 买家一览部分索引。**不含任何 UPDATE**(`V27MigrationTest` 断言) |
| V28__purge_broken_competitor_scrape.sql | 清除损坏的竞合抓取记录(品名39种全部残缺) |
| V29__market_prices_unique_per_source.sql | 相场价按**出处单位**唯一化:`UNIQUE(price_date, metal_type, COALESCE(source,''))` |
| V30__product_market_link_and_recovery_rate.sql | 依实际成交重定品目的相场挂钩与回收率(真鍮・砲金 亜鉛→銅) |
| V31__tire_category_not_aluminum.sql | 轮胎不是铝。修复 V30 的解除被 `DataInitializer` 回填覆盖的问题 |
| V32__product_name_fullwidth_and_tire_unit.sql | 品名符号统一全角・合并重复品目・轮胎以「本」计数 |
| V33__fullwidth_symbols_customers_and_slip_items.sql | 顾客名 856 件 + 伝票明细 25,827 行 符号转全角 |
| V34__notification_slack.sql | Slack 通知通道(`slack_enabled` 既定 false=休眠、`slack_webhook_url`) |
| V35__extract_invoice_registration_from_customer_name.sql | 顾客名中混入的インボイス登録番号(T+13位)分离到专列 `invoice_registration`(901件) |
| V36__fullwidth_customer_name_snapshots.sql | V33 補漏: 伝票侧的顾客名快照也转全角 |
| V37__strip_invoice_registration_from_customer_name_snapshots.sql | V35 補漏: 快照中也剥离登録番号 |
| V38__merge_halfwidth_duplicate_products.sql | 合并 V32 后新生的半角重复品目8件 |
| V39__notification_templates.sql | 通知正文模板(`slip_template`/`slip_item_template`) + `email_html_enabled`(既定 true) |
| V40__slip_item_unit_snapshot.sql | 明细单位快照 `slip_items.unit`(轮胎=本、kg 等) |
| V41__receivable_reminder.sql | 売掛金催收提醒设定・正文模板 + `shipments.reminder_notified_at/severity`(防重复) |
| V42__slip_customer_category.sql | 伝票加顾客区分快照 `slips.customer_category`(法人/个体/个人。**记录时点快照**,不随主数据事后变更) |
| V43__widen_slip_audit_action.sql | `slip_audit_log.action` VARCHAR(20)→(40)。23字的 `VBA_UPDATE_AFTER_LEDGER` 装不下,该监查行曾被静默吞掉 |
| V44__public_price_source.sql | 官网公开价格主源化基盤: `operator_capabilities`(login_code鍵権限)、Excel紧急模式、Outbox 等骨架新设(60→18对照与受控名单先留空) |
| V45__price_sync_review_hardening.sql | 価格同期复审001的DDL对策: `price_publish_error_receipts`、grant逐行salt等 |
| V46__outbox_ownership_and_cell_semantics.sql | 復审002的DDL对策: Outbox所有权token、Excel单元格语义三分、`website_active_state_current` |
| V47__backfill_customer_region_from_plate_region.sql | 车牌地名补齐(`region`空・仅`plate_region`有地名的21位顾客,幂等) |
| V48__sale_confirmed_at.sql | 销售「计入」与打印脱钩的新列 `slips.sale_confirmed_at`(NULL=未计入。status 不新增枚举值) |
| V49__operator_pin.sql | 敏感画面PIN第1版: `operators.pin_hash`(BCrypt) + `pin_grace_hours`(免除制,既定24h・上限72h) |
| V50__operator_profile.sql | 操作员人事档案 `operator_profiles`(1:1) + `operators.created_at`(先加列后补默认值,既有行留NULL=不明) |
| V51__pin_realtime_policy.sql | PIN 由免除制改为实时关卡: 免除全废・新建单行方针表 `pin_policy`(保护路径・无操作上锁秒数・PIN寿命天数) |
| V52__pin_pause.sql | `pin_policy.paused_until`(关卡限期暂停,供联调用,无限期OFF因易忘记恢复而不设) |
| V53__website_price_center.sql | 官网价格中心基盘。公开开关与内部营业 is_active 完全独立 |
| V54__product_level_website_price_center.sql | 商品级官网价格中心。V53 的固定18项映射保留作回退用,日常改走 products 逐行公开设定 |
| V55__product_price_relations.sql | 商品间联动价格规则 `product_price_relations`(dependent = base + fixed_delta。原为只存规则不自动写价;**2026-09-29 大王裁定改为自动跟随**: 保存规则当场改价、基准改价时从属连锁跟随,履历 change_type=`RELATION`,见 `ProductService.propagateRelatedPrices`) |
| V56__preselect_verified_website_products.sql | 商品级首次切换: 保存2026-08-27时点官网在架清单与顺序,识别键固定用不变的 canonical_code |
| V57__seed_verified_legacy_website_mapping.sql | 补种 V56 对照用的旧18项映射确定种子(另立文件,不改 V56 的 checksum) |
| V58__tax_report_review_confirmation.sql | 税理士报告ZIP的复核确认栏(新生成版本一律从未复核开始) |
| V59__tax_report_recipient.sql | 税理士提交资料专用收件邮箱(不从一般通知`email_to`自动复制,需部署后画面手动设定) |
| V60 *(このリポジトリには無い)* | **有意缺失(预留)**: `codex/cash-closing-main-v60` 预留(三账户现金结算),未合流・生产未适用 |
| V61 *(このリポジトリには無い)* | **有意缺失(退役)**: 原为竞合价格可比性,因生产先行到 V63,2026-08-30 振替为 V64(SQL 内容未改一字) |
| V62 *(このリポジトリには無い)* | **有意缺失(退役)**: 原为竞合品目对照确认,同上理由振替为 V65 |
| V63__circuit_board_products.sql | 基板A・基板B 由官网移交注文系统商品主数据(旧移行059仅在官网侧播种,products 原无此2品目)。`website_public_active` 先建为 false,待桥接上线后再由画面开启公开 |
| V64__competitor_comparability.sql | 竞合价格可比性: `competitor_prices` 加6列(都道府県/税区分/价格形态/来源更新时刻/单位/归一化单价) + 对照表 `competitor_product_mappings` |
| V65__confirm_competitor_mappings.sql | 依业主确认结果落地对照状态: CONFIRMED(45行)/NOT_APPLICABLE(42行),引当失败行退回 UNCONFIRMED 并告警 |
| V66__competitor_report_dedup.sql | 竞合价格日报防重复表 `competitor_daily_report_log`(仅当超阈值品目「脸谱」变化的当天才发送) |
| V67__website_display_mode_and_projection_state.sql | 官网价格中心: 展示方式4択(参考/最高/区间/需询价) + 区间上下限专列 + 逐商品同步投影状态(单商品失败不再牵连全体) |
| V68__product_website_images.sql | 商品的官网实物照片独立表 `product_website_images`(slot 1..3 / BYTEA / sha256 / 送达状态机 PENDING-SENT-FAILED;created_at 无 DB DEFAULT——应用侧写 JST,避开 RDS now()=UTC 的9小时偏差;不放 products 本表是 V50 的教训:selectById 全列搬运) |
| V73__slip_photos.sql | **伝票の写真**(别的窗口,2026-09-03 已上生产)。本表不是本功能的一部分,列在这里只是为了让迁移表连号可读 —— 详情以 `CLAUDE.md` 的迁移表为准 |
| V74__customer_id_document.sql | 顾客身份证(运転免許証)复印件追踪(古物営業法本人確認)。`customers` 加 5 个小标量列(`id_document_copied_at` = **唯一真伪源,不设布尔列** / `id_document_copied_by` / `id_document_type` / `address` / `birth_date`) + 4 张独立表:`customer_id_documents`(正反两张、BYTEA、仅 jpeg/png、3MB 上限、`UNIQUE(customer_id, side)`、OCR 四状态)/`customer_id_scan_jobs`(办公室常驻代理领取的临时作业行,3 分钟 EXPIRED)/`customer_id_document_audit`(**连查看也记**,极性同 V22 cash_audit_log)/`scanner_agent_heartbeat`(单行,同 V14)。图片不放 products/customers 本表(V50/V68 原则);`scan_job_id` **不建外键**(KEEP 表不得引用非 KEEP 表);`created_at` 无 DB DEFAULT(避开 RDS now()=UTC 的 9 小时偏差) |
| V75__customer_id_document_no.sql | 证件番号写进顾客主档 `customers.id_document_no VARCHAR(40)`(列名对齐 `operator_profiles.id_document_no`)。**大王裁定 2026-09-03「写进主档且画面直接显示全号」——画面不打码,不是伏せ忘れ**;写し側 `customer_id_documents.doc_no` 在状态/一览响应里照旧打码。无索引(没有按号码检索的画面) |

- **规则: 已应用 V1–V188 永不修改（2026-11-01 00:33 JST 生产实测 V188；V189〜V235 为候补）；新 DDL 从 `V236__*.sql` 开始**（合流时依规则A重新确认，不能改已应用文件；版本号重复会让后端启动失败，由 `MigrationVersionRegistryTest` 校验）
- 现存表: **129**(2026-09-03 实测:全 V1–V76 的 `CREATE TABLE` 去重 133 张——`CREATE TEMP TABLE` 不计——减去已 DROP 的 4 张 = daily_stats(V5) 与現場計量三表 weighing_cards/weighing_card_lines/settlement_batches(V16)。V73 新增 slip_photos 1 张;V74 新增 customer_id_documents / customer_id_scan_jobs / customer_id_document_audit / scanner_agent_heartbeat 共 4 张;V75/V76 只加列与约束、不建表。⚠️ 旧记载 **98** 是 V68 时点、**100** 是 V73 时点的值,都已按当前迁移目录重新数过)
- 迁移行为由 `V7MigrationBackfillTest` / `V8MigrationTest`(兼锁 V9)/ `V10MigrationTest`–`V32MigrationTest` 锁定
  (**V25/V28 无迁移测试;V33–V67 中仅 `V44MigrationTest`/`V47MigrationTest`/`V53MigrationTest`/`V65MigrationTest`/
  `V66MigrationTest`/`V67MigrationTest` 有专属覆盖,其余尚未补测试**)
- `DataInitializer.java` seeds initial products (**62**,2026-08-31 实测) and operators (3);V11 另有 10 大分类的 `expense_accounts` 种子
- Sequence: `slip_no_seq` for伝票番号。起点は `scripts/reset-for-golive.sh` の開始番号で決まり、同じ値を `app.slip.no-floor`(`SLIP_NO_FLOOR`) に設定する。物理削除は序列に触れない（消した番号は欠番のまま・再利用しない・大王 2026-11-05 問答卡）。旧 `reclaimSlipNoIfLastIssued` は撤去

## Database Connection

```bash
# Local
psql -h localhost -U postgres -d scrapmetaldb  # password: postgres

# Production (via EC2 jump — SSM Session Manager。22 番が閉じていて SSH は届かない)
aws sso login --profile jinwa-admin && export AWS_PROFILE=jinwa-admin
aws ssm start-session --target <infra.env:INSTANCE_ID> --region ap-northeast-1
PGPASSWORD="$DB_PASSWORD" psql -h <infra.env:RDS_HOST> \
  -U postgres -d scrapmetaldb --set=sslmode=require
```

- V128（#430・09-29 確定）: slip_agent_print_jobs のPDF凍結・防重/claim/結果・手動便の伝票版（slip_versions）、scanner_agent_heartbeat.slip_print_supported。記帳・署名・printed_atに触れない。

V129〜V188 は main 合流・本番適用済み（2026-11-01 00:33 JST に SSM で flyway_max=188 を実測）。配布前には再実測し、適用済ファイルは変更しない。
