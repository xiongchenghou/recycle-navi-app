package com.scrapmetalrecycling.migration;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationVersion;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「品目マスタに無い売りの行」移行（sale_outbound_unmastered_lines）の補填を<b>実 PostgreSQL</b>で流す。
 *
 * <p>補う対象は条件だけで決まる: 作廃でない SALE × 出荷 0 件 × 品目の無い行を含む（大王 2026-10-22「补上」）。
 * 番号は規則 A で合流時に変わるので、ここではファイル名から版を引く（数字を書かない）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("移行: 品目の無い売りの行の出荷を条件で補う（只插・幂等・在庫は品目の有る行だけ）")
class SaleOutboundUnmasteredBackfillMigrationIntegrationTest {

    private static final String SUFFIX = "__sale_outbound_unmastered_lines.sql";

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.empty("postgres:15-alpine")
                    .withDatabaseName("sale_outbound_backfill")
                    .withUsername("postgres")
                    .withPassword("postgres");

    private static String migrationFile() throws Exception {
        var found = new PathMatchingResourcePatternResolver().getResources("classpath:db/migration/V*" + SUFFIX);
        assertThat(found).as("移行ファイルがちょうど 1 本").hasSize(1);
        return found[0].getFilename();
    }

    private static int version(String file) {
        return Integer.parseInt(file.substring(1, file.indexOf("__")));
    }

