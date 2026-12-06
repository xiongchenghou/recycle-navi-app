package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("V83: ログイン/PIN の失敗回数を再起動後も保持する")
class V83MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    @DisplayName("摘要だけを主キーにし、回数・最終試行・ロック期限を持つ")
    void durableShapeContainsNoRawIdentity() {
        String sql = load("/db/migration/V83__persistent_login_attempt_limits.sql");
        assertThat(sql)
                .contains("CREATE TABLE auth_login_attempts")
                .contains("attempt_key_hash CHAR(64) PRIMARY KEY")
                .contains("failure_count    INTEGER   NOT NULL")
                .contains("last_attempt_at  TIMESTAMP NOT NULL")
                .contains("lock_until       TIMESTAMP")
                .contains("attempt_key_hash ~ '^[0-9a-f]{64}$'")
                .doesNotContain("ip_address", "login_code", "operator_id");
    }

    @Test
    @DisplayName("schema.sql の新規構築経路も同じ表を持つ")
    void schemaMirrorContainsTheTable() {
        assertThat(load("/schema.sql"))
                .contains("CREATE TABLE IF NOT EXISTS auth_login_attempts")
                .contains("idx_auth_login_attempts_cleanup");
    }
}
