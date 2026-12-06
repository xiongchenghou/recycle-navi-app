package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.DailyReportMapper;
import com.scrapmetalrecycling.util.DailyReportSlackCard;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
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
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("営業日報の集計と送る時機（日結の直後／19:00 未締め）")
class DailyBusinessReportServiceTest {
    @Mock DailyReportMapper mapper;
    @Mock NotificationService notificationService;
    @Mock CashSpentService cashSpentService;
    @Mock LegalLedgerPdfService legalLedger;
    @InjectMocks DailyBusinessReportService service;

    private static final LocalDate DAY = LocalDate.of(2026, 10, 17);

    private static Map<String, Object> row(Object... kv) {
        Map<String, Object> m = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return m;
    }

    @Test
    @DisplayName("19:00: 今日が締まっていれば送らない")
    void unclosedJobSkipsWhenClosed() {
        when(mapper.closing(any())).thenReturn(row("difference", BigDecimal.ZERO, "closed_by", "佐藤",
                "closed_at", LocalDateTime.now()));

        service.sendUnclosedIfNeeded();

        verify(notificationService, never()).notifyDailyReport(any(), any());
    }

    @Test
    @DisplayName("🔴 19:00: 締まっていなければ未締めの版を送る（日結の行が無い・行はあるが締め時刻が無い）")
    void unclosedJobSendsWhenNotClosed() {
        when(mapper.closing(any())).thenReturn(null);
        service.sendUnclosedIfNeeded();
        ArgumentCaptor<DailyReportSlackCard.Report> r = ArgumentCaptor.forClass(DailyReportSlackCard.Report.class);
        verify(notificationService).notifyDailyReport(r.capture(), any());
        assertThat(r.getValue().closed()).isFalse();
        assertThat(r.getValue().closing().closed()).isFalse();
    }

    @Test
    @DisplayName("日結の直後は締め済の版。差額と締めた人を載せる")
    void onDayClosedSendsClosed() {
        when(mapper.closing(DAY)).thenReturn(row("difference", new BigDecimal("-3000"), "closed_by", "佐藤",
                "closed_at", LocalDateTime.of(2026, 10, 17, 18, 30)));

        service.onDayClosed(DAY);

        ArgumentCaptor<DailyReportSlackCard.Report> r = ArgumentCaptor.forClass(DailyReportSlackCard.Report.class);
        verify(notificationService).notifyDailyReport(r.capture(), any());
        assertThat(r.getValue().closed()).isTrue();
        assertThat(r.getValue().closing().difference()).isEqualByComparingTo("-3000");
        assertThat(r.getValue().closing().closedBy()).isEqualTo("佐藤");
    }

    @Test
    @DisplayName("過去の日を後から締めたら、その日の終わりまでを数える（今の時刻で先週・先月を切らない）")
    void pastDayCountsWholeDay() {
        service.build(DAY, true, LocalDateTime.of(2026, 10, 18, 9, 0));

        LocalDateTime endOfDay = LocalDate.of(2026, 10, 18).atStartOfDay().minusNanos(1);
        verify(mapper).sideTotals(eq(DAY.atStartOfDay()), eq(DAY.plusDays(1).atStartOfDay()), eq(endOfDay));
        verify(mapper).sideTotals(eq(DAY.minusDays(7).atStartOfDay()), eq(DAY.minusDays(6).atStartOfDay()),
                eq(endOfDay.minusDays(7)));
        // 今月累計は月初から・先月同期は先月 1 日〜先月の同じ日まで
        verify(mapper).sideTotals(eq(LocalDate.of(2026, 10, 1).atStartOfDay()), eq(DAY.plusDays(1).atStartOfDay()), eq(endOfDay));
        verify(mapper).sideTotals(eq(LocalDate.of(2026, 9, 1).atStartOfDay()), eq(LocalDate.of(2026, 9, 18).atStartOfDay()),
                eq(endOfDay.minusMonths(1)));
    }

    @Test
    @DisplayName("区分ごとの件数・金額、区分に伝票が無ければ 0 件（取れなかったとは別）")
    void sidesAndZero() {
        LocalDateTime asOf = LocalDateTime.of(2026, 10, 17, 19, 0);
        when(mapper.sideTotals(DAY.atStartOfDay(), DAY.plusDays(1).atStartOfDay(), asOf))
                .thenReturn(List.of(row("slip_type", "PURCHASE", "cnt", 63L, "amount", new BigDecimal("3842100"),
                        "weight", new BigDecimal("28400"))));

        var r = service.build(DAY, false, asOf);

        assertThat(r.purchase().count()).isEqualTo(63);
        assertThat(r.purchase().amount()).isEqualByComparingTo("3842100");
        assertThat(r.purchaseWeightKg()).isEqualByComparingTo("28400");
        assertThat(r.sale().count()).isZero();
    }

