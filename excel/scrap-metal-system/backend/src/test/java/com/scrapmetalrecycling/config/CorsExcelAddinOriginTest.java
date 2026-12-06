package com.scrapmetalrecycling.config;

import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;

import java.io.InputStream;
import java.util.Map;
import java.util.Properties;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Excel v4 加载项（Office.js 任务窗格）は https で配信される（Office の要件）。
 * 本地では office-addin-dev-certs の https://localhost:&lt;port&gt; から {@code /api/excel/*} を叩く。
 * 既定の CORS 許可（{@code CORS_ORIGINS} 未設定時）がそれを通すことを、<b>実際の既定値の文字列</b>で確かめる。
 * 本番は env の {@code CORS_ORIGINS} で加载项の配信元を精確に列挙する（DEPLOY.md）。
 */
class CorsExcelAddinOriginTest {

    static class ExposedRegistry extends CorsRegistry {
        Map<String, CorsConfiguration> configs() { return getCorsConfigurations(); }
    }

    private static String propertiesDefault() throws Exception {
        Properties p = new Properties();
        try (InputStream in = CorsExcelAddinOriginTest.class.getResourceAsStream("/application.properties")) {
            p.load(in);
        }
        Matcher m = Pattern.compile("^\\$\\{CORS_ORIGINS:(.*)}$").matcher(p.getProperty("app.cors.origins"));
        assertThat(m.matches()).as("app.cors.origins は ${CORS_ORIGINS:既定} の形").isTrue();
        return m.group(1);
    }

    private static CorsConfiguration configFor(String origins) {
        CorsConfig cfg = new CorsConfig(null, null);
        ReflectionTestUtils.setField(cfg, "corsOrigins", origins);
        ExposedRegistry reg = new ExposedRegistry();
        cfg.addCorsMappings(reg);
        return reg.configs().get("/**");
    }

    @Test
    void defaultOriginsAllowTheLocalHttpsAddinOrigin() throws Exception {
        CorsConfiguration c = configFor(propertiesDefault());
        assertThat(c.checkOrigin("https://localhost:3100")).isEqualTo("https://localhost:3100");
        assertThat(c.checkOrigin("https://localhost:3000")).isEqualTo("https://localhost:3000");
        // 既存の Web 開発（http）も従来どおり
        assertThat(c.checkOrigin("http://localhost:5173")).isEqualTo("http://localhost:5173");
    }

    @Test
    void originsWithSpacesAfterCommaStillMatch() {
        // 本番の CORS_ORIGINS を「a, b」と空白付きで書いても 2 つ目が効く
        CorsConfiguration c = configFor("http://localhost:*, https://addin.example.com");
        assertThat(c.checkOrigin("https://addin.example.com")).isEqualTo("https://addin.example.com");
    }

    @Test
    void defaultOriginsStillRejectForeignHosts() throws Exception {
        CorsConfiguration c = configFor(propertiesDefault());
        assertThat(c.checkOrigin("https://evil.example.com")).isNull();
        assertThat(c.checkOrigin("https://localhost.evil.example.com")).isNull();
    }
}
