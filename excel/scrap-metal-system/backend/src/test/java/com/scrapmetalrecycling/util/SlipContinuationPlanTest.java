package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 切り方（大王 2026-09-23 23:03・0 が 09-26 に統一）を 1〜30 行すべて釘付けする。期待値は計算せずに書き下す */
@DisplayName("SlipContinuationPlan — 枚数最少・できれば 1 枚 5 行・余りは前から 7 行まで")
class SlipContinuationPlanTest {

    @ParameterizedTest(name = "{0} 行 → {1}")
    @CsvSource(delimiter = '|', value = {
            "1|1", "2|2", "3|3", "4|4", "5|5", "6|6", "7|7",
            "8|5+3", "9|5+4", "10|5+5", "11|6+5", "12|7+5", "13|7+6", "14|7+7",
            "15|5+5+5", "16|6+5+5", "17|7+5+5", "18|7+6+5", "19|7+7+5", "20|7+7+6", "21|7+7+7",
            "22|7+5+5+5", "23|7+6+5+5", "24|7+7+5+5", "25|7+7+6+5", "26|7+7+7+5", "27|7+7+7+6", "28|7+7+7+7",
            "29|7+7+5+5+5", "30|7+7+6+5+5",
    })
    void pinsEveryRowCountFrom1To30(int rows, String expected) {
        List<Integer> want = Arrays.stream(expected.split("\\+")).map(Integer::valueOf).toList();
        assertThat(SlipContinuationPlan.split(rows)).isEqualTo(want);
    }

    @Test
    @DisplayName("大王の原例: 8→5+3・9→5+4・12→7+5・15→5+5+5")
    void daiousOwnExamples() {
        assertThat(SlipContinuationPlan.split(8)).containsExactly(5, 3);
        assertThat(SlipContinuationPlan.split(9)).containsExactly(5, 4);
        assertThat(SlipContinuationPlan.split(12)).containsExactly(7, 5);
        assertThat(SlipContinuationPlan.split(15)).containsExactly(5, 5, 5);
    }

    @Test
    @DisplayName("0 行以下は空")
    void emptyForZero() {
        assertThat(SlipContinuationPlan.split(0)).isEmpty();
        assertThat(SlipContinuationPlan.split(-3)).isEmpty();
    }

    @Test
    @DisplayName("1 枚の上限は SlipService の上限と同じ 7")
    void maxMatchesSlipService() {
        assertThat(SlipContinuationPlan.MAX_ROWS_PER_SLIP)
                .isEqualTo(com.scrapmetalrecycling.service.SlipService.MAX_ITEMS_PER_SLIP);
    }
}
