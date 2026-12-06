package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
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
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 事後の支払方法の訂正（裁定 266）: ¥0 の現金伝票を月結に直しても、現金は 1 円も動かないので
 * 監査（cash_audit_log の AFTER_CHANGE）に「expectedDelta=0」の行を書かない（A 査読 #1723 の P7）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: ¥0 の現金伝票を月結に直しても 0 の監査行を書かない（実 DB）")
class SlipAfterChangeZeroAmountIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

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
    @Autowired CashLedgerEntryMapper ledgerMapper;
    @Autowired JdbcTemplate jdbc;

    private static final LocalDate DAY = LocalDate.now().minusDays(3);

    @Test
    @DisplayName("¥0 の現金伝票 → 月結: 出納帳は月結になり、0 の監査行は無い")
    void zeroCashToMonthlyWritesNoZeroAudit() {
        Customer c = new Customer();
        c.setName("事後訂正ゼロ円");
        c.setPlateNo("7391");
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("事後訂正鉄");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(BigDecimal.ZERO);
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(DAY.toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("事後訂正の操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        SlipDTO s = slipService.create(req);
        jdbc.update("UPDATE slips SET transaction_date = ? WHERE id = ?", DAY.atTime(10, 30), s.getId());
        slipService.markAsPrinted(s.getId(), "CASH");
        slipService.confirmLedgerEntry(s.getSlipNo());
        assertThat(slipMapper.selectById(s.getId()).getTotalAmount()).as("¥0 の伝票").isEqualByComparingTo("0");

        slipService.changePaymentMethodAfterTheFact(s.getId(), "MONTHLY", slipMapper.selectById(s.getId()).getVersion(), "操作員甲");

        assertThat(ledgerMapper.findBySlipId(s.getId()).getPaymentMethod()).as("対照: 訂正は通った").isEqualTo("MONTHLY");
        List<String> rows = jdbc.queryForList(
                "SELECT detail FROM cash_audit_log WHERE action = 'AFTER_CHANGE' AND detail LIKE ? ORDER BY id",
                String.class, "slipId=" + s.getId() + " %");
        assertThat(rows).noneMatch(d -> d.matches(".*expectedDelta=0(\\.0+)?( .*|$)"));
    }
}
