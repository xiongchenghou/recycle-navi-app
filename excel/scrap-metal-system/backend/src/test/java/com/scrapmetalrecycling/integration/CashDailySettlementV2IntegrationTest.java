package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.CashCodedException;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.DailyCashCount;
import com.scrapmetalrecycling.mapper.CashAuditLogMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.CashSpentService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.service.StatisticsService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 現金日結 新口径（大王 2026-10-08）を実 DB で固定する:
 * 初期資金は手填（面額×枚数・DB の CHECK で合計と一致）／式＝初期資金＋補充−実付額（買掛現金は入れない）／
 * 旧式で結算済みの日は旧式のまま／結算はサーバが権威的に再計算（409・400 の code）／跨画面で数字が割れない。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 現金日結 新口径（実 DB）")
class CashDailySettlementV2IntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired CashManagementService cash;
    @Autowired CashSpentService spent;
    @Autowired StatisticsService statistics;
    @Autowired CustomerMapper customerMapper;
    @Autowired CashAuditLogMapper auditMapper;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private static final AtomicInteger DAY_SEQ = new AtomicInteger(0);

    /** テスト同士で日を共有しない（結算の有無が日の式を決めるため）。常に過去の日を 1 日ずつ使う */
    private static LocalDate freshDay() {
        return LocalDate.now().minusDays(30 + 3 * DAY_SEQ.incrementAndGet());
    }

    private Customer customer() {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("日結新口径" + n);
        c.setPlateNo(String.format("%04d", 5000 + n));
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 合計が amount 円の現金仕入を保存・印刷・記入し、出納帳の記入日を {@code day} へ移す */
    private SlipDTO ledgerSlipOn(LocalDate day, int amount) {
        Customer c = customer();
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("日結鉄");
        item.setGrossWeight(new BigDecimal(amount));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(BigDecimal.ONE);
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now().toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("日結テスト");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        SlipDTO s = slipService.create(req);
        slipService.markAsPrinted(s.getId(), "CASH");
        slipService.confirmLedgerEntry(s.getSlipNo());
        jdbc.update("UPDATE cash_ledger_entries SET entry_date = ? WHERE slip_id = ?", day, s.getId());
        return s;
    }

    private void deposit(LocalDate day, int amount) {
        jdbc.update("INSERT INTO cash_deposits (deposit_date, deposit_time, amount, deposit_type, operator_name) "
                + "VALUES (?, now(), ?, 'ADDITIONAL', 'テスト')", day, amount);
    }

    private static Map<String, Integer> den(int y10000, int y1000, int y100) {
        Map<String, Integer> m = new LinkedHashMap<>();
        m.put("yen10000", y10000);
        m.put("yen1000", y1000);
        m.put("yen100", y100);
        return m;
    }

    // ---------------------------------------------------------------- 初期資金（面額）

    @Test
    @DisplayName("初期資金は面額×枚数で手填でき、合計は面額から決まる。summary.opening に面額が出る")
    void openingByDenominations() {
        LocalDate day = freshDay();
        cash.setOpeningDenominations(day, den(3, 2, 5), "朝の釣り銭", "操作員甲");
        Map<String, Object> summary = cash.getDailySummary(day);
        @SuppressWarnings("unchecked")
        Map<String, Object> opening = (Map<String, Object>) summary.get("opening");
        assertThat(((BigDecimal) opening.get("amount"))).isEqualByComparingTo("32500"); // 30000+2000+500
        assertThat(opening.get("source")).isEqualTo("MANUAL");
        assertThat(opening.get("hasDenominations")).isEqualTo(true);
        @SuppressWarnings("unchecked")
        Map<String, Object> denominations = (Map<String, Object>) opening.get("denominations");
        assertThat(denominations.get("yen10000")).isEqualTo(3);
        assertThat(denominations.get("yen1000")).isEqualTo(2);
        assertThat(denominations.get("yen100")).isEqualTo(5);
        assertThat(opening.get("notes")).isEqualTo("朝の釣り銭");
        assertThat(summary.get("formulaVersion")).isEqualTo(3);
        // メモを省いて直すと既存のメモを残す
        cash.setOpeningDenominations(day, den(1, 0, 0), null, "操作員乙");
        @SuppressWarnings("unchecked")
        Map<String, Object> again = (Map<String, Object>) cash.getDailySummary(day).get("opening");
        assertThat(((BigDecimal) again.get("amount"))).isEqualByComparingTo("10000");
        assertThat(again.get("notes")).isEqualTo("朝の釣り銭");
    }

    @Test
    @DisplayName("DB の CHECK: 面額ありの行は amount が面額の合計と一致しないと入らない／枚数の上限も DB が守る")
    void databaseConstraintsHoldTheDenominationTotal() {
        LocalDate day = freshDay();
        cash.setOpeningDenominations(day, den(1, 0, 0), null, "操作員甲");
        assertThatThrownBy(() -> jdbc.update(
                "UPDATE daily_cash_openings SET amount = 99999 WHERE business_date = ?", day))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(
                "UPDATE daily_cash_openings SET yen_1 = 1000000, amount = 10000 + 1000000 WHERE business_date = ?", day))
                .isInstanceOf(DataIntegrityViolationException.class);
        // サービス側の入口でも同じ上限（1,000,000 枚）を拒む
        assertThatThrownBy(() -> cash.setOpeningDenominations(freshDay(), den(1_000_000, 0, 0), null, "操作員甲"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> cash.setOpeningDenominations(freshDay(), den(-1, 0, 0), null, "操作員甲"))
                .isInstanceOf(IllegalArgumentException.class);
        Map<String, Integer> unknown = den(1, 0, 0);
        unknown.put("yen2000", 1);
        assertThatThrownBy(() -> cash.setOpeningDenominations(freshDay(), unknown, null, "操作員甲"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("合計だけの旧行はそのまま読め、合計で直すと面額なしへ戻る（面額列は 0）")
    void legacyTotalOnlyRowStaysReadableAndTotalEditClearsDenominations() {
        LocalDate day = freshDay();
        jdbc.update("INSERT INTO daily_cash_openings (business_date, amount, set_by, set_at) VALUES (?, 80000, '旧', now())", day);
        @SuppressWarnings("unchecked")
        Map<String, Object> opening = (Map<String, Object>) cash.getDailySummary(day).get("opening");
        assertThat(((BigDecimal) opening.get("amount"))).isEqualByComparingTo("80000");
        assertThat(opening.get("hasDenominations")).isEqualTo(false);
        cash.setOpeningDenominations(day, den(2, 0, 0), null, "操作員甲");
        cash.setOpeningBalance(day, new BigDecimal("55000"), "合計で直した", "操作員甲");
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT amount, has_denominations, yen_10000 FROM daily_cash_openings WHERE business_date = ?", day);
        assertThat(((BigDecimal) row.get("amount"))).isEqualByComparingTo("55000");
        assertThat(row.get("has_denominations")).isEqualTo(false);
        assertThat(((Number) row.get("yen_10000")).intValue()).isZero();
    }

    // ---------------------------------------------------------------- 式（新式）

    @Test
    @DisplayName("新式（第 3 版）: 初期資金（手填）＋補充−伝票合計（印紙代は決算のときに取り出す）。前日の実測は承継せず、没填は 0（source=EMPTY）。買掛現金は入れない")
    void newFormulaUsesManualOpeningAndNetCashSpent() {
        LocalDate day = freshDay();
        // 前日に結算済みの実測がある（承継されないことを見る）
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at) "
                + "VALUES (?, 777000, 777000, 0, 'テスト', now())", day.minusDays(1));
        deposit(day, 100_000);
        ledgerSlipOn(day, 60_000); // 実付 59,800
        ledgerSlipOn(day, 20_000); // 実付 20,000

        Map<String, Object> empty = cash.getDailySummary(day);
        @SuppressWarnings("unchecked")
        Map<String, Object> o = (Map<String, Object>) empty.get("opening");
        assertThat(o.get("source")).isEqualTo("EMPTY");
        assertThat((BigDecimal) o.get("amount")).isEqualByComparingTo("0");
        assertThat((BigDecimal) o.get("referenceCarried")).as("参考表示だけ（式には入れない）").isEqualByComparingTo("777000");
        assertThat(o.get("referenceCarriedDate")).isEqualTo(day.minusDays(1).toString());
        assertThat(o).as("面額の無い旧行（枚数が全部 0）は枚数を返さない＝画面は写さない").doesNotContainKey("referenceCarriedDenominations");
        assertThat((BigDecimal) empty.get("midDeposits")).isEqualByComparingTo("100000");
        assertThat((BigDecimal) empty.get("purchaseSpent")).as("③＝伝票合計").isEqualByComparingTo("80000");
        assertThat((BigDecimal) empty.get("stampDeductionTotal")).isEqualByComparingTo("200");
        assertThat(empty.get("stampCount")).isEqualTo(1);
        assertThat((BigDecimal) empty.get("cashSlipLedgerAmount")).isEqualByComparingTo("80000");
        assertThat((BigDecimal) empty.get("totalCashSlipPayments")).as("互換字段も ③ と同じ伝票合計").isEqualByComparingTo("80000");
        assertThat((BigDecimal) empty.get("expectedRemaining")).isEqualByComparingTo("20000"); // 0+100000-80000（印紙 200 は取り出した後）
        assertThat(empty).as("新式の日に前日未締めの警告は出さない").doesNotContainKey("prevCloseWarning");
        assertThat(empty).as("前日が締めてあれば締め忘れは無い").doesNotContainKey("prevUnsettled");

        cash.setOpeningDenominations(day, den(5, 0, 0), null, "操作員甲"); // 50,000
        assertThat((BigDecimal) cash.getDailySummary(day).get("expectedRemaining")).isEqualByComparingTo("70000");
    }

    @Test
    @DisplayName("前回の結算の ④ の枚数を opening に返す（読み取りだけ・式には入れない）。間の未結算の日は飛ばして最も近い結算")
    void openingReturnsLatestSettlementDenominations() {
        LocalDate day = freshDay();
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at, "
                + "yen_10000, yen_1000, yen_100) VALUES (?, 32300, 32300, 0, 'テスト', now(), 3, 2, 3)", day.minusDays(2));

        Map<String, Object> s = cash.getDailySummary(day);
        @SuppressWarnings("unchecked")
        Map<String, Object> o = (Map<String, Object>) s.get("opening");
        assertThat(o.get("referenceCarriedDate")).isEqualTo(day.minusDays(2).toString());
        @SuppressWarnings("unchecked")
        Map<String, Object> den = (Map<String, Object>) o.get("referenceCarriedDenominations");
        assertThat(den).containsEntry("yen10000", 3).containsEntry("yen1000", 2).containsEntry("yen100", 3).containsEntry("yen5000", 0);
        assertThat(o.get("source")).as("書き込まない").isEqualTo("EMPTY");
        assertThat((BigDecimal) s.get("expectedRemaining")).as("式には入れない").isEqualByComparingTo("0");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM daily_cash_openings WHERE business_date = ?", Integer.class, day)).isZero();
    }

    @Test
    @DisplayName("初期資金を手で決めた時の「前回の結算の残り」を返す。決めた後に前の日を入れ直すと referenceCarried だけ変わる（画面の「この金額にする」の材料・書き込まない）")
    void openingRemembersCarriedAtSet() {
        LocalDate day = freshDay();
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at, "
                + "yen_10000, yen_1000, yen_100) VALUES (?, 32300, 32300, 0, 'テスト', now(), 3, 2, 3)", day.minusDays(1));
        cash.setOpeningDenominations(day, den(3, 2, 3), null, "操作員甲");
        @SuppressWarnings("unchecked")
        Map<String, Object> o = (Map<String, Object>) cash.getDailySummary(day).get("opening");
        assertThat((BigDecimal) o.get("carriedAtSet")).isEqualByComparingTo("32300");
        assertThat(o.get("carriedFromAtSet")).isEqualTo(day.minusDays(1).toString());

        jdbc.update("UPDATE daily_cash_counts SET counted_total = 42300, yen_10000 = 4 WHERE count_date = ?", day.minusDays(1));
        @SuppressWarnings("unchecked")
        Map<String, Object> after = (Map<String, Object>) cash.getDailySummary(day).get("opening");
        assertThat((BigDecimal) after.get("referenceCarried")).isEqualByComparingTo("42300");
        assertThat((BigDecimal) after.get("carriedAtSet")).as("決めた時の控えは動かない").isEqualByComparingTo("32300");
        assertThat((BigDecimal) after.get("amount")).as("保存した初期資金は勝手に変えない").isEqualByComparingTo("32300");
    }

    @Test
    @DisplayName("前回の結算の面額の合計が実測合計と合わなければ、面額は返さない（日付だけ）")
    void openingOmitsDenominationsWhenTheyDoNotAddUp() {
        LocalDate day = freshDay();
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at, "
                + "yen_10000, yen_1000, yen_100) VALUES (?, 40000, 40000, 0, 'テスト', now(), 3, 2, 3)", day.minusDays(2));

        @SuppressWarnings("unchecked")
        Map<String, Object> o = (Map<String, Object>) cash.getDailySummary(day).get("opening");
        assertThat(o.get("referenceCarriedDate")).isEqualTo(day.minusDays(2).toString());
        assertThat(o).doesNotContainKey("referenceCarriedDenominations");
    }

    @Test
    @DisplayName("前回の結算が ¥0（面額も全部 0）なら、面額は返さない（¥0 を写さない）")
    void openingOmitsDenominationsWhenAllZero() {
        LocalDate day = freshDay();
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at) "
                + "VALUES (?, 0, 0, 0, 'テスト', now())", day.minusDays(2));

        @SuppressWarnings("unchecked")
        Map<String, Object> o = (Map<String, Object>) cash.getDailySummary(day).get("opening");
        assertThat(o.get("referenceCarriedDate")).isEqualTo(day.minusDays(2).toString());
        assertThat(o).doesNotContainKey("referenceCarriedDenominations");
    }

    // ---------------------------------------------------------------- 歴史（旧式）

    @Test
    @DisplayName("新式: 締め忘れの日（現金の動きあり）は prevUnsettled で知らせるだけ。警告文は出さず、式も変えない")
    void newFormulaReportsUnsettledGapReadOnly() {
        LocalDate day = freshDay();
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at) "
                + "VALUES (?, 30000, 30000, 0, 'テスト', now())", day.minusDays(2));
        ledgerSlipOn(day.minusDays(1), 10_000);   // 締めていない前日に現金の買取
        deposit(day, 50_000);

        Map<String, Object> s = cash.getDailySummary(day);
        assertThat(s).doesNotContainKey("prevCloseWarning");
        @SuppressWarnings("unchecked")
        Map<String, Object> gap = (Map<String, Object>) s.get("prevUnsettled");
        assertThat(gap).containsEntry("lastClosed", day.minusDays(2).toString())
                .containsEntry("from", day.minusDays(1).toString())
                .containsEntry("to", day.minusDays(1).toString());
        assertThat((BigDecimal) s.get("expectedRemaining")).as("式は今日の分だけ").isEqualByComparingTo("50000");
    }

    @Test
    @DisplayName("旧式で結算済みの日は、結算した当時の式のまま（前回実測の承継・印紙なし・数字は動かない）")
    void closedLegacyDayKeepsTheOldFormula() {
        LocalDate day = freshDay();
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at) "
                + "VALUES (?, 50000, 50000, 0, 'テスト', now())", day.minusDays(1));
        deposit(day, 100_000);
        ledgerSlipOn(day, 60_000); // 旧式では印紙を引かない
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at) "
                + "VALUES (?, 90000, 90000, 0, 'テスト', now())", day); // formula_version は既定 1

        Map<String, Object> s = cash.getDailySummary(day);
        assertThat(s.get("formulaVersion")).isEqualTo(1);
        assertThat((BigDecimal) s.get("openingBalance")).isEqualByComparingTo("50000");
        assertThat(s.get("openingSource")).isEqualTo("CARRY");
        assertThat((BigDecimal) s.get("totalDeposits")).isEqualByComparingTo("100000");
        assertThat((BigDecimal) s.get("totalCashSlipPayments")).as("旧式: 出納帳の記入額のまま").isEqualByComparingTo("60000");
        assertThat((BigDecimal) s.get("stampDeductionTotal")).isEqualByComparingTo("0");
        assertThat((BigDecimal) s.get("expectedRemaining")).isEqualByComparingTo("90000"); // 50000+100000-60000
        assertThat(s.get("openingBalanceDate")).isEqualTo(day.minusDays(1).toString());
        @SuppressWarnings("unchecked")
        Map<String, Object> closed = (Map<String, Object>) s.get("closed");
        assertThat(closed.get("formulaVersion")).isEqualTo(1);
        assertThat((BigDecimal) closed.get("countedTotal")).isEqualByComparingTo("90000");
    }

    // ---------------------------------------------------------------- 結算

    @Test
    @DisplayName("結算: サーバが再計算して保存。式の版 3・組成項・印紙代・closed を返す。画面の見た値と違えば 409 EXPECTED_CHANGED")
    void settleRecomputesStoresComponentsAndDetectsStaleView() {
        LocalDate day = freshDay();
        cash.setOpeningDenominations(day, den(5, 0, 0), null, "操作員甲"); // 50,000
        deposit(day, 100_000);
        ledgerSlipOn(day, 60_000); // 伝票合計 60,000（印紙 200 は決算時に取り出す）→ expected 90,000

        DailyCashCount stale = DailyCashCount.builder().yen10000(9).closedBy("操作員甲")
                .expectedTotalSeen(new BigDecimal("90200")).build(); // 旧い式（第 2 版）で見た値
        assertThatThrownBy(() -> cash.saveCashCount(day, stale)).isInstanceOfSatisfying(CashCodedException.class, e -> {
            assertThat(e.getCode()).isEqualTo("EXPECTED_CHANGED");
            assertThat(e.getStatus().value()).isEqualTo(409);
            assertThat((BigDecimal) e.getExtras().get("expectedTotal")).isEqualByComparingTo("90000");
        });
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM daily_cash_counts WHERE count_date = ?", Integer.class, day))
                .as("409 のときは何も保存しない").isZero();

        cash.markStampOut(day, "操作員甲"); // STEP 1
        DailyCashCount ok = DailyCashCount.builder().yen10000(9).closedBy("操作員甲")
                .expectedTotalSeen(new BigDecimal("90000")).build(); // 90,000 ちょうど
        DailyCashCount saved = cash.saveCashCount(day, ok);
        assertThat(saved.getExpectedTotal()).isEqualByComparingTo("90000");
        assertThat(saved.getDifference()).isEqualByComparingTo("0");
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT formula_version, opening_amount, mid_deposits, purchase_spent, closed_by, stamp_total, stamp_count, stamp_out_by, stamp_out_at "
                        + "FROM daily_cash_counts WHERE count_date = ?", day);
        assertThat(((Number) row.get("formula_version")).intValue()).isEqualTo(3);
        assertThat((BigDecimal) row.get("opening_amount")).isEqualByComparingTo("50000");
        assertThat((BigDecimal) row.get("mid_deposits")).isEqualByComparingTo("100000");
        assertThat((BigDecimal) row.get("purchase_spent")).isEqualByComparingTo("60000");
        assertThat((BigDecimal) row.get("stamp_total")).isEqualByComparingTo("200");
        assertThat(((Number) row.get("stamp_count")).intValue()).isEqualTo(1);
        assertThat(row.get("stamp_out_by")).as("STEP 1 を押した人を決算の行へ写す").isEqualTo("操作員甲");
        assertThat(row.get("stamp_out_at")).isNotNull();
        @SuppressWarnings("unchecked")
        Map<String, Object> closed = (Map<String, Object>) cash.getDailySummary(day).get("closed");
        @SuppressWarnings("unchecked")
        Map<String, Object> comp = (Map<String, Object>) closed.get("components");
        assertThat((BigDecimal) comp.get("purchaseSpent")).isEqualByComparingTo("60000");
        assertThat(closed.get("formulaVersion")).isEqualTo(3);
        @SuppressWarnings("unchecked")
        Map<String, Object> stamp = (Map<String, Object>) closed.get("stamp");
        assertThat((BigDecimal) stamp.get("total")).isEqualByComparingTo("200");
        assertThat(stamp.get("takenBy")).isEqualTo("操作員甲");
    }

    @Test
    @DisplayName("差額≠0 で備考が空は 400 NOTES_REQUIRED、201 字は 400 NOTES_TOO_LONG。差額 0 なら備考は任意")
    void notesRules() {
        LocalDate day = freshDay();
        cash.setOpeningDenominations(day, den(5, 0, 0), null, "操作員甲"); // expected 50,000
        DailyCashCount diffNoNotes = DailyCashCount.builder().yen10000(4).closedBy("甲").notes("  ").build(); // 40,000
        assertThatThrownBy(() -> cash.saveCashCount(day, diffNoNotes)).isInstanceOfSatisfying(CashCodedException.class,
                e -> { assertThat(e.getCode()).isEqualTo("NOTES_REQUIRED"); assertThat(e.getStatus().value()).isEqualTo(400); });
        DailyCashCount tooLong = DailyCashCount.builder().yen10000(4).closedBy("甲").notes("あ".repeat(201)).build();
        assertThatThrownBy(() -> cash.saveCashCount(day, tooLong)).isInstanceOfSatisfying(CashCodedException.class,
                e -> assertThat(e.getCode()).isEqualTo("NOTES_TOO_LONG"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM daily_cash_counts WHERE count_date = ?", Integer.class, day)).isZero();
        DailyCashCount noDiff = DailyCashCount.builder().yen10000(5).closedBy("甲").build();
        assertThat(cash.saveCashCount(day, noDiff).getDifference()).isEqualByComparingTo("0");
        // 200 字ちょうどの備考＋差額ありは通る
        DailyCashCount boundary = DailyCashCount.builder().yen10000(4).closedBy("甲").notes("あ".repeat(200)).build();
        assertThat(cash.saveCashCount(day, boundary).getDifference()).isEqualByComparingTo("-10000");
    }

    @Test
    @DisplayName("旧式で結算済みの日を再保存: 旧式のまま（前日実測の承継・版1・組成項なし）。新式で組み直さない")
    void resavingALegacyDayStaysLegacy() {
        LocalDate day = freshDay();
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at) "
                + "VALUES (?, 50000, 50000, 0, 'テスト', now())", day.minusDays(1));
        deposit(day, 100_000);
        ledgerSlipOn(day, 60_000); // 旧式: 50,000 + 100,000 − 60,000 = 90,000（印紙なし）
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at) "
                + "VALUES (?, 90000, 90000, 0, '旧担当', now())", day);
        DailyCashCount input = DailyCashCount.builder().yen10000(9).closedBy("操作員甲")
                .expectedTotalSeen(new BigDecimal("90000")).build();
        DailyCashCount saved = cash.saveCashCount(day, input);
        assertThat(saved.getExpectedTotal()).as("旧式の期待値のまま").isEqualByComparingTo("90000");
        assertThat(saved.getDifference()).isEqualByComparingTo("0");
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT formula_version, opening_amount, mid_deposits, purchase_spent FROM daily_cash_counts WHERE count_date = ?", day);
        assertThat(((Number) row.get("formula_version")).intValue()).isEqualTo(1);
        assertThat(row.get("opening_amount")).isNull();
        assertThat(row.get("purchase_spent")).isNull();
        assertThat(cash.getDailySummary(day).get("formulaVersion")).isEqualTo(1);
        String detail = jdbc.queryForObject(
                "SELECT detail FROM cash_audit_log WHERE entity_type = 'CASH_COUNT' AND entry_date = ? ORDER BY id DESC LIMIT 1",
                String.class, day);
        assertThat(detail).contains("before:").contains("countedTotal=90000");
    }

    @Test
    @DisplayName("第 2 版で結算済みの日: 再読込も第 2 版の式（実付額）のまま、取消の残高の動きも実付額（印紙込み）で記録する")
    void settledV2DayKeepsNetFormulaAndNetDeltas() {
        LocalDate day = freshDay();
        deposit(day, 100_000);
        SlipDTO slip = ledgerSlipOn(day, 60_000); // 実付 59,800
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at, formula_version) "
                + "VALUES (?, 40200, 40200, 0, 'テスト', now(), 2)", day);

        Map<String, Object> s = cash.getDailySummary(day);
        assertThat(s.get("formulaVersion")).isEqualTo(2);
        assertThat((BigDecimal) s.get("purchaseSpent")).isEqualByComparingTo("59800");
        assertThat((BigDecimal) s.get("expectedRemaining")).isEqualByComparingTo("40200"); // 0+100000-59800

        Long ledgerId = jdbc.queryForObject("SELECT id FROM cash_ledger_entries WHERE slip_id = ?", Long.class, slip.getId());
        cash.cancelLedgerEntry(ledgerId, "操作員甲", "二重に記入");
        String detail = jdbc.queryForObject("SELECT detail FROM cash_audit_log WHERE entity_type = 'LEDGER' AND action = 'CANCEL' "
                + "AND entity_id = ?", String.class, ledgerId);
        assertThat(detail).as("第 2 版の日は実付額で動く").contains("expectedDelta=59800");
    }

    // ---------------------------------------------------------------- 跨画面の一致

    @Test
    @DisplayName("跨画面: 日結（第 3 版）の ③ は伝票合計＝期間 summary／統計／spent-rows の実付額＋印紙代。日結の expected＝初期資金＋期間の expected − 印紙代")
    void screensAgreeOnTheSameNumbers() {
        LocalDate day = freshDay();
        cash.setOpeningDenominations(day, den(2, 0, 0), null, "操作員甲"); // 20,000
        deposit(day, 70_000);
        ledgerSlipOn(day, 80_000);
        ledgerSlipOn(day, 30_000);

        Map<String, Object> daily = cash.getDailySummary(day);
        Map<String, Object> range = cash.getRangeSummary(day, day);
        var dash = statistics.getDashboardV2(day, day).getCashFlow();
        Map<String, Object> rows = cash.spentRows(day);

        BigDecimal opening = (BigDecimal) ((Map<?, ?>) daily.get("opening")).get("amount");
        BigDecimal purchaseSpent = (BigDecimal) daily.get("purchaseSpent");
        BigDecimal stamp = (BigDecimal) daily.get("stampDeductionTotal");
        assertThat(purchaseSpent).as("③＝伝票合計").isEqualByComparingTo("110000");
        BigDecimal net = purchaseSpent.subtract(stamp); // 109,800＝客へ実際に渡した現金
        assertThat((BigDecimal) rows.get("total")).as("spent-rows の合計＝実付額＝③ − 印紙代").isEqualByComparingTo(net);
        assertThat((BigDecimal) range.get("totalCashSlipPayments")).as("期間 summary の払った現金＝同じ実付額").isEqualByComparingTo(net);
        assertThat(range.get("formulaVersion")).as("期間は版 2（実付額）のまま").isEqualTo(2);
        assertThat(dash.getTotalPayments()).as("統計の払った現金＝同じ実付額").isEqualByComparingTo(net);
        // 式: 日結 expected＝初期資金＋期間の expected − 印紙代（取り出した後）、統計の残高＝期間の expected − 費用
        assertThat((BigDecimal) daily.get("expectedRemaining"))
                .isEqualByComparingTo(opening.add((BigDecimal) range.get("expectedRemaining")).subtract(stamp));
        assertThat(dash.getBalance()).isEqualByComparingTo(
                ((BigDecimal) range.get("expectedRemaining")).subtract((BigDecimal) range.get("totalExpenses")));
        // 出納帳の現金合計と印紙の内訳
        assertThat((BigDecimal) daily.get("cashSlipLedgerAmount")).isEqualByComparingTo("110000");
        assertThat((BigDecimal) daily.get("stampDeductionTotal")).isEqualByComparingTo("200");
        assertThat((BigDecimal) rows.get("stampDeductionTotal")).isEqualByComparingTo("200");
        assertThat(spent.rows(day, day)).hasSize(2);
    }

    @Test
    @DisplayName("spent-rows: 実付額・印紙・品目の要約・束の情報を返し、合計は行の実付額の和")
    void spentRowsShape() {
        LocalDate day = freshDay();
        SlipDTO big = ledgerSlipOn(day, 55_000);
        Map<String, Object> result = cash.spentRows(day);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> rows = (List<Map<String, Object>>) result.get("rows");
        assertThat(rows).hasSize(1);
        Map<String, Object> r = rows.get(0);
        assertThat(r.get("slipId")).isEqualTo(big.getId());
        assertThat(big.getCustomerId()).isNotNull();
        assertThat(r.get("customerId")).as("伝票の顧客 id（同名の別人を前端で見分ける）").isEqualTo(big.getCustomerId());
        assertThat((BigDecimal) r.get("ledgerAmount")).isEqualByComparingTo("55000");
        assertThat((BigDecimal) r.get("stampDeduction")).isEqualByComparingTo("200");
        assertThat((BigDecimal) r.get("amount")).isEqualByComparingTo("54800");
        assertThat(r.get("itemsSummary")).isEqualTo("日結鉄");
        assertThat(r.get("paymentMethod")).isEqualTo("CASH");
        @SuppressWarnings("unchecked")
        Map<String, Object> bundle = (Map<String, Object>) r.get("bundle");
        assertThat(bundle.get("size")).isEqualTo(1);
        assertThat((BigDecimal) result.get("total")).isEqualByComparingTo("54800");
    }
}
