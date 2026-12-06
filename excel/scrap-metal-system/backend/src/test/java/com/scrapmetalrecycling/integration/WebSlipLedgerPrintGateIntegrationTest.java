package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CashManagementService;
import org.junit.jupiter.api.BeforeEach;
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

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Web で起票した伝票は印刷してから出納帳へ記入する。Excel/VBA から来た伝票は対象外（大王の問答卡 2026-09-26 01:2x）。
 *
 * <p>「Web の伝票」は番号帯（{@code slip_no >= app.slip.no-floor}・本番 100000）で見る。真の PG で、
 * 設定値が本当に効いていること・門で止まったときに出納帳の行が 1 本も書かれないことを確かめる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=web-slip-ledger-print-gate-test-only-secret",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
        "app.id-document.scan-jobs.sweep.enabled=false",
        "app.id-document.ocr.enabled=false",
        "app.slip.no-floor=100000",
})
@DisplayName("統合: Web の伝票は印刷してから出納帳へ（Excel/VBA の伝票は対象外）")
class WebSlipLedgerPrintGateIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("web_slip_ledger_gate")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired CashManagementService cashManagementService;
    @Autowired JdbcTemplate jdbc;

    @BeforeEach
    void clean() {
        jdbc.update("DELETE FROM cash_ledger_entries");
        jdbc.update("DELETE FROM slip_audit_log");
        jdbc.update("DELETE FROM slips");
    }

    private long insertSlip(int slipNo, String status) {
        return jdbc.queryForObject(
                "INSERT INTO slips(slip_no, transaction_date, slip_type, status, payment_method, "
                        + "total_amount, tax_amount, total_net_weight, customer_name, operator_name) "
                        + "VALUES (?, now(), 'PURCHASE', ?, 'CASH', 1000, 91, 10, '検証 太郎', 'admin') RETURNING id",
                Long.class, slipNo, status);
    }

    private long ledgerRows(long slipId) {
        return jdbc.queryForObject("SELECT count(*) FROM cash_ledger_entries WHERE slip_id = ?", Long.class, slipId);
    }

    @Test
    @DisplayName("🔴 Web の伝票（100050・保存しただけ）は記入できず、出納帳の行も作られない")
    void unprintedWebSlipIsRefused() {
        long web = insertSlip(100050, "SAVED");

        assertThatThrownBy(() -> cashManagementService.confirmSlipToLedger(web))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("印刷");
        assertThat(ledgerRows(web)).isZero();
    }

    @Test
    @DisplayName("印刷済みの Web の伝票は記入できる")
    void printedWebSlipIsLedgered() {
        long web = insertSlip(100051, "PRINTED");

        cashManagementService.confirmSlipToLedger(web);

        assertThat(ledgerRows(web)).isOne();
    }

    @Test
    @DisplayName("Excel/VBA から来た伝票（53332・未印刷のまま）は従来どおり記入できる")
    void excelSlipIsNotGated() {
        long excel = insertSlip(53332, "SAVED");

        cashManagementService.confirmSlipToLedger(excel);

        assertThat(ledgerRows(excel)).isOne();
    }
}
