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

/** 現金補充の累計（負の増分・冪等・世代・同日 lock）と結算の下書きを実 DB で固定する（1b） */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 現金補充の累計と結算の下書き（実 DB）")
class CashReplenishDraftIntegrationTest {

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
        return LocalDate.now().minusDays(200 + DAY_SEQ.incrementAndGet());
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

    @Test
    @DisplayName("増やして減らす: 減らしは負の増分の 1 行になり、流水は消えず、累計と summary の補充合計が追従する")
    void increaseThenDecreaseRecordsNegativeDelta() {
        LocalDate day = freshDay();
        Map<String, Object> first = replenish.replenish(day, target(5, 0, 3), key(), null, "操作員甲");
        assertThat(totals(first).get("yen10000")).isEqualTo(5);
        assertThat((BigDecimal) first.get("totalAmount")).isEqualByComparingTo("50300");
        assertThat(rows(first)).hasSize(1);

        Map<String, Object> second = replenish.replenish(day, target(3, 0, 3), key(), null, "操作員乙");
        assertThat(totals(second).get("yen10000")).isEqualTo(3);
        assertThat((BigDecimal) second.get("totalAmount")).isEqualByComparingTo("30300");
        assertThat(rows(second)).as("流水は消さない（2 行）").hasSize(2);
        Map<String, Object> newest = rows(second).get(0);
        @SuppressWarnings("unchecked")
        Map<String, Integer> delta = (Map<String, Integer>) newest.get("delta");
        assertThat(delta.get("yen10000")).isEqualTo(-2);
        assertThat((BigDecimal) newest.get("amount")).isEqualByComparingTo("-20000");
        assertThat(newest.get("operator")).isEqualTo("操作員乙");
        // 日結の「中途の補充」も同じ数字
        assertThat((BigDecimal) cash.getDailySummary(day).get("midDeposits")).isEqualByComparingTo("30300");
        // 監査
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_audit_log WHERE entity_type='DEPOSIT' AND action='REPLENISH' AND entry_date = ?",
                Integer.class, day)).isEqualTo(2);
    }

    @Test
    @DisplayName("同じ冪等キーの再送は二重に増分しない／差が無いときは何も書かない")
    void idempotentReplayAndNoDiff() {
        LocalDate day = freshDay();
        String k = key();
        replenish.replenish(day, target(2, 0, 0), k, null, "甲");
        Map<String, Object> again = replenish.replenish(day, target(2, 0, 0), k, null, "甲");
        assertThat(totals(again).get("yen10000")).isEqualTo(2);
        assertThat(rows(again)).hasSize(1);
        // 同じキーで別の target を送っても、最初の結果のまま（再送の扱い）
        Map<String, Object> replay = replenish.replenish(day, target(9, 0, 0), k, null, "甲");
        assertThat(totals(replay).get("yen10000")).isEqualTo(2);
        // 差が無い（別キー）
        Map<String, Object> same = replenish.replenish(day, target(2, 0, 0), key(), null, "甲");
        assertThat(rows(same)).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_deposits WHERE deposit_date = ?", Integer.class, day)).isEqualTo(1);
    }

    @Test
    @DisplayName("負の target は 409 REPLENISH_NEGATIVE、2000 円札は退役（422）、キー欠落は 400。何も書かない")
    void invalidTargets() {
        LocalDate day = freshDay();
        assertThatThrownBy(() -> replenish.replenish(day, target(-1, 0, 0), key(), null, "甲"))
                .isInstanceOfSatisfying(CashCodedException.class, e -> {
                    assertThat(e.getCode()).isEqualTo("REPLENISH_NEGATIVE");
                    assertThat(e.getStatus().value()).isEqualTo(409);
                });
        Map<String, Object> retired = target(1, 0, 0);
        retired.put("yen2000", 1);
        assertThatThrownBy(() -> replenish.replenish(day, retired, key(), null, "甲"))
                .isInstanceOf(RetiredCashDenominationException.class);
        assertThatThrownBy(() -> replenish.replenish(day, target(1, 0, 0), null, null, "甲"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> replenish.replenish(day, target(1_000_000, 0, 0), key(), null, "甲"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_deposits WHERE deposit_date = ?", Integer.class, day)).isZero();
    }

    @Test
    @DisplayName("baseVersion が古ければ 409 REPLENISH_STALE（最新の本体を current に）。何も書かない")
    void staleBaseVersion() {
        LocalDate day = freshDay();
        Map<String, Object> a = replenish.replenish(day, target(1, 0, 0), key(), null, "甲");
        long v1 = ((Number) a.get("version")).longValue();
        replenish.replenish(day, target(2, 0, 0), key(), v1, "乙"); // v1 が最新なので通る
        assertThatThrownBy(() -> replenish.replenish(day, target(7, 0, 0), key(), v1, "丙"))
                .isInstanceOfSatisfying(CashCodedException.class, e -> {
                    assertThat(e.getCode()).isEqualTo("REPLENISH_STALE");
                    @SuppressWarnings("unchecked")
                    Map<String, Object> current = (Map<String, Object>) e.getExtras().get("current");
                    assertThat(totals(current).get("yen10000")).isEqualTo(2);
                });
        assertThat(totals(replenish.today(day)).get("yen10000")).isEqualTo(2);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> cancelled(Map<String, Object> body) {
        return (List<Map<String, Object>>) body.get("cancelled");
    }

    @Test
    @DisplayName("取り消した補充は流水から消えるが、cancelled に面額つきで残る（誰が・いつ取り消したか）。取消前の旧い記録（面額なし）は金額だけ、経費資金は出ない")
    void cancelledReplenishKeepsDenominationsInTheTrace() {
        LocalDate day = freshDay();
        replenish.replenish(day, target(5, 0, 3), key(), null, "操作員甲");
        Long id = ((Number) rows(replenish.today(day)).get(0).get("id")).longValue();
        assertThat(cancelled(replenish.today(day))).isEmpty();
        cash.deleteDeposit(id, "操作員乙");

        Map<String, Object> after = replenish.today(day);
        assertThat(rows(after)).as("現存の流水からは消える").isEmpty();
        assertThat((BigDecimal) after.get("totalAmount")).isEqualByComparingTo("0");
        assertThat(cancelled(after)).hasSize(1);
        Map<String, Object> c = cancelled(after).get(0);
        assertThat(((Number) c.get("id")).longValue()).isEqualTo(id);
        assertThat(c.get("operator")).isEqualTo("操作員甲");
        assertThat(c.get("cancelledBy")).isEqualTo("操作員乙");
        assertThat(c.get("cancelledAt")).isNotNull();
        assertThat((BigDecimal) c.get("amount")).isEqualByComparingTo("50300");
        @SuppressWarnings("unchecked")
        Map<String, Integer> delta = (Map<String, Integer>) c.get("delta");
        assertThat(delta.get("yen10000")).isEqualTo(5);
        assertThat(delta.get("yen100")).isEqualTo(3);
        assertThat(delta.get("yen1000")).isEqualTo(0);

        // 面額を書く前の旧い削除の記録: 金額は出るが面額は null（推測しない）
        jdbc.update("INSERT INTO cash_audit_log (entity_type, entity_id, action, entry_date, amount, detail, operator_name, created_at) "
                + "VALUES ('DEPOSIT', 987001, 'DELETE', ?, 20000, 'type=ADDITIONAL time=" + day + "T09:00:00 operator=旧操作員 notes=旧い補充', '旧取消者', now())", day);
        // 経費資金の削除は補充の取消ではない
        jdbc.update("INSERT INTO cash_audit_log (entity_type, entity_id, action, entry_date, amount, detail, operator_name, created_at) "
                + "VALUES ('DEPOSIT', 987002, 'DELETE', ?, 7000, 'type=EXPENSE_FUND time=" + day + "T09:30:00 operator=経費 notes=x', '誰か', now())", day);
        // 読めない形式の detail は補充の取消として出さない
        jdbc.update("INSERT INTO cash_audit_log (entity_type, entity_id, action, entry_date, amount, detail, operator_name, created_at) "
                + "VALUES ('DEPOSIT', 987003, 'DELETE', ?, 1, '想定外の形式', '誰か', now())", day);
        List<Map<String, Object>> list = cancelled(replenish.today(day));
        assertThat(list).hasSize(2);
        Map<String, Object> legacy = list.stream().filter(m -> ((Number) m.get("id")).longValue() == 987001L).findFirst().orElseThrow();
        assertThat(legacy.get("delta")).isNull();
        assertThat((BigDecimal) legacy.get("amount")).isEqualByComparingTo("20000");
        assertThat(legacy.get("operator")).isEqualTo("旧操作員");
        assertThat(legacy.get("cancelledBy")).isEqualTo("旧取消者");
    }

    @Test
    @DisplayName("正の補充を取り消して累計が負になっても止めない（草稿 v3）。negative に面額が出る")
    void deletingAPositiveRowThatMakesTheCumulativeNegativeIsReported() {
        LocalDate day = freshDay();
        replenish.replenish(day, target(5, 0, 0), key(), null, "甲");
        replenish.replenish(day, target(3, 0, 0), key(), null, "甲"); // −2
        List<Map<String, Object>> r = rows(replenish.today(day)); // 新しい順
        Long negId = ((Number) r.get(0).get("id")).longValue();
        Long posId = ((Number) r.get(1).get("id")).longValue();
        cash.deleteDeposit(posId, "甲");
        assertThat(totals(replenish.today(day)).get("yen10000")).isEqualTo(-2);
        assertThat(replenish.today(day).get("negative")).isEqualTo(List.of("yen10000"));
        cash.deleteDeposit(negId, "甲");
        assertThat(rows(replenish.today(day))).isEmpty();
        assertThat(replenish.today(day).get("negative")).isEqualTo(List.of());
    }

    @Test
    @DisplayName("同日の同時更新は直列化される: 12 件が同時に別の target を送っても、最終累計はどれかの target と一致（二重加算しない）")
    void concurrentReplenishesAreSerialized() throws Exception {
        LocalDate day = freshDay();
        int n = 12;
        ExecutorService pool = Executors.newFixedThreadPool(n);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<?>> fs = new ArrayList<>();
        for (int i = 1; i <= n; i++) {
            int want = 100 + i * 7;
            fs.add(pool.submit(() -> {
                go.await();
                for (int round = 0; round < 15; round++) {
                    replenish.replenish(day, target(0, want, 0), key(), null, "並行" + want);
                }
                return null;
            }));
        }
        go.countDown();
        for (Future<?> f : fs) f.get();
        pool.shutdown();
        java.util.Set<Integer> targets = new java.util.HashSet<>();
        for (int i = 1; i <= n; i++) targets.add(100 + i * 7);
        // 直列化されていれば、流水を id 順に積んだ累計は毎回「どれかの target」と一致する（stale な読みで二重加算すると外れる）
        List<Integer> deltas = jdbc.queryForList(
                "SELECT yen_1000 FROM cash_deposits WHERE deposit_date = ? ORDER BY id", Integer.class, day);
        int running = 0;
        for (int d : deltas) {
            running += d;
            assertThat(targets).as("累計 " + running + " は送られた target のどれか").contains(running);
        }
        assertThat(totals(replenish.today(day)).get("yen1000")).isEqualTo(running);
    }

    @Test
    @DisplayName("補充と結算は同じ日の advisory lock で直列化される: 別接続が鍵を握っている間、どちらも待たされ、解放後に完了する")
    void replenishAndSettleWaitForTheSameDayLock() throws Exception {
        LocalDate day = freshDay();
        replenish.replenish(day, target(1, 0, 0), key(), null, "甲");
        try (java.sql.Connection holder = dataSource.getConnection()) {
            holder.setAutoCommit(false);
            try (java.sql.PreparedStatement ps = holder.prepareStatement("SELECT pg_advisory_xact_lock(hashtext(?))")) {
                ps.setString(1, CashManagementService.dayLockKey(day));
                ps.execute();
            }
            ExecutorService pool = Executors.newFixedThreadPool(2);
            Future<?> r = pool.submit(() -> replenish.replenish(day, target(5, 0, 0), key(), null, "乙"));
            Future<?> s = pool.submit(() -> cash.saveCashCount(day,
                    DailyCashCount.builder().yen10000(1).closedBy("丙").build()));
            Thread.sleep(700);
            assertThat(r.isDone()).as("補充は鍵が解放されるまで待つ").isFalse();
            assertThat(s.isDone()).as("結算も同じ鍵で待つ").isFalse();
            holder.rollback(); // 解放
            r.get(10, java.util.concurrent.TimeUnit.SECONDS);
            try {
                s.get(10, java.util.concurrent.TimeUnit.SECONDS);
            } catch (java.util.concurrent.ExecutionException e) {
                // 補充が先に入った場合など、結算側が差額・備考の検査で弾かれることはあり得る（待たされたこと自体が検査対象）
                assertThat(e.getCause()).isInstanceOf(CashCodedException.class);
            }
            pool.shutdown();
        }
    }

    @Test
    @DisplayName("結算の後に補充が入ると summary.postCloseChanges に出る／補充の後に画面の見た値で結算すると 409")
    void postCloseChangesCountsReplenishAndSettleDetectsIt() throws Exception {
        LocalDate day = freshDay();
        replenish.replenish(day, target(1, 0, 0), key(), null, "甲");
        BigDecimal seen = (BigDecimal) cash.getDailySummary(day).get("expectedRemaining"); // 10,000
        replenish.replenish(day, target(2, 0, 0), key(), null, "甲"); // 画面が見た後に補充された
        DailyCashCount stale = DailyCashCount.builder().yen10000(1).closedBy("甲").expectedTotalSeen(seen).build();
        assertThatThrownBy(() -> cash.saveCashCount(day, stale)).isInstanceOfSatisfying(CashCodedException.class,
                e -> assertThat(e.getCode()).isEqualTo("EXPECTED_CHANGED"));
        DailyCashCount ok = DailyCashCount.builder().yen10000(2).closedBy("甲")
                .expectedTotalSeen(new BigDecimal("20000")).build();
        cash.saveCashCount(day, ok);
        assertThat(cash.getDailySummary(day)).doesNotContainKey("postCloseChanges");
        Thread.sleep(20);
        replenish.replenish(day, target(3, 0, 0), key(), null, "乙");
        @SuppressWarnings("unchecked")
        Map<String, Object> post = (Map<String, Object>) cash.getDailySummary(day).get("postCloseChanges");
        assertThat(post).isNotNull();
        assertThat(((Number) post.get("count")).intValue()).isGreaterThanOrEqualTo(1);
    }

    @Test
    @DisplayName("旧ページの入金訂正で内訳が消えて累計が負になっても止めない（草稿 v3）。記録の行も捨てて yen_* から読み直す")
    void legacyDepositUpdateThatMakesTheCumulativeNegativeIsReported() {
        LocalDate day = freshDay();
        replenish.replenish(day, target(5, 0, 0), key(), null, "甲");
        replenish.replenish(day, target(3, 0, 0), key(), null, "甲"); // −2
        List<Map<String, Object>> r = rows(replenish.today(day));
        Long posId = ((Number) r.get(1).get("id")).longValue();
        cash.updateDeposit(posId, day, new BigDecimal("40000"), "訂正", "乙");
        assertThat(jdbc.queryForObject("SELECT amount FROM cash_deposits WHERE id = ?", BigDecimal.class, posId)).isEqualByComparingTo("40000");
        assertThat(jdbc.queryForObject("SELECT entry_lines FROM cash_deposits WHERE id = ?", String.class, posId))
                .as("内訳を捨てたら記録の行も捨てる（古い行が残ると枚数と金額が食い違う）").isNull();
        assertThat(totals(replenish.today(day)).get("yen10000")).isEqualTo(-2);
        assertThat(replenish.today(day).get("negative")).isEqualTo(List.of("yen10000"));
    }

    @Test
    @DisplayName("冪等キーは日をまたいで使い回せない（別の日の更新に使われた鍵は 400）")
    void idempotencyKeyCannotBeReusedOnAnotherDay() {
        LocalDate day = freshDay();
        LocalDate other = freshDay();
        String k = key();
        replenish.replenish(day, target(1, 0, 0), k, null, "甲");
        assertThatThrownBy(() -> replenish.replenish(other, target(2, 0, 0), k, null, "甲"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(rows(replenish.today(other))).isEmpty();
    }

    @Test
    @DisplayName("旧ページの入金追加も同じ日の鍵を取る: 別接続が鍵を握っている間は待たされ、解放後に入る")
    void legacyAddDepositWaitsForTheDayLock() throws Exception {
        LocalDate day = freshDay();
        try (java.sql.Connection holder = dataSource.getConnection()) {
            holder.setAutoCommit(false);
            try (java.sql.PreparedStatement ps = holder.prepareStatement("SELECT pg_advisory_xact_lock(hashtext(?))")) {
                ps.setString(1, CashManagementService.dayLockKey(day));
                ps.execute();
            }
            ExecutorService pool = Executors.newFixedThreadPool(1);
            Future<?> f = pool.submit(() -> cash.addDeposit(day, new BigDecimal("1000"), "ADDITIONAL", "甲", "追加"));
            Thread.sleep(700);
            assertThat(f.isDone()).as("鍵が解放されるまで待つ").isFalse();
            holder.rollback();
            f.get(10, java.util.concurrent.TimeUnit.SECONDS);
            pool.shutdown();
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_deposits WHERE deposit_date = ?", Integer.class, day)).isEqualTo(1);
    }

    // ------------------------------------------------------------------ 下書き

    @Test
    @DisplayName("下書き: 無ければ null／保存→取得／古い baseUpdatedAt は 409 DRAFT_CONFLICT（サーバは上書きしない）／削除")
    void draftLifecycleAndConflict() {
        LocalDate day = freshDay();
        assertThat(drafts.get(day)).isNull();
        Map<String, Object> saved = drafts.put(day, Map.of("counted", Map.of("yen1000", 3)), null, "甲");
        String t1 = (String) saved.get("updatedAt");
        Map<String, Object> got = drafts.get(day);
        assertThat(got.get("updatedBy")).isEqualTo("甲");
        assertThat(got.get("updatedAt")).isEqualTo(t1);
        // baseUpdatedAt が無い／古いのに既存あり → 衝突
        assertThatThrownBy(() -> drafts.put(day, Map.of("counted", Map.of("yen1000", 9)), null, "乙"))
                .isInstanceOfSatisfying(CashCodedException.class, e -> {
                    assertThat(e.getCode()).isEqualTo("DRAFT_CONFLICT");
                    assertThat(e.getStatus().value()).isEqualTo(409);
                    @SuppressWarnings("unchecked")
                    Map<String, Object> cur = (Map<String, Object>) e.getExtras().get("current");
                    assertThat(cur.get("updatedBy")).isEqualTo("甲");
                });
        assertThat(String.valueOf(drafts.get(day).get("payload"))).contains("3").doesNotContain("9");
        // 正しい base なら更新できる
        Map<String, Object> next = drafts.put(day, Map.of("counted", Map.of("yen1000", 4)), t1, "乙");
        assertThat(next.get("updatedBy")).isEqualTo("乙");
        drafts.delete(day);
        assertThat(drafts.get(day)).isNull();
    }

    @Test
    @DisplayName("下書きは 16KB まで: 超えると 400 DRAFT_TOO_LARGE。ちょうど上限付近は通る。何も書かない")
    void draftSizeLimit() {
        LocalDate day = freshDay();
        // JSON 全体が 16*1024 バイト以内になるよう、文字列長を調整
        String ok = "x".repeat(16 * 1024 - 30);
        drafts.put(day, Map.of("note", ok), null, "甲");
        assertThat(drafts.get(day)).isNotNull();
        LocalDate day2 = freshDay();
        assertThatThrownBy(() -> drafts.put(day2, Map.of("note", "x".repeat(16 * 1024)), null, "甲"))
                .isInstanceOfSatisfying(CashCodedException.class, e -> {
                    assertThat(e.getCode()).isEqualTo("DRAFT_TOO_LARGE");
                    assertThat(e.getStatus().value()).isEqualTo(400);
                });
        assertThat(drafts.get(day2)).isNull();
    }
}
