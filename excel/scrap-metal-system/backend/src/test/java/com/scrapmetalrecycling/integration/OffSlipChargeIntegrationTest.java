package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.service.AuthService;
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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 別収費用（V184・大王 2026-10-26）を本物の PG・JWT・HTTP で通す。
 * 伝票に付ける → 合計・税は変わらない → 当日の一覧に出る → 作廃は灰色で残る → 他の日・CSV は管理者だけ → 販売には付かない。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false"
})
class OffSlipChargeIntegrationTest {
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
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    String admin, operator;
    long customer;

    @BeforeEach void setUp() throws Exception {
        jdbc.update("DELETE FROM slip_off_charges");
        jdbc.update("DELETE FROM off_slip_charge_types");
        admin = login("別収管理者", "ADMIN");
        operator = login("別収操作員", "OPERATOR");
        customer = jdbc.queryForObject("INSERT INTO customers(name,plate_no) VALUES (?, '2718') RETURNING id",
                Long.class, "別収客" + UUID.randomUUID());
    }

    String login(String name, String role) throws Exception {
        String code = "qa" + UUID.randomUUID().toString().replace("-", ""), password = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO operators(name,login_code,password_hash,role,active,must_change_password) VALUES (?,?,?,?,true,false)",
                name, code, auth.hashPassword(password), role);
        var response = send("POST", "/auth/login", null,
                json.createObjectNode().put("loginCode", code).put("password", password).toString());
        assertThat(response.statusCode()).isEqualTo(200);
        return json.readTree(response.body()).path("token").asText();
    }
    HttpResponse<String> send(String method, String path, String token, String body) throws Exception {
        var req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api" + path))
                .timeout(Duration.ofSeconds(20)).header("Content-Type", "application/json");
        if (token != null) req.header("Authorization", "Bearer " + token);
        req.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.send(req.build(), HttpResponse.BodyHandlers.ofString());
    }
    long type(String name, String unitKind, int price) throws Exception {
        var r = send("POST", "/off-slip-charges/types", admin, json.createObjectNode().put("name", name)
                .put("unitKind", unitKind).put("unitLabel", "本").put("defaultPrice", price).toString());
        assertThat(r.statusCode()).as(r.body()).isEqualTo(200);
        return json.readTree(r.body()).path("id").asLong();
    }
    ObjectNode slip(String slipType, long typeId, String qty, int price) {
        ObjectNode body = json.createObjectNode().put("customerId", customer).put("customerName", "別収客")
                .put("plateNo", "2718").put("operatorName", "別収操作員").put("slipType", slipType)
                .put("paymentMethod", "CASH").put("taxRate", 10).put("skipNotification", true);
        body.putArray("items").addObject().put("productName", "合成鉄").put("grossWeight", 100).put("unitPrice", 30);
        if (typeId > 0) body.putArray("offSlipCharges").addObject().put("chargeTypeId", typeId).put("quantity", qty).put("unitPrice", price);
        return body;
    }
    JsonNode today(String token) throws Exception {
        String d = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Tokyo")).toString();
        var r = send("GET", "/off-slip-charges?from=" + d + "&to=" + d, token, null);
        assertThat(r.statusCode()).as(r.body()).isEqualTo(200);
        return json.readTree(r.body());
    }

    @Test void chargeIsKeptOutsideTheSlipAndVoidStaysGrey() throws Exception {
        long garbage = type("ゴミ", "KG", 50);
        var created = send("POST", "/slips", operator, slip("PURCHASE", garbage, "12.5", 40).toString());
        assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
        JsonNode s = json.readTree(created.body());
        long id = s.path("id").asLong();
        // 伝票の合計・税は明細だけ（100kg × 30 = 3000・内税 273）
        assertThat(s.path("totalAmount").asInt()).isEqualTo(3000);
        assertThat(s.path("offSlipCharges").get(0).path("amount").asInt()).isEqualTo(500);
        assertThat(s.path("offSlipCharges").get(0).path("defaultPrice").asInt()).isEqualTo(50);
        assertThat(jdbc.queryForObject("SELECT created_by FROM slip_off_charges WHERE slip_id=?", String.class, id)).isEqualTo("別収操作員");

        // 再読込で返る・別収費用に触れない更新（null）は残す
        assertThat(json.readTree(send("GET", "/slips/" + id, operator, null).body()).path("offSlipCharges")).hasSize(1);
        ObjectNode untouched = slip("PURCHASE", 0, null, 0);
        assertThat(send("PUT", "/slips/" + id, operator, untouched.toString()).statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_off_charges WHERE slip_id=?", Integer.class, id)).isEqualTo(1);

        JsonNode rows = today(operator);
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).path("voided").asBoolean()).isFalse();

        var voided = send("DELETE", "/slips/" + id, operator, "{\"reason\":\"合成の作廃\",\"operator\":\"別収操作員\"}");
        assertThat(voided.statusCode()).as(voided.body()).isEqualTo(204);
        rows = today(operator);
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).path("voided").asBoolean()).isTrue();

        // テスト伝票は数えない
        jdbc.update("UPDATE slips SET is_test=true WHERE id=?", id);
        assertThat(today(operator)).isEmpty();
    }

    /** 裁定 151: ゴミは 1 種類・1 単価。開単（操作員）は無ければ作って受け取る・単価を直せるのは管理者だけ・既にあれば単価を触らない */
    @Test void gomiTypeIsSingleAndOnlyAdminChangesItsPrice() throws Exception {
        var first = send("POST", "/off-slip-charges/gomi", operator, null);
        assertThat(first.statusCode()).as(first.body()).isEqualTo(200);
        JsonNode g = json.readTree(first.body());
        assertThat(g.path("name").asText()).isEqualTo("ゴミ");
        assertThat(g.path("unitKind").asText()).isEqualTo("KG");
        assertThat(g.path("defaultPrice").asInt()).isEqualTo(150);
        var again = send("POST", "/off-slip-charges/gomi", operator, null);
        assertThat(json.readTree(again.body()).path("id").asLong()).isEqualTo(g.path("id").asLong());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM off_slip_charge_types", Integer.class)).isEqualTo(1);

        var denied = send("PUT", "/off-slip-charges/gomi/price", operator, "{\"defaultPrice\":120}");
        assertThat(denied.statusCode()).isEqualTo(403);
        var bad = send("PUT", "/off-slip-charges/gomi/price", admin, "{\"defaultPrice\":-5}");
        assertThat(bad.statusCode()).isEqualTo(400);
        var ok = send("PUT", "/off-slip-charges/gomi/price", admin, "{\"defaultPrice\":120}");
        assertThat(ok.statusCode()).as(ok.body()).isEqualTo(200);
        assertThat(json.readTree(send("POST", "/off-slip-charges/gomi", operator, null).body()).path("defaultPrice").asInt())
                .as("既にあるゴミの単価を既定へ戻さない").isEqualTo(120);
    }

    /** 唯一キー違反で取引が中止され読み直せない —— を本物の PostgreSQL で（#1186 Codex 指摘・Mockito では再現しない） */
    @Test void gomiCreatedAtTheSameMomentFromManyPcsIsOneRowForEveryone() throws Exception {
        var pool = java.util.concurrent.Executors.newFixedThreadPool(8);
        try {
            var start = new java.util.concurrent.CountDownLatch(1);
            var calls = new java.util.ArrayList<java.util.concurrent.Future<HttpResponse<String>>>();
            for (int i = 0; i < 8; i++) {
                calls.add(pool.submit(() -> { start.await(); return send("POST", "/off-slip-charges/gomi", operator, null); }));
            }
            start.countDown();
            var ids = new java.util.HashSet<Long>();
            for (var c : calls) {
                var r = c.get(60, java.util.concurrent.TimeUnit.SECONDS);
                assertThat(r.statusCode()).as(r.body()).isEqualTo(200);
                ids.add(json.readTree(r.body()).path("id").asLong());
            }
            assertThat(ids).hasSize(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM off_slip_charge_types WHERE name = 'ゴミ'", Integer.class)).isEqualTo(1);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test void saleIsRejectedBeforeTheSlipIsSaved() throws Exception {
        long garbage = type("ゴミ", "KG", 50);
        int before = jdbc.queryForObject("SELECT count(*) FROM slips", Integer.class);
        var r = send("POST", "/slips", operator, slip("SALE", garbage, "1", 50).toString());
        assertThat(r.statusCode()).isEqualTo(400);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips", Integer.class)).isEqualTo(before);
    }

    /** Codex 審査 #1149: 数量 99999.9 × 単価 999999 は int を溢れる —— 伝票ごと断る（伝票だけ残さない） */
    @Test void hugeAmountIsRejectedBeforeTheSlipIsSaved() throws Exception {
        long garbage = type("ゴミ", "KG", 50);
        int before = jdbc.queryForObject("SELECT count(*) FROM slips", Integer.class);
        var r = send("POST", "/slips", operator, slip("PURCHASE", garbage, "99999.9", 999999).toString());
        assertThat(r.statusCode()).as(r.body()).isEqualTo(400);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips", Integer.class)).isEqualTo(before);
    }

    /** Codex 審査 #1149: 費用の書き込みが落ちたら伝票も巻き戻る（同じ取引）。新規も更新も */
    /** 外場のゴミは総重量・皮重で来る（V187・D 草稿 3DUeBkSR 案 1）。数量は差・再読込で両方返る・DB の CHECK も同じ値を求める */
    @Test void weighedGarbageKeepsGrossAndTareAndTheDatabaseChecksTheNet() throws Exception {
        long garbage = type("ゴミ", "KG", 150);
        ObjectNode body = slip("PURCHASE", garbage, "999", 150);
        ((ObjectNode) body.path("offSlipCharges").get(0)).put("grossWeight", "1300").put("tareWeight", "1180");
        var created = send("POST", "/slips", operator, body.toString());
        assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
        long id = json.readTree(created.body()).path("id").asLong();
        JsonNode charge = json.readTree(send("GET", "/slips/" + id, operator, null).body()).path("offSlipCharges").get(0);
        assertThat(charge.path("grossWeight").decimalValue()).isEqualByComparingTo("1300.0");
        assertThat(charge.path("tareWeight").decimalValue()).isEqualByComparingTo("1180.0");
        assertThat(charge.path("quantity").decimalValue()).isEqualByComparingTo("120.0");
        assertThat(charge.path("amount").asInt()).isEqualTo(18_000);
        // 手打ちの行は NULL のまま
        var manual = send("POST", "/slips", operator, slip("PURCHASE", garbage, "12.5", 150).toString());
        long manualId = json.readTree(manual.body()).path("id").asLong();
        assertThat(jdbc.queryForObject("SELECT gross_weight FROM slip_off_charges WHERE slip_id=?", java.math.BigDecimal.class, manualId)).isNull();
        // 皮重が総重量以上なら伝票ごと保存しない
        ObjectNode bad = slip("PURCHASE", garbage, "1", 150);
        ((ObjectNode) bad.path("offSlipCharges").get(0)).put("grossWeight", "100").put("tareWeight", "100");
        int before = jdbc.queryForObject("SELECT count(*) FROM slips", Integer.class);
        assertThat(send("POST", "/slips", operator, bad.toString()).statusCode()).isEqualTo(400);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips", Integer.class)).isEqualTo(before);
        // CHECK: 差と合わない数量・片方だけは DB が断る
        assertThatThrownBy(() -> jdbc.update("UPDATE slip_off_charges SET quantity = 121.0, amount = 18150 WHERE slip_id=?", id))
                .hasMessageContaining("ck_slip_off_charge_gross_tare");
        assertThatThrownBy(() -> jdbc.update("UPDATE slip_off_charges SET tare_weight = NULL WHERE slip_id=?", id))
                .hasMessageContaining("ck_slip_off_charge_gross_tare");
    }

    @Test void slipAndChargesAreSavedInOneTransaction() throws Exception {
        long garbage = type("ゴミ", "KG", 50);
        jdbc.execute("""
                CREATE OR REPLACE FUNCTION qa_fail_off_charge() RETURNS trigger AS $$
                BEGIN IF NEW.quantity = 77.7 THEN RAISE EXCEPTION 'qa: 費用の書き込みを落とす'; END IF; RETURN NEW; END;
                $$ LANGUAGE plpgsql""");
        jdbc.execute("CREATE TRIGGER qa_fail_off_charge BEFORE INSERT ON slip_off_charges FOR EACH ROW EXECUTE FUNCTION qa_fail_off_charge()");
        try {
            int before = jdbc.queryForObject("SELECT count(*) FROM slips", Integer.class);
            var r = send("POST", "/slips", operator, slip("PURCHASE", garbage, "77.7", 40).toString());
            assertThat(r.statusCode()).as(r.body()).isGreaterThanOrEqualTo(400);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slips", Integer.class)).as("費用が落ちたのに伝票だけ残った").isEqualTo(before);

            var created = send("POST", "/slips", operator, slip("PURCHASE", garbage, "2", 40).toString());
            assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
            long id = json.readTree(created.body()).path("id").asLong();
            ObjectNode changed = slip("PURCHASE", garbage, "77.7", 40);
            ((ObjectNode) changed.path("items").get(0)).put("grossWeight", 200);
            var updated = send("PUT", "/slips/" + id, operator, changed.toString());
            assertThat(updated.statusCode()).as(updated.body()).isGreaterThanOrEqualTo(400);
            assertThat(jdbc.queryForObject("SELECT total_amount FROM slips WHERE id=?", Integer.class, id))
                    .as("費用が落ちたのに明細の直しだけ残った").isEqualTo(3000);
            assertThat(jdbc.queryForObject("SELECT quantity FROM slip_off_charges WHERE slip_id=?", java.math.BigDecimal.class, id))
                    .isEqualByComparingTo("2");
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS qa_fail_off_charge ON slip_off_charges");
        }
    }

    /** Codex 審査 #1149: 販売へ変えるなら費用を外す。開単は空の一覧で外す／費用を知らない経路（null・区分訂正）は断る */
    @Test void turningIntoSaleNeedsTheChargesRemoved() throws Exception {
        long garbage = type("ゴミ", "KG", 50);
        var created = send("POST", "/slips", operator, slip("PURCHASE", garbage, "2", 40).toString());
        long id = json.readTree(created.body()).path("id").asLong();
        int version = json.readTree(created.body()).path("version").asInt();

        var patched = send("PATCH", "/slips/" + id + "/slip-type", admin,
                json.createObjectNode().put("slipType", "SALE").put("version", version).put("operator", "別収管理者").toString());
        assertThat(patched.statusCode()).as(patched.body()).isEqualTo(409);
        assertThat(patched.body()).contains("別収費用");

        var silent = send("PUT", "/slips/" + id, operator, slip("SALE", 0, null, 0).toString());
        assertThat(silent.statusCode()).as(silent.body()).isEqualTo(409);
        assertThat(jdbc.queryForObject("SELECT slip_type FROM slips WHERE id=?", String.class, id)).isEqualTo("PURCHASE");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_off_charges WHERE slip_id=?", Integer.class, id)).isEqualTo(1);

        ObjectNode cleared = slip("SALE", 0, null, 0);
        cleared.putArray("offSlipCharges");
        var ok = send("PUT", "/slips/" + id, operator, cleared.toString());
        assertThat(ok.statusCode()).as(ok.body()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_off_charges WHERE slip_id=?", Integer.class, id)).isZero();
    }

    @Test void otherDaysCsvAndTypeEditsAreAdminOnly() throws Exception {
        String y = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Tokyo")).minusDays(1).toString();
        assertThat(send("GET", "/off-slip-charges?from=" + y + "&to=" + y, operator, null).statusCode()).isEqualTo(403);
        assertThat(send("GET", "/off-slip-charges?from=" + y + "&to=" + y, admin, null).statusCode()).isEqualTo(200);
        assertThat(send("GET", "/off-slip-charges/export.csv?from=" + y + "&to=" + y, operator, null).statusCode()).isEqualTo(403);
        assertThat(send("GET", "/off-slip-charges/export.csv?from=" + y + "&to=" + y, admin, null).statusCode()).isEqualTo(200);
        assertThat(send("POST", "/off-slip-charges/types", operator, json.createObjectNode().put("name", "x")
                .put("unitKind", "KG").put("defaultPrice", 1).toString()).statusCode()).isEqualTo(403);
        assertThat(send("GET", "/off-slip-charges/types", operator, null).statusCode()).isEqualTo(200);
    }
}
