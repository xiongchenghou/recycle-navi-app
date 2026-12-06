package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.NotificationDelivery;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mail.javamail.JavaMailSender;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 印刷時の伝票通知は「保存時に自動通知」の開関に左右されない（PR #924 Codex P1）。
 *
 * <p>開関 OFF の店で F8・自動印刷・強制印刷が再び黙らないことを守る。
 * 台帳の claim が「既に送信済み」を返すようにして、実際の HTTP へは出さない。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("印刷時の伝票通知は autoNotifyOnCreate を見ない")
class NotificationServiceSlipPrintedTest {
    @Mock JavaMailSender defaultMailSender;
    @Mock SlipMapper slipMapper;
    @Mock CustomerMapper customerMapper;
    @Mock NotificationSettingsService notificationSettingsService;
    @Mock CompanySettingsService companySettingsService;
    @Mock NotificationDeliveryLedgerService deliveryLedger;
    @Spy @InjectMocks NotificationService service;

    private void settingsWithAutoNotify(boolean auto) {
        when(notificationSettingsService.get()).thenReturn(NotificationSettings.builder()
                .id(1L).autoNotifyOnCreate(auto)
                .slackEnabled(true).slackWebhookUrl("https://hooks.slack.com/services/T0/B0/abcdefghijkl")
                .build());
        NotificationDelivery sent = new NotificationDelivery();
        sent.setId(9L);
        sent.setStatus("SENT");
        lenient().when(deliveryLedger.claim(anyString(), anyString(), anyString(), any(), anyString(), any()))
                .thenReturn(new NotificationDeliveryLedgerService.Claim(false, sent));
    }

    private static SlipDTO slip() {
        SlipDTO dto = new SlipDTO();
        dto.setId(42L);
        dto.setSlipNo(100500);
        dto.setStatus("PRINTED");
        return dto;
    }

    @Test
    @DisplayName("開関 OFF でも印刷の通知は Slack の台帳へ載る")
    void printedNotifiesEvenWhenAutoNotifyOff() {
        settingsWithAutoNotify(false);

        service.notifySlipPrinted(slip());

        verify(deliveryLedger).claim(eq("SLIP_CREATED:42"), eq("SLIP_CREATED"), eq("SLACK"), any(), anyString(), any());
    }

    @Test
    @DisplayName("保存時の自動通知は従来どおり開関 OFF なら送らない")
    void createdStillRespectsAutoNotifyOff() {
        settingsWithAutoNotify(false);

        service.notifySlipCreated(slip());

        verify(deliveryLedger, never()).claim(anyString(), anyString(), anyString(), any(), anyString(), any());
    }
}
