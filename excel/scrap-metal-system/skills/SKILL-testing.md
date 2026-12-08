# SKILL: Testing

## Test Files

后端共 **224 个测试类**(2026-08-31 `find`/`grep` 静态实测,并非本次跑测试套件得到的运行结果;
`TaxGoldenSampleParser.java` は辅助类不含 @Test)。`@Test` 注解静态计数 **2457 处**(同口径;
若含 `@ParameterizedTest`,实际运行例数可能更多)。
旧口径供参考: 2026-08-07 曾用 `mvn test` 后统计 `target/surefire-reports/*.xml` 的 `<testcase>`
元素得到 101 个测试类 / 1228 个测试用例(该口径更精确但已过期——2026-08 新増约120余个测试类,
覆盖 PIN 关卡・価格中心・官网公開価格・Excel緊急モード等新功能,详见下表后的"2026-08 新増"说明)。
suite 层的 `tests="…"` 属性因大量 `@Nested` 而少计,不可用。
**F6 已删**: WeighingCardServiceTest(33)、SettlementServiceTest(21)、FieldOpsMapperSqlScopeTest(6)。

| File | Tests | 说明 |
|------|-------|------|
| SyncHealthServiceTest.java | 78 | **F5** 欠番検出/走査窓タイリング/営業時間しきい値/同期ラグ/件数内訳(+V14 心跳/通知去重) |
| TaxReportServiceTest.java | 39 | F2 税理士報告 |
| SlipServiceCalculationTest.java | 38 | 核心计算逻辑单元测试 |
| SlipServiceLedgerAndStateTest.java | 35 | 記帳・状態遷移 |
| ExpenseAccountServiceTest.java | 34 | **F4** 経費受控科目・別名正規化・分類 |
| PayableServiceTest.java | 31 | F1 買掛金(生成/充当/前払) |
| CustomerMergeServiceTest.java | 30 | **F4** 顧客統合(理由必須・取消不可・付け替え) |
| CashManagementServiceTest.java | 27 | 現金管理(記帳分流: 理論残高只算 CASH) |
| CustomerServiceTest.java | 24 | 顧客検索单元测试 |
| SlipServicePaymentMethodTest.java | 23 | 支払方法(V7) |
| ProductServiceGovernanceTest.java | 23 | **F4** 品目治理(自動作成/確認/**改名のみ ADMIN**) |
| SyncHealthMapperSqlScopeTest.java | 21 | **F5** 同期健全性SQL 口径ガード |
| MapperSqlScopeTest.java | 21 | 集計SQL 口径ガード + **V12 スナップショット守衛** |
| CustomerServiceAdvancedSearchMergeTest.java | 21 | **F4** 高級検索×顧客統合の交差 |
| SlipServiceSlipNoGovernanceTest.java | 19 | 伝票番号ガバナンス |
| TaxReportPreflightTest.java | 18 | プリフライト11検査 |
| SlipPrintServiceTest.java | 18 | 印刷スナップショット・印刷ログ・失敗タスク(F6 後も保留) |
| V11MigrationTest.java | 15 | V11 迁移行为锁定(F4) |
| TaxReportCsvGeneratorTest.java | 15 | CSV 生成 |
| PaymentDueDateCalculatorTest.java | 15 | 支払期日計算 |
| SlipServicePushGapDetectionTest.java | 14 | **V14** push 时点欠番检测 |
| CustomerServiceMergeSearchTest.java | 13 | **F4** 統合後の旧名・旧車号検索 |
| ExpenseAccountNormalizerTest.java | 12 | **F4** 正規化キー(完全一致のみ) |
| SlipServiceRecoveryTest.java | 10 | **F5** 補完入力 `/slips/recover`(409 系守卫) |
| MergeSqlScopeTest.java | 10 | **F4** 顧客統合SQL 規律ガード |
| V14MigrationTest.java | 9 | V14 迁移行为锁定(F5 追补) |
| **F6PermissionBoundaryTest.java** | 9 | **F6 权限边界**: モスボール类级 ADMIN / stats 全 ADMIN / dashboard-v2 当日钳制 / 経費科目全 ADMIN 等 |
| V13MigrationTest.java | 8 | V13 迁移行为锁定(F5) |
| V10MigrationTest.java | 8 | V10 迁移行为锁定(F3) |
| TaxReportMapperSqlScopeTest.java | 8 | 税務 Mapper SQL スコープ |
| JwtAuthFilterVbaPathTest.java | 8 | VBA 白名单/前缀(`/slips/by-no/`)/vbaChannel 放行 |
| V16MigrationTest.java | 6 | **V16 迁移**(現場計量撤去+FIELD_OPERATOR 退役)行为锁定 |
| V12MigrationTest.java | 6 | **V12 迁移**(slip_items.category 快照列)行为锁定 |
| V8MigrationTest.java | 6 | V8 迁移行为锁定 |
| NotificationServiceSyncHealthAlertTest.java | 6 | **F5** 同期異常通知(去重/冷却) |
| V15MigrationTest.java | 5 | **V15 迁移**(category 回填救济)行为锁定 |
| ProductControllerSecurityTest.java | 5 | **F4/F6** 品目改名等 ADMIN(端点整体不是 ADMIN) |
| F4RequestSizeLimitTest.java | 5 | **F4** リクエストサイズ上限 |
| SyncHealthControllerSecurityTest.java | 4 | **F5** 类级 ADMIN+OPERATOR 权限 |
| TaxReportControllerSecurityTest.java | 4 | 类级 ADMIN 权限 |
| ExpenseAccountControllerSecurityTest.java | 4 | **F4/F6** 経費科目全端点 ADMIN |
| SlipControllerRecoverySecurityTest.java | 4 | **F5** `/slips/recover` ADMIN 限定 |
| CustomerSearchFormerIdentityGuardTest.java | 4 | **F4** 旧 identity 検索守卫 |
| V7MigrationBackfillTest.java | 3 | V7 迁移回填行为锁定 |
| TaxReportCsvRegressionTest.java | 3 | 黄金样本逐字节回归 |
| CashManagementControllerSecurityTest.java | 3 | 現金管理权限 |
| PrintMapperSqlScopeTest.java | 2 | 印刷 Mapper SQL 口径ガード(原 FieldOpsMapperSqlScopeTest 的印刷部分) |
| PayableControllerSecurityTest.java | 2 | 買掛金权限 |

其余: AuthServiceTest(7)、StatisticsServiceTest(12)、InventoryServiceTest(5)、InvoiceServiceGenerationTest(13)、InvoicePdfServiceTest(2)、NotificationServicePriceAlertTest(4)、CopperPriceScraperServiceTest(4)、PaymentServiceAllocationGuardTest(7)、GlobalExceptionHandlerTest(4)、SlipServiceBatchNumberingTest(4)、ShipmentService 系列(BillingRule 8/SaleSlipDerivation 14/StatusAutoAdvance 6)、SlipService 系列(ArChain 10/AutoProduct 4/VbaValidation 5)。

**2026-08 新増(数量较多,上表未收录,仅举例说明存在,暂未逐一计数)**: PIN 关卡系列
(`AuthPinServiceTest`/`PinRealtimePolicyTest`/`PinPauseAndPasswordTest`/`OperatorPinSerializationTest`/
`AuthMePinExposureTest`/`PinPolicySaveRoundTripIntegrationTest` 等)、価格中心系列
(`PriceCenterControllerTest`/`PriceCenterSyncServiceTest`/`PriceCenterMappingServiceTest`/
`PriceCenterSyncDispatcherTest`/`ProductPriceCenterSpreadsheetTest`/`PriceCenterCutoverComparisonTest` 等)、
官网公開価格系列(`PublicPriceControllerSecurityTest`/`CatalogWireBuilderTest`/`CatalogWireVectorTest`/
`PublicPricePublicationIntegrationTest`/`PublicPriceRollbackIntegrationTest` 等)、Excel緊急モード系列
(`ExcelEmergencyImportIntegrationTest`/`ExcelEmergencyControllerHttpTest`/
`ExcelEmergencyReminderSchedulerTest`〈2026-10-23 撤去〉)。这些新分类合计贡献了 224−101=123 个新増测试类的大部分。

後端でほかに名前を控えておく価値のあるもの(仓库根 CLAUDE.md の計数コメントから移した): `SyncHealthServiceTest`(106)、
`TaxReportServiceTest`(58)、`SlipServiceCalculationTest`(51)、`ReceivableReminderServiceTest`(16)、`SlipServiceVbaValidationTest`(11、
作廃伝票の VBA 蘇生拒否を含む)、`SlipServiceVoidGuardTest` / `PdfServiceVoidGuardTest`(作廃伝票の層ごとの防護)、`SlipServiceSearchFilterTest`(11、並び替えの白名単と SQL 連結の禁止)、`EntityColumnMappingTest`
(実体字段↔実在列を `schema.sql` と突き合わせる — `schema.sql` は更新が止まって見えるが**有効**)。括弧の数は 2026-08-14 時点。

### 統合テストは `@Testcontainers(disabledWithoutDocker = true)` を必ず付ける

付け忘れると、Docker が無い機器で**そのクラスだけがスキップされずに Error を投げ、
`mvn clean package` を落とす** ——当時は `deploy-backend.sh` が**誰の便でも構築段階で止まった**（2026-12-08 以降、配布の打包はテストを走らせない＝方案 v3 2-2。今は Docker の無い機器での `mvn test`／CI が落ちる）。
2026-09-04 に `CashCloseConcurrencyPostgresIntegrationTest`（兄弟 11 本は全部付いていた）で
実際に踏んだ。朝は Docker が起動していて通っていたので、機器の状態次第で現れる。


### 実 DB のテストは共用容器 `SharedPostgresContainer` を使う

`@Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");`
（自分で Flyway を流す・版を止めるテストは `empty(...)`）。1 JVM に容器 1 つ・クラスごとに新しいデータベースなので隔離は弱まらない。
自前の `new PostgreSQLContainer` を 1 本足すたびに容器起動・全移行・郵便番号 12 万行の取り込みが 1 回ずつ戻る
（#1176 で後端 CI 66 分 → 39 分）。専用容器が要る 6 本は `SharedPostgresContainerGuardTest` の許可表にあり、増やすなら理由を書いてそこへ足す。

### 特に落としてはいけないテスト

- **`TaxReportCsvRegressionTest`** — 黄金样本 `src/test/resources/tax-samples/202606/` の 3 CSV を**逐字节**比对。出力バイトを変える変更は禁止(先に样本を更新し理由を記す)
- **`MapperSqlScopeTest` の V12 系ケース** — `slip_items.category` は記録時スナップショット。
  「products に結合しない」「改名で構成比を狂わせない」「消えた分類でも行を落とさない」
  「凍結前の旧行(category NULL)も COALESCE で受け止め行を捨てない」を固定。
  集計を生きた `products` JOIN に戻すとここが落ちる
- **`MergeSqlScopeTest`** — 顧客統合SQL の規律(付け替え対象・旧identity 退避)を固定
- **`CustomerIdDocumentSqlScopeTest`**(V74) — 身分証写しの SQL 口径。①状態の取得が `image_bytes` を
  選ばない(顧客を開くたびに数 MB を運ばない) ②画像を返すメソッドが**監査を書いてからバイトを読む**
  ③削除が「写しを取った」標記を消さない ④応答の形が完全な番号を持たない。
  ⚠️ 文字列を見るだけで SQL は実行しない(`MapperSqlScopeTest` と同じ限界)
- **`CustomerIdDocumentControllerSecurityTest`**(V74) — ADMIN が付くのは「画像の取得」と「削除」の
  **ちょうど 2 本**。増えると現場が写しを登録できず、減ると画像が誰でも見られる
- **`JwtAuthFilterScannerPathTest`**(V74) — 第 3 の認証通路(`X-Scanner-Key`)。`/poll` は完全一致、
  `/jobs/` だけ前方一致、`/status` は意図的に JWT。VBA 鍵では通らないことも固定
- **`CustomerIdDocumentAuditServiceTest`**(V74) — 監査の極性(書けなければ操作ごと失敗。V22 と同じ)
- **`IdDocumentOcrServiceTest`**(V74) — SKIPPED / FAILED / DONE の分かれ道と、
  **どの結末でも呼び出し元へ例外を返さない**こと(偽クライアントを挿す。本物の API は叩かない)
- **V7〜V32 MigrationTest** — 各フェーズの DDL 動作を固定(適用済V1–V128 は変更禁止、本候補V130/V131は仮番号、次の新 DDL は `V238__`)
  実在するのは V7・V8・V10〜V24・V26・V27・V29〜V32(**V9/V25/V28 と、最新の V33〜V38 は未カバー**)
- **`MigrationVersionRegistryTest`** — 版番号の重複・欠番、および「新 DDL は V◯◯__」と書いた文書が
  実在する最大版+1 を指しているかを機械で突き合わせる。**文書が V17・V18 と二度続けて使用済みの
  番号を配っていた**(従うと Flyway が重複で止まり後端が起動しない)ので、人と文書に頼るのをやめた
- **`F6PermissionBoundaryTest`** — F6 の前台/後台権限分離(メニュー=ルート=API の三層一致の API 層)を固定。
  フロント側の対は `src/navConfig.test.ts`
- **`SyncHealthServiceTest` の走査窓タイリング** — 「3日ぶんの窓が番号軸を**隙間なく・重複なく**敷き詰める」
  「走査窓は `[前日までの高水位+1, 当日の最大]` — 当日の min から始めない」
  「日1の末尾丸ごと喪失も日2の先頭喪失も検出される(旧実装はどちらも取りこぼした)」

## How to Run

```bash
cd scrap-metal-system/excel/scrap-metal-system/backend

# Java 21 必須 (Spring Boot 3.5.8 + Lombok 1.18.36 已验证兼容, CI java-version '21')
export JAVA_HOME=$(/usr/libexec/java_home -v 21)

# 全テスト実行
mvn test

# 特定テストクラス
mvn test -Dtest=SlipServiceCalculationTest
mvn test -Dtest=CustomerServiceTest

# 特定テストメソッド
mvn test -Dtest=SlipServiceCalculationTest#testBasicCalculation
```

⚠️ **`-Dtest=` で1クラスだけ単独実行すると、フルスイートでは通る
`LambdaUpdateWrapper`/`LambdaQueryWrapper` 系のテストが
`MybatisPlusException: can not find lambda cache for this entity` で落ちることがある**
（2026-09-02 実測: `CashManagementServiceTest` 単独実行で9例）。原因は MyBatis-Plus の
列名解決キャッシュが静的(JVM単位)で、フルスイートでは先に走る別クラスの
`@BeforeAll` が埋めてくれるだけで、そのクラス単独では埋まらないため。対象クラス自身の
`@BeforeAll` に `TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new
MybatisConfiguration(), ""), 対象Entity.class)` を足せば実行順に依存しなくなる
（既存8クラスがこのパターン: `grep -rl TableInfoHelper backend/src/test`）。

### 統合テスト（実 DB / Testcontainers）

実 DB を通すテストは **68 クラス**（2026-09-20 実測 `grep -rl '@Testcontainers'`。全体は 400 クラス・`@Test` 4,293 件）。
Mockito を使わず、**本物の PostgreSQL 15 コンテナに Flyway を実際に流して**検証する。
⚠️ 以前ここには「実 DB を通すのは `MonthlyPaymentChainIntegrationTest` 7 例のみ」と書いてあった（2026-08-31 時点）。
その後 1 か月で 68 まで増えた —— **この数字も引用した瞬間から古くなる。必要なら上の grep で数え直すこと。**

```bash
# Docker が要る（起動していれば mvn test に自動で含まれる）
mvn test -Dtest=MonthlyPaymentChainIntegrationTest
```

なぜ必要か: マッパをモックしたテストでは **SQL が一度も実行されない**。
`MonthlyPaymentChainIntegrationTest` を例にすると —— 
ところがオーナー定義の口径「月結/振込は出納帳には載せるが、当日の現金締めには算入しない」は
`sumByDate`(全支払方法)と `sumCashByDate`(CASH のみ)という 2 本の SQL の差でしか表現されていない。
モックした瞬間この差は消えるため、ここを守れるのは実 DB を通すテストだけ。

副産物として **空の DB に V1→V237候補 が最後まで通ること**も毎回保証される（以前は誰も検証していなかった）。

注意点:
- `@Testcontainers(disabledWithoutDocker = true)` — Docker 無しの環境では**丸ごとスキップ**される（ビルドは壊れない）。CI(ubuntu-latest)には Docker があるので必ず走る。
- `SlipService.create()` は取引日を選べず常に `LocalDateTime.now()` を打刻する（日付指定できるのは VBA 同期経路だけ）。したがって期待値は**必ず今日基準・差分基準**で書くこと。固定日を書くと落ちる。
- 起動には `app.auth.jwt-secret` が要る（`AuthService` の fail-fast ガード）。テスト用ダミーを `@SpringBootTest(properties=…)` で渡している。

### 🔴 SQL 口径ガードは「列が運ばれているか」に全盲 —— 同じ日に 2 回踏んだ（2026-09-19〜20）

このリポジトリの `*SqlScopeTest` 系は **SQL 文字列を比べるだけで、一度も実行しない**。
だから次の 2 種類には**原理的に**気付けない。どちらも<b>構文は正しく、コンパイルも通り、ガードは全部緑</b>だった。

| 何が起きたか | ガードの状態 | 本当の姿 |
|---|---|---|
| V109 が UNIQUE 制約を**部分索引 2 本**へ割った。旧 `ON CONFLICT (customer_id, side)` は対応する制約を失った | 全緑 | 実 DB で**必ず落ちる**（`no unique or exclusion constraint matching`） |
| `attach()` が `id_name` / `id_address` / `id_birth_date` を**一度も運んでいなかった** | 全緑 | 本番の `customer_id_documents.id_name` は **0 件**。OCR は読めていて、運ぶ所だけが無かった |

**判定法**: 変更が「DDL の形」（制約・索引・`ON CONFLICT` の目標）か
「どの列が運ばれるか」（INSERT の列リスト・`DO UPDATE SET`・`SELECT` の列）に触れるなら、
**Testcontainers のテストを 1 本足す**。そして —

🔴 **修正を丸ごと撤回したときに、そのテストが赤くならなければ守っているのは別の物**。
上の 2 例はどちらもこの手で確かめた（部分索引のほうは「旧 `ON CONFLICT` は必ず落ちる」を
テストに書き、列の運搬のほうは修正を戻して 6 例中 4 例が赤になった）。

参考になる 2 本: `CorporateIdDocumentPerContactIntegrationTest`（部分索引）/
`IntakeCarriesOcrNameIntegrationTest`（列の運搬）。

## SlipServiceCalculationTest (38 tests)

### Mocking Strategy
- `@ExtendWith(MockitoExtension.class)` + `@InjectMocks` / `@Mock`
- Mocked: SlipMapper, SlipItemMapper, ProductMapper, CustomerMapper, NotificationService, SlipAuditService
- `slipMapper.nextSlipNo()` -> returns 38851
- `slipMapper.insert()` -> sets id=1L
- `slipItemMapper.insert()` -> sets id=100L+

### Test Structure
```java
@Nested @DisplayName("...")
class XxxTests {
    @Test @DisplayName("...")
    void testXxx() {
        // Given: ProductMapper mock with specific dustRate/unitPrice
        // When: slipService.create(request)
        // Then: ArgumentCaptor<SlipItem> captures inserted items
        //       assertThat(item.getDustDeduction()).isEqualTo(expected)
    }
}
```

### Test Categories

| Category | Tests | 验证内容 |
|----------|-------|---------|
| ダスト引計算 | ~8 | Round(base*rate/100,2) 四舍五入保留2位 |
| 品目金額計算 | ~8 | Math.floor(netWeight*unitPrice) 截断取整 |
| 消費税計算 | ~5 | Math.round(total*10/110) 四舍五入(内税) |
| 正味重量計算 | ~5 | gross-empty-dust-weightDed, 負值=0 |
| 境界値テスト | ~5 | 0重量, 0単価, 极大值, 小数精度 |

### Key Assertions Pattern
```java
// Capture inserted SlipItem
ArgumentCaptor<SlipItem> captor = ArgumentCaptor.forClass(SlipItem.class);
verify(slipItemMapper).insert(captor.capture());
SlipItem item = captor.getValue();

// Verify calculations
assertThat(item.getDustDeduction()).isEqualByComparingTo("1.50");
assertThat(item.getNetWeight()).isEqualByComparingTo("28.50");
assertThat(item.getAmount()).isEqualByComparingTo("855");  // floor(28.50 * 30)
```

## CustomerServiceTest (24 tests)

### Mocked Dependencies
- CustomerMapper, SlipMapper

### Test Categories

| Category | Tests | 验证内容 |
|----------|-------|---------|
| 車号精確検索 | 3 | LIKE ではなく = 使用, 0パディング対応 |
| 顧客名あいまい検索 | 2 | 部分一致, 拼音検索 |
| 高級組合せ検索 | 3 | plateNo+name+region+date |
| 顧客詳細 | 2 | 基本情報+統計+月別+品目構成 |
| 空値・特殊文字 | 3 | null, 空文字, SQLインジェクション防護 |

### Test Structure
```java
@Nested @DisplayName("車号検索")
class PlateNoSearchTests {
    @Test
    void exactMatch() {
        when(customerMapper.selectList(any())).thenReturn(List.of(customer));
        List<CustomerDTO> result = customerService.searchByPlateNo("1234");
        assertThat(result).hasSize(1);
        // Verify exact match (=) not LIKE
    }
}
```

## Frontend Testing

**150 个测试文件**(2026-08-31 `find` 静态实测,并非本次跑 vitest 得到的运行结果)。
`it()`/`test()` 调用静态计数 **2275 处**(同口径 grep 统计,非精确运行用例数)。
旧口径参考: 2026-08-07 曾用 `vitest run` 实测得到 763 例 / 35 文件,该口径已过期
(2026-08 新増约115个测试文件,详见下方"F6 已删"之后的"2026-08 新増"说明)。
多数在 `frontend/src/utils/`,`useSlipTabStore.test.ts` / `useSlipActionStore.test.ts`
在 `frontend/src/stores/`,`client.test.ts` 在 `frontend/src/api/`,`navConfig.test.ts` 在
`frontend/src/`,渲染测试(`*.render.test.tsx` 等)多在 `frontend/src/pages/`、`frontend/src/components/`。

> **node 環境で動く**(jsdom 無し)。`localStorage` が要るテストは import より前に最小実装を
> `globalThis` へ差す(`draftStorage.test.ts` の形)。ただし **zustand persist の再水和は
> それでも動かない**(保存値が読まれない・`store.persist` も生えない)ので、
> persist の水和そのものはテストで守れない — 実ブラウザで確認すること。

> `vite.config.ts` 的 `test.exclude` 里有 `**/.claude/**`。别删 —— 并行会话会在 `frontend/.claude/worktrees/` 下建工作树,不排除的话同一批测试会被数两遍(曾经 393→790)。
**F6 已删**: weighing.test.ts(36)、shipmentCalculation.test.ts(18)。

**2026-08 新増(数量较多,下表未收录,仅举例说明存在,暂未逐一计数)**: PIN 关卡系列
(`PinGate.render.test.tsx`/`PinPromptModal.render.test.tsx`/`SetPinPage.render.test.tsx`/
`PinSettingsPage.render.test.tsx`/`pinProtectedRoutes.test.ts`/`pinPause.test.ts`/`pinExit.test.ts` 等)、
価格中心系列(`ProductPriceCenterPage.test.tsx`/`PriceCenterPage.test.tsx`/
`priceCenterDisplayMode.test.ts`/`priceCenterTemplate.test.ts`/`api/priceCenter.test.ts` 等)、
官网公開価格系列(`PublicPricePage.modeState.test.tsx`/`utils/publicPrice.test.ts`/
`navConfig.publicPrices.test.tsx` 等)、Excel緊急モード系列(`ExcelEmergencyBanner.test.tsx`〈2026-10-23 撤去〉)、
出納帳統計区系列(`LedgerStatsPanel.render.test.tsx`/`cashLedgerStats.test.ts`/
`CashLedgerPage.facet.render.test.tsx`/`CashLedgerPage.rangeSwitch.render.test.tsx`/
`cashLedgerUnconfirmedSalesPartner.test.ts`/`cashLedgerPending.test.ts`/`cashLedgerMisfiled.test.ts` 等)。

伝票入力まわりで名前を控えておくもの(仓库根 CLAUDE.md から移した): `slipItemColumns`(幅予算)、`slipActionOptions`(作廃の操作)、
`client.test.ts`(blob 409 復号)、`slipSortColumns`(並び替え白名単の前後端 1 対 1)、`slipItemDetail`(詳細欄の折畳)、
`slipFormHookOrder`(`guardEdit` の宣言順と依存配列)、`idDocumentSlipWiring.guard.test.ts`(`?raw` で SlipForm の接線を固定)。

| File | Tests | 说明 |
|------|-------|------|
| syncHealth.test.ts | 115 | F5 标签/色调/新鲜度/期间 clamp(+V14 心跳/通知相关) |
| taxReport.test.ts | 37 | F2 税理士報告(不再含 epoch guard) |
| customerMerge.test.ts | 35 | F4 統合前警告・実行可否 |
| payables.test.ts | 23 | F1 買掛金 |
| plateValidation.test.ts | 21 | 分類番号バリデーション |
| **navConfig.test.ts** | 18 | **F6** 导航/权限唯一数据源: 角色可见性・fail-closed・landingPath・canAccess・移动端 tab |
| expenseAccounts.test.ts | 17 | F4 科目グルーピング |
| calculation.test.ts | 17 | 核心伝票計算(VBA一致) |
| batchPrint.test.ts | 11 | 連続印刷の状態遷移(F6 後も保留) |
| epochGuard.test.ts | 7 | 共用の陳腐化レスポンスガード |

```bash
cd scrap-metal-system/excel/scrap-metal-system/frontend
npm run test        # vitest run (一次性)
npm run test:watch  # vitest (监听模式)
npm run lint        # ESLint (CI 门禁: 0 error 必须)
npm run typecheck   # tsc -b --noEmit
npm run build       # 构建验证
```

## Golden Sample Byte Regression (税務CSV)

- 固定装置: `backend/src/test/resources/tax-samples/202606/`(3 个 CSV: 売上記録/仕入記録/経費一覧)
- `TaxReportCsvRegressionTest` 将生成结果与黄金样本**逐字节**比对
- **规则: 字节输出不得改变** — 任何改动 CSV 生成逻辑的变更必须先更新黄金样本并说明理由
- 迁移行为由 `V7MigrationBackfillTest` / `V8MigrationTest` / `V10MigrationTest`–`V32MigrationTest`(V25・V28 除く)锁定

## CI 门禁

- 后端: `mvn -B verify`(Java 21, CI java-version '21')
- 前端: `npm run lint`(0 error)+ `npm run build`

## Coverage

- No coverage report configured (no jacoco plugin in pom.xml)
- Test focus: core calculation logic and search logic
- Notification / PDF / Scraper 已有对应测试类: NotificationServicePriceAlertTest、InvoicePdfServiceTest、CopperPriceScraperServiceTest

## Testing Conventions

1. Use `@DisplayName` for Japanese/Chinese test descriptions
2. Use `@Nested` classes to group related tests
3. Mock all database and external service dependencies
4. Use `ArgumentCaptor` to verify saved entity values
5. Use `assertThat` (AssertJ) for fluent assertions
6. Use `isEqualByComparingTo` for BigDecimal comparisons
7. Use `lenient()` for mocks not used in every test

## Adding New Tests

Template:
```java
@ExtendWith(MockitoExtension.class)
@DisplayName("XxxService テスト")
class XxxServiceTest {

    @Mock private XxxMapper xxxMapper;
    @InjectMocks private XxxService xxxService;

    @Nested @DisplayName("機能名")
    class FeatureTests {
        @Test @DisplayName("テスト内容の説明")
        void testDescription() {
            // Given
            when(xxxMapper.selectList(any())).thenReturn(List.of(...));
            // When
            var result = xxxService.method(params);
            // Then
            assertThat(result).satisfies(r -> {
                assertThat(r.getField()).isEqualTo(expected);
            });
        }
    }
}
```

## Important: Calculation Test Sync

When modifying calculation logic, ALL THREE must stay in sync:
1. `util/SlipLineCalculator.java` -> `compute()`（`SlipService.calculateAndBuildItem()` は委譲だけ・2026-10-05 搬出）
2. `frontend/src/utils/calculation.ts` -> `calculateLine()`
3. `SlipServiceCalculationTest.java` -> verify test expectations

V128（#430）は確定・配布済みで変更不可。本候補 V130/V131 は規則Aの仮番号・未配布、合流前に内容と番号を確定する。本番は2026-09-30引継ぎ時SSMでV128を実測したが、配布前には再実測する。
