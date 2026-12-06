package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.mapper.CompanySettingsMapper;
import com.scrapmetalrecycling.mapper.ExpenseCategoryMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.mapper.ProductCategoryMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.CustomerService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@Testcontainers(disabledWithoutDocker = true)
@DisplayName("固定品目材質既定: 実PostgreSQLの初期補完・監査・履歴保護")
class FixedProductTaxMaterialDefaultsIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("fixed_material_defaults").withUsername("postgres").withPassword("postgres");

    private JdbcTemplate jdbc;

    @BeforeEach
    void createSchema() {
        var dataSource = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("DROP SCHEMA public CASCADE");
        jdbc.execute("CREATE SCHEMA public");
        jdbc.execute("""
                CREATE TABLE products (
                    id BIGSERIAL PRIMARY KEY, name VARCHAR(100) UNIQUE NOT NULL,
                    unit_price NUMERIC NOT NULL DEFAULT 123, dust_rate NUMERIC DEFAULT 5,
                    unit VARCHAR(10) DEFAULT 'kg', market_metal_type VARCHAR(20), recovery_rate NUMERIC,
                    updated_at TIMESTAMP DEFAULT '2026-09-01 09:00:00'
                )
                """);
        jdbc.execute("""
                CREATE TABLE slip_items (
                    id BIGSERIAL PRIMARY KEY, product_id BIGINT REFERENCES products(id),
                    product_name VARCHAR(100), net_weight NUMERIC, unit_price NUMERIC, amount NUMERIC
                )
                """);
        new ResourceDatabasePopulator(new ClassPathResource(
                "db/migration/V87__tax_material_classification_snapshots.sql")).execute(dataSource);
    }

    @Test
    @DisplayName("明確な固定品目だけを補完し、価格・重量・過去スナップショットを保ち、再実行は0件")
    void backfillsKnownDefaultsOnceWithoutChangingHistoryOrBusinessValues() {
        long copper = insertProduct("ピカ銅", "UNCLASSIFIED");
        long aluminium = insertProduct("アルミサッシ", "UNCLASSIFIED");
        long tyre = insertProduct("タイヤ小（12-13インチ）", "UNCLASSIFIED");
        long unknown = insertProduct("雑線A", "UNCLASSIFIED");
        long custom = insertProduct("銅A混合", "UNCLASSIFIED");
        // 掛率や相場連動が銅を示しても成分判定へ流用しない。
        jdbc.update("UPDATE products SET market_metal_type = 'COPPER', recovery_rate = 99 WHERE id = ?", unknown);
        jdbc.update("""
                INSERT INTO slip_items
                    (product_id, product_name, net_weight, unit_price, amount,
                     tax_material_classification, tax_material_classification_source)
                VALUES (?, 'ピカ銅', 12.50, 123, 1537, 'UNCLASSIFIED', 'LEGACY_UNCLASSIFIED'),
                       (?, 'アルミサッシ', 8.25, 99, 816, 'OTHER_METAL', 'PRODUCT_DEFAULT')
                """, copper, aluminium);
        String historyBefore = jdbc.queryForObject("SELECT json_agg(si ORDER BY id)::text FROM slip_items si", String.class);
        String valuesBefore = businessValues();

        assertThat(FixedProductTaxMaterialDefaults.backfill(jdbc)).isEqualTo(3);
        assertThat(classification(copper)).isEqualTo("COPPER_BASED");
        assertThat(classification(aluminium)).isEqualTo("OTHER_METAL");
        assertThat(classification(tyre)).isEqualTo("NOT_APPLICABLE");
        assertThat(classification(unknown)).isEqualTo("UNCLASSIFIED");
        assertThat(classification(custom)).isEqualTo("UNCLASSIFIED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM product_tax_material_audit", Integer.class)).isEqualTo(3);
        assertThat(jdbc.queryForList("SELECT actor_name FROM product_tax_material_audit", String.class))
                .containsOnly("SYSTEM");
        assertThat(jdbc.queryForList("SELECT reason FROM product_tax_material_audit", String.class))
                .containsOnly(FixedProductTaxMaterialDefaults.INITIALIZATION_REASON);
        assertThat(jdbc.queryForList("SELECT old_classification FROM product_tax_material_audit", String.class))
                .containsOnly("UNCLASSIFIED");

        assertThat(FixedProductTaxMaterialDefaults.backfill(jdbc)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM product_tax_material_audit", Integer.class)).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT json_agg(si ORDER BY id)::text FROM slip_items si", String.class))
                .isEqualTo(historyBefore);
        assertThat(businessValues()).isEqualTo(valuesBefore);
    }

    @Test
    @DisplayName("既存設定と、人工的に未分類へ戻した商品は再起動でも上書きしない")
    void preservesExistingChoicesIncludingAnAuditedReturnToUnclassified() {
        long selected = insertProduct("ピカ銅", "OTHER_METAL");
        long reset = insertProduct("アルミサッシ", "UNCLASSIFIED");
        jdbc.update("""
                INSERT INTO product_tax_material_audit
                    (product_id, old_classification, new_classification, reason, actor_name)
                VALUES (?, 'OTHER_METAL', 'UNCLASSIFIED', '成分確認のため保留', 'テスト管理者')
                """, reset);

        assertThat(FixedProductTaxMaterialDefaults.backfill(jdbc)).isZero();
        assertThat(FixedProductTaxMaterialDefaults.backfill(jdbc)).isZero();

        assertThat(classification(selected)).isEqualTo("OTHER_METAL");
        assertThat(classification(reset)).isEqualTo("UNCLASSIFIED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM product_tax_material_audit", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("監査保存が失敗したら商品分類更新も全件ロールバックする")
    void rollsBackProductUpdatesIfAuditInsertionFails() {
        long copper = insertProduct("ピカ銅", "UNCLASSIFIED");
        long aluminium = insertProduct("アルミサッシ", "UNCLASSIFIED");
        jdbc.execute("ALTER TABLE product_tax_material_audit ADD CONSTRAINT reject_test_audit CHECK (actor_name <> 'SYSTEM')");

        assertThatThrownBy(() -> FixedProductTaxMaterialDefaults.backfill(jdbc))
                .isInstanceOf(DataAccessException.class).hasMessageContaining("reject_test_audit");

        assertThat(classification(copper)).isEqualTo("UNCLASSIFIED");
        assertThat(classification(aluminium)).isEqualTo("UNCLASSIFIED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM product_tax_material_audit", Integer.class)).isZero();
        assertThat(jdbc.queryForList("SELECT updated_at::text FROM products", String.class))
                .containsOnly("2026-09-01 09:00:00");
    }

    @Test
    @DisplayName("起動初期化を2回挟んでも、途中で人工的に未分類へ戻した材質は補完し直さない")
    void twoInitializerRunsPreserveAChoiceMadeBetweenStarts() {
        long copper = insertProduct("ピカ銅", "UNCLASSIFIED");
        jdbc.execute("CREATE TABLE operators (login_code VARCHAR(100))");
        jdbc.execute("""
                CREATE TABLE operator_capabilities (
                    login_code VARCHAR(100), capability VARCHAR(100), note VARCHAR(200),
                    UNIQUE (login_code, capability)
                )
                """);
        jdbc.execute("""
                CREATE TABLE customers (
                    plate_region VARCHAR(20), plate_class VARCHAR(20), plate_kana VARCHAR(20),
                    plate_no VARCHAR(20), name VARCHAR(100)
                )
                """);

        runInitializer();
        assertThat(classification(copper)).isEqualTo("COPPER_BASED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM product_tax_material_audit", Integer.class)).isEqualTo(1);
        jdbc.update("""
                WITH changed AS (
                    UPDATE products SET tax_material_classification = 'UNCLASSIFIED' WHERE id = ? RETURNING id
                )
                INSERT INTO product_tax_material_audit
                    (product_id, old_classification, new_classification, reason, actor_name)
                SELECT id, 'COPPER_BASED', 'UNCLASSIFIED', '実物を再確認する', 'テスト管理者' FROM changed
                """, copper);

        runInitializer();

        assertThat(classification(copper)).isEqualTo("UNCLASSIFIED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM product_tax_material_audit", Integer.class)).isEqualTo(2);
    }

    /** 起動入口と実SQLを通す。範囲外のマスタ播種・顧客移行はMapper mockで固定する。 */
    private void runInitializer() {
        ProductMapper products = mock(ProductMapper.class);
        ProductCategoryMapper categories = mock(ProductCategoryMapper.class);
        OperatorMapper operators = mock(OperatorMapper.class);
        CompanySettingsMapper company = mock(CompanySettingsMapper.class);
        ExpenseCategoryMapper expenses = mock(ExpenseCategoryMapper.class);
        when(products.selectCount(null)).thenReturn(1L);
        when(categories.selectCount(null)).thenReturn(1L);
        when(operators.selectCount(null)).thenReturn(1L);
        when(company.selectCount(null)).thenReturn(1L);
        when(expenses.selectCount(null)).thenReturn(1L);
        new DataInitializer(products, categories, operators, company, expenses, mock(SlipMapper.class),
                mock(CustomerService.class), jdbc, mock(AuthService.class)).run();
    }

    private long insertProduct(String name, String classification) {
        return jdbc.queryForObject("INSERT INTO products (name, tax_material_classification) VALUES (?, ?) RETURNING id",
                Long.class, name, classification);
    }

    private String classification(long productId) {
        return jdbc.queryForObject("SELECT tax_material_classification FROM products WHERE id = ?", String.class, productId);
    }

    private String businessValues() {
        return jdbc.queryForObject("""
                SELECT json_agg(v ORDER BY id)::text FROM (
                    SELECT id, name, unit_price, dust_rate, unit, market_metal_type, recovery_rate FROM products
                ) v
                """, String.class);
    }
}
