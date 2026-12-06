package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.AuthService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import static org.assertj.core.api.Assertions.assertThat;

/** Real PG/JWT/HTTP query controls; stored states are fixtures, not evidence of physical paper. */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false"
})
class TodayPrintedHistoryReadIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    static final String KEY = UUID.randomUUID() + UUID.randomUUID().toString();
    static final String PEPPER = UUID.randomUUID() + UUID.randomUUID().toString();
    static final AtomicInteger NUMBER = new AtomicInteger(800000);
    static final LocalDateTime DAY = LocalDateTime.of(2026, 9, 16, 0, 0);
    @DynamicPropertySource static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword); r.add("app.auth.jwt-secret", () -> KEY);
        r.add("app.public-price.excel-grant.pepper", () -> PEPPER);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired AuthService auth;
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    String operator;
    List<Long> included;
    long priorTransactionPrintedToday, nextTransactionPrintedToday, saved, voided;
    @BeforeEach void fixtures() {
        operator = "fixture" + UUID.randomUUID().toString().replace("-", "");
        included = new ArrayList<>();
        for (int i = 0; i < 41; i++) included.add(insert(
                i == 40 ? DAY.plusDays(1).minusNanos(1000) : DAY.plusMinutes(i),
                i % 2 == 0 ? "PRINTED" : "LEDGER_CONFIRMED", i + 1,
                i < 2 || i % 3 == 0 ? "SALE" : "PURCHASE", DAY.plusDays(1)));
        priorTransactionPrintedToday = insert(DAY.minusNanos(1000), "PRINTED", 1001, "PURCHASE", DAY.plusHours(12));
        nextTransactionPrintedToday = insert(DAY.plusDays(1), "PRINTED", 1002, "SALE", DAY.plusHours(12));
        saved = insert(DAY.plusHours(12), "SAVED", 1003, "SALE", DAY.plusHours(12));
        voided = insert(DAY.plusHours(13), "VOID", 1004, "PURCHASE", DAY.plusHours(12));
        jdbc.update("UPDATE slips SET continuation_of_slip_id=? WHERE id=?", included.get(0), included.get(1));
    }
    long insert(LocalDateTime transaction, String status, int amount, String type, LocalDateTime printed) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,tax_rate,slip_type,status,payment_method,printed_at,is_test) VALUES (?,?, '合成履歴顧客','8888',?,1,?,0,10,?,?, 'CASH',?,true) RETURNING id",
                Long.class, NUMBER.incrementAndGet(), transaction, operator, amount, type, status, printed);
    }
    String login(String role) throws Exception {
        String code = "qa" + UUID.randomUUID().toString().replace("-", ""), password = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO operators(name,login_code,password_hash,role,active,must_change_password) VALUES ('合成履歴操作員',?,?,?,true,false)", code, auth.hashPassword(password), role);
        var response = http.send(HttpRequest.newBuilder(uri("/auth/login")).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.createObjectNode().put("loginCode", code).put("password", password).toString())).build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(200);
        return json.readTree(response.body()).path("token").asText();
    }
    URI uri(String path) { return URI.create("http://127.0.0.1:" + port + "/api" + path); }
    HttpResponse<String> get(String path, String token) throws Exception {
        return http.send(HttpRequest.newBuilder(uri(path)).timeout(Duration.ofSeconds(20))
                .header("Authorization", "Bearer " + token).GET().build(), HttpResponse.BodyHandlers.ofString());
    }
    JsonNode search(int page, String token, String status) throws Exception {
        var response = get("/slips/search?dateFrom=2026-09-16&dateTo=2026-09-16&page=" + page
                + "&size=20&operatorName=" + operator + "&status=" + status + "&sortBy=totalAmount&sortDir=desc", token);
        assertThat(response.statusCode()).isEqualTo(200);
        return json.readTree(response.body());
    }
    String businessState() throws Exception {
        var rows = new LinkedHashMap<String, Object>();
        for (String table : List.of("slips", "slip_items", "counter_sessions", "counter_session_slips", "counter_signatures",
                "slip_print_snapshots", "print_logs", "print_tasks", "slip_agent_print_jobs", "cash_ledger_entries", "slip_audit_log", "customers", "slip_drafts", "company_settings"))
            rows.put(table, jdbc.queryForList("SELECT to_jsonb(t)::text AS row FROM " + table + " t ORDER BY to_jsonb(t)::text"));
        return json.writeValueAsString(rows);
    }
    List<Long> ids(JsonNode result) {
        var ids = new ArrayList<Long>(); result.path("list").forEach(row -> ids.add(row.path("id").asLong())); return ids;
    }
    @ParameterizedTest @ValueSource(strings = {"OPERATOR", "ADMIN"})
    void completedQueryFiltersBeforeRealPaginationForBothRolesWithoutWriting(String role) throws Exception {
        String token = login(role), before = businessState();
        var first = search(1, token, "COMPLETED"); var second = search(2, token, "COMPLETED"); var third = search(3, token, "COMPLETED");
        assertThat(first.path("total").asInt()).isEqualTo(41);
        assertThat(first.path("totalPages").asInt()).isEqualTo(3);
        assertThat(first.path("list").size()).isEqualTo(20); assertThat(second.path("list").size()).isEqualTo(20);
        assertThat(third.path("list").size()).isEqualTo(1);
        var all = new ArrayList<Long>(); all.addAll(ids(first)); all.addAll(ids(second)); all.addAll(ids(third));
        var expected = new ArrayList<>(included); java.util.Collections.reverse(expected);
        assertThat(all).containsExactlyElementsOf(expected);
        for (var result : List.of(first, second, third)) for (var row : result.path("list"))
            assertThat(row.path("status").asText()).isIn("PRINTED", "LEDGER_CONFIRMED");
        assertThat(businessState()).isEqualTo(before);
    }
    @Test void completionUsesTransactionDayEndpointsRatherThanPrintedDayOrOtherStates() throws Exception {
        String token = login("OPERATOR"), before = businessState();
        var result = search(1, token, "COMPLETED");
        var all = new ArrayList<Long>(); all.addAll(ids(result)); all.addAll(ids(search(2, token, "COMPLETED"))); all.addAll(ids(search(3, token, "COMPLETED")));
        assertThat(all).contains(included.get(0), included.get(40))
                .doesNotContain(priorTransactionPrintedToday, nextTransactionPrintedToday, saved, voided);
        // Existing SAVED and VOID searches still work; no persistent COMPLETED state is written.
        assertThat(ids(search(1, token, "SAVED"))).containsExactly(saved);
        assertThat(ids(search(1, token, "VOID"))).containsExactly(voided);
        assertThat(businessState()).isEqualTo(before);
    }
    @Test void findingAContinuationDoesNotCollapseOrRewriteTheExistingBundle() throws Exception {
        String token = login("OPERATOR"), before = businessState();
        var response = get("/slips/" + included.get(1) + "/continuation-group", token);
        assertThat(response.statusCode()).isEqualTo(200);
        var group = json.readTree(response.body());
        assertThat(group.path("rootSlipId").asLong()).isEqualTo(included.get(0));
        assertThat(group.path("slips").size()).isEqualTo(2);
        assertThat(group.path("slips").get(0).path("id").asLong()).isEqualTo(included.get(0));
        assertThat(group.path("slips").get(1).path("id").asLong()).isEqualTo(included.get(1));
        assertThat(businessState()).isEqualTo(before);
    }
}
