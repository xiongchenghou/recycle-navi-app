package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.SaleCorrectionDiff;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 第 3 便 E: 仕切の経緯を古い順に組む（自動保存の訂正は畳む） */
class SaleRecordHistoryServiceTest {

    private static final ObjectMapper OM = new ObjectMapper();
    private static final LocalDateTime T0 = LocalDateTime.of(2026, 11, 10, 16, 0);

    private static String items(String price, String gross) {
        return "{\"items\":[{\"id\":1,\"lineNo\":1,\"productName\":\"アルミ缶\",\"grossWeight\":" + gross
                + ",\"emptyWeight\":0,\"dustRate\":0,\"dustDeduction\":0,\"weightDeduction\":0,\"netWeight\":" + gross
                + ",\"unitPrice\":" + price + "}]}";
    }

    private static final String BASELINE = "[{\"itemId\":1,\"lineNo\":1,\"productName\":\"アルミ缶\",\"grossWeight\":2000,"
            + "\"emptyWeight\":0,\"dustDeduction\":0,\"weightDeduction\":0,\"netWeight\":2000,\"unitPrice\":210}]";

    private static SaleRecordHistoryService.AuditRow row(long id, String action, String by, int minutes, String newData) {
        return new SaleRecordHistoryService.AuditRow(id, 10L, 100512, action, by, T0.plusMinutes(minutes), newData);
    }

    @SuppressWarnings("unchecked")
    private static List<SaleCorrectionDiff.Change> changes(Map<String, Object> e) {
        return (List<SaleCorrectionDiff.Change>) e.get("changes");
    }

    @Test
    void 自動保存の訂正は1件に畳み_最初の前から最後の後までの差で書く() {
        var ev = SaleRecordHistoryService.build(List.of(
                row(1, "CREATE", "op", -60, null),
                row(2, "SALE_CORRECT", "admin", 0, items("211", "2000")),
                row(3, "SALE_CORRECT", "admin", 1, items("212", "2000")),
                row(4, "SALE_CORRECT", "admin", 2, items("212", "1900"))
        ), Map.of(10L, BASELINE), List.of(), List.of(), List.of(), OM);
        assertThat(ev).hasSize(2);
        var c = ev.get(1);
        assertThat(c.get("kind")).isEqualTo("correct");
        assertThat(c.get("saves")).isEqualTo(3);
        assertThat(c.get("at")).isEqualTo(T0.plusMinutes(2).toString());
        assertThat(changes(c)).extracting(SaleCorrectionDiff.Change::kind).containsExactly("gross", "price");
        assertThat(changes(c).get(1).from()).isEqualByComparingTo("210");
        assertThat(changes(c).get(1).to()).isEqualByComparingTo("212");
    }

    @Test
    void 間が空いたら別の件にし_2件目は1件目の後から比べる() {
        var ev = SaleRecordHistoryService.build(List.of(
                row(2, "SALE_CORRECT", "admin", 0, items("212", "2000")),
                row(3, "SALE_CORRECT", "admin", 30, items("212", "1900"))
        ), Map.of(10L, BASELINE), List.of(), List.of(), List.of(), OM);
        assertThat(ev).hasSize(2);
        assertThat(changes(ev.get(0))).extracting(SaleCorrectionDiff.Change::kind).containsExactly("price");
        assertThat(changes(ev.get(1))).extracting(SaleCorrectionDiff.Change::kind).containsExactly("gross");
    }

    @Test
    void 別の人や間に確定が挟まったら畳まない() {
        var ev = SaleRecordHistoryService.build(List.of(
                row(2, "SALE_CORRECT", "admin", 0, items("212", "2000")),
                row(3, "SALE_CORRECT", "other", 1, items("213", "2000")),
                row(4, "SALE_CHECK", "other", 2, null),
                row(5, "SALE_CORRECT", "other", 3, items("214", "2000"))
        ), Map.of(10L, BASELINE), List.of(), List.of(), List.of(), OM);
        assertThat(ev).extracting(e -> e.get("kind")).containsExactly("correct", "correct", "audit", "correct");
    }

