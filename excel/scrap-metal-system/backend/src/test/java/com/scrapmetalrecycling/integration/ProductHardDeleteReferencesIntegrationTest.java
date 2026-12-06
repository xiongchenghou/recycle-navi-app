package com.scrapmetalrecycling.integration;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.UUID;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;

/**
 * 商品の「彻底削除」。実 PostgreSQL。
 *
 * <p>以前は官網公開価格の参照だけを先に見て {@code deleteById} へ進み、ほかの {@code ON DELETE RESTRICT} 外部キー
 * （官網価格センター・価格連動・競合マッピング・税務材質の修正記録）に当たると 500「サーバーエラー」になった。
 * Q-20261006-03（2026-10-06）で「引用があれば自動で停用」にしたが、商品管理の改版（大王 2026-10-22 ②）で
 * <b>使ったことのある品目は削除を断る（409 と理由・何も変えない）</b>へ置き換えた。停止は画面の「停止」で別に行う。
 * 引用の無い商品は従来どおり真に消す。官網で公開済みの商品は従来どおり拒否（403）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=product-hard-delete-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
})
@AutoConfigureMockMvc
@DisplayName("統合: 商品の彻底削除は、使ったことがあれば断る（実 DB）")
class ProductHardDeleteReferencesIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("product_hard_delete").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;

    private long operatorId;

    @BeforeEach
    void operator() {
        var ids = jdbc.queryForList("SELECT id FROM operators ORDER BY id LIMIT 1", Long.class);
        operatorId = ids.isEmpty()
                ? jdbc.queryForObject("INSERT INTO operators(name, role, login_code) VALUES ('試験操作員','ADMIN','zz-del') RETURNING id", Long.class)
                : ids.get(0);
    }

    private long product() {
        String code = "zz-" + UUID.randomUUID();
        String name = "試験品目" + code.substring(3, 11);
        long id = jdbc.queryForObject(
                "INSERT INTO products(name, unit_price, canonical_code) VALUES (?, 100, ?) RETURNING id", Long.class, name, code);
        jdbc.update("INSERT INTO price_history(product_id, product_name, old_price, new_price, change_type) VALUES (?, ?, 90, 100, 'MANUAL')", id, name);
        return id;
    }

    private MvcResult hardDelete(long id) throws Exception {
        return mvc.perform(delete("/products/" + id).requestAttr("role", "ADMIN")).andReturn();
    }

    private boolean exists(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM products WHERE id = ?", Integer.class, id) == 1;
    }

    private boolean active(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT is_active FROM products WHERE id = ?", Boolean.class, id));
    }

    private void assertRefusedNotDeleted(long id, String tableLabelPart) throws Exception {
        MvcResult r = hardDelete(id);
        assertThat(r.getResponse().getStatus()).as("500 にならず 409 で断る").isEqualTo(409);
        String body = r.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(body).contains("削除できません").contains(tableLabelPart).contains("停止");
        assertThat(exists(id)).as("商品の行は残る").isTrue();
        assertThat(active(id)).as("黙って停用にしない（何も変えない）").isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM price_history WHERE product_id = ?", Integer.class, id))
                .as("価格履歴は残る").isEqualTo(1);
    }

    private void referencedBy(String label, Consumer<Long> insertReference, String expectedLabelPart) throws Exception {
        long id = product();
        insertReference.accept(id);
        assertRefusedNotDeleted(id, expectedLabelPart);
    }

    @Test
    @DisplayName("引用が無い商品は従来どおり真に消える（価格履歴は一緒に消える）")
    void noReferencesIsDeleted() throws Exception {
        long id = product();
        MvcResult r = hardDelete(id);
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        assertThat(r.getResponse().getContentAsString()).contains("\"outcome\":\"DELETED\"");
        assertThat(exists(id)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM price_history WHERE product_id = ?", Integer.class, id)).isZero();
    }

    @Test
    @DisplayName("官網価格センターに載っている商品 → 断る（V54）")
    void websitePriceCenterStatus() throws Exception {
        referencedBy("V54", id -> jdbc.update("INSERT INTO website_price_center_product_status(product_id, source_product_id, active, "
                + "order_requested_active, reason_code, image_status, admin_url) VALUES (?, 'src', true, false, 'active', 'ready', '/a')", id),
                "官網価格センター");
    }

    @Test
    @DisplayName("価格連動の基準になっている商品 → 断る（V55 base）")
    void priceRelationBase() throws Exception {
        referencedBy("V55b", id -> {
            long dep = product();
            jdbc.update("INSERT INTO product_price_relations(dependent_product_id, base_product_id, fixed_delta, "
                    + "updated_by_operator_id, updated_by_name) VALUES (?, ?, 5, ?, 't')", dep, id, operatorId);
        }, "価格連動");
    }

    @Test
    @DisplayName("価格連動で連動する側の商品 → 断る（V55 dependent）")
    void priceRelationDependent() throws Exception {
        referencedBy("V55d", id -> {
            long base = product();
            jdbc.update("INSERT INTO product_price_relations(dependent_product_id, base_product_id, fixed_delta, "
                    + "updated_by_operator_id, updated_by_name) VALUES (?, ?, 5, ?, 't')", id, base, operatorId);
        }, "価格連動");
    }

    @Test
    @DisplayName("価格連動の履歴だけが残っている商品 → 断る（V55 audit）")
    void priceRelationAudit() throws Exception {
        referencedBy("V55a", id -> jdbc.update("INSERT INTO product_price_relation_audit(dependent_product_id, action, "
                + "actor_operator_id, actor_name) VALUES (?, 'UPSERT', ?, 't')", id, operatorId), "価格連動の履歴");
    }

    @Test
    @DisplayName("競合マッピングに使われている商品 → 断る（V64）")
    void competitorMapping() throws Exception {
        referencedBy("V64", id -> jdbc.update("INSERT INTO competitor_product_mappings(competitor_code, competitor_product_name, "
                + "our_product_id) VALUES ('zz', '競合品', ?)", id), "競合");
    }

    @Test
    @DisplayName("税務材質の修正記録がある商品 → 断り、記録は残る（V87）")
    void taxMaterialAudit() throws Exception {
        long id = product();
        jdbc.update("INSERT INTO product_tax_material_audit(product_id, old_classification, new_classification, reason, actor_name) "
                + "VALUES (?, 'UNCLASSIFIED', 'COPPER_BASED', '試験', 't')", id);
        assertRefusedNotDeleted(id, "税務材質");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM product_tax_material_audit WHERE product_id = ?", Integer.class, id))
                .as("監査は残る").isEqualTo(1);
    }

    @Test
    @DisplayName("伝票の明細に出た商品（いちばん普通の業務）: 削除を断り、伝票明細は 1 行も動かない")
    void slipItemsKeepProductFromBeingDeleted() throws Exception {
        long id = product();
        long slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,operator_name,total_net_weight,total_amount,"
                + "tax_amount,slip_type,status,payment_method,version) VALUES (?,CURRENT_TIMESTAMP,'試験客','試験担当',10,1000,0,'PURCHASE','SAVED','CASH',0) RETURNING id",
                Long.class, 960000 + (int) (id % 30000));
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_id,product_name,net_weight,unit_price,amount) VALUES (?,1,?,'試験品目',10,100,1000)", slip, id);
        assertRefusedNotDeleted(id, "伝票");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_items WHERE product_id = ?", Integer.class, id))
                .as("伝票明細は残る").isEqualTo(1);
    }

    @Test
    @DisplayName("product_id が別の番号でも、品名（半角括弧も全角へ揃えて）が一致する伝票があれば断る（V38: VBA の明細は id が当てにならない）")
    void slipItemsMatchedByNameOnly() throws Exception {
        long id = product();
        String name = jdbc.queryForObject("SELECT name FROM products WHERE id = ?", String.class, id);
        jdbc.update("UPDATE products SET name = ? WHERE id = ?", name + "（A）", id);
        long slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,operator_name,total_net_weight,total_amount,"
                + "tax_amount,slip_type,status,payment_method,version) VALUES (?,CURRENT_TIMESTAMP,'試験客','試験担当',10,1000,0,'PURCHASE','VOID','CASH',0) RETURNING id",
                Long.class, 930000 + (int) (id % 30000));
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_id,product_name,net_weight,unit_price,amount) VALUES (?,1,?,?,10,100,1000)",
                slip, 987654321L, name + "(A)");
        assertRefusedNotDeleted(id, "伝票 1 件");
        assertThat(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/products/usage-counts"))
                .andReturn().getResponse().getContentAsString()).as("盤面の件数にも同じ口径で出る（作廃の伝票も数える）").contains("\"" + id + "\":1");
    }

    @Test
    @DisplayName("使ったことの無い品目は usage-counts に出ない（0 件の品目は入らない）")
    void unusedProductIsAbsentFromUsageCounts() throws Exception {
        long id = product();
        assertThat(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/products/usage-counts"))
                .andReturn().getResponse().getContentAsString()).doesNotContain("\"" + id + "\":");
    }

    @Test
    @DisplayName("外部キーの無い履歴（官網価格センターの操作記録）も引用として数える")
    void nonForeignKeyHistory() throws Exception {
        referencedBy("audit", id -> jdbc.update("INSERT INTO website_price_center_audit(product_id, action, outcome_code, "
                + "actor_operator_id, actor_login_code, actor_name) VALUES (?, 'X', 'OK', ?, 'zz', 't')", id, operatorId), "官網価格センター");
    }

    @Test
    @DisplayName("将来 products を参照する表が増えても、手書きの一覧に頼らず外部キーから見つけて止める")
    void futureTableIsFoundFromTheCatalog() throws Exception {
        jdbc.execute("CREATE TABLE IF NOT EXISTS zz_future_ref(id bigserial PRIMARY KEY, product_id bigint NOT NULL REFERENCES products(id))");
        try {
            long id = product();
            jdbc.update("INSERT INTO zz_future_ref(product_id) VALUES (?)", id);
            assertRefusedNotDeleted(id, "zz_future_ref");
        } finally {
            jdbc.execute("DROP TABLE IF EXISTS zz_future_ref");
        }
    }

    @Test
    @DisplayName("官網で公開済みの商品は従来どおり拒否（403）。何も変えない")
    void publishedProductStillRefused() throws Exception {
        long id = product();
        jdbc.update("INSERT INTO controlled_products(product_id) VALUES (?)", id);
        MvcResult r = hardDelete(id);
        assertThat(r.getResponse().getStatus()).isEqualTo(403);
        assertThat(exists(id)).isTrue();
        assertThat(active(id)).as("拒否のときは何も変えない").isTrue();
    }
}
