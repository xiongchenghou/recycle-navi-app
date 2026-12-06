# スクラップ金属リサイクル管理システム
# Scrap Metal Recycling Management System

## 系统概要 / System Overview

金属スクラップ回収・リサイクル業務管理システム。
Excel VBA（最新伝票印刷.xlsm）から全面再構築したWebシステム。
仕入伝票の発行・印刷、顧客管理、価格管理、取引履歴、統計レポート、通知、PDF出力を提供。

**業種**: 金属スクラップ回収・リサイクル（recycle-navi.co.jp）

## 技术栈 / Tech Stack

- **Backend**: Spring Boot 3.5.8 + Java 21 + PostgreSQL + MyBatis Plus 3.5.12
- **Frontend**: React 19 + TypeScript + Vite 7 + Tailwind CSS 3
- **State管理**: Zustand (伝票タブ管理 + 顧客検索状態)
- **通知**: Sonner (toast通知) + Gmail SMTP + LINE Bot API
- **API**: RESTful JSON API, context-path `/api`

## 快速开始 / Quick Start

### 前提条件
- Java 21
- Maven 3.8+
- PostgreSQL (localhost:5432/scrapmetaldb)
- Node.js 18+ / npm

### 启动后端
```bash
cd backend
mvn clean compile          # 编译检查
mvn spring-boot:run        # → http://localhost:8080/api
```

### 启动前端
```bash
cd frontend
npm install                # 初回のみ
npm run dev                # → http://localhost:5173

# Windows環境の場合
export PATH="/c/Program Files/nodejs:$PATH"
```

### 生产构建
```bash
# バックエンド
cd backend && mvn clean package -DskipTests
java -jar target/scrap-metal-backend-1.0.0.jar

# フロントエンド
cd frontend && npm run build    # → dist/ (860モジュール, React.lazy + manualChunks分割)
```

## 功能模块 / Features

### 1. ダッシュボード (Dashboard)
- 今日の取引件数・合計金額
- トップ10商品(重量)
- 最近の取引一覧

### 2. 新規伝票作成 (New Slip) — 核心功能
- **マルチタブ**: 複数伝票の同時編集（Zustand + dnd-kit）
- 車両番号入力 → **精確一致**で顧客自動補完
- 複数商品の一括入力（カテゴリタイル式選択モーダル）
- ダスト引き自動計算(鉄類:5%, 商品別設定対応)
- 正味重量・金額の自動計算（VBA完全一致）
- 消費税10%自動計算（内税方式）
- 伝票番号自動採番(38850～)
- 自動下書き保存（localStorage）
- 保存＆印刷 + PDF出力 + Email/LINE通知
- 重複チェック機能
- 新規顧客の自動登録

### 3. 取引履歴 (Transaction History)
- 日付範囲フィルター + 顧客名検索
- 伝票番号検索
- 明細パネル表示
- PDF出力 / 印刷 / コピー / 削除
- Sonner toast通知

### 4. 顧客管理 (Customer Management) — v2.0 大幅升级
- **検索拆分**: 車号精確一致 + 顧客名あいまい検索（独立入力欄）
- **高級検索**: 地域フィルター + 時間範囲（今日/今週/今月/カスタム）
- **顧客詳細モーダル**: クリックで展開
  - 基本情報（累計取引回数・金額・重量・初回/最終取引日）
  - 取引履歴タブ（ページング: 50件単位）
  - 統計分析タブ（月別推移CSSバーチャート + 品目構成比 + TOP5）
- 一括追加 / 編集 / 削除
- CSV一括インポート
- Sonner toast通知

### 5. 価格管理 (Price Management)
- 全62商品の価格一覧(2026-08-31 実測)
- カテゴリ別フィルター
- 行内価格編集 + 方向表示（↑↓）
- Sonner toast通知

### 6. 統計レポート (Reports)
- 日別・月別統計
- 商品別集計（構成比）
- 顧客ランキング

### 7. 出荷管理 (Shipments) — F6 モスボール
- 出荷伝票作成・出荷履歴・ステータス管理・写真アップロード
- **F6 でフロント画面を撤去。API はクラスレベル ADMIN で温存（本番実績 0 件、データ保持）**

