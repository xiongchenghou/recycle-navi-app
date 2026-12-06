package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.NotificationDeliveryLedgerService;
import com.scrapmetalrecycling.service.NotificationService;
import com.scrapmetalrecycling.service.NotificationSettingsService;
import com.scrapmetalrecycling.service.ReceivableReminderService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Slack テスト送信の success 判定（#936 A 査読）。
 * 1 本でも FAILED があれば success=false —— 既定だけ届いて #買取伝票 が落ちたとき、
 * 画面が緑の「成功」を出すと大王は落ちた宛先に気づけない。
 */
@DisplayName("Slack テスト送信: success は設定済みの宛先が全部届いたときだけ")
class NotificationSettingsSlackTestSuccessTest {

    private final NotificationService notificationService = mock(NotificationService.class);
    private final NotificationSettingsController controller = new NotificationSettingsController(
            mock(NotificationSettingsService.class), notificationService,
            mock(ReceivableReminderService.class), mock(NotificationDeliveryLedgerService.class));

    private boolean successFor(String... pairs) {
        Map<String, String> r = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) r.put(pairs[i], pairs[i + 1]);
        when(notificationService.sendSlackTestAll()).thenReturn(r);
        return (Boolean) controller.testSlack().getBody().get("success");
    }

    @Test
    @DisplayName("🔴 SENT と FAILED が混ざれば失敗")
    void sentPlusFailedIsFailure() {
        assertThat(successFor("DEFAULT", "SENT", "PURCHASE", "FAILED", "SALE", "SENT")).isFalse();
    }

    @Test
    @DisplayName("SENT と未設定だけなら成功")
    void sentPlusNotSetIsSuccess() {
        assertThat(successFor("DEFAULT", "SENT", "PURCHASE", "NOT_SET", "SALE", "SENT")).isTrue();
    }

    @Test
    @DisplayName("1 本も送っていなければ失敗（無効・全部未設定）")
    void nothingSentIsFailure() {
        assertThat(successFor()).isFalse();
        assertThat(successFor("DEFAULT", "NOT_SET", "PURCHASE", "NOT_SET", "SALE", "NOT_SET")).isFalse();
    }
}
