package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.RetentionMath.Cadence;
import com.scrapmetalrecycling.util.RetentionMath.CompetitorPoint;
import com.scrapmetalrecycling.util.RetentionMath.PriceChange;
import com.scrapmetalrecycling.util.RetentionMath.Visit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("価格に敏感な客の引き留め（裁定 306）: 純粋な計算")
class RetentionMathTest {

    private static LocalDate d(String s) { return LocalDate.parse(s); }
    private static BigDecimal y(long v) { return BigDecimal.valueOf(v); }
    private static Visit key(String day) { return new Visit(d(day), true, y(10_000)); }
    private static Visit other(String day) { return new Visit(d(day), false, BigDecimal.ZERO); }

    @Nested
    @DisplayName("来場の間隔")
    class CadenceTests {

        @Test
        @DisplayName("間隔の中央値は全来場日から・重点品目の回数と金額は重点品目の日だけ")
        void cadenceUsesAllVisitDaysButCountsKeyVisitsSeparately() {
            Cadence c = RetentionMath.cadenceOf(List.of(
                    key("2026-10-01"), other("2026-10-05"), key("2026-10-09"), key("2026-10-21")));
            // 間隔 4,4,12 → 中央値 4
            assertThat(c.medianGapDays()).isEqualTo(4.0);
            assertThat(c.keyVisits()).isEqualTo(3);
            assertThat(c.visits()).isEqualTo(4);
            assertThat(c.lastVisit()).isEqualTo(d("2026-10-21"));
            assertThat(c.keyAmount()).isEqualByComparingTo(y(30_000));
        }

        @Test
        @DisplayName("偶数個の間隔は中の 2 つの平均（本番の percentile_cont と同じ）")
        void evenGapCountAveragesTheMiddleTwo() {
            Cadence c = RetentionMath.cadenceOf(List.of(
                    key("2026-10-01"), key("2026-10-03"), key("2026-10-09"), key("2026-10-10"), key("2026-10-20")));
            // 間隔 2,6,1,10 → 並べて 1,2,6,10 → (2+6)/2 = 4
            assertThat(c.medianGapDays()).isEqualTo(4.0);
        }

        @Test
        @DisplayName("1 回しか来ていない客は間隔が無い（推測で埋めない）")
        void singleVisitHasNoCadence() {
            assertThat(RetentionMath.cadenceOf(List.of(key("2026-10-01"))).medianGapDays()).isNull();
        }

        @Test
        @DisplayName("本人の間隔の 2 倍を『超えた』ら来ていない扱い（ちょうど 2 倍は数えない）")
        void overdueIsStrictlyMoreThanMultiplier() {
            Cadence c = RetentionMath.cadenceOf(List.of(key("2026-10-01"), key("2026-10-08"), key("2026-10-15")));
            // 中央値 7・最後 10-15 → 10-29 でちょうど 14 日 = 2 倍
            assertThat(RetentionMath.isOverdue(c, d("2026-10-29"), 2.0)).isFalse();
            assertThat(RetentionMath.isOverdue(c, d("2026-10-30"), 2.0)).isTrue();
            assertThat(RetentionMath.absenceRatio(c, d("2026-10-29"))).isEqualTo(2.0);
        }

        @Test
        @DisplayName("一覧に入る最初の日 = isOverdue が初めて真になる日（間隔 7 日・2 倍なら 15 日目・ちょうど 14 日目は入らない）")
        void overdueSinceIsFirstDayIsOverdueHolds() {
            Cadence c = new Cadence(4, 4, 7.0, d("2026-11-01"), y(1));
            assertThat(RetentionMath.overdueSince(c, 2.0)).isEqualTo(d("2026-11-16"));
            assertThat(RetentionMath.isOverdue(c, d("2026-11-15"), 2.0)).isFalse();
            assertThat(RetentionMath.isOverdue(c, d("2026-11-16"), 2.0)).isTrue();
            Cadence half = new Cadence(4, 4, 6.5, d("2026-11-01"), y(1));   // 2 倍 = 13 日 → 14 日目から
            assertThat(RetentionMath.overdueSince(half, 2.0)).isEqualTo(d("2026-11-15"));
            assertThat(RetentionMath.overdueSince(new Cadence(1, 1, null, d("2026-11-01"), y(1)), 2.0)).isNull();
        }

        @Test
        @DisplayName("間隔が無ければ来ていない扱いにしない")
        void noCadenceIsNeverOverdue() {
            Cadence c = RetentionMath.cadenceOf(List.of(key("2026-10-01")));
            assertThat(RetentionMath.isOverdue(c, d("2026-12-31"), 2.0)).isFalse();
            assertThat(RetentionMath.absenceRatio(c, d("2026-12-31"))).isNull();
        }
    }

    @Nested
    @DisplayName("自社の価格（その日の最後の値）")
    class OurPriceTests {

