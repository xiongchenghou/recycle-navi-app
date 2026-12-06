package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.AuthService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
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
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 取引履歴の一覧（{@code GET /slips/search}）: 証件の列の充填が<b>DB の誤り</b>で落ちても、一覧も序号も出ること（規格 §3.5）。
 *
 * <p>一覧は {@code @Transactional(readOnly = true)} の中にあり、PostgreSQL は 1 文が失敗すると取引ごと abort する。
 * {@code SlipService#enrichIdEvidence} は savepoint（NESTED）で包んでいるので、失敗は savepoint まで戻るだけで、
 * 後ろの {@code enrichSequences} の SQL は通る。savepoint を外して同じ取引の中で握るだけにすると、
 * 序号の SQL が「current transaction is aborted」で落ちる（あちらも握るので一覧は出るが序号が空になる）。</p>
 *
 * <p>単体テスト（{@code SlipServiceIdEvidenceWiringTest}）は取引管理器が無く savepoint の枝を通らない・
 * 投げるのも Java の例外なので、ここで本物の Spring・PG15・HTTP を通す。失敗は表の名前を一時的に変えて起こす
 * （充填の SQL だけが読む表。一覧・序号・認証は読まない）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false"
})
@DisplayName("取引履歴の一覧: 証明書の充填が DB で落ちても一覧と序号は出る（savepoint・本物の PG15）")
class SlipSearchIdEvidenceSavepointIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    static final String KEY = UUID.randomUUID() + UUID.randomUUID().toString();
    static final String PEPPER = UUID.randomUUID() + UUID.randomUUID().toString();
    static final AtomicInteger NUMBER = new AtomicInteger(810000);
    static final LocalDateTime DAY = LocalDateTime.of(2026, 10, 5, 0, 0);

    @DynamicPropertySource static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl);
        r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword);
        r.add("app.auth.jwt-secret", () -> KEY);
        r.add("app.public-price.excel-grant.pepper", () -> PEPPER);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired AuthService auth;
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    String operator;

    @BeforeEach void fixtures() {
        operator = "idsp" + UUID.randomUUID().toString().replace("-", "");
        long customer = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('合成証明書savepoint') RETURNING id", Long.class);
        for (int i = 0; i < 2; i++) {
            long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no, transaction_date, customer_id, customer_name, "
                            + "operator_name, total_net_weight, total_amount, tax_amount, tax_rate, slip_type, status, "
                            + "payment_method) VALUES (?, ?, ?, '合成証明書savepoint', ?, 1, 1000, 0, 10, 'PURCHASE', "
                            + "'PRINTED', 'CASH') RETURNING id",
                    Long.class, NUMBER.incrementAndGet(), DAY.plusHours(9 + i), customer, operator);
            jdbc.update("INSERT INTO slip_legal_ledger(slip_id, slip_no, origin, transacted_on, total_amount, "
                    + "antique_check_method, created_at, updated_at) "
                    + "SELECT id, slip_no, 'WEB', ?, 1000, 'DECLARATION_AND_SIGNATURE', ?, ? FROM slips WHERE id = ?",
                    DAY.toLocalDate(), DAY, DAY, slipId);
        }
    }

    String login() throws Exception {
        String code = "qa" + UUID.randomUUID().toString().replace("-", ""), password = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO operators(name, login_code, password_hash, role, active, must_change_password) "
                + "VALUES ('合成証明書操作員', ?, ?, 'OPERATOR', true, false)", code, auth.hashPassword(password));
        var response = http.send(HttpRequest.newBuilder(uri("/auth/login")).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.createObjectNode().put("loginCode", code)
                        .put("password", password).toString())).build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(200);
        return json.readTree(response.body()).path("token").asText();
    }

    URI uri(String path) {
        return URI.create("http://127.0.0.1:" + port + "/api" + path);
    }

    JsonNode search(String token) throws Exception {
        var response = http.send(HttpRequest.newBuilder(uri("/slips/search?dateFrom=2026-10-05&dateTo=2026-10-05"
                        + "&page=1&size=20&operatorName=" + operator)).timeout(Duration.ofSeconds(20))
                .header("Authorization", "Bearer " + token).GET().build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        return json.readTree(response.body());
    }

    static boolean absent(JsonNode row, String field) {
        return row.path(field).isMissingNode() || row.path(field).isNull();
    }

    @Test
    @DisplayName("対照: 普段は証明書の態と序号が両方載る")
    void normallyBothAreFilled() throws Exception {
        JsonNode list = search(login()).path("list");
        assertThat(list.size()).isEqualTo(2);
        for (JsonNode row : list) {
            assertThat(row.path("idEvidence").asText()).isEqualTo("NONE");
            assertThat(row.path("daySeq").isNumber()).as(row.toString()).isTrue();
            assertThat(row.path("customerSeq").isNumber()).as(row.toString()).isTrue();
        }
    }

    @Test
    @DisplayName("🔴 充填の SQL が DB で落ちても 200・行はそのまま・態は空（「なし」にしない）・序号は載る")
    void idEvidenceSqlFailureKeepsTheListAndSequences() throws Exception {
        String token = login();
        // 充填の SQL（on_file_since の副問い合わせ）だけが読む表。一覧・序号・認証は読まない
        jdbc.execute("ALTER TABLE customer_id_document_audit RENAME TO customer_id_document_audit_hidden");
        JsonNode list;
        try {
            list = search(token).path("list");
        } finally {
            jdbc.execute("ALTER TABLE customer_id_document_audit_hidden RENAME TO customer_id_document_audit");
        }
        assertThat(list.size()).isEqualTo(2);
        for (JsonNode row : list) {
            assertThat(absent(row, "idEvidence")).as("取れなかった頁を「なし」に見せない: " + row).isTrue();
            assertThat(absent(row, "idCheckMethod")).isTrue();
            assertThat(row.path("daySeq").isNumber())
                    .as("savepoint が無いと取引が abort して序号の SQL も落ちる: " + row).isTrue();
            assertThat(row.path("customerSeq").isNumber()).as(row.toString()).isTrue();
        }
        assertThat(list.get(0).path("daySeq").asInt() + list.get(1).path("daySeq").asInt()).isEqualTo(3);
    }
}
