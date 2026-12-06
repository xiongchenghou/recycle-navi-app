package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.NotificationService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;

/**
 * 🔴 操作員管理の改版（V222〔仮番〕・裁定 305〔仮番〕）を実 DB・実 HTTP・本物のログインで通す。
 *
 * <p>停止・役割の変更・パスワード再設定・強制ログアウトは<b>次のリクエストで</b>その人だけを理由つきの 401 にする
 * （以前は次の朝 4:00 まで旧い権限で通っていた）。ほかの人は落ちない。自分の「ほかの端末をログアウト」は本機を落とさない。
 * 誰が誰を変えたかは変更の記録に残り、パスワードの値は残らない。ログインの記録・初めての端末の Slack も通す。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false"
})
@DisplayName("操作員管理: 止めた人は次のリクエストで理由つきで落ちる・記録が残る（実 DB）")
class OperatorSessionRevocationIntegrationTest {

    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    static final String KEY = UUID.randomUUID() + UUID.randomUUID().toString();
    static final String PEPPER = UUID.randomUUID() + UUID.randomUUID().toString();

    @DynamicPropertySource static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword); r.add("app.auth.jwt-secret", () -> KEY);
        r.add("app.public-price.excel-grant.pepper", () -> PEPPER);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired AuthService auth;
    @MockitoSpyBean NotificationService notifications;
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    record Account(long id, String loginCode, String password, String name) {}

    Account account(String role) {
        String code = "os" + UUID.randomUUID().toString().replace("-", "").substring(0, 20);
        String name = "合成" + code.substring(2, 10);
        String password = UUID.randomUUID().toString();
        long id = jdbc.queryForObject("INSERT INTO operators(name,login_code,password_hash,role,active,must_change_password) "
                + "VALUES (?,?,?,?,true,false) RETURNING id", Long.class, name, code, auth.hashPassword(password), role);
        return new Account(id, code, password, name);
    }

    HttpResponse<String> login(Account a, String password, String deviceId) throws Exception {
        var body = json.createObjectNode().put("loginCode", a.loginCode()).put("password", password);
        if (deviceId != null) body.put("deviceId", deviceId);
        return send("POST", "/auth/login", null, body.toString());
    }

    String token(Account a) throws Exception {
        return token(a, "dev" + UUID.randomUUID().toString().replace("-", ""));
    }

    String token(Account a, String deviceId) throws Exception {
        HttpResponse<String> r = login(a, a.password(), deviceId);
        assertThat(r.statusCode()).as("ログイン " + a.loginCode()).isEqualTo(200);
        return json.readTree(r.body()).path("token").asText();
    }

    HttpResponse<String> send(String method, String path, String bearer, String body) throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api" + path)).timeout(Duration.ofSeconds(30))
                .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36");
        if (bearer != null) b.header("Authorization", "Bearer " + bearer);
        if (body != null) b.header("Content-Type", "application/json");
        b.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    /** ログイン済みなら誰でも通る端点（自分の情報） */
    int me(String token) throws Exception {
        return send("GET", "/auth/me", token, null).statusCode();
    }

    JsonNode revokedBody(HttpResponse<String> r) throws Exception {
        assertThat(r.statusCode()).isEqualTo(401);
        JsonNode b = json.readTree(r.body());
        assertThat(b.path("code").asText()).isEqualTo("SESSION_REVOKED");
        return b;
    }

    long changeRows(long targetId, String action) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM operator_change_events WHERE target_id = ? AND action = ?",
                Long.class, targetId, action);
    }

    @Test
    @DisplayName("🔴 停止: 開いていた端末は次のリクエストで 401（DEACTIVATED）・ほかの人は落ちない・記録に誰が")
    void deactivateKicksOnlyThatPerson() throws Exception {
        Account admin = account("ADMIN");
        Account op = account("OPERATOR");
        Account other = account("OPERATOR");
        String tAdmin = token(admin), tOp = token(op), tOther = token(other);
        assertThat(me(tOp)).as("止める前は通る（対照）").isEqualTo(200);

        assertThat(send("PATCH", "/operators/" + op.id() + "/active", tAdmin, "{\"active\":false}").statusCode()).isEqualTo(200);

        JsonNode b = revokedBody(send("GET", "/auth/me", tOp, null));
        assertThat(b.path("reason").asText()).isEqualTo("DEACTIVATED");
        assertThat(me(tOther)).as("止めていない人は落ちない").isEqualTo(200);
        assertThat(me(tAdmin)).as("押した管理者も落ちない").isEqualTo(200);
        assertThat(changeRows(op.id(), "DEACTIVATE")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT actor_login_code FROM operator_change_events WHERE target_id = ? AND action = 'DEACTIVATE'",
                String.class, op.id())).isEqualTo(admin.loginCode());

        // 再開しても、止める前のトークンは戻らない（世代は下げない）
        assertThat(send("PATCH", "/operators/" + op.id() + "/active", tAdmin, "{\"active\":true}").statusCode()).isEqualTo(200);
        assertThat(send("GET", "/auth/me", tOp, null).statusCode()).isEqualTo(401);
        assertThat(me(token(op))).as("再開後に入り直せば使える").isEqualTo(200);
        assertThat(changeRows(op.id(), "REACTIVATE")).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 役割の変更: 旧い管理者トークンは 401（ROLE_CHANGED・ADMIN→OPERATOR）・同じ役割の押し直しは誰も落とさない")
    void roleChangeKicksWithDetail() throws Exception {
        Account admin = account("ADMIN");
        Account demoted = account("ADMIN");
        String tAdmin = token(admin), tDemoted = token(demoted);
        assertThat(send("GET", "/operators/manage", tDemoted, null).statusCode()).as("降格前は管理画面が開く（対照）").isEqualTo(200);

        assertThat(send("PATCH", "/operators/" + demoted.id() + "/role", tAdmin, "{\"role\":\"ADMIN\"}").statusCode()).isEqualTo(200);
        assertThat(me(tDemoted)).as("同じ役割を押し直しただけでは落とさない").isEqualTo(200);
        assertThat(changeRows(demoted.id(), "ROLE")).isZero();

        assertThat(send("PATCH", "/operators/" + demoted.id() + "/role", tAdmin, "{\"role\":\"OPERATOR\"}").statusCode()).isEqualTo(200);
        JsonNode b = revokedBody(send("GET", "/operators/manage", tDemoted, null));
        assertThat(b.path("reason").asText()).isEqualTo("ROLE_CHANGED");
        assertThat(b.path("detail").asText()).isEqualTo("ADMIN→OPERATOR");
        // 入り直すと新しい役割（管理画面は 403）
        String fresh = token(demoted);
        assertThat(send("GET", "/operators/manage", fresh, null).statusCode()).isEqualTo(403);
        assertThat(changeRows(demoted.id(), "ROLE")).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 パスワード再設定: 旧いトークンは 401（PASSWORD_RESET）・記録にパスワードの値は無い・自分には使えない")
    void passwordResetKicksAndNeverRecordsValue() throws Exception {
        Account admin = account("ADMIN");
        Account op = account("OPERATOR");
        String tAdmin = token(admin), tOp = token(op);
        String temp = "temp-" + UUID.randomUUID();

        assertThat(send("POST", "/operators/" + op.id() + "/reset-password", tAdmin,
                json.createObjectNode().put("password", temp).toString()).statusCode()).isEqualTo(200);
        assertThat(revokedBody(send("GET", "/auth/me", tOp, null)).path("reason").asText()).isEqualTo("PASSWORD_RESET");
        assertThat(login(op, temp, null).statusCode()).as("仮のパスワードで入れる").isEqualTo(200);

        String recorded = jdbc.queryForObject("SELECT COALESCE(before_value::text,'') || COALESCE(after_value::text,'') "
                + "FROM operator_change_events WHERE target_id = ? AND action = 'PASSWORD_RESET'", String.class, op.id());
        assertThat(recorded).doesNotContain(temp);

        assertThat(send("POST", "/operators/" + admin.id() + "/reset-password", tAdmin,
                json.createObjectNode().put("password", temp).toString()).statusCode())
                .as("自分に仮のパスワードを付けると今の端末ごと締め出す").isEqualTo(400);
        assertThat(me(tAdmin)).isEqualTo(200);
    }

    @Test
    @DisplayName("🔴 強制ログアウト: 他人は全端末 401（LOGGED_OUT_BY_ADMIN）＋ログインの記録に灰の 1 行・自分は本機だけ残る")
    void forcedLogoutAndSelfLogout() throws Exception {
        Account admin = account("ADMIN");
        Account op = account("OPERATOR");
        String tAdmin = token(admin), tAdminOtherPc = token(admin), tOp1 = token(op), tOp2 = token(op);

        assertThat(send("POST", "/operators/" + op.id() + "/logout", tAdmin, null).statusCode()).isEqualTo(200);
        assertThat(revokedBody(send("GET", "/auth/me", tOp1, null)).path("reason").asText()).isEqualTo("LOGGED_OUT_BY_ADMIN");
        assertThat(send("GET", "/auth/me", tOp2, null).statusCode()).as("2 台目も").isEqualTo(401);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM operator_login_events WHERE operator_id = ? AND result = 'FORCED_LOGOUT' "
                + "AND actor_login_code = ?", Long.class, op.id(), admin.loginCode())).isEqualTo(1);

        HttpResponse<String> self = send("POST", "/operators/" + admin.id() + "/logout", tAdmin, null);
        assertThat(self.statusCode()).isEqualTo(200);
        String renewed = json.readTree(self.body()).path("token").asText();
        assertThat(renewed).isNotBlank();
        assertThat(me(renewed)).as("本機は新しいトークンで続く").isEqualTo(200);
        assertThat(revokedBody(send("GET", "/auth/me", tAdminOtherPc, null)).path("reason").asText())
                .as("ほかの端末は落ちる").isEqualTo("LOGGED_OUT_BY_SELF");
    }

    @Test
    @DisplayName("ログインの記録: 成功も失敗も 1 行・ID は平文で置かない・IP は伏せて返す・初めての端末だけ Slack")
    void loginEventsAndNewDeviceSlack() throws Exception {
        Account admin = account("ADMIN");
        Account op = account("OPERATOR");
        String tAdmin = token(admin);
        String firstPc = "pc-first-" + UUID.randomUUID().toString().substring(0, 8);
        String secondPc = "pc-second-" + UUID.randomUUID().toString().substring(0, 8);

        token(op, firstPc);    // 最初の成功: 記録を始めた日に全員が「初めて」にならないよう数えない
        token(op, firstPc);    // 同じ端末
        verify(notifications, after(500).never()).sendSecurityAlert(argThat(m -> m.contains(op.name())));
        token(op, secondPc);   // 以前の成功があって、この端末は初めて
        verify(notifications, timeout(5000)).sendSecurityAlert(argThat(m ->
                m.startsWith("初めての端末でログインしました") && m.contains(op.name() + "（操作員）")
                        && m.contains("Chrome・Windows") && m.contains("/settings/operators")
                        && !m.contains("127.0.0.1") && !m.contains("*")));

        assertThat(login(op, "wrong-password", firstPc).statusCode()).isEqualTo(401);

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM operator_login_events WHERE operator_id = ? AND result = 'SUCCESS'",
                Long.class, op.id())).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM operator_login_events WHERE operator_id = ? AND new_device",
                Long.class, op.id())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM operator_login_events WHERE operator_id = ? AND result = 'BAD_PASSWORD'",
                Long.class, op.id())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM operator_login_events WHERE login_code_hash = ?",
                Long.class, op.loginCode())).as("ID の平文は置かない").isZero();

        HttpResponse<String> list = send("GET", "/operators/login-events?days=1&operatorId=" + op.id(), tAdmin, null);
        assertThat(list.statusCode()).isEqualTo(200);
        JsonNode body = json.readTree(list.body());
        assertThat(body.path("events").size()).isEqualTo(4);
        // 一人に絞ったら摘要もその人の数（管理者のログイン 1 回を混ぜない）
        assertThat(body.path("summary").path("success").asLong()).isEqualTo(3);
        assertThat(body.path("summary").path("failed").asLong()).isEqualTo(1);
        assertThat(body.path("summary").path("newDevices").asLong()).isEqualTo(1);
        JsonNode everyone = json.readTree(send("GET", "/operators/login-events?days=1", tAdmin, null).body());
        assertThat(everyone.path("summary").path("success").asLong()).as("絞らなければ全員（管理者の分も入る）")
                .isGreaterThanOrEqualTo(4);
        assertThat(body.path("since").isNull()).as("記録の始まり（V222 の適用時刻）を返す").isFalse();
        for (JsonNode e : body.path("events")) {
            assertThat(e.path("ip").asText()).isEqualTo("127.xx.xx.1");
        }
        assertThat(send("GET", "/operators/login-events", token(op), null).statusCode()).as("管理者だけ").isEqualTo(403);
    }

    @Test
    @DisplayName("名前を変える: 旧い名前の伝票も 30 日の数に入る・ほかの人の名前は使えない・特別アカウントは他人が変えられない")
    void renameKeepsFormerNameAndGuards() throws Exception {
        Account admin = account("ADMIN");
        Account op = account("OPERATOR");
        Account other = account("OPERATOR");
        String tAdmin = token(admin);
        long customer = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('合成客') RETURNING id", Long.class);
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,status,slip_type,is_test,operator_name) "
                + "VALUES (?,CURRENT_TIMESTAMP,?,'合成客','PRINTED','PURCHASE',false,?)",
                870000 + (int) (op.id() % 9000), customer, op.name());

        assertThat(send("PATCH", "/operators/" + op.id() + "/name", tAdmin,
                json.createObjectNode().put("name", other.name()).toString()).statusCode())
                .as("ほかの人の今の名前").isEqualTo(409);
        String renamed = "改名" + op.loginCode().substring(2, 10);
        assertThat(send("PATCH", "/operators/" + op.id() + "/name", tAdmin,
                json.createObjectNode().put("name", renamed).toString()).statusCode()).isEqualTo(200);

        JsonNode detail = json.readTree(send("GET", "/operators/" + op.id() + "/detail", tAdmin, null).body());
        assertThat(detail.path("name").asText()).isEqualTo(renamed);
        assertThat(detail.path("formerNames").get(0).path("name").asText()).isEqualTo(op.name());
        assertThat(detail.path("slips30d").asLong()).as("旧い名前で切った伝票も数える").isEqualTo(1);
        assertThat(detail.path("deletable").asBoolean()).as("旧い名前の伝票も削除の門で止まる").isFalse();

        assertThat(send("PATCH", "/operators/" + other.id() + "/name", tAdmin,
                json.createObjectNode().put("name", op.name()).toString()).statusCode())
                .as("ほかの人の以前の名前も使えない").isEqualTo(409);

        Account emg = account("ADMIN");
        jdbc.update("INSERT INTO operator_capabilities(login_code, capability, note) VALUES (?, 'EMERGENCY_LOCK', 'test')", emg.loginCode());
        assertThat(send("PATCH", "/operators/" + emg.id() + "/name", tAdmin,
                json.createObjectNode().put("name", "乗っ取り").toString()).statusCode()).isEqualTo(403);
        assertThat(send("POST", "/operators/" + emg.id() + "/logout", tAdmin, null).statusCode()).isEqualTo(403);
        assertThat(send("PATCH", "/operators/" + emg.id() + "/login-code", token(emg),
                "{\"loginCode\":\"emg-new\"}").statusCode()).as("ID は本人でも変えられない").isEqualTo(403);
    }

    @Test
    @DisplayName("ログイン ID を変える: 「できること」が新しい ID に付いて来る・旧い ID では入れない・新しい ID で入れる")
    void loginCodeChangeMovesCapabilities() throws Exception {
        Account admin = account("ADMIN");
        Account op = account("OPERATOR");
        String tAdmin = token(admin);
        assertThat(send("POST", "/operators/" + op.id() + "/capabilities", tAdmin,
                "{\"capability\":\"CASH_FUND_MANAGE\"}").statusCode()).isEqualTo(200);
        String newCode = "nc" + op.loginCode().substring(2, 14);

        assertThat(send("PATCH", "/operators/" + op.id() + "/login-code", tAdmin,
                json.createObjectNode().put("loginCode", admin.loginCode()).toString()).statusCode())
                .as("使われている ID").isEqualTo(400);
        assertThat(send("PATCH", "/operators/" + op.id() + "/login-code", tAdmin,
                json.createObjectNode().put("loginCode", newCode).toString()).statusCode()).isEqualTo(200);

        assertThat(jdbc.queryForList("SELECT capability FROM operator_capabilities WHERE login_code = ? AND revoked_at IS NULL",
                String.class, newCode)).containsExactly("CASH_FUND_MANAGE");
        assertThat(login(op, op.password(), null).statusCode()).as("旧い ID").isEqualTo(401);
        assertThat(login(new Account(op.id(), newCode, op.password(), op.name()), op.password(), null).statusCode()).isEqualTo(200);
        assertThat(changeRows(op.id(), "LOGIN_CODE")).isEqualTo(1);
        assertThat(changeRows(op.id(), "CAPABILITY_GRANT")).isEqualTo(1);

        HttpResponse<String> changes = send("GET", "/operators/change-events?operatorId=" + op.id(), tAdmin, null);
        JsonNode events = json.readTree(changes.body()).path("events");
        assertThat(events.get(0).path("action").asText()).isEqualTo("LOGIN_CODE");
        assertThat(events.get(0).path("after").path("loginCode").asText()).isEqualTo(newCode);
        verify(notifications, never()).sendSecurityAlert(argThat(m -> m.contains("緊急ロック")));
    }

    @Test
    @DisplayName("ログイン ID を変える: 新しい ID に前の人の権限の記録が残っていれば 409 と理由（500 にしない・引き継がない・何も書かない）")
    void loginCodeChangeRefusesLeftoverRows() throws Exception {
        Account admin = account("ADMIN");
        Account op = account("OPERATOR");
        String tAdmin = token(admin);
        assertThat(send("POST", "/operators/" + op.id() + "/capabilities", tAdmin,
                "{\"capability\":\"CASH_FUND_MANAGE\"}").statusCode()).isEqualTo(200);
        // 誰のものでもない ID に、前の人の権限が残っている（#1800 より前に ID を変えた人の取り残し等）
        String leftover = "lo" + op.loginCode().substring(2, 14);
        jdbc.update("INSERT INTO operator_capabilities(login_code, capability, note) VALUES (?, 'CASH_FUND_MANAGE', 'test')", leftover);

        HttpResponse<String> r = send("PATCH", "/operators/" + op.id() + "/login-code", tAdmin,
                json.createObjectNode().put("loginCode", leftover).toString());
        assertThat(r.statusCode()).as("撞号で 500 にしない").isEqualTo(409);
        assertThat(json.readTree(r.body()).path("message").asText())
                .contains(leftover).contains("権限の記録").contains("別のログインID");

        assertThat(jdbc.queryForObject("SELECT login_code FROM operators WHERE id = ?", String.class, op.id()))
                .as("ID は変わらない").isEqualTo(op.loginCode());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM operator_capabilities WHERE login_code = ?", Long.class, op.loginCode()))
                .as("本人の権限はそのまま").isEqualTo(1L);
        assertThat(changeRows(op.id(), "LOGIN_CODE")).as("変更の記録も残さない").isZero();
        assertThat(login(op, op.password(), null).statusCode()).as("旧い ID のまま入れる").isEqualTo(200);
    }

    @Test
    @DisplayName("操作員を新しく作る: 前の人の権限の記録が残っている ID なら 409 と理由（作らない・権限を引き継がない）")
    void createRefusesLeftoverRows() throws Exception {
        Account admin = account("ADMIN");
        String tAdmin = token(admin);
        String leftover = "lc" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        jdbc.update("INSERT INTO operator_capabilities(login_code, capability, note) VALUES (?, 'PRICE_PUBLISH', 'test')", leftover);
        String body = json.createObjectNode().put("name", "合成 新人").put("loginCode", leftover)
                .put("password", UUID.randomUUID().toString()).put("role", "OPERATOR").toString();

        HttpResponse<String> r = send("POST", "/operators", tAdmin, body);
        assertThat(r.statusCode()).as("前の人の権限を黙って引き継がせない").isEqualTo(409);
        assertThat(json.readTree(r.body()).path("message").asText())
                .contains(leftover).contains("権限の記録").contains("別のログインID");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM operators WHERE login_code = ?", Long.class, leftover))
                .as("作らない").isZero();

        // 【陽性対照】残りの無い ID なら作れる（この要求の形が正しいことの証明）
        String fresh = "lf" + leftover.substring(2);
        assertThat(send("POST", "/operators", tAdmin, body.replace(leftover, fresh)).statusCode()).isEqualTo(200);
    }
}
