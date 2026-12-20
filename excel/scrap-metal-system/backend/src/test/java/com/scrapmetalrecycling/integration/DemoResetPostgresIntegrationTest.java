package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.DemoMode;
import com.scrapmetalrecycling.demo.DemoResetService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 演示套件「デモをリセット」: 種まきの後に作った伝票・証明書・お客様だけを消し、種と設定は残す。
 * 本番（DEMO_MODE なし）では数えることも消すこともしない。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("デモをリセット: 種まきの状態へ戻す")
class DemoResetPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("demo_reset_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;

    @BeforeAll
    static void migrate() {
        DataSource src = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(src).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(src);
    }

    @AfterEach
    void off() {
        DemoMode.setForTest(false);
    }

    private long customer(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name) VALUES (?) RETURNING id", Long.class, name);
    }

    private long slip(int no, long customer) {
        long id = jdbc.queryForObject("INSERT INTO slips(slip_no,customer_id,customer_name,status,slip_type,total_amount,"
                + "tax_amount,total_net_weight,transaction_date) VALUES (?,?,'見本',?,'PURCHASE',1100,100,10,?) RETURNING id",
                Long.class, no, customer, "PRINTED", LocalDateTime.of(2026, 12, 1, 10, 0));
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_name,unit,gross_weight,net_weight,amount) "
                + "VALUES (?,1,'見本品目','kg',0,10,1100)", id);
        return id;
    }

    private void idDocument(long customer) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,"
                + "id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,'FRONT','image/png',1,?,?,'COUNTER',"
                + "'DONE','見本 太郎','見本県','1990-01-02','000000000000','DRIVERS_LICENSE',CURRENT_TIMESTAMP)",
                customer, "0".repeat(64), new byte[]{1});
    }

    private long count(String table) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Long.class);
    }

    @Test
    @DisplayName("残す表（端末・設定など）から消す表への外部キーが無い —— 有ると実演の後のリセットが外部キー違反で丸ごと巻き戻る")
    void noKeptTableReferencesATableThatResetDeletes() {
        DemoResetService reset = new DemoResetService(jdbc);
        java.util.Set<String> deleted = new java.util.HashSet<>(reset.resettableTables());
        java.util.List<String> bad = new java.util.ArrayList<>();
        jdbc.query("SELECT c.conrelid::regclass::text, c.confrelid::regclass::text, c.conname, c.confdeltype FROM pg_constraint c"
                        + " WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace",
                rs -> {
                    String child = rs.getString(1), parent = rs.getString(2);
                    // 'c' = ON DELETE CASCADE は残す表の行ごと消える＝これも困る。'n' = SET NULL だけは無害
                    if (!deleted.contains(child) && deleted.contains(parent) && !"n".equals(rs.getString(4))) {
                        bad.add(child + " -> " + parent + " (" + rs.getString(3) + ")");
                    }
                });
        assertThat(deleted).as("母数: 消す側の表が数えられている").contains("slips", "customers", "customer_id_documents");
        assertThat(bad).as("残す表 -> 消す表 の外部キー。親を KEEP に足すか、参照の扱いを決めること").isEmpty();
    }

    @Test
    void resetRemovesOnlyWhatWasMadeAfterSeedingAndKeepsSettings() {
        DemoMode.setForTest(true);
        DemoResetService reset = new DemoResetService(jdbc);

        long seeded = customer("見本 種");
        slip(990_001, seeded);
        long slipsAtSeed = count("slips"), itemsAtSeed = count("slip_items"), customersAtSeed = count("customers");
        long docsAtSeed = count("customer_id_documents"), settingsAtSeed = count("company_settings");
        reset.recordWatermarks();

        // 見せている最中に作ったもの: 新しいお客様 1 人＋その証明書＋伝票 2 枚（うち 1 枚は種のお客様）
        long fresh = customer("見本 新規");
        idDocument(fresh);
        slip(990_002, fresh);
        slip(990_003, seeded);

        assertThat(reset.preview()).isEqualTo(new DemoResetService.Preview(2, 1, 1));

        reset.reset();

        assertThat(count("slips")).isEqualTo(slipsAtSeed);
        assertThat(count("slip_items")).isEqualTo(itemsAtSeed);
        assertThat(count("customers")).isEqualTo(customersAtSeed);
        assertThat(count("customer_id_documents")).isEqualTo(docsAtSeed);
        assertThat(count("company_settings")).isEqualTo(settingsAtSeed);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customers WHERE id = ?", Long.class, seeded)).isEqualTo(1);
        assertThat(reset.preview()).isEqualTo(new DemoResetService.Preview(0, 0, 0));
    }

    @Test
    @DisplayName("起動時に取り込む郵便番号表は、種まきの後に入ってもリセットで消えない（12-20 演示機で 124,496 行が消えた）")
    void resetKeepsPostalAddressesLoadedAfterSeeding() {
        DemoMode.setForTest(true);
        DemoResetService reset = new DemoResetService(jdbc);
        jdbc.update("DELETE FROM postal_addresses");

        // 種まきと取り込みは同じ ApplicationReady で順不同。種まきが先だと、境目は「空」で記録される
        reset.recordWatermarks();
        jdbc.update("INSERT INTO postal_addresses(postal_code,prefecture,city,town) VALUES "
                + "('1000001','東京都','千代田区','千代田'),('0600000','北海道','札幌市中央区','')");
        long postalBefore = count("postal_addresses");
        assertThat(postalBefore).as("母数: 取り込んだ行が在る").isEqualTo(2);

        reset.reset();

        assertThat(count("postal_addresses")).isEqualTo(postalBefore);
        assertThat(reset.resettableTables()).doesNotContain("postal_addresses");
    }

    @Test
    void outsideDemoModeItNeitherCountsNorDeletes() {
        DemoResetService reset = new DemoResetService(jdbc);
        long before = count("slips");
        assertThatThrownBy(reset::preview).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(reset::reset).isInstanceOf(IllegalStateException.class);
        assertThat(count("slips")).isEqualTo(before);
    }
}