### 8. 現金管理 (Cash Management)
- 出納帳・入出金・金種計算
- 決済区分別の記帳分流（理論残高は CASH のみ集計）

### 9. 在庫管理 (Inventory) — F6 モスボール
- 在庫スナップショット + 取引記録
- **F6 でフロント画面を撤去。API はクラスレベル ADMIN で温存**

### 10. 請求書 (Invoices)
- 請求書作成・管理・PDF出力

### 11. 売掛金 (Accounts Receivable) — F6 モスボール
- 売掛金管理・入金消込
- **F6 でフロント画面を撤去。入金 API（PaymentController）はクラスレベル ADMIN で温存**

### 12. 買掛金 (Payables) — F1
- 月結/振込取引から買掛金を自動生成（締日/支払日は顧客マスタ設定）
- 支払登録・充当・前払残高管理
- 支払取消は ADMIN 限定

### 13. 税理士報告 (Tax Reports) — F2、ADMIN限定
- 月次CSV生成（preflight チェック → generate → 送付済み管理）
- 生成履歴・メール下書き
- ゴールデンサンプルによるバイト単位回帰テストで出力固定

### 14. 印刷スナップショット・補打キュー — F3 由来、F6 後も保留
- 印刷スナップショット: **再印刷は生データを読まず**保存済みスナップショットから描画
- 印刷失敗は補打キュー（print_tasks）に積んで受付を止めない
- ※ F3 の現場計量（計量カード `T-001` / 7行分割の一括精算）は**本番で一度も使われず、F6(V16) で全チェーン撤去**（Controller/Service/画面/テーブル DROP）

### 15. 主データガバナンス (Master Data Governance) — F4
- 品目衛生: 伝票から自動作成された品目のレビュー・確認（`auto_created` / `created_from_slip_no`）
- 権限は**操作の種類**で分ける — 単価・ダスト率の編集は誰でも、**名称変更のみ ADMIN**
- 経費受控科目: 10大分類の科目マスタ + 別名表（正規化キーの**完全一致のみ**で照合、ADMIN限定・写）
- 顧客統合: プレビュー → 理由必須で実行（**取消不可**）。旧名・旧車号は保持して「旧: ○○」で引ける
- **`slip_items.category` を記録時スナップショット化** — 品目を改名しても過去の集計が崩れない

### 16. 同期健全性監視 (Sync Health) — F5、ADMIN+OPERATOR
- 伝票番号の**欠番検出**（走査窓は前日高水位から。日をまたいで番号軸を隙間なく敷き詰める）
- VBA同期ラグ（営業日・営業時間を考慮。月曜の朝や閑散日で誤報しない）
- 同期エラーの可視化と件数内訳（VBA経路 / Web経路）
- 毎晩 **23:30 JST** に自動スナップショット + ダッシュボードのバナー表示
- V14 追補: push 時点の欠番検出・通知重複抑止・VBAチャネル生存ハートビート（vba_channel_heartbeat）

### 17. 機能スリム化 + 前台/後台権限分離 (F6)
- 現場計量チェーン全撤去（V16 DROP）、出荷/売掛金/在庫のフロント撤去 + API は ADMIN モスボール
- 権限は**三層一致**: メニュー（navConfig.ts）= ルート（RequireRole）= API（@RequireRole）
- ADMIN 専用: ダッシュボード/レポート/税理士報告/会社設定/通知設定/経費科目/操作員管理
- ログイン着地: ADMIN → `/dashboard`、OPERATOR → `/new-slip`（RoleLanding）
- 操作員管理画面を新設（作成/ロール変更/有効切替/パスワードリセット、ADMIN 限定）
- FIELD_OPERATOR ロールは退役（V16 で全員 active=FALSE、行は監査用に保持）

### 18. 売鉄記録・売掛金回収ワークベンチ (F8) ⚠️ 旧文書に未記載・今回追加
- 売鉄記録（明細/月次/買主別/品目別 + CSV、ADMIN限定、書き込み端点なし）
- 売掛金は買主別ワークベンチとして再実装（誰がいくら・いつから未収か、手動消込・督促記録・自動催収リマインダ）

