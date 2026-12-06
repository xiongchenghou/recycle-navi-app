package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.LedgerAnalyticsDTO;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.service.StatisticsService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 テストの回で作った伝票（{@code slips.is_test}）は、出納帳・税理士 CSV・統計に入れない
 * （大王 2026-09-27 01:0x 草稿 G Q1・BOARD #66 部分 2）。伝票そのものは一覧に出て、見られて、刷れる。
 *
 * <p>出納帳の行は<b>書く</b>（取消・作廃・冪等の経路をそのまま使うため）が、読む側が全部外す。
 * 在庫・買掛金のように<b>現実を動かす物は書かない</b>。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: テストの伝票は出納帳・税理士 CSV・統計に入らない（実 DB・BOARD #66）")
class TestSlipExclusionIntegrationTest {

    @Container
    @SuppressWarnings("resource")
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
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired CashManagementService cash;
    @Autowired CustomerMapper customerMapper;
    @Autowired CashLedgerEntryMapper ledgerMapper;
    @Autowired SlipItemMapper slipItemMapper;
    @Autowired SlipMapper slipMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired StatisticsService statistics;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    /**
     * 申し込む取引日。<b>読むときの日付には使わない</b> —— 業務日は記入・印刷の瞬間に後端が決めるので、
     * CI（UTC）が JST 0 時を跨ぐと、ここで取った日と実際に入った日が 1 日ずれる（2026-10-26 #1143 で
     * 00:00:05 に 2 件赤）。読む日付は {@link #txDate} / {@link #ledgerDate} で<b>入った行から</b>取る。
     */
    private static final LocalDate TODAY = LocalDate.now();

    private Customer newCustomer(String method) {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("試験除外" + n);
        c.setPlateNo(String.format("%04d", 3000 + n));
        c.setDefaultPaymentMethod(method);
        customerMapper.insert(c);
        return c;
    }

