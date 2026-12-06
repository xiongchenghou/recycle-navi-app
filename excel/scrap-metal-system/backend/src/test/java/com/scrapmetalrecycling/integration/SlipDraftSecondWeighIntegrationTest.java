package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.SlipDraftService;
import org.junit.jupiter.api.BeforeEach;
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

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「⏸ 第2回待ち」（V179・大王 2026-10-24）を本物の PG・JWT・HTTP で通す。
 * A の PC で待ちにする → B の PC から全員の一覧に見える → B が続けて入れる → A の元タブは書けない
 * → 掃除は待ちを消さない → 取りやめは記録を残す。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false"
})
class SlipDraftSecondWeighIntegrationTest {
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
    @Autowired SlipDraftService drafts;
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    String a, b;

    @BeforeEach void operators() throws Exception {
        jdbc.update("DELETE FROM slip_drafts");
        a = login("合成待ち操作員A");
        b = login("合成待ち操作員B");
    }

    String login(String name) throws Exception {
        String code = "qa" + UUID.randomUUID().toString().replace("-", ""), password = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO operators(name,login_code,password_hash,role,active,must_change_password) VALUES (?,?,?,'OPERATOR',true,false)",
                name, code, auth.hashPassword(password));
        var response = send("POST", "/auth/login", null,
                json.createObjectNode().put("loginCode", code).put("password", password).toString());
        assertThat(response.statusCode()).isEqualTo(200);
        return json.readTree(response.body()).path("token").asText();
    }
    URI uri(String path) { return URI.create("http://127.0.0.1:" + port + "/api" + path); }
    HttpResponse<String> send(String method, String path, String token, String body) throws Exception {
        var req = HttpRequest.newBuilder(uri(path)).timeout(Duration.ofSeconds(20)).header("Content-Type", "application/json");
        if (token != null) req.header("Authorization", "Bearer " + token);
        req.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.send(req.build(), HttpResponse.BodyHandlers.ofString());
    }
    ObjectNode body(String holder) {
        return json.createObjectNode().put("plateNo", "8071").put("plateDetail", "湘南 432 せ")
                .put("customerName", "合成客").put("itemCount", 2).put("totalAmount", 40470)
                .put("payloadJson", "{\"tab\":{\"plateNo\":\"8071\"}}").put("holderToken", holder);
    }
    JsonNode pending(String token) throws Exception {
        var r = send("GET", "/slip-drafts/pending", token, null);
        assertThat(r.statusCode()).isEqualTo(200);
        return json.readTree(r.body());
    }

    @Test void waitIsVisibleToEveryoneAndTakeMovesTheTab() throws Exception {
        var w = send("POST", "/slip-drafts/wait?round=2", a, body("pcA:tab1").toString());
        assertThat(w.statusCode()).isEqualTo(200);
        JsonNode waiting = json.readTree(w.body());
        long id = waiting.path("id").asLong();
        assertThat(waiting.path("pendingRound").asInt()).isEqualTo(2);
        assertThat(waiting.path("pendingByName").asText()).isEqualTo("合成待ち操作員A");
        assertThat(waiting.path("kind").asText()).isEqualTo("MANUAL");

        // B の PC からも見える（一覧は payload を運ばない）
        JsonNode list = pending(b);
        assertThat(list).hasSize(1);
        assertThat(list.get(0).path("plateDetail").asText()).isEqualTo("湘南 432 せ");
        assertThat(list.get(0).path("payloadJson").asText()).isEmpty();
        assertThat(list.get(0).path("resumedAt").isMissingNode() || list.get(0).path("resumedAt").isNull()).isTrue();

        // B が続けて入れる → 持ち主は B、中身は B が読める
        var t = send("POST", "/slip-drafts/" + id + "/take?holderToken=pcB:tab4", b, null);
        assertThat(t.statusCode()).isEqualTo(200);
        assertThat(json.readTree(t.body()).path("resumedByName").asText()).isEqualTo("合成待ち操作員B");
        var got = send("GET", "/slip-drafts/" + id, b, null);
        assertThat(got.statusCode()).isEqualTo(200);
        assertThat(json.readTree(got.body()).path("payloadJson").asText()).contains("8071");

        // A の元のタブの控えは「別の PC へ移りました」で止まる
        ObjectNode stale = body("pcA:tab1").put("kind", "AUTO");
        var moved = send("PUT", "/slip-drafts/" + id, a, stale.toString());
        assertThat(moved.statusCode()).isEqualTo(409);
        assertThat(json.readTree(moved.body()).path("code").asText()).isEqualTo("SLIP_DRAFT_MOVED");
        assertThat(json.readTree(moved.body()).path("holderName").asText()).isEqualTo("合成待ち操作員B");

        // B のタブからは書ける。続けて入れている最中も一覧に残る
        var ok = send("PUT", "/slip-drafts/" + id, b, body("pcB:tab4").put("itemCount", 3).toString());
        assertThat(ok.statusCode()).isEqualTo(200);
        assertThat(pending(a)).hasSize(1);
        assertThat(pending(a).get(0).path("resumedByName").asText()).isEqualTo("合成待ち操作員B");

        // A の PC から見た今の態: B が持っている待ち
        var st = json.readTree(send("GET", "/slip-drafts/" + id + "/state", a, null).body());
        assertThat(st.path("state").asText()).isEqualTo("PENDING");
        assertThat(st.path("holderToken").asText()).isEqualTo("pcB:tab4");

        // 確定後の片付け（discardServerDraft）で消え、一覧から外れる
        assertThat(send("DELETE", "/slip-drafts/" + id, b, null).statusCode()).isEqualTo(204);
        assertThat(pending(a)).isEmpty();
        // 一覧から消えた A の元のタブは、404 でなく GONE を読んで読み取り専用になる（二重に印刷させない）
        var gone = send("GET", "/slip-drafts/" + id + "/state", a, null);
        assertThat(gone.statusCode()).isEqualTo(200);
        assertThat(json.readTree(gone.body()).path("state").asText()).isEqualTo("GONE");
    }

    @Test void cleanupNeverDeletesWaitingAndCancelKeepsWhoPressed() throws Exception {
        long waitingId = json.readTree(send("POST", "/slip-drafts/wait?round=2", a, body("pcA:tab1").toString()).body()).path("id").asLong();
        long manualId = json.readTree(send("POST", "/slip-drafts", a, body("pcA:tab2").toString()).body()).path("id").asLong();
        long autoId = json.readTree(send("POST", "/slip-drafts", a, body("pcA:tab3").put("kind", "AUTO").toString()).body()).path("id").asLong();
        long autoFreshId = json.readTree(send("POST", "/slip-drafts", a, body("pcA:tab5").put("kind", "AUTO").toString()).body()).path("id").asLong();
        LocalDateTime old = LocalDateTime.now().minusDays(400);
        jdbc.update("UPDATE slip_drafts SET updated_at=?, pending_at=? WHERE id=?", old, old, waitingId);
        jdbc.update("UPDATE slip_drafts SET updated_at=? WHERE id=?", LocalDateTime.now().minusDays(10), manualId);
        jdbc.update("UPDATE slip_drafts SET updated_at=? WHERE id=?", LocalDateTime.now().minusDays(10), autoId);

        drafts.cleanupExpired();
        assertThat(ids()).containsExactlyInAnyOrder(waitingId, manualId, autoFreshId);   // 10 日前の AUTO だけ消える

        // 取りやめは B でも押せる。行は残り、一覧と本人の下書き一覧から外れる
        assertThat(send("POST", "/slip-drafts/" + waitingId + "/cancel-pending", b, null).statusCode()).isEqualTo(204);
        assertThat(send("POST", "/slip-drafts/" + waitingId + "/cancel-pending", a, null).statusCode()).isEqualTo(204);
        assertThat(pending(a)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT cancelled_by_name FROM slip_drafts WHERE id=?", String.class, waitingId))
                .isEqualTo("合成待ち操作員B");
        JsonNode mine = json.readTree(send("GET", "/slip-drafts", a, null).body());
        assertThat(mine.findValuesAsText("id")).doesNotContain(String.valueOf(waitingId));
        assertThat(send("GET", "/slip-drafts/" + waitingId, a, null).statusCode()).isEqualTo(404);

        // 取りやめから 90 日経てば消える
        jdbc.update("UPDATE slip_drafts SET cancelled_at=? WHERE id=?", LocalDateTime.now().minusDays(91), waitingId);
        drafts.cleanupExpired();
        assertThat(ids()).doesNotContain(waitingId);
    }

    @Test void waitAgainResetsResumedAndKeepsRound() throws Exception {
        long id = json.readTree(send("POST", "/slip-drafts/wait?round=2", a, body("pcA:tab1").toString()).body()).path("id").asLong();
        JsonNode taken = json.readTree(send("POST", "/slip-drafts/" + id + "/take?holderToken=pcB:tab4", b, null).body());
        // B が 2 回目を入れても精算せず、また客が戻る → 第3回待ち
        ObjectNode again = body("pcB:tab4").put("id", id).put("version", taken.path("version").asInt());
        var w = send("POST", "/slip-drafts/wait?round=3", b, again.toString());
        assertThat(w.statusCode()).isEqualTo(200);
        JsonNode third = json.readTree(w.body());
        assertThat(third.path("pendingRound").asInt()).isEqualTo(3);
        assertThat(third.path("resumedAt").isNull() || third.path("resumedAt").isMissingNode()).isTrue();
        assertThat(third.path("pendingByName").asText()).isEqualTo("合成待ち操作員B");
    }

    String slipBody(long draftId, String holder, String key) {
        return "{\"customerName\":\"合成客\",\"operatorName\":\"合成\",\"slipType\":\"PURCHASE\","
                + "\"paymentMethod\":\"CASH\",\"skipNotification\":true,\"clientRequestKey\":\"" + key + "\","
                + "\"sourceDraftId\":" + draftId + ",\"sourceHolderToken\":\"" + holder + "\","
                + "\"items\":[{\"productName\":\"合成鉄\",\"grossWeight\":2,\"emptyWeight\":0,\"dustRate\":0,"
                + "\"weightDeduction\":0,\"unitPrice\":500}]}";
    }

    /** A 審査 #1088 ②: 別の PC が伝票にした待ちは、元の PC から保存も伝票も作れない（後端で断る） */
    @Test void finalizedWaitRefusesStaleTabOnTheServer() throws Exception {
        long id = json.readTree(send("POST", "/slip-drafts/wait?round=2", a, body("pcA:tab1").toString()).body()).path("id").asLong();
        assertThat(send("POST", "/slip-drafts/" + id + "/take?holderToken=pcB:tab4", b, null).statusCode()).isEqualTo(200);

        // 取られた後の元のタブ: 伝票にしようとしても MOVED（輪詢の前に印刷を押しても 2 枚目にならない）
        var early = send("POST", "/slips", a, slipBody(id, "pcA:tab1", UUID.randomUUID().toString()));
        assertThat(early.statusCode()).isEqualTo(409);
        assertThat(json.readTree(early.body()).path("code").asText()).isEqualTo("SLIP_DRAFT_MOVED");

        String keyB = UUID.randomUUID().toString();
        var made = send("POST", "/slips", b, slipBody(id, "pcB:tab4", keyB));
        assertThat(made.statusCode()).as(made.body()).isEqualTo(201);
        int slipNo = json.readTree(made.body()).path("slipNo").asInt();
        // 同じ要求の再送は既存の伝票を返す（自分の印で断られない）
        assertThat(send("POST", "/slips", b, slipBody(id, "pcB:tab4", keyB)).statusCode()).isIn(200, 201);
        // 確定後の片付けを呼んでも行は残る（誰が・いつ・何番を元のタブへ言うため）
        assertThat(send("DELETE", "/slip-drafts/" + id, b, null).statusCode()).isEqualTo(204);

        var again = send("POST", "/slips", a, slipBody(id, "pcA:tab1", UUID.randomUUID().toString()));
        assertThat(again.statusCode()).isEqualTo(409);
        JsonNode err = json.readTree(again.body());
        assertThat(err.path("code").asText()).isEqualTo("SLIP_DRAFT_FINALIZED");
        assertThat(err.path("finalizedSlipNo").asInt()).isEqualTo(slipNo);
        assertThat(err.path("finalizedByName").asText()).isEqualTo("合成");
        // 持ち主の B の別の要求でも、同じ待ちから 2 枚目は作れない
        assertThat(send("POST", "/slips", b, slipBody(id, "pcB:tab4", UUID.randomUUID().toString())).statusCode()).isEqualTo(409);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE slip_no=?", Integer.class, slipNo)).isEqualTo(1);

        var put = send("PUT", "/slip-drafts/" + id, a, body("pcA:tab1").toString());
        assertThat(put.statusCode()).isEqualTo(409);
        assertThat(json.readTree(put.body()).path("code").asText()).isEqualTo("SLIP_DRAFT_FINALIZED");
        assertThat(send("POST", "/slip-drafts/" + id + "/take?holderToken=pcC:tab1", a, null).statusCode()).isEqualTo(409);

        JsonNode st = json.readTree(send("GET", "/slip-drafts/" + id + "/state", a, null).body());
        assertThat(st.path("state").asText()).isEqualTo("FINALIZED");
        assertThat(st.path("finalizedSlipNo").asInt()).isEqualTo(slipNo);
        assertThat(pending(a)).isEmpty();
        assertThat(json.readTree(send("GET", "/slip-drafts", a, null).body()).findValuesAsText("id")).doesNotContain(String.valueOf(id));
    }

    /** 総司令 10-24 ③: 人の保存は自動の控えで上書きしない。控えはそのタブの子の行へ取る */
    @Test void autoBackupNeverOverwritesManualSave() throws Exception {
        long manual = json.readTree(send("POST", "/slip-drafts", a, body("pcA:tab1").toString()).body()).path("id").asLong();
        var over = send("PUT", "/slip-drafts/" + manual, a, body("pcA:tab1").put("kind", "AUTO").put("itemCount", 5).toString());
        assertThat(over.statusCode()).isEqualTo(409);
        assertThat(json.readTree(over.body()).path("code").asText()).isEqualTo("SLIP_DRAFT_MANUAL_KEPT");
        assertThat(jdbc.queryForObject("SELECT item_count FROM slip_drafts WHERE id=?", Integer.class, manual)).isEqualTo(2);

        var child = send("POST", "/slip-drafts", a, body("pcA:tab1").put("kind", "AUTO").put("autoOfDraftId", manual).put("itemCount", 5).toString());
        assertThat(child.statusCode()).isEqualTo(201);
        long childId = json.readTree(child.body()).path("id").asLong();
        assertThat(jdbc.queryForObject("SELECT auto_of_draft_id FROM slip_drafts WHERE id=?", Long.class, childId)).isEqualTo(manual);
        // 人が下書きを消すと控えも片付く
        assertThat(send("DELETE", "/slip-drafts/" + manual, a, null).statusCode()).isEqualTo(204);
        assertThat(ids()).isEmpty();
    }

    java.util.List<Long> ids() { return jdbc.queryForList("SELECT id FROM slip_drafts", Long.class); }
}
