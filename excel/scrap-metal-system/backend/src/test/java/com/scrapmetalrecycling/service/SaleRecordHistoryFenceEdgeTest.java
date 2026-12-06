package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 仕切の経緯（#1570）: 訂正を畳むかどうかの「柵」の<b>端</b>。
 * 柵（仕切書の合計を入れた・税理士資料の版を作った）が<b>後の訂正と同じ時刻</b>なら挟まったとみなして畳まない。
 * <b>前の訂正と同じ時刻</b>なら挟まっていない（その訂正より前の出来事）ので畳む。
 *
 * <p>既存の試験は柵を訂正の間（真ん中）にしか置いておらず、端の扱いを逆にしても通っていた（変異検査 2026-11-18）。
 * 同じ分に「直した」と「仕切書を入れた」が並ぶのは画面で続けて押せば普通に起きる。</p>
 */
@DisplayName("仕切の経緯: 柵が訂正と同じ時刻のとき")
class SaleRecordHistoryFenceEdgeTest {

    private static final ObjectMapper OM = new ObjectMapper();
    private static final LocalDateTime T0 = LocalDateTime.of(2026, 11, 10, 16, 0);

    private static String items(String price) {
        return "{\"items\":[{\"id\":1,\"lineNo\":1,\"productName\":\"アルミ缶\",\"grossWeight\":2000"
                + ",\"emptyWeight\":0,\"dustRate\":0,\"dustDeduction\":0,\"weightDeduction\":0,\"netWeight\":2000"
                + ",\"unitPrice\":" + price + "}]}";
    }

    private static final String BASELINE = "[{\"itemId\":1,\"lineNo\":1,\"productName\":\"アルミ缶\",\"grossWeight\":2000,"
            + "\"emptyWeight\":0,\"dustDeduction\":0,\"weightDeduction\":0,\"netWeight\":2000,\"unitPrice\":210}]";

    private static SaleRecordHistoryService.AuditRow correct(long id, int minutes, String price) {
        return new SaleRecordHistoryService.AuditRow(id, 10L, 100512, "SALE_CORRECT", "admin", T0.plusMinutes(minutes), items(price));
    }

    private static List<Map<String, Object>> corrects(List<Map<String, Object>> ev) {
        return ev.stream().filter(e -> "correct".equals(e.get("kind"))).toList();
    }

    private static List<Map<String, Object>> withStatementAt(int minutes) {
        return SaleRecordHistoryService.build(List.of(correct(1, 0, "211"), correct(2, 2, "212")),
                Map.of(10L, BASELINE), List.of(),
                List.of(new SaleRecordHistoryService.StatementRow(new BigDecimal("1"), T0.plusMinutes(minutes), "admin")),
                List.of(), OM);
    }

    private static List<Map<String, Object>> withTaxAt(int minutes) {
        return SaleRecordHistoryService.build(List.of(correct(1, 0, "211"), correct(2, 2, "212")),
                Map.of(10L, BASELINE),
                List.of(new SaleRecordHistoryService.TaxVersion("2026-11", 1, T0.plusMinutes(minutes), "admin")),
                List.of(), List.of(), OM);
    }

    @Test
    @DisplayName("仕切書の合計を後の訂正と同じ分に入れた: 挟まったので 2 件のまま")
    void statementAtTheLaterCorrectionSplits() {
        assertThat(corrects(withStatementAt(2))).hasSize(2);
    }

    @Test
    @DisplayName("税理士資料の版を後の訂正と同じ分に作った: 挟まったので 2 件のまま")
    void taxVersionAtTheLaterCorrectionSplits() {
        assertThat(corrects(withTaxAt(2))).hasSize(2);
    }

    @Test
    @DisplayName("仕切書の合計を前の訂正と同じ分に入れた: 挟まっていないので 1 件に畳む（保存 2 回）")
    void statementAtTheEarlierCorrectionDoesNotSplit() {
        var c = corrects(withStatementAt(0));
        assertThat(c).hasSize(1);
        assertThat(c.get(0).get("saves")).isEqualTo(2);
    }
}
