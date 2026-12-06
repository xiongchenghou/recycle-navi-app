package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.NotificationDelivery;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mail.javamail.JavaMailSender;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 金属行情の周报・快报の送信口（大王 2026-10-31）。旧「【価格変動アラート】」（LINE/Slack/メールへ毎日）の置き換え。
 * メールだけ・HTML と平文を両方・送信台帳で event ごとに 1 回。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("NotificationService 金属行情メール")
class NotificationServiceMetalMarketEmailTest {

    @Mock private JavaMailSender defaultMailSender;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private NotificationSettingsService notificationSettingsService;
    @Mock private NotificationDeliveryLedgerService deliveryLedger;

    @InjectMocks private NotificationService notificationService;

    private static NotificationSettings settings(boolean email, boolean line, boolean slack) {
        NotificationSettings s = new NotificationSettings();
        s.setId(1L);
        s.setEmailEnabled(email);
        s.setLineEnabled(line);
        s.setSlackEnabled(slack);
        return s;
    }

    @Test
    @DisplayName("メールが無効なら送らない（台帳にも積まない）")
    void emailDisabledSendsNothing() {
        when(notificationSettingsService.get()).thenReturn(settings(false, true, true));

        boolean sent = notificationService.notifyMetalMarketEmail("METAL_WEEKLY:2026-W44", "METAL_WEEKLY_REPORT", "s", "p", "<p>h</p>");

        assertThat(sent).isFalse();
        verifyNoInteractions(deliveryLedger);
    }

    @Test
    @DisplayName("メールだけを HTML＋平文で台帳へ（LINE・Slack が有効でも送らない）")
    void emailOnlyWithHtml() {
        when(notificationSettingsService.get()).thenReturn(settings(true, true, true));
        NotificationDelivery done = new NotificationDelivery();
        done.setStatus("SENT");
        when(deliveryLedger.claim(anyString(), anyString(), anyString(), any(), any(), any()))
                .thenReturn(new NotificationDeliveryLedgerService.Claim(false, done));

        boolean sent = notificationService.notifyMetalMarketEmail("METAL_FLASH:JX:2026-11-05:2380->2280", "METAL_FLASH",
                "【快报】铜建値一次急跌", "plain", "<html>h</html>");

        assertThat(sent).as("既に SENT の event は成功扱いで二度送らない").isTrue();
        verify(deliveryLedger).claim(eq("METAL_FLASH:JX:2026-11-05:2380->2280"), eq("METAL_FLASH"), eq("EMAIL"),
                eq("【快报】铜建値一次急跌"), eq("plain"), eq("<html>h</html>"));
        verify(deliveryLedger, never()).claim(anyString(), anyString(), eq("LINE"), any(), any(), any());
        verify(deliveryLedger, never()).claim(anyString(), anyString(), eq("SLACK"), any(), any(), any());
    }
}