### 19. PIN 関卡 (機密画面の追加認証) ⚠️ 旧文書に未記載・今回追加
- role とは別の軸: role =「誰が見てよいか」、PIN =「いま本人がそこに居るか」
- 現金・価格公開など機密度の高い画面群を `PinGate` が包み、無操作・非表示化で自動再施錠
- 方針（対象パス・猶予時間・一時停止）は ADMIN 画面から設定可能

### 20. 商品価格中心・官网公開価格 (V44系) ⚠️ 旧文書に未記載・今回追加
- 商品価格中心（`/price-center`）: 商品間の価格連動関係・価格履歴・xlsxテンプレ取込プレビュー
- 官网公開価格（`/public-prices`, ADMIN限定）: 草稿→候補→差分プレビュー→発布の段階式ワークフロー、回滚候補・影子候補つき

### 21. ~~Excel 緊急モード~~ ❌ 2026-10-23 撤去
- 〔2026-10-23 大王裁定で撤去：前端の横幅・毎分の状態問い合わせ・後端の開閉/grant/取込/毎時提醒/423 の門はすべて無い。表 V44 系は履歴として残す〕

### 22. 競合価格の比較可能性・防重複日報 ⚠️ 旧文書に未記載・今回追加
- 競合価格に都道府県・税区分・価格形態などの正規化列を追加し、自社品目との対照関係を確定
- しきい値超過が続いても同じ顔ぶれなら再送しない防重複日報（V66）

## 计算规则 / Calculation Rules (金額の截断・消費税は VBA と一致。ダスト引の 2 桁丸めは Web の口径 —— Excel は丸めない)

```
基礎重量     = 総重量 - 皮重(空車重量)
ダスト引     = Round(基礎重量 × ダスト率% / 100, 2)   // 2桁四捨五入
正味重量     = 総重量 - 皮重 - ダスト引 - 重量引
品目金額     = Math.floor(正味重量 × 単価)             // 切り捨て(VBA Int())
合計金額     = Σ(品目金額)
消費税       = Math.round(合計 × 10 / 110)            // 四捨五入(内税方式)
税抜金額     = 合計金額 - 消費税
```

同期維持箇所:
1. `backend/.../util/SlipLineCalculator.java` → `compute()`（行）・`totalsOf()`（伝票の合計・税の編成）。`SlipService.calculateAndBuildItem()` は商品マスタ参照と `SlipItem` の組み立てだけの薄い委譲（2026-10-05 搬出・行為不変。証明は `SlipLineDifferentialTest` の 2,488 入力基線と `SlipLineGoldenVectorsTest`）
2. `frontend/src/utils/calculation.ts` → `calculateLine()`

## API端点 / API Endpoints

### 顧客 `/api/customers`
| Method | Endpoint | 説明 |
|--------|----------|------|
| GET | `/customers` | 全顧客一覧 |
| GET | `/customers/{id}` | ID指定取得 |
| GET | `/customers/search?plateNo=&name=&region=&dateFrom=&dateTo=` | 高級組み合わせ検索 |
| GET | `/customers/by-plate?plateNo=` | 車号精確一致検索 |
| GET | `/customers/by-region?region=` | 地域検索 |
| GET | `/customers/regions` | 全地域一覧 |
| GET | `/customers/{id}/detail` | 顧客詳細（統計込み） |
| GET | `/customers/{id}/transactions?page=&size=` | 取引履歴（ページング） |
| POST | `/customers` | 新規登録 |
| POST | `/customers/import` | CSV一括インポート |
| PUT | `/customers/{id}` | 更新 |
| DELETE | `/customers/{id}` | 削除（ADMIN限定） |
| GET | `/customers/{targetId}/merge-preview?sourceId=` | 顧客統合プレビュー（F4） |
| POST | `/customers/{targetId}/merge` | 顧客統合実行（`reason` 必須・取消不可。ADMIN限定ではない、F4） |

