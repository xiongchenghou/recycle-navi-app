package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SalesInspectionService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.JstBusinessDate;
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
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 売鉄記録の検索（#1580）: 入金 1 回の額で当てるとき、取り消した入金（status=VOIDED）では当てない。
 *
 * <p>今の取消（{@code PaymentService.voidPayment}）は充当の行を消すので、普通に操作する限りこの条件には届かない。
 * 条件が守っているのは「取消の印は付いているのに充当の行が残っている」入金（旧い経路・手で直した行）で、
 * 既存の統合試験はこの形を作っていなかった（変異検査 2026-11-18 で条件を消しても全部緑）。
 * ここでは取消の印だけを付けた行を直に作って、検索の条件そのものを固定する。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 売鉄記録の検索は取り消した入金の額で当てない")
class SaleInspectionSearchVoidedPaymentIntegrationTest {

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
    @Autowired SalesInspectionService inspection;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer buyer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 総重量 5200 / 空車 3000 / 引き 20 / 単価 50 の 1 行の売り（外税 10%）を印刷済みで */
    private SlipDTO printedSale(Customer c) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("検索取消テスト新断");
        item.setGrossWeight(new BigDecimal("5200"));
        item.setEmptyWeight(new BigDecimal("3000"));
        item.setDustRate(BigDecimal.ZERO);
        item.setWeightDeduction(new BigDecimal("20"));
        item.setUnitPrice(new BigDecimal("50"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now(JstBusinessDate.ZONE).toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType("SALE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        SlipDTO s = slipService.create(req);
        jdbc.update("UPDATE slips SET status='PRINTED', printed_at=now(), version=version+1 WHERE id=?", s.getId());
        return s;
    }

    @SuppressWarnings("unchecked")
    private static List<Long> slipIdsOf(Map<String, Object> sheet) {
        return ((List<Map<String, Object>>) sheet.get("slips")).stream().map(r -> (Long) r.get("slipId")).toList();
    }

    private static SalesInspectionService.SearchQuery amount(BigDecimal v) {
        return new SalesInspectionService.SearchQuery(v, v, null, null, null, null, null);
    }

    @Test
    @DisplayName("充当の行が残っていても、取消の印の付いた入金の額では組を返さない（印を付ける前は同じ額で当たる）")
    void voidedPaymentAmountDoesNotHit() {
        Customer c = buyer("検索取消 買主");
        SlipDTO a = printedSale(c);
        BigDecimal total = jdbc.queryForObject("SELECT total_amount FROM slips WHERE id=?", BigDecimal.class, a.getId());
        // 伝票の額とも組の合計とも違う額にする（1 回の入金を 2 回に分けた片方）。当たるなら入金の額で当たった
        BigDecimal part = total.subtract(new BigDecimal("12345"));
        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), part, LocalDate.now(JstBusinessDate.ZONE), "BANK_TRANSFER", null, null), "admin1");
        long paymentId = ((Number) res.get("paymentId")).longValue();

        assertThat(slipIdsOf(inspection.search(amount(part)))).as("陽性対照: 生きた入金の額では当たる").contains(a.getId());

        // 取消の印だけを付ける（充当の行は残る＝旧い経路の取消と同じ形）
        jdbc.update("UPDATE payments SET status='VOIDED', voided_at=now(), voided_by='old-path' WHERE id=?", paymentId);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM payment_allocations WHERE payment_id=?", Integer.class, paymentId))
                .as("充当の行は残っている（この形を作れていなければ試験の意味が無い）").isPositive();

        assertThat(slipIdsOf(inspection.search(amount(part)))).doesNotContain(a.getId());
        // 伝票の額では今まで通り当たる（組を丸ごと隠したのではない）
        assertThat(slipIdsOf(inspection.search(amount(total)))).contains(a.getId());
    }
}
