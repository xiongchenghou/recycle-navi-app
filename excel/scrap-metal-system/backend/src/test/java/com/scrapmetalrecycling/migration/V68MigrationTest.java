package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("V68: 官网向け実物写真の独立表と送達状態機")
class V68MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    @DisplayName("独立表であること — products 本表に写真列を足していない（V50 原則）")
    void photosLiveInTheirOwnTable() {
        String sql = load("/db/migration/V68__product_website_images.sql");
        assertThat(sql).contains("CREATE TABLE product_website_images")
                .contains("REFERENCES products(id) ON DELETE CASCADE")
                .contains("UNIQUE (product_id, slot)");
        assertThat(sql).doesNotContain("ALTER TABLE products");
    }

    @Test
    @DisplayName("形の門: slot 1..3 / mime 3種 / 1MB 上限 / 送達3状態")
    void constraintsAreFailClosed() {
        String sql = load("/db/migration/V68__product_website_images.sql");
        assertThat(sql)
                .contains("CHECK (slot BETWEEN 1 AND 3)")
                .contains("CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp'))")
                .contains("CHECK (byte_size BETWEEN 1 AND 1048576)")
                .contains("CHECK (push_state IN ('PENDING', 'SENT', 'FAILED'))");
    }

    @Test
    @DisplayName("created_at は DB DEFAULT を持たない（UTC の now() で嘘をつかない — 既知の時刻系統問題）")
    void createdAtHasNoUtcDefaultLie() {
        String sql = load("/db/migration/V68__product_website_images.sql");
        assertThat(sql).contains("created_at TIMESTAMP NOT NULL,");
        assertThat(sql).doesNotContain("created_at TIMESTAMP NOT NULL DEFAULT");
    }

    @Test
    @DisplayName("schema.sql も V68 の実行時形を写す")
    void schemaMirrorContainsV68() {
        String schema = load("/schema.sql");
        assertThat(schema)
                .contains("CREATE TABLE IF NOT EXISTS product_website_images")
                .contains("idx_product_website_images_push");
    }
}
