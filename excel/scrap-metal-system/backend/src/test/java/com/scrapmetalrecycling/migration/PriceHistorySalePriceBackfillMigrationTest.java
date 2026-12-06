package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationVersion;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 売値の調価履歴の移行（price_history_sale_price）を<b>実 PostgreSQL</b>で流す（大王 2026-11-20 問答卡③）。
 *
 * <p>旧い SALE_PRICE 行は売値の旧→新を change_reason の文字（ProductService.saleLabel の形）にしか持っていない。
 * その形の行だけ数値を埋め、読めない行・SALE_PRICE 以外の行は触らない。番号は規則 A で合流時に変わるので、
 * ファイル名から版を引く（数字を書かない）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("移行: 売値の旧→新を履歴の文から数値へ埋める（読める SALE_PRICE 行だけ）")
class PriceHistorySalePriceBackfillMigrationTest {

    private static final String SUFFIX = "__price_history_sale_price.sql";

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.empty("postgres:15-alpine")
                    .withDatabaseName("price_history_sale_backfill")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @Test
    @DisplayName("未設定→¥11・¥120→¥130.5・¥130.5→未設定 は数値へ。読めない文と買値の行は空のまま")
    void backfillsOnlyReadableSalePriceRows() throws Exception {
        var found = new PathMatchingResourcePatternResolver().getResources("classpath:db/migration/V*" + SUFFIX);
        assertThat(found).as("移行ファイルがちょうど 1 本").hasSize(1);
        String file = found[0].getFilename();
        int v = Integer.parseInt(file.substring(1, file.indexOf("__")));
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        Flyway.configure().dataSource(ds).locations("classpath:db/migration")
                .target(MigrationVersion.fromVersion(String.valueOf(v - 1))).load().migrate();

        Long product = jdbc.queryForObject("INSERT INTO products (name,unit_price) VALUES ('売値履歴移行検証',100) RETURNING id", Long.class);
        long setFirst = row(jdbc, product, "SALE_PRICE", "売値: 未設定 → ¥11");
        long change = row(jdbc, product, "SALE_PRICE", "売値: ¥120 → ¥130.5");
        long clear = row(jdbc, product, "SALE_PRICE", "売値: ¥130.5 → 未設定");
        long unreadable = row(jdbc, product, "SALE_PRICE", "売値を手で直した");
        long manual = row(jdbc, product, "MANUAL", "売値: ¥1 → ¥2");

        Flyway.configure().dataSource(ds).locations("classpath:db/migration")
                .target(MigrationVersion.fromVersion(String.valueOf(v))).load().migrate();

        assertSale(jdbc, setFirst, null, "11");
        assertSale(jdbc, change, "120", "130.5");
        assertSale(jdbc, clear, "130.5", null);
        assertSale(jdbc, unreadable, null, null);
        assertSale(jdbc, manual, null, null);
        assertThat(jdbc.queryForObject("SELECT new_price FROM price_history WHERE id = ?", BigDecimal.class, change))
                .as("買値の列は動かさない").isEqualByComparingTo("100");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM price_history WHERE change_source IS NOT NULL", Integer.class))
                .as("どこで直したかの列は足すだけ。旧い行は推測で埋めない").isZero();
    }

    private static long row(JdbcTemplate jdbc, Long product, String type, String reason) {
        return jdbc.queryForObject("INSERT INTO price_history (product_id,product_name,old_price,new_price,change_type,change_reason,created_at) "
                + "VALUES (?, '売値履歴移行検証', 100, 100, ?, ?, TIMESTAMP '2026-10-01 10:00') RETURNING id", Long.class, product, type, reason);
    }

    private static void assertSale(JdbcTemplate jdbc, long id, String oldSale, String newSale) {
        Map<String, Object> r = jdbc.queryForMap("SELECT old_sale_price, new_sale_price FROM price_history WHERE id = ?", id);
        assertDecimal(r.get("old_sale_price"), oldSale, id + " old");
        assertDecimal(r.get("new_sale_price"), newSale, id + " new");
    }

    private static void assertDecimal(Object actual, String expected, String label) {
        if (expected == null) {
            assertThat(actual).as(label).isNull();
        } else {
            assertThat((BigDecimal) actual).as(label).isEqualByComparingTo(expected);
        }
    }
}
