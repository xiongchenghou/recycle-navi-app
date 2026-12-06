package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.LoginLockService;
import com.scrapmetalrecycling.service.NotificationService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.AfterEach;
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
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/**
 * 🔴 緊急ロック（V219・大王 2026-11-20）を実 DB・実 HTTP・本物のログインで通す。
 *
 * <p>押した瞬間に: 他の人のログインは 423（ロック中）・特別アカウントの他の端末は 401（世代切れ）・
 * 押した端末だけ新しいトークンで続けられる・ロック中は特別アカウント以外ログインできない・
 * 受付 iPad／照会端末の通路は 423・常駐代理（スキャナ）の通路は止めない。
 * 解除はパスワードを打ち直したときだけ。他の管理者は特別アカウントのパスワードを変えられない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false"
})
@DisplayName("緊急ロック: 押すと全員が切れ、特別アカウントがパスワードで戻す（実 DB）")
class EmergencyLockIntegrationTest {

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
    @Autowired LoginLockService loginLocks;
    @Autowired com.scrapmetalrecycling.service.AuthTokenEpochService epochs;
    @Autowired org.springframework.transaction.PlatformTransactionManager txManager;
    /** Slack は実物を通す（試験 DB は Slack 無効なので外へは出ない）。呼ばれた本文だけ見る */
    @MockitoSpyBean NotificationService notifications;
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    /** 同じ PG を他の試験と共有するので、ロックを残さない */
    @AfterEach void unlockForOtherTests() {
        jdbc.update("UPDATE emergency_lockdown SET locked = FALSE WHERE id = 1");
    }

    record Account(long id, String loginCode, String password) {}

    Account account(String role, boolean emergency) {
        String code = "el" + UUID.randomUUID().toString().replace("-", "").substring(0, 20);
        String password = UUID.randomUUID().toString();
        long id = jdbc.queryForObject("INSERT INTO operators(name,login_code,password_hash,role,active,must_change_password) "
                + "VALUES ('合成操作員',?,?,?,true,false) RETURNING id", Long.class, code, auth.hashPassword(password), role);
        if (emergency) {
            jdbc.update("INSERT INTO operator_capabilities(login_code, capability, note) VALUES (?, 'EMERGENCY_LOCK', 'test')", code);
        }
        return new Account(id, code, password);
    }

    HttpResponse<String> login(Account a, String password) throws Exception {
        return send("POST", "/auth/login", null,
                json.createObjectNode().put("loginCode", a.loginCode()).put("password", password).toString(), null);
    }

    String token(Account a) throws Exception {
        HttpResponse<String> r = login(a, a.password());
        assertThat(r.statusCode()).as("ログイン " + a.loginCode()).isEqualTo(200);
        return json.readTree(r.body()).path("token").asText();
    }

    HttpResponse<String> send(String method, String path, String bearer, String body, String[] headers) throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api" + path)).timeout(Duration.ofSeconds(30));
        if (bearer != null) b.header("Authorization", "Bearer " + bearer);
        if (headers != null) b.headers(headers);
        if (body != null) b.header("Content-Type", "application/json");
        b.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    boolean lockedInDb() {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT locked FROM emergency_lockdown WHERE id = 1", Boolean.class));
    }

    @Test
    @DisplayName("🔴 押す→全員 423・特別アカウントの他端末 401・押した端末は続行・ログイン不可・端末止め・代理は通す→パスワードで解除")
    void lockKicksEveryoneAndOnlyPasswordUnlocks() throws Exception {
        Account emg = account("ADMIN", true);
        Account adm = account("ADMIN", false);
        Account op = account("OPERATOR", false);
        String tEmg = token(emg), tEmgOtherPc = token(emg), tAdm = token(adm), tOp = token(op);

        // 普通の管理者は見ることも押すこともできない
        assertThat(send("GET", "/emergency-lock/status", tAdm, null, null).statusCode()).isEqualTo(403);
        assertThat(send("POST", "/emergency-lock/lock", tAdm, null, null).statusCode()).isEqualTo(403);
        assertThat(lockedInDb()).isFalse();
        // ロック前は普通に使える（対照）
        assertThat(send("GET", "/operators/manage", tAdm, null, null).statusCode()).isEqualTo(200);

        HttpResponse<String> locked = send("POST", "/emergency-lock/lock", tEmg, null, null);
        assertThat(locked.statusCode()).isEqualTo(200);
        JsonNode lockedBody = json.readTree(locked.body());
        assertThat(lockedBody.path("locked").asBoolean()).isTrue();
        String tEmgNew = lockedBody.path("token").asText();
        assertThat(tEmgNew).isNotBlank();
        assertThat(lockedInDb()).isTrue();
        // Slack（大王卡答「发」）: 誰が押したか。環境名・mrkdwn の * は載せない（裁定 97）
        verify(notifications).sendSecurityAlert(argThat(m -> m.contains("緊急ロックが押されました")
                && m.contains(emg.loginCode()) && !m.contains("*") && !m.contains("Web-Prod")));

        // 他の人は「ロック中」（423・lockdown:true）
        for (String t : new String[]{tAdm, tOp}) {
            HttpResponse<String> r = send("GET", "/operators/manage", t, null, null);
            assertThat(r.statusCode()).isEqualTo(423);
            assertThat(json.readTree(r.body()).path("lockdown").asBoolean()).isTrue();
        }
        // 特別アカウントの別の端末（忘れて開けたままの PC）も落ちる。世代切れなので 401
        assertThat(send("GET", "/emergency-lock/status", tEmgOtherPc, null, null).statusCode()).isEqualTo(401);
        // 押した端末だけ続けられる
        HttpResponse<String> st = send("GET", "/emergency-lock/status", tEmgNew, null, null);
        assertThat(st.statusCode()).isEqualTo(200);
        assertThat(json.readTree(st.body()).path("events").get(0).path("action").asText()).isEqualTo("LOCK");

        // ロック中は正しいパスワードでもトークンを渡さない（特別アカウントは入れる）
        HttpResponse<String> admLogin = login(adm, adm.password());
        assertThat(admLogin.statusCode()).isEqualTo(423);
        assertThat(json.readTree(admLogin.body()).has("token")).isFalse();
        assertThat(login(emg, emg.password()).statusCode()).isEqualTo(200);

        // 受付 iPad・照会端末の通路は止める。常駐代理（スキャナ）は止めない
        assertThat(send("POST", "/counter-agent/poll", null, "{}", new String[]{"X-Counter-Key", "x"}).statusCode()).isEqualTo(423);
        assertThat(send("POST", "/company-lookup/activate", null, "{}", null).statusCode()).isEqualTo(423);
        assertThat(send("POST", "/field-agent/shared-work/presence", null, "{}", null).statusCode())
                .as("外場端末も止める").isEqualTo(423);
        // 常駐代理は自分の鍵の通路のまま（鍵が偽物なので 401/403 だが、ロックの 423 にはならない）
        String[][] agents = {
                {"/scanner-agent/poll", "X-Scanner-Key"},
                {"/yard-agent/heartbeat", "X-Yard-Key"},
                {"/scale-agent/reading", "X-Scale-Key"},
                {"/camera-agent/commands", "X-Camera-Key"},
                {"/store-agent/heartbeat", "X-Store-Agent-Key"},
                {"/slips/vba-sync", "X-Vba-Key"},
        };
        for (String[] a : agents) {
            assertThat(send("POST", a[0], null, "{}", new String[]{a[1], "x"}).statusCode())
                    .as("常駐代理 " + a[0] + " はロックで止めない").isNotEqualTo(423);
        }

        // 解除: パスワード違いは解けない
        HttpResponse<String> wrong = send("POST", "/emergency-lock/unlock", tEmgNew,
                json.createObjectNode().put("password", "wrong-" + UUID.randomUUID()).toString(), null);
        assertThat(wrong.statusCode()).isEqualTo(400);
        assertThat(lockedInDb()).isTrue();
        verify(notifications, never()).sendSecurityAlert(argThat(m -> m.contains("解除")));

        HttpResponse<String> ok = send("POST", "/emergency-lock/unlock", tEmgNew,
                json.createObjectNode().put("password", emg.password()).toString(), null);
        assertThat(ok.statusCode()).isEqualTo(200);
        assertThat(lockedInDb()).isFalse();
        verify(notifications).sendSecurityAlert(argThat(m -> m.contains("緊急ロックが解除されました")
                && m.contains(emg.loginCode())));

        // 解除後: 各自は元のパスワードで入れる。古いトークンは死んだまま
        assertThat(send("GET", "/operators/manage", tAdm, null, null).statusCode()).isEqualTo(401);
        String tAdmAgain = token(adm);
        assertThat(send("GET", "/operators/manage", tAdmAgain, null, null).statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM emergency_lockdown_events WHERE login_code = ?",
                Integer.class, emg.loginCode())).isEqualTo(2);
    }

    @Test
    @DisplayName("🔴 他の管理者は特別アカウントのパスワード・ロール・有効/無効・削除を変えられない（本人は変えられる）")
    void otherAdminsCannotTakeOverTheEmergencyAccount() throws Exception {
        Account emg = account("ADMIN", true);
        Account adm = account("ADMIN", false);
        Account plain = account("OPERATOR", false);
        String tAdm = token(adm);
        String newPw = json.createObjectNode().put("password", "Newpass-" + UUID.randomUUID()).toString();

        assertThat(send("POST", "/operators/" + emg.id() + "/reset-password", tAdm, newPw, null).statusCode()).isEqualTo(403);
        assertThat(send("PATCH", "/operators/" + emg.id() + "/role", tAdm,
                json.createObjectNode().put("role", "OPERATOR").toString(), null).statusCode()).isEqualTo(403);
        assertThat(send("PATCH", "/operators/" + emg.id() + "/active", tAdm,
                json.createObjectNode().put("active", false).toString(), null).statusCode()).isEqualTo(403);
        assertThat(send("DELETE", "/operators/" + emg.id(), tAdm, null, null).statusCode()).isEqualTo(403);
        // 元のパスワードのまま
        assertThat(login(emg, emg.password()).statusCode()).isEqualTo(200);
        // 本人でも「今のパスワードを問わない」管理の再設定口は使えない（開いたままの端末に居座った人が付け替えて解除できる）
        String tEmg = token(emg);
        assertThat(send("POST", "/operators/" + emg.id() + "/reset-password", tEmg, newPw, null).statusCode()).isEqualTo(403);
        assertThat(login(emg, emg.password()).statusCode()).isEqualTo(200);

        // 対照: 普通の人のパスワードは今までどおり変えられる
        assertThat(send("POST", "/operators/" + plain.id() + "/reset-password", tAdm, newPw, null).statusCode()).isEqualTo(200);
        // 一覧には札が出る
        JsonNode list = json.readTree(send("GET", "/operators/manage", tAdm, null, null).body());
        boolean tagged = false;
        for (JsonNode row : list) {
            if (row.path("id").asLong() == emg.id()) tagged = row.path("emergencyLock").asBoolean();
        }
        assertThat(tagged).isTrue();
    }

    @Test
    @DisplayName("🔴 紙の回復コード: 本人がパスワードを打ち直して発行→ロック中でもコードでパスワードを付け直せる・1 回きり・他人や偽コードは通らない")
    void paperRecoveryCodeResetsTheEmergencyPasswordOnce() throws Exception {
        Account emg = account("ADMIN", true);
        Account adm = account("ADMIN", false);
        String tEmg = token(emg), tAdm = token(adm);
        String pw = json.createObjectNode().put("password", emg.password()).toString();

        // 普通の管理者は発行できない・本人でもパスワード違いは発行できない
        assertThat(send("POST", "/emergency-lock/recovery-code", tAdm,
                json.createObjectNode().put("password", adm.password()).toString(), null).statusCode()).isEqualTo(403);
        assertThat(send("POST", "/emergency-lock/recovery-code", tEmg,
                json.createObjectNode().put("password", "wrong-" + UUID.randomUUID()).toString(), null).statusCode()).isEqualTo(400);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM emergency_recovery_codes WHERE login_code = ?",
                Integer.class, emg.loginCode())).isZero();

        // 1 枚目を刷る→刷り直す（前の紙は無効）
        String first = json.readTree(send("POST", "/emergency-lock/recovery-code", tEmg, pw, null).body())
                .path("recoveryCode").asText();
        HttpResponse<String> issued = send("POST", "/emergency-lock/recovery-code", tEmg, pw, null);
        assertThat(issued.statusCode()).isEqualTo(200);
        JsonNode issuedBody = json.readTree(issued.body());
        String code = issuedBody.path("recoveryCode").asText();
        assertThat(code).matches("[2-9A-HJKMNP-Z]{5}(-[2-9A-HJKMNP-Z]{5}){3}").isNotEqualTo(first);
        assertThat(issuedBody.path("recoveryCodeIssuedAt").isNull()).isFalse();
        verify(notifications, org.mockito.Mockito.times(2)).sendSecurityAlert(
                argThat(m -> m.contains("回復コードが発行し直されました") && m.contains(emg.loginCode())));
        // DB に平文は置かない
        String stored = jdbc.queryForObject("SELECT code_hash FROM emergency_recovery_codes WHERE login_code = ?",
                String.class, emg.loginCode());
        assertThat(stored).doesNotContain(code.replace("-", "")).startsWith("$2");
        // 状態の応答は発行日だけで、平文は二度と出さない
        JsonNode st = json.readTree(send("GET", "/emergency-lock/status", tEmg, null, null).body());
        assertThat(st.path("recoveryCodeIssuedAt").isNull()).isFalse();
        assertThat(st.has("recoveryCode")).isFalse();

        // ロックした状態で忘れた想定
        String tEmgNew = json.readTree(send("POST", "/emergency-lock/lock", tEmg, null, null).body()).path("token").asText();
        assertThat(tEmgNew).isNotBlank();
        String newPassword = "Recovered-" + UUID.randomUUID();

        // 外れは全部同じ 400（どこが違うかは言わない）。前の紙・他人の ID・短いパスワードも通らない
        assertThat(recover(emg.loginCode(), first, newPassword).statusCode()).isEqualTo(400);
        assertThat(recover(adm.loginCode(), code, newPassword).statusCode()).isEqualTo(400);
        assertThat(recover("nobody-" + UUID.randomUUID(), code, newPassword).statusCode()).isEqualTo(400);
        assertThat(recover(emg.loginCode(), code, "12345").statusCode()).isEqualTo(400);
        assertThat(login(emg, emg.password()).statusCode()).as("外れでは変わらない").isEqualTo(200);

        // 忘れて打ち間違え続け、ID 全体のログインの錠まで掛かった想定（20 回・別々の端末から）
        for (int i = 0; i < LoginLockService.ACCOUNT_MAX_ATTEMPTS; i++) {
            loginLocks.recordFailure(emg.loginCode(), "d:test-" + i + "-" + UUID.randomUUID());
        }
        assertThat(login(emg, emg.password()).statusCode()).as("ID の錠が掛かっている").isEqualTo(429);

        // 小文字・ハイフン抜きでも当たる（紙から打ち写す）。ログイン不要・ロック中でも通る
        HttpResponse<String> ok = recover(emg.loginCode(), code.toLowerCase().replace("-", " "), newPassword);
        assertThat(ok.statusCode()).isEqualTo(200);
        assertThat(lockedInDb()).as("回復はロックを解かない").isTrue();
        // ロック中に付け直したら、特別アカウントの別の端末のログインも切る（大王卡答「锁着时才踢」）
        assertThat(send("GET", "/emergency-lock/status", tEmgNew, null, null).statusCode()).isEqualTo(401);
        assertThat(login(emg, emg.password()).statusCode()).as("古いパスワードは使えない").isEqualTo(401);
        assertThat(login(emg, newPassword).statusCode())
                .as("新しいパスワードで入れる（ログインの錠も外れている・ロック中でも特別アカウント）").isEqualTo(200);
        // 1 回きり
        assertThat(recover(emg.loginCode(), code, "Again-" + UUID.randomUUID()).statusCode()).isEqualTo(400);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM emergency_recovery_codes WHERE login_code = ?",
                Integer.class, emg.loginCode())).isZero();
        assertThat(jdbc.queryForList("SELECT action FROM emergency_lockdown_events WHERE login_code = ? ORDER BY id",
                String.class, emg.loginCode())).containsExactly("RECOVERY_ISSUE", "RECOVERY_ISSUE", "LOCK", "RECOVER");
        verify(notifications).sendSecurityAlert(argThat(m -> m.contains("回復コードで付け直されました") && m.contains(emg.loginCode())));
        // 他の管理者は回復コードを使っても入れない（ロック中のまま）
        assertThat(login(adm, adm.password()).statusCode()).isEqualTo(423);
        // Slack の本文に回復コードを載せない（今の紙も前の紙も・ハイフンの有無とも）
        for (String c : new String[]{code, first}) {
            verify(notifications, never()).sendSecurityAlert(argThat(m -> m.contains(c) || m.contains(c.replace("-", ""))));
        }
    }

    @Test
    @DisplayName("🔴 回復コードを 5 回外すと 429・正しいコードでも 15 分は通らない（総当たりさせない）")
    void recoverIsRateLimited() throws Exception {
        Account emg = account("ADMIN", true);
        String pw = json.createObjectNode().put("password", emg.password()).toString();
        String code = json.readTree(send("POST", "/emergency-lock/recovery-code", token(emg), pw, null).body())
                .path("recoveryCode").asText();
        for (int i = 0; i < LoginLockService.DEVICE_MAX_ATTEMPTS; i++) {
            assertThat(recover(emg.loginCode(), "AAAAA-AAAAA-AAAAA-" + i + "AAAA", "Guess-" + i + "-pw").statusCode()).isEqualTo(400);
        }
        HttpResponse<String> blocked = recover(emg.loginCode(), code, "Recovered-" + UUID.randomUUID());
        assertThat(blocked.statusCode()).isEqualTo(429);
        assertThat(login(emg, emg.password()).statusCode()).as("錠の間はパスワードも変わらない").isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM emergency_recovery_codes WHERE login_code = ?",
                Integer.class, emg.loginCode())).as("コードは使われていない").isOne();
    }

    @Test
    @DisplayName("🔴 取引の中で世代を上げている間に別の要求が古い世代を読んでも、確定後すぐ新しい世代になる（30 秒の残りを作らない）")
    void bumpInsideTransactionDoesNotLeaveStaleCache() throws Exception {
        long before = epochs.currentFresh();
        long bumped = new org.springframework.transaction.support.TransactionTemplate(txManager).execute(st -> {
            long next = epochs.bump("試験: 取引の中で上げる");
            // 確定前に別の接続から読む＝古い世代しか見えず、それがキャッシュに入る
            try {
                java.util.concurrent.CompletableFuture.supplyAsync(epochs::current).get();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
            return next;
        });
        assertThat(bumped).isEqualTo(before + 1);
        assertThat(epochs.current()).as("確定後はキャッシュを使わず新しい世代").isEqualTo(bumped);
    }

    HttpResponse<String> recover(String loginCode, String code, String newPassword) throws Exception {
        return send("POST", "/emergency-lock/recover", null, json.createObjectNode().put("loginCode", loginCode)
                .put("recoveryCode", code).put("newPassword", newPassword).toString(), null);
    }
}
