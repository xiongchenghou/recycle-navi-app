package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.NotificationDeliveryDTO;
import com.scrapmetalrecycling.entity.NotificationDelivery;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mail.javamail.JavaMailSender;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class NotificationServiceDeliveryTrackingTest {
    @Mock JavaMailSender defaultMailSender;
    @Mock SlipMapper slipMapper;
    @Mock CustomerMapper customerMapper;
    @Mock NotificationSettingsService notificationSettingsService;
    @Mock CompanySettingsService companySettingsService;
    @Mock NotificationDeliveryLedgerService deliveryLedger;
    @Spy @InjectMocks NotificationService service;

    @Test
    void retrySendsOnlyAFailedClaimAndRecordsTheResult() {
        NotificationDelivery failed = row(4L, "IN_PROGRESS");
        failed.setChannel("EMAIL");
        failed.setSubject("subject");
        failed.setBody("body");
        when(deliveryLedger.claimRetry(4L)).thenReturn(failed);
        NotificationDelivery sent = row(4L, "SENT");
        when(deliveryLedger.find(4L)).thenReturn(sent);
        doReturn(true).when(service).sendEmail("subject", "body");

        NotificationDeliveryDTO result = service.retryDelivery(4L);

        assertThat(result.status()).isEqualTo("SENT");
        verify(deliveryLedger).complete(4L, true, null);
    }

    @Test
    void confirmedDuplicateReturnsSuccessWithoutSendingAgain() {
        when(notificationSettingsService.get()).thenReturn(NotificationSettings.builder()
                .id(1L).emailEnabled(true).emailTo("owner@example.com").build());
        NotificationDelivery sent = row(7L, "SENT");
        when(deliveryLedger.claim(anyString(), anyString(), anyString(), anyString(), anyString(), isNull()))
                .thenReturn(new NotificationDeliveryLedgerService.Claim(false, sent));

        boolean result = service.notifyReceivableReminder(java.util.List.of(), java.time.LocalDate.of(2026, 9, 8));

        assertThat(result).isTrue();
        verify(defaultMailSender, never()).send(any(org.springframework.mail.SimpleMailMessage.class));
    }

    private static NotificationDelivery row(long id, String status) {
        NotificationDelivery row = new NotificationDelivery();
        row.setId(id);
        row.setStatus(status);
        row.setAttemptCount(1);
        row.setLastAttemptAt(java.time.LocalDateTime.now());
        row.setCreatedAt(java.time.LocalDateTime.now());
        return row;
    }
}
