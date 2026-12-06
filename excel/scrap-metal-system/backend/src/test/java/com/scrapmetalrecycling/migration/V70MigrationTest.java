package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("V69/V70: 看板標記の導入と、設計差し戻しによる撤去")
class V70MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    @DisplayName("V70 は V69 の2列と索引を落とす（本番に TRUE の行が無いことを確認済みの撤去）")
    void dropsSignboardColumns() {
        String sql = load("/db/migration/V70__drop_signboard_products.sql");
        assertThat(sql)
                .contains("DROP INDEX IF EXISTS idx_products_signboard_active")
                .contains("DROP COLUMN IF EXISTS signboard_active")
                .contains("DROP COLUMN IF EXISTS signboard_sort_order");
    }

    @Test
    @DisplayName("V70 は取引列・官网同期の列やトリガーには触れない")
    void doesNotTouchTradeOrWebsiteColumns() {
        String sql = load("/db/migration/V70__drop_signboard_products.sql");
        String withoutComments = sql.replaceAll("(?m)^--.*$", "");
        assertThat(withoutComments)
                .doesNotContain("unit_price")
                .doesNotContain("website_")
                .doesNotContain("TRIGGER");
    }

    @Test
    @DisplayName("V69 のファイルは書き換えず残す（適用済み移行の checksum 検証が落ちるため）")
    void v69FileStaysUntouched() {
        String sql = load("/db/migration/V69__signboard_products.sql");
        assertThat(sql)
                .contains("ADD COLUMN signboard_active BOOLEAN NOT NULL DEFAULT FALSE")
                .contains("ADD COLUMN signboard_sort_order INTEGER");
    }

    @Test
    @DisplayName("schema.sql（EntityColumnMappingTest の照合先）から2列が消えている")
    void schemaMirrorHasNoSignboardColumns() {
        String schema = load("/schema.sql");
        assertThat(schema)
                .doesNotContain("signboard_active BOOLEAN")
                .doesNotContain("ADD COLUMN IF NOT EXISTS signboard_sort_order");
    }
}
