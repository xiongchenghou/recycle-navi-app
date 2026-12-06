package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 監査ログの操作者（#1553・裁定 260〔仮番〕）を実 DB で: 画面から押した印刷・印刷取消・作廃の復元・売上計上・計上取消は、
 * 押した人（JWT が要求に載せた operatorName）の名前で残る。
 *
 * <p>既存の守り（{@code SlipAuditOperatorTest}）は「logAction(..., null);」という<b>字</b>を探すだけなので、
 * {@code (String) null} や<b>伝票を作った人の名前</b>を渡すように壊しても通っていた（変異検査 2026-11-18）。
 * ここでは呼んだ結果の行を読む。伝票を作った人（開単担当）と押した人を別の名前にして、取り違えも捕まえる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 監査ログの操作者は押した人の名前")
class SlipAuditOperatorIntegrationTest {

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

    private static final String CREATOR = "開単担当";
    private static final String ACTOR = "監査テスト押した人";

    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    @BeforeEach
    void actingFromTheScreen() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute("operatorName", ACTOR);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
    }

    @AfterEach
    void clear() {
        RequestContextHolder.resetRequestAttributes();
    }

    private Customer customer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private SlipDTO slip(Customer c, String type) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("監査操作者テスト新断");
        item.setGrossWeight(new BigDecimal("5200"));
        item.setEmptyWeight(new BigDecimal("3000"));
        item.setDustRate(BigDecimal.ZERO);
        item.setWeightDeduction(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("50"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now(JstBusinessDate.ZONE).toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setOperatorName(CREATOR);
        req.setSlipType(type);
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return slipService.create(req);
    }

    /** その伝票のその動作の行の操作者（全部） */
    private List<String> operatorsOf(long slipId, String action) {
        return jdbc.queryForList("SELECT COALESCE(operator_name, '<null>') FROM slip_audit_log WHERE slip_id=? AND action=? ORDER BY id",
                String.class, slipId, action);
    }

    @Test
    @DisplayName("印刷・印刷取消: 押した人の名前で残る（伝票を作った人の名前ではない）")
    void printAndCancelPrint() {
        long id = slip(customer("監査操作者 買主A"), "SALE").getId();
        slipService.markAsPrinted(id, null);
        slipService.cancelPrint(id);
        assertThat(operatorsOf(id, "PRINT")).containsExactly(ACTOR);
        assertThat(operatorsOf(id, "CANCEL_PRINT")).containsExactly(ACTOR);
    }

    @Test
    @DisplayName("売上計上・計上取消: 押した人の名前で残る")
    void saleConfirmAndCancel() {
        long id = slip(customer("監査操作者 買主B"), "SALE").getId();
        jdbc.update("UPDATE slips SET status='PRINTED', printed_at=now(), version=version+1 WHERE id=?", id);
        assertThat(slipService.confirmSaleRecord(id).get("status")).isNotEqualTo("NOT_FOUND");
        slipService.cancelSaleRecord(id);
        assertThat(operatorsOf(id, "SALE_CONFIRM")).containsExactly(ACTOR);
        assertThat(operatorsOf(id, "CANCEL_SALE_CONFIRM")).containsExactly(ACTOR);
    }

    @Test
    @DisplayName("作廃の復元: 押した人の名前で残る")
    void restore() {
        long id = slip(customer("監査操作者 客C"), "PURCHASE").getId();
        slipService.delete(id, "監査テストの作廃", ACTOR);
        slipService.restore(id);
        assertThat(operatorsOf(id, "RESTORE")).containsExactly(ACTOR);
    }

    @Test
    @DisplayName("画面の外（要求が無い）なら名前を作らない: 押した人が分からない行に作成者の名前を書かない")
    void outsideAScreenRequestLeavesNoName() {
        long id = slip(customer("監査操作者 買主D"), "SALE").getId();
        RequestContextHolder.resetRequestAttributes();
        jdbc.update("UPDATE slips SET status='PRINTED', printed_at=now(), version=version+1 WHERE id=?", id);
        slipService.confirmSaleRecord(id);
        assertThat(operatorsOf(id, "SALE_CONFIRM")).containsExactly("<null>");
    }
}
