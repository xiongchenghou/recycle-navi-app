package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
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

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.mapper.SlipMapper;
import java.time.LocalDateTime;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 後日払い（裁定 82）の紙と支払区分で、変異を入れても緑のままだった所（11-18 注文線の変異 m24）。
 * 取り消した待ちは紙に印を出さない・払っていない待ちに支払日を出さない・刷った後の支払区分で後日払いを変えない。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 後日払いの紙と支払区分 —— 変異で緑のままだった所（実 DB）")
class PayLaterPrintMutationIntegrationTest {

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
    @Autowired SlipMapper slipMapper;
    @Autowired JdbcTemplate jdbc;

    private static LocalDate today() {
        return LocalDate.now(JstBusinessDate.ZONE);
    }

    private SlipDTO payLaterSlip(String plate) {
        Customer c = new Customer();
        c.setName("後日払い紙" + plate);
        c.setPlateNo(plate);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("後日払いテスト銅");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("600"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(today().toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(plate);
        req.setOperatorName("開単担当");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("PAY_LATER");
        req.setPayLaterDueDate(today().plusDays(3).toString());
        req.setItems(List.of(item));
        return slipService.create(req);
    }

    @Test
    @DisplayName("取り消した待ちは紙に予定日も支払日も出さない")
    void cancelledPayableLeavesNoMark() {
        SlipDTO s = payLaterSlip("5151");
        assertThat(slipService.getPrintData(s.getId()).getPayLaterDueDate()).as("対照").isEqualTo(today().plusDays(3));
        jdbc.update("UPDATE purchase_payables SET status = 'CANCELLED' WHERE slip_id = ?", s.getId());
        SlipPrintDTO p = slipService.getPrintData(s.getId());
        assertThat(p.getPayLaterDueDate()).isNull();
        assertThat(p.getPayLaterPaidAt()).isNull();
    }

    @Test
    @DisplayName("払っていない待ちに支払日の残りがあっても紙は「未払」のまま")
    void unpaidPayableShowsNoPaidDate() {
        SlipDTO s = payLaterSlip("5152");
        jdbc.update("UPDATE purchase_payables SET paid_at = ? WHERE slip_id = ?", LocalDateTime.now(), s.getId());
        SlipPrintDTO p = slipService.getPrintData(s.getId());
        assertThat(p.getPayLaterDueDate()).isEqualTo(today().plusDays(3));
        assertThat(p.getPayLaterPaidAt()).isNull();
    }

    @Test
    @DisplayName("刷った後の支払区分（振込・月結）で後日払いを別の方法へ変えない")
    void printedPaymentTypeDoesNotOverridePayLater() {
        SlipDTO s = payLaterSlip("5153");
        slipService.markAsPrinted(s.getId(), "TRANSFER");
        assertThat(slipMapper.selectById(s.getId()).getPaymentMethod()).isEqualTo("PAY_LATER");
        slipService.markAsPrinted(s.getId(), "MONTHLY");     // 印刷済みへもう一度（区分だけ更新の道）
        assertThat(slipMapper.selectById(s.getId()).getPaymentMethod()).isEqualTo("PAY_LATER");
    }
}
