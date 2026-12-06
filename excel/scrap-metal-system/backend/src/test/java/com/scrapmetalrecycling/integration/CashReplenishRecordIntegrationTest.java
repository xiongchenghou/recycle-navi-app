package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.CashCodedException;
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
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 草稿 v3（大王 2026-10-19 点頭）: ② は「記録」単位 —— 入れる／取り出す／両替。行ごとに直す・消す・戻す。
 * 理由は任意。負は止めずに知らせる。「今日の変更」の取り消す。V168（entry_kind・entry_lines）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: ② の記録（入れる／取り出す／両替・行ごとの操作・取り消す・V168・実 DB）")
class CashReplenishRecordIntegrationTest {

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
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger DAY_SEQ = new AtomicInteger(0);

    private static LocalDate freshDay() {
        return LocalDate.now().minusDays(1400 + DAY_SEQ.incrementAndGet());
    }

    private static String key() {
        return UUID.randomUUID().toString();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Integer> map(Map<String, Object> body, String k) {
        return (Map<String, Integer>) body.get(k);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> list(Map<String, Object> body, String k) {
        return (List<Map<String, Object>>) body.get(k);
    }

    private static long id(Map<String, Object> row) {
        return ((Number) row.get("id")).longValue();
    }

    private Map<String, Object> rec(LocalDate day, String kind, Map<String, ?> in, Map<String, ?> out, String reason) {
        return replenish.record(day, kind, in, out, reason, key(), "甲");
    }

    private BigDecimal mid(LocalDate day) {
        return (BigDecimal) cash.getDailySummary(day).get("midDeposits");
    }

    // ------------------------------------------------------------------ 記録を追加

    @Test
    @DisplayName("取り出す 1万円×30: −¥300,000・面額は −30・負は止めずに negative で知らせる・日結の ② も −30 万")
    void takeOutIsANegativeRecordAndIsNotRefused() {
        LocalDate day = freshDay();
        Map<String, Object> body = rec(day, "OUT", null, Map.of("yen10000", 30), "金庫へ戻す");
        Map<String, Object> row = list(body, "rows").get(0);
        assertThat(row.get("kind")).isEqualTo("OUT");
        assertThat(row.get("notes")).isEqualTo("金庫へ戻す");
        assertThat((BigDecimal) row.get("amount")).isEqualByComparingTo("-300000");
        assertThat(map(body, "totals").get("yen10000")).isEqualTo(-30);
        assertThat(map(body, "outTotals").get("yen10000")).isEqualTo(30);
        assertThat(map(body, "inTotals").get("yen10000")).isZero();
        assertThat(body.get("negative")).isEqualTo(List.of("yen10000"));
        assertThat(mid(day)).isEqualByComparingTo("-300000");
        assertThat(jdbc.queryForObject("SELECT entry_kind FROM cash_deposits WHERE id = ?", String.class, id(row))).isEqualTo("OUT");
    }

    @Test
    @DisplayName("両替: 入れる 千円×200・100円×1000 と 取り出す 1万円×30 が 1 件。差が ¥0 でなくても保存（差は 0 で一致・行は入れるが先）")
    void exchangeHoldsBothDirectionsInOneRecord() {
        LocalDate day = freshDay();
        rec(day, "IN", Map.of("yen10000", 100), null, null);
        Map<String, Object> body = rec(day, "EXCHANGE", Map.of("yen1000", 200, "yen100", 1000), Map.of("yen10000", 30), "お客様の両替");
        Map<String, Object> ex = list(body, "rows").get(0);
        assertThat(ex.get("kind")).isEqualTo("EXCHANGE");
        assertThat((BigDecimal) ex.get("amount")).isEqualByComparingTo("0");
        List<Map<String, Object>> lines = list(ex, "lines");
        assertThat(lines).extracting(l -> l.get("denomination") + ":" + l.get("direction") + ":" + l.get("count"))
                .containsExactly("yen1000:IN:200", "yen100:IN:1000", "yen10000:OUT:30");
        assertThat(map(body, "totals").get("yen10000")).isEqualTo(70);
        assertThat(map(body, "inTotals").get("yen10000")).isEqualTo(100);
        assertThat(map(body, "outTotals").get("yen10000")).isEqualTo(30);
        assertThat(body.get("negative")).isEqualTo(List.of());

        Map<String, Object> off = rec(day, "EXCHANGE", Map.of("yen1000", 9), Map.of("yen10000", 1), null);
        assertThat((BigDecimal) list(off, "rows").get(0).get("amount")).as("差 −¥1,000 でも保存").isEqualByComparingTo("-1000");
        assertThat(list(off, "rows").get(0).get("notes")).as("理由なしは null").isNull();
    }

    @Test
    @DisplayName("両替は入れる・取り出すの両方が要る（片側だけは入れる／取り出すと同じなので 400・記録は増えない）")
    void exchangeNeedsBothSides() {
        LocalDate day = freshDay();
        assertThatThrownBy(() -> rec(day, "EXCHANGE", Map.of("yen1000", 10), null, null)).as("入れるだけ")
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> rec(day, "EXCHANGE", Map.of("yen1000", 10), Map.of("yen10000", 0), null)).as("取り出すが 0 枚だけ")
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> rec(day, "EXCHANGE", null, Map.of("yen10000", 1), null)).as("取り出すだけ")
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(list(replenish.today(day), "rows")).isEmpty();
    }

