package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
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

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 顧客の既定と注文の明示選択を混同しない。実サービスで保存し、PGから読み直す。 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production")
class PurchaseDefaultCashPostgresIntegrationTest {
    @Container
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("purchase_default_cash_test")
            .withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slips;
    @Autowired JdbcTemplate jdbc;
    private long customerId;

    @BeforeEach
    void monthlyCustomer() {
        customerId = jdbc.queryForObject("""
                INSERT INTO customers(name,default_payment_method,is_sales_partner)
                VALUES ('支払既定試験の法人','MONTHLY',FALSE) RETURNING id
                """, Long.class);
    }

    private CreateSlipRequest request(String paymentMethod) {
        return CreateSlipRequest.builder()
                .customerId(customerId).customerName("支払既定試験の法人")
                .operatorName("支払既定試験者").plateNo("0")
                .slipType("PURCHASE").paymentMethod(paymentMethod).skipNotification(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productName("支払既定試験の鉄").grossWeight(new BigDecimal("100"))
                        .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO)
                        .weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("30"))
                        .build()))
                .build();
    }

    private String storedMethod(long id) {
        return jdbc.queryForObject("SELECT payment_method FROM slips WHERE id=?", String.class, id);
    }

    private String customerDefault() {
        return jdbc.queryForObject("SELECT default_payment_method FROM customers WHERE id=?",
                String.class, customerId);
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = " ")
    @DisplayName("仕入の無指定は法人既定が月結でも現金・顧客マスタは不変")
    void omittedMethodDefaultsToCash(String omitted) {
        assertThat(customerDefault()).isEqualTo("MONTHLY");
        SlipDTO created = slips.create(request(omitted));
        assertThat(storedMethod(created.getId())).isEqualTo("CASH");
        assertThat(created.getPaymentMethod()).isEqualTo("CASH");
        assertThat(customerDefault()).isEqualTo("MONTHLY");
    }

    @Test
    @DisplayName("仕入の無指定は顧客既定の振込も引き継がない")
    void transferDefaultIsNotAnOrderChoice() {
        jdbc.update("UPDATE customers SET default_payment_method='TRANSFER' WHERE id=?", customerId);
        assertThat(customerDefault()).isEqualTo("TRANSFER");
        SlipDTO created = slips.create(request(null));
        assertThat(storedMethod(created.getId())).isEqualTo("CASH");
        assertThat(customerDefault()).isEqualTo("TRANSFER");
    }

    @ParameterizedTest
    @ValueSource(strings = {"CASH", "MONTHLY", "TRANSFER", "PAY_LATER"})
    @DisplayName("仕入の明示四方式を保存し、既定現金で上書きしない")
    void explicitMethodPersists(String chosen) {
        SlipDTO created = slips.create(request(chosen));
        assertThat(storedMethod(created.getId())).isEqualTo(chosen);
        assertThat(created.getPaymentMethod()).isEqualTo(chosen);
        assertThat(customerDefault()).isEqualTo("MONTHLY");
        if ("PAY_LATER".equals(chosen)) {
            assertThat(jdbc.queryForObject(
                    "SELECT status FROM purchase_payables WHERE slip_id=?", String.class, created.getId()))
                    .isEqualTo("UNPAID");
        }
    }

    @Test
    @DisplayName("更新の無指定は既存月結を維持し、作成既定や顧客既定を採らない")
    void updateWithoutMethodKeepsExistingMonthly() {
        SlipDTO created = slips.create(request("MONTHLY"));
        jdbc.update("UPDATE customers SET default_payment_method='TRANSFER' WHERE id=?", customerId);
        CreateSlipRequest edit = request(null);
        edit.setVersion(created.getVersion());
        SlipDTO updated = slips.update(created.getId(), edit);
        assertThat(storedMethod(created.getId())).isEqualTo("MONTHLY");
        assertThat(updated.getPaymentMethod()).isEqualTo("MONTHLY");
        assertThat(customerDefault()).isEqualTo("TRANSFER");
    }

    @Test
    @DisplayName("不正支払方法は拒否し、伝票・明細・買掛金を書かない")
    void invalidMethodHasNoWrites() {
        List<Long> before = businessCounts();
        assertThatThrownBy(() -> slips.create(request("CHECK")))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("paymentMethod");
        assertThat(businessCounts()).isEqualTo(before);
        assertThat(customerDefault()).isEqualTo("MONTHLY");
    }

    private List<Long> businessCounts() {
        return List.of(jdbc.queryForObject("SELECT count(*) FROM slips", Long.class),
                jdbc.queryForObject("SELECT count(*) FROM slip_items", Long.class),
                jdbc.queryForObject("SELECT count(*) FROM purchase_payables", Long.class));
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"MONTHLY", "TRANSFER"})
    @DisplayName("販売の既存CASH口径は仕入修正でも変わらない")
    void saleRetainsExistingCashSemantics(String method) {
        CreateSlipRequest sale = request(method);
        sale.setSlipType("SALE");
        SlipDTO created = slips.create(sale);
        assertThat(storedMethod(created.getId())).isEqualTo("CASH");
        assertThat(created.getSlipType()).isEqualTo("SALE");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payables WHERE slip_id=?",
                Long.class, created.getId())).isZero();
    }
}
