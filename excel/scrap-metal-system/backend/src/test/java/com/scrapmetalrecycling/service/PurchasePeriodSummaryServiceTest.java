package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.PurchasePeriodSummaryDTO;
import com.scrapmetalrecycling.service.PurchasePeriodSummaryService.Period;
import com.scrapmetalrecycling.service.PurchasePeriodSummaryService.Unit;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 期間の暦と、行の並べ方（純関数）。SQL は {@code PurchasePeriodSummaryIntegrationTest} が実 DB で見る。 */
class PurchasePeriodSummaryServiceTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 10, 25);

    @Test
    void monthToDateComparesWithSameSpanOfPreviousMonth() {
        Period p = PurchasePeriodSummaryService.periodOf(Unit.MONTH, TODAY, TODAY);
        assertThat(p.from()).isEqualTo("2026-10-01");
        assertThat(p.to()).isEqualTo("2026-10-25");
        assertThat(p.end()).isEqualTo("2026-10-31");
        assertThat(p.compareFrom()).isEqualTo("2026-09-01");
        assertThat(p.compareTo()).isEqualTo("2026-09-25");
    }

    @Test
    void finishedMonthComparesWithWholePreviousMonth() {
        Period p = PurchasePeriodSummaryService.periodOf(Unit.MONTH, LocalDate.of(2026, 3, 10), TODAY);
        assertThat(p.to()).isEqualTo("2026-03-31");
        assertThat(p.compareFrom()).isEqualTo("2026-02-01");
        assertThat(p.compareTo()).isEqualTo("2026-02-28");

        Period feb = PurchasePeriodSummaryService.periodOf(Unit.MONTH, LocalDate.of(2026, 2, 1), TODAY);
        assertThat(feb.to()).isEqualTo("2026-02-28");
        assertThat(feb.compareTo()).as("2 月が終わっていれば 1 月は 31 日まで").isEqualTo("2026-01-31");
    }

    @Test
    void midMonthComparisonDoesNotRunPastShorterPreviousMonth() {
        Period p = PurchasePeriodSummaryService.periodOf(Unit.MONTH, LocalDate.of(2026, 3, 30), LocalDate.of(2026, 3, 30));
        assertThat(p.compareTo()).isEqualTo("2026-02-28");
    }

    @Test
    void quartersFollowCalendarYear() {
        Period q4 = PurchasePeriodSummaryService.periodOf(Unit.QUARTER, TODAY, TODAY);
        assertThat(q4.from()).isEqualTo("2026-10-01");
        assertThat(q4.end()).isEqualTo("2026-12-31");
        assertThat(q4.to()).isEqualTo("2026-10-25");
        assertThat(q4.compareFrom()).isEqualTo("2026-07-01");
        assertThat(q4.compareTo()).isEqualTo("2026-07-25");

        Period q1 = PurchasePeriodSummaryService.periodOf(Unit.QUARTER, LocalDate.of(2026, 2, 14), TODAY);
        assertThat(q1.from()).isEqualTo("2026-01-01");
        assertThat(q1.end()).isEqualTo("2026-03-31");
        assertThat(q1.compareFrom()).isEqualTo("2025-10-01");
        assertThat(q1.compareTo()).isEqualTo("2025-12-31");
    }

    @Test
    void yearIsJanuaryToDecember() {
        Period y = PurchasePeriodSummaryService.periodOf(Unit.YEAR, TODAY, TODAY);
        assertThat(y.from()).isEqualTo("2026-01-01");
        assertThat(y.end()).isEqualTo("2026-12-31");
        assertThat(y.to()).isEqualTo("2026-10-25");
        assertThat(y.compareFrom()).isEqualTo("2025-01-01");
        assertThat(y.compareTo()).isEqualTo("2025-10-25");
    }

    @Test
    void futurePeriodIsRejected() {
        assertThatThrownBy(() -> PurchasePeriodSummaryService.periodOf(Unit.MONTH, LocalDate.of(2026, 11, 1), TODAY))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Unit.parse("WEEK")).isInstanceOf(IllegalArgumentException.class);
        assertThat(Unit.parse(" quarter ")).isEqualTo(Unit.QUARTER);
    }

    @Test
    void fourPaymentCellsAlwaysPresentAndOthersKeptSoTheySumToTotal() {
        List<PurchasePeriodSummaryDTO.PaymentPart> parts = PurchasePeriodSummaryService.toPayments(List.of(
                Map.of("method", "TRANSFER", "slip_count", 2L, "total_amount", new BigDecimal("30000")),
                Map.of("method", "CASH", "slip_count", 5L, "total_amount", new BigDecimal("50000")),
                Map.of("method", "ODD", "slip_count", 1L, "total_amount", new BigDecimal("7"))));
        assertThat(parts).extracting(PurchasePeriodSummaryDTO.PaymentPart::getMethod)
                .containsExactly("CASH", "MONTHLY", "TRANSFER", "PAY_LATER", "ODD");
        assertThat(parts.get(1).getAmount()).isEqualByComparingTo("0");
        assertThat(parts.stream().map(PurchasePeriodSummaryDTO.PaymentPart::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add))
                .isEqualByComparingTo("80007");
    }

    @Test
    void monthBucketsRunToPeriodEndAndMarkFutureDays() {
        Period p = PurchasePeriodSummaryService.periodOf(Unit.MONTH, TODAY, TODAY);
        List<PurchasePeriodSummaryDTO.Bucket> buckets = PurchasePeriodSummaryService.toBuckets(Unit.MONTH, p, List.of(
                Map.of("bucket", java.sql.Date.valueOf("2026-10-03"), "slip_count", 4L,
                        "total_amount", new BigDecimal("1200"), "cash_amount", new BigDecimal("1000"))));
        assertThat(buckets).hasSize(31);
        assertThat(buckets.get(2).getSlipCount()).isEqualTo(4);
        assertThat(buckets.get(2).getCashAmount()).isEqualByComparingTo("1000");
        assertThat(buckets.get(24).isFuture()).isFalse();
        assertThat(buckets.get(25).isFuture()).isTrue();

        Period y = PurchasePeriodSummaryService.periodOf(Unit.YEAR, TODAY, TODAY);
        List<PurchasePeriodSummaryDTO.Bucket> months = PurchasePeriodSummaryService.toBuckets(Unit.YEAR, y, List.of());
        assertThat(months).hasSize(12);
        assertThat(months.get(9).getStart()).isEqualTo("2026-10-01");
        assertThat(months.get(9).isFuture()).isFalse();
        assertThat(months.get(10).isFuture()).isTrue();
    }

    @Test
    void averageRoundsToYenAndZeroWithoutSlips() {
        assertThat(PurchasePeriodSummaryService.avg(new BigDecimal("1000"), 3)).isEqualByComparingTo("333");
        assertThat(PurchasePeriodSummaryService.avg(new BigDecimal("1000"), 0)).isEqualByComparingTo("0");
    }

    @Test
    void newCustomerNeedsFirstSlipInPeriodAndRecordNotOlderThanWebHistory() {
        LocalDateTime from = LocalDateTime.of(2026, 10, 1, 0, 0);
        LocalDateTime history = LocalDateTime.of(2026, 8, 29, 9, 0);
        LocalDateTime oct = LocalDateTime.of(2026, 10, 3, 10, 0);
        assertThat(PurchasePeriodSummaryService.isNewCustomer(oct, from, LocalDateTime.of(2026, 9, 30, 9, 0), history)).isTrue();
        assertThat(PurchasePeriodSummaryService.isNewCustomer(oct, from, LocalDateTime.of(2026, 3, 1, 9, 0), history))
                .as("Excel 時代の主档").isFalse();
        assertThat(PurchasePeriodSummaryService.isNewCustomer(oct, from, null, history)).as("控え名だけ").isTrue();
        assertThat(PurchasePeriodSummaryService.isNewCustomer(LocalDateTime.of(2026, 9, 5, 10, 0), from, null, history))
                .as("前の期間に来ている").isFalse();
        assertThat(PurchasePeriodSummaryService.isNewCustomer(null, from, null, history)).isFalse();
    }

    @Test
    void unprintedStopsBeforeTodaySoSlipsStillBeingWorkedOnAreNotListed() {
        LocalDate today = LocalDate.of(2026, 10, 25);
        assertThat(PurchasePeriodSummaryService.unprintedUntil(LocalDateTime.of(2026, 10, 26, 0, 0), today))
                .isEqualTo(LocalDateTime.of(2026, 10, 25, 0, 0));
        assertThat(PurchasePeriodSummaryService.unprintedUntil(LocalDateTime.of(2026, 10, 1, 0, 0), today))
                .as("終わった期間はその終わりまで").isEqualTo(LocalDateTime.of(2026, 10, 1, 0, 0));
    }
}
