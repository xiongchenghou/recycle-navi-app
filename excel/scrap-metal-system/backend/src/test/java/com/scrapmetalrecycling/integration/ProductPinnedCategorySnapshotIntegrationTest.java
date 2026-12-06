package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CounterQuickVisitService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 本番: 主档 1 件の分類に「★お気に入り」が入り、明細のスナップショットへ漏れた（銅の判定と集計が外れる）。
 * ★ の箱は分類ではないので、明細にも銅の門にも主档の category_id の分類名を使う。実 DB。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=pinned-category-snapshot-test-only-secret",
})
@DisplayName("統合: ★ の箱の名前を分類として凍らせない（実 DB）")
class ProductPinnedCategorySnapshotIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("pinned_category").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private long product(String name, String category, Long categoryId) {
        return jdbc.queryForObject("INSERT INTO products(name, category, category_id, unit_price) "
                + "VALUES (?, ?, ?, 100) RETURNING id", Long.class, name, category, categoryId);
    }

    private long categoryId(String name) {
        return jdbc.queryForObject("INSERT INTO product_categories(name) VALUES (?) "
                + "ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id", Long.class, name);
    }

    private String snapshotOf(long productId, String productName, int plate) {
        Customer c = new Customer();
        c.setName("分類の控え " + plate);
        c.setPlateNo(String.valueOf(plate));
        customerMapper.insert(c);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductId(productId);
        item.setProductName(productName);
        item.setGrossWeight(new BigDecimal("10.0"));
        item.setUnitPrice(new BigDecimal("100"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("分類検証");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        SlipDTO slip = slipService.create(req);
        return jdbc.queryForObject("SELECT category FROM slip_items WHERE slip_id = ?", String.class, slip.getId());
    }

    @Test
    @DisplayName("★ の主档は category_id の分類名で凍らせる・無ければ空（★ を書かない）・普通の主档はそのまま")
    void snapshotNeverCarriesThePinnedGroup() {
        long copper = categoryId("銅類");
        assertThat(snapshotOf(product("合成★銅あり", "★お気に入り", copper), "合成★銅あり", 7101)).isEqualTo("銅類");
        assertThat(snapshotOf(product("合成★分類なし", "★お気に入り", null), "合成★分類なし", 7102)).isNull();
        assertThat(snapshotOf(product("合成普通", "鉄類", null), "合成普通", 7103)).isEqualTo("鉄類");
    }

    @Test
    @DisplayName("🔴 快速署名の銅の門も ★ に騙されない・真鍮・砲金は銅側")
    void quickSignGateReadsTheRealCategory() {
        CounterQuickVisitService gate = new CounterQuickVisitService(jdbc);
        long pinned = product("合成★門", "★お気に入り", categoryId("銅類"));
        long brass = product("合成真鍮", "真鍮・砲金", categoryId("真鍮・砲金"));
        long iron = product("合成鉄", "鉄類", null);
        assertThat(gate.assess(List.of(new CounterQuickVisitService.AssessmentLine(pinned, 100L))).theft()).isTrue();
        assertThat(gate.assess(List.of(new CounterQuickVisitService.AssessmentLine(brass, 100L))).theft()).isTrue();
        assertThat(gate.assess(List.of(new CounterQuickVisitService.AssessmentLine(iron, 100L))).theft()).isFalse();
    }
}
