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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

/**
 * 商品の売値（税抜・V170・大王 2026-10-22「买卖两套价格」）。実 PostgreSQL。
 * 設定・変更・未設定へ戻すが効き、履歴は残るが価格変動パネル（買値の値動き）には混ざらない。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=product-sale-price-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
})
@AutoConfigureMockMvc
@DisplayName("統合: 商品の売値（設定・変更・未設定へ戻す・履歴）")
class ProductSalePriceIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("product_sale_price").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;

    private long product() {
        String code = "zz-" + UUID.randomUUID();
        return jdbc.queryForObject("INSERT INTO products(name, unit_price, canonical_code) VALUES (?, 100, ?) RETURNING id",
                Long.class, "売値試験" + code.substring(3, 11), code);
    }

    private MvcResult putJson(long id, String json) throws Exception {
        return mvc.perform(put("/products/" + id).contentType(MediaType.APPLICATION_JSON).content(json)).andReturn();
    }

    private BigDecimal salePrice(long id) {
        return jdbc.queryForObject("SELECT sale_price FROM products WHERE id = ?", BigDecimal.class, id);
    }

    @Test
    @DisplayName("設定 → 変更 → 未設定へ戻す。買値は動かず、履歴は 3 行・価格変動パネルには出ない")
    void setChangeClear() throws Exception {
        long id = product();
        assertThat(salePrice(id)).as("既定は未設定").isNull();

        MvcResult r = putJson(id, "{\"salePrice\":120}");
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        assertThat(r.getResponse().getContentAsString()).contains("\"salePrice\":120");
        assertThat(salePrice(id)).isEqualByComparingTo("120");

        assertThat(putJson(id, "{\"salePrice\":130.5}").getResponse().getStatus()).isEqualTo(200);
        assertThat(putJson(id, "{\"unitPrice\":100}").getResponse().getStatus()).as("null は変更なし").isEqualTo(200);
        assertThat(salePrice(id)).isEqualByComparingTo("130.5");

        assertThat(putJson(id, "{\"clearSalePrice\":true}").getResponse().getStatus()).isEqualTo(200);
        assertThat(salePrice(id)).as("updateById が null を落としても未設定へ戻る").isNull();
        assertThat(jdbc.queryForObject("SELECT unit_price FROM products WHERE id = ?", BigDecimal.class, id))
                .as("買値は動かない").isEqualByComparingTo("100");

        assertThat(jdbc.queryForList("SELECT change_reason FROM price_history WHERE product_id = ? AND change_type = 'SALE_PRICE' ORDER BY id",
                String.class, id)).containsExactly("売値: 未設定 → ¥120", "売値: ¥120 → ¥130.5", "売値: ¥130.5 → 未設定");
        // 売値の調価履歴（2026-11-20）: 旧→新を数値でも持つ。未設定は null
        assertThat(jdbc.queryForList("SELECT old_sale_price, new_sale_price FROM price_history "
                        + "WHERE product_id = ? AND change_type = 'SALE_PRICE' ORDER BY id", id))
                .extracting(m -> m.get("old_sale_price") == null ? "未設定" : ((BigDecimal) m.get("old_sale_price")).stripTrailingZeros().toPlainString(),
                        m -> m.get("new_sale_price") == null ? "未設定" : ((BigDecimal) m.get("new_sale_price")).stripTrailingZeros().toPlainString())
                .containsExactly(org.assertj.core.groups.Tuple.tuple("未設定", "120"),
                        org.assertj.core.groups.Tuple.tuple("120", "130.5"),
                        org.assertj.core.groups.Tuple.tuple("130.5", "未設定"));

        String recent = mvc.perform(get("/products/price-history/recent")).andReturn().getResponse()
                .getContentAsString(StandardCharsets.UTF_8);
        assertThat(recent).as("買値の値動きの一覧には混ざらない").doesNotContain("SALE_PRICE");
        String audit = mvc.perform(get("/products/change-history/recent")).andReturn().getResponse()
                .getContentAsString(StandardCharsets.UTF_8);
        assertThat(audit).as("変更の監査には出る").contains("SALE_PRICE");
    }

    @Test
    @DisplayName("同じ保存で買値と売値が両方動くと 2 行：MANUAL は買値の旧→新・SALE_PRICE は売値の旧→新（買値の列は新しい買値のまま）")
    void buyAndSaleInOneSaveWriteTwoRows() throws Exception {
        long id = product();
        assertThat(putJson(id, "{\"salePrice\":120}").getResponse().getStatus()).isEqualTo(200);
        assertThat(putJson(id, "{\"unitPrice\":110,\"salePrice\":125}").getResponse().getStatus()).isEqualTo(200);

        var rows = jdbc.queryForList("SELECT change_type, old_price, new_price, old_sale_price, new_sale_price FROM price_history "
                + "WHERE product_id = ? AND change_type IN ('MANUAL','SALE_PRICE') ORDER BY id", id);
        assertThat(rows).extracting(m -> m.get("change_type")).containsExactly("SALE_PRICE", "MANUAL", "SALE_PRICE");
        var manual = rows.get(1);
        assertThat((BigDecimal) manual.get("old_price")).isEqualByComparingTo("100");
        assertThat((BigDecimal) manual.get("new_price")).isEqualByComparingTo("110");
        assertThat(manual.get("old_sale_price")).as("買値の行に売値は入れない").isNull();
        assertThat(manual.get("new_sale_price")).isNull();
        var sale = rows.get(2);
        assertThat((BigDecimal) sale.get("old_sale_price")).isEqualByComparingTo("120");
        assertThat((BigDecimal) sale.get("new_sale_price")).isEqualByComparingTo("125");
        assertThat((BigDecimal) sale.get("old_price")).as("売値の行の買値は動いていない（＝新しい買値）").isEqualByComparingTo(sale.get("new_price").toString());
    }

    @Test
    @DisplayName("どこで直したか（change_source）：画面の値は大文字で残り、売値の行にも同じ値。知らない値は保存を止めず空で残す")
    void changeSourceIsRecordedAndUnknownValuesNeverBlockTheSave() throws Exception {
        long id = product();
        assertThat(putJson(id, "{\"unitPrice\":110,\"salePrice\":125,\"changeSource\":\"board\"}").getResponse().getStatus()).isEqualTo(200);
        assertThat(putJson(id, "{\"unitPrice\":111,\"changeSource\":\"SELECTOR\"}").getResponse().getStatus()).isEqualTo(200);
        assertThat(putJson(id, "{\"unitPrice\":110,\"changeSource\":\"UNDO\"}").getResponse().getStatus()).isEqualTo(200);
        assertThat(putJson(id, "{\"unitPrice\":112,\"changeSource\":\"DROP TABLE\"}").getResponse().getStatus())
                .as("知らない値でも保存は通す（宁可记错也不能挡营业）").isEqualTo(200);
        assertThat(putJson(id, "{\"unitPrice\":113}").getResponse().getStatus()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT unit_price FROM products WHERE id = ?", BigDecimal.class, id)).isEqualByComparingTo("113");

        var rows = jdbc.queryForList("SELECT change_type, change_source FROM price_history WHERE product_id = ? ORDER BY id", id);
        assertThat(rows).extracting(m -> m.get("change_type") + ":" + m.get("change_source"))
                .containsExactly("MANUAL:BOARD", "SALE_PRICE:BOARD", "MANUAL:SELECTOR", "MANUAL:UNDO", "MANUAL:null", "MANUAL:null");
        assertThat(mvc.perform(get("/products/" + id + "/price-history")).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8))
                .as("読み口でも返る").contains("\"changeSource\":\"BOARD\"");
    }

    @Test
    @DisplayName("負の売値・設定と取消の同時指定は 400 で断り、何も変えない")
    void rejectsInvalid() throws Exception {
        long id = product();
        assertThat(putJson(id, "{\"salePrice\":-1}").getResponse().getStatus()).isEqualTo(400);
        assertThat(putJson(id, "{\"salePrice\":5,\"clearSalePrice\":true}").getResponse().getStatus()).isEqualTo(400);
        assertThat(salePrice(id)).isNull();
    }
}