        private final List<PriceChange> changes = List.of(
                new PriceChange(LocalDateTime.parse("2026-11-10T09:00"), y(1900), y(1950)),
                new PriceChange(LocalDateTime.parse("2026-11-20T08:30"), y(1950), y(2000)),
                new PriceChange(LocalDateTime.parse("2026-11-20T12:52"), y(2000), y(1850)));

        @Test
        @DisplayName("同じ日に何度も変えたら、その日の最後の値で比べる")
        void lastChangeOfTheDayWins() {
            assertThat(RetentionMath.ourPriceOn(d("2026-11-20"), changes, y(9999))).isEqualByComparingTo(y(1850));
        }

        @Test
        @DisplayName("変更の無い日は直前の変更の値")
        void dayWithoutChangeCarriesThePreviousOne() {
            assertThat(RetentionMath.ourPriceOn(d("2026-11-15"), changes, y(9999))).isEqualByComparingTo(y(1950));
        }

        @Test
        @DisplayName("最初の変更より前の日は、その変更の『前の値』")
        void beforeTheFirstChangeUsesItsOldPrice() {
            assertThat(RetentionMath.ourPriceOn(d("2026-11-01"), changes, y(9999))).isEqualByComparingTo(y(1900));
        }

        @Test
        @DisplayName("変更の記録が無ければ今の単価")
        void noHistoryUsesCurrentPrice() {
            assertThat(RetentionMath.ourPriceOn(d("2026-11-01"), List.of(), y(1777))).isEqualByComparingTo(y(1777));
        }
    }

    @Nested
    @DisplayName("相手の価格（官网価＋店員の補録・新しい方を優先）")
    class CompetitorPriceTests {

        @Test
        @DisplayName("官网価はその日の行だけを使う（古い日の値で鳴らさない）")
        void officialOnlyCountsOnItsOwnDay() {
            Map<LocalDate, BigDecimal> official = Map.of(d("2026-11-19"), y(1900));
            assertThat(RetentionMath.competitorOn(d("2026-11-20"), official, List.of(), 7)).isEmpty();
            assertThat(RetentionMath.competitorOn(d("2026-11-19"), official, List.of(), 7))
                    .contains(new CompetitorPoint(d("2026-11-19"), y(1900), "OFFICIAL"));
        }

        @Test
        @DisplayName("補録は有効日数のあいだ効く・それを過ぎたら使わない")
        void reportIsValidForConfiguredDays() {
            List<CompetitorPoint> reports = List.of(new CompetitorPoint(d("2026-11-14"), y(2050), "REPORTED"));
            assertThat(RetentionMath.competitorOn(d("2026-11-20"), Map.of(), reports, 7)).isPresent();
            assertThat(RetentionMath.competitorOn(d("2026-11-21"), Map.of(), reports, 7)).isPresent();
            assertThat(RetentionMath.competitorOn(d("2026-11-22"), Map.of(), reports, 7)).isEmpty();
        }

        @Test
        @DisplayName("補録の日より後の官网価があれば官网価・同じ日なら補録（店頭の実価）")
        void newerWinsAndTieGoesToTheReport() {
            List<CompetitorPoint> reports = List.of(new CompetitorPoint(d("2026-11-18"), y(2050), "REPORTED"));
            Optional<CompetitorPoint> later = RetentionMath.competitorOn(
                    d("2026-11-19"), Map.of(d("2026-11-19"), y(1900)), reports, 7);
            assertThat(later).map(CompetitorPoint::source).contains("OFFICIAL");

            Optional<CompetitorPoint> sameDay = RetentionMath.competitorOn(
                    d("2026-11-18"), Map.of(d("2026-11-18"), y(1900)), reports, 7);
            assertThat(sameDay).map(CompetitorPoint::source).contains("REPORTED");
            assertThat(sameDay).map(CompetitorPoint::price).contains(y(2050));
        }

        @Test
        @DisplayName("開単の提示だけ: 今日の官网価がまだ無ければ、いちばん近い過去の官网価で比べる（D 稿 ④-E）")
        void carriedUsesLatestPastOfficialWhenTodayIsMissing() {
            Map<LocalDate, BigDecimal> official = Map.of(d("2026-11-17"), y(1800), d("2026-11-19"), y(1900));
            assertThat(RetentionMath.competitorCarried(d("2026-11-20"), official, List.of(), 7))
                    .contains(new CompetitorPoint(d("2026-11-19"), y(1900), "OFFICIAL"));
            // 今日の値が取れたら今日の値（過去へ戻らない）
            Map<LocalDate, BigDecimal> withToday = Map.of(d("2026-11-19"), y(1900), d("2026-11-20"), y(1950));
            assertThat(RetentionMath.competitorCarried(d("2026-11-20"), withToday, List.of(), 7))
                    .contains(new CompetitorPoint(d("2026-11-20"), y(1950), "OFFICIAL"));
            // 候補の判定が使う competitorOn は今までどおり今日の値だけ
            assertThat(RetentionMath.competitorOn(d("2026-11-20"), official, List.of(), 7)).isEmpty();
        }

