package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("店舗アプリの暗証番号の暗号（V212〔仮番〕・裁定①）")
class StoreAgentSecretCipherTest {

    private static final String KEY = "unit-test-store-agent-key-0123456789abc";
    private final UUID terminal = UUID.randomUUID();

    @Test
    @DisplayName("暗号化して戻せる。同じ平文でも毎回違う暗号文")
    void roundTrip() {
        StoreAgentSecretCipher c = new StoreAgentSecretCipher(KEY);
        String a = c.encrypt(terminal, "CAMERA", "nvrPassword", "パス word 1");
        String b = c.encrypt(terminal, "CAMERA", "nvrPassword", "パス word 1");
        assertThat(a).startsWith(StoreAgentSecretCipher.PREFIX).isNotEqualTo(b).doesNotContain("word");
        assertThat(c.decrypt(terminal, "CAMERA", "nvrPassword", a)).isEqualTo("パス word 1");
    }

    @Test
    @DisplayName("別の端末・別の名前・別の鍵では読めない（AAD と鍵）")
    void boundToRowAndKey() {
        StoreAgentSecretCipher c = new StoreAgentSecretCipher(KEY);
        String ct = c.encrypt(terminal, "CAMERA", "nvrPassword", "secret");
        assertThatThrownBy(() -> c.decrypt(UUID.randomUUID(), "CAMERA", "nvrPassword", ct)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> c.decrypt(terminal, "CAMERA", "ptzPassword", ct)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new StoreAgentSecretCipher(KEY + "x").decrypt(terminal, "CAMERA", "nvrPassword", ct))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> c.decrypt(terminal, "CAMERA", "nvrPassword", "v1:@@@")).isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("鍵が無い・短すぎるときは暗号化も復号も断る（平文で置く道は無い）")
    void failClosedWithoutKey() {
        for (String raw : new String[]{null, "", "short-key"}) {
            StoreAgentSecretCipher c = new StoreAgentSecretCipher(raw);
            assertThat(c.isConfigured()).isFalse();
            assertThatThrownBy(() -> c.encrypt(terminal, "CAMERA", "nvrPassword", "x"))
                    .isInstanceOf(StoreAgentSecretCipher.NotConfiguredException.class);
            assertThatThrownBy(() -> c.decrypt(terminal, "CAMERA", "nvrPassword", "v1:AAAA"))
                    .isInstanceOf(StoreAgentSecretCipher.NotConfiguredException.class);
        }
    }
}