### 商品 `/api/products`
| Method | Endpoint | 説明 |
|--------|----------|------|
| GET | `/products` | 全商品(sortOrder順) |
| GET | `/products/categories` | カテゴリ一覧 |
| GET | `/products/category/{name}` | カテゴリ別商品 |
| PUT | `/products/{id}` | 価格・ダスト率・分類・並び順の更新（**エンドポイント全体はADMIN限定ではない**。ただし**名称変更のみ ADMIN 必須**、F4） |
| GET | `/products/auto-created` | 自動作成されたレビュー待ち品目（F4） |
| POST | `/products/{id}/confirm` | 自動作成品目の確認（ADMIN限定、F4） |

### 伝票 `/api/slips`
| Method | Endpoint | 説明 |
|--------|----------|------|
| GET | `/slips/today` | 本日の伝票一覧 |
| GET | `/slips/{id}` | ID指定取得(明細含む) |
| GET | `/slips/by-no/{slipNo}` | 伝票番号で取得 |
| GET | `/slips/{id}/print` | 印刷用データ |
| GET | `/slips/{id}/pdf` | PDF伝票ダウンロード |
| GET | `/slips/search?customerName=&dateFrom=&dateTo=` | 検索 |
| GET | `/slips/check-duplicate?customerName=&amount=` | 重複チェック |
| POST | `/slips` | 伝票作成 (→ 自動通知 + 顧客統計更新) |
| PUT | `/slips/{id}` | 伝票更新 |
| DELETE | `/slips/{id}` | 伝票削除 |
| POST | `/slips/batch-void` | 伝票一括作廃 |
| DELETE | `/slips/batch-delete` | 伝票一括物理削除（ADMIN限定） |

### 統計・その他
| Method | Endpoint | 説明 |
|--------|----------|------|
| GET | `/stats/dashboard` | 本日ダッシュボード |
| GET | `/stats/daily?date=` | 日別統計 |
| GET | `/stats/monthly?year=&month=` | 月別統計 |
| GET | `/operators` | 入力者一覧 |
| GET | `/notifications/status` | 通知設定状態 |

### その他の主要エンドポイント群
| Prefix | 説明 |
|--------|------|
| `/cash` | 現金管理（入出金/出納帳/金種計算。書き込み6箇所 ADMIN — F6） |
| `/inventory` | 在庫管理 — **F6 モスボール: クラスレベルADMIN（データとAPIは温存）** |
| `/shipments` | 出荷管理 — **F6 モスボール: クラスレベルADMIN（本番実績0件）** |
| `/payments` | 支払管理（売掛金側）— **F6 モスボール: クラスレベルADMIN** |
| `/invoices` | 請求書CRUD |
| `/payables` | 買掛金（一覧/summary/payments/支払取消[ADMIN]）— F1 |
| `/tax-reports` | 税理士報告（status/preflight/generate/files/mark-sent/mail-draft/history、クラスレベルADMIN）— F2 |
| `/slips/{id}/print-pdf` `/print-result` `/print-tasks` | 印刷スナップショットPDF・印刷結果記録・補打キュー（count/close）— F3、F6後も保留 |
| `/expense-accounts` | 経費受控科目（科目・別名CRUD[ADMIN]/classify[ADMIN]/unclassified）— F4 |
| `/sync-health` | 同期健全性（日次レポート/range/snapshot/summary、クラスレベル ADMIN+OPERATOR）— F5 |
| `/operators` | 入力者一覧（公開）+ 操作員管理（manage/作成/ロール変更/有効切替/リセット、ADMIN）— F6 |
| `/sales-records` | 売鉄記録（クラスレベルADMIN。書き込み端点なし）— F8-B4 ⚠️ 旧文書に未記載・今回追加 |
| `/receivables`(`/payments` 経由) | 売掛金・回収ワークベンチ — F8-C/D ⚠️ 旧文書に未記載・今回追加 |
| `/slip-drafts` | サーバ側の伝票下書き（V18、権限はJWTのみ・所有者本人限定） ⚠️ 旧文書に未記載・今回追加 |
| ~~`/excel-emergency`~~ | 2026-10-23 撤去（Excel緊急モード一式。表 V44 系は履歴として残す） |
| `/price-center` | 商品価格中心（items/products/価格連動/価格履歴/xlsx取込、クラスレベル無ロール制限） ⚠️ 旧文書に未記載・今回追加 |
| `/public-prices` | 官网公開価格（草稿/候補/差分プレビュー/発布/回滚候補、クラスレベルADMIN） ⚠️ 旧文書に未記載・今回追加 |

