package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.json.JsonTest;
import org.springframework.context.annotation.Configuration;
import org.springframework.test.context.ContextConfiguration;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** Actual Boot Jackson configuration loaded from application.properties, without DB/schedulers. */
@JsonTest
@ContextConfiguration(classes = PaymentMethodReminderJsonTest.JsonConfiguration.class)
class PaymentMethodReminderJsonTest {
    // Main has an unconditional @MapperScan. Keep this Boot JSON slice free of database beans;
    // Jackson auto-configuration and the real application.properties still load normally.
    @Configuration(proxyBeanMethods = false)
    static class JsonConfiguration {}

    @Autowired ObjectMapper mapper;

    @Test
    void actualApplicationMapperWritesIsoDatesAndRetainsExplicitNullReminderFields() throws Exception {
        var to = LocalDate.of(2026, 10, 2);
        var observed = to.atTime(12, 0);
        var history = new PaymentMethodReminderDTO.History("PUBLIC_SLIPS_POSTED_TRANSACTION_BUNDLES",
                to.minusDays(89), to, "Asia/Tokyo", 100, false, true, 0, 0, null, List.of());
        var dto = new PaymentMethodReminderDTO(42, "PURCHASE", observed, null, false, null,
                null, null, history, List.of("PAYMENT_CHOICE_PROVENANCE_UNAVAILABLE"));
        var json = mapper.readTree(mapper.writeValueAsString(dto));
        assertThat(json.path("observedAt").asText()).isEqualTo("2026-10-02T12:00:00");
        assertThat(json.path("history").path("dateFrom").asText()).isEqualTo("2026-07-05");
        assertThat(json.path("history").path("dateTo").asText()).isEqualTo("2026-10-02");
        for (String field : List.of("masterMethod", "masterRecordUpdatedAt", "recommendedMethod", "recommendationSource")) {
            assertThat(json.has(field)).as(field + " must not disappear under non_null application default").isTrue();
            assertThat(json.path(field).isNull()).isTrue();
        }
        assertThat(json.path("history").has("latestTransactionAt")).isTrue();
        assertThat(json.path("history").path("latestTransactionAt").isNull()).isTrue();
    }

    @Test
    void mapperKeepsExistingNonNullDefaultAndSerializesRecordedMethodTimes() throws Exception {
        // The new DTO override must not alter the application's global behavior for other interfaces.
        assertThat(mapper.readTree(mapper.writeValueAsString(new ExistingContract(null))).has("optional")).isFalse();
        var record = new PaymentMethodReminderDTO.MethodCount("TRANSFER", 3, LocalDateTime.of(2026, 10, 1, 9, 30));
        var json = mapper.readTree(mapper.writeValueAsString(record));
        assertThat(json.path("paymentMethod").asText()).isEqualTo("TRANSFER");
        assertThat(json.path("transactionCount").asInt()).isEqualTo(3);
        assertThat(json.path("latestTransactionAt").asText()).isEqualTo("2026-10-01T09:30:00");
    }

    private record ExistingContract(String optional) {}
}