    @Test
    @DisplayName("客: 新規・区分（法人／屋号＝その他／記録なし＝個人）・未登録・上位 2 人（買取金額順）")
    void customers() {
        when(mapper.customers(any(), any(), any())).thenReturn(List.of(
                row("customer_id", 1L, "name", "A", "kind", "CORPORATE", "buy_amount", new BigDecimal("420000"), "is_new", false),
                row("customer_id", 2L, "name", "B ", "kind", null, "buy_amount", new BigDecimal("130000"), "is_new", true),
                row("customer_id", 3L, "name", "C", "kind", "SOLE_PROPRIETOR", "buy_amount", new BigDecimal("500000"), "is_new", false),
                row("customer_id", null, "name", "飛び込み", "kind", null, "buy_amount", new BigDecimal("900000"), "is_new", false)));

        var r = service.build(DAY, true, LocalDateTime.of(2026, 10, 17, 18, 0));

        assertThat(r.visitors()).isEqualTo(4);
        assertThat(r.newVisitors()).isEqualTo(1);
        assertThat(r.corporate()).isEqualTo(1);
        assertThat(r.other()).isEqualTo(1);
        assertThat(r.individual()).isEqualTo(1);
        assertThat(r.unregistered()).isEqualTo(1);
        assertThat(r.top()).extracting(DailyReportSlackCard.TopCustomer::name).containsExactly("C", "A");
    }

    @Test
    @DisplayName("非鉄の重量 = 分類名が「鉄」で始まらないものの合計")
    void nonFerrous() {
        when(mapper.purchaseCategories(any(), any(), any())).thenReturn(List.of(
                row("category", "鉄類", "amount", new BigDecimal("730000"), "weight", new BigDecimal("22900")),
                row("category", "銅類", "amount", new BigDecimal("1620000"), "weight", new BigDecimal("1400")),
                row("category", "アルミ類", "amount", new BigDecimal("360000"), "weight", new BigDecimal("1600"))));

        var r = service.build(DAY, true, LocalDateTime.of(2026, 10, 17, 18, 0));

        assertThat(r.nonFerrousWeightKg()).isEqualByComparingTo("3000");
        assertThat(r.categories()).hasSize(3);
    }

    @Test
    @DisplayName("どの集計が落ちても日報は送り、その欄だけ空（日結も止めない）")
    void failuresDoNotStopTheReport() {
        when(mapper.sideTotals(any(), any(), any())).thenThrow(new RuntimeException("db down"));
        when(mapper.customers(any(), any(), any())).thenThrow(new RuntimeException("db down"));
        when(mapper.purchaseCategories(any(), any(), any())).thenThrow(new RuntimeException("db down"));
        when(mapper.closing(any())).thenThrow(new RuntimeException("db down"));
        when(mapper.attention(any(), any())).thenThrow(new RuntimeException("db down"));
        when(mapper.categoryUnitPrices(any(), any(), any())).thenThrow(new RuntimeException("db down"));
        when(legalLedger.dailyIdCheck(any())).thenThrow(new RuntimeException("db down"));

        assertThatCode(() -> service.onDayClosed(DAY)).doesNotThrowAnyException();

        ArgumentCaptor<DailyReportSlackCard.Report> r = ArgumentCaptor.forClass(DailyReportSlackCard.Report.class);
        verify(notificationService).notifyDailyReport(r.capture(), any());
        assertThat(r.getValue().purchase()).isNull();
        assertThat(r.getValue().visitors()).isNull();
        assertThat(r.getValue().categories()).isNull();
        assertThat(r.getValue().notifyTotal()).isNull();
        assertThat(r.getValue().market()).isNull();
        assertThat(r.getValue().idCheck()).isNull();
    }