> **F6 で削除**: `/weighing-cards`（計量カード）・`/settlements`（一括精算）は Controller ごと撤去（V16 でテーブルも DROP）。

## 数据库 / Database

### テーブル一覧（Flyway V1〜V235 候補 — 詳細は `CLAUDE.md`）

> ⚠️ **リポジトリは V235候補 / 次の空きは V236。** V128（#430）は main 合流・配布済み。本番は 2026-09-30 引継ぎ時 SSM で V128・後端 df848726 を実測。本候補 V130/V131 は未配布で、合流時に規則Aで番号を確定する。本番の現在版は発布前に再実測すること。
> 「Flywayマイグレーション」節を参照。本番版は毎回実測すること — この行も含め、書いた時点で古くなる）。
> 下表は F1〜F6 期に生まれた主要33テーブルの抜粋。V44以降（官网公開価格・商品価格中心・
> Excel緊急モード・PIN関卡・競合価格比較可能性など）で増えた残り60余テーブルは `CLAUDE.md` 側で管理。
| 領域 | テーブル |
|------|---------|
| 顧客 | customers, customer_events, customer_billing_rules, customer_prepaid_balances |
| 商品・価格 | products, product_categories, price_history, market_prices, competitor_prices, price_alerts, price_alert_configs, copper_prices |
| マスタ・設定 | operators, favorite_products, common_remarks, company_settings, notification_settings, notification_deliveries |
| 伝票 | slips, slip_items, slip_audit_log, slip_no_reservations |
| 現金 | cash_ledger_entries, cash_deposits, cash_expenses, expense_categories, daily_cash_counts |
| 在庫（F6 モスボール） | inventory_snapshots, inventory_snapshot_items, inventory_transactions |
| 出荷（F6 モスボール） | shipments, shipment_items, shipment_adjustments, shipment_photos, outbound_shipments, outbound_shipment_items |
| 請求・売掛 | invoices, payments, payment_allocations, collection_logs |
| 買掛金（F1） | purchase_payables, purchase_payments, purchase_payment_allocations |
| 税理士報告（F2） | monthly_tax_reports, monthly_tax_report_files |
| 印刷スナップショット（F3, V10, F6後も保留） | slip_print_snapshots, print_logs, print_tasks |
| マスタガバナンス（F4, V11） | expense_accounts, expense_account_aliases, customer_merges, customer_former_identities |
| 同期健全性（F5, V13/V14） | sync_health_snapshots, vba_channel_heartbeat |
| 連携 | vba_sync_logs |

> **V16 で DROP**: weighing_cards / weighing_card_lines / settlement_batches（F3 現場計量、本番0行）。

主要インデックス例: customers(plate_no, name pg_trgm GIN, region, last_transaction_at)、slips(slip_no unique, transaction_date)、slip_items(slip_id FK CASCADE, category)、slip_print_snapshots(slip_id + version UNIQUE)、sync_health_snapshots(business_date UNIQUE)

### ⚠️ `slip_items.category` はスナップショット列（V12 / F4）

明細を insert した時点のカテゴリを凍らせた列。集計3種（`SlipItemMapper`）は**この列だけを読む**。
生きた `products` への JOIN に戻すと、品目を改名した瞬間に過去の集計が崩れる（それが直したバグ）。
`MapperSqlScopeTest` の V12 系ガードで固定。

### customers テーブル拡張フィールド
```sql
created_at, updated_at, last_transaction_at  -- タイムスタンプ
pinyin, pinyin_initial                        -- 拼音検索（将来用）
tags TEXT[]                                   -- タグ（PostgreSQL配列）
total_transactions, total_amount              -- 取引統計キャッシュ
default_payment_method, closing_day, payment_day  -- 決済区分・締日/支払日（V7 / F1）
merged_into_customer_id, merged_at            -- 顧客統合の消込先（V11 / F4）
```