    @Test
    @DisplayName("対象だけ補う・混ざった伝票は品目の有る行だけ在庫を減らす・番号は最大から続く・もう一度流しても増えない")
    void backfillsOnlyTargetsAndIsIdempotent() throws Exception {
        String file = migrationFile();
        int v = version(file);
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        Flyway.configure().dataSource(ds).locations("classpath:db/migration")
                .target(MigrationVersion.fromVersion(String.valueOf(v - 1))).load().migrate();

        Long copper = jdbc.queryForObject("INSERT INTO products (name,unit_price,dust_rate,unit,category,is_active) "
                + "VALUES ('補填検証・銅',900,0,'kg','銅類',TRUE) RETURNING id", Long.class);
        // 既に在る出荷（番号の続きを確かめる）
        Long existingSlip = slip(jdbc, 910001, "SALE", "PRINTED");
        item(jdbc, existingSlip, 1, null, "既に出荷のある手打ち", "10");
        jdbc.update("INSERT INTO outbound_shipments (shipment_no,shipment_date,buyer_name,slip_id) "
                + "VALUES ('OS-000041','2026-10-01','既存',?)", existingSlip);

        Long target = slip(jdbc, 910002, "SALE", "PRINTED");            // 対象: 品目の有る行 + 無い行
        item(jdbc, target, 1, copper, "補填検証・銅", "50");
        item(jdbc, target, 2, null, "手打ち品名・補填", "30");
        Long target2 = slip(jdbc, 910003, "SALE", null);                // 対象: status NULL も作廃ではない
        item(jdbc, target2, 1, null, "手打ち品名・補填2", "7");
        Long voided = slip(jdbc, 910004, "SALE", "VOID");               // 対象外: 作廃
        item(jdbc, voided, 1, null, "作廃の手打ち", "5");
        Long purchase = slip(jdbc, 910005, "PURCHASE", "PRINTED");      // 対象外: 仕入
        item(jdbc, purchase, 1, null, "仕入の手打ち", "5");
        Long mastered = slip(jdbc, 910006, "SALE", "PRINTED");          // 対象外: 品目の無い行が無い
        item(jdbc, mastered, 1, copper, "補填検証・銅", "5");

        Flyway.configure().dataSource(ds).locations("classpath:db/migration")
                .target(MigrationVersion.fromVersion(String.valueOf(v))).load().migrate();

        assertThat(jdbc.queryForObject("SELECT is_nullable FROM information_schema.columns "
                + "WHERE table_name='outbound_shipment_items' AND column_name='product_id'", String.class)).isEqualTo("YES");
        assertThat(jdbc.queryForObject("SELECT is_nullable FROM information_schema.columns "
                + "WHERE table_name='inventory_transactions' AND column_name='product_id'", String.class))
                .as("在庫を動かす行は必ず品目を持つ（NOT NULL のまま）").isEqualTo("NO");

        List<Map<String, Object>> made = jdbc.queryForList(
                "SELECT slip_id, shipment_no, buyer_name, total_amount FROM outbound_shipments WHERE slip_id <> ? ORDER BY shipment_no",
                existingSlip);
        assertThat(made).extracting(m -> ((Number) m.get("slip_id")).longValue()).containsExactly(target, target2);
        assertThat(made).extracting(m -> m.get("shipment_no")).containsExactly("OS-000042", "OS-000043");
        assertThat((BigDecimal) made.get(0).get("total_amount")).isEqualByComparingTo("1000");

        Long sh = jdbc.queryForObject("SELECT id FROM outbound_shipments WHERE slip_id=?", Long.class, target);
        assertThat(jdbc.queryForList("SELECT product_name FROM outbound_shipment_items WHERE shipment_id=? ORDER BY id",
                String.class, sh)).containsExactly("補填検証・銅", "手打ち品名・補填");
        List<Map<String, Object>> tx = jdbc.queryForList(
                "SELECT product_id, weight FROM inventory_transactions WHERE outbound_shipment_id=?", sh);
        assertThat(tx).as("在庫は品目の有る行だけ").hasSize(1);
        assertThat(((Number) tx.get(0).get("product_id")).longValue()).isEqualTo(copper);
        assertThat((BigDecimal) tx.get(0).get("weight")).isEqualByComparingTo("50");
        assertThat(jdbc.queryForObject("SELECT created_at FROM inventory_transactions WHERE outbound_shipment_id=?",
                java.sql.Timestamp.class, sh).toLocalDateTime())
                .as("在庫の出庫は伝票の取引時刻に置く（移行の日付だと期末棚卸・本日の出庫がずれる）")
                .isEqualTo(java.time.LocalDateTime.of(2026, 10, 20, 10, 0));
        assertThat(jdbc.queryForObject("SELECT COALESCE(SUM(-weight),0) FROM inventory_transactions "
                        + "WHERE product_id=? AND transaction_type='OUTBOUND' "
                        + "AND created_at < CAST('2026-10-21' AS TIMESTAMP) + INTERVAL '1 day'",
                BigDecimal.class, copper))
                .as("取引日の翌日を期末にした棚卸でもこの出庫が引かれている（getSystemStockByProductAsOf と同じ区切り）")
                .isEqualByComparingTo("-50");
        Long sh2 = jdbc.queryForObject("SELECT id FROM outbound_shipments WHERE slip_id=?", Long.class, target2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inventory_transactions WHERE outbound_shipment_id=?",
                Integer.class, sh2)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM outbound_shipments WHERE slip_id IN (?,?,?)",
                Integer.class, voided, purchase, mastered)).as("対象外には何も入れない").isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM outbound_shipments WHERE slip_id=?", Integer.class, existingSlip))
                .as("既に出荷のある伝票は触らない").isEqualTo(1);

        // 幂等: 同じ本文をもう一度（Flyway の取引と同じく 1 取引で）流しても 1 行も増えない
        int[] before = counts(jdbc);
        String body = new String(new ClassPathResource("db/migration/" + file).getInputStream().readAllBytes(),
                StandardCharsets.UTF_8);
        new TransactionTemplate(new DataSourceTransactionManager(ds)).executeWithoutResult(t -> jdbc.execute(body));
        assertThat(counts(jdbc)).isEqualTo(before);
    }

    private static int[] counts(JdbcTemplate jdbc) {
        return new int[]{
                jdbc.queryForObject("SELECT count(*) FROM outbound_shipments", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM outbound_shipment_items", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM inventory_transactions", Integer.class)};
    }

    private static Long slip(JdbcTemplate jdbc, int no, String type, String status) {
        return jdbc.queryForObject("INSERT INTO slips (slip_no,transaction_date,customer_name,total_net_weight,"
                        + "total_amount,tax_amount,slip_type,status,operator_name) "
                        + "VALUES (?,'2026-10-20 10:00:00','補填検証の買い手',80,1000,91,?,?,'補填検証') RETURNING id",
                Long.class, no, type, status);
    }

    private static void item(JdbcTemplate jdbc, Long slipId, int lineNo, Long productId, String name, String net) {
        jdbc.update("INSERT INTO slip_items (slip_id,line_no,product_id,product_name,gross_weight,empty_weight,"
                        + "dust_rate,dust_deduction,weight_deduction,net_weight,unit_price,amount) "
                        + "VALUES (?,?,?,?,?,0,0,0,0,?,10,?)",
                slipId, lineNo, productId, name, new BigDecimal(net), new BigDecimal(net),
                new BigDecimal(net).multiply(BigDecimal.TEN));
    }
}
