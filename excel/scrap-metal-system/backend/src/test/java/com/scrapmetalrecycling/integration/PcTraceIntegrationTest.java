package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.mapper.PcTraceRepository;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.PcTraceService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 開単軌跡（V170）の受け口・ADMIN 読み出し・設定・期限削除・顧客削除を実 DB と実 HTTP 層で。
 * 認証フィルタは切り（{@code app.auth.enabled=false}）、操作員と role は request 属性で渡す ——
 * {@code @RequireRole} の門（RoleAuthInterceptor）と {@code CurrentActorService} の DB 引き直しは本物が動く。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production"
})
@AutoConfigureMockMvc
@DisplayName("統合: 開単軌跡（受け口・権限・並び・再送・期限削除・顧客削除）")
class PcTraceIntegrationTest {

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

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired PcTraceService service;
    @Autowired PcTraceRepository repo;
    @Autowired CustomerService customers;

    private long operatorId;
    private long adminId;
    private final UUID browser = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM pc_trace_events");
        jdbc.update("UPDATE pc_trace_settings SET enabled = TRUE, retention_days = 90, updated_by = NULL, updated_at = NULL");
        jdbc.update("DELETE FROM operators WHERE login_code IN ('trace-op', 'trace-admin')");
        operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) "
                + "VALUES ('記録 太郎','trace-op','OPERATOR',TRUE) RETURNING id", Long.class);
        adminId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) "
                + "VALUES ('管理 花子','trace-admin','ADMIN',TRUE) RETURNING id", Long.class);
    }

    private MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder b, long id, String role) {
        return b.requestAttr("operatorId", id).requestAttr("role", role);
    }

    private String event(UUID uid, UUID trace, String type, long ts, String valueAfter) throws Exception {
        java.util.Map<String, Object> m = new java.util.LinkedHashMap<>();
        m.put("eventUid", uid.toString());
        m.put("traceId", trace.toString());
        m.put("pcTabKey", "tab-1");
        m.put("isTest", false);
        m.put("type", type);
        m.put("field", "remarks");
        m.put("target", "textarea[name=remarks]");
        m.put("valueSource", "TYPED");
        m.put("valueAfter", valueAfter);
        m.put("meta", java.util.Map.of("n", 1));
        m.put("clientTs", ts);
        return json.writeValueAsString(m);
    }

    private String batch(String... events) {
        return "{\"appVersion\":\"abc12345\",\"browserId\":\"" + browser + "\",\"events\":[" + String.join(",", events) + "]}";
    }

    @Test
    @DisplayName("OPERATOR は送れるが、軌跡を読むことと設定を変えることはできない（403）")
    void operatorCanPostButCannotReadTrace() throws Exception {
        UUID trace = UUID.randomUUID();
        long now = System.currentTimeMillis();
        mvc.perform(as(post("/pc-trace/events"), operatorId, "OPERATOR").contentType(MediaType.APPLICATION_JSON)
                        .content(batch(event(UUID.randomUUID(), trace, "FIELD", now, "客の電話 090-1234-5678"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accepted").value(1))
                .andExpect(jsonPath("$.dropped").value(0));
        mvc.perform(as(get("/pc-trace/traces/" + trace), operatorId, "OPERATOR")).andExpect(status().isForbidden());
        mvc.perform(as(put("/pc-trace/settings"), operatorId, "OPERATOR").contentType(MediaType.APPLICATION_JSON)
                .content("{\"enabled\":false,\"retentionDays\":30}")).andExpect(status().isForbidden());
        // 設定の読み出しは誰でも（前端が「開いているか」を知る）
        mvc.perform(as(get("/pc-trace/settings"), operatorId, "OPERATOR"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(true))
                .andExpect(jsonPath("$.retentionDays").value(90));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM pc_trace_events", Integer.class)).isEqualTo(1);
        // 操作員は body ではなく JWT から: 行の operator_login_code は actor の login_code
        assertThat(jdbc.queryForObject("SELECT operator_login_code FROM pc_trace_events", String.class))
                .isEqualTo("trace-op");
    }

    @Test
    @DisplayName("送れなくなった操作員（無効化）は 403 で、1 行も書かない")
    void deactivatedOperatorCannotPost() throws Exception {
        jdbc.update("UPDATE operators SET active = FALSE WHERE id = ?", operatorId);
        mvc.perform(as(post("/pc-trace/events"), operatorId, "OPERATOR").contentType(MediaType.APPLICATION_JSON)
                        .content(batch(event(UUID.randomUUID(), UUID.randomUUID(), "FIELD", System.currentTimeMillis(), "x"))))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM pc_trace_events", Integer.class)).isZero();
    }

    @Test
    @DisplayName("ADMIN は 1 回の開単を端末の時刻順に読める（乱れて届いた束でも）")
    void adminReadsTraceInClientOrder() throws Exception {
        UUID trace = UUID.randomUUID();
        UUID other = UUID.randomUUID();
        long t = System.currentTimeMillis() - 60_000;
        mvc.perform(as(post("/pc-trace/events"), operatorId, "OPERATOR").contentType(MediaType.APPLICATION_JSON)
                        .content(batch(event(UUID.randomUUID(), trace, "CLICK", t + 3000, "third"),
                                event(UUID.randomUUID(), trace, "FIELD", t + 1000, "first"),
                                event(UUID.randomUUID(), other, "FIELD", t + 2000, "別の回"),
                                event(UUID.randomUUID(), trace, "KEY", t + 2000, "second"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.accepted").value(4));
        String body = mvc.perform(as(get("/pc-trace/traces/" + trace), adminId, "ADMIN"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        JsonNode rows = json.readTree(body);
        assertThat(rows).hasSize(3);
        assertThat(List.of(rows.get(0).get("valueAfter").asText(), rows.get(1).get("valueAfter").asText(),
                rows.get(2).get("valueAfter").asText())).containsExactly("first", "second", "third");
        JsonNode first = rows.get(0);
        assertThat(first.get("type").asText()).isEqualTo("FIELD");
        assertThat(first.get("valueSource").asText()).isEqualTo("TYPED");
        assertThat(first.get("operatorLoginCode").asText()).isEqualTo("trace-op");
        assertThat(first.get("meta").get("n").asInt()).isEqualTo(1);
        assertThat(first.get("isTest").asBoolean()).isFalse();
        assertThat(first.get("clientTs").asLong()).isEqualTo(t + 1000);
        assertThat(first.has("eventUid") && first.has("traceId") && first.has("occurredAt")).isTrue();
    }

    @Test
    @DisplayName("同じ event_uid の再送は無視して、表に 1 件だけ")
    void resendSameEventUidIsIgnored() throws Exception {
        String once = batch(event(UUID.randomUUID(), UUID.randomUUID(), "FIELD", System.currentTimeMillis(), "x"));
        mvc.perform(as(post("/pc-trace/events"), operatorId, "OPERATOR").contentType(MediaType.APPLICATION_JSON).content(once))
                .andExpect(jsonPath("$.accepted").value(1));
        mvc.perform(as(post("/pc-trace/events"), operatorId, "OPERATOR").contentType(MediaType.APPLICATION_JSON).content(once))
                .andExpect(status().isOk()).andExpect(jsonPath("$.accepted").value(0));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM pc_trace_events", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("実 DB に通る形: 秘密の欄は入らない・長い値は 2048 字で・4KB 超の meta は目印だけ・NUL を含んでも束は受かる")
    void realDbShapes() throws Exception {
        UUID trace = UUID.randomUUID();
        long now = System.currentTimeMillis();
        String longVal = "あ".repeat(5000);
        String secret = json.writeValueAsString(java.util.Map.of("eventUid", UUID.randomUUID().toString(),
                "traceId", trace.toString(), "isTest", false, "type", "FIELD", "field", "pin", "valueAfter", "1234",
                "clientTs", now));
        String bigMeta = json.writeValueAsString(java.util.Map.of("eventUid", UUID.randomUUID().toString(),
                "traceId", trace.toString(), "isTest", false, "type", "CLICK", "clientTs", now,
                "meta", java.util.Map.of("blob", "z".repeat(5000))));
        String nul = json.writeValueAsString(java.util.Map.of("eventUid", UUID.randomUUID().toString(),
                "traceId", trace.toString(), "isTest", false, "type", "FIELD", "field", "memo", "valueAfter", "a\u0000b",
                "clientTs", now, "meta", java.util.Map.of("k", "x\u0000y")));
        mvc.perform(as(post("/pc-trace/events"), operatorId, "OPERATOR").contentType(MediaType.APPLICATION_JSON)
                        .content(batch(event(UUID.randomUUID(), trace, "FIELD", now, longVal), secret, bigMeta, nul)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accepted").value(3))
                .andExpect(jsonPath("$.dropped").value(1));
        assertThat(jdbc.queryForObject("SELECT length(value_after) FROM pc_trace_events WHERE event_type='FIELD' AND field='remarks'",
                Integer.class)).isEqualTo(2048);
        assertThat(jdbc.queryForObject("SELECT meta::text FROM pc_trace_events WHERE event_type='CLICK'", String.class))
                .isEqualTo("{\"truncated\": true}");
        assertThat(jdbc.queryForObject("SELECT value_after FROM pc_trace_events WHERE field='memo'", String.class))
                .isEqualTo("ab");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM pc_trace_events WHERE field='pin'", Integer.class)).isZero();
    }

    @Test
    @DisplayName("束が 201 件なら 400・1 行も書かない")
    void batchOver200Rejected() throws Exception {
        String[] events = new String[201];
        UUID trace = UUID.randomUUID();
        for (int i = 0; i < 201; i++) events[i] = event(UUID.randomUUID(), trace, "FIELD", System.currentTimeMillis(), "x");
        mvc.perform(as(post("/pc-trace/events"), operatorId, "OPERATOR").contentType(MediaType.APPLICATION_JSON)
                .content(batch(events))).andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM pc_trace_events", Integer.class)).isZero();
    }

    @Test
    @DisplayName("ADMIN が設定を変えると記録が止まり、変えた人と時刻が残る。範囲外は 400")
    void adminSettingsToggleStopsRecording() throws Exception {
        mvc.perform(as(put("/pc-trace/settings"), adminId, "ADMIN").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"enabled\":false,\"retentionDays\":30}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.retentionDays").value(30))
                .andExpect(jsonPath("$.updatedBy").value("trace-admin"))
                .andExpect(jsonPath("$.updatedAt").exists());
        mvc.perform(as(post("/pc-trace/events"), operatorId, "OPERATOR").contentType(MediaType.APPLICATION_JSON)
                        .content(batch(event(UUID.randomUUID(), UUID.randomUUID(), "FIELD", System.currentTimeMillis(), "x"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.accepted").value(0)).andExpect(jsonPath("$.dropped").value(1));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM pc_trace_events", Integer.class)).isZero();
        mvc.perform(as(put("/pc-trace/settings"), adminId, "ADMIN").contentType(MediaType.APPLICATION_JSON)
                .content("{\"enabled\":true,\"retentionDays\":400}")).andExpect(status().isBadRequest());
    }

    private void insertAged(UUID uid, UUID trace, Long slipId, LocalDateTime receivedAt) {
        jdbc.update("INSERT INTO pc_trace_events (event_uid, trace_id, slip_id, is_test, browser_id, app_version, "
                        + "event_type, client_ts, occurred_at, received_at) VALUES (?, ?, ?, FALSE, ?, 'v1', 'FIELD', 0, ?, ?)",
                uid, trace, slipId, browser, Timestamp.valueOf(receivedAt), Timestamp.valueOf(receivedAt));
    }

    @Test
    @DisplayName("期限（設定の保存日数）を過ぎた件だけ消える: 91 日前は消え、89 日前は残る")
    void purgeExpiredDeletesOlderThanRetention() {
        LocalDateTime now = LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE);
        UUID old = UUID.randomUUID();
        UUID fresh = UUID.randomUUID();
        insertAged(old, UUID.randomUUID(), null, now.minusDays(91));
        insertAged(fresh, UUID.randomUUID(), null, now.minusDays(89));
        service.purgeExpired();
        assertThat(jdbc.queryForList("SELECT event_uid FROM pc_trace_events", UUID.class)).containsExactly(fresh);

        // 保存日数を縮めれば、その日数で効く（記録を閉じていても期限は効く）
        jdbc.update("UPDATE pc_trace_settings SET retention_days = 30, enabled = FALSE");
        service.purgeExpired();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM pc_trace_events", Integer.class)).isZero();
    }

    @Test
    @DisplayName("顧客を消すと、その顧客の伝票に紐付いた軌跡が消える。別の顧客と、伝票に紐付く前の件は残る")
    void deletingCustomerPurgesTracesOfTheirSlips() {
        LocalDateTime now = LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE);
        long a = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('7101', '軌跡 A', now(), now()) RETURNING id", Long.class);
        long b = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('7102', '軌跡 B', now(), now()) RETURNING id", Long.class);
        long slipA = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,status,slip_type,is_test) "
                + "VALUES (880001,CURRENT_TIMESTAMP,?,'軌跡 A','SAVED','PURCHASE',false) RETURNING id", Long.class, a);
        long slipB = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,status,slip_type,is_test) "
                + "VALUES (880002,CURRENT_TIMESTAMP,?,'軌跡 B','SAVED','PURCHASE',false) RETURNING id", Long.class, b);
        UUID ea1 = UUID.randomUUID(), ea2 = UUID.randomUUID(), eb = UUID.randomUUID(), unlinked = UUID.randomUUID();
        UUID traceA = UUID.randomUUID();
        insertAged(ea1, traceA, slipA, now);
        insertAged(ea2, traceA, slipA, now);
        insertAged(UUID.randomUUID(), traceA, null, now); // 同じ軌跡の保存前の件（slip_id NULL）も消える
        insertAged(eb, UUID.randomUUID(), slipB, now);
        insertAged(unlinked, UUID.randomUUID(), null, now);

        customers.delete(a, null);

        assertThat(jdbc.queryForList("SELECT event_uid FROM pc_trace_events", UUID.class))
                .containsExactlyInAnyOrder(eb, unlinked);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customers WHERE id = ?", Integer.class, a)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customers WHERE id = ?", Integer.class, b)).isEqualTo(1);
    }
}
