package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.NotificationDelivery;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.DailyReportSlackCard;
import com.scrapmetalrecycling.util.SlipSlackCard;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.mail.javamail.JavaMailSender;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 伝票ごとの通知は Slack のカードだけ（メールは日報・週報・月報だけ・大王 2026-10-18 問答卡）。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("伝票カードの送信（Slack だけ・宛先・累計）")
class NotificationServiceSlipCardTest {
    @Mock JavaMailSender defaultMailSender;
    @Mock SlipMapper slipMapper;
    @Mock CustomerMapper customerMapper;
    @Mock NotificationSettingsService notificationSettingsService;
    @Mock CompanySettingsService companySettingsService;
    @Mock NotificationDeliveryLedgerService deliveryLedger;
    @Spy @InjectMocks NotificationService service;

    private static SlipDTO slip(String type) {
        SlipDTO s = new SlipDTO();
        s.setId(42L);
        s.setSlipNo(101523);
        s.setSlipType(type);
        s.setCustomerId(5L);
        s.setCustomerName("サンプル 太郎");
        s.setPaymentMethod("CASH");
        s.setTotalAmount(new BigDecimal("12000"));
        s.setTransactionDate(LocalDateTime.of(2026, 10, 18, 14, 30));
        s.setPrintedAt(LocalDateTime.of(2026, 10, 18, 14, 32));
        s.setStatus("PRINTED");
        return s;
    }

    private void settings(boolean email, boolean slack) {
        when(notificationSettingsService.get()).thenReturn(NotificationSettings.builder()
                .id(1L).autoNotifyOnCreate(true).emailEnabled(email).emailTo("owner@example.com")
                .emailHtmlEnabled(true).slackEnabled(slack)
                .slackWebhookUrl("https://hooks.slack.com/services/T0/B0/defaultdefault").build());
    }

    private void claimCreates() {
        NotificationDelivery d = new NotificationDelivery();
        d.setId(1L);
        d.setStatus("IN_PROGRESS");
        when(deliveryLedger.claim(anyString(), anyString(), anyString(), any(), anyString(), any()))
                .thenAnswer(inv -> {
                    d.setChannel(inv.getArgument(2));
                    d.setSubject(inv.getArgument(3));
                    d.setBody(inv.getArgument(4));
                    d.setHtmlBody(inv.getArgument(5));
                    return new NotificationDeliveryLedgerService.Claim(true, d);
                });
    }

    @Test
    @DisplayName("自動通知はメールを送らず、Slack へカード（宛先＝買取伝票・本文＝Block Kit）")
    void autoNotifySendsSlackCardOnly() {
        settings(true, true);
        claimCreates();
        doReturn(true).when(service).sendSlackPayload(anyString(), anyString());

        service.notifySlipCreated(slip("PURCHASE"));

        verify(deliveryLedger, never()).claim(anyString(), anyString(), eq("EMAIL"), any(), anyString(), any());
        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(service).sendSlackPayload(eq(SlipSlackCard.ROUTE_PURCHASE), payload.capture());
        assertThat(payload.getValue()).contains("\"attachments\"", "No.101523");
    }

    @Test
    @DisplayName("印刷前（SAVED）の伝票はカードを作らない＝台帳のキーを先取りしない（#925 Codex P1）")
    void savedSlipDoesNotClaimCard() {
        settings(false, true);
        claimCreates();
        SlipDTO s = slip("PURCHASE");
        s.setStatus("SAVED");

        boolean ok = service.notifySlipCreatedChannel(s, "SLACK");

        assertThat(ok).isTrue();
        verify(deliveryLedger, never()).claim(anyString(), anyString(), anyString(), any(), anyString(), any());
    }

    @Test
    @DisplayName("自動通知は LINE を送らない（伝票ごとは Slack カードだけ・#925 Codex P1）")
    void autoNotifyDoesNotSendLine() {
        when(notificationSettingsService.get()).thenReturn(NotificationSettings.builder()
                .id(1L).autoNotifyOnCreate(true).lineEnabled(true).lineBotToken("t").lineGroupId("g")
                .slackEnabled(false).build());
        claimCreates();

        service.notifySlipPrinted(slip("PURCHASE"));

        verify(deliveryLedger, never()).claim(anyString(), anyString(), eq("LINE"), any(), anyString(), any());
    }

    @Test
    @DisplayName("販売伝票は 販売伝票 の宛先へ")
    void saleRoutes() {
        settings(false, true);
        claimCreates();
        doReturn(true).when(service).sendSlackPayload(anyString(), anyString());

        service.notifySlipCreated(slip("SALE"));

        verify(service).sendSlackPayload(eq(SlipSlackCard.ROUTE_SALE), anyString());
    }

