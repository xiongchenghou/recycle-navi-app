package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.NotificationDelivery;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mail.javamail.JavaMailSender;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/**
 * テスト伝票は、どの入口・どのチャネルからも外へ出さない。
 * 台帳の claim は「既に送信済み」を返すので、実際の HTTP・SMTP へは出ない。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("テスト伝票は通知しない")
class NotificationServiceTestSlipTest {
    @Mock JavaMailSender defaultMailSender;
    @Mock SlipMapper slipMapper;
    @Mock CustomerMapper customerMapper;
    @Mock NotificationSettingsService notificationSettingsService;
    @Mock CompanySettingsService companySettingsService;
    @Mock NotificationDeliveryLedgerService deliveryLedger;
    @Spy @InjectMocks NotificationService service;

    @BeforeEach
    void allChannelsOn() {
        lenient().when(notificationSettingsService.get()).thenReturn(NotificationSettings.builder()
                .id(1L).autoNotifyOnCreate(true).emailEnabled(true).lineEnabled(true).slackEnabled(true).build());
        lenient().when(deliveryLedger.claim(anyString(), anyString(), anyString(), any(), anyString(), any()))
                .thenReturn(new NotificationDeliveryLedgerService.Claim(false, row(9L, "SLIP_CREATED:42", "SENT")));
    }

    @ParameterizedTest
    @ValueSource(strings = {"EMAIL", "LINE", "SLACK"})
    void explicitChannelIsBlockedForTestSlipOnly(String channel) {
        assertThat(service.notifySlipCreatedChannel(slip(true), channel)).isFalse();
        verify(deliveryLedger, never()).claim(anyString(), anyString(), anyString(), any(), anyString(), any());

        assertThat(service.notifySlipCreatedChannel(slip(false), channel)).isTrue();
        verify(deliveryLedger).claim(eq("SLIP_CREATED:42"), eq("SLIP_CREATED"), eq(channel), any(), anyString(), any());
    }

    @Test
    void automaticSlipCardsAreBlocked() {
        service.notifySlipCreated(slip(true));
        service.notifySlipPrinted(slip(true));

        verify(deliveryLedger, never()).claim(anyString(), anyString(), anyString(), any(), anyString(), any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"SLIP_CREATED:42", "SLIP_CREATED:42:P1", "SLIP_CORRECTION:VOID:42:0:R1"})
    @DisplayName("前に失敗したテスト伝票の通知は、管理画面の再送でも出さない（FAILED のまま残す）")
    void retryOfTestSlipIsRefused(String eventKey) {
        lenient().when(deliveryLedger.find(5L)).thenReturn(row(5L, eventKey, "FAILED"));
        lenient().when(deliveryLedger.claimRetry(5L)).thenReturn(row(5L, eventKey, "IN_PROGRESS"));
        lenient().when(slipMapper.selectById(42L)).thenReturn(Slip.builder().id(42L).isTest(true).build());

        assertThatThrownBy(() -> service.retryDelivery(5L))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("テスト伝票");
        verify(deliveryLedger, never()).claimRetry(anyLong());
    }

    @Test
    void retryOfRealSlipStillGoesOut() {
        NotificationDelivery failed = row(5L, "SLIP_CREATED:42", "FAILED");
        lenient().when(deliveryLedger.find(5L)).thenReturn(failed);
        lenient().when(deliveryLedger.claimRetry(5L)).thenReturn(failed);
        lenient().when(slipMapper.selectById(42L)).thenReturn(Slip.builder().id(42L).isTest(false).build());
        org.mockito.Mockito.doReturn(true).when(service).sendLineMessage("本文");

        service.retryDelivery(5L);

        verify(deliveryLedger).complete(5L, true, null);
    }

    private static SlipDTO slip(boolean test) {
        SlipDTO dto = new SlipDTO();
        dto.setId(42L);
        dto.setSlipNo(100500);
        dto.setStatus("PRINTED");
        dto.setSlipType("PURCHASE");
        dto.setTransactionDate(LocalDateTime.of(2026, 12, 10, 10, 0));
        dto.setTotalAmount(new BigDecimal("2500"));
        dto.setItems(List.of());
        dto.setIsTest(test);
        return dto;
    }

    private static NotificationDelivery row(long id, String eventKey, String status) {
        NotificationDelivery r = new NotificationDelivery();
        r.setId(id);
        r.setEventKey(eventKey);
        r.setChannel("LINE");
        r.setBody("本文");
        r.setStatus(status);
        r.setAttemptCount(1);
        return r;
    }
}
