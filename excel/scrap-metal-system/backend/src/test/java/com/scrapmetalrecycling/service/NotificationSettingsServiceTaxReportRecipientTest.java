package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.NotificationSettingsMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@DisplayName("税理士送付先設定")
class NotificationSettingsServiceTaxReportRecipientTest {

    @Mock
    private NotificationSettingsMapper mapper;

    @InjectMocks
    private NotificationSettingsService service;

    @Test
    @DisplayName("税理士送付先だけを整形して更新し、一般通知宛先とSMTP設定を維持する")
    void updatesOnlyDedicatedRecipient() {
        NotificationSettings existing = NotificationSettings.builder()
                .id(1L)
                .emailTo("admin@example.test")
                .smtpUsername("sender@example.test")
                .build();
        when(mapper.selectFirstForUpdate()).thenReturn(existing);

        NotificationSettings saved = service.saveTaxReportRecipient("  accountant@example.jp  ");

        @SuppressWarnings("unchecked")
        ArgumentCaptor<UpdateWrapper<NotificationSettings>> captor =
                ArgumentCaptor.forClass(UpdateWrapper.class);
        verify(mapper).update(isNull(), captor.capture());
        assertThat(captor.getValue().getSqlSet())
                .contains("tax_report_email_to")
                .doesNotContain("smtp_username", "email_enabled");
        assertThat(saved.getEmailTo()).isEqualTo("admin@example.test");
        assertThat(saved.getSmtpUsername()).isEqualTo("sender@example.test");
        assertThat(saved.getTaxReportEmailTo()).isEqualTo("accountant@example.jp");
    }

    @Test
    @DisplayName("不正なメールアドレスはDB更新前に拒否する")
    void rejectsInvalidRecipientBeforePersistence() {
        assertThatThrownBy(() -> service.saveTaxReportRecipient("not-an-email"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("メールアドレス");

        verify(mapper, never()).insert(any(NotificationSettings.class));
        verify(mapper, never()).updateById(any(NotificationSettings.class));
        verify(mapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("DB上限320文字を超える宛先は、永続化前に分かりやすく拒否する")
    void rejectsRecipientLongerThanDatabaseLimit() {
        String tooLong = "a".repeat(309) + "@example.com";

        assertThat(tooLong).hasSize(321);
        assertThatThrownBy(() -> service.saveTaxReportRecipient(tooLong))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("320");

        verify(mapper, never()).insert(any(NotificationSettings.class));
        verify(mapper, never()).updateById(any(NotificationSettings.class));
        verify(mapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("空欄保存は税理士送付先だけを未設定に戻す")
    void clearsDedicatedRecipientWithoutClearingGeneralRecipient() {
        NotificationSettings existing = NotificationSettings.builder()
                .id(1L)
                .emailTo("admin@example.test")
                .taxReportEmailTo("old-accountant@example.jp")
                .build();
        when(mapper.selectFirstForUpdate()).thenReturn(existing);

        NotificationSettings saved = service.saveTaxReportRecipient("   ");

        assertThat(saved.getTaxReportEmailTo()).isEmpty();
        assertThat(saved.getEmailTo()).isEqualTo("admin@example.test");
        verify(mapper).update(isNull(), any(UpdateWrapper.class));
    }

    @Test
    @DisplayName("従来の通知設定画面が専用項目を送らなくても保存済み税理士宛先を消さない")
    void generalSettingsSavePreservesDedicatedRecipientWhenFieldIsAbsent() {
        NotificationSettings existing = NotificationSettings.builder()
                .id(1L)
                .emailTo("admin@example.test")
                .taxReportEmailTo("accountant@example.jp")
                .build();
        when(mapper.selectFirstForUpdate()).thenReturn(existing);
        NotificationSettings legacyPayload = NotificationSettings.builder()
                .emailTo("new-admin@example.test")
                .build();

        NotificationSettings saved = service.save(legacyPayload);

        assertThat(saved.getTaxReportEmailTo()).isEqualTo("accountant@example.jp");
        @SuppressWarnings("unchecked")
        ArgumentCaptor<UpdateWrapper<NotificationSettings>> captor =
                ArgumentCaptor.forClass(UpdateWrapper.class);
        verify(mapper).update(isNull(), captor.capture());
        assertThat(captor.getValue().getSqlSet()).doesNotContain("tax_report_email_to");
    }

    @Test
    @DisplayName("🔴 画面が脱敏表示（****）のまま保存しても、3 つの Slack 経路（買取・販売・営業日報）の Webhook は元の値を保つ")
    void maskedRouteWebhooksKeepStoredValues() {
        NotificationSettings existing = NotificationSettings.builder().id(1L)
                .slackPurchaseWebhookUrl("stored-purchase").slackSaleWebhookUrl("stored-sale")
                .slackReportWebhookUrl("stored-report").build();
        when(mapper.selectFirstForUpdate()).thenReturn(existing);

        NotificationSettings saved = service.save(NotificationSettings.builder()
                .slackPurchaseWebhookUrl("https://hooks.slack.com/****abcd")
                .slackSaleWebhookUrl("https://hooks.slack.com/****efgh")
                .slackReportWebhookUrl("https://hooks.slack.com/****ijkl").build());

        assertThat(saved.getSlackPurchaseWebhookUrl()).isEqualTo("stored-purchase");
        assertThat(saved.getSlackSaleWebhookUrl()).isEqualTo("stored-sale");
        assertThat(saved.getSlackReportWebhookUrl()).isEqualTo("stored-report");
    }
}
