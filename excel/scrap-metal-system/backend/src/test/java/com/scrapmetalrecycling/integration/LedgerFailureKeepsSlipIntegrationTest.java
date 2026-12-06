package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.AfterEach;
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

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 法定台帳の書き込みが失敗しても、伝票の保存は巻き添えにしない（A の査読 2026-09-26・#276 / #295 と同じ形）。
 *
 * <p>SlipService は台帳の失敗を try/catch で握っていたが、<b>同じ取引の中</b>で握っても PostgreSQL は
 * 取引を abort 状態にし、以降の文も commit も通らない —— 「台帳の失敗で伝票を巻き添えにしない」は
 * 書いてあるだけで起きていなかった。savepoint（NESTED）で台帳だけを巻き戻す。</p>
 *
 * <p>失敗は試験用の CHECK（台帳の行を 1 行も通さない）で起こす。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=ledger-failure-keeps-slip-test-only-secret",
})
@DisplayName("台帳が書けなくても伝票は保存される（実 DB）")
class LedgerFailureKeepsSlipIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("ledger_failure").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired SlipService slipService;
    @Autowired JdbcTemplate jdbc;

    @AfterEach
    void dropTheBreaker() {
        jdbc.update("ALTER TABLE slip_legal_ledger DROP CONSTRAINT IF EXISTS zz_test_ledger_breaker");
    }

    private CreateSlipRequest request() {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("鉄くず");
        item.setGrossWeight(new BigDecimal("100.0"));
        item.setUnitPrice(new BigDecimal("30"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerName("架空 太郎");
        req.setPlateNo("8888");
        req.setOperatorName("架空 操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return req;
    }

    @Test
    @DisplayName("陽性対照: 普段は伝票と台帳の両方が書かれる")
    void normallyBothAreWritten() {
        SlipDTO saved = slipService.create(request());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger WHERE slip_id = ?",
                Integer.class, saved.getId())).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 台帳の INSERT が失敗しても伝票は保存され、台帳だけが無い（後で backfill が拾える）")
    void ledgerFailureDoesNotLoseTheSlip() {
        jdbc.update("ALTER TABLE slip_legal_ledger ADD CONSTRAINT zz_test_ledger_breaker CHECK (slip_no < 0) NOT VALID");

        SlipDTO saved = slipService.create(request());

        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE id = ?", Integer.class, saved.getId()))
                .as("伝票は保存されている").isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger WHERE slip_id = ?",
                Integer.class, saved.getId())).as("台帳だけが無い").isZero();
    }
}
