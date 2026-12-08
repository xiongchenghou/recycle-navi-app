package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService.RowIn;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService.SyncRequest;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService.SyncResult;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doThrow;

/**
 * 受け取りの取引が commit した後、結果を書き終える前に落ちても、同じ snapshotId の再送が
 * 「処理しています」のまま詰まらないこと（A 審査 N1）。買主・品名・数はすべて架空。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: Excel 売鉄記録 — 受け取り後に落ちても同じ送信の再送が通る（実 DB）")
class ExcelSaleLedgerCrashRecoveryIntegrationTest {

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

    @Autowired ExcelSaleLedgerService excel;
    @MockitoSpyBean ObjectMapper objectMapper;

    @Test
    @DisplayName("最後の結果の書き込みで落ちる → 同じ snapshotId の再送は受け取った件数を返す（例外にならない）")
    void resendAfterCrashReturnsStoredResult() throws Exception {
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        BigDecimal n = new BigDecimal("2150");
        RowIn row = new RowIn("x1", 2, today.toString(), "試験X1", null, null, n, null, n, new BigDecimal("51"),
                new BigDecimal("56.1"), new BigDecimal("120615"), "試験鉄鋼辰", null, null, Map.of());
        SyncRequest req = new SyncRequest(UUID.randomUUID().toString(), "PC-TEST", "wb-" + UUID.randomUUID(),
                "売鉄台帳（試験）.xlsm", null, null, "売鉄", new ExcelSaleLedgerService.Scope(today, today), List.of(row));

        // 組つきの最終結果を JSON にするところで落とす（= 受け取りの取引の commit 後・結果の書き直し前）
        doThrow(new IllegalStateException("落ちた（試験）")).when(objectMapper)
                .writeValueAsString(argThat(o -> o instanceof SyncResult r && !r.groups().isEmpty()));
        assertThatThrownBy(() -> excel.sync(req, "事務員")).hasMessageContaining("落ちた");

        doCallRealMethod().when(objectMapper).writeValueAsString(argThat(o -> o instanceof SyncResult));
        SyncResult again = excel.sync(req, "事務員");
        assertThat(again.snapshotId()).isEqualTo(req.snapshotId());
        assertThat(again.counts().get("added")).isEqualTo(1);
    }
}
