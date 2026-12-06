package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.NotificationService;
import com.scrapmetalrecycling.service.PdfService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.lang.reflect.Method;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * {@code GET /notifications/status} が<b>生きている通知チャネルを漏れなく</b>返すことの守り。
 *
 * <p><b>なぜこのテストが要るのか</b>: V34 で Slack チャネルを足したとき、この端点に
 * 足すのを忘れた。結果、前端は「Slack が有効かどうか」を問い合わせる手段が無いまま
 * 開単画面に Slack のトグルをべた書きで出していた — 設定で切っても画面は ON、
 * 押すと後端が {@code "disabled"} を返して<b>送ったつもりになる</b>状態。
 * 「チャネルを足したらここにも足す」を人の記憶に頼らせない。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("通知チャネル状態 端点テスト")
class NotificationStatusChannelsTest {

    @Mock private NotificationService notificationService;
    @Mock private PdfService pdfService;

    @InjectMocks private NotificationController controller;

    /**
     * {@code NotificationService} が持つ {@code isXxxEnabled()} を数え上げる。
     *
     * <p>新しいチャネルを足すと必ずこの命名の判定が 1 つ増えるので、
     * <b>端点の鍵の数と突き合わせれば取りこぼしが自動で落ちる</b>。
     * 端点側の文字列を手で並べたテストだと、足し忘れた本人が
     * テストにも足し忘れて緑のまま通る。</p>
     */
    private static Set<String> channelKeysFromService() {
        return java.util.Arrays.stream(NotificationService.class.getDeclaredMethods())
                .filter(m -> java.lang.reflect.Modifier.isPublic(m.getModifiers()))
                .map(Method::getName)
                .filter(n -> n.startsWith("is") && n.endsWith("Enabled"))
                // isEmailEnabled -> emailEnabled
                .map(n -> Character.toLowerCase(n.charAt(2)) + n.substring(3))
                .collect(java.util.stream.Collectors.toSet());
    }

    @Test
    @DisplayName("NotificationService が持つチャネルを 1 つ残らず返す（足し忘れをここで落とす）")
    void returnsEveryChannelTheServiceKnows() {
        when(notificationService.isEmailEnabled()).thenReturn(true);
        when(notificationService.isLineEnabled()).thenReturn(false);
        when(notificationService.isSlackEnabled()).thenReturn(true);

        Map<String, Boolean> status = controller.getNotificationStatus();

        assertThat(status.keySet())
                .as("チャネルを足したら /notifications/status にも足すこと")
                .containsExactlyInAnyOrderElementsOf(channelKeysFromService());
    }

    @Test
    @DisplayName("V34 で入った Slack を含む（取りこぼした実績があるので名指しで固定）")
    void includesSlack() {
        when(notificationService.isEmailEnabled()).thenReturn(false);
        when(notificationService.isLineEnabled()).thenReturn(false);
        when(notificationService.isSlackEnabled()).thenReturn(true);

        assertThat(controller.getNotificationStatus()).containsEntry("slackEnabled", true);
    }

    @Test
    @DisplayName("有効・無効をそのまま通す（端点側で判断を足さない）")
    void passesThroughWithoutOpinion() {
        when(notificationService.isEmailEnabled()).thenReturn(true);
        when(notificationService.isLineEnabled()).thenReturn(false);
        when(notificationService.isSlackEnabled()).thenReturn(false);

        assertThat(controller.getNotificationStatus())
                .containsEntry("emailEnabled", true)
                .containsEntry("lineEnabled", false)
                .containsEntry("slackEnabled", false);
    }

    @Test
    @DisplayName("全部無効でも鍵は全部返す（欠けると前端が「未設定」と「無効」を区別できない）")
    void keysArePresentEvenWhenAllDisabled() {
        when(notificationService.isEmailEnabled()).thenReturn(false);
        when(notificationService.isLineEnabled()).thenReturn(false);
        when(notificationService.isSlackEnabled()).thenReturn(false);

        Map<String, Boolean> status = controller.getNotificationStatus();
        assertThat(status).hasSize(3);
        assertThat(status.values()).allMatch(v -> v.equals(false));
    }

    @Test
    @DisplayName("秘密を1つも返さない（webhook URL・トークンはロール制限なしで読めてはいけない）")
    void leaksNoSecrets() {
        when(notificationService.isEmailEnabled()).thenReturn(true);
        when(notificationService.isLineEnabled()).thenReturn(true);
        when(notificationService.isSlackEnabled()).thenReturn(true);

        // 値はすべて Boolean。文字列（URL やトークンが混ざりうる型）が 1 つも無いこと
        Map<String, Boolean> status = controller.getNotificationStatus();
        assertThat(status.values()).allSatisfy(v -> assertThat(v).isInstanceOf(Boolean.class));
        assertThat(List.copyOf(status.keySet()))
                .as("鍵の名前自体も宛先を漏らさない")
                .allSatisfy(k -> assertThat(k).endsWith("Enabled"));
    }
}