    @Test
    @DisplayName("入れるは out を読まない・取り出すは in を読まない。枚数なし・不明な種類・負の枚数は 400 系。同じ鍵の再送は 1 件")
    void recordValidatesAndIsIdempotent() {
        LocalDate day = freshDay();
        Map<String, Object> body = rec(day, "IN", Map.of("yen1000", 5), Map.of("yen10000", 9), null);
        assertThat((BigDecimal) list(body, "rows").get(0).get("amount")).isEqualByComparingTo("5000");
        assertThatThrownBy(() -> rec(day, "OUT", Map.of("yen1000", 5), null, null)).as("取り出すに in だけ＝枚数なし")
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> rec(day, "MOVE", Map.of("yen1000", 1), null, null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> rec(day, "IN", Map.of("yen1000", -1), null, null)).isInstanceOf(CashCodedException.class);
        assertThatThrownBy(() -> rec(day, "IN", Map.of(), null, "x".repeat(101))).isInstanceOf(IllegalArgumentException.class);
        String k = key();
        replenish.record(day, "IN", Map.of("yen100", 1), null, null, k, "甲");
        replenish.record(day, "IN", Map.of("yen100", 1), null, null, k, "甲");
        assertThat(list(replenish.today(day), "rows")).hasSize(2);
    }

    @Test
    @DisplayName("V168 より前の行（entry_lines NULL）は yen_* の符号から行と種類を読む: −2 は取り出す、+5 は入れる")
    void legacyRowsAreReadFromTheirCounts() {
        LocalDate day = freshDay();
        replenish.replenish(day, Map.of("yen10000", 5), key(), null, "甲");
        replenish.replenish(day, Map.of("yen10000", 3), key(), null, "甲");
        jdbc.update("UPDATE cash_deposits SET entry_lines = NULL, entry_kind = NULL WHERE deposit_date = ?", day);
        List<Map<String, Object>> rows = list(replenish.today(day), "rows"); // 新しい順
        assertThat(rows.get(0).get("kind")).isEqualTo("OUT");
        assertThat(list(rows.get(0), "lines")).extracting(l -> l.get("direction") + ":" + l.get("count")).containsExactly("OUT:2");
        assertThat(rows.get(1).get("kind")).isEqualTo("IN");
        // 旧い行の 1 行目も消せる・戻せる（このとき行が JSON へ書き出される）
        replenish.deleteLine(id(rows.get(0)), 0, null, null, "乙");
        assertThat(map(replenish.today(day), "totals").get("yen10000")).isEqualTo(5);
        assertThat(jdbc.queryForObject("SELECT entry_lines FROM cash_deposits WHERE id = ?", String.class, id(rows.get(0)))).contains("deletedAt");
    }

    // ------------------------------------------------------------------ 行ごとの操作

