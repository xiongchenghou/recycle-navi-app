package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("V53: 官网价格中心的公开开关、同步状态与安全审计")
class V53MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    @DisplayName("website_public_active は is_active と独立した NOT NULL の公開制御")
    void publicFlagIsIndependentFromInternalActive() {
        String sql = load("/db/migration/V53__website_price_center.sql");
        assertThat(sql).contains("website_public_active BOOLEAN NOT NULL DEFAULT FALSE");
        assertThat(sql).doesNotContain("website_public_active = is_active");
        assertThat(sql).doesNotContain("is_active = website_public_active");
    }

    @Test
    @DisplayName("同期状態と監査は安定コードだけを持ち、秘密・完全レスポンス列を持たない")
    void stateAndAuditDoNotPersistSecretsOrBodies() {
        String sql = load("/db/migration/V53__website_price_center.sql").toLowerCase();
        assertThat(sql).contains("website_price_center_sync_state")
                .contains("website_price_center_audit")
                .contains("last_error_code")
                .contains("last_error_summary")
                .contains("requested_generation bigint not null default 0")
                .contains("actor_operator_id")
                .contains("actor_login_code")
                .contains("actor_name")
                .contains("'syncing','confirmed','retrying'");
        assertThat(sql).doesNotContain("secret")
                .doesNotContain("token")
                .doesNotContain("response_body")
                .doesNotContain("raw_body");
    }

    @Test
    @DisplayName("schema.sql も V53 の実行時形を写す")
    void schemaMirrorContainsV53() {
        String schema = load("/schema.sql");
        assertThat(schema).contains("website_public_active BOOLEAN NOT NULL DEFAULT FALSE")
                .contains("CREATE TABLE IF NOT EXISTS website_price_center_sync_state")
                .contains("requested_generation BIGINT NOT NULL DEFAULT 0")
                .contains("CREATE TABLE IF NOT EXISTS website_price_center_audit")
                .contains("trg_price_center_invalidate_products")
                .contains("trg_price_center_invalidate_mapping_rows")
                .contains("trg_price_center_invalidate_mapping_versions");
    }

    @Test
    @DisplayName("V53 は商品投影列と mapping DML を DB 境界で同じ generation に失効させる")
    void migrationInstallsSnapshotInvalidationTriggers() {
        String sql = load("/db/migration/V53__website_price_center.sql");
        assertThat(sql).contains("UPDATE OF unit_price, unit, is_active, website_public_active ON products")
                .contains("trg_price_center_invalidate_products")
                .contains("trg_price_center_invalidate_mapping_rows")
                .contains("trg_price_center_invalidate_mapping_versions")
                .contains("requested_generation = requested_generation + 1")
                .contains("status = 'SYNCING'");
    }
}
