package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.MarketPriceDTO;
import com.scrapmetalrecycling.service.CopperPriceScraperService;
import com.scrapmetalrecycling.service.MarketPriceWriteService;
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

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
        "notification.email.enabled=false",
        "notification.line.enabled=false"
})
@DisplayName("統合: 手入力建値の変動アラート（実PostgreSQL）")
class MarketPriceAlertIntegrationTest {

    private static final String SOURCE = "G04手入力";

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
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

    @Autowired JdbcTemplate jdbc;
    @Autowired CopperPriceScraperService priceAlertService;
    @Autowired MarketPriceWriteService writeService;

    @BeforeEach
    void resetFixtures() {
        jdbc.update("DELETE FROM price_alerts WHERE source_name = ?", SOURCE);
        jdbc.update("DELETE FROM market_prices WHERE source = ?", SOURCE);
        jdbc.update("UPDATE price_alert_configs SET threshold_type='AMOUNT', threshold_value=1, " +
                "is_enabled=true WHERE metal_type IN ('COPPER', 'ALUMINUM')");
    }

    private void oldPrice(String metalType, String amount) {
        jdbc.update("INSERT INTO market_prices " +
                        "(price_date, metal_type, domestic_price, source, operator_name) VALUES (?, ?, ?, ?, ?)",
                LocalDate.now().minusDays(1), metalType, new BigDecimal(amount), SOURCE, "統合試験");
    }

    private MarketPriceDTO newPrice(String metalType, String amount) {
        return MarketPriceDTO.builder()
                .priceDate(LocalDate.now())
                .metalType(metalType)
                .domesticPrice(new BigDecimal(amount))
                .source(SOURCE)
                .operatorName("統合試験")
                .build();
    }

    @Test
    @DisplayName("同じ変動判定を再実行してもNULL品目のアラートは一行だけ")
    void exactDuplicateIsSuppressedForNullProductName() {
        oldPrice("COPPER", "2200");

        priceAlertService.checkPriceChangeAlert("COPPER", SOURCE, new BigDecimal("2250"));
        priceAlertService.checkPriceChangeAlert("COPPER", SOURCE, new BigDecimal("2250.00"));

        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM price_alerts WHERE source_name=?", Integer.class, SOURCE))
                .isEqualTo(1);
    }

    @Test
    @DisplayName("一括手入力は各系列のアラートを立て、同じ内容の再保存では増えない")
    void batchCreatesAlertsAndIdempotentRepeatDoesNotAddMore() {
        oldPrice("COPPER", "2200");
        oldPrice("ALUMINUM", "400");
        List<MarketPriceDTO> batch = List.of(
                newPrice("COPPER", "2250"),
                newPrice("ALUMINUM", "410"));

        assertThat(writeService.saveBatch(batch)).hasSize(2);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM price_alerts WHERE source_name=?", Integer.class, SOURCE))
                .isEqualTo(2);

        writeService.saveBatch(batch);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM price_alerts WHERE source_name=?", Integer.class, SOURCE))
                .isEqualTo(2);
    }
}
