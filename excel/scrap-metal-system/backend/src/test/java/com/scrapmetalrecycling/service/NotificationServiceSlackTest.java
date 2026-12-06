package com.scrapmetalrecycling.service;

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
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.Mockito.when;

/**
 * NotificationService Slack 通知テスト。
 *
 * <p>旧 Excel VBA の Slack Incoming Webhook を Web 側へ持ってきた経路を守る。</p>
 *
 * <p><b>実際の HTTP 送信は検証しない</b> — sendSlackMessage は
 * {@code HttpClient.newHttpClient()} をメソッド内で作るため差し替えられない
 * （sendLineMessage と同じ制約）。ここで守るのは「送信に到達する前に止まる条件」、
 * つまり<b>設定不備で外に出ていかないこと</b>。実送信は手動テストで確認する。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("NotificationService Slack通知テスト")
class NotificationServiceSlackTest {

    @Mock
    private JavaMailSender defaultMailSender;

    @Mock
    private SlipMapper slipMapper;

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private NotificationSettingsService notificationSettingsService;

    @InjectMocks
    private NotificationService notificationService;

    /** DB保存済み（id付き）の設定を作る。id が null だと環境変数フォールバックに落ちてしまう。 */
    private NotificationSettings saved(Boolean enabled, String webhookUrl) {
        return NotificationSettings.builder()
                .id(1L)
                .slackEnabled(enabled)
                .slackWebhookUrl(webhookUrl)
                .build();
    }

    @Test
    @DisplayName("無効時は送信しない")
    void disabledDoesNotSend() {
        when(notificationSettingsService.get())
                .thenReturn(saved(false, "https://hooks.slack.com/services/T0/B0/abcdefghijkl"));

        assertThat(notificationService.sendSlackMessage("テスト")).isFalse();
    }

    @Test
    @DisplayName("有効でも Webhook URL 未設定なら送信しない")
    void enabledWithoutUrlDoesNotSend() {
        when(notificationSettingsService.get()).thenReturn(saved(true, null));

        assertThat(notificationService.sendSlackMessage("テスト")).isFalse();
    }

    @Test
    @DisplayName("有効でも Webhook URL が空白だけなら送信しない")
    void enabledWithBlankUrlDoesNotSend() {
        when(notificationSettingsService.get()).thenReturn(saved(true, "   "));

        assertThat(notificationService.sendSlackMessage("テスト")).isFalse();
    }

    @Test
    @DisplayName("DB未設定（id=null）なら環境変数フォールバック — テスト環境では無効")
    void unconfiguredFallsBackToDisabled() {
        when(notificationSettingsService.get()).thenReturn(new NotificationSettings());

        assertThat(notificationService.sendSlackMessage("テスト")).isFalse();
        assertThat(notificationService.isSlackEnabled()).isFalse();
    }

    @Test
    @DisplayName("🔴 テスト送信は既定・#買取伝票・#販売伝票・#経営日報を 1 本ずつ試し、未設定は送らない（大王 10-18「那两个频道收不到」）")
    void testAllTriesEachWebhook() {
        NotificationSettings st = saved(true, "bad url default");
        st.setSlackPurchaseWebhookUrl("bad url purchase");
        st.setSlackSaleWebhookUrl("  ");
        st.setSlackReportWebhookUrl("bad url report");
        when(notificationSettingsService.get()).thenReturn(st);

        assertThat(notificationService.sendSlackTestAll())
                .containsExactly(java.util.Map.entry("DEFAULT", "FAILED"),
                        java.util.Map.entry("PURCHASE", "FAILED"), java.util.Map.entry("SALE", "NOT_SET"),
                        java.util.Map.entry("REPORT", "FAILED"));
    }

    @Test
    @DisplayName("テスト送信: Slack 無効なら 1 本も送らない")
    void testAllDisabledSendsNothing() {
        when(notificationSettingsService.get()).thenReturn(saved(false, "bad url"));

        assertThat(notificationService.sendSlackTestAll()).isEmpty();
    }

    @Test
    @DisplayName("isSlackEnabled は設定を反映する")
    void isSlackEnabledReflectsSettings() {
        when(notificationSettingsService.get()).thenReturn(saved(true, "https://hooks.slack.com/services/T0/B0/x"));

        assertThat(notificationService.isSlackEnabled()).isTrue();
    }

    @Test
    @DisplayName("URL が壊れていても呼び出し元を落とさない（伝票保存を巻き込まない）")
    void malformedUrlIsSwallowed() {
        when(notificationSettingsService.get()).thenReturn(saved(true, "not-a-url"));

        assertThatCode(() -> assertThat(notificationService.sendSlackMessage("テスト")).isFalse())
                .doesNotThrowAnyException();
    }

    /**
     * <b>Webhook URL は「知っていれば誰でも会社のチャンネルへ投稿できる」実質パスワード。</b>
     *
     * <p>{@code URI.create} が投げる {@code IllegalArgumentException} のメッセージは
     * 仕様として<b>入力文字列全体</b>を埋め込む
     * （{@code "Illegal character in path at index 70: https://hooks.slack.com/.../SECRET "}）。
     * これを素朴に {@code log.error("...{}", e.getMessage())} へ流すと、Controller 側で
     * URL をマスクしている努力が丸ごと無意味になり、シークレットが本番ログに残る。</p>
     *
     * <p>発火条件は「URL に不正文字が 1 つ混ざる」だけ — コピペで末尾に空白が付く、
     * という最もありふれた事故で起きる。しかも画面はマスク表示なので末尾空白は目視できず、
     * 管理者は原因が分からないまま再試行し、そのたびログへ書き足される。</p>
     */
    @Test
    @DisplayName("壊れた URL でも、生の Webhook URL をログへ出さない")
    void malformedUrlIsNeverWrittenToTheLog() {
        // 末尾に空白1個。isBlank() は「全部空白」しか弾かないのでここまで到達する
        String secret = "https://hooks.slack.com/services/T01ABCD/B02EFGH/kX9SuperSecretToken24";
        when(notificationSettingsService.get()).thenReturn(saved(true, secret + " |"));

        var logger = (ch.qos.logback.classic.Logger)
                org.slf4j.LoggerFactory.getLogger(NotificationService.class);
        var appender = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        appender.start();
        logger.addAppender(appender);
        try {
            assertThat(notificationService.sendSlackMessage("テスト")).isFalse();

            String logged = appender.list.stream()
                    .map(ch.qos.logback.classic.spi.ILoggingEvent::getFormattedMessage)
                    .reduce("", (a, b) -> a + "\n" + b);

            assertThat(logged)
                    .as("ログ全文にシークレットが出てはいけない: %s", logged)
                    .doesNotContain("kX9SuperSecretToken24")
                    .doesNotContain("hooks.slack.com");
            assertThat(logged).as("原因は分かる形で残すこと").contains("形式が不正");
        } finally {
            logger.detachAppender(appender);
        }
    }

    @Test
    @DisplayName("前後の空白は送信前に落とす（末尾空白だけの URL は正常に扱う）")
    void surroundingWhitespaceIsTrimmed() {
        // trim が効いていれば URI 組み立ては成功し、「形式が不正」ではなく
        // 実際の送信（＝到達不能ホストでの失敗）まで進む
        when(notificationSettingsService.get())
                .thenReturn(saved(true, "  https://hooks.slack.example.invalid/services/T0/B0/abcdefghijkl  "));

        var logger = (ch.qos.logback.classic.Logger)
                org.slf4j.LoggerFactory.getLogger(NotificationService.class);
        var appender = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        appender.start();
        logger.addAppender(appender);
        try {
            assertThat(notificationService.sendSlackMessage("テスト")).isFalse();

            String logged = appender.list.stream()
                    .map(ch.qos.logback.classic.spi.ILoggingEvent::getFormattedMessage)
                    .reduce("", (a, b) -> a + "\n" + b);

            assertThat(logged).as("trim 済みなら URI 形式エラーにはならない").doesNotContain("形式が不正");
            // 送信は失敗するが、そこでも URL は伏せられていること
            assertThat(logged).doesNotContain("abcdefghijkl");
        } finally {
            logger.detachAppender(appender);
        }
    }

    @Test
    @DisplayName("価格差の知らせ（客名と単価を含む）は #経営日報 が未設定なら既定の Webhook へ退かず送らない")
    void reportOnlyDoesNotFallBackToDefaultWebhook() {
        NotificationSettings s = saved(true, "https://hooks.slack.com/services/T0/B0/abcdefghijkl");
        s.setSlackReportWebhookUrl(" ");
        when(notificationSettingsService.get()).thenReturn(s);

        var logger = (ch.qos.logback.classic.Logger)
                org.slf4j.LoggerFactory.getLogger(NotificationService.class);
        var appender = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        appender.start();
        logger.addAppender(appender);
        try {
            assertThat(notificationService.sendSlackReportOnly("【価格注意】テスト")).isFalse();
            // 既定の Webhook へ投げて失敗した false と区別する: 送る前に「未設定」で止まったこと
            assertThat(appender.list).anyMatch(e -> e.getFormattedMessage().contains("#経営日報 の Webhook が未設定"));
        } finally {
            logger.detachAppender(appender);
        }
    }
}
