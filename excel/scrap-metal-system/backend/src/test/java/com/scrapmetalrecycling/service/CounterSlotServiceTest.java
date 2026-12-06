package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("明細待ちスロット: 分档・目・徽章（純関数）")
class CounterSlotServiceTest {

    @Test
    @DisplayName("送った明細の合計: 明細があるときだけ読む・読めなければ null（草稿が届かなかった客を 0 円で抽かない）")
    void detailsTotalOnlyWithItems() {
        assertThat(CounterSlotService.detailsTotalOrNull("{\"items\":[{}],\"total\":\"¥123,456\"}")).isEqualTo(123_456L);
        assertThat(CounterSlotService.detailsTotalOrNull("{\"items\":[{}],\"total\":\"¥-500\"}")).as("控除で負なら 0").isZero();
        assertThat(CounterSlotService.detailsTotalOrNull("{\"items\":[],\"total\":\"¥123,456\"}")).as("明細が無い").isNull();
        assertThat(CounterSlotService.detailsTotalOrNull("{\"items\":[{}]}")).isNull();
        assertThat(CounterSlotService.detailsTotalOrNull("{\"items\":[{}],\"total\":\"読めない\"}")).isNull();
        assertThat(CounterSlotService.detailsTotalOrNull("壊れた")).isNull();
        assertThat(CounterSlotService.detailsTotalOrNull(null)).isNull();
    }

    @Test
    @DisplayName("線: 4,999＝5 千以下・5,000〜99,999＝MID・10 万から OVER（下限は特典の設定を読む）")
    void tierLines() {
        assertThat(CounterSlotService.tierOf(0, 100_000)).isEqualTo("UNDER_5K");
        assertThat(CounterSlotService.tierOf(4_999, 100_000)).isEqualTo("UNDER_5K");
        assertThat(CounterSlotService.tierOf(5_000, 100_000)).isEqualTo("MID");
        assertThat(CounterSlotService.tierOf(99_999, 100_000)).isEqualTo("MID");
        assertThat(CounterSlotService.tierOf(100_000, 100_000)).isEqualTo("OVER_100K");
        assertThat(CounterSlotService.tierOf(60_000, 50_000)).as("下限を変えれば線も動く").isEqualTo("OVER_100K");
    }

    @Test
    @DisplayName("目 0〜99: 5 千以下は 可乐 3・普通 7・残り 90 が外れ／5 千以上は 可乐 10 だけ")
    void rollsMapToExactRates() {
        int cola = 0, normal = 0, none = 0;
        for (int r = 0; r < 100; r++) {
            switch (CounterSlotService.resultOf(r, 7, 3)) {
                case "COLA" -> cola++;
                case "NORMAL" -> normal++;
                default -> none++;
            }
        }
        assertThat(new int[]{cola, normal, none}).containsExactly(3, 7, 90);
        long midWins = java.util.stream.IntStream.range(0, 100).mapToObj(r -> CounterSlotService.resultOf(r, 0, 10))
                .filter("COLA"::equals).count();
        assertThat(midWins).isEqualTo(10);
        assertThat(java.util.stream.IntStream.range(0, 100).mapToObj(r -> CounterSlotService.resultOf(r, 0, 10)))
                .doesNotContain("NORMAL");
        assertThat(CounterSlotService.resultOf(0, 0, 0)).as("率 0 なら当たらない").isEqualTo("NONE");
    }

    @Test
    @DisplayName("段: 合計が入るのは「起点 ≤ 合計」の最大の段・境目ちょうどは上の段・既定は 0 円 7/3・5,000 円 0/10")
    void bandOfPicksTheHighestStartNotAboveTotal() {
        var bands = CounterSlotService.checkedBands(List.of(
                new CounterSlotService.Band(30_000, 0, 20), new CounterSlotService.Band(0, 7, 3),
                new CounterSlotService.Band(100_000, 0, 30), new CounterSlotService.Band(5_000, 0, 10)));
        assertThat(CounterSlotService.bandOf(0, bands).fromYen()).isZero();
        assertThat(CounterSlotService.bandOf(4_999, bands).fromYen()).isZero();
        assertThat(CounterSlotService.bandOf(5_000, bands).colaRatePct()).isEqualTo(10);
        assertThat(CounterSlotService.bandOf(29_999, bands).colaRatePct()).isEqualTo(10);
        assertThat(CounterSlotService.bandOf(70_000, bands).colaRatePct()).isEqualTo(20);
        assertThat(CounterSlotService.bandOf(100_000, bands).colaRatePct()).isEqualTo(30);
        assertThat(CounterSlotService.DEFAULT_BANDS).containsExactly(
                new CounterSlotService.Band(0, 7, 3), new CounterSlotService.Band(5_000, 0, 10));
    }

    @Test
    @DisplayName("段の検め: 0 円の段が要る・起点の重複・率の範囲・和 100 超・普通は 0 円の段だけ・20 段まで")
    void checkedBandsRefusesBrokenTables() {
        assertThatThrownBy(() -> CounterSlotService.checkedBands(List.of())).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CounterSlotService.checkedBands(List.of(new CounterSlotService.Band(5_000, 0, 10))))
                .hasMessageContaining("0 円");
        assertThatThrownBy(() -> CounterSlotService.checkedBands(List.of(new CounterSlotService.Band(0, 7, 3),
                new CounterSlotService.Band(5_000, 0, 10), new CounterSlotService.Band(5_000, 0, 20)))).hasMessageContaining("2 つ");
        assertThatThrownBy(() -> CounterSlotService.checkedBands(List.of(new CounterSlotService.Band(0, 0, 101))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CounterSlotService.checkedBands(List.of(new CounterSlotService.Band(0, -1, 3))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CounterSlotService.checkedBands(List.of(new CounterSlotService.Band(0, 60, 41))))
                .hasMessageContaining("100%");
        assertThatThrownBy(() -> CounterSlotService.checkedBands(List.of(new CounterSlotService.Band(0, 7, 3),
                new CounterSlotService.Band(5_000, 1, 10)))).hasMessageContaining("普通");
        var many = java.util.stream.IntStream.range(0, 21).mapToObj(i -> new CounterSlotService.Band(i * 1_000L, 0, 1)).toList();
        assertThatThrownBy(() -> CounterSlotService.checkedBands(many)).hasMessageContaining("20");
    }

    @Test
    @DisplayName("徽章: 10／20／50 回・軽トラ 5／10／30 台（届いたものだけ）")
    void badges() {
        assertThat(CounterSlotService.badges(9, new BigDecimal("4.9"))).isEmpty();
        assertThat(CounterSlotService.badges(12, new BigDecimal("5.4"))).containsExactly("VISIT_10", "TRUCK_5");
        assertThat(CounterSlotService.badges(50, new BigDecimal("30.0")))
                .containsExactly("VISIT_10", "VISIT_20", "VISIT_50", "TRUCK_5", "TRUCK_10", "TRUCK_30");
    }
}