    @Test
    @DisplayName("累計の問い合わせが落ちても、カードは送る（欄が空になるだけ）")
    void statsFailureStillSends() {
        settings(false, true);
        claimCreates();
        when(slipMapper.notifyDayProgress(anyString(), any(), any(), any(), any()))
                .thenThrow(new RuntimeException("db down"));
        when(slipMapper.notifyCustomerStats(any(), anyString(), any(), any(), any(), any()))
                .thenThrow(new RuntimeException("db down"));
        when(slipMapper.notifyNewCustomerCounts(any(), any(), any(), any()))
                .thenThrow(new RuntimeException("db down"));
        doReturn(true).when(service).sendSlackPayload(anyString(), anyString());

        service.notifySlipCreated(slip("PURCHASE"));

        verify(service).sendSlackPayload(eq(SlipSlackCard.ROUTE_PURCHASE), anyString());
    }

    @Test
    @DisplayName("累計は伝票の時点（印刷時刻）で数え、先週は 7 日前の同じ時刻まで")
    void countsAsOfThePrintedMoment() {
        when(slipMapper.notifyDayProgress(eq("PURCHASE"), eq(LocalDateTime.of(2026, 10, 18, 0, 0)),
                eq(LocalDateTime.of(2026, 10, 19, 0, 0)), eq(LocalDateTime.of(2026, 10, 18, 14, 32)), eq(42L)))
                .thenReturn(Map.of("cnt", 37L, "amount", new BigDecimal("2384500"), "weight", new BigDecimal("18600")));
        when(slipMapper.notifyDayProgress(eq("PURCHASE"), eq(LocalDateTime.of(2026, 10, 11, 0, 0)),
                eq(LocalDateTime.of(2026, 10, 12, 0, 0)), eq(LocalDateTime.of(2026, 10, 11, 14, 32)), eq(-1L)))
                .thenReturn(Map.of("cnt", 30L, "amount", new BigDecimal("2129000"), "weight", BigDecimal.ZERO));
        when(slipMapper.notifyCustomerStats(eq(5L), eq("PURCHASE"), eq(LocalDateTime.of(2026, 1, 1, 0, 0)),
                any(), any(), eq(42L)))
                .thenReturn(Map.of("visits", 1L, "year_visits", 1L, "year_amount", new BigDecimal("12000")));
        when(slipMapper.notifyNewCustomerCounts(eq(LocalDateTime.of(2026, 10, 18, 0, 0)),
                eq(LocalDateTime.of(2026, 10, 1, 0, 0)), any(), eq(42L)))
                .thenReturn(Map.of("today", 3L, "month", 21L));
        // 今月累計: 月初 0 時〜本日の翌 0 時・この伝票の時点まで・この伝票を含む（大王 10-18「同种单分开算」）
        when(slipMapper.notifyDayProgress(eq("PURCHASE"), eq(LocalDateTime.of(2026, 10, 1, 0, 0)),
                eq(LocalDateTime.of(2026, 10, 19, 0, 0)), eq(LocalDateTime.of(2026, 10, 18, 14, 32)), eq(42L)))
                .thenReturn(Map.of("cnt", 512L, "amount", new BigDecimal("38420600"), "weight", BigDecimal.ZERO));

        SlipSlackCard.Context c = service.slipCardContext(slip("PURCHASE"));

        assertThat(c.monthAmount()).isEqualByComparingTo("38420600");
        assertThat(c.dayAmount()).isEqualByComparingTo("2384500");
        assertThat(c.dayCount()).isEqualTo(37);
        assertThat(c.lastWeekAmount()).isEqualByComparingTo("2129000");
        assertThat(c.visits()).isEqualTo(1);
        assertThat(c.newCustomersToday()).isEqualTo(3);
        assertThat(c.newCustomersMonth()).isEqualTo(21);
    }

    @Test
    @DisplayName("🔴 Excel の履歴・前からの主档がある客（prior_record）は Web で初めての伝票でも「初めてのお客様」にしない")
    void priorRecordIsNotFirstVisit() {
        when(slipMapper.notifyCustomerStats(eq(5L), eq("PURCHASE"), any(), any(), any(), eq(42L)))
                .thenReturn(Map.of("all_visits", 1L, "visits", 1L, "prior_record", true));
        assertThat(service.slipCardContext(slip("PURCHASE")).allVisits()).isEqualTo(2);

        when(slipMapper.notifyCustomerStats(eq(5L), eq("PURCHASE"), any(), any(), any(), eq(42L)))
                .thenReturn(Map.of("all_visits", 1L, "visits", 1L, "prior_record", false));
        assertThat(service.slipCardContext(slip("PURCHASE")).allVisits()).isEqualTo(1);
    }

    @Test
    @DisplayName("伝票の宛先が空なら既定の Webhook へ落とす。経営日報は落とさない（公開チャンネルへ出さない）")
    void webhookFallback() {
        NotificationSettings s = NotificationSettings.builder()
                .slackWebhookUrl("D").slackPurchaseWebhookUrl("P").slackSaleWebhookUrl(" ").build();
        assertThat(NotificationService.slackWebhookFor(s, SlipSlackCard.ROUTE_PURCHASE)).isEqualTo("P");
        assertThat(NotificationService.slackWebhookFor(s, SlipSlackCard.ROUTE_SALE)).isEqualTo("D");
        assertThat(NotificationService.slackWebhookFor(s, null)).isEqualTo("D");
        assertThat(NotificationService.slackWebhookFor(s, DailyReportSlackCard.ROUTE_REPORT)).isNull();
        s.setSlackReportWebhookUrl(" ");
        assertThat(NotificationService.slackWebhookFor(s, DailyReportSlackCard.ROUTE_REPORT)).isNull();
        s.setSlackReportWebhookUrl("R");
        assertThat(NotificationService.slackWebhookFor(s, DailyReportSlackCard.ROUTE_REPORT)).isEqualTo("R");
    }

