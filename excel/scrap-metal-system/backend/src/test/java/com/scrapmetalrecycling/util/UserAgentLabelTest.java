package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("UserAgentLabel: 管理者が「どの機械か」を見分けられる 1 句にする（V222〔仮番〕）")
class UserAgentLabelTest {

    @Test
    @DisplayName("店の実機の UA を見分ける（Edge と Chrome を取り違えない・iPad を Mac と言わない）")
    void realDevices() {
        assertThat(UserAgentLabel.of("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                + "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")).isEqualTo("Chrome・Windows");
        assertThat(UserAgentLabel.of("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                + "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0")).isEqualTo("Edge・Windows");
        assertThat(UserAgentLabel.of("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 "
                + "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).isEqualTo("Safari・iPad");
        assertThat(UserAgentLabel.of("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 "
                + "(KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1")).isEqualTo("Chrome・iPhone");
        assertThat(UserAgentLabel.of("Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 "
                + "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")).isEqualTo("Chrome・Android");
        assertThat(UserAgentLabel.of("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
                + "(KHTML, like Gecko) Version/17.0 Safari/605.1.15")).isEqualTo("Safari・Mac");
        assertThat(UserAgentLabel.of("Mozilla/5.0 (Windows NT 10.0; rv:128.0) Gecko/20100101 Firefox/128.0"))
                .isEqualTo("Firefox・Windows");
    }

    @Test
    @DisplayName("UA が無ければ null（画面は「ブラウザ不明」）・読めない UA は不明と言う")
    void unknown() {
        assertThat(UserAgentLabel.of(null)).isNull();
        assertThat(UserAgentLabel.of("  ")).isNull();
        assertThat(UserAgentLabel.of("curl/8.4.0")).isEqualTo("ブラウザ不明・OS 不明");
    }
}