    /** 正味 100kg × 単価。金額は単価 × 100 */
    private SlipDTO recorded(String product, int unitPrice, String method, boolean test) {
        Customer c = newCustomer(method);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName(product);
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal(unitPrice));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(TODAY.toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("試験除外操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod(method);
        req.setItems(List.of(item));
        SlipDTO slip = slipService.create(req);
        // テストの回の受付に結ばれた伝票（CounterSessionService.markTestSlip と同じ状態）
        if (test) jdbc.update("UPDATE slips SET is_test = TRUE WHERE id = ?", slip.getId());
        slipService.markAsPrinted(slip.getId(), method);
        cash.confirmSlipToLedgerDetailed(slip.getId());
        return slip;
    }

    private int count(String sql, Object... args) {
        Integer n = jdbc.queryForObject(sql, Integer.class, args);
        return n == null ? 0 : n;
    }

    @Test
    @DisplayName("🔴 出納帳: 記入はできる（iPad を放す合図が立つ）が、一覧・合計・品目別・日別に出ない。在庫・買掛金は書かない")
    void ledgerExcludesTestSlips() {
        SlipDTO live = recorded("除外検証本物", 25, "CASH", false);
        SlipDTO test = recorded("除外検証試験", 600, "CASH", true);
        SlipDTO testTransfer = recorded("除外検証試験振込", 30, "TRANSFER", true);

        // 記入そのものは成立する（#346: iPad は ledger_confirmed_at で放される）
        Slip t = slipMapper.selectById(test.getId());
        assertThat(t.getStatus()).isEqualTo("LEDGER_CONFIRMED");
        assertThat(t.getLedgerConfirmedAt()).isNotNull();

        // 読む側は全部外す（日付は各行が実際に入った日。0 時を跨いでも同じ行を見る）
        LocalDate liveDay = ledgerDate(live);
        assertThat(cash.getLedgerEntries(liveDay)).extracting(CashLedgerEntry::getSlipId).contains(live.getId());
        for (SlipDTO s : List.of(test, testTransfer)) {
            assertThat(cash.getLedgerEntries(ledgerDate(s))).extracting(CashLedgerEntry::getSlipId)
                    .doesNotContain(s.getId());
        }
        assertThat(ledgerMapper.sumByDateRange(liveDay, liveDay)).as("出納帳の合計は本物だけ")
                .isEqualByComparingTo(sumOfLiveLedger(liveDay));
        LocalDate from = min(liveDay, ledgerDate(test), ledgerDate(testTransfer));
        LocalDate to = max(liveDay, ledgerDate(test), ledgerDate(testTransfer));
        assertThat(cash.getLedgerProductSummary(from, to)).extracting(LedgerAnalyticsDTO.ProductSummaryRow::getProductName)
                .contains("除外検証本物").doesNotContain("除外検証試験", "除外検証試験振込");

        // 現実を動かす物は書かない
        assertThat(count("SELECT COUNT(*) FROM inventory_transactions it JOIN cash_ledger_entries c ON c.id = it.ledger_entry_id "
                + "WHERE c.slip_id = ?", test.getId())).as("在庫に入れない").isZero();
        assertThat(count("SELECT COUNT(*) FROM purchase_payables WHERE slip_id = ?", testTransfer.getId()))
                .as("買掛金を立てない").isZero();
        // 陽性対照: 本物の現金伝票は在庫に入っている
        assertThat(count("SELECT COUNT(*) FROM inventory_transactions it JOIN cash_ledger_entries c ON c.id = it.ledger_entry_id "
                + "WHERE c.slip_id = ?", live.getId())).isPositive();

        // 取り消しもそのまま効く
        cash.cancelLedgerBySlipId(test.getId());
        assertThat(slipMapper.selectById(test.getId()).getStatus()).isEqualTo("PRINTED");
    }

    @Test
    @DisplayName("🔴 統計・税理士 CSV の元: テストの伝票は入らない。伝票の一覧には出る")
    void statsAndTaxExcludeButListingsKeep() {
        SlipDTO live = recorded("統計検証本物", 25, "CASH", false);
        SlipDTO test = recorded("統計検証試験", 40, "CASH", true);
        // 窓は 2 枚が実際に入った取引日から取る（0 時を跨いでも 2 枚とも窓に入る）
        LocalDateTime from = min(txDate(live), txDate(test)).atStartOfDay();
        LocalDateTime to = max(txDate(live), txDate(test)).plusDays(1).atStartOfDay();

        List<Map<String, Object>> byProduct = slipItemMapper.aggregateByProduct(from, to);
        assertThat(byProduct).extracting(r -> String.valueOf(r.get("product_name")))
                .contains("統計検証本物").doesNotContain("統計検証試験");

        assertThat(slipMapper.findPurchaseInRangeForTaxReport(from, to)).extracting(Slip::getId)
                .contains(live.getId()).doesNotContain(test.getId());

        assertThat(slipMapper.findByDateRange(from, to)).extracting(Slip::getId)
                .as("一覧には出る（見られる・刷れる）").contains(live.getId(), test.getId());
    }

    @Test
    @DisplayName("🔴 今日の画面（件数・仕入の金額）にテストの伝票を入れない")
    void todayDashboardExcludesTestSlips() {
        var before = statistics.getTodayDashboard();
        recorded("今日検証本物", 11, "CASH", false);
        recorded("今日検証試験", 13, "CASH", true);
        var after = statistics.getTodayDashboard();
        assertThat(after.getTotalSlipsToday() - before.getTotalSlipsToday()).as("件数は本物の 1 枚だけ増える").isEqualTo(1);
        assertThat(after.getTotalAmountToday().subtract(before.getTotalAmountToday())).as("金額は本物の 1,100 円だけ増える")
                .isEqualByComparingTo("1100");
    }

    /** 伝票が実際に入った取引日（後端が決めた業務日） */
    private LocalDate txDate(SlipDTO slip) {
        return slipMapper.selectById(slip.getId()).getTransactionDate().toLocalDate();
    }

    /** 出納帳の行が実際に入った日 */
    private LocalDate ledgerDate(SlipDTO slip) {
        return jdbc.queryForObject("SELECT entry_date FROM cash_ledger_entries WHERE slip_id = ? ORDER BY id LIMIT 1",
                LocalDate.class, slip.getId());
    }

    private static LocalDate min(LocalDate... ds) {
        return java.util.Arrays.stream(ds).min(LocalDate::compareTo).orElseThrow();
    }

    private static LocalDate max(LocalDate... ds) {
        return java.util.Arrays.stream(ds).max(LocalDate::compareTo).orElseThrow();
    }

    private BigDecimal sumOfLiveLedger(LocalDate day) {
        BigDecimal s = jdbc.queryForObject("SELECT COALESCE(SUM(c.amount),0) FROM cash_ledger_entries c "
                + "JOIN slips s ON s.id = c.slip_id WHERE c.entry_date = ? AND NOT s.is_test "
                + "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE'", BigDecimal.class, day);
        return s == null ? BigDecimal.ZERO : s;
    }
}
