package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 生産 HTTPS 門禁（Codex 審査 #9）。
 *
 * <p>署名は改竄を検出するが盗聴は防がない。loopback（テストスタブ）以外へは
 * HTTPS でなければ 1 バイトも出さない —— allowlist・有効フラグとは<b>独立</b>の第 3 の門。</p>
 */
@DisplayName("CatalogPublisher の HTTPS 門禁")
class CatalogPublisherHttpsGateTest {

    private static final String SECRET = "s".repeat(32);

    private CatalogPublisher publisher(String baseUrl, String allowedHosts) {
        return new CatalogPublisher(true, baseUrl, "k", SECRET, allowedHosts, 5);
    }

    @Test
    @DisplayName("loopback 以外への http は、allowlist に居ても拒否")
    void plainHttpToNonLoopbackIsRefused() {
        CatalogPublisher p = publisher("http://api.example.com", "api.example.com");
        assertThat(p.readiness()).startsWith("DISABLED").contains("許可されない scheme");
        assertThatThrownBy(() -> p.post("/x", new byte[]{'{', '}'}, "e", 1L))
                .isInstanceOf(CatalogPublisher.PublisherDisabledException.class)
                .hasMessageContaining("許可されない scheme");
    }

    @Test
    @DisplayName("loopback 以外は https なら通る（allowlist と有効フラグは別途必要）")
    void httpsToAllowlistedHostPassesTheGate() {
        assertThat(publisher("https://api.example.com", "api.example.com").readiness())
                .startsWith("ENABLED");
    }

    @Test
    @DisplayName("loopback（テストスタブ）だけは http を許す")
    void loopbackMayUsePlainHttp() {
        assertThat(publisher("http://127.0.0.1:9999", "127.0.0.1,localhost").readiness())
                .startsWith("ENABLED");
        assertThat(publisher("http://localhost:9999", "127.0.0.1,localhost").readiness())
                .startsWith("ENABLED");
    }

    @Test
    @DisplayName("復審003 P2-04: base-url に userinfo が混ざっていたら拒否し、読める形でも見せない")
    void userInfoInBaseUrlIsRejectedAndNeverEchoed() {
        CatalogPublisher p = publisher("https://leaked-user:leaked-pass@api.example.com", "api.example.com");
        assertThat(p.readiness())
                .startsWith("DISABLED")
                .contains("userinfo／query／fragment")
                .doesNotContain("leaked-user")
                .doesNotContain("leaked-pass");
        assertThatThrownBy(() -> p.post("/x", new byte[]{'{', '}'}, "e", 1L))
                .hasMessageContaining("userinfo／query／fragment")
                .hasMessageNotContaining("leaked-user")
                .hasMessageNotContaining("leaked-pass");
    }

    @Test
    @DisplayName("復審003 P2-04: base-url に query／fragment が混ざっていたら拒否")
    void queryAndFragmentInBaseUrlAreRejected() {
        assertThat(publisher("https://api.example.com?token=secret-token", "api.example.com").readiness())
                .startsWith("DISABLED")
                .contains("userinfo／query／fragment")
                .doesNotContain("secret-token");
        assertThat(publisher("https://api.example.com#secret-fragment", "api.example.com").readiness())
                .startsWith("DISABLED")
                .contains("userinfo／query／fragment")
                .doesNotContain("secret-fragment");
    }

    @Test
    @DisplayName("復審003 P2-04: readiness() の ENABLED 表示は scheme://host:port のみ（userinfo が無くても）")
    void readinessOnlyShowsSchemeHostPort() {
        assertThat(publisher("https://api.example.com:8443/ignored/path", "api.example.com").readiness())
                .isEqualTo("ENABLED: https://api.example.com:8443");
    }
}