    @Test
    @DisplayName("🔴 相場と単価: 平均＝金額÷正味重量・建値は分類の金属・LME 前日比は直近 2 回・無ければ null（作らない）")
    void marketByCategory() {
        when(mapper.categoryUnitPrices(any(), any(), any())).thenReturn(List.of(
                row("category", "線類", "priced_amount", new BigDecimal("2098120"), "priced_weight", new BigDecimal("2063.5"), "metal", "COPPER"),
                row("category", "アルミ", "priced_amount", new BigDecimal("122565"), "priced_weight", new BigDecimal("315"), "metal", "ALUMINUM"),
                row("category", "鉄類", "priced_amount", new BigDecimal("879615"), "priced_weight", new BigDecimal("20095.73"), "metal", null),
                row("category", "調整だけ", "priced_amount", null, "priced_weight", null, "metal", null)));
        when(mapper.selfQuotedAsOf(DAY)).thenReturn(List.of(row("metal_type", "COPPER", "domestic_price", new BigDecimal("2380"))));
        when(mapper.lmeLatestTwo(DAY)).thenReturn(List.of(
                row("metal_type", "COPPER", "price", new BigDecimal("13.18"), "rn", 1L),
                row("metal_type", "COPPER", "price", new BigDecimal("13.35"), "rn", 2L),
                row("metal_type", "ALUMINUM", "price", new BigDecimal("3.04"), "rn", 1L)));

        var m = service.build(DAY, true, LocalDateTime.of(2026, 10, 17, 18, 0)).market();

        assertThat(m).extracting(DailyReportSlackCard.MarketLine::category).containsExactly("線類", "アルミ", "鉄類");
        assertThat(m.get(0).avgUnitPrice()).isEqualByComparingTo("1017");
        assertThat(m.get(0).tatene()).isEqualByComparingTo("2380");
        assertThat(m.get(0).lmeChangePct()).isEqualByComparingTo("-1.2734");
        assertThat(m.get(1).tatene()).isNull();          // アルミに自社建値は無い
        assertThat(m.get(1).lmeChangePct()).isNull();    // 1 回分しか無ければ前日比は出さない
        assertThat(m.get(2).metal()).isNull();
        assertThat(m.get(2).avgUnitPrice()).isEqualByComparingTo("44");
    }

    @Test
    @DisplayName("本人確認: 台帳の判定の件数をそのまま載せる")
    void idCheckFromLedger() {
        when(legalLedger.dailyIdCheck(DAY)).thenReturn(new LegalLedgerPdfService.DailyIdCheck(63, 2));
        var c = service.build(DAY, true, LocalDateTime.of(2026, 10, 17, 18, 0)).idCheck();
        assertThat(c.applicable()).isEqualTo(63);
        assertThat(c.actionNeeded()).isEqualTo(2);
    }

    @Test
    @DisplayName("送信で例外が出ても呼び側（日結・定時ジョブ）へ投げない")
    void sendFailureIsSwallowed() {
        when(notificationService.notifyDailyReport(any(), any())).thenThrow(new RuntimeException("slack down"));
        assertThatCode(() -> service.onDayClosed(DAY)).doesNotThrowAnyException();
        assertThatCode(() -> service.sendUnclosedIfNeeded()).doesNotThrowAnyException();
    }

    private static CashSpentService.Row spent(String ledger, String stamp, String net) {
        return new CashSpentService.Row(1L, 1L, 1, "客", "op", null, DAY,
                new BigDecimal(ledger), new BigDecimal(stamp), new BigDecimal(net), 1L, 1, new BigDecimal(ledger),
                1L, false, 1, new BigDecimal(ledger));
    }

    @Test
    @DisplayName("🔴 現金で支払 = 日結と同じ実付額（出納帳 − 束ごとの印紙控除）。伝票の合計ではない")
    void cashPaidIsNetOfStampLikeDailyClosing() {
        when(cashSpentService.rows(DAY, DAY)).thenReturn(List.of(spent("60000", "200", "59800"), spent("5000", "0", "5000")));
        when(mapper.purchasePayments(any(), any(), any())).thenReturn(List.of(
                row("method", "CASH", "cnt", 9L, "amount", new BigDecimal("999999")),
                row("method", "BANK_TRANSFER", "cnt", 1L, "amount", new BigDecimal("300000"))));

        var r = service.build(DAY, true, LocalDateTime.of(2026, 10, 17, 18, 0));

        assertThat(r.cashPaid().count()).isEqualTo(2);
        assertThat(r.cashPaid().amount()).isEqualByComparingTo("64800");
        assertThat(r.otherPaid().count()).isEqualTo(1);
        assertThat(r.otherPaid().amount()).isEqualByComparingTo("300000");
    }

    @Test
    @DisplayName("現金の実付額が取れなければその欄だけ空（0 と偽らない）")
    void cashPaidFailureIsNull() {
        when(cashSpentService.rows(any(), any())).thenThrow(new RuntimeException("db down"));
        var r = service.build(DAY, true, LocalDateTime.of(2026, 10, 17, 18, 0));
        assertThat(r.cashPaid()).isNull();
    }

