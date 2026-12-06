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

import com.scrapmetalrecycling.service.FieldEntryService;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import com.scrapmetalrecycling.service.SharedWorkChangeHub;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 外場の総開関 {@code app.field.enabled=true}: 外場の端点が<b>存在し</b>、外場の端末の経路は職員の JWT ではなく
 * 外場の鍵で守られる（実 DB・実 HTTP）。対になる「閉」は {@link FieldSwitchOffIntegrationTest}。
 *
 * <p>「開」の試験が無いと、閉の試験が通るのは「外場が壊れている」からかもしれない。ここで開けば動くことを示す。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false", "app.field.enabled=true"
})
@DisplayName("外場の総開関: 開 — 端点が存在し、外場の鍵で守られる")
class FieldSwitchOnIntegrationTest extends FieldSwitchSupport {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    static final String KEY = UUID.randomUUID() + UUID.randomUUID().toString();
    static final String PEPPER = UUID.randomUUID() + UUID.randomUUID().toString();

    @DynamicPropertySource static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword); r.add("app.auth.jwt-secret", () -> KEY);
        r.add("app.public-price.excel-grant.pepper", () -> PEPPER);
        // 外場の鍵の照合に要る（未設定だと 503 TEMPORARILY_UNAVAILABLE）
        r.add("app.counter.code-pepper", () -> UUID.randomUUID() + UUID.randomUUID().toString());
    }

    @Test
    @DisplayName("母数: 外場の controller 8 つが全部 bean になる")
    void everyFieldControllerBeanExists() {
        assertThat(FIELD_CONTROLLERS).hasSize(8);
        assertThat(fieldControllerBeans()).isEqualTo(8);
    }

    @Test
    @DisplayName("🔴 外場の端末の経路は JWT なしで外場の検査まで届く: 偽の鍵は外場の符号 NOT_AUTHORIZED で 401（職員の JWT 失敗とは別物）")
    void terminalPathsReachTheFieldCredentialCheck() throws Exception {
        var r = send("GET", "/field-agent/qualification", null, syntheticFieldKey(), null);
        assertThat(r.statusCode()).isEqualTo(401);
        assertThat(r.body()).contains("NOT_AUTHORIZED").contains("wireVersion");
        assertThat(r.body()).doesNotContain("認証が必要です");
        var snap = send("POST", "/field-agent/shared-work/business-snapshot-v2", null, syntheticFieldKey(), "{}");
        assertThat(snap.statusCode()).isEqualTo(401);
        assertThat(snap.body()).contains("NOT_AUTHORIZED");
    }

    @Test
    @DisplayName("鍵が無い経路も外場の符号で拒否される（迂回しただけで通るのではない）")
    void missingFieldKeyIsStillRejectedByTheFieldCheck() throws Exception {
        var r = send("GET", "/field-agent/catalog", null, null, null);
        assertThat(r.statusCode()).isIn(400, 401);
        assertThat(r.body()).doesNotContain("認証が必要です");
    }

    @Test
    @DisplayName("/field-agent/join は無資格で届き、知らないコードは外場の 404（番号の当たり外れだけを言う）")
    void joinIsReachableAndRejectsAnUnknownCode() throws Exception {
        var r = send("POST", "/field-agent/join", null, null, "{\"code\":\"000000\"}");
        assertThat(r.statusCode()).isEqualTo(404);
        assertThat(r.body()).contains("wireVersion").doesNotContain("認証が必要です");
    }

    @Test
    @DisplayName("職員側の経路は存在し、JWT が要る: 無しは 401・ADMIN は 200（FIELD 班次の一覧）")
    void staffRoutesExistAndStillNeedAJwt() throws Exception {
        assertThat(send("GET", "/field-shifts", null, null, null).statusCode()).isEqualTo(401);
        var r = send("GET", "/field-shifts", staffToken("ADMIN"), null, null);
        assertThat(r.statusCode()).isEqualTo(200);
        assertThat(r.body()).contains("field-staff-shifts");
    }

    @Test
    @DisplayName("許可リストに無い /field-agent の経路は、開いていても JWT が要る（迂回は完全一致の 18 本だけ）")
    void unlistedFieldAgentPathsStillNeedAJwt() throws Exception {
        assertThat(send("POST", "/field-agent/shared-work/unknown", null, syntheticFieldKey(), "{}").statusCode()).isEqualTo(401);
        assertThat(send("GET", "/field-agent", null, syntheticFieldKey(), null).statusCode()).isEqualTo(401);
    }

    @Test
    @DisplayName("変化待ちの口: 職員は JWT が要り、初回（after 無し）は待たずに今の番号を返す。外場は偽の鍵なら外場の 401")
    void waitRoutesAnswerTheCurrentTokenAndKeepTheirCredentials() throws Exception {
        assertThat(send("POST", "/shared-work/wait", null, null, "{}").statusCode()).isEqualTo(401);
        long started = System.nanoTime();
        var r = send("POST", "/shared-work/wait", staffToken("OPERATOR"), null, "{\"after\":null}");
        assertThat(r.statusCode()).isEqualTo(200);
        assertThat(r.body()).matches("\\{\"token\":\"[0-9a-f]{8}:\\d+\"\\}");
        assertThat((System.nanoTime() - started) / 1_000_000).as("初回は待たない（ms）").isLessThan(5_000);
        var f = send("POST", "/field-agent/shared-work/wait", null, syntheticFieldKey(), "{}");
        assertThat(f.statusCode()).isEqualTo(401);
        assertThat(f.body()).contains("NOT_AUTHORIZED").doesNotContain("認証が必要です");
    }

    @Autowired SharedWorkChangeHub changes;
    @Autowired PlatformTransactionManager tx;

    @Test
    @DisplayName("🔴 実 HTTP の待ちは、書いた取引が確定した瞬間に返る（確定前は返らない）—— 改前の PC は最大 3 秒の空待ち")
    void aWaitingPcWakesWhenTheWritingTransactionCommits() throws Exception {
        String bearer = staffToken("OPERATOR");
        String now = changes.token();
        var pending = CompletableFuture.supplyAsync(() -> {
            try { return send("POST", "/shared-work/wait", bearer, null, "{\"after\":\"" + now + "\"}"); }
            catch (Exception e) { throw new RuntimeException(e); }
        });
        Thread.sleep(500);
        assertThat(pending).as("変化が無い間は待っている").isNotDone();
        long[] committedAt = new long[1];
        new TransactionTemplate(tx).executeWithoutResult(s -> {
            changes.afterCommit();
            try { Thread.sleep(300); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            assertThat(pending).as("確定前は返らない").isNotDone();
            committedAt[0] = System.nanoTime();
        });
        var r = pending.get(5, TimeUnit.SECONDS);
        long ms = (System.nanoTime() - committedAt[0]) / 1_000_000;
        System.out.println("[変化待ち] 確定から応答まで " + ms + " ms");
        assertThat(r.statusCode()).isEqualTo(200);
        assertThat(r.body()).doesNotContain(now).contains(now.substring(0, 9));
        assertThat(ms).as("確定から応答まで（ms）").isLessThan(1_000);
    }

    @Autowired RegisteredTerminalService registry;
    @Autowired FieldEntryService entry;

    @Test
    @DisplayName("🔴 外場が名乗った版（X-App-Version）は Spring の配線のまま覚えられ、PC の「登録済み端末」に出る（#1643 A 意見 B1）")
    @SuppressWarnings("unchecked")
    void theAppVersionAFieldTerminalSendsShowsOnThePcTerminalList() throws Exception {
        // 登録 → 営業の班を開く → 鍵で入る（資格の鍵を受け取る）
        String code = registry.issueCode(RegisteredTerminalService.FIELD, RegisteredTerminalService.CodeKind.REGISTER, null,
                "架空 管理者", "ADMIN").code();
        String key = (String) entry.enroll(code, RegisteredTerminalService.Choice.REGISTER, "版の試験").get("terminalKey");
        jdbc.update("INSERT INTO counter_shifts(id,purpose,mode,code,opened_by,opened_by_operator_id,opened_at) "
                + "VALUES (?,'FIELD','LIVE','222222','架空 太郎',7001,now())", UUID.randomUUID());
        Map<String, Object> join = (Map<String, Object>) entry.enterWithKey(key).get("join");
        String credential = (String) join.get("credential");
        UUID registered = registry.verifyKey(RegisteredTerminalService.FIELD, key).orElseThrow().id();

        String version = "b2026-11-14.0900.gabc1-9z";
        var b = java.net.http.HttpRequest.newBuilder(uri("/field-agent/qualification"))
                .header("X-Field-Key", credential).header("X-App-Version", version).GET();
        assertThat(http.send(b.build(), java.net.http.HttpResponse.BodyHandlers.ofString()).statusCode()).isEqualTo(200);

        var list = send("GET", "/counter/terminals?purpose=FIELD", staffToken("ADMIN"), null, null);
        assertThat(list.statusCode()).isEqualTo(200);
        var row = java.util.stream.StreamSupport.stream(json.readTree(list.body()).path("terminals").spliterator(), false)
                .filter(t -> registered.toString().equals(t.path("id").asText())).findFirst().orElseThrow();
        assertThat(row.path("name").asText()).isEqualTo("版の試験");
        assertThat(row.path("appVersion").asText(null)).as("PC の一覧に版が出る").isEqualTo(version);
    }
}
