package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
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

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 一時計量票（実 DB・実 HTTP・JWT）。大王 2026-10-05（Q-20261005-04）。
 * 紙の内容は大王が確認した草稿 v3.1（第 10 版）どおり（品名・正味・単価・金額、全行に単価があるときだけ税額と合計。操作員・皮重・ダストは出ない）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false"
})
@DisplayName("一時計量票（実 DB・実 HTTP）")
class TempWeighSlipIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    static final String KEY = UUID.randomUUID() + UUID.randomUUID().toString();
    static final String PEPPER = UUID.randomUUID() + UUID.randomUUID().toString();

    @DynamicPropertySource static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword); r.add("app.auth.jwt-secret", () -> KEY);
        r.add("app.public-price.excel-grant.pepper", () -> PEPPER);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired com.scrapmetalrecycling.service.TempWeighSlipRepository repo;
    @Autowired ObjectMapper json;
    @Autowired AuthService auth;
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    String token;
    long operatorId;

    @BeforeEach void setUp() throws Exception {
        jdbc.update("DELETE FROM temp_weigh_slips");
        token = login("OPERATOR");
    }

    // ── helpers ──
    String login(String role) throws Exception {
        String code = "qa" + UUID.randomUUID().toString().replace("-", ""), password = UUID.randomUUID().toString();
        operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,password_hash,role,active,must_change_password) "
                + "VALUES ('合成操作員',?,?,?,true,false) RETURNING id", Long.class, code, auth.hashPassword(password), role);
        var r = http.send(HttpRequest.newBuilder(uri("/auth/login")).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.createObjectNode().put("loginCode", code)
                        .put("password", password).toString())).build(), HttpResponse.BodyHandlers.ofString());
        assertThat(r.statusCode()).isEqualTo(200);
        return json.readTree(r.body()).path("token").asText();
    }

    URI uri(String path) { return URI.create("http://127.0.0.1:" + port + "/api" + path); }

    HttpResponse<byte[]> send(String method, String path, String bearer, String body) throws Exception {
        var b = HttpRequest.newBuilder(uri(path)).timeout(Duration.ofSeconds(30));
        if (bearer != null) b.header("Authorization", "Bearer " + bearer);
        if (body != null) b.header("Content-Type", "application/json");
        b.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.send(b.build(), HttpResponse.BodyHandlers.ofByteArray());
    }

    JsonNode tree(HttpResponse<byte[]> r) throws Exception { return json.readTree(r.body()); }

    String body(String key, String type, String customer, String plate, String... nameWeight) {
        ObjectNode o = json.createObjectNode().put("clientRequestId", key).put("slipType", type);
        if (customer != null) o.put("customerName", customer);
        if (plate != null) o.put("plateNo", plate);
        ArrayNode items = o.putArray("items");
        for (int i = 0; i < nameWeight.length; i += 2) {
            items.addObject().put("productName", nameWeight[i]).put("grossWeight", new java.math.BigDecimal(nameWeight[i + 1]));
        }
        return o.toString();
    }

    /** 単価つきの本文。{@code nameWeightPrice} は 品名・総重・単価（"" は単価を送らない）を 3 つ 1 組で並べる */
    String bodyPriced(String key, String type, String mode, String rate, String... nameWeightPrice) {
        ObjectNode o = json.createObjectNode().put("clientRequestId", key).put("slipType", type);
        if (mode != null) o.put("salePriceTaxMode", mode);
        if (rate != null) o.put("taxRate", new java.math.BigDecimal(rate));
        ArrayNode items = o.putArray("items");
        for (int i = 0; i < nameWeightPrice.length; i += 3) {
            ObjectNode it = items.addObject().put("productName", nameWeightPrice[i])
                    .put("grossWeight", new java.math.BigDecimal(nameWeightPrice[i + 1]));
            if (!nameWeightPrice[i + 2].isEmpty()) it.put("unitPrice", new java.math.BigDecimal(nameWeightPrice[i + 2]));
        }
        return o.toString();
    }

    /** 値が無い（{@code null}）。Jackson は null の項目を書き出さないので、項目ごと無いことも「無い」に数える */
    static boolean none(JsonNode n) { return n == null || n.isMissingNode() || n.isNull(); }

    JsonNode issueJson(String body) throws Exception {
        var r = send("POST", "/temp-slips", token, body);
        assertThat(r.statusCode()).as(new String(r.body())).isEqualTo(201);
        return tree(r);
    }

    String newKey() { return UUID.randomUUID().toString(); }

    JsonNode issue(String type, String... nameWeight) throws Exception {
        var r = send("POST", "/temp-slips", token, body(newKey(), type, null, null, nameWeight));
        assertThat(r.statusCode()).isEqualTo(201);
        return tree(r);
    }

    /** 正式伝票（本物の POST /slips）。関連づけの相手にする */
    long formalSlip(String type) throws Exception {
        String req = json.createObjectNode().put("customerName", "合成商店").put("plateNo", "1234").put("slipType", type)
                .put("paymentMethod", "CASH").put("taxRate", 10).put("operatorName", "合成").put("skipNotification", true)
                .set("items", json.createArrayNode().add(json.createObjectNode().put("productName", "合成品")
                        .put("grossWeight", 30).put("unitPrice", 100).put("priceTaxMode", "INCL"))).toString();
        var r = send("POST", "/slips", token, req);
        assertThat(r.statusCode()).as(new String(r.body())).isIn(200, 201);
        return tree(r).path("id").asLong();
    }

    long seqLast(String seq) { return jdbc.queryForObject("SELECT last_value FROM " + seq, Long.class); }

    String pdfText(byte[] bytes) throws Exception {
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            StringBuilder sb = new StringBuilder();
            for (int i = 1; i <= d.getNumberOfPages(); i++) sb.append(PdfTextExtractor.getTextFromPage(d.getPage(i))).append('\n');
            // フォントの文字対応が「一」「日」を康熙部首の符号位置（⼀・⽇）で返すので、NFKC で通常の漢字へ戻して比べる
            // 中点「・」も別の記号（U+2027）で返るので戻す。全角括弧は NFKC で半角になる（比べる側は括弧を使わない語を選ぶ）
            return java.text.Normalizer.normalize(sb.toString(), java.text.Normalizer.Form.NFKC).replace('\u2027', '\u30fb');
        }
    }

    // ── 発行 ──

    @Test
    @DisplayName("品目 1 行だけで出せる。客先・車号・単価が空でも通り、冻結内容の単価・金額・税・合計は NULL（0 にしない）")
    void issueWithOnlyAnItem() throws Exception {
        var out = issue("PURCHASE", "銅くず", "30");
        assertThat(out.path("tempNo").asInt()).isPositive();
        assertThat(out.path("tempNoLabel").asText()).matches("仮No\\. \\d{4,}");
        assertThat(out.path("replay").asBoolean()).isFalse();
        var row = jdbc.queryForMap("SELECT status, slip_type, customer_name_snapshot, plate_no_snapshot, print_count, "
                + "payload_json::text AS payload FROM temp_weigh_slips");
        assertThat(row.get("status")).isEqualTo("ISSUED");
        assertThat(row.get("customer_name_snapshot")).isNull();
        assertThat(row.get("plate_no_snapshot")).isNull();
        assertThat(((Number) row.get("print_count")).intValue()).isZero();
        JsonNode payload = json.readTree(row.get("payload").toString());
        assertThat(payload.path("items").get(0).path("productName").asText()).isEqualTo("銅くず");
        assertThat(none(payload.path("items").get(0).path("unitPrice"))).as("単価は空（0 ではない）").isTrue();
        assertThat(none(payload.path("items").get(0).path("amount"))).isTrue();
        assertThat(none(payload.path("totalAmount"))).isTrue();
        assertThat(none(payload.path("taxAmount"))).isTrue();
    }

    @Test
    @DisplayName("同じ鍵・同じ内容の再送は 200 で元の番号を返し、新しい番号を取らない")
    void replayReturnsTheSameSlipWithoutANewNumber() throws Exception {
        String key = newKey();
        String b = body(key, "PURCHASE", "田中商店", "1234", "銅くず", "30");
        var first = send("POST", "/temp-slips", token, b);
        long seqAfterFirst = seqLast("temp_slip_no_seq");
        var again = send("POST", "/temp-slips", token, b);
        assertThat(first.statusCode()).isEqualTo(201);
        assertThat(again.statusCode()).isEqualTo(200);
        assertThat(tree(again).path("tempNo").asInt()).isEqualTo(tree(first).path("tempNo").asInt());
        assertThat(tree(again).path("replay").asBoolean()).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM temp_weigh_slips", Integer.class)).isEqualTo(1);
        assertThat(seqLast("temp_slip_no_seq")).isEqualTo(seqAfterFirst);
    }

    @Test
    @DisplayName("🔴 同じ鍵で内容が違う再送は 409。黙って古い紙を返さない")
    void sameKeyWithDifferentContentIsRejected() throws Exception {
        String key = newKey();
        assertThat(send("POST", "/temp-slips", token, body(key, "PURCHASE", null, null, "銅くず", "30")).statusCode()).isEqualTo(201);
        var changed = send("POST", "/temp-slips", token, body(key, "PURCHASE", null, null, "銅くず", "31"));
        assertThat(changed.statusCode()).isEqualTo(409);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM temp_weigh_slips", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT total_weight FROM temp_weigh_slips", java.math.BigDecimal.class)).isEqualByComparingTo("30");
    }

    @Test
    @DisplayName("同じ鍵の同時送信（二重押し）でも 1 枚だけ")
    void concurrentDoubleClickMakesOneSlip() throws Exception {
        String b = body(newKey(), "PURCHASE", null, null, "鉄", "12");
        ExecutorService pool = Executors.newFixedThreadPool(6);
        try {
            List<Callable<Integer>> calls = new ArrayList<>();
            for (int i = 0; i < 6; i++) calls.add(() -> send("POST", "/temp-slips", token, b).statusCode());
            List<Integer> codes = new ArrayList<>();
            for (Future<Integer> f : pool.invokeAll(calls)) codes.add(f.get());
            assertThat(codes).allMatch(c -> c == 200 || c == 201);
            assertThat(codes.stream().filter(c -> c == 201).count()).isEqualTo(1);
        } finally { pool.shutdownNow(); }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM temp_weigh_slips", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("品目なし・総重 0・品名なしは 400")
    void validation() throws Exception {
        assertThat(send("POST", "/temp-slips", token, body(newKey(), "PURCHASE", null, null)).statusCode()).isEqualTo(400);
        assertThat(send("POST", "/temp-slips", token, body(newKey(), "PURCHASE", null, null, "銅", "0")).statusCode()).isEqualTo(400);
        assertThat(send("POST", "/temp-slips", token, body(newKey(), "PURCHASE", null, null, " ", "5")).statusCode()).isEqualTo(400);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM temp_weigh_slips", Integer.class)).isZero();
    }

    // ── 金額（サーバーが正式伝票と同じ計算で出す） ──

    @Test
    @DisplayName("🔴 金額・正味・行ごとの税区分を本文に載せても捨てられ、サーバーの計算値だけが保存される")
    void clientSuppliedAmountsAreIgnored() throws Exception {
        ObjectNode o = (ObjectNode) json.readTree(bodyPriced(newKey(), "SALE", "EXCL", null, "鉄", "10", "100"));
        ((ObjectNode) o.path("items").get(0)).put("amount", 999999).put("netWeight", 1).put("priceTaxMode", "INCL")
                .put("dustDeduction", 9);
        o.put("totalAmount", 1).put("taxAmount", 1);
        var r = send("POST", "/temp-slips", token, o.toString());
        assertThat(r.statusCode()).isEqualTo(201);
        var detail = tree(send("GET", "/temp-slips/" + tree(r).path("id").asLong(), token, null));
        assertThat(detail.path("items").get(0).path("amount").decimalValue()).isEqualByComparingTo("1000");
        assertThat(detail.path("items").get(0).path("netWeight").decimalValue()).isEqualByComparingTo("10");
        assertThat(detail.path("totalAmount").decimalValue()).isEqualByComparingTo("1100");
        assertThat(detail.path("taxAmount").decimalValue()).isEqualByComparingTo("100");
    }

    @Test
    @DisplayName("一覧・詳細に金額・税額・合計・税区分・税率が出る（単価が空なら null と priceComplete=false）")
    void viewCarriesTheAmounts() throws Exception {
        var full = issueJson(bodyPriced(newKey(), "SALE", "EXCL", "8", "鉄", "100", "10"));
        var blank = issueJson(bodyPriced(newKey(), "SALE", null, null, "鉄", "100", ""));
        var list = tree(send("GET", "/temp-slips?status=ISSUED", token, null));
        var byId = new java.util.HashMap<Long, JsonNode>();
        list.path("items").forEach(n -> byId.put(n.path("id").asLong(), n));
        var f = byId.get(full.path("id").asLong());
        assertThat(f.path("priceComplete").asBoolean()).isTrue();
        assertThat(f.path("totalAmount").decimalValue()).isEqualByComparingTo("1080");
        assertThat(f.path("taxAmount").decimalValue()).isEqualByComparingTo("80");
        assertThat(f.path("salePriceTaxMode").asText()).isEqualTo("EXCL");
        assertThat(f.path("taxRate").decimalValue()).isEqualByComparingTo("8");
        var b = byId.get(blank.path("id").asLong());
        assertThat(b.path("priceComplete").asBoolean()).isFalse();
        assertThat(none(b.path("totalAmount"))).isTrue();
        assertThat(none(b.path("taxAmount"))).isTrue();
    }

    @Test
    @DisplayName("仕入は税率・税区分を無視して内税 10 固定。8% を送っても 10%・INCL を送っても保存しない")
    void purchaseIgnoresTaxSettings() throws Exception {
        var out = issueJson(bodyPriced(newKey(), "PURCHASE", "INCL", "8", "鉄", "100", "11"));
        var detail = tree(send("GET", "/temp-slips/" + out.path("id").asLong(), token, null));
        assertThat(detail.path("taxRate").decimalValue()).isEqualByComparingTo("10");
        assertThat(none(detail.path("salePriceTaxMode"))).isTrue();
        assertThat(detail.path("totalAmount").decimalValue()).isEqualByComparingTo("1100");
        assertThat(detail.path("taxAmount").decimalValue()).isEqualByComparingTo("100");
    }

    @Test
    @DisplayName("🔴 販売の税率が範囲外・税区分が不正なら 400。番号を消費せず、1 行も作らない")
    void invalidTaxSettingsAreRejectedWithoutConsumingANumber() throws Exception {
        long seqBefore = seqLast("temp_slip_no_seq");
        assertThat(send("POST", "/temp-slips", token, bodyPriced(newKey(), "SALE", null, "101", "鉄", "1", "10")).statusCode()).isEqualTo(400);
        assertThat(send("POST", "/temp-slips", token, bodyPriced(newKey(), "SALE", null, "-1", "鉄", "1", "10")).statusCode()).isEqualTo(400);
        assertThat(send("POST", "/temp-slips", token, bodyPriced(newKey(), "SALE", "TAX_FREE", null, "鉄", "1", "10")).statusCode()).isEqualTo(400);
        assertThat(send("POST", "/temp-slips", token, bodyPriced(newKey(), "SALE", "EXCL", null, "鉄", "100000", "10")).statusCode())
                .as("総重の上限 99999.9").isEqualTo(400);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM temp_weigh_slips", Integer.class)).isZero();
        assertThat(seqLast("temp_slip_no_seq")).as("検証で落ちたら番号を取らない").isEqualTo(seqBefore);
    }

    @Test
    @DisplayName("同じ鍵で単価だけ違う再送は 409（単価の空と 0 も別物として照合する）")
    void sameKeyWithDifferentPriceIsRejected() throws Exception {
        String key = newKey();
        assertThat(send("POST", "/temp-slips", token, bodyPriced(key, "SALE", null, null, "鉄", "10", "100")).statusCode()).isEqualTo(201);
        assertThat(send("POST", "/temp-slips", token, bodyPriced(key, "SALE", null, null, "鉄", "10", "101")).statusCode()).isEqualTo(409);
        String key2 = newKey();
        assertThat(send("POST", "/temp-slips", token, bodyPriced(key2, "SALE", null, null, "鉄", "10", "")).statusCode()).isEqualTo(201);
        assertThat(send("POST", "/temp-slips", token, bodyPriced(key2, "SALE", null, null, "鉄", "10", "0")).statusCode()).isEqualTo(409);
    }

    // ── 正式伝票・現金・正式番号に触れない ──

    @Test
    @DisplayName("🔴 発行・印刷・作廃しても、正式番号の序列・伝票・現金・印刷記録は 1 つも動かない")
    void leavesFormalSlipsCashAndNumberingUntouched() throws Exception {
        long slipSeq = seqLast("slip_no_seq");
        Object maxSlipNo = jdbc.queryForObject("SELECT COALESCE(MAX(slip_no), 0) FROM slips", Object.class);
        List<String> tables = List.of("slips", "slip_items", "cash_ledger_entries", "print_logs", "print_tasks",
                "slip_print_snapshots", "slip_audit_log", "slip_legal_ledger", "customers");
        List<Integer> before = new ArrayList<>();
        for (String t : tables) before.add(jdbc.queryForObject("SELECT count(*) FROM " + t, Integer.class));

        var out = issue("PURCHASE", "銅くず", "30", "鉄", "12.5");
        long id = out.path("id").asLong();
        assertThat(send("POST", "/temp-slips/" + id + "/print", token, null).statusCode()).isEqualTo(200);
        assertThat(send("GET", "/temp-slips/" + id + "/pdf", token, null).statusCode()).isEqualTo(200);
        assertThat(send("POST", "/temp-slips/" + id + "/void", token, "{\"reason\":\"検証\"}").statusCode()).isEqualTo(200);

        assertThat(seqLast("slip_no_seq")).as("正式番号の序列").isEqualTo(slipSeq);
        assertThat(jdbc.queryForObject("SELECT COALESCE(MAX(slip_no), 0) FROM slips", Object.class)).isEqualTo(maxSlipNo);
        for (int i = 0; i < tables.size(); i++) {
            assertThat(jdbc.queryForObject("SELECT count(*) FROM " + tables.get(i), Integer.class))
                    .as(tables.get(i)).isEqualTo(before.get(i));
        }
    }

    // ── 紙 ──

    @Test
    @DisplayName("紙: 大王 10-06 の第 5 版どおり（見出し・仮No.・品名/正味/単価/金額・税額・合計・免責 2 行）。水印・旧免責・操作員・皮重・ダストは出ない")
    void paperMatchesTheApprovedDraft() throws Exception {
        var out = issueJson(bodyPriced(newKey(), "SALE", null, null, "鉄", "120.5", "35", "銅", "15.2", "980"));
        var pdf = send("POST", "/temp-slips/" + out.path("id").asLong() + "/print", token, null);
        assertThat(pdf.statusCode()).isEqualTo(200);
        assertThat(pdf.headers().firstValue("Content-Type").orElse("")).contains("application/pdf");
        assertThat(pdf.headers().firstValue("X-PDF-Source")).contains("TEMP_SLIP");
        // HTTP ヘッダは日本語を入れない（番号だけ）
        assertThat(pdf.headers().firstValue("X-Temp-No")).contains(String.format("%04d", out.path("tempNo").asInt()));
        String flat = pdfText(pdf.body()).replace("\n", "");
        assertThat(flat).contains("一時計量票", out.path("tempNoLabel").asText(),
                "品名", "正味", "単価", "金額", "鉄", "120.5", "¥35", "¥4,217", "銅", "15.2", "¥980", "¥14,896",
                "¥1,911", "¥21,024",
                "※この用紙は正式な伝票・請求書・領収書ではありません。", "正式な伝票をお作りする際に、この用紙をお持ちください。");
        assertThat(flat).contains("合計").contains("税額");
        // B 案で外したもの（副題・受付No・旧 2 段の免責）は復活させない。「仮」は「仮No.」の 1 回だけ（満頁の透かしが無い）
        assertThat(flat).doesNotContain("（正式な伝票ではありません）").doesNotContain("受付No")
                .doesNotContain("仕入明細書として使用できません").doesNotContain("呼び出してください");
        assertThat(flat.chars().filter(c -> c == '仮').count()).as("「仮」は仮No. の 1 回だけ").isEqualTo(1);
        assertThat(flat).doesNotContain("T-0").doesNotContain("操作").doesNotContain("皮重").doesNotContain("ダスト");
    }

    @Test
    @DisplayName("紙: 1 行でも単価が空なら税額・合計は出ない。0 の行は ¥0・空の行は空白")
    void paperHidesTotalsWhenAPriceIsBlank() throws Exception {
        var out = issueJson(bodyPriced(newKey(), "SALE", null, null, "鉄", "120.5", "35", "銅", "15.2", "0", "アルミ", "8", ""));
        var pdf = send("GET", "/temp-slips/" + out.path("id").asLong() + "/pdf", token, null);
        String flat = pdfText(pdf.body()).replace("\n", "");
        assertThat(flat).contains("鉄", "¥35", "¥4,217", "銅", "¥0", "アルミ");
        // 合計を出さない理由の一句（第 5 版・「合計」の語を含む）は出る。税額・「合計（税込）」の行は出ない
        assertThat(flat).contains("単価が未入力の行があるため、合計は記載していません。");
        String withoutNote = flat.replace("単価が未入力の行があるため、合計は記載していません。", "");
        assertThat(withoutNote).doesNotContain("合計").doesNotContain("税額");
    }

    @Test
    @DisplayName("紙: 客先・車番を填めたときだけ出る")
    void optionalLinesAppearOnlyWhenFilled() throws Exception {
        var r = send("POST", "/temp-slips", token, body(newKey(), "SALE", "田中商店", "3141", "鉄", "50"));
        assertThat(r.statusCode()).isEqualTo(201);
        var pdf = send("GET", "/temp-slips/" + tree(r).path("id").asLong() + "/pdf", token, null);
        assertThat(pdfText(pdf.body())).contains("客先", "田中商店", "車番", "3141");
    }

    @Test
    @DisplayName("🔴 印刷回数は POST /print だけが増やす。GET のプレビューでは増えない")
    void onlyPostPrintCounts() throws Exception {
        long id = issue("PURCHASE", "銅", "5").path("id").asLong();
        send("GET", "/temp-slips/" + id + "/pdf", token, null);
        send("GET", "/temp-slips/" + id + "/pdf", token, null);
        assertThat(jdbc.queryForObject("SELECT print_count FROM temp_weigh_slips WHERE id=?", Integer.class, id)).isZero();
        send("POST", "/temp-slips/" + id + "/print", token, null);
        send("POST", "/temp-slips/" + id + "/print", token, null);
        assertThat(jdbc.queryForObject("SELECT print_count FROM temp_weigh_slips WHERE id=?", Integer.class, id)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT last_printed_at FROM temp_weigh_slips WHERE id=?", Object.class, id)).isNotNull();
    }

    @Test
    @DisplayName("再印刷は冻結内容から描く（作成後に表の摘要列を変えても紙は変わらない）")
    void reprintReadsTheFrozenPayload() throws Exception {
        long id = issue("PURCHASE", "銅くず", "30").path("id").asLong();
        jdbc.update("UPDATE temp_weigh_slips SET item_summary='書き換えられた要約' WHERE id=?", id);
        String text = pdfText(send("POST", "/temp-slips/" + id + "/print", token, null).body());
        assertThat(text).contains("銅くず").doesNotContain("書き換えられた要約");
    }

    // ── 一覧・詳細 ──

    @Test
    @DisplayName("一覧は状態で絞って新しい順。詳細には冻結した品目が入る")
    void listAndDetail() throws Exception {
        long a = issue("PURCHASE", "銅くず", "30").path("id").asLong();
        long b = issue("SALE", "鉄", "50", "アルミ", "8").path("id").asLong();
        var list = tree(send("GET", "/temp-slips?status=ISSUED", token, null));
        assertThat(list.path("total").asInt()).isEqualTo(2);
        assertThat(list.path("items").get(0).path("id").asLong()).isEqualTo(b);
        assertThat(list.path("items").get(0).path("itemSummary").asText()).isEqualTo("鉄 50kg 他1件");
        assertThat(list.path("items").get(0).has("items") && !list.path("items").get(0).path("items").isNull()).isFalse();
        var detail = tree(send("GET", "/temp-slips/" + a, token, null));
        assertThat(detail.path("items")).hasSize(1);
        assertThat(detail.path("items").get(0).path("productName").asText()).isEqualTo("銅くず");
        assertThat(send("GET", "/temp-slips?status=BOGUS", token, null).statusCode()).isEqualTo(400);
        assertThat(send("GET", "/temp-slips/99999999", token, null).statusCode()).isEqualTo(404);
    }

    // ── 正式伝票への関連づけ ──

    @Test
    @DisplayName("関連づけ: 同じ伝票の再送は 200、別の伝票は 409、1 つの伝票は 1 枚の臨時条にしか認められない")
    void linkIsIdempotentAndExclusive() throws Exception {
        long t1 = issue("PURCHASE", "銅くず", "30").path("id").asLong();
        long t2 = issue("PURCHASE", "鉄", "10").path("id").asLong();
        long s1 = formalSlip("PURCHASE"), s2 = formalSlip("PURCHASE");

        var ok = send("POST", "/temp-slips/" + t1 + "/link", token, "{\"slipId\":" + s1 + "}");
        assertThat(ok.statusCode()).isEqualTo(200);
        assertThat(tree(ok).path("status").asText()).isEqualTo("CONVERTED");
        assertThat(tree(ok).path("convertedSlipId").asLong()).isEqualTo(s1);
        assertThat(jdbc.queryForObject("SELECT convert_source FROM temp_weigh_slips WHERE id=?", String.class, t1)).isEqualTo("AUTO_LINK");

        assertThat(send("POST", "/temp-slips/" + t1 + "/link", token, "{\"slipId\":" + s1 + "}").statusCode())
                .as("同じ伝票の再送は 200").isEqualTo(200);
        assertThat(send("POST", "/temp-slips/" + t1 + "/link", token, "{\"slipId\":" + s2 + "}").statusCode())
                .as("別の伝票は 409（同じ称重から 2 枚目の正式伝票は認めない）").isEqualTo(409);
        assertThat(send("POST", "/temp-slips/" + t2 + "/link", token, "{\"slipId\":" + s1 + "}").statusCode())
                .as("すでに認領された伝票は別の臨時条から認領できない").isEqualTo(409);
        assertThat(jdbc.queryForObject("SELECT converted_slip_id FROM temp_weigh_slips WHERE id=?", Long.class, t1)).isEqualTo(s1);
        assertThat(jdbc.queryForObject("SELECT status FROM temp_weigh_slips WHERE id=?", String.class, t2)).isEqualTo("ISSUED");
    }

    @Test
    @DisplayName("関連づけの検証: 伝票が無い 404・種別違い 409・手動は MANUAL として残る")
    void linkValidatesTheFormalSlip() throws Exception {
        long t = issue("SALE", "鉄", "50").path("id").asLong();
        long purchase = formalSlip("PURCHASE");
        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":987654321}").statusCode()).isEqualTo(404);
        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + purchase + "}").statusCode())
                .as("仕入／販売が違う").isEqualTo(409);
        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{}").statusCode()).isEqualTo(400);
        long sale = formalSlip("SALE");
        var manual = send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + sale + ",\"manual\":true}");
        assertThat(manual.statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT convert_source FROM temp_weigh_slips WHERE id=?", String.class, t)).isEqualTo("MANUAL");
        assertThat(jdbc.queryForObject("SELECT converted_by FROM temp_weigh_slips WHERE id=?", String.class, t)).isNotBlank();
    }

    @Test
    @DisplayName("関連づけの検証: 作廃済みの伝票へは 409（手動・自動とも）で、臨時条は未転記のまま")
    void linkRejectsAVoidedFormalSlip() throws Exception {
        long t = issue("PURCHASE", "銅くず", "30").path("id").asLong();
        long voided = formalSlip("PURCHASE");
        long live = formalSlip("PURCHASE");
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", voided);

        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + voided + "}").statusCode())
                .as("作廃済みの伝票へ自動で関連づけない").isEqualTo(409);
        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + voided + ",\"manual\":true}").statusCode())
                .as("手動の転記でも作廃済みの伝票は認めない").isEqualTo(409);
        assertThat(jdbc.queryForObject("SELECT status FROM temp_weigh_slips WHERE id=?", String.class, t)).isEqualTo("ISSUED");
        assertThat(jdbc.queryForObject("SELECT converted_slip_id FROM temp_weigh_slips WHERE id=?", Long.class, t)).isNull();

        // 陽性対照: 作廃されていない同種の伝票なら通る（上の 409 が「何でも拒否」になっていない）
        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + live + ",\"manual\":true}").statusCode())
                .isEqualTo(200);
    }

    @Test
    @DisplayName("🔴 同じ臨時条を 2 つの伝票へ同時に関連づけても、勝つのは 1 つだけ")
    void concurrentLinksHaveExactlyOneWinner() throws Exception {
        long t = issue("PURCHASE", "銅くず", "30").path("id").asLong();
        long[] slips = {formalSlip("PURCHASE"), formalSlip("PURCHASE"), formalSlip("PURCHASE"), formalSlip("PURCHASE")};
        ExecutorService pool = Executors.newFixedThreadPool(4);
        try {
            List<Callable<Integer>> calls = new ArrayList<>();
            for (long s : slips) calls.add(() -> send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + s + "}").statusCode());
            List<Integer> codes = new ArrayList<>();
            for (Future<Integer> f : pool.invokeAll(calls)) codes.add(f.get());
            assertThat(codes.stream().filter(c -> c == 200).count()).as(codes.toString()).isEqualTo(1);
            assertThat(codes.stream().filter(c -> c == 409).count()).isEqualTo(3);
        } finally { pool.shutdownNow(); }
        Long winner = jdbc.queryForObject("SELECT converted_slip_id FROM temp_weigh_slips WHERE id=?", Long.class, t);
        assertThat(winner).isIn(slips[0], slips[1], slips[2], slips[3]);
    }

    // ── 作廃 ──

    @Test
    @DisplayName("作廃: 理由が要る・未転記だけ・再送は 200・転記済みは 409・作廃した紙は印刷できない")
    void voidRules() throws Exception {
        long t = issue("PURCHASE", "銅くず", "30").path("id").asLong();
        assertThat(send("POST", "/temp-slips/" + t + "/void", token, "{\"reason\":\"  \"}").statusCode()).isEqualTo(400);
        assertThat(send("POST", "/temp-slips/" + t + "/void", token, "{\"reason\":\"間違い\"}").statusCode()).isEqualTo(200);
        assertThat(send("POST", "/temp-slips/" + t + "/void", token, "{\"reason\":\"間違い\"}").statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT status FROM temp_weigh_slips WHERE id=?", String.class, t)).isEqualTo("VOID");
        assertThat(send("POST", "/temp-slips/" + t + "/print", token, null).statusCode()).isEqualTo(409);
        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + formalSlip("PURCHASE") + "}").statusCode()).isEqualTo(409);

        long c = issue("PURCHASE", "鉄", "9").path("id").asLong();
        assertThat(send("POST", "/temp-slips/" + c + "/link", token, "{\"slipId\":" + formalSlip("PURCHASE") + "}").statusCode()).isEqualTo(200);
        assertThat(send("POST", "/temp-slips/" + c + "/void", token, "{\"reason\":\"x\"}").statusCode()).isEqualTo(409);
    }

    // ── 権限 ──

    @Test
    @DisplayName("トークンが無ければ拒否。FIELD_OPERATOR は 403")
    void authorization() throws Exception {
        assertThat(send("GET", "/temp-slips", null, null).statusCode()).isIn(401, 403);
        assertThat(send("POST", "/temp-slips", null, body(newKey(), "PURCHASE", null, null, "銅", "1")).statusCode()).isIn(401, 403);
        String field = login("FIELD_OPERATOR");
        assertThat(send("GET", "/temp-slips", field, null).statusCode()).isEqualTo(403);
        assertThat(send("POST", "/temp-slips", field, body(newKey(), "PURCHASE", null, null, "銅", "1")).statusCode()).isEqualTo(403);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM temp_weigh_slips", Integer.class)).isZero();
    }

    @Test
    @DisplayName("🔴 権限は DB の現在の role で見る: 発行済みのトークンの role 声明が OPERATOR のままでも、DB で外されていれば拒否される")
    void roleIsReadFromTheDatabaseNotFromTheToken() throws Exception {
        String t = login("OPERATOR");
        long who = operatorId;
        assertThat(send("GET", "/temp-slips", t, null).statusCode()).isEqualTo(200);
        jdbc.update("UPDATE operators SET role='FIELD_OPERATOR' WHERE id=?", who);
        assertThat(send("GET", "/temp-slips", t, null).statusCode()).isIn(401, 403);
        assertThat(send("POST", "/temp-slips", t, body(newKey(), "PURCHASE", null, null, "銅", "1")).statusCode()).isIn(401, 403);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM temp_weigh_slips", Integer.class)).isZero();
    }

    @Test
    @DisplayName("操作員は常にトークンの持ち主。リクエスト本文の operator は受け付けない")
    void operatorComesFromTheActorNotTheBody() throws Exception {
        ObjectNode o = (ObjectNode) json.readTree(body(newKey(), "PURCHASE", null, null, "銅", "1"));
        o.put("operatorId", 999999).put("operatorName", "なりすまし");
        var r = send("POST", "/temp-slips", token, o.toString());
        assertThat(r.statusCode()).isEqualTo(201);
        assertThat(jdbc.queryForObject("SELECT operator_id FROM temp_weigh_slips", Long.class)).isEqualTo(operatorId);
        assertThat(jdbc.queryForObject("SELECT operator_name FROM temp_weigh_slips", String.class)).isNotEqualTo("なりすまし");
    }

    // ── 比較して更新（CAS）の述語そのもの（A の指摘 P10/P12/P15） ──
    //
    // 並行して HTTP を叩く試験は、要求がほぼ順番に処理されると「後から来た方が読み直して 409」になり、
    // CAS の述語（AND status = 'ISSUED'）が無くても通ってしまう（A の変異 P10 が全緑で生き残った理由）。
    // だから述語は<b>タイミングに頼らず</b> repository で直接突く: 2 回目の更新は 0 行でなければならない。

    @Test
    @DisplayName("🔴 CAS: 転記は未転記のときだけ。すでに別の伝票へ転記済みなら 2 回目は 0 行で、転記先は勝者のまま")
    void casConvertNeverOverwritesAnExistingLink() throws Exception {
        long t = issue("PURCHASE", "銅くず", "30").path("id").asLong();
        long s1 = formalSlip("PURCHASE"), s2 = formalSlip("PURCHASE");
        var now = java.time.LocalDateTime.now();
        assertThat(repo.casConvert(t, s1, now, "甲", "AUTO_LINK")).isEqualTo(1);
        assertThat(repo.casConvert(t, s2, now, "乙", "AUTO_LINK")).as("2 回目は更新しない").isZero();
        assertThat(jdbc.queryForObject("SELECT converted_slip_id FROM temp_weigh_slips WHERE id=?", Long.class, t)).isEqualTo(s1);
        assertThat(jdbc.queryForObject("SELECT converted_by FROM temp_weigh_slips WHERE id=?", String.class, t)).isEqualTo("甲");
    }

    @Test
    @DisplayName("🔴 CAS: 作廃済みの仮条は転記できず、転記済みの仮条は作廃できない（どちらも 0 行・状態は動かない）")
    void convertAndVoidExcludeEachOtherAtTheStatementLevel() throws Exception {
        var now = java.time.LocalDateTime.now();
        long voided = issue("PURCHASE", "銅くず", "30").path("id").asLong();
        assertThat(repo.casVoid(voided, now, "甲", "間違い")).isEqualTo(1);
        assertThat(repo.casConvert(voided, formalSlip("PURCHASE"), now, "乙", "AUTO_LINK")).as("作廃済みへは転記しない").isZero();
        assertThat(jdbc.queryForObject("SELECT status FROM temp_weigh_slips WHERE id=?", String.class, voided)).isEqualTo("VOID");
        assertThat(jdbc.queryForObject("SELECT converted_slip_id FROM temp_weigh_slips WHERE id=?", Long.class, voided)).isNull();

        long converted = issue("PURCHASE", "鉄", "9").path("id").asLong();
        long slip = formalSlip("PURCHASE");
        assertThat(repo.casConvert(converted, slip, now, "甲", "AUTO_LINK")).isEqualTo(1);
        assertThat(repo.casVoid(converted, now, "乙", "後から作廃")).as("転記済みは作廃しない").isZero();
        assertThat(jdbc.queryForObject("SELECT status FROM temp_weigh_slips WHERE id=?", String.class, converted)).isEqualTo("CONVERTED");
        assertThat(jdbc.queryForObject("SELECT void_reason FROM temp_weigh_slips WHERE id=?", String.class, converted)).isNull();

        long twice = issue("PURCHASE", "アルミ", "5").path("id").asLong();
        assertThat(repo.casVoid(twice, now, "甲", "x")).isEqualTo(1);
        assertThat(repo.casVoid(twice, now, "乙", "y")).as("2 回目の作廃は更新しない（最初の理由が残る）").isZero();
        assertThat(jdbc.queryForObject("SELECT void_reason FROM temp_weigh_slips WHERE id=?", String.class, twice)).isEqualTo("x");
    }

    @Test
    @DisplayName("転記と作廃を同時に打っても、勝つのは片方だけ・もう片方は 409（500 にならず、両方の痕跡も残らない）")
    void linkAndVoidRaceEndsInExactlyOneState() throws Exception {
        for (int round = 0; round < 6; round++) {
            long t = issue("PURCHASE", "銅くず", "30").path("id").asLong();
            long slip = formalSlip("PURCHASE");
            var start = new java.util.concurrent.CountDownLatch(1);
            ExecutorService pool = Executors.newFixedThreadPool(2);
            try {
                Future<Integer> link = pool.submit(() -> { start.await();
                    return send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + slip + "}").statusCode(); });
                Future<Integer> voided = pool.submit(() -> { start.await();
                    return send("POST", "/temp-slips/" + t + "/void", token, "{\"reason\":\"競合\"}").statusCode(); });
                start.countDown();
                int l = link.get(), v = voided.get();
                assertThat(List.of(l, v)).as("round " + round).containsExactlyInAnyOrder(200, 409);
            } finally { pool.shutdownNow(); }
            var row = jdbc.queryForMap("SELECT status, converted_slip_id, void_reason FROM temp_weigh_slips WHERE id=?", t);
            if ("CONVERTED".equals(row.get("status"))) {
                assertThat(row.get("converted_slip_id")).isEqualTo(slip);
                assertThat(row.get("void_reason")).isNull();
            } else {
                assertThat(row.get("status")).isEqualTo("VOID");
                assertThat(row.get("converted_slip_id")).isNull();
                assertThat(row.get("void_reason")).isNotNull();
            }
        }
    }

    @Test
    @DisplayName("🔴 仮条より前に作られた正式伝票へは転記できない（5 分を超えて古いと 409・未転記のまま）。5 分以内の時計のずれは許す")
    void linkRejectsAFormalSlipOlderThanTheTempSlip() throws Exception {
        long t = issue("PURCHASE", "銅くず", "30").path("id").asLong();

        long old = formalSlip("PURCHASE");
        jdbc.update("UPDATE slips SET created_at = (SELECT issued_at FROM temp_weigh_slips WHERE id=?) - interval '6 minutes' WHERE id=?", t, old);
        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + old + "}").statusCode())
                .as("6 分前に作られた伝票").isEqualTo(409);
        assertThat(jdbc.queryForObject("SELECT status FROM temp_weigh_slips WHERE id=?", String.class, t)).isEqualTo("ISSUED");

        long hourOld = formalSlip("PURCHASE");
        jdbc.update("UPDATE slips SET created_at = created_at - interval '1 hour' WHERE id=?", hourOld);
        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + hourOld + "}").statusCode())
                .as("1 時間前に作られた伝票").isEqualTo(409);

        long skew = formalSlip("PURCHASE");
        jdbc.update("UPDATE slips SET created_at = (SELECT issued_at FROM temp_weigh_slips WHERE id=?) - interval '3 minutes' WHERE id=?", t, skew);
        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + skew + "}").statusCode())
                .as("3 分前（時計のずれの許容内）").isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT converted_slip_id FROM temp_weigh_slips WHERE id=?", Long.class, t)).isEqualTo(skew);
    }

    @Test
    @DisplayName("転記先の伝票番号・来歴（自動／手動）・時刻が一覧と詳細に出る。未転記には出ない")
    void convertedViewCarriesSlipNoSourceAndTime() throws Exception {
        long manual = issue("PURCHASE", "銅くず", "30").path("id").asLong();
        long auto = issue("PURCHASE", "鉄", "10").path("id").asLong();
        long pending = issue("PURCHASE", "アルミ", "5").path("id").asLong();
        long s1 = formalSlip("PURCHASE"), s2 = formalSlip("PURCHASE");
        assertThat(send("POST", "/temp-slips/" + manual + "/link", token, "{\"slipId\":" + s1 + ",\"manual\":true}").statusCode()).isEqualTo(200);
        assertThat(send("POST", "/temp-slips/" + auto + "/link", token, "{\"slipId\":" + s2 + "}").statusCode()).isEqualTo(200);

        var list = tree(send("GET", "/temp-slips?status=CONVERTED&page=1&size=50", token, null)).path("items");
        JsonNode m = null, a = null;
        for (JsonNode n : list) {
            if (n.path("id").asLong() == manual) m = n;
            if (n.path("id").asLong() == auto) a = n;
        }
        assertThat(m).as("一覧に手動転記の行").isNotNull();
        assertThat(a).as("一覧に自動転記の行").isNotNull();
        assertThat(m.path("convertedSlipNo").asInt()).isEqualTo(jdbc.queryForObject("SELECT slip_no FROM slips WHERE id=?", Integer.class, s1));
        assertThat(a.path("convertedSlipNo").asInt()).isEqualTo(jdbc.queryForObject("SELECT slip_no FROM slips WHERE id=?", Integer.class, s2));
        assertThat(m.path("convertSource").asText()).isEqualTo("MANUAL");
        assertThat(a.path("convertSource").asText()).isEqualTo("AUTO_LINK");
        assertThat(m.path("convertedAt").asText()).isNotBlank();

        var detail = tree(send("GET", "/temp-slips/" + manual, token, null));
        assertThat(detail.path("convertedSlipNo").asInt()).isEqualTo(m.path("convertedSlipNo").asInt());
        var pendingDetail = tree(send("GET", "/temp-slips/" + pending, token, null));
        assertThat(none(pendingDetail.path("convertedSlipNo"))).isTrue();
        assertThat(none(pendingDetail.path("convertSource"))).isTrue();
        assertThat(none(pendingDetail.path("convertedAt"))).isTrue();
    }

    @Test
    @DisplayName("🔴 転記の失敗理由の文言は前端が種類に分けて訳す。ここの語が変わったら前端の対応表（utils/tempSlip.ts）も直す")
    void linkFailureMessagesAreTheContractTheFrontendMaps() throws Exception {
        long t = issue("PURCHASE", "銅くず", "30").path("id").asLong();
        long other = issue("PURCHASE", "鉄", "10").path("id").asLong();
        long sale = formalSlip("SALE");
        long voided = formalSlip("PURCHASE");
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", voided);
        long old = formalSlip("PURCHASE");
        jdbc.update("UPDATE slips SET created_at = (SELECT issued_at FROM temp_weigh_slips WHERE id=?) - interval '6 minutes' WHERE id=?", t, old);
        long claimedSlip = formalSlip("PURCHASE");
        assertThat(send("POST", "/temp-slips/" + other + "/link", token, "{\"slipId\":" + claimedSlip + "}").statusCode()).isEqualTo(200);

        String notFound = tree(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":987654321}")).path("message").asText();
        String typeMismatch = tree(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + sale + "}")).path("message").asText();
        String voidSlip = tree(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + voided + "}")).path("message").asText();
        String earlier = tree(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + old + "}")).path("message").asText();
        String claimed = tree(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + claimedSlip + "}")).path("message").asText();
        assertThat(notFound).contains("正式伝票が見つかりません");
        assertThat(typeMismatch).contains("仕入／販売の種別");
        assertThat(voidSlip).contains("作廃済みの伝票へは関連づけられません");
        assertThat(earlier).contains("より前に作られた");
        assertThat(claimed).contains("別の一時計量票に関連づけ済み");

        long s = formalSlip("PURCHASE"), s2 = formalSlip("PURCHASE");
        assertThat(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + s + "}").statusCode()).isEqualTo(200);
        String doneElsewhere = tree(send("POST", "/temp-slips/" + t + "/link", token, "{\"slipId\":" + s2 + "}")).path("message").asText();
        assertThat(doneElsewhere).contains("別の伝票へ転記済み");

        long v = issue("PURCHASE", "亜鉛", "3").path("id").asLong();
        assertThat(send("POST", "/temp-slips/" + v + "/void", token, "{\"reason\":\"試験\"}").statusCode()).isEqualTo(200);
        String tempVoid = tree(send("POST", "/temp-slips/" + v + "/link", token, "{\"slipId\":" + s2 + "}")).path("message").asText();
        assertThat(tempVoid).contains("作廃済みの一時計量票");
    }
}
