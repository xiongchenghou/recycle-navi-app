package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 品目マスタに無い売りの行（手打ちの品名）を含む販売伝票でも在庫出荷が作られる（実 PostgreSQL）。
 *
 * <p>2026-10-22 本番 No.101780: 09-07 以降 SALE の手打ち品名は品目を作らない（product_id NULL）のに、
 * 出荷明細の product_id が NOT NULL のままで、出荷の作成だけが savepoint ごと黙って失敗していた
 * （9-25〜10-22 に 11 枚）。大王 2026-10-22 問答卡「照记出货，不扣库存」:
 * 出荷明細には品名・重量・金額のまま載せ、どの品目の在庫も減らさない。
 * モックの単体テストでは NOT NULL 制約を踏めないので実 DB で流す。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=sale-outbound-unmastered-test-only-secret-do-not-use",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
        "app.id-document.scan-jobs.sweep.enabled=false",
        "app.id-document.ocr.enabled=false",
})
@DisplayName("統合: 品目マスタに無い売りの行でも出荷は作る・在庫は減らさない")
class SaleOutboundUnmasteredIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("sale_outbound_unmastered")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired ProductMapper productMapper;
    @Autowired JdbcTemplate jdbc;

    @Test
    @DisplayName("手打ちの品名だけの販売伝票: 出荷 1 件・明細は品名/重量/金額のまま・在庫トランザクション 0・画面への警告なし")
    void unmasteredOnlySaleCreatesShipmentWithoutInventory() {
        String freeName = "手打ち品名・出荷検証A";
        SlipDTO created = slipService.create(saleRequest("9301", item(freeName, "120.0", "500")));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM products WHERE name=?", Integer.class, freeName))
                .as("前提: SALE の手打ち品名は品目を作らない（09-07）").isZero();
        assertThat(jdbc.queryForObject("SELECT product_id FROM slip_items WHERE slip_id=?", Long.class, created.getId()))
                .as("前提: 明細の product_id は NULL").isNull();

        List<Map<String, Object>> shipments = jdbc.queryForList(
                "SELECT id, shipment_no FROM outbound_shipments WHERE slip_id=?", created.getId());
        assertThat(shipments).as("出荷は 1 件作られる（以前は savepoint ごと消えて 0 件）").hasSize(1);
        Long shipmentId = ((Number) shipments.get(0).get("id")).longValue();

        Map<String, Object> line = jdbc.queryForMap(
                "SELECT product_id, product_name, weight, amount FROM outbound_shipment_items WHERE shipment_id=?", shipmentId);
        assertThat(line.get("product_id")).isNull();
        assertThat(line.get("product_name")).isEqualTo(freeName);
        assertThat((BigDecimal) line.get("weight")).isEqualByComparingTo("120.0");
        assertThat((BigDecimal) line.get("amount")).isEqualByComparingTo(created.getItems().get(0).getAmount());

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM inventory_transactions WHERE outbound_shipment_id=?", Integer.class, shipmentId))
                .as("どの品目の在庫も減らさない").isZero();
        assertThat(created.getOutboundWarning()).as("成功したので警告は載らない").isNull();
    }

    @Test
    @DisplayName("品目の有る行と無い行が混ざる販売伝票: 出荷明細は 2 行、在庫は品目の有る行だけ減る。修正しても同じ形に作り直る")
    void mixedSaleDeductsOnlyMasteredLineAndSurvivesUpdate() {
        Product copper = new Product();
        copper.setName("出荷検証・銅");
        copper.setUnitPrice(new BigDecimal("900"));
        copper.setDustRate(BigDecimal.ZERO);
        copper.setUnit("kg");
        copper.setCategory("銅類");
        copper.setIsActive(true);
        productMapper.insert(copper);

        CreateSlipRequest req = saleRequest("9302",
                item(copper.getName(), "50.0", "1000"),
                item("手打ち品名・出荷検証B", "30.0", "200"));
        SlipDTO created = slipService.create(req);
        assertShipmentShape(created.getId(), copper.getId(), new BigDecimal("50.0"));
        assertThat(created.getOutboundWarning()).isNull();

        // 修正（refreshOutboundFromSaleSlip）でも作り直せる —— 以前は削除と再作成が一緒に巻き戻り、
        // 出荷が無いまま修正だけが通っていた
        req.getItems().get(0).setGrossWeight(new BigDecimal("60.0"));
        req.setVersion(created.getVersion());
        SlipDTO updated = slipService.update(created.getId(), req);
        assertShipmentShape(created.getId(), copper.getId(), new BigDecimal("60.0"));
        assertThat(updated.getOutboundWarning()).isNull();
    }

    private void assertShipmentShape(Long slipId, Long productId, BigDecimal masteredWeight) {
        Long shipmentId = jdbc.queryForObject("SELECT id FROM outbound_shipments WHERE slip_id=?", Long.class, slipId);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM outbound_shipment_items WHERE shipment_id=?", Integer.class, shipmentId))
                .as("出荷明細は伝票の 2 行とも載る").isEqualTo(2);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM outbound_shipment_items WHERE shipment_id=? AND product_id IS NULL", Integer.class, shipmentId))
                .isEqualTo(1);
        List<Map<String, Object>> tx = jdbc.queryForList(
                "SELECT product_id, weight, transaction_type FROM inventory_transactions WHERE outbound_shipment_id=?", shipmentId);
        assertThat(tx).as("在庫を減らすのは品目の有る 1 行だけ").hasSize(1);
        assertThat(((Number) tx.get(0).get("product_id")).longValue()).isEqualTo(productId);
        assertThat((BigDecimal) tx.get(0).get("weight")).isEqualByComparingTo(masteredWeight);
        assertThat(tx.get(0).get("transaction_type")).isEqualTo("OUTBOUND");
    }

    private static CreateSlipRequest.CreateSlipItemRequest item(String name, String gross, String price) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName(name);
        item.setGrossWeight(new BigDecimal(gross));
        item.setUnitPrice(new BigDecimal(price));
        return item;
    }

    private CreateSlipRequest saleRequest(String plateNo, CreateSlipRequest.CreateSlipItemRequest... items) {
        Customer customer = new Customer();
        customer.setName("出荷検証の買い手" + plateNo);
        customer.setPlateNo(plateNo);
        customerMapper.insert(customer);

        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(customer.getId());
        req.setCustomerName(customer.getName());
        req.setPlateNo(customer.getPlateNo());
        req.setOperatorName("出荷検証操作員");
        req.setSlipType("SALE");
        req.setPaymentMethod("CASH");
        req.setSkipNotification(true);
        req.setItems(new java.util.ArrayList<>(List.of(items)));
        return req;
    }
}
