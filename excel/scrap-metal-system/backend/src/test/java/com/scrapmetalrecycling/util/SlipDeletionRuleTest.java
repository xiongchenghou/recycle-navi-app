package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.entity.Slip;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("物理削除してよい伝票の判定（印刷を語る物が 1 つでも在れば印刷済み）")
class SlipDeletionRuleTest {

    private static final LocalDateTime AT = LocalDateTime.of(2026, 10, 22, 10, 0);

    private static Slip voided() {
        return Slip.builder().slipNo(100).status("VOID").previousStatus("SAVED").build();
    }

    @Test
    void 何も語らなければ印刷していない() {
        assertThat(SlipDeletionRule.wasPrinted(voided(), false)).isFalse();
        assertThat(SlipDeletionRule.printedByColumns(Slip.builder().status("VOID").build())).isFalse();
    }

    @Test
    void 記録だけが語っても印刷済み_印刷取消の後の形() {
        assertThat(SlipDeletionRule.printedByColumns(voided())).isFalse();
        assertThat(SlipDeletionRule.wasPrinted(voided(), true)).isTrue();
    }

    @Test
    void printed_at_だけが語っても印刷済み_Excelの伝票の形() {
        Slip slip = voided();
        slip.setPrintedAt(AT);
        assertThat(SlipDeletionRule.wasPrinted(slip, false)).isTrue();
    }

    @Test
    void 作廃前の状態だけが語っても印刷済み() {
        for (String previous : List.of("PRINTED", "LEDGER_CONFIRMED")) {
            Slip slip = voided();
            slip.setPreviousStatus(previous);
            assertThat(SlipDeletionRule.wasPrinted(slip, false)).as(previous).isTrue();
        }
    }

    @Test
    void 控除を固めた時刻だけが語っても印刷済み_印刷取消で降りない() {
        Slip slip = voided();
        slip.setDeductionLockedAt(AT);
        assertThat(SlipDeletionRule.wasPrinted(slip, false)).isTrue();
    }

    @Test
    void 一括の断り文は外す番号を言い_多ければ残りの枚数を言う() {
        assertThat(SlipDeletionRule.batchRefusal(List.of(1, 2))).contains("No.1、No.2").doesNotContain("ほか");
        assertThat(SlipDeletionRule.batchRefusal(List.of(1, 2, 3, 4, 5, 6, 7))).contains("No.5").doesNotContain("No.6").contains("ほか 2 枚");
    }
}