## 项目文件结构 / File Structure

```
scrap-metal-system/
├── README.md
├── CLAUDE.md
├── backend/
│   ├── pom.xml
│   └── src/
│       ├── main/java/com/scrapmetalrecycling/
│       │   ├── ScrapMetalApplication.java
│       │   ├── config/          # CorsConfig, DataInitializer 等 13つ
│       │   ├── controller/      # 31 REST Controllers(新規: PriceCenter/PublicPrice)
│       │   ├── dto/             # 53 DTOs
│       │   ├── entity/          # 60 Entities
│       │   ├── handler/         # StringArrayTypeHandler (TEXT[])
│       │   ├── mapper/          # 67 MyBatis Plus Mappers
│       │   ├── service/         # 80 Services(旧34から倍増以上。PriceCenter*/Catalog*/Competitor*/Excel*系が新規)
│       │   └── util/            # 27 Utils
│       ├── main/resources/
│       │   ├── application.properties
│       │   └── db/migration/    # Flyway V1〜V235候補(唯一のDDL事実源、次の新DDLは V236__)
│       └── test/java/com/scrapmetalrecycling/
│           └── 224 テストクラス(2026-08-31 実測。`@Test` 注解の grep 静的カウントで約2457件。
│                                 旧文書の「64クラス/835テスト」は陳腐化 — 個別クラスの内訳は再検証していない)
├── frontend/
│   ├── package.json             # +zustand, +sonner, +@dnd-kit
│   ├── vite.config.ts
│   └── src/
│       ├── main.tsx / App.tsx
│       ├── navConfig.ts         # F6 権限マトリクス(メニュー唯一のデータソース)
│       ├── types.ts             # 全TypeScript型定義
│       ├── api/                 # Axios APIクライアント (28ファイル)
│       ├── utils/               # 97ファイル + 104 .test.ts (2026-08-31実測。calculation, syncHealth,
│       │                        #  epochGuard = 共通の陳腐化レスポンスガード 等)
│       ├── hooks/               # 6ファイル (useCustomerSearch, useIsMobile, useSurnameSuggest,
│       │                        #  useBackClosesLayer, useLedgerStats, useTrackFit)
│       ├── stores/              # 12ファイル (Zustand。usePinPolicyStore/useSlipEditLogStoreが新規)
│       ├── components/          # 計71 = 39トップ + cash/12 + customer/1 + expense/2 + product/8 + sync/1 + ui/8
│       └── pages/               # 30ファイル / 28ルーティングページ(CustomerInfoTest.tsxは未ルーティング、
│                                #  PriceCenterPage.tsxは孤児ファイルで実ルートはProductPriceCenterPage.tsx)
```

### テスト
- バックエンド: `mvn test` — 224 クラス（`@Test` 注解の grep 実測で約2457件、2026-08-31実測）
- フロントエンド: `npm run test` — Vitest テストファイル 150（`it`/`test()` 呼び出しの grep 実測で約2275件、2026-08-31実測）

## 謝辞 / Acknowledgements

`frontend/src/data/surnameDict.txt`（拼音→日本姓氏 全量辞書）は以下のデータを利用して生成:
- [JMnedict](https://www.edrdg.org/enamdict/enamdict_doc.html) — Electronic Dictionary Research and Development Group (EDRDG), CC BY-SA 4.0
- [Unicode Unihan Database](https://www.unicode.org/reports/tr38/) — Unicode Consortium
- [OpenCC](https://github.com/BYVoid/OpenCC) JPShinjitaiCharacters.txt — Apache License 2.0

生成手順は `frontend/scripts/generate-surname-dict.mjs`（`npm run generate:surname-dict`）。

## 通知設定

```properties
# Gmail SMTP (application.properties)
app.notification.email.enabled=false
spring.mail.username=your@gmail.com
spring.mail.password=app-password
app.notification.email.to=recipient@example.com

# LINE Bot API
app.notification.line.enabled=false
app.notification.line.bot-token=your-bot-token
app.notification.line.group-id=your-group-id
```
