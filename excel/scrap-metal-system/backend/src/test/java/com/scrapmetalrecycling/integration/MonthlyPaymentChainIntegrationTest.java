package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.PurchasePayable;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PurchasePayableMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 月結（MONTHLY）伝票の全链路を、本物の PostgreSQL 15 + 実 Flyway(V1→V20) で通す統合テスト。
 *
 * <h2>なぜ実 DB が要るのか</h2>
 * 他の単体テストは Mockito でマッパを差し替えるため、SQL は一度も実行されない。
 * ところがオーナーが定めた口径——
 *
 * <blockquote>
 * 「月結/振込は<b>出納帳には入れる</b>（票は出す）。ただし<b>その日の清算には算入しない</b>。
 *  現金が実際に出ていった伝票だけが当日の締めの対象」
 * </blockquote>
 *
 * ——は、{@code sumByDate}（全支払方法）と {@code sumCashByDate}（CASH のみ）という
 * 2 本の SQL の差だけで表現されている。マッパをモックした瞬間この差は消えるので、
 * ここを守れるテストは実 DB を通すものしか存在しない。
 *
 * <h2>検証する連鎖</h2>
 * <pre>
 *   伝票作成(MONTHLY) → 印刷(PRINTED) → 記帳(LEDGER_CONFIRMED)
 *     ├─ 出納帳         : 行が立つ（payment_method=MONTHLY のスナップショット付き）
 *     ├─ 当日の現金締め : 影響ゼロ（理論残高が 1 円も動かない）
 *     └─ 買掛金         : UNPAID で立ち、期日は顧客の締日/支払日ルール
 * </pre>
 *
 * 同じ日に CASH 伝票も 1 枚通し、そちらは現金締めを動かすことを対にして確認する。
 * 「両方とも動かない」実装でも「両方とも動く」実装でも落ちるようにするため、
 * 片側だけの断言では不十分だという判断。
 *
 * <p>Docker が無い環境では丸ごとスキップされる（{@code disabledWithoutDocker}）。
 * CI（ubuntu-latest）には Docker があるので、そこでは必ず実行される。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        // AuthService は JWT_SECRET 未設定なら起動を止める（本番の fail-fast ガード）。
        // このテストは HTTP を一切通さずサービス層を直接叩くので、
        // 起動を通すためだけのダミー。実運用の秘密とは無関係。
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 月結伝票は出納帳に載るが当日の現金締めには入らない（実 DB）")
class MonthlyPaymentChainIntegrationTest {

    @Container
    @SuppressWarnings("resource") // コンテナのライフサイクルは Testcontainers 拡張が持つ
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        // 空の DB なので baseline は不要 — V1 から順に全部流して、
        // マイグレーション自体が通ることもこのテストの副産物として保証する。
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired CashManagementService cashManagementService;
    @Autowired CustomerMapper customerMapper;
    @Autowired SlipMapper slipMapper;
    @Autowired CashLedgerEntryMapper ledgerMapper;
    @Autowired PurchasePayableMapper purchasePayableMapper;

    /** 顧客名・車号の衝突で他のテストと干渉しないよう連番を振る */
    private static final AtomicInteger SEQ = new AtomicInteger(0);

    // ---------------------------------------------------------------- 補助

    private Customer newCustomer(String label, Integer closingDay, Integer paymentDay,
                                 String defaultPaymentMethod) {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("統合テスト" + label + n);
        c.setPlateNo(String.format("%04d", 1000 + n));
        c.setDefaultPaymentMethod(defaultPaymentMethod);
        c.setClosingDay(closingDay);
        c.setPaymentDay(paymentDay);
        customerMapper.insert(c);
        assertThat(c.getId()).as("顧客が採番されること").isNotNull();
        return c;
    }

