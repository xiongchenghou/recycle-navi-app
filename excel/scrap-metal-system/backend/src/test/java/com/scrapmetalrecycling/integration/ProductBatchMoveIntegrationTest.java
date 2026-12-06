package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.ProductService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PUT /products/batch-move（商品選択で品目を別の大分類へ移す・大王 2026-10-10 D v6）。実 PostgreSQL。
 *
 * <p>🔴 全か無か: 途中で失敗したら先に動かした分も戻る。🔴 移動先の分類が実在しなければ 400 で、1 件も動かない
 * （以前は名前だけ書いて category_id を null に倒していた）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=product-batch-move-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
})
@AutoConfigureMockMvc
@DisplayName("統合: 商品の一括分類移動は全か無か・存在しない分類は 400（実 DB）")
class ProductBatchMoveIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("product_batch_move").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ProductService productService;

    private long category(String name) {
        return jdbc.queryForObject("INSERT INTO product_categories(name) VALUES (?) RETURNING id", Long.class, name + UUID.randomUUID().toString().substring(0, 6));
    }

    private String categoryName(long id) {
        return jdbc.queryForObject("SELECT name FROM product_categories WHERE id = ?", String.class, id);
    }

    private long product(String cat, long catId) {
        return product("試験品目", cat, catId);
    }

    private long product(String namePrefix, String cat, long catId) {
        String code = "zz-" + UUID.randomUUID();
        return jdbc.queryForObject(
                "INSERT INTO products(name, unit_price, canonical_code, category, category_id) VALUES (?, 100, ?, ?, ?) RETURNING id",
                Long.class, namePrefix + code.substring(3, 11), code, cat, catId);
    }

    private String categoryOf(long productId) {
        return jdbc.queryForObject("SELECT category FROM products WHERE id = ?", String.class, productId);
    }

    @Test
    @DisplayName("🔴 2 件目の痕跡書き込みが失敗すると、1 件目の移動も戻る（全か無か）")
    void midBatchFailureRollsEverythingBack() {
        long from = category("元");
        long to = category("先");
        String fromName = categoryName(from);
        String toName = categoryName(to);
        long a = product(fromName, from);
        long b = product("失敗させる品目", fromName, from);
        // 2 件目（名前に「失敗させる」を含む）の痕跡 INSERT だけが DB 側で失敗する罠
        jdbc.execute("CREATE OR REPLACE FUNCTION zz_fail_history() RETURNS trigger AS $$ BEGIN "
                + "IF NEW.product_name LIKE '%失敗させる%' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql");
        jdbc.execute("DROP TRIGGER IF EXISTS zz_fail_history_trg ON price_history");
        jdbc.execute("CREATE TRIGGER zz_fail_history_trg BEFORE INSERT ON price_history FOR EACH ROW EXECUTE FUNCTION zz_fail_history()");
        try {
            assertThatThrownBy(() -> productService.batchMoveCategory(List.of(a, b), toName, to, "試験"))
                    .isInstanceOf(RuntimeException.class);
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS zz_fail_history_trg ON price_history");
        }

        assertThat(categoryOf(a)).as("1 件目も元のまま").isEqualTo(fromName);
        assertThat(categoryOf(b)).isEqualTo(fromName);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM price_history WHERE product_id IN (?, ?) AND change_type = 'CATEGORY'", Integer.class, a, b))
                .as("痕跡も 1 行も残らない").isZero();
    }

    @Test
    @DisplayName("🔴 存在しない移動先は HTTP 400 で、1 件も動かない（category_id を null にしない）")
    void unknownTargetIs400AndNothingMoves() throws Exception {
        long from = category("元");
        String fromName = categoryName(from);
        long a = product(fromName, from);

        mvc.perform(put("/products/batch-move").requestAttr("role", "ADMIN").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"productIds\":[" + a + "],\"targetCategory\":\"存在しない類\",\"targetCategoryId\":999999}"))
                .andExpect(status().isBadRequest());

        assertThat(categoryOf(a)).isEqualTo(fromName);
        assertThat(jdbc.queryForObject("SELECT category_id FROM products WHERE id = ?", Long.class, a)).isEqualTo(from);
    }

    @Test
    @DisplayName("実在する移動先へは移り、category と category_id が両方入り、痕跡（CATEGORY）が 1 件ごとに残る")
    void realTargetMovesAndLeavesTrace() throws Exception {
        long from = category("元");
        long to = category("先");
        String toName = categoryName(to);
        long a = product(categoryName(from), from);

        mvc.perform(put("/products/batch-move").requestAttr("role", "OPERATOR").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"productIds\":[" + a + "],\"targetCategory\":\"" + toName + "\",\"targetCategoryId\":" + to + "}"))
                .andExpect(status().isOk());

        assertThat(categoryOf(a)).isEqualTo(toName);
        assertThat(jdbc.queryForObject("SELECT category_id FROM products WHERE id = ?", Long.class, a)).isEqualTo(to);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM price_history WHERE product_id = ? AND change_type = 'CATEGORY'", Integer.class, a)).isEqualTo(1);
    }
}
