package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.mapper.SyncHealthMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.ExcelSyncService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Excel v4 双方向同期（V214 仮番・設計 DESIGN-excel-v4-bidirectional-2026-11-17 §3.2）を
 * 本物の PG・本人ログインの JWT・HTTP で通す。
 *
 * <p>守るもの: 触発器が同じ取引で変更行を書く（巻き戻れば消える）／游標／clientId の冪等／
 * 番号はサーバーだけが振る（有網＝Web と同じ序列・断網＝仮番を来網後に正式番号へ）／金額は後端が算出し直す／
 * baseVersion の 409 と差分／force は監査に残る／印刷済でも Web と同じ経路で直る／統計は ADMIN だけ。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.address=127.0.0.1", "app.auth.enabled=true",
        "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
        "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
        "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
        "app.backup.enabled=false", "app.receivable-reminder.enabled=false",
        "app.public-price.scheduler.enabled=false", "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false", "app.excel-sync.purge.enabled=false"
})
class ExcelV4SyncIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    static final String KEY = UUID.randomUUID() + UUID.randomUUID().toString();

    @DynamicPropertySource static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword); r.add("app.auth.jwt-secret", () -> KEY);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired AuthService auth;
    @Autowired SlipService slips;
    @Autowired ExcelSyncService excel;
    @Autowired PlatformTransactionManager txManager;
    @Autowired javax.sql.DataSource dataSource;
    @Autowired com.scrapmetalrecycling.service.CashManagementService cash;
    /** 通知は本物のまま呼ばれた回数だけ数える（「Web と同じ通知の道」を比べる） */
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    com.scrapmetalrecycling.service.NotificationService notifications;
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    String op, admin, device;

    @BeforeEach void operators() throws Exception {
        op = login("合成Excel操作員", "OPERATOR");
        admin = login("合成Excel管理者", "ADMIN");
        device = "PC-" + UUID.randomUUID().toString().substring(0, 8);
    }

    String login(String name, String role) throws Exception {
        String code = "qa" + UUID.randomUUID().toString().replace("-", ""), password = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO operators(name,login_code,password_hash,role,active,must_change_password) VALUES (?,?,?,?,true,false)",
                name, code, auth.hashPassword(password), role);
        var r = send("POST", "/auth/login", null,
                json.createObjectNode().put("loginCode", code).put("password", password).toString());
        assertThat(r.statusCode()).as(r.body()).isEqualTo(200);
        return json.readTree(r.body()).path("token").asText();
    }

    HttpResponse<String> send(String method, String path, String token, String body) throws Exception {
        var req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api" + path))
                .timeout(Duration.ofSeconds(30)).header("Content-Type", "application/json");
        if (token != null) req.header("Authorization", "Bearer " + token);
        req.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.send(req.build(), HttpResponse.BodyHandlers.ofString());
    }

    JsonNode ok(HttpResponse<String> r, int status) throws Exception {
        assertThat(r.statusCode()).as(r.body()).isEqualTo(status);
        return json.readTree(r.body());
    }

    /** 有網の開単（slipNo=null）→ 作られた 1 枚目。番号はサーバーが Web と同じ序列から振る */
    JsonNode newSlip(ObjectNode slipWithoutNo) throws Exception {
        return ok(create(UUID.randomUUID().toString(), slipWithoutNo), 201).path("slip");
    }

    int newSlipNo(String plate) throws Exception { return newSlip(slipWithoutNo(plate)).path("slipNo").asInt(); }

    /** 10kg × ¥30 の 1 行。Excel が送ってくる金額はわざと嘘（後端が捨てて算出し直すこと） */
    ObjectNode slipBody(int slipNo, String plate) {
        ObjectNode item = json.createObjectNode().put("productName", "鉄くず")
                .put("grossWeight", 10).put("emptyWeight", 0).put("dustRate", 0).put("weightDeduction", 0)
                .put("unitPrice", 30).put("netWeight", 999).put("amount", 99999);
        ObjectNode slip = json.createObjectNode().put("slipNo", slipNo).put("customerName", "合成Excel客" + plate)
                .put("plateNo", plate).put("slipType", "PURCHASE").put("paymentMethod", "CASH")
                .put("operatorName", "合成Excel操作員");
        slip.putArray("items").add(item);
        return slip;
    }

    HttpResponse<String> create(String clientId, ObjectNode slip) throws Exception {
        ObjectNode body = json.createObjectNode().put("clientId", clientId);
        body.set("slip", slip);
        return send("POST", "/excel/slips", op, body.toString());
    }

    /** 面板の確認框で Enter → Web と同じ mark-printed（Excel の新規は SAVED のまま来る） */
    JsonNode markPrinted(JsonNode createdSlip) throws Exception {
        return ok(send("PATCH", "/slips/" + createdSlip.path("id").asLong() + "/mark-printed", op, null), 200);
    }

    String cursorNow() throws Exception {
        return ok(send("GET", "/excel/changes", op, null), 200).path("cursor").asText();
    }

    // ------------------------------------------------------------------

    @Test void 本人のJWTが無ければ入れない() throws Exception {
        assertThat(send("GET", "/excel/changes", null, null).statusCode()).isIn(401, 403);
        assertThat(send("POST", "/excel/slips", null, "{}").statusCode()).isIn(401, 403);
    }

    @Test void 号池はもう無い_押さえ_返却_止まった端末の接口は404() throws Exception {
        // 大王 11-18「断网一律用临时号」: 事前に番号を押さえない。号池の接口は撤去
        for (String[] r : new String[][]{{"POST", "/excel/slip-no-block?size=30&deviceId=" + device},
                {"POST", "/excel/slip-no-block/release"}, {"GET", "/excel/slip-no-block/stale"},
                {"POST", "/excel/slip-no-block/release-stale"}}) {
            var res = send(r[0], r[1], admin, r[0].equals("POST") ? "{}" : null);
            assertThat(res.statusCode()).as(r[0] + " " + r[1] + " " + res.body()).isEqualTo(404);
        }
        assertThat(jdbc.queryForObject("SELECT to_regclass('excel_slip_no_blocks') IS NULL", Boolean.class))
                .as("号池の表も作らない").isTrue();
    }

    /** Web の開単（番号は後端の序列が振る） */
    int webSlipNo(String plate) throws Exception {
        ObjectNode slip = slipBody(0, plate);
        slip.remove("slipNo");
        // Web は金額を受け取らない（調整行以外）—— 重量・単価だけで送る
        slip.path("items").forEach(i -> ((ObjectNode) i).remove(List.of("netWeight", "amount")));
        return ok(send("POST", "/slips", op, slip.toString()), 201).path("slipNo").asInt();
    }

    @Test void 有網の開単_番号はWebと同じ序列から_Web_A_Excel_B_Web_C_はA小B小C() throws Exception {
        // 大王 11-18「有网直接要下一个号」: 有網なら Excel も Web と同じく次の番号を求める
        int a = webSlipNo("7401");
        JsonNode b = ok(create(UUID.randomUUID().toString(), slipWithoutNo("7402")), 201).path("slip");
        int c = webSlipNo("7403");
        assertThat(b.path("slipNo").asInt()).isGreaterThan(a).isLessThan(c);
        assertThat(b.path("status").asText()).isEqualTo("SAVED");
    }

    @Test void 有網で届いた後に同じclientIdを仮番で送り直しても1枚のまま_仮番はその1枚に記す_撞号は照旧() throws Exception {
        // 1 回目（slipNo=null）が timeout に見えて、面板が断網とみなし仮番を付けて同じ clientId で送り直した場合
        String pv = "仮-" + UUID.randomUUID().toString().substring(0, 6).toUpperCase() + "-001";
        String clientId = UUID.randomUUID().toString();
        JsonNode first = ok(create(clientId, slipWithoutNo("7404")), 201).path("slip");
        assertThat(first.has("excelProvisionalNo")).isFalse();
        JsonNode again = ok(createProvisional(clientId, device, pv, slipWithoutNo("7404")), 200);
        assertThat(again.path("duplicate").asBoolean()).isTrue();
        assertThat(again.path("slip").path("slipNo").asInt()).isEqualTo(first.path("slipNo").asInt());
        assertThat(again.path("slip").path("excelProvisionalNo").asText()).isEqualTo(pv);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no = '7404'", Integer.class)).isEqualTo(1);
        assertThat(ok(send("GET", byProvisional(pv), op, null), 200).path("matches")).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT excel_device_id FROM slips WHERE id = ?", String.class,
                first.path("id").asLong())).isEqualTo(device);
        // 3 回目（同じ clientId・同じ仮番）も同じ 1 枚・要確認は立たない
        JsonNode third = ok(createProvisional(clientId, device, pv, slipWithoutNo("7404")), 200);
        assertThat(third.path("slip").path("excelProvisionalConflict").asBoolean()).isFalse();

        // 別の clientId が同じ仮番 → 撞号（両方を受けて両方に要確認）
        JsonNode other = ok(createProvisional(UUID.randomUUID().toString(), "PC-other", pv, slipWithoutNo("7408")), 201);
        assertThat(other.path("provisionalConflict")).hasSize(1);
        assertThat(ok(send("GET", "/excel/slips/" + first.path("slipNo").asInt(), op, null), 200)
                .path("excelProvisionalConflict").asBoolean()).isTrue();
    }

    @Test void 同じclientIdに別の仮番が来たら上書きせず要確認_手書き台帳の長い仮番も受ける() throws Exception {
        // ② 11-18: 手書き台帳の仮番は「仮-端末-H年月日-流水」の形（「仮-」で始まり 40 字以内なら受ける）
        String tag = UUID.randomUUID().toString().substring(0, 6).toUpperCase();
        String pv1 = "仮-" + tag + "-H261118-01", pv2 = "仮-" + tag + "-H261118-02";
        String clientId = UUID.randomUUID().toString();
        JsonNode first = ok(createProvisional(clientId, device, pv1, rowsBody(null, "7411", 8)), 201);
        assertThat(first.path("slip").path("excelProvisionalNo").asText()).isEqualTo(pv1);
        int no = first.path("slip").path("slipNo").asInt();
        int version = versionOf(no);

        JsonNode again = ok(createProvisional(clientId, device, pv2, rowsBody(null, "7411", 8)), 200);
        assertThat(again.path("duplicate").asBoolean()).isTrue();
        assertThat(again.path("slip").path("excelProvisionalNo").asText()).as("先の仮番は上書きしない").isEqualTo(pv1);
        assertThat(again.path("slip").path("excelProvisionalConflict").asBoolean()).isTrue();
        assertThat(again.path("provisionalConflict").get(0).path("slipNo").asInt()).isEqualTo(no);
        assertThat(again.path("provisionalConflict").get(0).path("provisionalNo").asText()).isEqualTo(pv1);
        assertThat(versionOf(no)).as("Excel の changes に出す").isGreaterThan(version);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no='7411'", Integer.class)).isEqualTo(2);
        // 続き伝票（2 枚目）は紙と同じ枝番のまま（後の仮番で書き換えない）・要確認は束の全枚
        assertThat(jdbc.queryForList("SELECT excel_provisional_no FROM slips WHERE plate_no='7411' ORDER BY id", String.class))
                .containsExactly(pv1, pv1 + "-2");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no='7411' AND NOT excel_provisional_conflict",
                Integer.class)).isZero();
    }

    @Test void 有網で先に仮番の伝票が在れば_同じclientIdで後から仮番を記すときも撞号として両方要確認() throws Exception {
        String pv = "仮-" + UUID.randomUUID().toString().substring(0, 6).toUpperCase() + "-002";
        JsonNode earlier = ok(createProvisional(UUID.randomUUID().toString(), "PC-a", pv, slipWithoutNo("7409")), 201);
        String clientId = UUID.randomUUID().toString();
        JsonNode online = ok(create(clientId, slipWithoutNo("7410")), 201).path("slip");
        JsonNode again = ok(createProvisional(clientId, device, pv, slipWithoutNo("7410")), 200);
        assertThat(again.path("slip").path("slipNo").asInt()).isEqualTo(online.path("slipNo").asInt());
        assertThat(again.path("slip").path("excelProvisionalConflict").asBoolean()).isTrue();
        assertThat(again.path("provisionalConflict").get(0).path("slipNo").asInt())
                .isEqualTo(earlier.path("slip").path("slipNo").asInt());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE excel_provisional_no=? AND excel_provisional_conflict",
                Integer.class, pv)).isEqualTo(2);
    }

    @Test void 有網の開単_7行超の続き伝票も服務器が番号を振る() throws Exception {
        int a = webSlipNo("7405");
        JsonNode r = ok(createGroup(UUID.randomUUID().toString(), rowsBody(null, "7406", 8), null), 201);
        JsonNode sheets = r.path("slips");
        assertThat(sheetSizes(sheets)).containsExactly(5, 3);
        int n1 = sheets.get(0).path("slipNo").asInt(), n2 = sheets.get(1).path("slipNo").asInt();
        assertThat(n1).isGreaterThan(a);
        assertThat(n2).isGreaterThan(n1);
        assertThat(sheets.get(1).path("continuationOfSlipId").asLong()).isEqualTo(sheets.get(0).path("id").asLong());
        assertThat(webSlipNo("7407")).isGreaterThan(n2);
    }

    @Test void 新規_金額は後端が算出し直し_同じclientIdの再送は1枚のまま() throws Exception {
        String clientId = UUID.randomUUID().toString();
        // createLedgerEntry を送っても未印刷のまま出納帳へは入れない（記入は Web の「出納帳へ記入」で）
        JsonNode created = ok(create(clientId, slipWithoutNo("7311").put("createLedgerEntry", true)), 201);
        assertThat(created.path("duplicate").asBoolean()).isFalse();
        JsonNode slip = created.path("slip");
        int no = slip.path("slipNo").asInt();
        assertThat(no).isPositive();
        assertThat(slip.path("totalAmount").decimalValue()).isEqualByComparingTo("300");
        assertThat(slip.path("items").get(0).path("netWeight").decimalValue()).isEqualByComparingTo("10");
        // Web と同じく新規は印刷済ではない（面板の「印刷は成功しましたか？」で Enter → mark-printed で初めて印刷済）
        assertThat(slip.path("status").asText()).isEqualTo("SAVED");
        assertThat(jdbc.queryForObject("SELECT printed_at FROM slips WHERE slip_no=?", LocalDateTime.class, no)).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_ledger_entries e JOIN slips s ON s.id=e.slip_id "
                + "WHERE s.slip_no=?", Integer.class, no)).isZero();
        JsonNode printed = ok(send("PATCH", "/slips/" + slip.path("id").asLong() + "/mark-printed", op, null), 200);
        assertThat(printed.path("status").asText()).isEqualTo("PRINTED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log a JOIN slips s ON s.id=a.slip_id "
                + "WHERE s.slip_no=? AND a.action='PRINT'", Integer.class, no)).as("印刷の監査は mark-printed の 1 行だけ").isEqualTo(1);

        JsonNode again = ok(create(clientId, slipWithoutNo("7311")), 200);
        assertThat(again.path("duplicate").asBoolean()).isTrue();
        assertThat(again.path("slip").path("id").asLong()).isEqualTo(slip.path("id").asLong());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no='7311'", Integer.class)).isEqualTo(1);
    }

    @Test void 番号はサーバーだけが振る_Excelが番号や番号の列を付けて来たら400で何も作らない() throws Exception {
        int any = jdbc.queryForObject("SELECT COALESCE(max(slip_no),0)+500000 FROM slips", Integer.class);
        var withNo = create(UUID.randomUUID().toString(), slipBody(any, "7312"));
        assertThat(withNo.statusCode()).as(withNo.body()).isEqualTo(400);
        assertThat(json.readTree(withNo.body()).path("error").asText()).isEqualTo("SLIP_NO_NOT_ALLOWED");
        var withNos = createGroup(UUID.randomUUID().toString(), rowsBody(null, "7312", 8), List.of(any, any + 1));
        assertThat(withNos.statusCode()).as(withNos.body()).isEqualTo(400);
        assertThat(json.readTree(withNos.body()).path("error").asText()).isEqualTo("SLIP_NOS_NOT_ALLOWED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no='7312'", Integer.class)).isZero();
    }

    HttpResponse<String> createProvisional(String clientId, String deviceId, String provisionalNo, ObjectNode slip)
            throws Exception {
        ObjectNode body = json.createObjectNode().put("clientId", clientId).put("deviceId", deviceId);
        if (provisionalNo != null) body.put("provisionalNo", provisionalNo);
        body.set("slip", slip);
        return send("POST", "/excel/slips", op, body.toString());
    }

    ObjectNode slipWithoutNo(String plate) {
        ObjectNode s = slipBody(0, plate);
        s.putNull("slipNo");
        return s;
    }

    @Test void 仮番_番号なしで送ると正式番号を振り_仮番で引け_同じclientIdは同じ番号() throws Exception {
        String pv = "仮-" + UUID.randomUUID().toString().substring(0, 6).toUpperCase() + "-001";
        String clientId = UUID.randomUUID().toString();
        JsonNode created = ok(createProvisional(clientId, device, pv, slipWithoutNo("7321")), 201);
        JsonNode slip = created.path("slip");
        int no = slip.path("slipNo").asInt();
        assertThat(no).isPositive();
        assertThat(slip.path("excelProvisionalNo").asText()).isEqualTo(pv);
        assertThat(slip.path("totalAmount").decimalValue()).isEqualByComparingTo("300");
        assertThat(created.path("provisionalConflict").isMissingNode()).as(created.toString()).isTrue();
        assertThat(jdbc.queryForObject("SELECT excel_device_id FROM slips WHERE slip_no=?", String.class, no))
                .isEqualTo(device);

        // 再送（同じ clientId）は同じ 1 枚・同じ正式番号
        JsonNode again = ok(createProvisional(clientId, device, pv, slipWithoutNo("7321")), 200);
        assertThat(again.path("duplicate").asBoolean()).isTrue();
        assertThat(again.path("slip").path("slipNo").asInt()).isEqualTo(no);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE excel_provisional_no=?", Integer.class, pv))
                .isEqualTo(1);

        // 仮番で引ける・単票と取り寄せにも仮番が載る
        JsonNode by = ok(send("GET", byProvisional(pv), op, null), 200);
        assertThat(by.path("matches")).hasSize(1);
        assertThat(by.path("matches").get(0).path("slipNo").asInt()).isEqualTo(no);
        assertThat(ok(send("GET", "/excel/slips/" + no, op, null), 200).path("excelProvisionalNo").asText()).isEqualTo(pv);
        ObjectNode lb = json.createObjectNode();
        lb.putArray("slipNos").add(no);
        assertThat(ok(send("POST", "/excel/slips/lookup", op, lb.toString()), 200)
                .path("slips").get(0).path("excelProvisionalNo").asText()).isEqualTo(pv);
        // 知らない仮番は空
        assertThat(ok(send("GET", byProvisional("仮-NONE00-999"), op, null), 200).path("matches")).isEmpty();

        // Web の取引履歴の検索（箱に仮番）でも同じ 1 枚が出る。完全一致・大小は無視
        String q = java.net.URLEncoder.encode(pv.toLowerCase(), java.nio.charset.StandardCharsets.UTF_8);
        JsonNode web = ok(send("GET", "/slips/search?dateFrom=2000-01-01&dateTo=2099-12-31&page=1&size=20&provisionalNo=" + q,
                op, null), 200);
        assertThat(web.toString()).contains("\"slipNo\":" + no);
        JsonNode prefix = ok(send("GET", "/slips/search?dateFrom=2000-01-01&dateTo=2099-12-31&page=1&size=20&provisionalNo="
                + java.net.URLEncoder.encode(pv.substring(0, 6), java.nio.charset.StandardCharsets.UTF_8), op, null), 200);
        assertThat(prefix.toString()).doesNotContain("\"slipNo\":" + no);
    }

    String byProvisional(String pv) {
        return "/excel/slips/by-provisional/" + java.net.URLEncoder.encode(pv, java.nio.charset.StandardCharsets.UTF_8)
                .replace("+", "%20");
    }

    @Test void 仮番_撞号_clientIdが違えば同じ端末でも別の端末でも全部作れ_全部要確認になる() throws Exception {
        String code = UUID.randomUUID().toString().substring(0, 6).toUpperCase();
        String pv = "仮-" + code + "-001";
        String other = "PC-" + UUID.randomUUID().toString().substring(0, 8);
        JsonNode a = ok(createProvisional(UUID.randomUUID().toString(), device, pv, slipWithoutNo("7322")), 201);
        int first = a.path("slip").path("slipNo").asInt();
        assertThat(a.path("slip").path("excelProvisionalConflict").asBoolean()).isFalse();

        // 別の端末（4xx にしない・1 枚も落とさない）
        JsonNode b = ok(createProvisional(UUID.randomUUID().toString(), other, pv, slipWithoutNo("7323")), 201);
        int second = b.path("slip").path("slipNo").asInt();
        assertThat(second).isNotEqualTo(first);
        assertThat(b.path("slip").path("excelProvisionalConflict").asBoolean()).isTrue();
        JsonNode conflict = b.path("provisionalConflict");
        assertThat(conflict).as(b.toString()).hasSize(1);
        assertThat(conflict.get(0).path("slipNo").asInt()).isEqualTo(first);
        assertThat(conflict.get(0).path("deviceId").asText()).isEqualTo(device);

        // 同じ端末の別の副本（deviceId 同じ・clientId 違い）も撞号。大小・前後の空白は同じ仮番とみなす
        JsonNode c = ok(createProvisional(UUID.randomUUID().toString(), device,
                "  仮-" + code.toLowerCase() + "-001 ", slipWithoutNo("7325")), 201);
        assertThat(c.path("slip").path("excelProvisionalNo").asText()).isEqualTo(pv);
        assertThat(c.path("provisionalConflict")).hasSize(2);

        // 先の伝票にも要確認が立ち、Excel の changes に出る（版が上がる）
        JsonNode firstNow = ok(send("GET", "/excel/slips/" + first, op, null), 200);
        assertThat(firstNow.path("excelProvisionalConflict").asBoolean()).isTrue();
        assertThat(firstNow.path("version").asInt()).isGreaterThan(a.path("slip").path("version").asInt());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE excel_provisional_no=? "
                + "AND excel_provisional_conflict", Integer.class, pv)).isEqualTo(3);

        // 仮番で引くと 3 枚とも。完全一致（大小・前後の空白は無視）・前方一致はしない
        assertThat(ok(send("GET", byProvisional(" " + pv.toLowerCase() + " "), op, null), 200).path("matches")).hasSize(3);
        assertThat(ok(send("GET", byProvisional("仮-" + code), op, null), 200).path("matches")).isEmpty();
    }

    @Test void 仮番_仮番の形が違う_両方あるは400で明確な符号() throws Exception {
        // 番号も仮番も無い＝有網の開単（服務器が Web と同じ序列から振る・大王 11-18）。もう 400 にはしない
        var none = createProvisional(UUID.randomUUID().toString(), device, null, slipWithoutNo("7390"));
        assertThat(none.statusCode()).as(none.body()).isEqualTo(201);
        for (String bad : List.of("K7Q2M9-001", "仮-", "仮-" + "X".repeat(40))) {
            var r = createProvisional(UUID.randomUUID().toString(), device, bad, slipWithoutNo("7391"));
            assertThat(r.statusCode()).as(bad).isEqualTo(400);
            assertThat(json.readTree(r.body()).path("error").asText()).as(bad).isEqualTo("PROVISIONAL_NO_INVALID");
        }
        var both = createProvisional(UUID.randomUUID().toString(), device, "仮-ABCDEF-001", slipBody(987654, "7391"));
        assertThat(both.statusCode()).isEqualTo(400);
        assertThat(json.readTree(both.body()).path("error").asText()).isEqualTo("PROVISIONAL_NO_WITH_SLIP_NO");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no='7391'", Integer.class)).isZero();
    }

    /** No.38931 と同じ形の 1 行（116.85kg × ¥33 = 3,856.05 → 1 円切捨て 3,856）。ダスト・皮重は 0 */
    ObjectNode fiveYenBody(Integer slipNo, String plate, String slipType) {
        ObjectNode slip = slipBody(slipNo == null ? 0 : slipNo, plate).put("slipType", slipType);
        if (slipNo == null) slip.putNull("slipNo");
        ((ObjectNode) slip.path("items").get(0)).put("grossWeight", 116.85).put("unitPrice", 33);
        return slip;
    }

    @Test void 五円_Excelの新規の買取もWebと同じく5円へ切り下げ_原様で重存しても金額が変わらず_販売は切り下げない() throws Exception {
        // 有網の新規（裁定 2026-11-17: Excel 面板の買取も Web と同じ 5 円単位）
        JsonNode slip = newSlip(fiveYenBody(null, "7392", "PURCHASE"));
        int no = slip.path("slipNo").asInt();
        assertThat(slip.path("items").get(0).path("amount").decimalValue()).isEqualByComparingTo("3855");
        assertThat(slip.path("totalAmount").decimalValue()).isEqualByComparingTo("3855");
        assertThat(slip.path("taxAmount").decimalValue()).isEqualByComparingTo("350"); // round(3855×10/110)

        // 同じ中身のまま重存 → 金額は動かない
        JsonNode resaved = ok(put(no, fiveYenBody(no, "7392", "PURCHASE")), 200);
        assertThat(resaved.path("totalAmount").decimalValue()).isEqualByComparingTo("3855");
        assertThat(resaved.path("items").get(0).path("amount").decimalValue()).isEqualByComparingTo("3855");

        // 仮番の新規も同じ口径
        JsonNode pv = ok(createProvisional(UUID.randomUUID().toString(), "dev-5yen", "仮-5YEN-1",
                fiveYenBody(null, "7393", "PURCHASE")), 201).path("slip");
        assertThat(pv.path("totalAmount").decimalValue()).isEqualByComparingTo("3855");

        // 行ごとにも切る（Web の改単と同じ）: 2 行 116.95kg×¥33 = 各 3,859 → 各 3,855・合計 7,710
        ObjectNode twoBody = fiveYenBody(null, "7395", "PURCHASE");
        ((ObjectNode) twoBody.path("items").get(0)).put("grossWeight", 116.95);
        ((com.fasterxml.jackson.databind.node.ArrayNode) twoBody.path("items")).add(twoBody.path("items").get(0).deepCopy());
        JsonNode twoSlip = newSlip(twoBody);
        int two = twoSlip.path("slipNo").asInt();
        twoBody.put("slipNo", two);
        assertThat(twoSlip.path("items").get(0).path("amount").decimalValue()).isEqualByComparingTo("3855");
        assertThat(twoSlip.path("items").get(1).path("amount").decimalValue()).isEqualByComparingTo("3855");
        assertThat(twoSlip.path("totalAmount").decimalValue()).isEqualByComparingTo("7710");
        JsonNode twoResaved = ok(put(two, twoBody), 200);
        assertThat(twoResaved.path("items").get(0).path("amount").decimalValue()).isEqualByComparingTo("3855");
        assertThat(twoResaved.path("totalAmount").decimalValue()).isEqualByComparingTo("7710");

        // 販売は対象外: 明細 3,856・外税 386・合計 4,242
        JsonNode sale = newSlip(fiveYenBody(null, "7394", "SALE"));
        assertThat(sale.path("items").get(0).path("amount").decimalValue()).isEqualByComparingTo("3856");
        assertThat(sale.path("totalAmount").decimalValue()).isEqualByComparingTo("4242");
    }

    /** n 行の買取（各行 10kg × ¥(30+行番号)・行の順が分かるように単価を変える） */
    ObjectNode rowsBody(Integer slipNo, String plate, int rows) {
        ObjectNode slip = slipBody(slipNo == null ? 0 : slipNo, plate);
        if (slipNo == null) slip.putNull("slipNo");
        var items = (com.fasterxml.jackson.databind.node.ArrayNode) slip.path("items");
        ObjectNode first = (ObjectNode) items.get(0);
        items.removeAll();
        for (int i = 1; i <= rows; i++) items.add(first.deepCopy().put("unitPrice", 30 + i));
        return slip;
    }

    HttpResponse<String> createGroup(String clientId, ObjectNode slip, List<Integer> slipNos) throws Exception {
        ObjectNode body = json.createObjectNode().put("clientId", clientId);
        if (slipNos != null) { var a = body.putArray("slipNos"); slipNos.forEach(a::add); }
        body.set("slip", slip);
        return send("POST", "/excel/slips", op, body.toString());
    }

    List<Integer> sheetSizes(JsonNode slips) {
        List<Integer> out = new ArrayList<>();
        slips.forEach(s -> out.add(s.path("items").size()));
        return out;
    }

    @Test void 拆単_15行は5_5_5の3枚を1度に作り_続きは1枚目に繋がり_同じclientIdの再送は3枚のまま() throws Exception {
        String clientId = UUID.randomUUID().toString();
        JsonNode r = ok(createGroup(clientId, rowsBody(null, "7381", 15), null), 201);
        JsonNode slips = r.path("slips");
        List<Integer> nos = new ArrayList<>();
        slips.forEach(x -> nos.add(x.path("slipNo").asInt()));
        assertThat(nos).hasSize(3).isSorted().doesNotHaveDuplicates();
        assertThat(sheetSizes(slips)).containsExactly(5, 5, 5);
        long rootId = slips.get(0).path("id").asLong();
        assertThat(r.path("slip").path("id").asLong()).isEqualTo(rootId);
        for (int k = 0; k < 3; k++) {
            assertThat(slips.get(k).path("slipNo").asInt()).isEqualTo(nos.get(k));
            assertThat(slips.get(k).path("seq").asInt()).isEqualTo(k + 1);
        }
        assertThat(slips.get(0).has("continuationOfSlipId")).isFalse();
        assertThat(slips.get(1).path("continuationOfSlipId").asLong()).isEqualTo(rootId);
        assertThat(slips.get(2).path("continuationOfSlipId").asLong()).isEqualTo(rootId);
        // 行の順のまま切る（2 枚目の 1 行目は元の 6 行目＝¥36）
        assertThat(slips.get(1).path("items").get(0).path("unitPrice").decimalValue()).isEqualByComparingTo("36");
        // 各枚が自分の合計（10kg×(31..35)=1650 → 5 円単位でそのまま）
        assertThat(slips.get(0).path("totalAmount").decimalValue()).isEqualByComparingTo("1650");
        // Web の束と同じ（印刷の束・n/N はここを見る）
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE continuation_of_slip_id=?", Integer.class, rootId))
                .isEqualTo(2);

        JsonNode again = ok(createGroup(clientId, rowsBody(null, "7381", 15), null), 200);
        assertThat(again.path("duplicate").asBoolean()).isTrue();
        assertThat(sheetSizes(again.path("slips"))).containsExactly(5, 5, 5);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no='7381'", Integer.class)).isEqualTo(3);

        // 7 行を超える 1 枚の修正は断る（黙って前の行だけ残さない）
        var tooMany = put(nos.get(1), rowsBody(nos.get(1), "7381", 8));
        assertThat(tooMany.statusCode()).as(tooMany.body()).isEqualTo(400);
        assertThat(json.readTree(tooMany.body()).path("error").asText()).isEqualTo("TOO_MANY_ITEMS");
        // 続きの 1 枚を 7 行以内で直すのは通る
        assertThat(ok(put(nos.get(1), rowsBody(nos.get(1), "7381", 4)), 200).path("items").size()).isEqualTo(4);
    }

    HttpResponse<String> putGroup(int no, ObjectNode slip) throws Exception {
        ObjectNode body = json.createObjectNode().put("baseVersion", versionOf(no));
        body.set("slip", slip);
        return send("PUT", "/excel/slips/" + no, op, body.toString());
    }

    String statusOf(int no) { return jdbc.queryForObject("SELECT status FROM slips WHERE slip_no=?", String.class, no); }

    @Test void 改単_未印刷の束はWebと同じく切り直し_減った枚は作廃_増えた枚はサーバーが番号を振る() throws Exception {
        JsonNode r = ok(createGroup(UUID.randomUUID().toString(), rowsBody(null, "7384", 15), null), 201);
        List<Integer> nos = new ArrayList<>();
        r.path("slips").forEach(x -> nos.add(x.path("slipNo").asInt()));
        long rootId = r.path("slip").path("id").asLong();
        assertThat(r.path("slips").get(2).path("status").asText()).isEqualTo("SAVED");

        // 15 → 8 行: 5+3・3 枚目は作廃（Web の理由と同じ・番号は戻さない）
        JsonNode shrunk = ok(putGroup(nos.get(0), rowsBody(nos.get(0), "7384", 8)), 200);
        assertThat(sheetSizes(shrunk.path("slips"))).containsExactly(5, 3);
        assertThat(shrunk.path("slipNo").asInt()).as("応答の頭は 1 枚目（従来の形）").isEqualTo(nos.get(0));
        assertThat(shrunk.path("voided").get(0).asInt()).isEqualTo(nos.get(2));
        assertThat(statusOf(nos.get(2))).isEqualTo("VOID");
        assertThat(jdbc.queryForObject("SELECT cancel_reason FROM slips WHERE slip_no=?", String.class, nos.get(2)))
                .isEqualTo("続き伝票の行が減ったため");
        // 2 枚目の 1 行目は元の 6 行目（行の順のまま切り直す）
        assertThat(shrunk.path("slips").get(1).path("items").get(0).path("unitPrice").decimalValue()).isEqualByComparingTo("36");

        // 8 → 15 行: 3 枚目が要る。番号は Web と同じ序列からサーバーが振る（作廃した番号は使い回さない）
        int webBefore = webSlipNo("7484");
        JsonNode grown = ok(putGroup(nos.get(0), rowsBody(nos.get(0), "7384", 15)), 200);
        assertThat(sheetSizes(grown.path("slips"))).containsExactly(5, 5, 5);
        JsonNode third = grown.path("slips").get(2);
        assertThat(third.path("slipNo").asInt()).isGreaterThan(webBefore).isNotEqualTo(nos.get(2));
        assertThat(third.path("status").asText()).as("新しい枚も Web と同じく未印刷").isEqualTo("SAVED");
        assertThat(third.path("continuationOfSlipId").asLong()).isEqualTo(rootId);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no='7384' AND status<>'VOID'", Integer.class))
                .isEqualTo(3);
    }

    long seqNow() { return jdbc.queryForObject("SELECT last_value FROM slip_no_seq", Long.class); }

    /** 単価が上限を超える行（後端の範囲検証で落ちる・Web と同じ検証） */
    ObjectNode badLine(ObjectNode slip, int index) {
        ((ObjectNode) slip.path("items").get(index)).put("unitPrice", 99_999_999);
        return slip;
    }

    @Test void 欠番_検証で落ちた新規と改単は番号を1つも消費しない_Webと同じく採番は検証の後() throws Exception {
        // 統括窓 11-18: 「先に採って後で検証」だと打ち間違い 1 枚ごとに永久欠番が出る（Web は B3 で直してある）
        webSlipNo("7490");
        long before = seqNow();
        var single = create(UUID.randomUUID().toString(), badLine(slipWithoutNo("7491"), 0));
        assertThat(single.statusCode()).as(single.body()).isEqualTo(400);
        var group = createGroup(UUID.randomUUID().toString(), badLine(rowsBody(null, "7491", 8), 7), null);
        assertThat(group.statusCode()).as("2 枚目の行で落ちても 1 枚目の番号も採らない " + group.body()).isEqualTo(400);
        var prov = createProvisional(UUID.randomUUID().toString(), device, "仮-7491-01", badLine(slipWithoutNo("7491"), 0));
        assertThat(prov.statusCode()).as(prov.body()).isEqualTo(400);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no='7491'", Integer.class)).isZero();
        assertThat(seqNow()).as("検証で落ちた新規は序列を進めない").isEqualTo(before);

        // 改単で枚が増え、増えた枚の行で落ちる → 何も直さず番号も採らない
        JsonNode r = ok(createGroup(UUID.randomUUID().toString(), rowsBody(null, "7492", 5), null), 201);
        int no = r.path("slip").path("slipNo").asInt();
        long beforeUpdate = seqNow();
        var grown = putGroup(no, badLine(rowsBody(no, "7492", 15), 14));
        assertThat(grown.statusCode()).as(grown.body()).isEqualTo(400);
        assertThat(seqNow()).as("検証で落ちた改単は序列を進めない").isEqualTo(beforeUpdate);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no='7492'", Integer.class)).isEqualTo(1);

        // 次の開単は連番（欠番が出ていない）
        assertThat(webSlipNo("7493")).isEqualTo((int) beforeUpdate + 1);
    }

    @Test void 改単_印刷済の続きが減るなら1枚も直さず409でWebの作廃へ案内する() throws Exception {
        JsonNode r = ok(createGroup(UUID.randomUUID().toString(), rowsBody(null, "7385", 15), null), 201);
        List<Integer> nos = new ArrayList<>();
        r.path("slips").forEach(x -> nos.add(x.path("slipNo").asInt()));
        for (JsonNode sheet : r.path("slips")) markPrinted(sheet);
        int rootVersion = versionOf(nos.get(0));

        var blocked = putGroup(nos.get(0), rowsBody(nos.get(0), "7385", 8));
        assertThat(blocked.statusCode()).as(blocked.body()).isEqualTo(409);
        JsonNode b = json.readTree(blocked.body());
        assertThat(b.path("error").asText()).isEqualTo("CONTINUATION_PRINTED");
        assertThat(b.path("slipNos").get(0).asInt()).isEqualTo(nos.get(2));
        assertThat(b.path("message").asText()).contains("Web で作廃");
        // サーバーは自動で作廃しない・1 枚も直さない
        assertThat(statusOf(nos.get(2))).isEqualTo("PRINTED");
        assertThat(versionOf(nos.get(0))).isEqualTo(rootVersion);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_items i JOIN slips s ON s.id=i.slip_id WHERE s.slip_no=?",
                Integer.class, nos.get(1))).isEqualTo(5);

        // 枚数が変わらない修正は印刷済でも通り、印刷済に戻る（従来どおり）
        JsonNode same = ok(putGroup(nos.get(0), rowsBody(nos.get(0), "7385", 16)), 200);
        assertThat(sheetSizes(same.path("slips"))).containsExactly(6, 5, 5);
        assertThat(statusOf(nos.get(2))).isEqualTo("PRINTED");
    }

    List<Integer> pendingNos() throws Exception {
        List<Integer> out = new ArrayList<>();
        ok(send("GET", "/cash/ledger/pending", op, null), 200).forEach(r -> out.add(r.path("slipNo").asInt()));
        return out;
    }

    /** 断網の補発: 仮番＋（刷ったなら）本地の印刷時刻 */
    ObjectNode offlineBody(String clientId, ObjectNode slip, String provisionalNo, Boolean printedLocally, String at) {
        ObjectNode body = json.createObjectNode().put("clientId", clientId).put("deviceId", device);
        if (provisionalNo != null) body.put("provisionalNo", provisionalNo);
        if (printedLocally != null) body.put("printedLocally", printedLocally);
        if (at != null) body.put("localPrintedAt", at);
        body.set("slip", slip);
        return body;
    }

    LocalDateTime printedAtOf(int no) {
        return jdbc.queryForObject("SELECT printed_at FROM slips WHERE slip_no=?", LocalDateTime.class, no);
    }

    @Test void 印刷_連網の新規は未記入一覧に出ずEnterで出る_断網の補発は本地の印刷時刻で印刷済_記入は本地の時刻で補記() throws Exception {
        // 連網: Esc（印刷せずに閉じる）なら Web と同じく SAVED のまま＝出納帳の「未記入」に出ない
        JsonNode online = newSlip(slipWithoutNo("7386"));
        int a = online.path("slipNo").asInt();
        assertThat(pendingNos()).doesNotContain(a);
        markPrinted(online);
        assertThat(pendingNos()).as("Enter → mark-printed で初めて未記入に出る").contains(a);

        // 断網の補発: 店の Excel で仮番のまま刷った 8 行（2 枚）。来網後に正式番号・明示の印で全枚を印刷済・printed_at は本地の時刻
        LocalDateTime at = LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")).minusMinutes(30).withNano(0);
        String clientId = UUID.randomUUID().toString();
        String pv = "仮-" + UUID.randomUUID().toString().substring(0, 6).toUpperCase() + "-OFF";
        ObjectNode body = offlineBody(clientId, rowsBody(null, "7387", 8), pv, true, at.toString());
        JsonNode r = ok(send("POST", "/excel/slips", op, body.toString()), 201);
        List<Integer> nos = new ArrayList<>();
        r.path("slips").forEach(x -> nos.add(x.path("slipNo").asInt()));
        assertThat(nos).hasSize(2);
        assertThat(r.path("slip").path("excelProvisionalNo").asText()).isEqualTo(pv);
        for (int k = 0; k < 2; k++) {
            assertThat(r.path("slips").get(k).path("status").asText()).isEqualTo("PRINTED");
            assertThat(statusOf(nos.get(k))).isEqualTo("PRINTED");
            assertThat(printedAtOf(nos.get(k))).isEqualTo(at);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log a JOIN slips s ON s.id=a.slip_id "
                    + "WHERE s.slip_no=? AND a.action='PRINT'", Integer.class, nos.get(k))).isEqualTo(1);
        }
        assertThat(pendingNos()).containsAll(nos);
        // 再送は何も変えない
        JsonNode again = ok(send("POST", "/excel/slips", op, body.toString()), 200);
        assertThat(again.path("duplicate").asBoolean()).isTrue();
        assertThat(printedAtOf(nos.get(0))).isEqualTo(at);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log a JOIN slips s ON s.id=a.slip_id "
                + "WHERE s.slip_no=? AND a.action='PRINT'", Integer.class, nos.get(0))).isEqualTo(1);

        // 断網中の「出納帳へ記入」は来網後に Web と同じ /cash/ledger/confirm へ本地の時刻で（後端は変えない）
        LocalDateTime confirmedAt = at.plusMinutes(1);
        long rootId = r.path("slip").path("id").asLong();
        ok(send("POST", "/cash/ledger/confirm", op, json.createObjectNode().put("slipId", rootId)
                .put("confirmedAt", confirmedAt.toString()).toString()), 201);
        assertThat(statusOf(nos.get(0))).isEqualTo("LEDGER_CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT confirmed_at FROM cash_ledger_entries WHERE slip_id=?",
                LocalDateTime.class, rootId)).isEqualTo(confirmedAt);

        // 既定で印刷済にしない: 印と時刻は対・形・未来は 400 で何も作らない
        String[][] bad = {{"true", null, "LOCAL_PRINTED_AT_REQUIRED"}, {null, at.toString(), "LOCAL_PRINTED_AT_WITHOUT_FLAG"},
                {"false", at.toString(), "LOCAL_PRINTED_AT_WITHOUT_FLAG"}, {"true", "2026/11/18 10:00", "LOCAL_PRINTED_AT_INVALID"},
                {"true", at.plusDays(1).toString(), "LOCAL_PRINTED_AT_FUTURE"}};
        for (String[] c : bad) {
            var res = send("POST", "/excel/slips", op, offlineBody(UUID.randomUUID().toString(), slipWithoutNo("7388"),
                    "仮-BAD-" + c[2].length(), c[0] == null ? null : Boolean.valueOf(c[0]), c[1]).toString());
            assertThat(res.statusCode()).as(res.body()).isEqualTo(400);
            assertThat(json.readTree(res.body()).path("error").asText()).isEqualTo(c[2]);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no='7388'", Integer.class)).isZero();
    }

    @Test void 拆単_仮番の8行は番号をサーバーがWebと同じ序列から2つ振り_続きの枚は紙と同じく仮番に枝番() throws Exception {
        int webBefore = webSlipNo("7383");
        JsonNode r = ok(createProvisional(UUID.randomUUID().toString(), "dev-split", "仮-SPLIT-1",
                rowsBody(null, "7383", 8)), 201);
        JsonNode slips = r.path("slips");
        assertThat(sheetSizes(slips)).containsExactly(5, 3);
        int n1 = slips.get(0).path("slipNo").asInt(), n2 = slips.get(1).path("slipNo").asInt();
        assertThat(n1).isGreaterThan(webBefore);
        assertThat(n2).isGreaterThan(n1);
        assertThat(webSlipNo("7383")).isGreaterThan(n2);
        assertThat(slips.get(0).path("excelProvisionalNo").asText()).isEqualTo("仮-SPLIT-1");
        assertThat(slips.get(1).path("excelProvisionalNo").asText()).isEqualTo("仮-SPLIT-1-2");
        assertThat(slips.get(1).path("continuationOfSlipId").asLong()).isEqualTo(slips.get(0).path("id").asLong());
        assertThat(slips.get(0).path("excelProvisionalConflict").asBoolean()).isFalse();
        assertThat(slips.get(1).path("excelProvisionalConflict").asBoolean()).isFalse();
        assertThat(ok(send("GET", byProvisional("仮-SPLIT-1"), op, null), 200).path("matches").size()).isEqualTo(1);
    }

    @Test void 拆単_断網の15行3枚_客が3枚目の紙を持って来ても仮番で引ける_手書きの長い仮番も枝番() throws Exception {
        // ② 11-18 実測: 紙は 仮-…-002 / 仮-…-002-2 / 仮-…-002-3 と刷られるのに 2・3 枚目が空で、柜台が引けなかった
        String pv = "仮-K7Q2M9-H261118-01";
        JsonNode slips = ok(createProvisional(UUID.randomUUID().toString(), "dev-split3", pv,
                rowsBody(null, "7388", 15)), 201).path("slips");
        assertThat(sheetSizes(slips)).containsExactly(5, 5, 5);
        for (int k = 0; k < 3; k++) {
            String paper = k == 0 ? pv : pv + "-" + (k + 1);
            JsonNode m = ok(send("GET", byProvisional(paper.toLowerCase()), op, null), 200).path("matches");
            assertThat(m.size()).as(paper).isEqualTo(1);
            assertThat(m.get(0).path("slipNo").asInt()).as(paper).isEqualTo(slips.get(k).path("slipNo").asInt());
            String q = java.net.URLEncoder.encode(paper, java.nio.charset.StandardCharsets.UTF_8);
            JsonNode web = ok(send("GET", "/slips/search?dateFrom=2000-01-01&dateTo=2099-12-31&page=1&size=20&provisionalNo="
                    + q, op, null), 200);
            assertThat(web.toString()).as("Web の取引履歴でも " + paper)
                    .contains("\"slipNo\":" + slips.get(k).path("slipNo").asInt());
            // page を付けない古い形（配列で返す）でも仮番の条件を落とさない（11-18 ② 実測: 期間の全件が返っていた）
            JsonNode legacy = ok(send("GET", "/slips/search?dateFrom=2000-01-01&dateTo=2099-12-31&provisionalNo=" + q,
                    op, null), 200);
            assertThat(legacy.isArray()).as("古い形は配列のまま").isTrue();
            assertThat(legacy).as("page なしでも " + paper + " の 1 枚だけ").hasSize(1);
            assertThat(legacy.get(0).path("slipNo").asInt()).isEqualTo(slips.get(k).path("slipNo").asInt());
        }
        // 対照: 条件が名前・車牌だけの古い形は従来どおり（同じ車牌の 3 枚が全部出る＝上の 1 枚は条件が効いた結果）
        JsonNode byPlate = ok(send("GET", "/slips/search?dateFrom=2000-01-01&dateTo=2099-12-31&plateNo=7388", op, null), 200);
        assertThat(byPlate.isArray()).isTrue();
        assertThat(byPlate).hasSize(3);
        assertThat(jdbc.queryForObject("SELECT count(DISTINCT excel_device_id) FROM slips WHERE plate_no='7388'", Integer.class))
                .as("端末も全枚に").isEqualTo(1);

        // 同じ仮番の別の束が来たら（撞号）、両方の束の全枚が要確認
        JsonNode other = ok(createProvisional(UUID.randomUUID().toString(), "dev-split4", pv,
                rowsBody(null, "7389", 8)), 201).path("slips");
        assertThat(other.get(1).path("excelProvisionalNo").asText()).isEqualTo(pv + "-2");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE plate_no IN ('7388','7389') "
                + "AND NOT excel_provisional_conflict", Integer.class)).as("5 枚とも要確認").isZero();

        // 40 字いっぱいの仮番でも枝番で列が溢れない（形は締めない）
        String longest = "仮-" + "L".repeat(38);
        JsonNode full = ok(createProvisional(UUID.randomUUID().toString(), "dev-split5", longest,
                rowsBody(null, "7386", 8)), 201).path("slips");
        assertThat(full.get(1).path("excelProvisionalNo").asText()).isEqualTo(longest + "-2");
    }

    @Test void 拆単_有網で届いた束を同じclientIdで仮番付きに送り直すと続きの枚にも枝番() throws Exception {
        String clientId = UUID.randomUUID().toString();
        JsonNode first = ok(createGroup(clientId, rowsBody(null, "7387", 8), null), 201).path("slips");
        assertThat(first.get(1).has("excelProvisionalNo")).isFalse();
        JsonNode again = ok(createProvisional(clientId, "dev-resend", "仮-RESEND-1", rowsBody(null, "7387", 8)), 200);
        assertThat(again.path("slips").get(0).path("excelProvisionalNo").asText()).isEqualTo("仮-RESEND-1");
        assertThat(again.path("slips").get(1).path("excelProvisionalNo").asText()).isEqualTo("仮-RESEND-1-2");
        assertThat(again.path("slips").get(1).path("slipNo").asInt()).isEqualTo(first.get(1).path("slipNo").asInt());
    }

    @Test void clientIdがUUIDでなければ400() throws Exception {
        assertThat(create("abc", slipWithoutNo("7313")).statusCode()).isEqualTo(400);
    }

    @Test void 游標_初回は変更を返さず_その後のExcelとWebの変更を出どころ付きで返す() throws Exception {
        String c0 = cursorNow();
        JsonNode empty = ok(send("GET", "/excel/changes?cursor=" + c0, op, null), 200);
        assertThat(empty.path("changes").size()).isZero();

        int no = newSlipNo("7314");
        JsonNode page = ok(send("GET", "/excel/changes?cursor=" + c0, op, null), 200);
        List<String> sources = new ArrayList<>();
        page.path("changes").forEach(ch -> {
            if (ch.path("entity").asText().equals("SLIP") && ch.path("slipNo").asInt() == no) {
                sources.add(ch.path("source").asText());
            }
        });
        assertThat(sources).isNotEmpty().containsOnly("EXCEL");

        String c1 = page.path("cursor").asText();
        var req = new CreateSlipRequest();
        var item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("鉄くず"); item.setGrossWeight(new BigDecimal("5")); item.setUnitPrice(new BigDecimal("20"));
        req.setCustomerName("合成Web客"); req.setPlateNo("7315"); req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH"); req.setOperatorName("合成"); req.setSkipNotification(true); req.setItems(List.of(item));
        SlipDTO web = slips.create(req);
        JsonNode next = ok(send("GET", "/excel/changes?cursor=" + c1, op, null), 200);
        List<String> webSources = new ArrayList<>();
        next.path("changes").forEach(ch -> {
            if (ch.path("entity").asText().equals("SLIP") && ch.path("entityId").asLong() == web.getId()) {
                webSources.add(ch.path("source").asText());
            }
        });
        assertThat(webSources).isNotEmpty().containsOnly("WEB");
    }

    @Test void 巻き戻った取引の変更行は残らない() {
        Long before = jdbc.queryForObject("SELECT coalesce(max(seq),0) FROM sync_changes", Long.class);
        assertThatThrownBy(() -> new TransactionTemplate(txManager).executeWithoutResult(s -> {
            jdbc.update("INSERT INTO customers(name, plate_no) VALUES ('合成巻戻し客', '7316')");
            throw new IllegalStateException("巻き戻す");
        })).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sync_changes WHERE seq > ?", Integer.class, before)).isZero();
    }

    @Test void 修正_版が古ければ409と差分で何も書かず_forceなら監査に残して直す() throws Exception {
        JsonNode slip = markPrinted(newSlip(slipWithoutNo("7317")));
        int no = slip.path("slipNo").asInt();
        int v = slip.path("version").asInt();

        // Web 側で先に直された想定: 版を進める
        jdbc.update("UPDATE slips SET remarks='Web側の変更', version=version+1 WHERE slip_no=?", no);

        ObjectNode mine = slipBody(no, "7317");
        ((ObjectNode) mine.path("items").get(0)).put("grossWeight", 20);
        ObjectNode body = json.createObjectNode().put("baseVersion", v);
        body.set("slip", mine);
        var conflict = send("PUT", "/excel/slips/" + no, op, body.toString());
        assertThat(conflict.statusCode()).as(conflict.body()).isEqualTo(409);
        JsonNode c = json.readTree(conflict.body());
        assertThat(c.path("error").asText()).isEqualTo("VERSION_CONFLICT");
        assertThat(c.path("server").path("version").asInt()).isEqualTo(v + 1);
        assertThat(c.path("diff").toString()).contains("items[1].grossWeight").contains("remarks");
        // 弾窓の「誰が・いつ直したか」＝伝票の最後の監査行（Web 側で直した人・建単の行より後の時刻にする）
        jdbc.update("INSERT INTO slip_audit_log(slip_id, slip_no, action, operator_name, created_at) "
                + "SELECT id, slip_no, 'UPDATE', '合成Web係', TIMESTAMP '2099-01-02 10:15:00' FROM slips WHERE slip_no=?", no);
        JsonNode c2 = json.readTree(send("PUT", "/excel/slips/" + no, op, body.toString()).body());
        assertThat(c2.path("changedBy").asText()).isEqualTo("合成Web係");
        assertThat(c2.path("changedAt").asText()).startsWith("2099-01-02T10:15");
        assertThat(jdbc.queryForObject("SELECT total_amount FROM slips WHERE slip_no=?", BigDecimal.class, no))
                .isEqualByComparingTo("300");

        body.put("force", true);
        JsonNode forced = ok(send("PUT", "/excel/slips/" + no, op, body.toString()), 200);
        assertThat(forced.path("totalAmount").decimalValue()).isEqualByComparingTo("600");
        assertThat(forced.path("status").asText()).isEqualTo("PRINTED");
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM slip_audit_log a JOIN slips s ON s.id=a.slip_id WHERE s.slip_no=? AND a.action='EXCEL_FORCE_OVERWRITE'",
                Integer.class, no)).isEqualTo(1);
    }

    @Test void 修正_版が合えば印刷済でもWebと同じ経路で直り印刷済に戻る() throws Exception {
        JsonNode slip = markPrinted(newSlip(slipWithoutNo("7318")));
        int no = slip.path("slipNo").asInt();
        ObjectNode mine = slipBody(no, "7318");
        ((ObjectNode) mine.path("items").get(0)).put("unitPrice", 40);
        ObjectNode body = json.createObjectNode().put("baseVersion", slip.path("version").asInt());
        body.set("slip", mine);
        JsonNode updated = ok(send("PUT", "/excel/slips/" + no, op, body.toString()), 200);
        assertThat(updated.path("totalAmount").decimalValue()).isEqualByComparingTo("400");
        assertThat(updated.path("status").asText()).isEqualTo("PRINTED");
        assertThat(updated.path("version").asInt()).isGreaterThan(slip.path("version").asInt());
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM slip_audit_log a JOIN slips s ON s.id=a.slip_id WHERE s.slip_no=? AND a.action='EXCEL_FORCE_OVERWRITE'",
                Integer.class, no)).isZero();
    }

    @Test void 法定台帳_Excelの修正は台帳の出どころを生まれのまま保つ_Excelの伝票はEXCEL_Webの伝票はWEB() throws Exception {
        // Excel で開いた伝票: 台帳は「Excel経由・未確認」（V101・裁定 18）。Excel で直しても WEB に化けない
        JsonNode excel = newSlip(slipWithoutNo("7319"));
        int excelNo = excel.path("slipNo").asInt();
        assertThat(ledgerOrigin(excelNo)).as("Excel の新規").isEqualTo("EXCEL");
        ObjectNode mine = slipBody(excelNo, "7319");
        ((ObjectNode) mine.path("items").get(0)).put("unitPrice", 40);
        ok(put(excelNo, mine), 200);
        assertThat(ledgerOrigin(excelNo)).as("Excel の修正の後").isEqualTo("EXCEL");

        // Web で開いた伝票を Excel で直しても EXCEL にはしない（出どころは伝票の生まれ）
        int webNo = webSlipNo("7320");
        assertThat(ledgerOrigin(webNo)).as("Web の新規").isEqualTo("WEB");
        ObjectNode theirs = slipBody(webNo, "7320");
        ((ObjectNode) theirs.path("items").get(0)).put("unitPrice", 40);
        ok(put(webNo, theirs), 200);
        assertThat(ledgerOrigin(webNo)).as("Web の伝票を Excel で修正した後").isEqualTo("WEB");
    }

    @Test void 触発器_変更行が書けなくても営業の書き込みは止めない_Web開単もExcel開単も顧客も商品も通る() throws Exception {
        // 宁可记错，也不能挡营业: 変更行の INSERT をわざと全部失敗させ、元の書き込みが通ることを見る
        jdbc.execute("ALTER TABLE sync_changes ADD CONSTRAINT ck_test_break_sync_changes CHECK (seq < 0) NOT VALID");
        try {
            long before = jdbc.queryForObject("SELECT count(*) FROM sync_changes", Long.class);
            int webNo = webSlipNo("7451");   // slips + slip_items の触発器
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_items i JOIN slips s ON s.id=i.slip_id WHERE s.slip_no=?",
                    Integer.class, webNo)).as("Web の明細も入っている").isEqualTo(1);
            assertThat(newSlip(slipWithoutNo("7452")).path("slipNo").asInt()).as("Excel の開単").isPositive();
            jdbc.update("INSERT INTO customers(name, plate_no) VALUES ('合成触発器故障客', '7453')");
            assertThat(jdbc.update("UPDATE products SET name = name WHERE id = (SELECT min(id) FROM products)"))
                    .as("商品の更新").isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM sync_changes", Long.class))
                    .as("変更行は書けていない（＝本当に失敗させた）").isEqualTo(before);
        } finally {
            jdbc.execute("ALTER TABLE sync_changes DROP CONSTRAINT ck_test_break_sync_changes");
        }
        // 直ったらまた書く
        long before = jdbc.queryForObject("SELECT count(*) FROM sync_changes", Long.class);
        webSlipNo("7451");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sync_changes", Long.class)).isGreaterThan(before);
    }

    /** 游標で頁を送りきるまで読み、見えた顧客 id を足す。最後の游標を返す */
    String drainCustomers(String cursor, java.util.Set<Long> seen) {
        for (int page = 0; page < 50; page++) {
            var p = excel.changesSince(cursor);
            p.changes().stream().filter(c -> "CUSTOMER".equals(c.entity())).forEach(c -> seen.add(c.entityId()));
            cursor = p.cursor();
            if (!p.hasMore()) return cursor;
        }
        throw new AssertionError("頁送りが終わらない: " + cursor);
    }

    @Test void 游標_頁送りの途中で遅れてcommitした取引の変更も取りこぼさない() throws Exception {
        // A 予審①（probe1 と同じ形）: xid の小さい取引 T1 を開いたまま、後から始めた取引で 1 頁を超える変更を commit。
        // 1 頁目を読んだ後に T1 が commit しても、その後の頁送りか次の poll で T1 の変更が必ず返る
        String c0 = excel.changesSince(null).cursor();
        java.util.Set<Long> seen = new java.util.HashSet<>();
        long lateId;
        java.util.List<Long> bulk = new ArrayList<>();
        try (java.sql.Connection late = dataSource.getConnection()) {
            late.setAutoCommit(false);
            try (var st = late.prepareStatement(
                    "INSERT INTO customers(name, plate_no) VALUES ('合成遅延客', '7457') RETURNING id");
                 var rs = st.executeQuery()) {
                rs.next();
                lateId = rs.getLong(1);
            }
            new org.springframework.transaction.support.TransactionTemplate(txManager).executeWithoutResult(t -> {
                for (int i = 0; i < ExcelSyncService.CHANGES_PAGE + 50; i++) {
                    bulk.add(jdbc.queryForObject("INSERT INTO customers(name, plate_no) VALUES (?, '7458') RETURNING id",
                            Long.class, "合成一括客" + i));
                }
            });
            var first = excel.changesSince(c0);
            first.changes().stream().filter(c -> "CUSTOMER".equals(c.entity())).forEach(c -> seen.add(c.entityId()));
            late.commit();   // 1 頁目を読んだ後に遅れて commit
            String cur = first.hasMore() ? drainCustomers(first.cursor(), seen) : first.cursor();
            drainCustomers(cur, seen);   // 次の poll
        }
        assertThat(seen).as("一括の変更").containsAll(bulk);
        assertThat(seen).as("遅れて commit した顧客").contains(lateId);
    }

    @Test void 補発_有網の新規の応答が落ち本地で刷って仮番で送り直すと印刷済になる_何度送っても印刷は1回() throws Exception {
        // A 予審②（probe2 と同じ形）: 1 回目は有網の新規（SAVED）。応答が落ちて面板は断網扱い → 本地で刷る → 同じ clientId で仮番＋printedLocally
        String clientId = UUID.randomUUID().toString();
        int no = ok(create(clientId, slipWithoutNo("7456")), 201).path("slip").path("slipNo").asInt();
        assertThat(statusOf(no)).isEqualTo("SAVED");
        LocalDateTime at = LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")).minusMinutes(5).withNano(0);
        String pv = "仮-" + UUID.randomUUID().toString().substring(0, 6).toUpperCase() + "-DUP";
        ObjectNode body = offlineBody(clientId, slipWithoutNo("7456"), pv, true, at.toString());
        JsonNode r = ok(send("POST", "/excel/slips", op, body.toString()), 200);
        assertThat(r.path("duplicate").asBoolean()).isTrue();
        assertThat(r.path("slip").path("slipNo").asInt()).isEqualTo(no);
        assertThat(r.path("slip").path("status").asText()).as("応答").isEqualTo("PRINTED");
        assertThat(statusOf(no)).isEqualTo("PRINTED");
        assertThat(printedAtOf(no)).as("本地で刷った時刻").isEqualTo(at);
        assertThat(pendingNos()).as("当日の未記入に出る").contains(no);
        String printAudits = "SELECT count(*) FROM slip_audit_log a JOIN slips s ON s.id=a.slip_id WHERE s.slip_no=? AND a.action='PRINT'";
        assertThat(jdbc.queryForObject(printAudits, Integer.class, no)).isEqualTo(1);
        // もう一度送っても印刷を重ねない
        ok(send("POST", "/excel/slips", op, body.toString()), 200);
        assertThat(jdbc.queryForObject(printAudits, Integer.class, no)).as("印刷の記録は 1 回").isEqualTo(1);
        assertThat(printedAtOf(no)).isEqualTo(at);
    }

    @Test void 販売_税込単価INCLはExcelの新規もWebと同じ口径_原様で重存しても合計が動かない() throws Exception {
        // A 予審③（probe3 と同じ形）: 販売 10kg × ¥110・税込単価。Web の新規なら 合計 1,100・税 100（内に含む）
        ObjectNode body = slipWithoutNo("7454").put("slipType", "SALE");
        ((ObjectNode) body.path("items").get(0)).put("unitPrice", 110).put("priceTaxMode", "INCL");
        JsonNode created = newSlip(body);
        int no = created.path("slipNo").asInt();

        ObjectNode web = slipBody(0, "7455").put("slipType", "SALE");
        web.remove("slipNo");
        ((ObjectNode) web.path("items").get(0)).put("unitPrice", 110).put("priceTaxMode", "INCL").remove(List.of("netWeight", "amount"));
        JsonNode w = ok(send("POST", "/slips", op, web.toString()), 201);
        assertThat(w.path("totalAmount").decimalValue()).as("Web の新規").isEqualByComparingTo("1100");

        assertThat(created.path("totalAmount").decimalValue()).as("Excel の新規＝Web と同じ").isEqualByComparingTo("1100");
        assertThat(created.path("taxAmount").decimalValue()).isEqualByComparingTo(w.path("taxAmount").decimalValue());
        assertThat(created.path("items").get(0).path("priceTaxMode").asText()).isEqualTo("INCL");

        JsonNode resaved = ok(put(no, body.deepCopy().put("slipNo", no)), 200);
        assertThat(resaved.path("totalAmount").decimalValue()).as("原様の重存").isEqualByComparingTo("1100");
        assertThat(resaved.path("taxAmount").decimalValue()).isEqualByComparingTo(created.path("taxAmount").decimalValue());
    }

    String ledgerOrigin(int no) {
        return jdbc.queryForObject("SELECT origin FROM slip_legal_ledger WHERE slip_no=?", String.class, no);
    }

    int versionOf(int no) { return jdbc.queryForObject("SELECT version FROM slips WHERE slip_no=?", Integer.class, no); }

    HttpResponse<String> put(int no, ObjectNode slip) throws Exception {
        ObjectNode body = json.createObjectNode().put("baseVersion", versionOf(no));
        body.set("slip", slip);
        return send("PUT", "/excel/slips/" + no, op, body.toString());
    }

    int auditCount(int no, String action) {
        return jdbc.queryForObject("SELECT count(*) FROM slip_audit_log a JOIN slips s ON s.id=a.slip_id "
                + "WHERE s.slip_no=? AND a.action=? AND a.operator_name='合成Excel操作員'", Integer.class, no, action);
    }

    @Test void 事後訂正_印刷済の支払方法はWebの事後訂正と同じ経路で直り日時は動かない() throws Exception {
        int no = markPrinted(newSlip(slipWithoutNo("7330"))).path("slipNo").asInt();
        var before = jdbc.queryForObject("SELECT transaction_date FROM slips WHERE slip_no=?", LocalDateTime.class, no);
        JsonNode r = ok(put(no, slipBody(no, "7330").put("paymentMethod", "MONTHLY")), 200);
        assertThat(r.path("paymentMethod").asText()).isEqualTo("MONTHLY");
        assertThat(r.path("status").asText()).isEqualTo("PRINTED");
        assertThat(jdbc.queryForObject("SELECT transaction_date FROM slips WHERE slip_no=?", LocalDateTime.class, no))
                .isEqualTo(before);
        assertThat(auditCount(no, "CHANGE_PAYMENT_METHOD")).as("Web の事後訂正と同じ監査（誰が何から何へ）").isEqualTo(1);
    }

    @Test void 事後訂正_記入済でも支払方法と売買を直せ_中身の修正はWebと同じく止まる() throws Exception {
        JsonNode created = newSlip(slipWithoutNo("7331"));
        int no = created.path("slipNo").asInt();
        long id = created.path("id").asLong();
        cash.confirmSlipToLedgerDetailed(id);
        assertThat(jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, id)).isEqualTo("LEDGER_CONFIRMED");
        var before = jdbc.queryForObject("SELECT transaction_date FROM slips WHERE id=?", LocalDateTime.class, id);

        JsonNode m = ok(put(no, slipBody(no, "7331").put("paymentMethod", "MONTHLY")), 200);
        assertThat(m.path("paymentMethod").asText()).isEqualTo("MONTHLY");
        assertThat(m.path("status").asText()).isEqualTo("LEDGER_CONFIRMED");
        assertThat(auditCount(no, "CHANGE_PAYMENT_METHOD")).isEqualTo(1);

        // 中身（単価）の修正は記入済では Web と同じく止まり、何も書かない
        ObjectNode price = slipBody(no, "7331").put("paymentMethod", "MONTHLY");
        ((ObjectNode) price.path("items").get(0)).put("unitPrice", 40);
        var stopped = put(no, price);
        assertThat(stopped.statusCode()).as(stopped.body()).isEqualTo(409);
        assertThat(stopped.body()).contains("記入済み");
        assertThat(jdbc.queryForObject("SELECT total_amount FROM slips WHERE id=?", BigDecimal.class, id))
                .isEqualByComparingTo("300");

        // 仕入→販売（販売は現金だけ）
        JsonNode t = ok(put(no, slipBody(no, "7331").put("slipType", "SALE").put("paymentMethod", "CASH")), 200);
        assertThat(t.path("slipType").asText()).isEqualTo("SALE");
        assertThat(t.path("paymentMethod").asText()).isEqualTo("CASH");
        assertThat(jdbc.queryForObject("SELECT transaction_date FROM slips WHERE id=?", LocalDateTime.class, id))
                .as("伝票の日時は動かさない").isEqualTo(before);
    }

    /** 通知の呼び出しを「メソッド名(種類)」の列にする。通知は服務器だけが出す */
    List<String> notifyCalls() {
        List<String> out = new ArrayList<>();
        for (var inv : org.mockito.Mockito.mockingDetails(notifications).getInvocations()) {
            String name = inv.getMethod().getName();
            if (!name.startsWith("notify")) continue;
            Object first = inv.getArguments().length > 0 ? inv.getArguments()[0] : null;
            out.add(first instanceof Enum<?> e ? name + "(" + e.name() + ")" : name);
        }
        return out;
    }

    @Test void 通知_Excelの修正はWebの編集に戻す_保存_印刷と同じ通知_事後訂正は通知しない() throws Exception {
        // Web の道: 印刷済を 編集に戻す → 保存 → 印刷（画面がする 3 手）
        JsonNode webSlip = markPrinted(newSlip(slipWithoutNo("7332")));
        int webNo = webSlip.path("slipNo").asInt();
        long webId = webSlip.path("id").asLong();
        org.mockito.Mockito.clearInvocations(notifications);
        ok(send("PATCH", "/slips/" + webId + "/cancel-print", op, null), 200);
        ObjectNode webEdit = slipBody(webNo, "7332").put("version", versionOf(webNo));
        ((ObjectNode) webEdit.path("items").get(0)).put("unitPrice", 40).remove(List.of("netWeight", "amount"));
        ok(send("PUT", "/slips/" + webId, op, webEdit.toString()), 200);
        ok(send("PATCH", "/slips/" + webId + "/mark-printed", op, null), 200);
        List<String> web = notifyCalls();

        // Excel の道: 同じ修正を 1 回の PUT で
        int exNo = markPrinted(newSlip(slipWithoutNo("7333"))).path("slipNo").asInt();
        org.mockito.Mockito.clearInvocations(notifications);
        ObjectNode exEdit = slipBody(exNo, "7333");
        ((ObjectNode) exEdit.path("items").get(0)).put("unitPrice", 40);
        ok(put(exNo, exEdit), 200);
        assertThat(notifyCalls()).as("Web: " + web).isEqualTo(web).isNotEmpty();

        // 事後訂正（支払方法だけ）は Web でも通知しない → Excel も出さない
        org.mockito.Mockito.clearInvocations(notifications);
        ok(send("PATCH", "/slips/" + webId + "/payment-method", op,
                json.createObjectNode().put("paymentMethod", "MONTHLY").put("version", versionOf(webNo)).toString()), 200);
        List<String> webAfter = notifyCalls();
        org.mockito.Mockito.clearInvocations(notifications);
        ok(put(exNo, exEdit.put("paymentMethod", "MONTHLY")), 200);  // 中身は上で直したまま・支払方法だけ
        assertThat(notifyCalls()).isEqualTo(webAfter).isEmpty();
    }

    @Test void 手元名簿_伝票で使った別の車号も客に結び付き_作廃とテストと0号は出さない() throws Exception {
        // ② #1690 から（断網中に档案の車号と違う車＝法人の 2 台目・換車でも客が引ける）
        Long cid = jdbc.queryForObject("INSERT INTO customers(name, plate_no) VALUES ('合成二台目客', '7341') RETURNING id", Long.class);
        String[] plates = {"7342", "7343", "7344", "0"};
        List<Integer> nos = new ArrayList<>();
        for (String plate : plates) {
            ObjectNode b = slipWithoutNo(plate).put("customerId", cid).put("customerName", "合成二台目客");
            nos.add(newSlip(b).path("slipNo").asInt());
        }
        jdbc.update("UPDATE slips SET status='VOID' WHERE slip_no=?", nos.get(1));
        jdbc.update("UPDATE slips SET is_test=TRUE WHERE slip_no=?", nos.get(2));

        JsonNode roster = ok(send("GET", "/excel/plate-roster", op, null), 200);
        List<String> mine = new ArrayList<>();
        roster.forEach(n -> { if (n.path("customerId").asLong() == cid) mine.add(n.path("plateNo").asText()); });
        assertThat(mine).containsExactly("7342");
        assertThat(send("GET", "/excel/plate-roster", null, null).statusCode()).isIn(401, 403);
    }

    @Test void 日統計はADMINだけ() throws Exception {
        assertThat(send("GET", "/excel/stats/daily", op, null).statusCode()).isEqualTo(403);
        assertThat(send("GET", "/excel/stats/daily", admin, null).statusCode()).isEqualTo(200);
    }

    @Test void 保持期間より古い游標は全件取り直しを求める() {
        String old = excel.changesSince(null).cursor();
        new TransactionTemplate(txManager).executeWithoutResult(s ->
                jdbc.update("INSERT INTO customers(name, plate_no) VALUES ('合成消去客', '7322')"));
        // 全部を「古い」とみなして消す
        assertThat(excel.purgeChangesBefore(LocalDateTime.now().plusDays(1))).isPositive();
        assertThat(excel.changesSince(old).resetRequired()).isTrue();
    }
    // ---- 拉回: 変更の頁 1 つ分を 1 回で取る／初回・取り直しの全量 ----

    @Test void 取り寄せ_番号の一覧を1回で返し_無い番号はmissingに作廃はVOIDのまま() throws Exception {
        JsonNode kept = newSlip(slipWithoutNo("7323"));
        JsonNode voided = newSlip(slipWithoutNo("7324"));
        List<Integer> nos = List.of(kept.path("slipNo").asInt(), voided.path("slipNo").asInt());
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=?", voided.path("id").asLong());
        int absent = jdbc.queryForObject("SELECT COALESCE(max(slip_no),0)+500000 FROM slips", Integer.class);

        ObjectNode body = json.createObjectNode();
        body.putArray("slipNos").add(nos.get(0)).add(nos.get(1)).add(nos.get(0)).add(absent);
        JsonNode r = ok(send("POST", "/excel/slips/lookup", op, body.toString()), 200);
        List<Integer> got = new ArrayList<>();
        r.path("slips").forEach(s -> got.add(s.path("slipNo").asInt()));
        assertThat(got).containsExactlyInAnyOrder(nos.get(0), nos.get(1));
        r.path("slips").forEach(s -> {
            assertThat(s.path("version").isNumber()).as("version が無いと次の PUT の baseVersion が作れない").isTrue();
            assertThat(s.path("items").size()).isEqualTo(1);
            if (s.path("slipNo").asInt() == nos.get(1)) assertThat(s.path("status").asText()).isEqualTo("VOID");
        });
        assertThat(r.path("missing").size()).isEqualTo(1);
        assertThat(r.path("missing").get(0).asInt()).isEqualTo(absent);

        ObjectNode tooMany = json.createObjectNode();
        var arr = tooMany.putArray("slipNos");
        for (int i = 0; i <= ExcelSyncService.CHANGES_PAGE; i++) arr.add(i + 1);
        assertThat(send("POST", "/excel/slips/lookup", op, tooMany.toString()).statusCode()).isEqualTo(400);
        assertThat(send("POST", "/excel/slips/lookup", null, body.toString()).statusCode()).isIn(401, 403);
    }

    @Test void 全量_期間の伝票と先に取った游標を返し_その後の変更は游標から取れる() throws Exception {
        String today = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Tokyo")).toString();
        int no = newSlipNo("7325");

        JsonNode snap = ok(send("GET", "/excel/snapshot?from=" + today + "&to=" + today, op, null), 200);
        assertThat(snap.path("cursor").asText()).matches("\\d+\\.\\d+");
        List<Integer> got = new ArrayList<>();
        snap.path("slips").forEach(s -> got.add(s.path("slipNo").asInt()));
        assertThat(got).contains(no);
        assertThat(snap.path("truncated").asBoolean()).isFalse();

        // 全量の後に Web で直された分は、全量の游標から必ず取れる（取りこぼさない）
        long id = jdbc.queryForObject("SELECT id FROM slips WHERE slip_no=?", Long.class, no);
        jdbc.update("UPDATE slips SET remarks='合成全量後' WHERE id=?", id);
        JsonNode after = ok(send("GET", "/excel/changes?cursor=" + snap.path("cursor").asText(), op, null), 200);
        List<Long> ids = new ArrayList<>();
        after.path("changes").forEach(ch -> { if (ch.path("entity").asText().equals("SLIP")) ids.add(ch.path("entityId").asLong()); });
        assertThat(ids).contains(id);

        String from = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Tokyo")).minusDays(ExcelSyncService.SNAPSHOT_MAX_DAYS).toString();
        assertThat(send("GET", "/excel/snapshot?from=" + from + "&to=" + today, op, null).statusCode()).isEqualTo(400);
        assertThat(send("GET", "/excel/snapshot?from=" + today + "&to=" + from, op, null).statusCode()).isEqualTo(400);
    }

    // ---- Web の変更を Excel へ拉回（11-18 統括窓: 面板が要る物が changes / lookup / baseVersion で全部届くか）----
    // 🔴 Web 側の変更は<b>本物の Web の端点</b>で起こす（SQL で版を進める代用はしない）

    /** 游標 c より後の変更から (entity, entityId) の行だけ（頁を最後まで送る） */
    List<JsonNode> changesOf(String cursor, String entity, long entityId) throws Exception {
        List<JsonNode> out = new ArrayList<>();
        String c = cursor;
        for (int guard = 0; guard < 100; guard++) {
            JsonNode page = ok(send("GET", "/excel/changes?cursor=" + c, op, null), 200);
            assertThat(page.path("resetRequired").asBoolean()).as("普通の変更で取り直しを求めない").isFalse();
            page.path("changes").forEach(ch -> {
                if (ch.path("entity").asText().equals(entity) && ch.path("entityId").asLong() == entityId) out.add(ch);
            });
            c = page.path("cursor").asText();
            if (!page.path("hasMore").asBoolean()) return out;
        }
        throw new AssertionError("changes が終わらない");
    }

    JsonNode lookupOne(int no) throws Exception {
        ObjectNode body = json.createObjectNode();
        body.putArray("slipNos").add(no);
        JsonNode r = ok(send("POST", "/excel/slips/lookup", op, body.toString()), 200);
        assertThat(r.path("slips")).hasSize(1);
        return r.path("slips").get(0);
    }

    /** 変更行が Web から 1 つ以上出て、取り寄せた伝票の版が前より進んでいる（次の PUT の baseVersion が古いと分かる） */
    JsonNode pulledFromWeb(String cursor, long id, int no, int versionBefore, String what) throws Exception {
        List<JsonNode> rows = changesOf(cursor, "SLIP", id);
        assertThat(rows).as(what + ": 変更行").isNotEmpty();
        assertThat(rows).as(what + ": 出どころ").allSatisfy(ch -> assertThat(ch.path("source").asText()).isEqualTo("WEB"));
        JsonNode s = lookupOne(no);
        assertThat(s.path("version").asInt()).as(what + ": 版が進む").isGreaterThan(versionBefore);
        return s;
    }

    ObjectNode webSlipBody(int no, String plate, String customerName, int gross, int version) {
        ObjectNode b = slipBody(no, plate).put("customerName", customerName).put("version", version);
        ObjectNode item = (ObjectNode) b.path("items").get(0);
        item.put("grossWeight", gross);
        item.remove("netWeight"); item.remove("amount"); // Web は金額を直接受けない（Excel の嘘の金額は Excel の端点だけが捨てる）
        return b;
    }

    @Test void 拉回_Webで明細_金額_顧客名を直すと変更行と取り寄せで新しい中身_断網中の古い版の補発は409と服務器の全文() throws Exception {
        JsonNode created = newSlip(slipWithoutNo("7340"));
        long id = created.path("id").asLong();
        int no = created.path("slipNo").asInt();
        int v0 = created.path("version").asInt();
        String c0 = cursorNow();

        ok(send("PUT", "/slips/" + id, op, webSlipBody(no, "7340", "合成Web改名客", 20, v0).toString()), 200);
        JsonNode s = pulledFromWeb(c0, id, no, v0, "Web の改単");
        assertThat(s.path("totalAmount").decimalValue()).isEqualByComparingTo("600");
        assertThat(s.path("items").get(0).path("grossWeight").decimalValue()).isEqualByComparingTo("20");
        assertThat(s.path("customerName").asText()).isEqualTo("合成Web改名客");

        // 断網中に Excel が同じ枚を直していた: 古い版で補発 → 409・服務器の全文（明細・金額・客）・差分・誰がいつ
        ObjectNode mine = slipBody(no, "7340");
        ((ObjectNode) mine.path("items").get(0)).put("grossWeight", 30);
        ObjectNode body = json.createObjectNode().put("baseVersion", v0);
        body.set("slip", mine);
        var conflict = send("PUT", "/excel/slips/" + no, op, body.toString());
        assertThat(conflict.statusCode()).as(conflict.body()).isEqualTo(409);
        JsonNode c = json.readTree(conflict.body());
        assertThat(c.path("error").asText()).isEqualTo("VERSION_CONFLICT");
        assertThat(c.path("server").path("version").asInt()).isEqualTo(s.path("version").asInt());
        assertThat(c.path("server").path("totalAmount").decimalValue()).isEqualByComparingTo("600");
        assertThat(c.path("server").path("customerName").asText()).isEqualTo("合成Web改名客");
        assertThat(c.path("server").path("items").get(0).path("grossWeight").decimalValue()).isEqualByComparingTo("20");
        assertThat(c.path("diff").toString()).contains("items[1].grossWeight").contains("customerName");
        assertThat(c.path("changedBy").asText()).as("誰が").isNotBlank();
        assertThat(c.path("changedAt").isMissingNode() || c.path("changedAt").isNull()).as("いつ").isFalse();
        assertThat(c.path("changedVia").asText()).as("最後に直したのは Web の画面（changes の source と同じ値）").isEqualTo("WEB");
        assertThat(versionOf(no)).as("409 は何も書かない").isEqualTo(s.path("version").asInt());
    }

    /** lookup の lastChanged（番号 → 最後に直した人・時刻・側）。409 の changedBy/changedAt/changedVia と同じ出どころ */
    JsonNode lastChangedOf(int no) throws Exception {
        ObjectNode body = json.createObjectNode();
        body.putArray("slipNos").add(no);
        JsonNode r = ok(send("POST", "/excel/slips/lookup", op, body.toString()), 200);
        JsonNode lc = r.path("lastChanged").path(String.valueOf(no));
        assertThat(lc.isObject()).as("lookup に lastChanged." + no + " が在る: " + r.path("lastChanged")).isTrue();
        return lc;
    }

    @Test void 拉回_取り寄せた伝票に最後に直した人_時刻_側が付く_黄色の帯の誰が() throws Exception {
        JsonNode created = newSlip(slipWithoutNo("7350"));
        long id = created.path("id").asLong();
        int no = created.path("slipNo").asInt();
        JsonNode a = lastChangedOf(no);
        assertThat(a.path("changedVia").asText()).as("作ったのは Excel").isEqualTo("EXCEL");
        assertThat(a.path("changedBy").asText()).isNotBlank();

        ObjectNode web = webSlipBody(no, "7350", "合成黄帯客", 15, versionOf(no)).put("operatorName", "合成Web担当");
        ok(send("PUT", "/slips/" + id, op, web.toString()), 200);
        JsonNode b = lastChangedOf(no);
        assertThat(b.path("changedBy").asText()).isEqualTo("合成Web担当");
        assertThat(b.path("changedVia").asText()).isEqualTo("WEB");
        assertThat(b.path("changedAt").isNull() || b.path("changedAt").isMissingNode()).as("いつ").isFalse();

        ObjectNode mine = slipBody(no, "7350");
        ((ObjectNode) mine.path("items").get(0)).put("grossWeight", 25);
        ObjectNode put = json.createObjectNode().put("baseVersion", versionOf(no));
        put.set("slip", mine);
        ok(send("PUT", "/excel/slips/" + no, op, put.toString()), 200);
        JsonNode c = lastChangedOf(no);
        assertThat(c.path("changedVia").asText()).isEqualTo("EXCEL");
        assertThat(c.path("changedBy").asText()).isEqualTo("合成Excel操作員");
    }

    @Test void 修正_別のExcelが先に直していれば409のchangedViaはEXCEL() throws Exception {
        JsonNode created = newSlip(slipWithoutNo("7349"));
        int no = created.path("slipNo").asInt();
        int v0 = created.path("version").asInt();
        // Web で一度直してから、別の Excel が最新の版で直す（最後の書き手は Excel）
        ok(send("PUT", "/slips/" + created.path("id").asLong(), op,
                webSlipBody(no, "7349", "合成先手客", 15, v0).toString()), 200);
        int v1 = versionOf(no);
        ObjectNode first = slipBody(no, "7349");
        ((ObjectNode) first.path("items").get(0)).put("grossWeight", 25);
        ObjectNode b1 = json.createObjectNode().put("baseVersion", v1);
        b1.set("slip", first);
        ok(send("PUT", "/excel/slips/" + no, op, b1.toString()), 200);

        // こちらの Excel は v0 のまま送る → 409・最後に直したのは Excel
        ObjectNode mine = slipBody(no, "7349");
        ((ObjectNode) mine.path("items").get(0)).put("grossWeight", 30);
        ObjectNode b2 = json.createObjectNode().put("baseVersion", v0);
        b2.set("slip", mine);
        var conflict = send("PUT", "/excel/slips/" + no, op, b2.toString());
        assertThat(conflict.statusCode()).as(conflict.body()).isEqualTo(409);
        assertThat(json.readTree(conflict.body()).path("changedVia").asText()).isEqualTo("EXCEL");
    }

    @Test void 拉回_Webで客を付け替えると変更行に出て取り寄せで新しい客_新しい客自身も顧客の変更行に出る() throws Exception {
        JsonNode created = newSlip(slipWithoutNo("7341"));
        long id = created.path("id").asLong();
        int no = created.path("slipNo").asInt();
        int v0 = created.path("version").asInt();
        String c0 = cursorNow();

        JsonNode cust = ok(send("POST", "/customers", op,
                json.createObjectNode().put("name", "合成付替先客").put("plateNo", "7342").toString()), 201);
        long custId = cust.path("id").asLong();
        assertThat(changesOf(c0, "CUSTOMER", custId)).as("Web の新規顧客").isNotEmpty()
                .allSatisfy(ch -> assertThat(ch.path("source").asText()).isEqualTo("WEB"));

        ok(send("POST", "/slips/" + id + "/customer-reassign", op,
                json.createObjectNode().put("targetCustomerId", custId).put("version", v0).toString()), 200);
        JsonNode s = pulledFromWeb(c0, id, no, v0, "Web の客の付け替え");
        assertThat(s.path("customerId").asLong()).isEqualTo(custId);
        assertThat(s.path("customerName").asText()).isEqualTo("合成付替先客");
    }

    @Test void 拉回_Webで作廃すると変更行と取り寄せでVOID_古い版の補発は409_今の版でも作廃の枚は直せない() throws Exception {
        JsonNode created = newSlip(slipWithoutNo("7343"));
        long id = created.path("id").asLong();
        int no = created.path("slipNo").asInt();
        int v0 = created.path("version").asInt();
        String c0 = cursorNow();

        assertThat(send("DELETE", "/slips/" + id, op,
                json.createObjectNode().put("reason", "合成作廃").put("operator", "合成Web係").toString()).statusCode()).isEqualTo(204);
        JsonNode s = pulledFromWeb(c0, id, no, v0, "Web の作廃");
        assertThat(s.path("status").asText()).isEqualTo("VOID");

        ObjectNode body = json.createObjectNode().put("baseVersion", v0);
        body.set("slip", slipBody(no, "7343"));
        var stale = send("PUT", "/excel/slips/" + no, op, body.toString());
        assertThat(stale.statusCode()).as(stale.body()).isEqualTo(409);
        assertThat(json.readTree(stale.body()).path("server").path("status").asText()).isEqualTo("VOID");

        var current = put(no, slipBody(no, "7343"));
        assertThat(current.statusCode()).as("作廃の枚を Excel から生き返らせない: " + current.body()).isBetween(400, 499);
        assertThat(jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, id)).isEqualTo("VOID");
    }

    @Test void 拉回_Webの印刷_記入_記入取消_支払方法の事後訂正_印刷取消は毎回変更行に出て版が進む() throws Exception {
        JsonNode created = newSlip(slipWithoutNo("7344"));
        long id = created.path("id").asLong();
        int no = created.path("slipNo").asInt();
        int v = created.path("version").asInt();

        String c = cursorNow();
        ok(send("PATCH", "/slips/" + id + "/mark-printed", op, null), 200);
        JsonNode s = pulledFromWeb(c, id, no, v, "Web の印刷");
        assertThat(s.path("status").asText()).isEqualTo("PRINTED");
        v = s.path("version").asInt();

        c = cursorNow();
        ok(send("POST", "/cash/ledger/confirm", op, json.createObjectNode().put("slipId", id).toString()), 201);
        s = pulledFromWeb(c, id, no, v, "Web の記入");
        assertThat(s.path("status").asText()).isEqualTo("LEDGER_CONFIRMED");
        v = s.path("version").asInt();

        c = cursorNow();
        ok(send("DELETE", "/cash/ledger/by-slip/" + id, op, json.createObjectNode().put("reason", "合成取消").toString()), 200);
        s = pulledFromWeb(c, id, no, v, "Web の記入取消");
        assertThat(s.path("status").asText()).isEqualTo("PRINTED");
        v = s.path("version").asInt();

        c = cursorNow();
        ok(send("PATCH", "/slips/" + id + "/payment-method", op,
                json.createObjectNode().put("paymentMethod", "MONTHLY").put("version", v).toString()), 200);
        s = pulledFromWeb(c, id, no, v, "Web の支払方法の事後訂正");
        assertThat(s.path("paymentMethod").asText()).isEqualTo("MONTHLY");
        v = s.path("version").asInt();

        c = cursorNow();
        ok(send("PATCH", "/slips/" + id + "/cancel-print", op, null), 200);
        s = pulledFromWeb(c, id, no, v, "Web の印刷取消");
        assertThat(s.path("status").asText()).isNotEqualTo("PRINTED");
    }

    @Test void 拉回_Webで顧客を直す_品目の単価を変えると顧客と商品の変更行に出て_中身はWebの端点で取れる() throws Exception {
        JsonNode cust = ok(send("POST", "/customers", op,
                json.createObjectNode().put("name", "合成拉回客").put("plateNo", "7345").toString()), 201);
        long custId = cust.path("id").asLong();
        String c0 = cursorNow();
        ObjectNode edited = ((ObjectNode) cust.deepCopy()).put("name", "合成拉回客改");
        ok(send("PUT", "/customers/" + custId, op, edited.toString()), 200);
        assertThat(changesOf(c0, "CUSTOMER", custId)).as("Web の顧客修正").isNotEmpty()
                .allSatisfy(ch -> assertThat(ch.path("op").asText()).isEqualTo("UPDATE"));
        assertThat(ok(send("GET", "/customers/" + custId, op, null), 200).path("name").asText()).isEqualTo("合成拉回客改");

        newSlipNo("7346"); // 鉄くずを確実に在らせる
        long productId = jdbc.queryForObject("SELECT id FROM products WHERE name='鉄くず' ORDER BY id LIMIT 1", Long.class);
        JsonNode product = ok(send("GET", "/products/" + productId, admin, null), 200);
        BigDecimal newPrice = product.path("unitPrice").decimalValue().add(new BigDecimal("7"));
        String c1 = cursorNow();
        ok(send("PUT", "/products/" + productId, admin,
                ((ObjectNode) product.deepCopy()).put("unitPrice", newPrice).toString()), 200);
        assertThat(changesOf(c1, "PRODUCT", productId)).as("Web の単価変更").isNotEmpty()
                .allSatisfy(ch -> assertThat(ch.path("source").asText()).isEqualTo("WEB"));
        assertThat(ok(send("GET", "/products/" + productId, op, null), 200).path("unitPrice").decimalValue())
                .isEqualByComparingTo(newPrice);
    }

    @Test void 游標_序号の欠けは取り直しにならず後の変更も取れる_先の取引番号や形の違う游標ははっきり知らせる() throws Exception {
        String c0 = cursorNow();
        // 巻き戻った取引が seq を食う＝序号が欠ける。面板は欠けを見て取り直してはいけない
        assertThatThrownBy(() -> new TransactionTemplate(txManager).executeWithoutResult(st -> {
            jdbc.update("INSERT INTO customers(name, plate_no) VALUES ('合成欠番客', '7347')");
            throw new IllegalStateException("巻き戻す");
        })).isInstanceOf(IllegalStateException.class);
        JsonNode after = newSlip(slipWithoutNo("7348"));
        assertThat(changesOf(c0, "SLIP", after.path("id").asLong())).as("欠けの後の変更").isNotEmpty();

        // この DB では在り得ない先の游標（DB の取り替え・戻し等）: 黙って空を返さず取り直しを求める
        long xmax = jdbc.queryForObject("SELECT pg_snapshot_xmax(pg_current_snapshot())::text::bigint", Long.class);
        JsonNode future = ok(send("GET", "/excel/changes?cursor=" + (xmax + 1_000_000) + ".0", op, null), 200);
        assertThat(future.path("resetRequired").asBoolean()).as("先の游標").isTrue();

        assertThat(send("GET", "/excel/changes?cursor=abc", op, null).statusCode()).isEqualTo(400);
    }

    @Test void 全量_長く開かなかった工作簿は取り直しを求められ_全量には作廃も状態つきで載り_その游標から続けられる() throws Exception {
        String old = cursorNow();
        JsonNode voided = newSlip(slipWithoutNo("7349"));
        assertThat(send("DELETE", "/slips/" + voided.path("id").asLong(), op,
                json.createObjectNode().put("reason", "合成作廃").toString()).statusCode()).isEqualTo(204);
        assertThat(excel.purgeChangesBefore(LocalDateTime.now().plusDays(1))).isPositive();

        JsonNode stale = ok(send("GET", "/excel/changes?cursor=" + old, op, null), 200);
        assertThat(stale.path("resetRequired").asBoolean()).isTrue();
        assertThat(stale.path("changes")).isEmpty();

        String today = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Tokyo")).toString();
        String from = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Tokyo")).minusDays(ExcelSyncService.SNAPSHOT_MAX_DAYS - 1).toString();
        JsonNode snap = ok(send("GET", "/excel/snapshot?from=" + from + "&to=" + today, op, null), 200);
        JsonNode mine = null;
        for (JsonNode s : snap.path("slips")) if (s.path("slipNo").asInt() == voided.path("slipNo").asInt()) mine = s;
        assertThat(mine).as("作廃も全量に載る").isNotNull();
        assertThat(mine.path("status").asText()).isEqualTo("VOID");
        assertThat(mine.path("version").isNumber()).isTrue();
        JsonNode next = ok(send("GET", "/excel/changes?cursor=" + snap.path("cursor").asText(), op, null), 200);
        assertThat(next.path("resetRequired").asBoolean()).as("全量の游標は消去の水位より後").isFalse();
    }
}