    @Test
    @DisplayName("行を消す→金額・面額・日結が減り行は削除済みで残る→戻すと元通り。行の枚数を直す。消した行は直せない・無い行は 404・0 は 400")
    void lineDeleteRestoreAndEdit() {
        LocalDate day = freshDay();
        Map<String, Object> body = rec(day, "IN", Map.of("yen10000", 100, "yen500", 40), null, "金庫から補充");
        long rid = id(list(body, "rows").get(0));
        assertThat(mid(day)).isEqualByComparingTo("1020000");

        Map<String, Object> after = replenish.deleteLine(rid, 1, null, null, "乙");
        Map<String, Object> row = list(after, "rows").get(0);
        assertThat((BigDecimal) row.get("amount")).isEqualByComparingTo("1000000");
        assertThat(list(row, "lines").get(1).get("deleted")).isEqualTo(true);
        assertThat(list(row, "lines").get(1).get("deletedBy")).isEqualTo("乙");
        assertThat(map(after, "totals").get("yen500")).isZero();
        assertThat(mid(day)).isEqualByComparingTo("1000000");
        assertThat(jdbc.queryForObject("SELECT yen_500 FROM cash_deposits WHERE id = ?", Integer.class, rid)).isZero();
        replenish.deleteLine(rid, 1, null, null, "乙"); // 二重押しは何もしない
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cash_audit_log WHERE entity_id = ? AND action = 'UPDATE'", Integer.class, rid)).isEqualTo(1);

        assertThatThrownBy(() -> replenish.editLine(rid, 1, 10, null, null, "乙")).isInstanceOfSatisfying(CashCodedException.class,
                e -> assertThat(e.getCode()).isEqualTo("REPLENISH_LINE_DELETED"));
        replenish.restoreLine(rid, 1, null, null, "丙");
        assertThat(mid(day)).isEqualByComparingTo("1020000");

        Map<String, Object> edited = replenish.editLine(rid, 0, 90, "数え違い", null, "丙");
        assertThat((BigDecimal) list(edited, "rows").get(0).get("amount")).isEqualByComparingTo("920000");
        Map<String, Object> h = list(list(edited, "rows").get(0), "history").get(2);
        assertThat(h.get("reason")).isEqualTo("数え違い");
        assertThat((BigDecimal) h.get("beforeAmount")).isEqualByComparingTo("1020000");

        assertThatThrownBy(() -> replenish.editLine(rid, 0, 0, null, null, "丙")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> replenish.deleteLine(rid, 9, null, null, "丙")).isInstanceOfSatisfying(CashCodedException.class,
                e -> assertThat(e.getCode()).isEqualTo("REPLENISH_LINE_NOT_FOUND"));
    }

    @Test
    @DisplayName("行を消して面額が負になっても止めない（入れたのを消すと取り出した分だけ残る）")
    void lineDeleteMayGoNegative() {
        LocalDate day = freshDay();
        long in = id(list(rec(day, "IN", Map.of("yen10000", 10), null, null), "rows").get(0));
        rec(day, "OUT", null, Map.of("yen10000", 4), null);
        Map<String, Object> body = replenish.deleteLine(in, 0, null, null, "乙");
        assertThat(map(body, "totals").get("yen10000")).isEqualTo(-4);
        assertThat(body.get("negative")).isEqualTo(List.of("yen10000"));
    }

    // ------------------------------------------------------------------ 今日の変更と取り消す

    @Test
    @DisplayName("今日の変更: 追加・行の削除・行の枚数・まるごと削除が新しい順に並び、取り消すで逆の操作になり「取り消し済み」になる")
    void changesListAndUndo() {
        LocalDate day = freshDay();
        long rid = id(list(rec(day, "IN", Map.of("yen10000", 100, "yen1000", 50), null, null), "rows").get(0));
        replenish.deleteLine(rid, 1, null, null, "乙");
        replenish.editLine(rid, 0, 80, null, null, "乙");
        List<Map<String, Object>> changes = list(replenish.today(day), "changes");
        assertThat(changes).extracting(c -> (String) c.get("type")).containsExactly("LINE_EDIT", "LINE_DELETE", "ADD");
        assertThat(changes).allMatch(c -> Boolean.TRUE.equals(c.get("undoable")));

        // 行の枚数を取り消す → 100 枚へ戻る
        Long editId = ((Number) changes.get(0).get("id")).longValue();
        Map<String, Object> b1 = replenish.undo(editId, "丙");
        assertThat(map(b1, "totals").get("yen10000")).isEqualTo(100);
        Map<String, Object> undoneEdit = list(b1, "changes").stream().filter(c -> editId.equals(c.get("id"))).findFirst().orElseThrow();
        assertThat(undoneEdit.get("undone")).isEqualTo(true);
        assertThat(undoneEdit.get("undoable")).isEqualTo(false);
        assertThat(list(b1, "changes").get(0).get("undoOf")).as("取り消した操作も残る（取り消すは出さない）").isEqualTo(editId);
        assertThat(list(b1, "changes").get(0).get("undoable")).isEqualTo(false);
        assertThatThrownBy(() -> replenish.undo(editId, "丙")).as("二度は取り消せない").isInstanceOfSatisfying(CashCodedException.class,
                e -> assertThat(e.getCode()).isEqualTo("REPLENISH_UNDO_UNAVAILABLE"));

        // 行の削除を取り消す → 千円が戻る
        Long lineDel = ((Number) changes.get(1).get("id")).longValue();
        assertThat(map(replenish.undo(lineDel, "丙"), "totals").get("yen1000")).isEqualTo(50);

        // 追加を取り消す → 記録ごと消える（戻せる）→ その削除を取り消す → 生き返る
        Long addId = ((Number) changes.get(2).get("id")).longValue();
        Map<String, Object> b3 = replenish.undo(addId, "丙");
        assertThat(list(b3, "rows")).isEmpty();
        assertThat(mid(day)).isEqualByComparingTo("0");
        Map<String, Object> del = list(b3, "changes").get(0);
        assertThat(del.get("type")).isEqualTo("DELETE");
        assertThat(del.get("undoOf")).isEqualTo(addId);

        long rid2 = id(list(rec(day, "IN", Map.of("yen100", 3), null, null), "rows").get(0));
        cash.deleteDeposit(rid2, "乙", null);
        Map<String, Object> plainDel = list(replenish.today(day), "changes").get(0);
        assertThat(plainDel.get("type")).isEqualTo("DELETE");
        assertThat(plainDel.get("undoable")).isEqualTo(true);
        Map<String, Object> b4 = replenish.undo(((Number) plainDel.get("id")).longValue(), "丙");
        assertThat(list(b4, "rows")).hasSize(1);
        assertThat(mid(day)).isEqualByComparingTo("300");
    }

