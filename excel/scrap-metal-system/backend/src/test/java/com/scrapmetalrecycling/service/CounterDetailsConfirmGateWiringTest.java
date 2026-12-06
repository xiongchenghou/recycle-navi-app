package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 「客が確認した明細と伝票の金額が一致しなければ止める」門（大王 2026-09-27）の繋ぎ目を字面で固定する。
 *
 * <p>判断は {@link CounterSessionService#detailsConfirmBlock}（実 DB の試験は {@code CounterDetailsReconfirmIntegrationTest}）。
 * ここは<b>呼ぶ所が 3 つとも在るか</b>だけを見る —— 1 つ落ちても例外も赤も出ず、その経路だけ素通りになる。</p>
 */
class CounterDetailsConfirmGateWiringTest {

    private static String code(String file) throws Exception {
        return Files.readString(Path.of("src/main/java/com/scrapmetalrecycling/service/" + file))
                .replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("//[^\\n]*", "");
    }

    @Test
    @DisplayName("出納帳へ記入（唯一の入口）が門を通す")
    void ledger() throws Exception {
        String src = code("CashManagementService.java");
        assertThat(src).contains("CounterSessionService.detailsConfirmBlock(counterJdbc, slipId)");
    }

    @Test
    @DisplayName("初回の印刷（紙）と「印刷済み」への遷移が門を通す。再印刷は通さない")
    void print() throws Exception {
        assertThat(code("SlipPrintService.java")).contains("if (!reprint) slipService.assertCustomerConfirmedDetails(slipId);");
        String slip = code("SlipService.java");
        String transition = "assertTransition(slip.getStatus(), \"PRINTED\");";
        int seen = 0;
        for (int at = slip.indexOf(transition); at >= 0; at = slip.indexOf(transition, at + 1)) {
            seen++;
            assertThat(slip.substring(at, Math.min(slip.length(), at + 200)))
                    .as("印刷済みへの遷移 %d 番目", seen).contains("assertCustomerConfirmedDetails(slip.getId());");
        }
        assertThat(seen).as("母数: 印刷済みへ移る所（markAsPrinted と executeActions）").isGreaterThanOrEqualTo(2);
    }
}
