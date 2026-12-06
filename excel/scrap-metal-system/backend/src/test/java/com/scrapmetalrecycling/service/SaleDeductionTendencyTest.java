package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.SaleDeductionTendency.Sample;
import com.scrapmetalrecycling.service.SaleDeductionTendency.Stats;
import com.scrapmetalrecycling.service.SaleDeductionTendencyService.SystemItem;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("売鉄 G: いつもの引き方の数え方（裁定 282〔仮番〕）")
class SaleDeductionTendencyTest {

    @Test
    @DisplayName("いつも＝中央値（引かれなかった 0% の回も数える）・最大・回数")
    void medianIncludesZeroRounds() {
        Stats s = SaleDeductionTendency.of(List.of(
                new Sample(1000, 0), new Sample(1000, 0), new Sample(1000, 10), new Sample(2000, 40), new Sample(1000, 15)));
        // 0, 0, 1.0, 2.0, 1.5 → 並べて 0, 0, 1.0, 1.5, 2.0
        assertThat(s.count()).isEqualTo(5);
        assertThat(s.median()).isEqualTo(1.0);
        assertThat(s.max()).isEqualTo(2.0);
        assertThat(s.excluded()).isZero();
    }

    @Test
    @DisplayName("偶数回は真ん中 2 つの平均・小数 2 桁")
    void evenCountAveragesTheMiddle() {
        Stats s = SaleDeductionTendency.of(List.of(new Sample(3000, 10), new Sample(3000, 20), new Sample(1000, 5), new Sample(1000, 30)));
        // 0.333.., 0.666.., 0.5, 3.0 → 0.333, 0.5, 0.666, 3.0 → (0.5+0.666)/2 = 0.5833
        assertThat(s.median()).isEqualTo(0.58);
        assertThat(s.max()).isEqualTo(3.0);
    }

    @Test
    @DisplayName("20% を超える行・マイナスの行は数えず、何行除いたかを返す。20% ちょうどは数える")
    void outliersAreExcludedAndCounted() {
        Stats s = SaleDeductionTendency.of(List.of(
                new Sample(1000, 10), new Sample(1000, 200), new Sample(1000, 201), new Sample(1000, 900), new Sample(1000, -5)));
        assertThat(s.count()).isEqualTo(2);
        assertThat(s.max()).isEqualTo(20.0);
        assertThat(s.excluded()).isEqualTo(3);
    }

    @Test
    @DisplayName("総重量−空車 が 0 以下の行は率が出ないので、回数にも除外にも入れない")
    void noBaseIsNotARound() {
        Stats s = SaleDeductionTendency.of(List.of(new Sample(0, 10), new Sample(-50, 0)));
        assertThat(s).isEqualTo(new Stats(0, null, null, 0));
        assertThat(SaleDeductionTendency.of(List.of())).isEqualTo(new Stats(0, null, null, 0));
    }

    @Test
    @DisplayName("伝票の元の行: 「うち」で抜いた公斤は引かれた分ではない —— 重量引からも基礎からも外す")
    void splitOutKgIsNotDeduction() {
        // 元の行: 総 5200・空 3000・重量引 520（うち 500 は別品名へ抜いた分＋本当の引き 20）
        SystemItem parent = new SystemItem(1, null, "鉄くず", 5200, 3000, 0, 520);
        SystemItem child = new SystemItem(2, 1, "ダライ粉", 500, 0, 0, 5);
        List<SystemItem> slip = List.of(parent, child);
        Sample p = SaleDeductionTendencyService.systemSample(slip, parent);
        assertThat(p.base()).isEqualTo(1700);
        assertThat(p.deduction()).isEqualTo(20);
        Sample c = SaleDeductionTendencyService.systemSample(slip, child);
        assertThat(c.base()).isEqualTo(500);
        assertThat(c.deduction()).isEqualTo(5);
    }

    @Test
    @DisplayName("ダスト引（旧い率の伝票）も引かれた分に入れる")
    void dustCountsAsDeduction() {
        SystemItem it = new SystemItem(1, null, "鉄くず", 2000, 1000, 50, 0);
        assertThat(SaleDeductionTendencyService.systemSample(List.of(it), it).deduction()).isEqualTo(50);
    }
}