    @Test
    @DisplayName("同じ行を 2 回直したら、取り消せるのは最新の直しだけ（古い直しを取り消して後の直しを黙って上書きしない）")
    void onlyTheLatestEditOfALineIsUndoable() {
        LocalDate day = freshDay();
        long rid = id(list(rec(day, "IN", Map.of("yen1000", 5), null, null), "rows").get(0));
        replenish.editLine(rid, 0, 8, null, null, "乙");
        replenish.editLine(rid, 0, 10, null, null, "乙");
        List<Map<String, Object>> changes = list(replenish.today(day), "changes");
        assertThat(changes).extracting(c -> c.get("type") + ":" + c.get("from") + "->" + c.get("to") + ":" + c.get("undoable"))
                .containsExactly("LINE_EDIT:8->10:true", "LINE_EDIT:5->8:false", "ADD:null->null:true");
        long older = ((Number) changes.get(1).get("id")).longValue();
        assertThatThrownBy(() -> replenish.undo(older, "丙")).isInstanceOfSatisfying(CashCodedException.class,
                e -> assertThat(e.getCode()).isEqualTo("REPLENISH_UNDO_UNAVAILABLE"));
        assertThat(map(replenish.today(day), "totals").get("yen1000")).as("10 枚のまま").isEqualTo(10);

        replenish.undo(((Number) changes.get(0).get("id")).longValue(), "丙"); // 最新を取り消す → 8 枚
        List<Map<String, Object>> again = list(replenish.today(day), "changes");
        assertThat(map(replenish.today(day), "totals").get("yen1000")).isEqualTo(8);
        assertThat(again).filteredOn(c -> "LINE_EDIT".equals(c.get("type")) && Integer.valueOf(5).equals(c.get("from")) && Integer.valueOf(8).equals(c.get("to")))
                .as("最新を取り消して 8 枚へ戻ったら、5→8 の直しがまた最新になり取り消せる")
                .singleElement().satisfies(c -> assertThat(c.get("undoable")).isEqualTo(true));
    }

    @Test
    @DisplayName("消した記録を手で戻したら、その削除は取り消し済み（もう取り消せない）。経費用の入金は今日の変更に出ない")
    void manualRestoreMarksTheDeleteUndoneAndExpenseFundIsHidden() {
        LocalDate day = freshDay();
        long rid = id(list(rec(day, "IN", Map.of("yen100", 3), null, null), "rows").get(0));
        cash.deleteDeposit(rid, "乙", null);
        cash.restoreDeposit(rid, "乙", null);
        cash.addDeposit(day, new BigDecimal("5000"), "EXPENSE_FUND", "甲", "経費");
        List<Map<String, Object>> changes = list(replenish.today(day), "changes");
        assertThat(changes).extracting(c -> (String) c.get("type")).containsExactly("RESTORE", "DELETE", "ADD");
        assertThat(changes.get(1).get("undone")).isEqualTo(true);
        assertThat(changes).noneMatch(c -> Boolean.TRUE.equals(c.get("undoable")) && !"ADD".equals(c.get("type")));
    }
}
