package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.CompanySettingsService;
import com.scrapmetalrecycling.service.SlipService;
import com.itextpdf.kernel.pdf.*;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.itextpdf.kernel.pdf.xobject.PdfImageXObject;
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

import java.io.*;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.assertThat;

/** Synthetic PG and ordinary password/TCP: these GETs never print, edit, pay or amend historical identity. */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false"
})
class SlipPrintSnapshotReadIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    static final String KEY = UUID.randomUUID() + UUID.randomUUID().toString();
    static final String PEPPER = UUID.randomUUID() + UUID.randomUUID().toString();
    static final String VBA_KEY = UUID.randomUUID().toString(), SCANNER_KEY = UUID.randomUUID().toString();
    @DynamicPropertySource static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword); r.add("app.auth.jwt-secret", () -> KEY);
        r.add("app.public-price.excel-grant.pepper", () -> PEPPER);
        r.add("app.auth.vba-api-key", () -> VBA_KEY); r.add("app.auth.scanner-agent-key", () -> SCANNER_KEY);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired AuthService auth;
    @Autowired SlipService slips;
    @Autowired CompanySettingsService settings;
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    String token; long customer;
    static final byte[] OLD_INK = ink(2), NEW_INK = ink(5);
    static byte[] ink(int y) {
        try {
            var image = new java.awt.image.BufferedImage(16, 8, java.awt.image.BufferedImage.TYPE_INT_ARGB);
            image.setRGB(0, 0, 0xff000000); image.setRGB(15, 7, 0xff000000);
            for (int x = 2; x < 12; x++) image.setRGB(x, y, 0xff000000);
            var out = new ByteArrayOutputStream(); javax.imageio.ImageIO.write(image, "png", out); return out.toByteArray();
        } catch (IOException e) { throw new IllegalStateException(e); }
    }
    @BeforeEach void setup() throws Exception {
        customer = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('合成現在顧客') RETURNING id", Long.class);
        token = login("OPERATOR");
    }
    String login(String role) throws Exception {
        String code = "qa" + UUID.randomUUID().toString().replace("-", ""), password = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO operators(name,login_code,password_hash,role,active,must_change_password) VALUES (?,?,?, ?,true,false)",
                "合成履歴操作員", code, auth.hashPassword(password), role);
        var response = http.send(HttpRequest.newBuilder(uri("/auth/login")).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.createObjectNode().put("loginCode", code).put("password", password).toString())).build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(200);
        String bearer = json.readTree(response.body()).path("token").asText();
        if (role.equals("ADMIN")) {
            String pin = Integer.toString(new java.security.SecureRandom().nextInt(1000, 10000));
            var set = http.send(HttpRequest.newBuilder(uri("/auth/pin"))
                    .header("Authorization", "Bearer " + bearer).header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json.createObjectNode().put("currentPassword", password).put("newPin", pin).toString())).build(), HttpResponse.BodyHandlers.ofString());
            assertThat(set.statusCode()).isEqualTo(200);
            var verify = http.send(HttpRequest.newBuilder(uri("/auth/pin/verify"))
                    .header("Authorization", "Bearer " + bearer).header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json.createObjectNode().put("pin", pin).toString())).build(), HttpResponse.BodyHandlers.ofString());
            assertThat(verify.statusCode()).isEqualTo(200);
            assertThat(json.readTree(verify.body()).path("verified").asBoolean()).isTrue();
            System.out.println("MAIN_ADMIN normal_password_and_current_4_digit_PIN=PASS");
        }
        return bearer;
    }
    URI uri(String path) { return URI.create("http://127.0.0.1:" + port + "/api" + path); }
    String path(long id) { return "/slips/" + id + "/print-snapshots"; }
    HttpResponse<byte[]> get(String path) throws Exception { return get(path, token); }
    HttpResponse<byte[]> get(String path, String bearer) throws Exception {
        var builder = HttpRequest.newBuilder(uri(path)).GET();
        if (bearer != null) builder.header("Authorization", "Bearer " + bearer);
        return http.send(builder.build(), HttpResponse.BodyHandlers.ofByteArray());
    }
    long paper(String mode) {
        return slips.create(CreateSlipRequest.builder().customerId(customer).customerName("合成現在顧客").plateNo("8888")
                .slipType(mode).paymentMethod("CASH").taxRate(BigDecimal.TEN).operatorName("合成担当").skipNotification(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成履歴品")
                    .grossWeight(new BigDecimal("3")).unitPrice(new BigDecimal("100")).priceTaxMode("EXCL").build())).build()).getId();
    }
    SlipPrintDTO frozen(long id, String mode, int version, byte[] signature) {
        int no = jdbc.queryForObject("SELECT slip_no FROM slips WHERE id=?", Integer.class, id);
        return SlipPrintDTO.builder().slipNo(no).slipType(mode).transactionDate(LocalDateTime.of(2026, 9, 15, 12, version))
                .customerName("合成凍結顧客" + version).plateNo("00" + version + "1").operatorName("合成凍結担当")
                .remarks("合成凍結備考" + version).signaturePng(signature)
                .payLaterDueDate(LocalDate.of(2026, 9, 20)).payLaterPaidAt(LocalDateTime.of(2026, 9, 18, 9, version))
                .totalNetWeight(new BigDecimal("3")).totalAmount(new BigDecimal(version * 300))
                .taxAmount(new BigDecimal(version * 27)).taxRate(BigDecimal.TEN)
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(1).productName("合成凍結品" + version)
                    .unit("kg").grossWeight(new BigDecimal("3")).netWeight(new BigDecimal("3"))
                    .unitPrice(new BigDecimal(version * 100)).amount(new BigDecimal(version * 300)).build())).build();
    }
    void saveSnapshot(long id, int version, SlipPrintDTO data, String companyJson) throws Exception {
        jdbc.update("INSERT INTO slip_print_snapshots(slip_id,slip_no,snapshot_json,company_settings_json,version,created_by,created_at) VALUES (?,?,?,?,?,'合成非公開作成者',?)",
                id, data.getSlipNo(), json.writeValueAsString(data), companyJson, version, LocalDateTime.of(2026, 9, 15, 13, version));
    }
    String frozenSettings() throws Exception {
        CompanySettings company = settings.get(); company.setCompanyName("合成凍結会社"); return json.writeValueAsString(company);
    }
    String state() throws Exception {
        var result = new LinkedHashMap<String, Object>();
        for (String table : List.of("slips", "slip_items", "counter_sessions", "counter_session_slips", "counter_signatures",
                "slip_print_snapshots", "print_logs", "print_tasks", "slip_agent_print_jobs", "cash_ledger_entries", "slip_audit_log", "customers", "slip_drafts", "company_settings"))
            result.put(table, jdbc.queryForList("SELECT to_jsonb(t)::text AS row FROM " + table + " t ORDER BY to_jsonb(t)::text"));
        return json.writeValueAsString(result);
    }
    String digest(byte[] bytes) throws Exception { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
    String sources(long id) throws Exception {
        return digest(json.writeValueAsBytes(jdbc.queryForList("SELECT version,snapshot_json,company_settings_json FROM slip_print_snapshots WHERE slip_id=? ORDER BY version", id)));
    }
    String text(byte[] bytes) throws Exception {
        try (var pdf = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            var out = new StringBuilder(); for (int n = 1; n <= pdf.getNumberOfPages(); n++) out.append(PdfTextExtractor.getTextFromPage(pdf.getPage(n)));
            return out.toString();
        }
    }
    List<String> imageHashes(byte[] bytes) throws Exception {
        var hashes = new ArrayList<String>();
        try (var pdf = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            for (int page = 1; page <= pdf.getNumberOfPages(); page++) {
                var resources = pdf.getPage(page).getResources().getResource(PdfName.XObject);
                if (resources == null) continue;
                for (var name : resources.keySet()) {
                    var stream = resources.getAsStream(name);
                    if (stream != null && PdfName.Image.equals(stream.getAsName(PdfName.Subtype)))
                        hashes.add(digest(new PdfImageXObject(stream).getImageBytes()));
                }
            }
        }
        Collections.sort(hashes); return hashes;
    }
    @Test void listsOnlyRequestedFrozenMetadataAndMarksMissingSourcesUnknown() throws Exception {
        long id = paper("PURCHASE"), other = paper("PURCHASE"); String company = frozenSettings();
        saveSnapshot(id, 1, frozen(id, "PURCHASE", 1, OLD_INK), company);
        saveSnapshot(id, 2, frozen(id, "PURCHASE", 2, NEW_INK), company);
        saveSnapshot(id, 3, frozen(id, null, 3, OLD_INK), company);
        saveSnapshot(other, 4, frozen(other, "PURCHASE", 4, OLD_INK), company);
        String before = state(); var response = get(path(id)); assertThat(response.statusCode()).isEqualTo(200);
        var rows = json.readTree(response.body()); assertThat(rows.size()).isEqualTo(3);
        assertThat(rows.get(0).path("version").asInt()).isEqualTo(3); assertThat(rows.get(0).path("source").asText()).isEqualTo("UNKNOWN");
        assertThat(rows.get(0).path("slipType").asText()).isEqualTo("UNKNOWN");
        assertThat(rows.get(1).path("source").asText()).isEqualTo("FROZEN_SNAPSHOT");
        assertThat(rows.get(1).path("createdAt").asText()).contains("2026-09-15");
        assertThat(rows.get(2).path("version").asInt()).isEqualTo(1);
        assertThat(new String(response.body(), StandardCharsets.UTF_8)).doesNotContain("顧客", "作成者", "snapshotJson", "signature", "address");
        assertThat(response.headers().firstValue("Cache-Control")).contains("no-store"); assertThat(state()).isEqualTo(before);
    }
    @ParameterizedTest @ValueSource(strings = {"PURCHASE", "SALE"})
    void explicitVersionKeepsFrozenTextMoneyInkAndSettingsDespiteAllCurrentChanges(String mode) throws Exception {
        long id = paper(mode); String company = frozenSettings();
        saveSnapshot(id, 1, frozen(id, mode, 1, OLD_INK), company); saveSnapshot(id, 2, frozen(id, mode, 2, NEW_INK), company);
        UUID signature = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_signatures(id,session_id,slip_id,customer_id,stroke_json,image_png,image_width,image_height,point_count,stroke_count,duration_ms,has_pressure,input_kind,captured_at,created_at) VALUES (?,?,?,?, '[]',?,16,8,2,1,100,false,'TOUCH',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                signature, UUID.randomUUID(), id, customer, OLD_INK);
        String before = state(), sourceHash = sources(id);
        var first = get(path(id) + "/1/pdf"); var second = get(path(id) + "/2/pdf");
        assertThat(first.statusCode()).isEqualTo(200); assertThat(second.statusCode()).isEqualTo(200);
        assertThat(first.headers().firstValue("X-PDF-Source")).contains("FROZEN_SNAPSHOT");
        assertThat(first.headers().firstValue("X-PDF-Snapshot-Version")).contains("1");
        assertThat(first.headers().firstValue("Cache-Control")).contains("no-store");
        assertThat(text(first.body())).contains("合成凍結顧客1", "合成凍結品1", "合成凍結会社", "¥300").doesNotContain("合成凍結顧客2");
        if (mode.equals("PURCHASE")) assertThat(text(first.body())).contains("9/18");
        assertThat(text(second.body())).contains("合成凍結顧客2", "¥600");
        assertThat(imageHashes(first.body())).isNotEmpty().isNotEqualTo(imageHashes(second.body()));
        assertThat(state()).isEqualTo(before);
        // Fixture-only mutations establish that the current record/master/signature are irrelevant to historical GETs.
        jdbc.update("UPDATE customers SET name='合成変更主档',address='合成変更住所' WHERE id=?", customer);
        jdbc.update("UPDATE slips SET customer_name='合成変更現在',plate_no='9999',total_amount=99999,tax_amount=8888,payment_method='PAY_LATER' WHERE id=?", id);
        jdbc.update("UPDATE slip_items SET amount=99999,unit='本',product_name='合成変更現在品' WHERE slip_id=?", id);
        jdbc.update("UPDATE counter_signatures SET image_png=?,signed_total=99999 WHERE id=?", NEW_INK, signature);
        jdbc.update("UPDATE company_settings SET company_name='合成変更現在会社'");
        before = state(); var again = get(path(id) + "/1/pdf"); assertThat(again.statusCode()).isEqualTo(200);
        assertThat(text(again.body())).isEqualTo(text(first.body())); assertThat(imageHashes(again.body())).isEqualTo(imageHashes(first.body()));
        assertThat(sources(id)).isEqualTo(sourceHash); assertThat(state()).isEqualTo(before);
        System.out.println("FROZEN_SOURCE " + mode + " snapshotSHA256=" + sourceHash + " textSHA256=" + digest(text(again.body()).getBytes(StandardCharsets.UTF_8)) + " imageSHA256=" + imageHashes(again.body()));
        String out = System.getProperty("sample.out"); if (out != null) { Files.createDirectories(Path.of(out)); Files.write(Path.of(out, "historical-" + mode + "-v1.pdf"), again.body()); }
    }
    @ParameterizedTest @ValueSource(strings = {"type", "settings", "amount", "tax", "items", "date", "company", "invalidJson"})
    void incompleteFrozenSourcesNeverFallBackToCurrent(String missing) throws Exception {
        long id = paper("SALE"); var data = frozen(id, "SALE", 1, null); String company = frozenSettings();
        if (missing.equals("type")) data.setSlipType(null);
        if (missing.equals("amount")) data.setTotalAmount(null);
        if (missing.equals("tax")) data.setTaxAmount(null);
        if (missing.equals("items")) data.setItems(null);
        if (missing.equals("date")) data.setTransactionDate(null);
        if (missing.equals("settings")) company = null;
        if (missing.equals("company")) company = "{}";
        saveSnapshot(id, 1, data, company);
        if (missing.equals("invalidJson")) jdbc.update("UPDATE slip_print_snapshots SET snapshot_json='invalid' WHERE slip_id=?", id);
        String before = state(); var list = get(path(id)); assertThat(list.statusCode()).isEqualTo(200);
        assertThat(json.readTree(list.body()).get(0).path("source").asText()).isEqualTo("UNKNOWN");
        var response = get(path(id) + "/1/pdf"); assertThat(response.statusCode()).isEqualTo(409);
        assertThat(new String(response.body(), StandardCharsets.UTF_8)).contains("保存資料"); assertThat(state()).isEqualTo(before);
    }
    @Test void absentSnapshotsEmptyListAndExactOwnership404NeverUseLatestOrCurrent() throws Exception {
        long id = paper("PURCHASE"), other = paper("PURCHASE");
        saveSnapshot(other, 4, frozen(other, "PURCHASE", 4, null), frozenSettings());
        String before = state(); var list = get(path(id)); assertThat(list.statusCode()).isEqualTo(200);
        assertThat(json.readTree(list.body()).size()).isZero();
        for (int version : List.of(-1, 0, 1, 4, 999)) assertThat(get(path(id) + "/" + version + "/pdf").statusCode()).isEqualTo(404);
        assertThat(get(path(Long.MAX_VALUE)).statusCode()).isEqualTo(404);
        assertThat(get(path(Long.MAX_VALUE) + "/4/pdf").statusCode()).isEqualTo(404);
        assertThat(state()).isEqualTo(before);
    }

    @ParameterizedTest @ValueSource(strings = {"paperSlipNo", "receiptBundle", "groupTaxAmount", "unitUnknown", "companyExtension"})
    void unsupportedFrozenExtensionsAreUnknownAndCannotBeSilentlyDropped(String extension) throws Exception {
        long id = paper("PURCHASE");
        saveSnapshot(id, 1, frozen(id, "PURCHASE", 1, OLD_INK), frozenSettings());
        if (extension.equals("companyExtension")) {
            var tree = (com.fasterxml.jackson.databind.node.ObjectNode) json.readTree(frozenSettings());
            tree.put("futurePaperLayout", "unsupported");
            jdbc.update("UPDATE slip_print_snapshots SET company_settings_json=? WHERE slip_id=?", tree.toString(), id);
        } else {
            var tree = (com.fasterxml.jackson.databind.node.ObjectNode) json.valueToTree(frozen(id, "PURCHASE", 1, OLD_INK));
            if (extension.equals("unitUnknown")) ((com.fasterxml.jackson.databind.node.ObjectNode) tree.path("items").get(0)).put(extension, true);
            else if (extension.equals("receiptBundle")) tree.put(extension, true);
            else tree.put(extension, 123);
            jdbc.update("UPDATE slip_print_snapshots SET snapshot_json=? WHERE slip_id=?", tree.toString(), id);
        }
        String before = state();
        var list = get(path(id));
        assertThat(list.statusCode()).isEqualTo(200);
        assertThat(json.readTree(list.body()).get(0).path("source").asText()).isEqualTo("UNKNOWN");
        var pdf = get(path(id) + "/1/pdf");
        assertThat(pdf.statusCode()).isEqualTo(409);
        assertThat(new String(pdf.body(), StandardCharsets.UTF_8)).contains("保存資料");
        assertThat(state()).isEqualTo(before);
    }

    @ParameterizedTest @ValueSource(strings = {"missingName", "nullName", "blankName", "nonTextName", "missingAmount", "nullAmount", "emptyItem"})
    void missingFrozenItemNameOrAmountIsUnknownAndCannotDownload(String missing) throws Exception {
        long id = paper("PURCHASE");
        var tree = (com.fasterxml.jackson.databind.node.ObjectNode) json.valueToTree(frozen(id, "PURCHASE", 1, OLD_INK));
        var item = (com.fasterxml.jackson.databind.node.ObjectNode) tree.path("items").get(0);
        switch (missing) {
            case "missingName" -> item.remove("productName");
            case "nullName" -> item.putNull("productName");
            case "blankName" -> item.put("productName", " \t ");
            case "nonTextName" -> item.put("productName", 123);
            case "missingAmount" -> item.remove("amount");
            case "nullAmount" -> item.putNull("amount");
            case "emptyItem" -> item.removeAll();
            default -> throw new IllegalArgumentException(missing);
        }
        saveSnapshot(id, 1, frozen(id, "PURCHASE", 1, OLD_INK), frozenSettings());
        jdbc.update("UPDATE slip_print_snapshots SET snapshot_json=? WHERE slip_id=?", tree.toString(), id);
        String before = state();
        var list = get(path(id));
        var pdf = get(path(id) + "/1/pdf");
        String source = json.readTree(list.body()).get(0).path("source").asText();
        String after = state();
        org.assertj.core.api.SoftAssertions.assertSoftly(check -> {
            check.assertThat(list.statusCode()).isEqualTo(200);
            check.assertThat(source).as(missing + " source").isEqualTo("UNKNOWN");
            check.assertThat(pdf.statusCode()).as(missing + " PDF status").isEqualTo(409);
            check.assertThat(after).isEqualTo(before);
        });
    }

    @Test void frozenZeroAndNegativeAdjustmentAmountsRemainReadableWithoutWeightsOrUnit() throws Exception {
        long id = paper("SALE");
        var data = frozen(id, "SALE", 1, OLD_INK);
        data.setItems(List.of(
                SlipPrintDTO.SlipItemPrintDTO.builder().productName("合成ゼロ調整").amount(BigDecimal.ZERO).build(),
                SlipPrintDTO.SlipItemPrintDTO.builder().productName("合成負額調整").amount(new BigDecimal("-100")).build()));
        saveSnapshot(id, 1, data, frozenSettings());
        var tree = (com.fasterxml.jackson.databind.node.ObjectNode) json.valueToTree(data);
        for (var row : tree.path("items")) {
            var item = (com.fasterxml.jackson.databind.node.ObjectNode) row;
            item.remove(List.of("unit", "grossWeight", "tareWeight", "deductionWeight", "netWeight", "unitPrice"));
        }
        jdbc.update("UPDATE slip_print_snapshots SET snapshot_json=? WHERE slip_id=?", tree.toString(), id);
        String before = state();
        var list = get(path(id));
        assertThat(list.statusCode()).isEqualTo(200);
        assertThat(json.readTree(list.body()).get(0).path("source").asText()).isEqualTo("FROZEN_SNAPSHOT");
        var pdf = get(path(id) + "/1/pdf");
        assertThat(pdf.statusCode()).isEqualTo(200);
        assertThat(text(pdf.body())).contains("合成ゼロ調整", "合成負額調整", "-100", "¥300");
        assertThat(state()).isEqualTo(before);
    }

    @Test void mainRendererRetainsLegacyMissingUnitAndRecordedTotalWithoutCurrentUnitEnrichment() throws Exception {
        long id = paper("PURCHASE");
        var data = frozen(id, "PURCHASE", 1, OLD_INK);
        data.setTotalNetWeight(new BigDecimal("4.7"));
        data.getItems().get(0).setNetWeight(new BigDecimal("1.2"));
        saveSnapshot(id, 1, data, frozenSettings());
        var tree = (com.fasterxml.jackson.databind.node.ObjectNode) json.valueToTree(data);
        ((com.fasterxml.jackson.databind.node.ObjectNode) tree.path("items").get(0)).remove("unit");
        jdbc.update("UPDATE slip_print_snapshots SET snapshot_json=? WHERE slip_id=?", tree.toString(), id);
        jdbc.update("UPDATE slip_items SET unit='本',net_weight=99 WHERE slip_id=?", id);
        String before = state();
        var pdf = get(path(id) + "/1/pdf");
        assertThat(pdf.statusCode()).isEqualTo(200);
        assertThat(text(pdf.body())).contains("1.2kg", "4.7kg").doesNotContain("99.0本");
        assertThat(state()).isEqualTo(before);
    }

    @Test void mainRendererRetainsFrozenMixedUnitsAndQuantities() throws Exception {
        long id = paper("SALE");
        var data = frozen(id, "SALE", 1, OLD_INK);
        data.setTotalNetWeight(new BigDecimal("777"));
        data.setItems(List.of(
                SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(1).productName("合成kg").unit("kg").netWeight(new BigDecimal("1.5")).unitPrice(BigDecimal.TEN).amount(new BigDecimal("15")).build(),
                SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(2).productName("合成本").unit("本").netWeight(new BigDecimal("2")).unitPrice(BigDecimal.TEN).amount(new BigDecimal("20")).build(),
                SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(3).productName("合成袋").unit("袋").netWeight(new BigDecimal("3")).unitPrice(BigDecimal.TEN).amount(new BigDecimal("30")).build()));
        saveSnapshot(id, 1, data, frozenSettings());
        String before = state();
        var pdf = get(path(id) + "/1/pdf");
        assertThat(pdf.statusCode()).isEqualTo(200);
        assertThat(text(pdf.body())).contains("1.5kg", "2.0本", "3.0袋").doesNotContain("777.0kg");
        assertThat(state()).isEqualTo(before);
    }

    /** 一覧の slipType は冻結版の中身そのもの。販売の版を仕入と答えない（一覧が全部 PURCHASE でも通ってしまう形を塞ぐ）。 */
    @Test void versionListReportsTheFrozenSlipTypeNotAFixedValue() throws Exception {
        long sale = paper("SALE");
        saveSnapshot(sale, 1, frozen(sale, "SALE", 1, OLD_INK), frozenSettings());
        long purchase = paper("PURCHASE");
        saveSnapshot(purchase, 1, frozen(purchase, "PURCHASE", 1, OLD_INK), frozenSettings());
        String before = state();
        assertThat(json.readTree(get(path(sale)).body()).get(0).path("slipType").asText()).isEqualTo("SALE");
        assertThat(json.readTree(get(path(purchase)).body()).get(0).path("slipType").asText()).isEqualTo("PURCHASE");
        assertThat(state()).isEqualTo(before);
    }

    /** P0（取引住所）後の冻結版は transactionAddress を持つ。読めること・主档や最新の値で補わないことを固定する。 */
    @Test void frozenVersionCarryingTransactionAddressIsReadableAndNeverFilledFromMaster() throws Exception {
        long withAddress = paper("PURCHASE");
        var data = frozen(withAddress, "PURCHASE", 1, OLD_INK);
        data.setTransactionAddress("合成取引住所・冻結時点");
        saveSnapshot(withAddress, 1, data, frozenSettings());
        long without = paper("PURCHASE");
        saveSnapshot(without, 1, frozen(without, "PURCHASE", 1, OLD_INK), frozenSettings());
        // 現在の伝票・顧客側の住所を別の値へ変えても、冻結版の中身は変わらない
        jdbc.update("UPDATE slips SET transaction_address = ? WHERE id IN (?, ?)", "合成取引住所・現在", withAddress, without);
        String before = state();
        var listed = get(path(withAddress));
        assertThat(listed.statusCode()).isEqualTo(200);
        assertThat(json.readTree(listed.body()).get(0).path("version").asInt()).isEqualTo(1);
        var pdfWith = get(path(withAddress) + "/1/pdf");
        var pdfWithout = get(path(without) + "/1/pdf");
        assertThat(pdfWith.statusCode()).isEqualTo(200);
        assertThat(pdfWithout.statusCode()).isEqualTo(200);
        assertThat(pdfWith.headers().firstValue("X-PDF-Source")).contains("FROZEN_SNAPSHOT");
        assertThat(text(pdfWithout.body())).doesNotContain("合成取引住所・現在");
        assertThat(text(pdfWith.body())).doesNotContain("合成取引住所・現在");
        assertThat(state()).isEqualTo(before);
    }

    @Test void actualCrossOriginPdfAndPreflightExposeSourceAndSelectedVersion() throws Exception {
        // 版番号を固定しない: 検査庫が「コード上の最新移行まで適用済み」であることだけを確かめる（移行が増えるたびに壊れていた）。
        int latestOnClasspath = java.util.Arrays.stream(new org.springframework.core.io.support.PathMatchingResourcePatternResolver()
                        .getResources("classpath:db/migration/V*__*.sql"))
                .map(r -> r.getFilename()).filter(java.util.Objects::nonNull)
                .mapToInt(n -> Integer.parseInt(n.substring(1, n.indexOf("__")))).max().orElseThrow();
        assertThat(jdbc.queryForObject("SELECT max(version::int) FROM flyway_schema_history WHERE success AND version IS NOT NULL", Integer.class)).isEqualTo(latestOnClasspath);
        long id = paper("PURCHASE");
        saveSnapshot(id, 1, frozen(id, "PURCHASE", 1, OLD_INK), frozenSettings());
        String origin = "http://localhost:5449", before = state();
        var preflight = http.send(HttpRequest.newBuilder(uri(path(id) + "/1/pdf"))
                .header("Origin", origin).header("Access-Control-Request-Method", "GET")
                .header("Access-Control-Request-Headers", "authorization")
                .method("OPTIONS", HttpRequest.BodyPublishers.noBody()).build(), HttpResponse.BodyHandlers.ofByteArray());
        assertThat(preflight.statusCode()).isEqualTo(200);
        assertThat(preflight.headers().firstValue("Access-Control-Allow-Origin")).contains(origin);
        var pdf = http.send(HttpRequest.newBuilder(uri(path(id) + "/1/pdf"))
                .header("Origin", origin).header("Authorization", "Bearer " + token).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
        assertThat(pdf.statusCode()).isEqualTo(200);
        assertThat(pdf.headers().firstValue("Access-Control-Allow-Origin")).contains(origin);
        assertThat(pdf.headers().firstValue("Access-Control-Expose-Headers").orElse("")).contains("X-PDF-Source", "X-PDF-Snapshot-Version", "Content-Disposition");
        assertThat(pdf.headers().firstValue("X-PDF-Source")).contains("FROZEN_SNAPSHOT");
        assertThat(pdf.headers().firstValue("X-PDF-Snapshot-Version")).contains("1");
        // 無感監視 第 4 歩: 本物の Tomcat を通っても処理 ms が付き、別オリジンの前端が読める（exposed に載る）
        assertThat(pdf.headers().firstValue("Access-Control-Expose-Headers").orElse("")).contains("X-Server-Ms");
        assertThat(pdf.headers().firstValue("X-Server-Ms").orElse("")).matches("\\d{1,6}");
        assertThat(state()).isEqualTo(before);
        System.out.println("MAIN_CROSS_ORIGIN actual_TCP OPTIONS_and_GET source_and_version_exposed=PASS");
    }
    @Test void ordinaryOperatorAndAdminKeepPdfAccessButAnonymousOrInvalidJwtCannotRead() throws Exception {
        long id = paper("PURCHASE"); saveSnapshot(id, 1, frozen(id, "PURCHASE", 1, null), frozenSettings());
        String admin = login("ADMIN"), before = state();
        for (String route : List.of(path(id), path(id) + "/1/pdf")) {
            assertThat(get(route).statusCode()).isEqualTo(200); assertThat(get(route, admin).statusCode()).isEqualTo(200);
            assertThat(get(route, null).statusCode()).isEqualTo(401); assertThat(get(route, "invalid").statusCode()).isEqualTo(401);
            for (var key : Map.of("X-Vba-Key", VBA_KEY, "X-Scanner-Key", SCANNER_KEY).entrySet()) {
                var response = http.send(HttpRequest.newBuilder(uri(route)).header(key.getKey(), key.getValue()).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
                assertThat(response.statusCode()).isEqualTo(401);
            }
        }
        assertThat(state()).isEqualTo(before);
    }
    @Test void voidedPaperRetainsExistingNoPrintingGateWithoutChangingHistory() throws Exception {
        long id = paper("PURCHASE"); saveSnapshot(id, 1, frozen(id, "PURCHASE", 1, null), frozenSettings());
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=?", id); String before = state();
        assertThat(get(path(id)).statusCode()).isEqualTo(200);
        assertThat(get(path(id) + "/1/pdf").statusCode()).isEqualTo(409); assertThat(state()).isEqualTo(before);
    }
}
