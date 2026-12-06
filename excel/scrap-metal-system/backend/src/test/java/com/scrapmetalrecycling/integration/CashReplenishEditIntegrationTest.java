package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.CashCodedException;
import com.scrapmetalrecycling.config.RetiredCashDenominationException;
import com.scrapmetalrecycling.entity.DailyCashCount;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.CashReplenishService;
import com.scrapmetalrecycling.service.CashSettlementDraftService;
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
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** v3（大王 2026-10-16）: 「＋ 補充する」・補充 1 行の訂正／取消（理由必須・履歴）・決算後に ①② を直したときの postCloseChanges */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 補充 1 行の訂正・取消と決算後の変更（v3・実 DB）")
class CashReplenishEditIntegrationTest {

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
    @Autowired CashSettlementDraftService drafts;
    @Autowired CashManagementService cash;
    @Autowired JdbcTemplate jdbc;
    @Autowired javax.sql.DataSource dataSource;

    private static final AtomicInteger DAY_SEQ = new AtomicInteger(0);

    private static LocalDate freshDay() {
        return LocalDate.now().minusDays(700 + DAY_SEQ.incrementAndGet());
    }

    private static Map<String, Object> target(int y10000, int y1000, int y100) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("yen10000", y10000);
        m.put("yen1000", y1000);
        m.put("yen100", y100);
        return m;
    }

    private static String key() {
        return UUID.randomUUID().toString();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Integer> totals(Map<String, Object> body) {
        return (Map<String, Integer>) body.get("totals");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> rows(Map<String, Object> body) {
        return (List<Map<String, Object>>) body.get("rows");
    }

    // ------------------------------------------------------------------ 補充の累計
    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> cancelled(Map<String, Object> body) {
        return (List<Map<String, Object>>) body.get("cancelled");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> history(Map<String, Object> row) {
        return (List<Map<String, Object>>) row.get("history");
    }

    private static Map<String, Object> add(int y10000, int y1000, int y100) {
        return target(y10000, y1000, y100);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> postClose(LocalDate day) {
        return (Map<String, Object>) cash.getDailySummary(day).get("postCloseChanges");
    }

    private void settle(LocalDate day) {
        BigDecimal expected = (BigDecimal) cash.getDailySummary(day).get("expectedRemaining");
        DailyCashCount c = DailyCashCount.builder().yen10000(expected.intValue() / 10000).closedBy("甲")
                .notes(expected.remainder(new BigDecimal("10000")).signum() == 0 ? null : "端数")
                .expectedTotalSeen(expected).build();
        cash.saveCashCount(day, c);
    }

    // ------------------------------------------------------------------ ＋ 補充する

    @Test
    @DisplayName("＋ 補充する: 入れた枚数を 1 行で足す（累計ではなく増分）。メモ省略は「現金補充」、同じキーの再送は二重にしない、0 枚は 400")
    void addRecordsOneRowPerReplenish() {
        LocalDate day = freshDay();
        Map<String, Object> first = replenish.add(day, add(1, 0, 0), null, key(), "甲");
        Map<String, Object> second = replenish.add(day, add(1, 5, 0), "金庫から", key(), "乙");
        assertThat(rows(second)).hasSize(2);
        assertThat(totals(second).get("yen10000")).isEqualTo(2);
        assertThat(totals(second).get("yen1000")).isEqualTo(5);
        assertThat((BigDecimal) second.get("totalAmount")).isEqualByComparingTo("25000");
        assertThat(rows(second).get(0).get("notes")).isEqualTo("金庫から");
        assertThat(rows(first).get(0).get("notes")).isEqualTo("現金補充");
        String k = key();
        replenish.add(day, add(0, 1, 0), null, k, "甲");
        replenish.add(day, add(0, 1, 0), null, k, "甲");
        assertThat(rows(replenish.today(day))).as("再送は 1 行").hasSize(3);
        assertThatThrownBy(() -> replenish.add(day, add(0, 0, 0), null, key(), "甲")).isInstanceOf(IllegalArgumentException.class);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_audit_log WHERE entity_type='DEPOSIT' AND action='REPLENISH' AND entry_date = ?",
                Integer.class, day)).isEqualTo(3);
        assertThat((BigDecimal) cash.getDailySummary(day).get("midDeposits")).isEqualByComparingTo("26000");
    }

    // ------------------------------------------------------------------ 1 行の訂正

    @Test
    @DisplayName("まとめての訂正: 枚数と金額が変わり、履歴に前後の枚数・金額・理由・人が残る。理由は任意（草稿 v3）")
    void editKeepsHistoryReasonOptional() {
        LocalDate day = freshDay();
        replenish.add(day, add(3, 0, 0), null, key(), "甲");
        Long id = ((Number) rows(replenish.today(day)).get(0).get("id")).longValue();
        Map<String, Object> fix = new LinkedHashMap<>();
        fix.put("yen10000", 2);
        fix.put("yen1000", 4);
        Map<String, Object> after = replenish.edit(id, fix, "数え違い", "乙");
        Map<String, Object> row = rows(after).get(0);
        assertThat((BigDecimal) row.get("amount")).isEqualByComparingTo("24000");
        assertThat((BigDecimal) after.get("totalAmount")).isEqualByComparingTo("24000");
        assertThat(history(row)).hasSize(1);
        Map<String, Object> h = history(row).get(0);
        assertThat(h.get("by")).isEqualTo("乙");
        assertThat(h.get("reason")).isEqualTo("数え違い");
        assertThat((BigDecimal) h.get("beforeAmount")).isEqualByComparingTo("30000");
        assertThat((BigDecimal) h.get("amount")).isEqualByComparingTo("24000");
        @SuppressWarnings("unchecked") Map<String, Integer> before = (Map<String, Integer>) h.get("before");
        @SuppressWarnings("unchecked") Map<String, Integer> afterCounts = (Map<String, Integer>) h.get("after");
        assertThat(before.get("yen10000")).isEqualTo(3);
        assertThat(afterCounts.get("yen10000")).isEqualTo(2);
        assertThat(afterCounts.get("yen1000")).isEqualTo(4);
        assertThat((BigDecimal) cash.getDailySummary(day).get("midDeposits")).isEqualByComparingTo("24000");
        // 全部 0 は訂正ではなく取消
        assertThatThrownBy(() -> replenish.edit(id, Map.of("yen10000", 0, "yen1000", 0), "x", "乙"))
                .isInstanceOf(IllegalArgumentException.class);
        // 理由なしでも直せる。履歴の理由は null
        Map<String, Object> again = replenish.edit(id, Map.of("yen10000", 1), "  ", "丙");
        Map<String, Object> h2 = history(rows(again).get(0)).get(1);
        assertThat(h2.get("by")).isEqualTo("丙");
        assertThat(h2.get("reason")).isNull();
        assertThat((BigDecimal) rows(again).get(0).get("amount")).isEqualByComparingTo("10000");
    }

    @Test
    @DisplayName("訂正で累計が負になっても止めない（草稿 v3）。行と監査が変わり negative に出る")
    void editThatMakesTheCumulativeNegativeIsReported() {
        LocalDate day = freshDay();
        replenish.replenish(day, target(5, 0, 0), key(), null, "甲");
        replenish.replenish(day, target(3, 0, 0), key(), null, "甲"); // −2
        List<Map<String, Object>> r = rows(replenish.today(day));
        Long posId = ((Number) r.get(1).get("id")).longValue();
        Map<String, Object> after = replenish.edit(posId, Map.of("yen10000", 1), "減らす", "乙");
        assertThat(jdbc.queryForObject("SELECT yen_10000 FROM cash_deposits WHERE id = ?", Integer.class, posId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_audit_log WHERE entity_type='DEPOSIT' AND action='UPDATE' AND entity_id = ?",
                Integer.class, posId)).isEqualTo(1);
        assertThat(after.get("negative")).isEqualTo(List.of("yen10000"));
    }

    // ------------------------------------------------------------------ 1 行の取消

    @Test
    @DisplayName("1 件の取消（理由つき）: 痕跡の cancelled に理由が残る。理由は任意（草稿 v3）・経費資金の行・無い行は止める")
    void deleteWithReasonKeepsTheReason() {
        LocalDate day = freshDay();
        replenish.add(day, add(1, 0, 0), null, key(), "甲");
        Long id = ((Number) rows(replenish.today(day)).get(0).get("id")).longValue();
        assertThat(replenish.checkDeletable(id, "")).as("理由なしでも消せる").isEqualTo(day);
        assertThat(replenish.checkDeletable(id, "二重に記録")).isEqualTo(day);
        cash.deleteDeposit(id, "乙", "二重に記録");
        Map<String, Object> c = cancelled(replenish.today(day)).get(0);
        assertThat(c.get("reason")).isEqualTo("二重に記録");
        assertThat(c.get("cancelledBy")).isEqualTo("乙");
        @SuppressWarnings("unchecked") Map<String, Integer> delta = (Map<String, Integer>) c.get("delta");
        assertThat(delta.get("yen10000")).as("理由を足しても面額の痕跡は読める").isEqualTo(1);

        Long fund = cash.addDeposit(day, new BigDecimal("5000"), "EXPENSE_FUND", "甲", "経費").getId();
        assertThatThrownBy(() -> replenish.checkDeletable(fund, "x")).isInstanceOfSatisfying(CashCodedException.class,
                e -> assertThat(e.getCode()).isEqualTo("REPLENISH_NOT_FOUND"));
        assertThatThrownBy(() -> replenish.checkDeletable(id, "x")).as("取り消し済み").isInstanceOf(CashCodedException.class);
    }

    /**
     * 別の接続で日の鍵を握り、edit／delete が「行を読んだ後・鍵を待っている」状態になったところで行を書き換えて放す。
     * 鍵の後の読み直しが一級キャッシュに当たると、古い枚数・金額で監査を書く（#878 Codex P1・A P1）。
     */
    private void whileHoldingDayLock(LocalDate day, Long id, Runnable call) throws Exception {
        try (java.sql.Connection holder = dataSource.getConnection()) {
            holder.setAutoCommit(false);
            try (var st = holder.prepareStatement("SELECT pg_advisory_xact_lock(hashtext(?))")) {
                st.setString(1, CashManagementService.dayLockKey(day));
                st.execute();
            }
            ExecutorService pool = Executors.newSingleThreadExecutor();
            try {
                Future<?> f = pool.submit(call);
                long until = System.currentTimeMillis() + 10_000;
                while (jdbc.queryForObject("SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted", Integer.class) == 0) {
                    assertThat(System.currentTimeMillis()).as("呼び出しが日の鍵で待つ").isLessThan(until);
                    Thread.sleep(20);
                }
                try (var st = holder.prepareStatement("UPDATE cash_deposits SET yen_10000 = 3, amount = 30000 WHERE id = ?")) {
                    st.setLong(1, id);
                    st.executeUpdate();
                }
                holder.commit();
                f.get(10, java.util.concurrent.TimeUnit.SECONDS);
            } finally {
                pool.shutdownNow();
            }
        }
    }

    @Test
    @DisplayName("並行: 鍵待ちの間に別端末が枚数を直したら、訂正の before と取消の監査は直した後の値（一級キャッシュの古い行を使わない）")
    void editAndDeleteRereadTheRowAfterTheDayLock() throws Exception {
        LocalDate day = freshDay();
        replenish.add(day, add(1, 0, 0), null, key(), "甲");
        Long id = ((Number) rows(replenish.today(day)).get(0).get("id")).longValue();
        whileHoldingDayLock(day, id, () -> replenish.edit(id, Map.of("yen10000", 2), "数え直し", "乙"));
        String editDetail = jdbc.queryForObject(
                "SELECT detail FROM cash_audit_log WHERE entity_type = 'DEPOSIT' AND entity_id = ? AND action = 'UPDATE'", String.class, id);
        assertThat(editDetail).contains("before=[3, ").contains("beforeAmount=30000");

        LocalDate day2 = freshDay();
        replenish.add(day2, add(1, 0, 0), null, key(), "甲");
        Long id2 = ((Number) rows(replenish.today(day2)).get(0).get("id")).longValue();
        whileHoldingDayLock(day2, id2, () -> cash.deleteDeposit(id2, "乙", "二重"));
        BigDecimal deleted = jdbc.queryForObject(
                "SELECT amount FROM cash_audit_log WHERE entity_type = 'DEPOSIT' AND entity_id = ? AND action = 'DELETE'", BigDecimal.class, id2);
        assertThat(deleted).isEqualByComparingTo("30000");
    }

    // ------------------------------------------------------------------ 決算後の変更

    @Test
    @DisplayName("決算後: 読むだけでは postCloseChanges は出ない。① を直す・補充を直すと出て、明細に誰が・何を・理由が並ぶ")
    void postCloseChangesListsOpeningAndReplenishEdits() throws Exception {
        LocalDate day = freshDay();
        replenish.add(day, add(2, 0, 0), null, key(), "甲");
        settle(day);
        cash.getDailySummary(day);
        replenish.today(day);
        assertThat(postClose(day)).as("読み直しだけでは出ない").isNull();

        Thread.sleep(20);
        Map<String, Integer> opening = new LinkedHashMap<>();
        opening.put("yen10000", 1);
        cash.setOpeningDenominations(day, opening, null, "乙");
        Map<String, Object> post = postClose(day);
        assertThat(post).isNotNull();
        assertThat(((Number) post.get("count")).intValue()).isEqualTo(1);
        @SuppressWarnings("unchecked") List<Map<String, Object>> items = (List<Map<String, Object>>) post.get("items");
        assertThat(items).extracting(m -> m.get("kind")).containsExactly("OPENING");
        assertThat(items.get(0).get("by")).isEqualTo("乙");

        Long id = ((Number) rows(replenish.today(day)).get(0).get("id")).longValue();
        replenish.edit(id, Map.of("yen10000", 1), "入れ間違い", "丙");
        post = postClose(day);
        assertThat(((Number) post.get("count")).intValue()).isEqualTo(2);
        @SuppressWarnings("unchecked") List<Map<String, Object>> items2 = (List<Map<String, Object>>) post.get("items");
        assertThat(items2).extracting(m -> m.get("kind")).containsExactly("OPENING", "REPLENISH_EDIT");
        assertThat(items2.get(1).get("reason")).isEqualTo("入れ間違い");
        assertThat(items2.get(1).get("by")).isEqualTo("丙");
        // 保存済みの決算の記録（expected）は動かさない
        @SuppressWarnings("unchecked") Map<String, Object> closed = (Map<String, Object>) cash.getDailySummary(day).get("closed");
        @SuppressWarnings("unchecked") Map<String, Object> comp = (Map<String, Object>) closed.get("components");
        assertThat((BigDecimal) comp.get("expected")).isEqualByComparingTo("20000");
    }

    @Test
    @DisplayName("reasonOf: 出納帳の金額修正（JSON）・取消（末尾 reason=）・補充の訂正を読み、無ければ null")
    void reasonOfReadsEachDetailShape() {
        assertThat(CashReplenishService.reasonOf("{\"before\":1,\"after\":2,\"reason\":\"打ち間違い \\\"x\\\"\"}")).isEqualTo("打ち間違い \"x\"");
        assertThat(CashReplenishService.reasonOf("slipId=1 slipNo=2 method=CASH inventoryRowsRemoved=0 payable=null reason=取消の理由")).isEqualTo("取消の理由");
        assertThat(CashReplenishService.reasonOf("carried=null notes=メモ")).isNull();
        assertThat(CashReplenishService.reasonOf(null)).isNull();
    }
}
