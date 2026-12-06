package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CustomerService;
import java.util.UUID;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.util.JstBusinessDate;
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
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 候補一覧の hasSales（実際の販売記録で決まる売り先）を実 DB で。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 客の hasSales（実 DB）")
class CustomerHasSalesIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired CustomerService customerService;
    @Autowired JdbcTemplate jdbc;

    private Customer customer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 単価 {@code unitPrice} × 10kg の 1 行（金額＝unitPrice×10）。既定は仕入 */
    private CreateSlipRequest request(Customer c, long unitPrice, UUID key, UUID origin, String type) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("拆単テスト銅");
        item.setGrossWeight(new BigDecimal("10"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(BigDecimal.valueOf(unitPrice));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now(JstBusinessDate.ZONE).toString());
        req.setCustomerId(c == null ? null : c.getId());
        req.setCustomerName(c == null ? "散客" : c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType(type);
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return req;
    }
    private CreateSlipRequest purchase(Customer c, long unitPrice, UUID key) { return request(c, unitPrice, key, null, "PURCHASE"); }

    private boolean hasSales(Customer c) {
        return customerService.searchByNamePaged(c.getName(), 0, 5).stream()
                .filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow().getHasSales();
    }

    @Test
    @DisplayName("売り先フラグが無くても、作廃でない販売伝票があれば hasSales（リバー（株）型の常連）")
    void salesSlipMakesHasSalesTrueEvenWithoutTheFlag() {
        Customer c = customer("売り実績リバー");
        assertThat(c.getIsSalesPartner()).isNotEqualTo(true);
        assertThat(hasSales(c)).isFalse();
        slipService.create(request(c, 100, null, null, "PURCHASE"));
        assertThat(hasSales(c)).as("仕入だけでは売り先にならない").isFalse();
        SlipDTO sale = slipService.create(request(c, 100, null, null, "SALE"));
        assertThat(hasSales(c)).isTrue();
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", sale.getId());
        // 販売伝票は出荷を派生する。本物の作廃は出荷も作廃するので、ここでも同じにする
        jdbc.update("UPDATE shipments SET status = 'voided' WHERE slip_id = ?", sale.getId());
        assertThat(hasSales(c)).as("作廃した販売は数えない").isFalse();
    }

    @Test
    @DisplayName("販売伝票が無くても、作廃でない出荷（売掛の元）があれば hasSales（出荷は伝票を経ずに建つ）")
    void shipmentAloneMakesHasSalesTrue() {
        Customer c = customer("出荷だけ客");
        assertThat(hasSales(c)).isFalse();
        jdbc.update("INSERT INTO shipments (shipment_no, shipment_date, customer_id, customer_name, status) "
                + "VALUES (?, now(), ?, ?, 'awaiting_payment')", "SH-HS-1", c.getId(), c.getName());
        assertThat(hasSales(c)).isTrue();
        jdbc.update("UPDATE shipments SET status = 'voided' WHERE shipment_no = 'SH-HS-1'");
        assertThat(hasSales(c)).as("作廃した出荷は数えない").isFalse();
    }
}
