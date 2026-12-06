package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.ReceivableReminderTarget;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.NotificationTemplateRenderer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.mail.javamail.JavaMailSender;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * 売掛金リマインダの本文組み立てと送信結果の意味（V41）。
 *
 * <p>戻り値の契約が要: <b>いずれかのチャネルで成功したときだけ true</b> —
 * 呼び出し元（ReceivableReminderService）はこれで防重複標記を刻むか決める。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("NotificationService: 売掛金リマインダ（V41）")
class NotificationServiceReceivableReminderTest {

    @Mock private JavaMailSender defaultMailSender;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private NotificationSettingsService notificationSettingsService;
    @Mock private NotificationDeliveryLedgerService deliveryLedger;

    @InjectMocks private NotificationService notificationService;

    private static final LocalDate DATE = LocalDate.of(2026, 8, 8);

    private List<ReceivableReminderTarget> targets() {
        return List.of(
                new ReceivableReminderTarget("北村金属（株）", new BigDecimal("11162558"), 2, 12, 0),
                new ReceivableReminderTarget("西田金属", new BigDecimal("2388925"), 1, 0, 3));
    }

    private void settings(NotificationSettings s) {
        when(notificationSettingsService.get()).thenReturn(s);
    }

    @Test
    @DisplayName("既定テンプレートは逐字契約（手滑りで既定を変えると全ユーザーの通知が変わる）")
    void defaultTemplateVerbatim() {
        assertThat(NotificationTemplateRenderer.DEFAULT_RECEIVABLE_TEMPLATE).isEqualTo(String.join("\n",
                "*{会社名} | 売掛金リマインダ*",
                "",
                "`{対象日}`　対象 `{買主数} 社`　合計 *¥{合計金額}*",
                NotificationTemplateRenderer.LINE,
                "{明細}",
                NotificationTemplateRenderer.LINE,
                "_売掛金画面から入金登録・督促記録ができます_"));
        assertThat(NotificationTemplateRenderer.DEFAULT_RECEIVABLE_ITEM_TEMPLATE)
                .isEqualTo("*{買主名}*\n　未収 *¥{未収額}*（{件数}件）{状態}");
    }

    @Test
    @DisplayName("本文: 合計・買主数・買主ブロック（超過は徽章、接近は日数）が載る")
    void messageCarriesTotalsAndPerBuyerBlocks() {
        settings(NotificationSettings.builder().id(1L).build());   // テンプレ未設定 = 既定書式

        String msg = notificationService.buildReceivableMessage(targets(), DATE);

        assertThat(msg).contains("2026/08/08");
        assertThat(msg).contains("対象 `2 社`");
        assertThat(msg).contains("¥13,551,483");                    // 合算
        assertThat(msg).contains("*北村金属（株）*");
        assertThat(msg).contains("未収 *¥11,162,558*（2件）（`超過 12日`）");
        assertThat(msg).contains("未収 *¥2,388,925*（1件）（期日まであと3日）");
        // 超過が期日案内に埋もれない: 日高（超過）ブロックが大西（接近）より先
        assertThat(msg.indexOf("北村金属")).isLessThan(msg.indexOf("西田金属"));
    }

    @Test
    @DisplayName("保存済みテンプレートがあれば差し替わる（未知の占位符は原様保留）")
    void savedTemplateWins() {
        settings(NotificationSettings.builder().id(1L)
                .receivableTemplate("催收 {買主数}社 {合計金額} {なにこれ}")
                .receivableItemTemplate("{買主名}={未収額}")
                .build());

        String msg = notificationService.buildReceivableMessage(targets(), DATE);

        assertThat(msg).startsWith("催收 2社 13,551,483 {なにこれ}");
    }

    @Test
    @DisplayName("本日期日は「本日期日」徽章になる")
    void dueTodayLabel() {
        settings(NotificationSettings.builder().id(1L).build());

        String msg = notificationService.buildReceivableMessage(List.of(
                new ReceivableReminderTarget("比屋根", new BigDecimal("512"), 1, 0, 0)), DATE);

        assertThat(msg).contains("（`本日期日`）");
    }

    @Test
    @DisplayName("プレビューはサンプル値で既定書式が描ける（DB の売掛は読まない）")
    void previewRendersSample() {
        settings(NotificationSettings.builder().id(1L).build());

        String text = notificationService.previewReceivableMessage(null, null);

        assertThat(text).contains("売掛金リマインダ");
        assertThat(text).contains("北村金属（株）");
        assertThat(text).contains("（`超過 12日`）");
    }

    @Test
    @DisplayName("メールチャネルが生きていれば true（防重複標記を刻んでよい合図）")
    void returnsTrueWhenAnyChannelSucceeds() {
        settings(NotificationSettings.builder().id(1L)
                .emailEnabled(true).emailTo("owner@example.com")
                .lineEnabled(false).slackEnabled(false)
                .build());
        com.scrapmetalrecycling.entity.NotificationDelivery claimed = new com.scrapmetalrecycling.entity.NotificationDelivery();
        claimed.setId(41L);
        claimed.setStatus("IN_PROGRESS");
        claimed.setChannel("EMAIL");
        claimed.setSubject("subject");
        claimed.setBody("body");
        when(deliveryLedger.claim(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.eq("RECEIVABLE_REMINDER"),
                org.mockito.ArgumentMatchers.eq("EMAIL"),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.isNull()))
                .thenReturn(new NotificationDeliveryLedgerService.Claim(true, claimed));
        // defaultMailSender は mock — send() が例外を投げなければ成功扱い

        boolean sent = notificationService.notifyReceivableReminder(targets(), DATE);

        assertThat(sent).isTrue();
    }

    @Test
    @DisplayName("全チャネル無効なら false（呼び出し元は標記を刻まない）")
    void returnsFalseWhenAllChannelsDisabled() {
        settings(NotificationSettings.builder().id(1L)
                .emailEnabled(false).lineEnabled(false).slackEnabled(false)
                .build());

        boolean sent = notificationService.notifyReceivableReminder(targets(), DATE);

        assertThat(sent).isFalse();
    }
}