    @Test
    void 同じ仕切のほかの伝票の出来事が挟まったら畳まない_前後が入れ替わらない() {
        var ev = SaleRecordHistoryService.build(List.of(
                row(2, "SALE_CORRECT", "admin", 0, items("212", "2000")),
                new SaleRecordHistoryService.AuditRow(3, 11L, 100513, "SALE_CONFIRM", "admin", T0.plusMinutes(1), null),
                row(4, "SALE_CORRECT", "admin", 2, items("210", "2000"))
        ), Map.of(10L, BASELINE), List.of(), List.of(), List.of(), OM);
        assertThat(ev).extracting(e -> e.get("kind")).containsExactly("correct", "audit", "correct");
        assertThat(ev.get(0)).containsEntry("at", T0.toString()).containsEntry("saves", 1);
        assertThat(changes(ev.get(0))).singleElement().satisfies(c -> assertThat(c.to()).isEqualByComparingTo("212"));
        assertThat(ev.get(2)).containsEntry("at", T0.plusMinutes(2).toString()).containsEntry("saves", 1);
        assertThat(changes(ev.get(2))).as("戻した事実も 1 件として残る").singleElement()
                .satisfies(c -> { assertThat(c.from()).isEqualByComparingTo("212"); assertThat(c.to()).isEqualByComparingTo("210"); });
    }

    @Test
    void ほかの伝票の訂正が挟まっても_伝票ごとに畳む() {
        // 2 枚を行ったり来たりして打つと自動保存が交互に並ぶ。ここで分けると経緯が「直した」で埋まる（訂正どうしは柵にしない）
        var ev = SaleRecordHistoryService.build(List.of(
                row(2, "SALE_CORRECT", "admin", 0, items("212", "2000")),
                new SaleRecordHistoryService.AuditRow(3, 11L, 100513, "SALE_CORRECT", "admin", T0.plusMinutes(1), items("300", "2000")),
                row(4, "SALE_CORRECT", "admin", 2, items("214", "2000"))
        ), Map.of(10L, BASELINE), List.of(), List.of(), List.of(), OM);
        assertThat(ev).extracting(e -> e.get("kind")).containsExactly("correct", "correct");
        assertThat(ev).filteredOn(e -> Long.valueOf(10L).equals(e.get("slipId"))).singleElement()
                .satisfies(e -> assertThat(e).containsEntry("saves", 2));
    }

    @Test
    void 直す前が分からなければ差を作らず_known_を偽にする() {
        var ev = SaleRecordHistoryService.build(List.of(row(2, "SALE_CORRECT", "admin", 0, items("212", "2000"))),
                Map.of(), List.of(), List.of(), List.of(), OM);
        assertThat(ev.get(0).get("known")).isEqualTo(false);
        assertThat(changes(ev.get(0))).isEmpty();
    }

    @Test
    void 仕切書の合計と税理士資料の版を時刻の位置へ混ぜる() {
        var ev = SaleRecordHistoryService.build(List.of(
                row(1, "CREATE", "op", 0, null), row(2, "SALE_CHECK", "admin", 120, null)),
                Map.of(), List.of(new SaleRecordHistoryService.TaxVersion("2026-11", 2, T0.plusMinutes(60), "admin")),
                List.of(new SaleRecordHistoryService.StatementRow(new java.math.BigDecimal("539759"), T0.plusMinutes(30), "admin")), List.of(), OM);
        assertThat(ev).extracting(e -> e.get("kind")).containsExactly("audit", "statement", "taxReport", "audit");
        assertThat(ev.get(1).get("total")).isEqualTo(new java.math.BigDecimal("539759"));
        assertThat(ev.get(2).get("version")).isEqualTo(2);
    }