    private static DailyReportSlackCard.Report dailyReport(boolean closed) {
        return new DailyReportSlackCard.Report(java.time.LocalDate.of(2026, 10, 17), closed,
                LocalDateTime.of(2026, 10, 17, 19, 0), new DailyReportSlackCard.Side(63, new BigDecimal("3842100")),
                null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
                null, null, null, null, null, null, null, null, null, null, null, null);
    }

    @Test
    @DisplayName("🔴 営業日報: Slack は #経営日報 の宛先へ Block Kit、メールは HTML（件名＝結論）。キーは日付＋締め済／未締め")
    void dailyReportRoutesAndKeys() {
        settings(true, true);
        notificationSettingsService.get().setSlackReportWebhookUrl("https://hooks.slack.com/services/T0/B0/reportreport");
        claimCreates();
        doReturn(true).when(service).sendSlackPayload(anyString(), anyString());
        doReturn(true).when(service).sendEmailHtml(anyString(), anyString(), anyString());

        service.notifyDailyReport(dailyReport(true), com.scrapmetalrecycling.util.DailyReportEmail.Extras.none());
        service.notifyDailyReport(dailyReport(false), com.scrapmetalrecycling.util.DailyReportEmail.Extras.none());

        verify(deliveryLedger).claim(eq("DAILY_REPORT:2026-10-17:CLOSED"), eq("DAILY_REPORT"), eq("SLACK"),
                eq(DailyReportSlackCard.ROUTE_REPORT), anyString(), anyString());
        verify(deliveryLedger).claim(eq("DAILY_REPORT:2026-10-17:CLOSED"), eq("DAILY_REPORT"), eq("EMAIL"),
                org.mockito.ArgumentMatchers.startsWith("【営業日報】"), anyString(),
                org.mockito.ArgumentMatchers.contains("<!DOCTYPE html>"));
        verify(deliveryLedger).claim(eq("DAILY_REPORT:2026-10-17:UNCLOSED"), eq("DAILY_REPORT"), eq("SLACK"),
                eq(DailyReportSlackCard.ROUTE_REPORT), anyString(), anyString());
        verify(service, org.mockito.Mockito.times(2)).sendSlackPayload(eq(DailyReportSlackCard.ROUTE_REPORT), anyString());
    }

    @Test
    @DisplayName("🔴 既定の Webhook だけ設定してあっても、営業日報は既定（公開チャンネル）へ送らない。メールは送る")
    void dailyReportNeverFallsBackToDefaultWebhook() {
        settings(true, true);   // 既定の Webhook だけ・#経営日報 は空
        claimCreates();
        doReturn(true).when(service).sendEmailHtml(anyString(), anyString(), anyString());

        service.notifyDailyReport(dailyReport(true), com.scrapmetalrecycling.util.DailyReportEmail.Extras.none());

        verify(deliveryLedger).claim(eq("DAILY_REPORT:2026-10-17:CLOSED"), eq("DAILY_REPORT"), eq("EMAIL"),
                org.mockito.ArgumentMatchers.startsWith("【営業日報】"), anyString(),
                org.mockito.ArgumentMatchers.contains("<!DOCTYPE html>"));
        verify(deliveryLedger, never()).claim(anyString(), anyString(), eq("SLACK"), any(), anyString(), any());
        verify(service, never()).sendSlackPayload(anyString(), anyString());
    }

    @Test
    @DisplayName("台帳の再送: Block Kit の行は同じ宛先へ同じ本文で出す")
    void retryResendsCardToSameRoute() {
        NotificationDelivery failed = new NotificationDelivery();
        failed.setId(4L);
        failed.setChannel("SLACK");
        failed.setSubject(SlipSlackCard.ROUTE_SALE);
        failed.setBody("販売 No.1");
        failed.setHtmlBody("{\"text\":\"x\"}");
        failed.setStatus("IN_PROGRESS");
        failed.setAttemptCount(2);
        failed.setLastAttemptAt(LocalDateTime.now());
        failed.setCreatedAt(LocalDateTime.now());
        when(deliveryLedger.claimRetry(4L)).thenReturn(failed);
        when(deliveryLedger.find(4L)).thenReturn(failed);
        doReturn(true).when(service).sendSlackPayload(SlipSlackCard.ROUTE_SALE, "{\"text\":\"x\"}");

        service.retryDelivery(4L);

        verify(service).sendSlackPayload(SlipSlackCard.ROUTE_SALE, "{\"text\":\"x\"}");
        verify(service, never()).sendSlackMessage(anyString());
    }
}
