package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("AnthropicCompanyNameReadingClient: 読みの後始末と費用の関所・待ち時間（本物の API は呼ばない）")
class AnthropicCompanyNameReadingClientTest {

    @Test
    @DisplayName("空・元と同じ・重複を落とし、最多 2 件で切る（モデルが守らなくてもここで守る）")
    void clean() {
        assertThat(AnthropicCompanyNameReadingClient.clean("Cools株式会社",
                Arrays.asList(" クールズ ", null, "", "Cools株式会社", "クールズ", "クールス", "コールズ")))
                .containsExactly("クールズ", "クールス");
        assertThat(AnthropicCompanyNameReadingClient.clean("x", null)).isEmpty();
    }

    @Test
    @DisplayName("鍵が空・止めてある・上限 0 のときは使えない（照会は規則の段だけで返る）")
    void availability() {
        assertThat(new AnthropicCompanyNameReadingClient("", "m", true, 300, 100, 15).isAvailable(false)).isFalse();
        assertThat(new AnthropicCompanyNameReadingClient("k", "m", false, 300, 100, 15).isAvailable(false)).isFalse();
        assertThat(new AnthropicCompanyNameReadingClient("k", "m", true, 0, 100, 15).isAvailable(false)).isFalse();
        assertThat(new AnthropicCompanyNameReadingClient("k", "m", true, 1, 100, 15).isAvailable(false)).isTrue();
    }

    @Test
    @DisplayName("使えないときは API を呼ばずに空を返す（名前を外へ出さない）")
    void noCallWhenUnavailable() {
        var client = new AnthropicCompanyNameReadingClient("", "m", true, 300, 100, 15);
        assertThat(client.readings("Cools株式会社", false)).isEqualTo(List.of());
    }

    @Test
    @DisplayName("構造化出力の型（readings: 文字列の配列）から要求を組める・送るのは社名と指示文だけ")
    void paramsBuildOffline() {
        var p = AnthropicCompanyNameReadingClient.params("claude-haiku-4-5-20251001", " Cools株式会社 ");
        String body = p.rawParams().toString();
        assertThat(body).contains("Cools株式会社").contains("readings");
        assertThat(p.rawParams().maxTokens()).isEqualTo(200L);
    }

    @Test
    @DisplayName("1 日の上限: 上限 2 なら 2 回取れて 3 回目は取れず、使えない扱いになる（A の査読 #356）")
    void dailyLimitIsEnforced() {
        var client = new AnthropicCompanyNameReadingClient("k", "m", true, 2, 100, 15);
        assertThat(client.reserve(false)).isTrue();
        assertThat(client.isAvailable(false)).isTrue();
        assertThat(client.reserve(false)).isTrue();
        assertThat(client.isAvailable(false)).isFalse();
        assertThat(client.reserve(false)).isFalse();
    }

    @Test
    @DisplayName("応答しない相手には 1 回だけ繋いで timeout で諦める（再試行で 3 倍待たない・A の査読 #356）")
    void noRetryOnHang() throws Exception {
        java.util.concurrent.atomic.AtomicInteger connections = new java.util.concurrent.atomic.AtomicInteger();
        java.util.List<java.net.Socket> held = new java.util.concurrent.CopyOnWriteArrayList<>();
        try (java.net.ServerSocket server = new java.net.ServerSocket(0, 50, java.net.InetAddress.getLoopbackAddress())) {
            Thread acceptor = new Thread(() -> {
                try {
                    while (!server.isClosed()) {
                        held.add(server.accept()); // 繋ぐが、何も返さない
                        connections.incrementAndGet();
                    }
                } catch (java.io.IOException ignored) {
                    // 閉じた
                }
            });
            acceptor.setDaemon(true);
            acceptor.start();

            var client = new AnthropicCompanyNameReadingClient("test-key", "claude-haiku-4-5-20251001", true, 300,
                    100, java.time.Duration.ofMillis(1500), "http://127.0.0.1:" + server.getLocalPort());
            long started = System.nanoTime();
            assertThat(client.readings("Cools株式会社", false)).isEmpty();
            long elapsedMs = (System.nanoTime() - started) / 1_000_000;

            assertThat(connections.get()).as("繋いだ回数（再試行すれば 3）").isEqualTo(1);
            // 再試行の守りは上の接続回数。時間は CI の混雑で 3.9 秒まで伸びた実績があり判定に使えない。
            // ここで見るのは timeout が効かず待ち続けていないことだけなので、桁を大きく取る。
            assertThat(elapsedMs).as("待った時間（timeout が効いていること）").isLessThan(30_000);
        } finally {
            for (java.net.Socket s : held) s.close();
        }
    }

    @Test
    @DisplayName("一覧の点検（batch）は別枠: 使い切っても開単・柜台の枠は減らず、逆も同じ（A の査読 #373）")
    void batchBudgetIsSeparate() {
        var client = new AnthropicCompanyNameReadingClient("k", "m", true, 2, 1, 15);
        assertThat(client.dailyLimit(true)).isEqualTo(1);
        assertThat(client.dailyLimit(false)).isEqualTo(2);
        assertThat(client.reserve(true)).isTrue();
        assertThat(client.isAvailable(true)).isFalse();
        assertThat(client.remainingToday(false)).as("開単・柜台の枠は減っていない").isEqualTo(2);
        assertThat(client.reserve(false)).isTrue();
        assertThat(client.reserve(false)).isTrue();
        assertThat(client.isAvailable(false)).isFalse();
        assertThat(client.remainingToday(true)).isZero();
    }
}