    /**
     * Web の伝票入力は取引日を選べない — {@code SlipService.create()} は常に
     * {@code LocalDateTime.now()} を打刻する（日付を指定できるのは VBA 同期経路だけ）。
     * したがってこのテストの伝票は必ず「今日」に落ちる。日付を固定した期待値を書くと
     * 実行日によって落ちるので、判定は常に今日基準・差分基準で書く。
     */
    private static final LocalDate TODAY = LocalDate.now();

    /** 総重量 100kg・単価 25円 → 正味 100kg・金額 2500円・内税 227円 の 1 品目伝票 */
    private CreateSlipRequest slipRequest(Customer customer, LocalDate date, String paymentMethod) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("統合テスト鉄");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("25"));

        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(date.toString());
        req.setCustomerId(customer.getId());
        req.setCustomerName(customer.getName());
        req.setPlateNo(customer.getPlateNo());
        req.setOperatorName("統合テスト操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod(paymentMethod);
        req.setItems(List.of(item));
        return req;
    }

    /** 作成 → 印刷 → 記帳 まで一気に通す */
    private SlipDTO createPrintAndConfirm(Customer customer, LocalDate date, String paymentMethod) {
        SlipDTO created = slipService.create(slipRequest(customer, date, paymentMethod));
        slipService.markAsPrinted(created.getId(), paymentMethod);
        slipService.confirmLedgerEntry(created.getSlipNo());
        return created;
    }

    private BigDecimal money(Map<String, Object> summary, String key) {
        Object v = summary.get(key);
        assertThat(v).as("日次サマリに " + key + " が含まれること").isNotNull();
        return new BigDecimal(v.toString());
    }

    // ------------------------------------------------------- 本体

    @Nested
    @DisplayName("月結の全链路")
    class MonthlyChain {

        @Test
        @DisplayName("記帳すると 伝票=LEDGER_CONFIRMED / 出納帳に行 / 買掛金 UNPAID の3つが同時に立つ")
        void monthlySlipProducesLedgerRowAndPayable() {
            // 月末締め・翌月末払いの顧客
            Customer customer = newCustomer("月結", 31, 31, "MONTHLY");
            LocalDate date = TODAY;

            SlipDTO created = createPrintAndConfirm(customer, date, "MONTHLY");

            // --- 金額が VBA 準拠で計算されていること（実 DB に落ちた値で確認）
            Slip stored = slipMapper.selectById(created.getId());
            assertThat(stored.getTotalAmount())
                    .as("金額 = floor(正味100kg × 単価25円)")
                    .isEqualByComparingTo("2500");
            assertThat(stored.getTaxAmount())
                    .as("内税 = round(2500 × 10 / 110)")
                    .isEqualByComparingTo("227");

            // --- 伝票の状態
            assertThat(stored.getStatus()).isEqualTo("LEDGER_CONFIRMED");
            assertThat(stored.getLedgerConfirmedAt()).isNotNull();
            assertThat(stored.getPaymentMethod())
                    .as("記帳分流の権威フィールドが MONTHLY のまま残ること")
                    .isEqualTo("MONTHLY");

            // --- 出納帳には「載る」（オーナー: 票は出す）
            List<CashLedgerEntry> entries = ledgerMapper.findByDate(date);
            assertThat(entries)
                    .as("月結でも出納帳には1行立つ")
                    .extracting(CashLedgerEntry::getSlipNo)
                    .contains(created.getSlipNo());
            CashLedgerEntry entry = entries.stream()
                    .filter(e -> created.getSlipNo().equals(e.getSlipNo()))
                    .findFirst().orElseThrow();
            assertThat(entry.getPaymentMethod())
                    .as("支払方法のスナップショットが行に焼き付いていること"
                            + "（後から顧客既定を変えても当日の締めが揺れないための前提）")
                    .isEqualTo("MONTHLY");
            assertThat(entry.getAmount()).isEqualByComparingTo("2500");

            // --- 買掛金が立つ（来月払う債務）
            PurchasePayable payable = purchasePayableMapper.findBySlipId(created.getId());
            assertThat(payable).as("月結は買掛金を計上する").isNotNull();
            assertThat(payable.getStatus()).isEqualTo("UNPAID");
            assertThat(payable.getAmount()).isEqualByComparingTo("2500");
            assertThat(payable.getPaidAmount()).isEqualByComparingTo("0");
            assertThat(payable.getCustomerId()).isEqualTo(customer.getId());
            assertThat(payable.getDueDate())
                    .as("月末締め・月末払いの顧客 → 期日は必ず翌月末。"
                            + "伝票日は常に今日なので、締月は当月で確定する")
                    .isEqualTo(YearMonth.from(TODAY).plusMonths(1).atEndOfMonth());
        }

        @Test
        @DisplayName("当日の現金締めは 1 円も動かない — 理論残高が記帳前後で同じ")
        void monthlySlipDoesNotMoveTheDailyCashClose() {
            Customer customer = newCustomer("月結締め", 31, 31, "MONTHLY");
            LocalDate date = TODAY;

            Map<String, Object> before = cashManagementService.getDailySummary(date);
            BigDecimal expectedBefore = money(before, "expectedRemaining");

            SlipDTO created = createPrintAndConfirm(customer, date, "MONTHLY");

            Map<String, Object> after = cashManagementService.getDailySummary(date);

            assertThat(money(after, "expectedRemaining"))
                    .as("オーナー定義: 月結は今日の清算に算入しない。"
                            + "現金はまだ出ていないので理論残高は動いてはならない")
                    .isEqualByComparingTo(expectedBefore);

            assertThat(money(after, "totalCashSlipPayments"))
                    .as("現金口径には入らない")
                    .isEqualByComparingTo(money(before, "totalCashSlipPayments"));

            assertThat(money(after, "totalSlipPayments"))
                    .as("だが出納帳の総額には載る（票は出る）")
                    .isEqualByComparingTo(money(before, "totalSlipPayments").add(new BigDecimal("2500")));

            assertThat(created.getSlipNo()).isNotNull();
        }

        @Test
        @DisplayName("同日の現金伝票は逆に現金締めを動かす — 2本の SQL が本当に別口径だと示す対照")
        void cashSlipOnTheSameDayDoesMoveTheCashClose() {
            LocalDate date = TODAY;
            Customer monthlyCustomer = newCustomer("対照月結", 31, 31, "MONTHLY");
            Customer cashCustomer = newCustomer("対照現金", null, null, "CASH");

            Map<String, Object> before = cashManagementService.getDailySummary(date);

            createPrintAndConfirm(monthlyCustomer, date, "MONTHLY");
            createPrintAndConfirm(cashCustomer, date, "CASH");

            Map<String, Object> after = cashManagementService.getDailySummary(date);

            // 出納帳には 2 枚とも載る → 総額は +5000
            assertThat(money(after, "totalSlipPayments"))
                    .as("出納帳は全支払方法を記録する")
                    .isEqualByComparingTo(money(before, "totalSlipPayments").add(new BigDecimal("5000")));

            // 現金として出ていったのは 1 枚だけ → 現金口径は +2500
            assertThat(money(after, "totalCashSlipPayments"))
                    .as("現金口径に入るのは CASH の 1 枚だけ")
                    .isEqualByComparingTo(money(before, "totalCashSlipPayments").add(new BigDecimal("2500")));

            // 理論残高は現金分だけ減る
            assertThat(money(after, "expectedRemaining"))
                    .as("理論残高は CASH の 2500 円だけ減る")
                    .isEqualByComparingTo(money(before, "expectedRemaining").subtract(new BigDecimal("2500")));
        }

        @Test
        @DisplayName("現金伝票には買掛金を立てない（その場で払い終わっているため）")
        void cashSlipDoesNotCreatePayable() {
            Customer customer = newCustomer("現金", null, null, "CASH");
            LocalDate date = TODAY;

            SlipDTO created = createPrintAndConfirm(customer, date, "CASH");

            assertThat(purchasePayableMapper.findBySlipId(created.getId()))
                    .as("CASH は債務を残さない")
                    .isNull();
        }

        @Test
        @DisplayName("二重記帳は弾かれる（冪等キー = slip_id）— 買掛金の二重計上を防ぐ最後の砦")
        void doubleConfirmIsRejected() {
            Customer customer = newCustomer("二重", 31, 31, "MONTHLY");
            LocalDate date = TODAY;

            SlipDTO created = createPrintAndConfirm(customer, date, "MONTHLY");

            // VBA 向けの入口なので例外ではなく status で返る（Excel 側は例外を扱えない）。
            // 呼び分けの契約そのものを固定しておく — ここが例外に変わると VBA が黙って止まる。
            Map<String, Object> second = slipService.confirmLedgerEntry(created.getSlipNo());
            assertThat(second.get("status")).isEqualTo("ALREADY_EXISTS");

            // サービス層の直接入口（Web の記帳ボタン）は逆に例外で弾く
            assertThatThrownBy(() -> cashManagementService.confirmSlipToLedgerDetailed(created.getId()))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("既に出納帳へ記入済み");

            assertThat(ledgerMapper.findByDate(date).stream()
                    .filter(e -> created.getSlipNo().equals(e.getSlipNo())).count())
                    .as("出納帳の行は 1 本のまま").isEqualTo(1L);
        }
    }

    @Nested
    @DisplayName("作廃時の巻き戻し")
    class VoidRollback {

        @Test
        @DisplayName("未払いの月結伝票を作廃すると 出納帳・買掛金の両方が取り消される")
        void voidingAnUnpaidMonthlySlipCancelsLedgerAndPayable() {
            Customer customer = newCustomer("作廃", 31, 31, "MONTHLY");
            LocalDate date = TODAY;

            SlipDTO created = createPrintAndConfirm(customer, date, "MONTHLY");
            Long slipId = created.getId();

            slipService.delete(slipId, "統合テスト作廃", "統合テスト操作員");

            assertThat(slipMapper.selectById(slipId).getStatus()).isEqualTo("VOID");

            assertThat(ledgerMapper.findByDate(date))
                    .as("作廃した伝票は出納帳から消える（オーナー: 間違えた伝票は消して出納帳を計算し直す）")
                    .extracting(CashLedgerEntry::getSlipNo)
                    .doesNotContain(created.getSlipNo());

            PurchasePayable payable = purchasePayableMapper.findBySlipId(slipId);
            assertThat(payable)
                    .as("買掛金の行自体は監査のため残る")
                    .isNotNull();
            assertThat(payable.getStatus())
                    .as("だが CANCELLED になり、支払対象からは外れる")
                    .isEqualTo("CANCELLED");
        }
    }

    @Nested
    @DisplayName("マイグレーション")
    class Migration {

        @Test
        @DisplayName("空の DB に V1→V20 が最後まで通り、伝票が 1 枚書ける")
        void flywayAppliesCleanlyOnAnEmptyDatabase() {
            // このテストが動いている時点で Flyway は完走している（起動時に失敗すれば
            // コンテキストが立たない）。ここでは「通ったあとの DB が実際に使える」ことまで見る。
            Customer customer = newCustomer("移行", null, null, "CASH");
            SlipDTO created = slipService.create(
                    slipRequest(customer, TODAY, "CASH"));

            assertThat(created.getSlipNo()).as("採番が機能すること").isNotNull().isPositive();
            Slip stored = slipMapper.selectById(created.getId());
            assertThat(stored.getStatus()).isEqualTo("SAVED");
            assertThat(stored.getVersion())
                    .as("V17 の楽観ロック列が新規伝票で 0 に初期化されること")
                    .isEqualTo(0);
            assertThat(stored.getCreatedAt()).isNotNull().isBefore(LocalDateTime.now().plusMinutes(1));
        }
    }
}
