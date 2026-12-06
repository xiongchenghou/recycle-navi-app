package com.scrapmetalrecycling.integration;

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
import org.springframework.test.web.servlet.MvcResult;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

/**
 * 商品管理「価格表」のまとめて保存（大王 2026-10-27・草稿 XxEAFyLwKjwamDkekdNYAV・裁定 155〔仮番〕）。実 PostgreSQL。
 * 🔴 ADMIN だけ（大王 2026-10-28「价格表整张只有管理员能改」）。
 * 🔴 他の人が先に変えた格は後端で止める（前端だけで比べない）—— その格は書かず、他の格は保存する。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=product-price-grid-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
})
@AutoConfigureMockMvc
@DisplayName("統合: 価格表のまとめて保存（衝突は書かない・連動の買値は断る・履歴）")
class ProductPriceGridIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("product_price_grid").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;

    private long product(String price) {
        String code = "zz-" + UUID.randomUUID();
        return jdbc.queryForObject("INSERT INTO products(name, unit_price, canonical_code) VALUES (?, " + price + ", ?) RETURNING id",
                Long.class, "価格表試験" + code.substring(3, 11), code);
    }

    private MvcResult grid(String cellsJson) throws Exception {
        return gridAs("ADMIN", cellsJson);
    }

    private MvcResult gridAs(String role, String cellsJson) throws Exception {
        var req = put("/products/price-grid").contentType(MediaType.APPLICATION_JSON)
                .content("{\"cells\":[" + cellsJson + "]}");
        if (role != null) req = req.requestAttr("role", role);
        return mvc.perform(req).andReturn();
    }

    private static String cell(long id, String field, String expected, String value) {
        return "{\"productId\":" + id + ",\"field\":\"" + field + "\",\"expected\":" + expected + ",\"value\":" + value + "}";
    }

    private BigDecimal col(long id, String column) {
        return jdbc.queryForObject("SELECT " + column + " FROM products WHERE id = ?", BigDecimal.class, id);
    }

    @Test
    @DisplayName("価格表は ADMIN だけ（大王 10-28）：操作員・役割なしは 403 で何も書かない。単品の PUT /{id} は従来どおり誰でも")
    void adminOnly() throws Exception {
        long a = product("100");
        assertThat(gridAs("OPERATOR", cell(a, "BUY", "100", "110")).getResponse().getStatus()).isEqualTo(403);
        assertThat(gridAs(null, cell(a, "BUY", "100", "111")).getResponse().getStatus()).isEqualTo(403);
        assertThat(col(a, "unit_price")).isEqualByComparingTo("100");
        assertThat(gridAs("ADMIN", cell(a, "BUY", "100", "112")).getResponse().getStatus()).isEqualTo(200);
        assertThat(col(a, "unit_price")).isEqualByComparingTo("112");
        MvcResult single = mvc.perform(put("/products/" + a).contentType(MediaType.APPLICATION_JSON)
                .requestAttr("role", "OPERATOR").content("{\"unitPrice\":113}")).andReturn();
        assertThat(single.getResponse().getStatus()).isEqualTo(200);
        assertThat(col(a, "unit_price")).isEqualByComparingTo("113");
    }

    @Test
    @DisplayName("買値と売値をまとめて保存：書けた件数を返し、買値は MANUAL・売値は SALE_PRICE の履歴が残る")
    void savesBuyAndSale() throws Exception {
        long a = product("100");
        long b = product("200");
        MvcResult r = grid(cell(a, "BUY", "100", "110") + "," + cell(a, "SALE", "null", "130")
                + "," + cell(b, "BUY", "200", "190"));
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        assertThat(r.getResponse().getContentAsString()).contains("\"saved\":3").contains("\"conflicts\":[]");
        assertThat(col(a, "unit_price")).isEqualByComparingTo("110");
        assertThat(col(a, "sale_price")).isEqualByComparingTo("130");
        assertThat(col(b, "unit_price")).isEqualByComparingTo("190");
        assertThat(jdbc.queryForList("SELECT change_type FROM price_history WHERE product_id = ? ORDER BY id", String.class, a))
                .containsExactlyInAnyOrder("MANUAL", "SALE_PRICE");
        assertThat(jdbc.queryForList("SELECT change_source FROM price_history WHERE product_id IN (?, ?)", String.class, a, b))
                .as("価格表から出た改価は買値も売値も GRID（調価履歴の「方式」・2026-11-20）").containsExactly("GRID", "GRID", "GRID");
    }

    @Test
    @DisplayName("🔴 比べる前に行をロックする（FOR UPDATE）：別の取引が同じ商品を握っている間に保存が来たら、その確定を待ってから比べ、上書きせず衝突で返す（A 審査 10-27）")
    void comparesUnderRowLock() throws Exception {
        long a = product("100");
        try (Connection other = dataSource.getConnection()) {
            other.setAutoCommit(false);
            try (var st = other.prepareStatement("SELECT id FROM products WHERE id = ? FOR UPDATE")) {
                st.setLong(1, a);
                st.executeQuery();
            }
            CompletableFuture<MvcResult> saving = CompletableFuture.supplyAsync(() -> {
                try { return grid(cell(a, "BUY", "100", "120")); } catch (Exception e) { throw new IllegalStateException(e); }
            });
            Thread.sleep(800);
            assertThat(saving).as("ロック中は待つ").isNotDone();
            try (var st = other.prepareStatement("UPDATE products SET unit_price = 105 WHERE id = ?")) {
                st.setLong(1, a);
                st.executeUpdate();
            }
            other.commit();
            MvcResult r = saving.get(20, TimeUnit.SECONDS);
            assertThat(r.getResponse().getStatus()).isEqualTo(200);
            // ロックせずに比べると、開表時の 100 と一致したまま UPDATE が待ち、確定後に 120 で上書きする（失われた更新）
            assertThat(r.getResponse().getContentAsString(StandardCharsets.UTF_8)).contains("\"saved\":0").contains("\"current\":105");
            assertThat(col(a, "unit_price")).as("先に確定した値を上書きしない").isEqualByComparingTo("105");
        }
    }

    @Test
    @DisplayName("開表の後に他の人が変えた格は書かずに衝突で返す（いまの値・誰が）。他の格はそのまま保存する")
    void conflictCellIsNotOverwritten() throws Exception {
        long a = product("100");
        long b = product("200");
        // 開表（a=100）の後に別の人が単品の保存で 105 へ
        mvc.perform(put("/products/" + a).contentType(MediaType.APPLICATION_JSON).content("{\"unitPrice\":105}")).andReturn();
        assertThat(col(a, "unit_price")).isEqualByComparingTo("105");

        MvcResult r = grid(cell(a, "BUY", "100", "120") + "," + cell(b, "BUY", "200", "210"));
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        String body = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(body).contains("\"saved\":1").contains("\"productId\":" + a).contains("\"current\":105");
        assertThat(col(a, "unit_price")).as("先に入った値を上書きしない").isEqualByComparingTo("105");
        assertThat(col(b, "unit_price")).as("他の格は保存する").isEqualByComparingTo("210");
    }

    @Test
    @DisplayName("売値を空で送ると未設定へ戻す。開表時に未設定だった売値へ他の人が値を入れていれば衝突")
    void saleClearAndSaleConflict() throws Exception {
        long a = product("100");
        jdbc.update("UPDATE products SET sale_price = 150 WHERE id = ?", a);
        assertThat(grid(cell(a, "SALE", "150", "null")).getResponse().getStatus()).isEqualTo(200);
        assertThat(col(a, "sale_price")).isNull();

        long b = product("100");
        jdbc.update("UPDATE products SET sale_price = 99 WHERE id = ?", b);
        String body = grid(cell(b, "SALE", "null", "120")).getResponse().getContentAsString();
        assertThat(body).contains("\"saved\":0").contains("\"field\":\"SALE\"");
        assertThat(col(b, "sale_price")).isEqualByComparingTo("99");
    }

    @Test
    @DisplayName("連動している商品の買値・負の値・小数 3 桁・同じ格の 2 重は 400 で断り、何も書かない")
    void rejectsInvalid() throws Exception {
        long base = product("300");
        long dep = product("250");
        long other = product("100");
        Long operatorId = jdbc.queryForObject("SELECT id FROM operators ORDER BY id LIMIT 1", Long.class);
        jdbc.update("INSERT INTO product_price_relations(dependent_product_id, base_product_id, fixed_delta, updated_by_operator_id, updated_by_name) "
                + "VALUES (?, ?, -50, ?, 'test')", dep, base, operatorId);

        assertThat(grid(cell(other, "BUY", "100", "111") + "," + cell(dep, "BUY", "250", "260"))
                .getResponse().getStatus()).isEqualTo(400);
        assertThat(col(other, "unit_price")).as("1 件でも断られたら全部書かない").isEqualByComparingTo("100");
        assertThat(grid(cell(other, "BUY", "100", "-1")).getResponse().getStatus()).isEqualTo(400);
        assertThat(grid(cell(other, "BUY", "100", "1.234")).getResponse().getStatus()).isEqualTo(400);
        assertThat(grid(cell(other, "BUY", "100", "101") + "," + cell(other, "BUY", "100", "102"))
                .getResponse().getStatus()).isEqualTo(400);
        assertThat(grid("").getResponse().getStatus()).isEqualTo(400);
        assertThat(col(other, "unit_price")).isEqualByComparingTo("100");

        // 基準を価格表で動かすと連動先も追従する（単品の保存と同じ道）
        assertThat(grid(cell(base, "BUY", "300", "320")).getResponse().getStatus()).isEqualTo(200);
        assertThat(col(dep, "unit_price")).isEqualByComparingTo("270");
    }
}
