package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

/** Slack の伝票カードの見出しと先週同曜の比（裁定 98・11-18 注文線の変異 m25 で緑のままだった所）。 */
class SlipSlackCardMutationTest {
    @Test
    void 件数が無ければ見出しに第0件と書かない() {
        SlipSlackCard.Context ctx = new SlipSlackCard.Context(null, new BigDecimal("1794795"), null, null, null, null,
                null, null, null, null, null, false, null, null);
        assertThat(String.join("\n", SlipSlackCard.progressHeaders(ctx))).doesNotContain("第").contains("1,794,795");
    }

    @Test
    void 先週と同額ならプラマイ0パーセント() {
        assertThat(SlipSlackCard.lastWeekComparison(new BigDecimal("100"), new BigDecimal("100"))).isEqualTo("±0%");
        assertThat(SlipSlackCard.lastWeekComparison(new BigDecimal("150"), new BigDecimal("100"))).isEqualTo("+50%");     // 対照
    }

}
