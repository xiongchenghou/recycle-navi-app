package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.NotificationService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;

/**
 * Slack の伝票カード（裁定 98/99/102）で、変異を入れても緑のままだった所（11-18 注文線の変異 m25）。
 * 本日の件数は作廃と別区分を数えない（SQL）・作廃／物理削除／印刷取消／一括作廃は赤い訂正カードへ回す。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: Slack の伝票カード —— 変異で緑のままだった所（実 DB）")
class SlipSlackCardMutationIntegrationTest {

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
    @Autowired JdbcTemplate jdbc;
    @MockitoSpyBean NotificationService notificationService;

    private static final AtomicInteger SEQ = new AtomicInteger(0);

    private SlipDTO slip() {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("カード訂正" + n);
        c.setPlateNo(String.format("%04d", 7400 + n));
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("カード訂正鉄");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("100"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now().toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("カード訂正の操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return slipService.create(req);
    }

    @Test
    @DisplayName("本日の件数は作廃と別区分を数えない（取引日で切る）")
    void dayProgressSkipsVoidAndOtherType() {
        // 他のテストと混ざらない日へ置く
        LocalDateTime day = LocalDateTime.of(2025, 2, 3, 10, 0);
        SlipDTO kept = slip(), voided = slip(), sale = slip();
        jdbc.update("UPDATE slips SET transaction_date = ?, printed_at = ?, status = 'PRINTED' WHERE id IN (?, ?, ?)",
                day, day, kept.getId(), voided.getId(), sale.getId());
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", voided.getId());
        jdbc.update("UPDATE slips SET slip_type = 'SALE' WHERE id = ?", sale.getId());

        Map<String, Object> p = slipMapper.notifyDayProgress("PURCHASE", day.toLocalDate().atStartOfDay(),
                day.toLocalDate().plusDays(1).atStartOfDay(), day.plusHours(8), -1L);
        assertThat(((Number) p.get("cnt")).intValue()).isEqualTo(1);
        assertThat(new BigDecimal(p.get("amount").toString())).isEqualByComparingTo(kept.getTotalAmount());
        Map<String, Object> s = slipMapper.notifyDayProgress("SALE", day.toLocalDate().atStartOfDay(),
                day.toLocalDate().plusDays(1).atStartOfDay(), day.plusHours(8), -1L);
        assertThat(((Number) s.get("cnt")).intValue()).as("対照: 販売は販売で 1 件").isEqualTo(1);
    }

    @Test
    @DisplayName("作廃と物理削除は訂正カードへ回す")
    void voidAndPermanentDeleteRaiseCorrection() {
        SlipDTO s = slip();
        slipService.delete(s.getId(), "テスト作廃", "作廃担当");
        verify(notificationService).notifySlipCorrectionAfterCommit(eq(Kind.VOID), argThat(d -> s.getId().equals(d.getId())), any(), any());
        slipService.permanentDelete(s.getId(), "削除担当");
        verify(notificationService).notifySlipCorrectionAfterCommit(eq(Kind.DELETE), argThat(d -> s.getId().equals(d.getId())), any(), any());
    }

    @Test
    @DisplayName("印刷取消は訂正カードへ回す")
    void cancelPrintRaisesCorrection() {
        SlipDTO s = slip();
        slipService.markAsPrinted(s.getId(), "CASH");
        slipService.cancelPrint(s.getId());
        verify(notificationService).notifySlipCorrectionAfterCommit(eq(Kind.CANCEL_PRINT), argThat(d -> s.getId().equals(d.getId())), any(), any());
    }

    @Test
    @DisplayName("一括作廃も 1 枚ずつ訂正カードへ回す")
    void batchVoidRaisesCorrectionPerSlip() {
        SlipDTO a = slip(), b = slip();
        slipService.batchVoid(List.of(a.getId(), b.getId()), "一括テスト", "一括担当");
        verify(notificationService).notifySlipCorrectionAfterCommit(eq(Kind.VOID), argThat(d -> a.getId().equals(d.getId())), any(), any());
        verify(notificationService).notifySlipCorrectionAfterCommit(eq(Kind.VOID), argThat(d -> b.getId().equals(d.getId())), any(), any());
    }
}
