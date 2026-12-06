package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 取消・補記の「あるべき残高 ±」は、その伝票の束だけで前後を比べる（同じ日の別の伝票が間に入っても混ざらない） */
class CashManagementBundleDeltaTest {

    private static CashSpentService.Row row(long ledgerId, long slipId, long head, String amount) {
        BigDecimal a = new BigDecimal(amount);
        return new CashSpentService.Row(ledgerId, slipId, (int) slipId, "客", "op", null, null,
                a, BigDecimal.ZERO, a, head, 1, a, null, false, 0, BigDecimal.ZERO);
    }

    private static java.math.BigDecimal delta(List<CashSpentService.Row> before, List<CashSpentService.Row> after,
                                               List<CashSpentService.Row> membersFrom, long slipId) {
        var members = CashManagementService.bundleMembers(membersFrom, slipId);
        return CashManagementService.bundleNet(before, members).subtract(CashManagementService.bundleNet(after, members));
    }

    @Test
    void bundleNetSumsOnlyTheSameBundle() {
        var rows = List.of(row(1, 10, 10, "30000"), row(2, 11, 10, "20000"), row(3, 20, 20, "99999"));
        assertThat(CashManagementService.bundleMembers(rows, 11L)).containsExactlyInAnyOrder(10L, 11L);
        assertThat(CashManagementService.bundleNet(rows, CashManagementService.bundleMembers(rows, 11L))).isEqualByComparingTo("50000");
        assertThat(CashManagementService.bundleMembers(rows, 99L)).isEmpty();
    }

    @Test
    void anotherSlipChangingBetweenTheTwoReadsDoesNotLeakIntoTheDelta() {
        var before = List.of(row(1, 10, 10, "59800"), row(3, 20, 20, "10000"));
        // 取消の後に読んだら、別の伝票 30 も同じ日に記入されていた
        var after = List.of(row(3, 20, 20, "10000"), row(4, 30, 30, "45000"));
        assertThat(delta(before, after, before, 10L)).isEqualByComparingTo("59800");
    }

    @Test
    void cancellingTheHeadOfASplitBundleComparesTheSameSlips() {
        // 束 10+11（印紙 200 は頭 10 の行で引く）。頭 10 を取消すと 11 が新しい頭になり印紙を背負う
        var before = List.of(row(1, 10, 10, "29800"), row(2, 11, 10, "20000"));
        var after = List.of(row(2, 11, 11, "19800"));
        // 頭の id で比べると 49800−0 になってしまう。顔ぶれで比べれば 49800−19800
        assertThat(delta(before, after, before, 10L)).isEqualByComparingTo("30000");
    }
}
