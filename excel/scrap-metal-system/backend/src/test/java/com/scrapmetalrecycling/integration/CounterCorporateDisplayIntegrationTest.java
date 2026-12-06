package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSessionService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** PC 再読込後の明細送信で、既存の法人担当者の紐付けを消さない。 */
@Testcontainers(disabledWithoutDocker = true)
class CounterCorporateDisplayIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("corporate_display_test").withUsername("test").withPassword("test");

    private static final ObjectMapper JSON = new ObjectMapper();
    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID deviceId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, code_lookup, status, "
                        + "issued_at, issued_by) VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
    }

    private static final String COMPANY = """
        {"partyKind":"CORPORATE","company":{"name":"架空会社"},
         "contact":{"id":17,"name":"架空担当者","phone":"000-0000-0017"}}
        """;

    @Test
    @DisplayName("PC 再読込で担当者 ref が無くても、明細更新後は同じ担当者を維持する")
    void keepsContactWhenDetailsOmitIt() throws Exception {
        UUID id = liveSession(COMPANY);
        sessions.updateDisplay(id, """
            {"partyKind":"CORPORATE","company":{"name":"架空会社"},"items":[{"name":"鉄"}],"total":"1000"}
            """);
        JsonNode stored = display(id);
        assertThat(stored.path("contact").path("id").asLong()).isEqualTo(17);
        assertThat(stored.path("contact").path("phone").asText()).isEqualTo("000-0000-0017");
        assertThat(stored.path("items").get(0).path("name").asText()).isEqualTo("鉄");
    }

    @Test
    @DisplayName("省略と明示的な消去・更新を区別する")
    void explicitContactUpdateIsNotOverwritten() throws Exception {
        UUID id = liveSession(COMPANY);
        sessions.updateDisplay(id, "{\"partyKind\":\"CORPORATE\",\"contact\":{\"id\":18,\"name\":\"次の担当者\"}}");
        assertThat(display(id).path("contact").path("id").asLong()).isEqualTo(18);
        sessions.updateDisplay(id, "{\"partyKind\":\"CORPORATE\",\"contact\":null}");
        assertThat(display(id).path("contact").isNull()).isTrue();
    }

    @Test
    @DisplayName("個人への変更時には会社担当者を引き継がない")
    void individualDoesNotInheritCompanyContact() throws Exception {
        UUID id = liveSession(COMPANY);
        sessions.updateDisplay(id, "{\"partyKind\":\"INDIVIDUAL\",\"name\":\"架空個人\"}");
        assertThat(display(id).has("contact")).isFalse();
    }

    private JsonNode display(UUID id) throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, id));
    }

    private UUID liveSession(String displayJson) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, pc_tab_key, plate_no, step, status, display_json,
                   created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', 'tab-1', '1234', 'PROFILE', 'IN_PROGRESS', ?, ?, ?, ?)
                """, id, deviceId, displayJson, now, now, now.plusMinutes(10));
        return id;
    }
}
