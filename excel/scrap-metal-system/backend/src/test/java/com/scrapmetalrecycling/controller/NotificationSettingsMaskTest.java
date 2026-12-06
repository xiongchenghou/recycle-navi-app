package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.service.NotificationService;
import com.scrapmetalrecycling.service.NotificationSettingsService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.lang.reflect.Field;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * 通知設定の脱敏（マスク）テスト。
 *
 * <p>Slack Webhook URL は実質パスワード（URL を知る者は誰でもチャンネルに投稿できる）なので、
 * 他のシークレットと同じくマスクして返す必要がある。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("通知設定 脱敏テスト")
class NotificationSettingsMaskTest {

    @Mock
    private NotificationSettingsService settingsService;

    @Mock
    private NotificationService notificationService;

    @Mock
    private com.scrapmetalrecycling.service.ReceivableReminderService receivableReminderService;

    @InjectMocks
    private NotificationSettingsController controller;

    /** 全フィールドに非 null を入れた設定（どれか1つでも欠けると下のテストが意味を失う）。 */
    private NotificationSettings fullySet() {
        return NotificationSettings.builder()
                .id(1L)
                .emailEnabled(true)
                .emailTo("owner@example.com")
                .taxReportEmailTo("accountant@example.jp")
                .smtpHost("smtp.gmail.com")
                .smtpPort(465)
                .smtpUsername("owner@example.com")
                .smtpPassword("abcdefghijklmnop")
                .smtpSslEnabled(true)
                .lineEnabled(true)
                .lineBotToken("linetoken0123456789")
                .lineGroupId("C78edbed8bf2caf699ebb941d56a3ea92")
                .slackEnabled(true)
                .slackWebhookUrl("https://hooks.slack.com/services/T01AB/B02CD/xoxbSecretValue")
                .slipTemplate("本日{本日件数}件目\n{明細}")
                .slipItemTemplate("{品名} {金額}")
                .emailHtmlEnabled(true)
                .receivableReminderEnabled(true)
                .receivableTemplate("{対象日} {合計金額}\n{明細}")
                .receivableItemTemplate("{買主名} {未収額}")
                .autoNotifyOnCreate(true)
                .updatedAt(LocalDateTime.of(2026, 8, 7, 12, 0))
                .build();
    }

    @Test
    @DisplayName("Slack Webhook URL は末尾のシークレットだけ隠し、宛先が判る形で返る")
    void slackWebhookUrlIsMaskedAtLastSegment() {
        when(settingsService.get()).thenReturn(fullySet());

        NotificationSettings body = controller.get().getBody();

        assertThat(body).isNotNull();
        // どのワークスペース／チャンネル宛かは残す — 全部隠すと管理者が確認できない
        assertThat(body.getSlackWebhookUrl())
                .startsWith("https://hooks.slack.com/services/T01AB/B02CD/")
                .doesNotContain("xoxbSecret")
                // 保存側（NotificationSettingsService）の脱敏値検出が効く形であること
                .contains("****");
    }

    @Test
    @DisplayName("URL でない値が入っていても素通しせず汎用マスクに退避する")
    void nonUrlValueStillMasked() {
        NotificationSettings s = fullySet();
        s.setSlackWebhookUrl("plain-secret-value-no-slash");
        when(settingsService.get()).thenReturn(s);

        assertThat(controller.get().getBody().getSlackWebhookUrl())
                .doesNotContain("plain-secret-value-no-slash")
                .contains("****");
    }

    @Test
    @DisplayName("未設定の Webhook URL は空文字で返る（null を画面に流さない）")
    void unsetWebhookUrlBecomesEmpty() {
        NotificationSettings s = fullySet();
        s.setSlackWebhookUrl(null);
        when(settingsService.get()).thenReturn(s);

        assertThat(controller.get().getBody().getSlackWebhookUrl()).isEmpty();
    }

    @Test
    @DisplayName("マスク処理でフィールドが1つも欠落しない（チャネル追加時の取りこぼし防止）")
    void maskingDropsNoField() throws IllegalAccessException {
        // maskSecrets は builder でフィールドを手書き列挙している。新しいチャネルを足したとき
        // ここへの追加を忘れると、GET が常に null を返し「保存するたび設定が消える」という
        // 分かりにくい壊れ方をする。全フィールド非 null で入れて、非 null のまま出てくるか見る。
        when(settingsService.get()).thenReturn(fullySet());

        NotificationSettings body = controller.get().getBody();

        assertThat(body).isNotNull();
        for (Field f : NotificationSettings.class.getDeclaredFields()) {
            if (f.isSynthetic()) continue;
            f.setAccessible(true);
            assertThat(f.get(body))
                    .as("%s がマスク処理で欠落している（maskSecrets の builder に追加漏れ）", f.getName())
                    .isNotNull();
        }
    }
}