        @Test
        @DisplayName("開単の提示だけ: 前の官网価より新しい（同じ日も）補録があれば補録・古い補録なら前の官网価")
        void carriedPrefersReportAsNewAsTheLastOfficial() {
            Map<LocalDate, BigDecimal> official = Map.of(d("2026-11-19"), y(1900));
            List<CompetitorPoint> sameDay = List.of(new CompetitorPoint(d("2026-11-19"), y(2050), "REPORTED"));
            assertThat(RetentionMath.competitorCarried(d("2026-11-20"), official, sameDay, 7))
                    .map(CompetitorPoint::source).contains("REPORTED");
            List<CompetitorPoint> older = List.of(new CompetitorPoint(d("2026-11-18"), y(2050), "REPORTED"));
            assertThat(RetentionMath.competitorCarried(d("2026-11-20"), official, older, 7))
                    .contains(new CompetitorPoint(d("2026-11-19"), y(1900), "OFFICIAL"));
            // 官网価が 1 つも無ければ補録だけ（competitorOn と同じ）
            assertThat(RetentionMath.competitorCarried(d("2026-11-20"), Map.of(), older, 7))
                    .map(CompetitorPoint::price).contains(y(2050));
        }

        @Test
        @DisplayName("未来の日付の補録は使わない")
        void futureReportIsIgnored() {
            List<CompetitorPoint> reports = List.of(new CompetitorPoint(d("2026-11-25"), y(2050), "REPORTED"));
            assertThat(RetentionMath.competitorOn(d("2026-11-20"), Map.of(), reports, 7)).isEmpty();
        }

        @Test
        @DisplayName("同じ日の補録が 2 件あれば高い方（客を引き留めるのに厳しい方）")
        void twoReportsSameDayTakeTheHigher() {
            List<CompetitorPoint> reports = List.of(
                    new CompetitorPoint(d("2026-11-18"), y(2000), "REPORTED"),
                    new CompetitorPoint(d("2026-11-18"), y(2080), "REPORTED"));
            assertThat(RetentionMath.competitorOn(d("2026-11-18"), Map.of(), reports, 7))
                    .map(CompetitorPoint::price).contains(y(2080));
        }
    }

    @Nested
    @DisplayName("候補（裁定 306 卡答 4: 重点品目 3 回以上＋安かった期間に本人の 2 倍以上来ていない）")
    class CandidateTests {

        private final Cadence regular = RetentionMath.cadenceOf(List.of(
                key("2026-10-01"), key("2026-10-08"), key("2026-10-15"), key("2026-10-22")));

        @Test
        @DisplayName("条件が揃えば候補")
        void allConditionsMet() {
            assertThat(RetentionMath.isCandidate(regular, d("2026-11-10"), 2.0, 3,
                    java.util.Set.of(d("2026-11-06")))).isTrue();
        }

        @Test
        @DisplayName("最後に来た日より後に安かった日が無ければ候補にしない（値段のせいとは言えない）")
        void lowerDayMustBeAfterTheLastVisit() {
            assertThat(RetentionMath.isCandidate(regular, d("2026-11-10"), 2.0, 3,
                    java.util.Set.of(d("2026-10-20"), d("2026-10-22")))).isFalse();
        }

        @Test
        @DisplayName("重点品目が 3 回未満なら候補にしない")
        void needsEnoughKeyVisits() {
            Cadence few = RetentionMath.cadenceOf(List.of(
                    key("2026-10-01"), other("2026-10-08"), key("2026-10-15"), other("2026-10-22")));
            assertThat(RetentionMath.isCandidate(few, d("2026-11-10"), 2.0, 3,
                    java.util.Set.of(d("2026-11-06")))).isFalse();
        }

        @Test
        @DisplayName("まだ本人の 2 倍に届いていなければ候補にしない")
        void notOverdueYet() {
            assertThat(RetentionMath.isCandidate(regular, d("2026-11-04"), 2.0, 3,
                    java.util.Set.of(d("2026-11-03")))).isFalse();
        }
    }

    @Test
    @DisplayName("isCheaper: 円に丸めて 1 以上だけ安い（0.4→同額・0.5→安い・負は同額以上）")
    void isCheaperRoundsToYen() {
        assertThat(RetentionMath.isCheaper(new BigDecimal("0.40"))).isFalse();
        assertThat(RetentionMath.isCheaper(new BigDecimal("0.50"))).isTrue();
        assertThat(RetentionMath.isCheaper(BigDecimal.ZERO)).isFalse();
        assertThat(RetentionMath.isCheaper(new BigDecimal("-15"))).isFalse();
        assertThat(RetentionMath.isCheaper(null)).isFalse();
        assertThat(RetentionMath.isCheaper(new BigDecimal("30"))).isTrue();
    }
}