    @Test
    void Excel同期が明細を入れ替えたら_次の訂正はその後から比べる() {
        var ev = SaleRecordHistoryService.build(List.of(
                row(2, "SALE_CORRECT", "admin", 0, items("212", "2000")),
                row(3, "VBA_UPDATE", "excel", 30, items("212", "1800")),
                row(4, "SALE_CORRECT", "admin", 60, items("215", "1800"))
        ), Map.of(10L, BASELINE), List.of(), List.of(), List.of(), OM);
        assertThat(ev).extracting(e -> e.get("kind")).containsExactly("correct", "audit", "correct");
        // Excel が直した 2000→1800 を訂正した人のせいにしない
        assertThat(changes(ev.get(2))).extracting(SaleCorrectionDiff.Change::kind).containsExactly("price");
    }

    @Test
    void 明細を入れ替えた記録が読めなければ_次の訂正は分からないと書く() {
        var ev = SaleRecordHistoryService.build(List.of(
                row(2, "SALE_CORRECT", "admin", 0, items("212", "2000")),
                row(3, "VBA_UPDATE", "excel", 30, "{broken"),
                row(4, "SALE_CORRECT", "admin", 60, items("215", "1800"))
        ), Map.of(10L, BASELINE), List.of(), List.of(), List.of(), OM);
        assertThat(ev.get(2).get("known")).isEqualTo(false);
        assertThat(changes(ev.get(2))).isEmpty();
    }

    @Test
    void 間に仕切書の合計や税理士資料が挟まったら畳まず_時刻の前後を崩さない() {
        var ev = SaleRecordHistoryService.build(List.of(
                row(2, "SALE_CORRECT", "admin", 0, items("211", "2000")),
                row(3, "SALE_CORRECT", "admin", 2, items("212", "2000")),
                row(4, "SALE_CORRECT", "admin", 4, items("213", "2000"))
        ), Map.of(10L, BASELINE), List.of(new SaleRecordHistoryService.TaxVersion("2026-11", 1, T0.plusMinutes(3), "admin")),
                List.of(new SaleRecordHistoryService.StatementRow(new java.math.BigDecimal("1"), T0.plusMinutes(1), "admin")), List.of(), OM);
        assertThat(ev).extracting(e -> e.get("kind")).containsExactly("correct", "statement", "correct", "taxReport", "correct");
        assertThat(changes(ev.get(2)).get(0).from()).isEqualByComparingTo("211");
        assertThat(changes(ev.get(2)).get(0).to()).isEqualByComparingTo("212");
    }

    @Test
    void 直した後の中身が読めなければ_known_を偽にする_写しの中身が空でも同じ() {
        var ev = SaleRecordHistoryService.build(List.of(row(2, "SALE_CORRECT", "admin", 0, "{\"items\":[]}")),
                Map.of(10L, BASELINE), List.of(), List.of(), List.of(), OM);
        assertThat(ev.get(0).get("known")).isEqualTo(false);
        assertThat(changes(ev.get(0))).isEmpty();
        var ev2 = SaleRecordHistoryService.build(List.of(row(2, "SALE_CORRECT", "admin", 0, items("212", "2000"))),
                Map.of(10L, "[]"), List.of(), List.of(), List.of(), OM);
        assertThat(ev2.get(0).get("known")).isEqualTo(false);
    }

    private static SaleStatementOriginalService.Meta original(long id, String by, int minutes, Long replaces, Integer retiredMinutes, String reason) {
        return new SaleStatementOriginalService.Meta(id, "fax.pdf", "application/pdf", 10, "0".repeat(64), null, null,
                T0.plusMinutes(minutes), by, replaces,
                retiredMinutes == null ? null : T0.plusMinutes(retiredMinutes), retiredMinutes == null ? null : by, reason);
    }

