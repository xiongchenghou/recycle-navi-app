package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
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

import java.time.LocalDateTime;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** iPad の登録番号確認（屋号 PR-B2）の SQL を実 DB で通す: 渡す時の印 → 客の答えの記録 → 伝票の「刷らない」判定。 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {"app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production"})
@DisplayName("統合: iPad の登録番号確認（実 DB）")
class CounterInvoiceConfirmIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String NUMBER = "T9234567890123";

    @Autowired JdbcTemplate jdbc;

    private long soleProprietor(String plate, String number) {
        return jdbc.queryForObject("INSERT INTO customers (plate_no, name, customer_kind, invoice_registration, created_at, updated_at) "
                + "VALUES (?, '架空 屋号', 'SOLE_PROPRIETOR', ?, now(), now()) RETURNING id", Long.class, plate, number);
    }

    private Map<String, Object> answerRow(long id) {
        return jdbc.queryForMap("SELECT invoice_registration_confirmed_number, invoice_registration_answer, "
                + "invoice_registration_answered_at FROM customers WHERE id=?", id);
    }

    private UUID session(String submittedJson) {
        LocalDateTime now = LocalDateTime.now();
        UUID deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by) "
                        + "VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')",
                deviceId, "0".repeat(32), "0".repeat(64), deviceId.toString().replace("-", "") + "0".repeat(32), now);
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, step, status, submitted_json, "
                        + "created_at, updated_at, expires_at) VALUES (?, ?, 1, '架空 操作員', 'DETAILS', 'PENDING', ?, ?, ?, ?)",
                id, deviceId, submittedJson, now, now, now.plusHours(1));
        return id;
    }

    @Test
    @DisplayName("未確認の個人事業主は印が付き、CONFIRMED を記録した後は付かない。番号が渡した後に変わっていたら記録しない")
    void stampThenConfirmThenNoStamp() {
        long id = soleProprietor("8401", NUMBER);
        ObjectNode display = JSON.createObjectNode();
        CounterInvoiceConfirmService.stamp(jdbc, display, id);
        assertThat(display.path("invoiceConfirm").path("number").asText()).isEqualTo(NUMBER);
        assertThat(display.path("invoiceConfirm").path("customerId").asLong()).isEqualTo(id);

        ObjectNode declared = JSON.createObjectNode().put("invoiceAnswer", "CONFIRMED");
        LocalDateTime at = LocalDateTime.of(2026, 10, 31, 10, 0);
        CounterInvoiceConfirmService.record(jdbc, display, declared, false, at);
        Map<String, Object> row = answerRow(id);
        assertThat(row.get("invoice_registration_confirmed_number")).isEqualTo(NUMBER);
        assertThat(row.get("invoice_registration_answer")).isEqualTo("CONFIRMED");
        assertThat(row.get("invoice_registration_answered_at")).isNotNull();

        ObjectNode again = JSON.createObjectNode();
        CounterInvoiceConfirmService.stamp(jdbc, again, id);
        assertThat(again.has("invoiceConfirm")).as("確かめた番号は次から出さない").isFalse();

        // 番号が変わったらまた出る・古い印の答えは新しい番号に記録しない
        jdbc.update("UPDATE customers SET invoice_registration='T1111111111111' WHERE id=?", id);
        CounterInvoiceConfirmService.record(jdbc, display, declared, false, at.plusDays(1));
        assertThat(answerRow(id).get("invoice_registration_confirmed_number")).isEqualTo(NUMBER);
        ObjectNode changed = JSON.createObjectNode();
        CounterInvoiceConfirmService.stamp(jdbc, changed, id);
        assertThat(changed.path("invoiceConfirm").path("number").asText()).isEqualTo("T1111111111111");
    }

    @Test
    @DisplayName("DENIED は確かめた番号を変えず次も出る。テストの受付は書かない。個人名義の伝票には印を付けない")
    void deniedTestModeAndPersonal() {
        long id = soleProprietor("8402", NUMBER);
        ObjectNode display = JSON.createObjectNode();
        CounterInvoiceConfirmService.stamp(jdbc, display, id);
        ObjectNode denied = JSON.createObjectNode().put("invoiceAnswer", "DENIED");

        CounterInvoiceConfirmService.record(jdbc, display, denied, true, LocalDateTime.now());
        assertThat(answerRow(id).get("invoice_registration_answer")).as("テストの受付は記録しない").isNull();

        CounterInvoiceConfirmService.record(jdbc, display, denied, false, LocalDateTime.now());
        Map<String, Object> row = answerRow(id);
        assertThat(row.get("invoice_registration_answer")).isEqualTo("DENIED");
        assertThat(row.get("invoice_registration_confirmed_number")).isNull();
        ObjectNode next = JSON.createObjectNode();
        CounterInvoiceConfirmService.stamp(jdbc, next, id);
        assertThat(next.has("invoiceConfirm")).as("違うと言われた番号は次の来店でもまた確かめる").isTrue();

        ObjectNode personal = JSON.createObjectNode().put("slipNamePersonal", true);
        CounterInvoiceConfirmService.stamp(jdbc, personal, id);
        assertThat(personal.has("invoiceConfirm")).isFalse();

        long individual = jdbc.queryForObject("INSERT INTO customers (plate_no, name, customer_kind, invoice_registration, created_at, updated_at) "
                + "VALUES ('8403', '架空 個人', 'INDIVIDUAL', ?, now(), now()) RETURNING id", Long.class, NUMBER);
        ObjectNode plain = JSON.createObjectNode();
        CounterInvoiceConfirmService.stamp(jdbc, plain, individual);
        assertThat(plain.has("invoiceConfirm")).isFalse();
    }

    @Test
    @DisplayName("受付の submitted_json から「番号が違います」を読む（DENIED だけ true・答え無し／受付無しは false）")
    void deniedOnSessionReadsSubmittedJson() {
        UUID denied = session("{\"declared\":{\"invoiceAnswer\":\"DENIED\"}}");
        UUID confirmed = session("{\"declared\":{\"invoiceAnswer\":\"CONFIRMED\"}}");
        UUID none = session("{\"declared\":{}}");
        assertThat(CounterInvoiceConfirmService.deniedOnSession(jdbc, denied)).isTrue();
        assertThat(CounterInvoiceConfirmService.deniedOnSession(jdbc, confirmed)).isFalse();
        assertThat(CounterInvoiceConfirmService.deniedOnSession(jdbc, none)).isFalse();
        assertThat(CounterInvoiceConfirmService.deniedOnSession(jdbc, UUID.randomUUID())).isFalse();
        assertThat(CounterInvoiceConfirmService.deniedOnSession(jdbc, null)).isFalse();
    }
}
