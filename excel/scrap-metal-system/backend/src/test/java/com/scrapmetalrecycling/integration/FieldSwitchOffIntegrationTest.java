package com.scrapmetalrecycling.integration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 外場の総開関 {@code app.field.enabled}（既定 false）が<b>閉じている</b>とき: 外場の端点は<b>存在せず</b>、
 * {@code /field-agent/*} の JWT 迂回も効かない（実 DB・実 HTTP・本物の職員 JWT）。
 * 対になる「開」は {@link FieldSwitchOnIntegrationTest}。ここでは property を<b>書かない</b>（＝既定のまま）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false"
})
@DisplayName("外場の総開関: 閉（既定）— 端点は存在せず、JWT 迂回も効かない")
class FieldSwitchOffIntegrationTest extends FieldSwitchSupport {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    static final String KEY = UUID.randomUUID() + UUID.randomUUID().toString();
    static final String PEPPER = UUID.randomUUID() + UUID.randomUUID().toString();

    @DynamicPropertySource static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword); r.add("app.auth.jwt-secret", () -> KEY);
        r.add("app.public-price.excel-grant.pepper", () -> PEPPER);
    }

    /** 外場の端末が叩く経路（実際に許可リストへ載っているもの）と、職員側の経路 */
    static final List<String> TERMINAL_PATHS = List.of("/field-agent/join", "/field-agent/qualification",
            "/field-agent/leave", "/field-agent/catalog", "/field-agent/shared-work/business-snapshot-v2",
            "/field-agent/shared-work/create", "/field-agent/shared-work/query",
            "/field-agent/shared-work/remark", "/field-agent/shared-work/history", "/field-agent/shared-work/wait",
            "/field-agent/scale/wait", "/field-agent/scale/take", "/field-agent/scale/discard");
    static final List<String> STAFF_PATHS = List.of("/field-shifts", "/shared-work/context", "/shared-work/query",
            "/field/shared-work/query", "/shared-work/return-to-field", "/shared-work/mark-printed", "/shared-work/handover-from-pc", "/shared-work/pc-edit", "/shared-work/wait");

    @Test
    @DisplayName("母数: 外場の controller 8 つが 1 つも bean にならない")
    void noFieldControllerBeanExists() {
        assertThat(FIELD_CONTROLLERS).hasSize(8);
        assertThat(fieldControllerBeans()).isZero();
    }

    @Test
    @DisplayName("🔴 トークン無し・外場の鍵だけ・壊れた/古い Bearer のどれでも、外場の端末の経路は 401（迂回が効かない）")
    void terminalPathsRejectEveryUnauthenticatedShape() throws Exception {
        // 応用と同じ鍵で署名した<b>期限切れ</b>の職員トークン（本物の「古いトークン」）。鍵が違えば署名で落ちるだけで試験にならない
        String expired = new com.scrapmetalrecycling.util.JwtUtil(KEY, -1_000L).generateToken(1L, "旧", "OPERATOR");
        int checked = 0;
        for (String path : TERMINAL_PATHS) {
            String method = path.equals("/field-agent/qualification") || path.equals("/field-agent/catalog") ? "GET" : "POST";
            String body = "GET".equals(method) ? null : "{}";
            assertThat(send(method, path, null, null, body).statusCode()).as("トークン無し " + path).isEqualTo(401);
            assertThat(send(method, path, null, syntheticFieldKey(), body).statusCode()).as("外場の鍵だけ " + path).isEqualTo(401);
            assertThat(send(method, path, "garbage", syntheticFieldKey(), body).statusCode()).as("壊れた Bearer " + path).isEqualTo(401);
            assertThat(send(method, path, expired, syntheticFieldKey(), body).statusCode()).as("期限切れ Bearer " + path).isEqualTo(401);
            checked += 4;
        }
        assertThat(checked).as("検査した組数").isEqualTo(TERMINAL_PATHS.size() * 4);
    }

    @Test
    @DisplayName("🔴 本物の職員トークンがあっても、外場の端点は存在しない（404）。職員側の経路も同じ")
    void evenAValidStaffTokenFindsNoFieldEndpoint() throws Exception {
        String staff = staffToken("ADMIN");
        for (String path : TERMINAL_PATHS) {
            String method = path.equals("/field-agent/qualification") || path.equals("/field-agent/catalog") ? "GET" : "POST";
            assertThat(send(method, path, staff, null, "GET".equals(method) ? null : "{}").statusCode())
                    .as("職員トークン " + path).isEqualTo(404);
        }
        assertThat(send("GET", "/field-shifts", staff, null, null).statusCode()).isEqualTo(404);
        for (String path : STAFF_PATHS.subList(1, STAFF_PATHS.size())) {
            assertThat(send("POST", path, staff, null, "{}").statusCode()).as("職員トークン " + path).isEqualTo(404);
        }
        assertThat(send("POST", "/field-shifts", staff, null, "{\"mode\":\"LIVE\"}").statusCode()).isEqualTo(404);
    }

    @Test
    @DisplayName("陽性対照: 閉じているのは外場だけ。公開の経路は 200、職員トークンで他の経路は通る")
    void restOfTheApplicationStillWorks() throws Exception {
        assertThat(send("GET", "/auth/branding", null, null, null).statusCode()).isEqualTo(200);
        String staff = staffToken("ADMIN");
        assertThat(send("GET", "/products", staff, null, null).statusCode()).isEqualTo(200);
        assertThat(send("GET", "/products", null, null, null).statusCode()).isEqualTo(401);
    }
}