    @Test
    void 続けて取り込んだ原本は1件に畳み_人が違う_間が空く_間に訂正が挟まる_ときは分ける() {
        var ev = SaleRecordHistoryService.build(List.of(row(2, "SALE_CORRECT", "admin", 20, items("212", "2000"))),
                Map.of(10L, BASELINE), List.of(), List.of(), List.of(
                        original(1, "admin", 0, null, null, null), original(2, "admin", 1, null, null, null),
                        original(3, "jimu", 2, null, null, null),
                        original(4, "admin", 19, null, null, null), original(5, "admin", 21, null, null, null),
                        original(6, "admin", 40, null, null, null)), OM);
        assertThat(ev).extracting(e -> e.get("kind"))
                .containsExactly("original", "original", "original", "correct", "original", "original");
        assertThat(ev).filteredOn(e -> "original".equals(e.get("kind"))).extracting(e -> e.get("count")).containsExactly(2, 1, 1, 1, 1);
        assertThat(ev.get(0).get("at")).isEqualTo(T0.plusMinutes(1).toString());
        assertThat(ev.get(1).get("by")).isEqualTo("jimu");
    }

    @Test
    void 差し替えは旧い1枚の件に理由つきで書き_新しい1枚を取り込みに数えない_取り下げだけは差し替えと書かない() {
        var ev = SaleRecordHistoryService.build(List.of(), Map.of(), List.of(), List.of(), List.of(
                original(1, "admin", 0, null, 30, "別の買主の紙だった"),
                original(2, "admin", 5, null, 60, "向きが逆"),
                original(3, "admin", 60, 2L, null, null)), OM);
        assertThat(ev).extracting(e -> e.get("kind")).containsExactly("original", "originalRetired", "originalRetired");
        assertThat(ev.get(0).get("count")).isEqualTo(2);
        assertThat(ev.get(1)).containsEntry("reason", "別の買主の紙だった").containsEntry("replaced", false).containsEntry("by", "admin");
        assertThat(ev.get(2)).containsEntry("reason", "向きが逆").containsEntry("replaced", true);
    }

    @Test
    void 原本の取り込みが間に挟まったら訂正を畳まない() {
        var ev = SaleRecordHistoryService.build(List.of(
                row(2, "SALE_CORRECT", "admin", 0, items("211", "2000")),
                row(3, "SALE_CORRECT", "admin", 2, items("212", "2000"))
        ), Map.of(10L, BASELINE), List.of(), List.of(), List.of(original(1, "admin", 1, null, null, null)), OM);
        assertThat(ev).extracting(e -> e.get("kind")).containsExactly("correct", "original", "correct");
    }

    @Test
    void 売上明細書の版は1件ずつ出し_前後の訂正を畳ませない() {
        var ev = SaleRecordHistoryService.build(List.of(
                row(2, "SALE_CORRECT", "admin", 0, items("211", "2000")),
                row(3, "SALE_CORRECT", "admin", 2, items("212", "2000"))
        ), Map.of(10L, BASELINE), List.of(), List.of(), List.of(),
                List.of(new SaleRecordHistoryService.DocumentRow(1, T0.plusMinutes(1), "jimu"),
                        new SaleRecordHistoryService.DocumentRow(2, T0.plusMinutes(9), "admin")), OM);
        assertThat(ev).extracting(e -> e.get("kind")).containsExactly("correct", "document", "correct", "document");
        assertThat(ev.get(1)).containsEntry("version", 1).containsEntry("by", "jimu").containsEntry("at", T0.plusMinutes(1).toString());
        assertThat(ev.get(3)).containsEntry("version", 2).containsEntry("by", "admin");
    }

    @Test
    void 枚数の上限と空を断る() {
        var svc = new SaleRecordHistoryService(null, OM, null, null);
        assertThatThrownBy(() -> svc.history(List.of())).isInstanceOf(IllegalArgumentException.class);
        List<Long> many = java.util.stream.LongStream.rangeClosed(1, SaleRecordHistoryService.MAX_SLIPS + 1).boxed().toList();
        assertThatThrownBy(() -> svc.history(many)).isInstanceOf(IllegalArgumentException.class);
    }
}