    @Test
    @DisplayName("🔴 補償: 締めて 5 分以上たつのに締め済の送信記録が無ければ送る（日結直後の非同期が再起動で消えた）")
    void reconcileSendsMissingClosedReport() {
        when(notificationService.hasDailyReportChannel()).thenReturn(true);
        when(mapper.closing(any())).thenReturn(row("difference", BigDecimal.ZERO, "closed_by", "佐藤",
                "closed_at", LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE).minusHours(1)));
        when(mapper.deliveryCount(any())).thenReturn(0);

        service.reconcileClosedReports();

        // 昨日と今日の 2 日分
        verify(notificationService, times(2)).notifyDailyReport(any(), any());
    }

    @Test
    @DisplayName("補償: 送信記録がある・締めたばかり・締まっていない・送る口が無い なら送らない")
    void reconcileSkips() {
        LocalDateTime old = LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE).minusHours(1);
        when(notificationService.hasDailyReportChannel()).thenReturn(true);
        when(mapper.closing(any())).thenReturn(row("closed_at", old, "difference", BigDecimal.ZERO));
        when(mapper.deliveryCount(any())).thenReturn(1);
        service.reconcileClosedReports();

        when(mapper.deliveryCount(any())).thenReturn(0);
        when(mapper.closing(any())).thenReturn(row("closed_at",
                LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE).minusMinutes(1)));
        service.reconcileClosedReports();

        when(mapper.closing(any())).thenReturn(null);
        service.reconcileClosedReports();

        // 日結の行はあるが締めていない（締め時刻が無い）
        when(mapper.closing(any())).thenReturn(row("difference", BigDecimal.ZERO));
        service.reconcileClosedReports();

        when(mapper.closing(any())).thenReturn(row("closed_at", old));
        when(notificationService.hasDailyReportChannel()).thenReturn(false);
        service.reconcileClosedReports();

        verify(notificationService, never()).notifyDailyReport(any(), any());
    }

    @Test
    @DisplayName("補償の照合キーは送信側と同じ（DAILY_REPORT:日付:CLOSED）")
    void reconcileKeyMatchesSender() {
        assertThat(NotificationService.dailyReportEventKey(DAY, true)).isEqualTo("DAILY_REPORT:2026-10-17:CLOSED");
        assertThat(NotificationService.dailyReportEventKey(DAY, false)).isEqualTo("DAILY_REPORT:2026-10-17:UNCLOSED");
    }

    @Test
    @DisplayName("メールの数字: 先週の重量・枚数、目標、営業日数、今月の新規、作廃の番号と理由。取れない項目は null（0 と偽らない）")
    void extrasForEmail() {
        when(mapper.sideTotals(any(), any(), any())).thenReturn(List.of(
                row("slip_type", "PURCHASE", "cnt", 40L, "amount", new BigDecimal("3000000"), "weight", new BigDecimal("48000")),
                row("slip_type", "SALE", "cnt", 2L, "amount", new BigDecimal("900000"), "weight", BigDecimal.ZERO)));
        when(mapper.monthTarget(LocalDate.of(2026, 10, 1))).thenReturn(new BigDecimal("80000000"));
        when(mapper.activeDays(any(), any(), any())).thenReturn(15, 25);
        when(mapper.customers(any(), any(), any())).thenReturn(List.of(row("is_new", true), row("is_new", false), row("is_new", true)));
        when(mapper.voidedSlips(any(), any())).thenReturn(List.of(
                row("slip_no", 101588, "total_amount", new BigDecimal("48200"), "cancel_reason", "重複")));
        when(mapper.saleReceipts(DAY)).thenThrow(new RuntimeException("db"));

        var x = service.extras(DAY, LocalDateTime.of(2026, 10, 17, 18, 0));

        assertThat(x.purchaseWeightLastWeek()).isEqualByComparingTo("48000");
        assertThat(x.slipsLastWeek()).isEqualTo(42);
        assertThat(x.monthTarget()).isEqualByComparingTo("80000000");
        assertThat(x.businessDays()).isEqualTo(15);
        assertThat(x.businessDaysLastMonth()).isEqualTo(25);
        assertThat(x.newThisMonth()).isEqualTo(2);
        assertThat(x.voidedSlips()).singleElement().satisfies(v -> {
            assertThat(v.slipNo()).isEqualTo(101588);
            assertThat(v.reason()).isEqualTo("重複");
        });
        assertThat(x.saleReceipts()).isNull();
        verify(mapper).activeDays(LocalDateTime.of(2026, 9, 1, 0, 0), LocalDateTime.of(2026, 10, 1, 0, 0),
                LocalDateTime.of(2026, 10, 1, 0, 0).minusNanos(1));
    }
}
