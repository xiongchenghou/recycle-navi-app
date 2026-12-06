package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.DailyReportMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** ホーム上段（首页改版 D 草稿 DWEqpf2Bcgwf6Q75UatJiv）。 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class HomeSummaryServiceTest {
    @Mock DailyReportMapper mapper;
    @InjectMocks HomeSummaryService service;

    private static Map<String, Object> side(String type, long cnt, String amount, String weight) {
        Map<String, Object> m = new HashMap<>();
        m.put("slip_type", type);
        m.put("cnt", cnt);
        m.put("amount", new BigDecimal(amount));
        m.put("weight", new BigDecimal(weight));
        return m;
    }

    @Test
    @DisplayName("営業中は今日の今まで・先週同曜の同じ時刻と比べる（昨日の終日とは比べない）")
    void openHoursComparesSameTimeLastWeek() {
        LocalDateTime now = LocalDateTime.of(2026, 11, 6, 11, 20);
        when(mapper.sideTotals(eq(LocalDate.of(2026, 11, 6).atStartOfDay()), any(), eq(now)))
                .thenReturn(List.of(side("PURCHASE", 31, "2418300", "12480"), side("SALE", 1, "5000", "100")));
        when(mapper.sideTotals(eq(LocalDate.of(2026, 10, 30).atStartOfDay()), any(), eq(now.minusDays(7))))
                .thenReturn(List.of(side("PURCHASE", 25, "2106000", "11000")));

        HomeSummaryService.Day d = service.day(now);

        assertThat(d.yesterday()).isFalse();
        assertThat(d.date()).isEqualTo(LocalDate.of(2026, 11, 6));
        assertThat(d.purchaseCount()).isEqualTo(31);
        assertThat(d.purchaseAmount()).isEqualByComparingTo("2418300");
        assertThat(d.saleAmount()).isEqualByComparingTo("5000");
        assertThat(d.comparePurchaseAmount()).isEqualByComparingTo("2106000");
        assertThat(d.compareDate()).isEqualTo(LocalDate.of(2026, 10, 30));
    }

    @Test
    @DisplayName("8 時前は昨日の終日・比べる相手は先週同曜の終日")
    void beforeOpeningShowsYesterday() {
        LocalDateTime now = LocalDateTime.of(2026, 11, 7, 7, 40);
        LocalDateTime endOfYesterday = LocalDate.of(2026, 11, 7).atStartOfDay().minusNanos(1);
        when(mapper.sideTotals(eq(LocalDate.of(2026, 11, 6).atStartOfDay()), any(), eq(endOfYesterday)))
                .thenReturn(List.of(side("PURCHASE", 68, "5730000", "28400")));
        when(mapper.sideTotals(eq(LocalDate.of(2026, 10, 30).atStartOfDay()), any(), eq(endOfYesterday.minusDays(7))))
                .thenReturn(List.of());

        HomeSummaryService.Day d = service.day(now);

        assertThat(d.yesterday()).isTrue();
        assertThat(d.fullDay()).isTrue();
        assertThat(d.date()).isEqualTo(LocalDate.of(2026, 11, 6));
        assertThat(d.purchaseAmount()).isEqualByComparingTo("5730000");
        // 先週同曜に伝票が無い → 0（取れなかった null とは別）
        assertThat(d.comparePurchaseAmount()).isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("集計が落ちたら今日の欄は null（0 と偽らない）")
    void failureIsNullNotZero() {
        when(mapper.sideTotals(any(), any(), any())).thenThrow(new RuntimeException("db down"));
        LocalDateTime now = LocalDateTime.of(2026, 11, 6, 11, 20);
        assertThat(service.day(now)).isNull();
        assertThat(service.month(now)).isNull();
    }

    @Test
    @DisplayName("今月: 先月同日の同じ時刻まで・月目標（無ければ null）")
    void monthComparesLastMonthSameDay() {
        LocalDateTime now = LocalDateTime.of(2026, 3, 31, 11, 0);
        when(mapper.sideTotals(eq(LocalDate.of(2026, 3, 1).atStartOfDay()), any(), eq(now)))
                .thenReturn(List.of(side("PURCHASE", 900, "90000000", "1")));
        // 3/31 の先月同日は 2/28（先月に無い日は先月末まで）
        when(mapper.sideTotals(eq(LocalDate.of(2026, 2, 1).atStartOfDay()), eq(LocalDate.of(2026, 3, 1).atStartOfDay()),
                eq(LocalDateTime.of(2026, 2, 28, 11, 0))))
                .thenReturn(List.of(side("PURCHASE", 800, "80000000", "1")));
        when(mapper.monthTarget(LocalDate.of(2026, 3, 1))).thenReturn(null);

        HomeSummaryService.Month m = service.month(now);

        assertThat(m.dayOfMonth()).isEqualTo(31);
        assertThat(m.daysInMonth()).isEqualTo(31);
        assertThat(m.purchaseAmount()).isEqualByComparingTo("90000000");
        assertThat(m.lastMonthPurchaseAmount()).isEqualByComparingTo("80000000");
        assertThat(m.target()).isNull();
    }

    @Test
    @DisplayName("保存のまま: 取引日が昨日 0 時より前（2 日前以前）を区分ごとに数える")
    void staleSavedCountsTwoDaysAndOlder() {
        LocalDateTime now = LocalDateTime.of(2026, 11, 10, 9, 0);
        when(mapper.staleSaved(LocalDate.of(2026, 11, 9).atStartOfDay()))
                .thenReturn(List.of(Map.of("slip_type", "PURCHASE", "cnt", 10L), Map.of("slip_type", "SALE", "cnt", 1L)));

        HomeSummaryService.StaleSaved s = service.staleSaved(now);

        verify(mapper).staleSaved(LocalDate.of(2026, 11, 9).atStartOfDay());
        assertThat(s.purchase()).isEqualTo(10);
        assertThat(s.sale()).isEqualTo(1);
    }

    @Test
    @DisplayName("日結: 今日を締めていれば今日、まだなら昨日（差額つき）")
    void cashCloseTodayThenYesterday() {
        LocalDate today = LocalDate.of(2026, 11, 10);
        Map<String, Object> closed = new HashMap<>();
        closed.put("closed_at", LocalDateTime.of(2026, 11, 9, 19, 0));
        closed.put("difference", new BigDecimal("-500"));
        when(mapper.closing(today)).thenReturn(null);
        when(mapper.closing(today.minusDays(1))).thenReturn(closed);

        HomeSummaryService.CashClose c = service.cashClose(today.atTime(11, 0));
        assertThat(c.today()).isFalse();
        assertThat(c.closed()).isTrue();
        assertThat(c.date()).isEqualTo(today.minusDays(1));
        assertThat(c.difference()).isEqualByComparingTo("-500");

        Map<String, Object> todayClosed = new HashMap<>(closed);
        todayClosed.put("difference", BigDecimal.ZERO);
        when(mapper.closing(today)).thenReturn(todayClosed);
        HomeSummaryService.CashClose c2 = service.cashClose(today.atTime(19, 30));
        assertThat(c2.today()).isTrue();
        assertThat(c2.difference()).isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("日結: 昨日が未締めでも伝票が無かった日なら activity=false（知らせない）")
    void cashCloseUnclosedWithoutActivity() {
        LocalDate today = LocalDate.of(2026, 11, 10);
        when(mapper.closing(any())).thenReturn(null);
        when(mapper.activeDays(any(), any(), any())).thenReturn(0);
        HomeSummaryService.CashClose c = service.cashClose(today.atTime(9, 0));
        assertThat(c.closed()).isFalse();
        assertThat(c.difference()).isNull();
        assertThat(c.activity()).isFalse();

        when(mapper.activeDays(any(), any(), any())).thenReturn(1);
        assertThat(service.cashClose(today.atTime(9, 0)).activity()).isTrue();
    }

    @Test
    @DisplayName("🔴 今日の kg は kg 明細だけ（タイヤの本を混ぜた伝票の総重量は使わない・Codex #1488 指摘 1）")
    void dayWeightIsKgOnly() {
        LocalDateTime now = LocalDateTime.of(2026, 11, 6, 11, 20);
        LocalDateTime from = LocalDate.of(2026, 11, 6).atStartOfDay();
        // 伝票の総重量 12480 は本の数を含む → 使わない
        when(mapper.sideTotals(eq(from), any(), eq(now))).thenReturn(List.of(side("PURCHASE", 31, "2418300", "12480")));
        when(mapper.purchaseKgWeight(from, from.plusDays(1), now)).thenReturn(new BigDecimal("12460"));

        assertThat(service.day(now).purchaseWeight()).isEqualByComparingTo("12460");

        when(mapper.purchaseKgWeight(any(), any(), any())).thenThrow(new RuntimeException("db down"));
        HomeSummaryService.Day d = service.day(now);
        assertThat(d.purchaseWeight()).isNull();
        assertThat(d.purchaseAmount()).isEqualByComparingTo("2418300");
    }
}
