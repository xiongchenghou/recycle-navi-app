package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V66 = 競合価格日報の防重複表 {@code competitor_daily_report_log}。
 *
 * <p>実 DB での適用そのものは {@link FlywayUpgradePathIntegrationTest} が
 * clean-room（V1→最新）と升級（V41→最新）の両方で流す。ここは Docker 無しでも走る
 * 側の守衛として、<b>この移行に固有の性質</b>だけを見る（V53 / V65 と同じ方式）。</p>
 */
@DisplayName("V66: 競合価格日報の防重複表")
class V66MigrationTest {

    private static final String PATH = "/db/migration/V66__competitor_report_dedup.sql";
    private static final Path SCHEMA = Paths.get("src/main/resources/schema.sql");

    private String load() {
        try (InputStream in = getClass().getResourceAsStream(PATH)) {
            assertThat(in).as(PATH + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    private String schema() {
        try {
            return Files.readString(SCHEMA, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    @DisplayName("防重複に必要な4列を持つ表を作る")
    void createsTheDedupTable() {
        String sql = load();
        assertThat(sql).contains("CREATE TABLE competitor_daily_report_log");
        assertThat(sql).contains("report_date DATE      NOT NULL");
        assertThat(sql).contains("signature   TEXT      NOT NULL");
        assertThat(sql).contains("gap_count   INTEGER   NOT NULL");
        assertThat(sql).contains("created_at  TIMESTAMP NOT NULL");
    }

    /**
     * このリポジトリの流儀（CLAUDE.md「時刻列に UTC と JST が同居している」）:
     * 時刻はアプリが JST で入れる。移行に {@code DEFAULT CURRENT_TIMESTAMP} を書くと
     * RDS の UTC が入り、同じ表の中で 9 時間ずれた値が同居する。
     */
    @Test
    @DisplayName("created_at に DEFAULT を置かない（DB の now() は UTC で 9 時間ずれる）")
    void timestampHasNoDatabaseDefault() {
        String sql = load();
        assertThat(sql)
                .as("created_at に DB 側の既定値を付けていないこと")
                .doesNotContain("created_at  TIMESTAMP NOT NULL DEFAULT");
        assertThat(sql).doesNotContain("DEFAULT CURRENT_TIMESTAMP")
                       .doesNotContain("DEFAULT NOW()");
    }

    /**
     * 防重複の鍵は signature であって「1 日 1 通」ではない。
     * 日付に一意制約を付けると、対照を直して同じ日にもう一度出したいときに
     * 移行のほうが邪魔をする（V24 の {@code uk_price_alert_daily} は
     * <b>1 日の中の重複</b>を止める別物で、ここでは役に立たない）。
     */
    @Test
    @DisplayName("report_date に一意制約を付けない — 鍵は signature であって日付ではない")
    void doesNotMakeTheDateUnique() {
        String sql = load();
        assertThat(sql.toUpperCase()).doesNotContain("UNIQUE");
    }

    @Test
    @DisplayName("既存データを 1 行も書き換えない（新表を足すだけ）")
    void touchesNoExistingRow() {
        String sql = load();
        assertThat(sql.toUpperCase())
                .doesNotContain("UPDATE ")
                .doesNotContain("DELETE ")
                .doesNotContain("ALTER TABLE")
                .doesNotContain("DROP ");
    }

    /**
     * {@code schema.sql} は {@code EntityColumnMappingTest} が
     * 「実体の項目 ↔ 実在する列」を突き合わせる唯一の照合先なので、
     * 移行を足したらこちらも足す（CLAUDE.md の取号手順）。
     */
    @Test
    @DisplayName("schema.sql にも同じ表が載っている（実体↔列の照合先なので置き去りにしない）")
    void schemaMirrorsTheNewTable() {
        String schema = schema();
        assertThat(schema).contains("CREATE TABLE IF NOT EXISTS competitor_daily_report_log");
        for (String column : new String[] {"report_date", "signature", "gap_count", "created_at"}) {
            assertThat(schema)
                    .as(column + " が schema.sql にあること")
                    .contains(column);
        }
    }
}
