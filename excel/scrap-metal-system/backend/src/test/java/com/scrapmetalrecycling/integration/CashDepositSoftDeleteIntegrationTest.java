package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.CashCodedException;
import com.scrapmetalrecycling.mapper.CashDepositMapper;
import com.scrapmetalrecycling.service.CashChangeTimelineService;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.CashReplenishService;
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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V167（大王 2026-10-19「想删就删，误删了也能撤回」・乙）: ② の補充を消す＝隠すだけ。
 * 消した行はどの合計（② の累計・日結・経費帳＝税理士・統計）にも入らず、戻すとまた入る。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 補充を消す＝隠す・戻す（V167・実 DB）")
class CashDepositSoftDeleteIntegrationTest {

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

    @Autowired CashReplenishService replenish;
    @Autowired CashManagementService cash;
    @Autowired CashChangeTimelineService timeline;
    @Autowired CashDepositMapper deposits;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger DAY_SEQ = new AtomicInteger(0);

    private static LocalDate freshDay() {
        return LocalDate.now().minusDays(1400 + DAY_SEQ.incrementAndGet());
    }

    private static Map<String, Object> add(int y10000, int y1000) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("yen10000", y10000);
        m.put("yen1000", y1000);
        return m;
    }

    private static String key() {
        return UUID.randomUUID().toString();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> rows(Map<String, Object> body) {
        return (List<Map<String, Object>>) body.get("rows");
    }

    /** 流水の中で金額が amount の行の id（流水の並びに頼らない） */
    private static Long idOf(Map<String, Object> body, String amount) {
        return rows(body).stream().filter(r -> new BigDecimal(r.get("amount").toString()).compareTo(new BigDecimal(amount)) == 0)
                .map(r -> ((Number) r.get("id")).longValue()).findFirst().orElseThrow();
    }

    private static Map<String, Object> rowOf(Map<String, Object> body, Long id) {
        return rows(body).stream().filter(r -> ((Number) r.get("id")).longValue() == id).findFirst().orElseThrow();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> cancelled(Map<String, Object> body) {
        return (List<Map<String, Object>>) body.get("cancelled");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Integer> totals(Map<String, Object> body) {
        return (Map<String, Integer>) body.get("totals");
    }

    private BigDecimal summaryDeposits(LocalDate day) {
        return (BigDecimal) cash.getDailySummary(day).get("totalDeposits");
    }

    @Test
    @DisplayName("消すと行は残るが隠れる: ② の累計・日結・日の合計・期間の合計・統計から外れ、戻すと全部に戻る（金額・枚数・時刻はそのまま）")
    void deletedRowLeavesEveryTotalAndRestoreBringsItBack() {
        LocalDate day = freshDay();
        replenish.add(day, add(1, 0), null, key(), "甲");
        replenish.add(day, add(2, 5), null, key(), "甲");
        Long id = idOf(replenish.today(day), "25000");
        String timeBefore = String.valueOf(rowOf(replenish.today(day), id).get("time"));
        assertThat(summaryDeposits(day)).isEqualByComparingTo("35000");

        cash.deleteDeposit(id, "乙", "二重に記録");

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_deposits WHERE id = ?", Integer.class, id))
                .as("行は消えない（隠すだけ）").isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT deleted_by FROM cash_deposits WHERE id = ?", String.class, id)).isEqualTo("乙");
        Map<String, Object> today = replenish.today(day);
        assertThat(rows(today)).hasSize(1);
        assertThat(totals(today).get("yen10000")).isEqualTo(1);
        assertThat(totals(today).get("yen1000")).isEqualTo(0);
        assertThat(summaryDeposits(day)).as("日結の ②").isEqualByComparingTo("10000");
        assertThat(deposits.sumByDate(day)).isEqualByComparingTo("10000");
        assertThat(deposits.sumPurchaseFundByDate(day)).isEqualByComparingTo("10000");
        assertThat(deposits.sumByDateRange(day, day)).as("統計（ダッシュボードの現金フロー）の入金").isEqualByComparingTo("10000");
        assertThat(deposits.sumPurchaseFundByDateRange(day, day)).isEqualByComparingTo("10000");
        assertThat(deposits.findByDateRange(day, day)).extracting(d -> d.getId()).doesNotContain(id);
        assertThat(deposits.findLiveById(id)).isNull();
        assertThat(deposits.selectById(id)).as("BaseMapper は絞らない —— だから業務では findLiveById").isNotNull();

        Map<String, Object> c = cancelled(today).get(0);
        assertThat(c.get("restorable")).isEqualTo(true);
        assertThat(replenish.checkRestorable(id)).isEqualTo(day);

        cash.restoreDeposit(id, "丙", null);

        today = replenish.today(day);
        assertThat(rows(today)).hasSize(2);
        assertThat(String.valueOf(rowOf(today, id).get("time"))).as("時刻はそのまま").isEqualTo(timeBefore);
        assertThat(totals(today).get("yen10000")).isEqualTo(3);
        assertThat(totals(today).get("yen1000")).isEqualTo(5);
        assertThat(cancelled(today)).as("戻した行は「取り消した」に出さない").isEmpty();
        assertThat(summaryDeposits(day)).isEqualByComparingTo("35000");
        assertThat(deposits.sumByDateRange(day, day)).isEqualByComparingTo("35000");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_audit_log WHERE entity_type='DEPOSIT' AND action='RESTORE' AND entity_id = ?",
                Integer.class, id)).isEqualTo(1);
    }

    @Test
    @DisplayName("税理士の経費帳: 経費用の入金（EXPENSE_FUND）を消すと経費帳の入金合計・件数・期首から外れ、戻すと入る")
    void expenseLedgerSkipsDeletedFundAndCountsItAfterRestore() {
        LocalDate day = freshDay();
        LocalDate next = day.plusDays(1);
        Long fund = cash.addDeposit(day, new BigDecimal("8000"), "EXPENSE_FUND", "甲", "経費").getId();
        assertThat(deposits.sumExpenseLedgerBetween(day, next)).isEqualByComparingTo("8000");

        cash.deleteDeposit(fund, "乙");
        assertThat(deposits.sumExpenseLedgerBetween(day, next)).isEqualByComparingTo("0");
        assertThat(deposits.countExpenseLedgerBetween(day, next)).isZero();
        assertThat(deposits.findExpenseFundByDateRange(day, day)).isEmpty();
        assertThat(deposits.sumExpenseLedgerBeforeDate(next).subtract(deposits.sumExpenseLedgerBeforeDate(day)))
                .isEqualByComparingTo("0");

        cash.restoreDeposit(fund, "丙", "誤って消した");
        assertThat(deposits.sumExpenseLedgerBetween(day, next)).isEqualByComparingTo("8000");
        assertThat(deposits.countExpenseLedgerBetween(day, next)).isEqualTo(1);
        assertThat(deposits.findExpenseFundByDateRange(day, day)).hasSize(1);
    }

    @Test
    @DisplayName("消す→戻す→消す: 「取り消した」は 1 行だけ。二重の消す・二重の戻すは監査を 1 本ずつしか書かない。戻せないもの（生きている・経費用）は 404")
    void deleteRestoreDeleteShowsOneCancelledRow() {
        LocalDate day = freshDay();
        replenish.add(day, add(1, 0), null, key(), "甲");
        Long id = ((Number) rows(replenish.today(day)).get(0).get("id")).longValue();
        assertThatThrownBy(() -> replenish.checkRestorable(id)).as("生きている行は戻せない")
                .isInstanceOfSatisfying(CashCodedException.class, e -> assertThat(e.getCode()).isEqualTo("REPLENISH_NOT_FOUND"));

        cash.deleteDeposit(id, "乙", "a");
        cash.deleteDeposit(id, "乙", "a"); // 二重クリック
        assertThat(cash.restoreDeposit(id, "丙", null)).isNotNull();
        assertThat(cash.restoreDeposit(id, "丙", null)).as("二重の戻す").isNull();
        cash.deleteDeposit(id, "丁", "b");

        assertThat(cancelled(replenish.today(day))).hasSize(1)
                .first().satisfies(c -> {
                    assertThat(c.get("cancelledBy")).isEqualTo("丁");
                    assertThat(c.get("reason")).isEqualTo("b");
                });
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_audit_log WHERE entity_type='DEPOSIT' AND action='DELETE' AND entity_id = ?",
                Integer.class, id)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_audit_log WHERE entity_type='DEPOSIT' AND action='RESTORE' AND entity_id = ?",
                Integer.class, id)).isEqualTo(1);

        Long fund = cash.addDeposit(day, new BigDecimal("5000"), "EXPENSE_FUND", "甲", "経費").getId();
        cash.deleteDeposit(fund, "乙");
        assertThatThrownBy(() -> replenish.checkRestorable(fund)).as("② の戻すは補充の行だけ（経費用は別の財布）")
                .isInstanceOf(CashCodedException.class);
    }

    @Test
    @DisplayName("消した行は訂正できない（旧ページも v3 も）。冪等キーの再送は消した後でも新しい行を作らない")
    void deletedRowCannotBeEditedAndKeyReplayStaysIdempotent() {
        LocalDate day = freshDay();
        String k = key();
        replenish.add(day, add(1, 0), null, k, "甲");
        Long id = ((Number) rows(replenish.today(day)).get(0).get("id")).longValue();
        cash.deleteDeposit(id, "乙", "x");

        assertThatThrownBy(() -> replenish.edit(id, Map.of("yen10000", 2), "直す", "丙"))
                .isInstanceOfSatisfying(CashCodedException.class, e -> assertThat(e.getCode()).isEqualTo("REPLENISH_NOT_FOUND"));
        assertThatThrownBy(() -> cash.updateDeposit(id, day, new BigDecimal("20000"), "", "丙"))
                .isInstanceOf(IllegalArgumentException.class);

        replenish.add(day, add(1, 0), null, k, "甲"); // 同じキーの再送
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_deposits WHERE deposit_date = ?", Integer.class, day)).isEqualTo(1);
        assertThat(rows(replenish.today(day))).isEmpty();
    }

    @Test
    @DisplayName("負になる消す・戻すも止めない（草稿 v3）: 面額が負なら negative で知らせるだけ")
    void negativeTotalsAreReportedNotRefused() {
        LocalDate day = freshDay();
        replenish.add(day, add(2, 0), null, key(), "甲");
        Long plus = idOf(replenish.today(day), "20000");
        replenish.replenish(day, add(1, 0), key(), null, "甲"); // 2 → 1（−1 の流水）
        Long minus = idOf(replenish.today(day), "-10000");

        cash.deleteDeposit(plus, "乙", "x"); // 足した行を消すと −1 —— 止めない
        assertThat(totals(replenish.today(day)).get("yen10000")).isEqualTo(-1);
        assertThat(replenish.today(day).get("negative")).isEqualTo(List.of("yen10000"));
        cash.restoreDeposit(plus, "乙", null);
        assertThat(replenish.today(day).get("negative")).isEqualTo(List.of());
        cash.deleteDeposit(minus, "乙", "減らしは誤り");
        assertThat(totals(replenish.today(day)).get("yen10000")).isEqualTo(2);
        cash.deleteDeposit(plus, "乙", "全部誤り");
        assertThat(totals(replenish.today(day)).get("yen10000")).isEqualTo(0);
        cash.restoreDeposit(minus, "丙", null); // 減らした行だけ戻すと −1 —— 止めない
        assertThat(totals(replenish.today(day)).get("yen10000")).isEqualTo(-1);
        assertThat(deposits.findLiveById(minus)).as("止めずに戻っている").isNotNull();
        assertThat(replenish.today(day).get("negative")).isEqualTo(List.of("yen10000"));
        cash.restoreDeposit(plus, "丙", null);
        assertThat(totals(replenish.today(day)).get("yen10000")).isEqualTo(1);
    }

    @Test
    @DisplayName("今日の変更: 足した＋消した＋戻した で、あるべき残高の動きが足した分に合う（監査の無い旧い入金も）")
    @SuppressWarnings("unchecked")
    void timelineNetsAddDeleteRestore() {
        LocalDate day = freshDay();
        replenish.add(day, add(1, 0), null, key(), "甲");
        Long id = ((Number) rows(replenish.today(day)).get(0).get("id")).longValue();
        Long legacy = cash.addDeposit(day, new BigDecimal("3000"), "ADDITIONAL", "甲", "旧ページの入金").getId();
        cash.deleteDeposit(id, "乙", "x");
        cash.deleteDeposit(legacy, "乙");
        cash.restoreDeposit(id, "丙", null);

        List<Map<String, Object>> items = (List<Map<String, Object>>) timeline.timeline(day).get("items");
        assertThat(items).extracting(m -> m.get("kind")).contains("REPLENISH_RESTORE");
        BigDecimal net = BigDecimal.ZERO;
        for (Map<String, Object> m : items) {
            Object d = m.get("expectedDelta");
            if (d != null) net = net.add(new BigDecimal(d.toString()));
        }
        assertThat(net).as("生きているのは 1 万だけ（旧い 3 千は足して消した＝0）").isEqualByComparingTo("10000");
    }

    @Test
    @DisplayName("決算後に戻す: 「決算後に修正あり」の件数と明細に REPLENISH_RESTORE が出る")
    @SuppressWarnings("unchecked")
    void restoreAfterCloseShowsInPostCloseChanges() throws Exception {
        LocalDate day = freshDay();
        replenish.add(day, add(1, 0), null, key(), "甲");
        replenish.add(day, add(1, 0), null, key(), "甲");
        Long id = ((Number) rows(replenish.today(day)).get(1).get("id")).longValue();
        cash.deleteDeposit(id, "乙", "x");
        BigDecimal expected = (BigDecimal) cash.getDailySummary(day).get("expectedRemaining");
        cash.saveCashCount(day, com.scrapmetalrecycling.entity.DailyCashCount.builder()
                .yen10000(expected.intValue() / 10000).closedBy("甲").expectedTotalSeen(expected).build());
        assertThat(cash.getDailySummary(day).get("postCloseChanges")).isNull();

        Thread.sleep(20);
        cash.restoreDeposit(id, "丙", null);
        Map<String, Object> post = (Map<String, Object>) cash.getDailySummary(day).get("postCloseChanges");
        assertThat(post).isNotNull();
        assertThat(((Number) post.get("count")).intValue()).isEqualTo(1);
        assertThat((List<Map<String, Object>>) post.get("items")).extracting(m -> m.get("kind")).containsExactly("REPLENISH_RESTORE");
    }
}
