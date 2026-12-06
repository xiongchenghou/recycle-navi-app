package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CounterDeviceService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Real HTTP/transaction chain with synthetic reviewed FRONT and ink; no scanner or OCR mock. */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureMockMvc
@SpringBootTest(properties = {"app.auth.jwt-secret=stored-front-signature-test-only-20261004",
    "app.auth.enabled=true", "app.counter.code-pepper=synthetic-stored-front-pepper-only",
    "app.id-document.ocr.enabled=false", "app.sync-health.vba-enabled=false",
    "app.public-price.scheduler.enabled=false", "app.product-feed.scheduler.enabled=false",
    "app.excel-emergency.scheduler.enabled=false", "app.id-document.scan-jobs.sweep.enabled=false"})
class CounterStoredFrontSignatureTransitionIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl);
        r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterDeviceService devices;
    @Autowired AuthService auth;
    @Autowired AuthTokenEpochService epochs;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    static final String TAB = "stored-front-signature-tab";
    static final String OCR = "{\"name\":\"合成 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\","
        + "\"docNo\":null,\"docType\":\"DRIVERS_LICENSE\",\"isReadable\":true}";
    record Visit(UUID id, String key, long customer, long document, long intake, JsonNode declared) {}

    @BeforeEach void reset() {
        jdbc.execute("TRUNCATE counter_sessions,counter_signatures,counter_session_slips,counter_devices,"
            + "customer_id_document_audit,customer_id_documents,customer_contacts,customer_id_document_intake,slips,customers CASCADE");
        jdbc.update("UPDATE operators SET role='OPERATOR',active=true WHERE id=1");
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
    }

    @ParameterizedTest
    @CsvSource({"false,2", "true,2", "false,2147483648", "true,2147483648"})
    void reviewedStoredFrontCompletesTheNormalCurrentVisitOnlyHttpChain(boolean test, long customer) throws Exception {
        Visit v = resolvedVisit(test, customer);
        String master = master(v), document = document(v), intake = intake(v);
        ObjectNode declaredOnly = json.createObjectNode();
        declaredOnly.set("declared", v.declared);
        // Normal PAD payload has no sourceContext; source authority remains on the server.
        assertThat(declaredOnly.has("sourceContext")).isFalse();
        agent("/counter-agent/step", v, step(v, "SIGNATURE", declaredOnly), 204);
        assertThat(jdbc.queryForObject("SELECT step FROM counter_sessions WHERE id=?", String.class, v.id)).isEqualTo("SIGNATURE");
        assertThat(signatureCount(v)).isZero();
        agent("/counter-agent/signature", v, signature(v), 204);
        assertThat(signatureCount(v)).isEqualTo(1);
        agent("/counter-agent/step", v, step(v, "DETAILS", declaredOnly), 204);
        ObjectNode confirm = json.createObjectNode().put("sessionId", v.id.toString()).put("step", "DETAILS")
            .put("submittedJson", declaredOnly.toString());
        agent("/counter-agent/confirm", v, confirm, 204);
        mvc.perform(post("/counter/sessions/" + v.id + "/collect").header("Authorization", token()))
            .andExpect(status().isOk());
        assertThat(jdbc.queryForMap("SELECT status,collected_at,signed_at,consent_agreed_at FROM counter_sessions WHERE id=?", v.id))
            .containsEntry("status", "COMPLETED").doesNotContainValue(null);
        assertThat(signatureCount(v)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT point_count FROM counter_signatures WHERE session_id=?", Integer.class, v.id)).isEqualTo(2);
        assertThat(master(v)).isEqualTo(master);
        assertThat(document(v)).isEqualTo(document);
        assertThat(intake(v)).isEqualTo(intake);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers", Integer.class)).isEqualTo(1);
        var submitted = json.readTree(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?", String.class, v.id));
        assertThat(submitted.path("declared").path("phone").asText()).isEqualTo("000-0000-0011");
    }

    @ParameterizedTest
    @CsvSource({"false,OWNER", "true,OWNER", "false,OCR", "true,OCR", "false,DOB", "true,DOB",
        "false,IMAGE", "true,IMAGE", "false,TEST", "true,TEST", "false,SOURCE", "true,SOURCE"})
    void genuineCurrentSourceChangesStillRefuseSignatureWithoutWriting(boolean test, String change) throws Exception {
        Visit v = resolvedVisit(test, 2);
        switch (change) {
            case "OWNER" -> {
                jdbc.update("INSERT INTO customers(id,name,customer_kind,is_test,created_at,updated_at) VALUES (3,'別の合成客','INDIVIDUAL',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", test);
                jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=3 WHERE id=?", v.intake);
            }
            case "OCR" -> jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?", OCR.replace("架空県一丁目", "変更住所"), v.intake);
            case "DOB" -> jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?", OCR.replace("1990-01-02", "1980-01-02"), v.intake);
            case "IMAGE" -> jdbc.update("UPDATE customer_id_document_intake SET image_bytes=? WHERE id=?", image(true), v.intake);
            case "TEST" -> jdbc.update("UPDATE customer_id_document_intake SET is_test=? WHERE id=?", !test, v.intake);
            case "SOURCE" -> jdbc.update("UPDATE customer_id_document_intake SET source='UPLOAD' WHERE id=?", v.intake);
            default -> throw new IllegalArgumentException(change);
        }
        String before = frozen(v);
        ObjectNode declaredOnly = json.createObjectNode(); declaredOnly.set("declared", v.declared);
        JsonNode refused = agent("/counter-agent/step", v, step(v, "SIGNATURE", declaredOnly), 409);
        assertThat(refused.path("code").asText()).isEqualTo("COUNTER_VISITOR_CHANGED");
        assertThat(frozen(v)).isEqualTo(before);
        assertThat(signatureCount(v)).isZero();
        agent("/counter-agent/signature", v, signature(v), 409);
        assertThat(frozen(v)).isEqualTo(before);
        assertThat(signatureCount(v)).isZero();
    }

    private Visit resolvedVisit(boolean test, long customer) throws Exception {
        return resolvedVisit(test, customer, LEGACY_ADDRESS, "VISIT_ONLY");
    }

    /**
     * 本次の来店者（VISIT_ONLY）の鎖は、主档に<b>申告と違う住所が書かれている</b>旧客で作る。
     * 🔴 以前は主档の住所が空の旧客で作っていたが、それは「空＝違う住所」と数える欠陥（大王 2026-10-12・
     * 本番 SEPARATE_VISITOR 82 件中 46 件）に乗った形だった。空の旧客は証件で認める（{@link #aLegacyMasterWithoutAddressIsRecognisedNotASeparateVisitor}）。
     */
    static final String LEGACY_ADDRESS = "旧い登録住所";

    @Test
    void aLegacyMasterWithoutAddressIsRecognisedNotASeparateVisitor() throws Exception {
        resolvedVisit(false, 2, null, "EXISTING");
    }

    /**
     * 🔴 大王 2026-10-12 問答卡「当同一人，名字补成全名」: 主档が<b>姓だけ</b>の老客が全名の証件で来たら、別の来店者にせず
     * 証件をこの客に挂け、主档の名前を全名へ広げる（本番 9 人が SEPARATE_VISITOR になり毎回スキャンさせられていた）。
     */
    @Test
    void aSurnameOnlyMasterIsRecognisedAndExpandedToTheFullName() throws Exception {
        Visit v = resolvedVisit(false, 2, null, "EXISTING", "合成");
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=2", String.class)).isEqualTo("合成 太郎");
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?", Long.class, v.intake)).isEqualTo(2L);
    }

    private Visit resolvedVisit(boolean test, long customer, String masterAddress, String expectedState) throws Exception {
        return resolvedVisit(test, customer, masterAddress, expectedState, "合成 太郎");
    }

    private Visit resolvedVisit(boolean test, long customer, String masterAddress, String expectedState, String masterName) throws Exception {
        UUID shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,?,'123456','合成担当',1,CURRENT_TIMESTAMP)", shift, test ? "TEST" : "LIVE");
        var issued = devices.issue("合成端末", "PRIMARY", "検証");
        UUID device = issued.device().id();
        jdbc.update("UPDATE counter_devices SET last_seen_at=?,shift_id=? WHERE id=?", LocalDateTime.now(ZoneId.of("Asia/Tokyo")), shift, device);
        // Legacy master has no DOB/phone (as in the normal GUI reproduction); the address is the case's own
        jdbc.update("INSERT INTO customers(id,name,customer_kind,plate_no,address,is_test,created_at,updated_at) VALUES (?,?,'INDIVIDUAL','8888',?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", customer, masterName, masterAddress, test);
        byte[] image = image(false);
        String sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(image));
        long document = jdbc.queryForObject("INSERT INTO customer_id_documents(customer_id,side,doc_type,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,"
            + "id_name,id_address,id_birth_date,expires_on,created_at,is_test,ocr_extracted_at,ocr_reviewed_at,ocr_reviewed_by) "
            + "VALUES (?,'FRONT','DRIVERS_LICENSE','image/png',?,?,?,'COUNTER','DONE',?,'合成 太郎','架空県一丁目',DATE '1990-01-02',DATE '2030-12-31',?,?,?,?,'合成审核') RETURNING id",
            Long.class, customer, image.length, sha, image, OCR, LocalDateTime.of(2026, 1, 10, 9, 0), test,
            LocalDateTime.of(2026, 1, 10, 9, 1), LocalDateTime.of(2026, 1, 10, 9, 2));
        ObjectNode request = json.createObjectNode().put("deviceId", device.toString()).put("pcTabKey", TAB)
            .put("plateNo", "8888").put("customerId", customer)
            .put("displayJson", "{\"mode\":\"PURCHASE\",\"name\":\"" + masterName + "\"}").put("consentVersion", "stored-front-test-v1");
        JsonNode dispatched = pcPost("/counter/sessions", request);
        UUID id = UUID.fromString(dispatched.path("sessionId").asText());
        var poll = mvc.perform(post("/counter-agent/poll").header("X-Counter-Key", issued.plainCode()))
            .andExpect(request().asyncStarted()).andReturn();
        mvc.perform(asyncDispatch(poll)).andExpect(status().isOk()).andExpect(jsonPath("$.session.id").value(id.toString()));
        String route = "/counter/sessions/" + id + "/stored-front";
        var qResponse = mvc.perform(get(route).header("Authorization", token()).param("pcTabKey", TAB))
            .andExpect(status().isOk()).andReturn();
        var q = json.readTree(qResponse.getResponse().getContentAsString());
        assertThat(q.path("eligible").asBoolean()).isTrue();
        ObjectNode adopt = json.createObjectNode().put("pcTabKey", TAB).put("deviceId", device.toString()).put("customerId", customer)
            .put("accountSelectionVersion", q.path("accountSelectionVersion").asText()).put("vehicleVersion", q.path("vehicleVersion").asText())
            .put("sourceDocumentId", q.path("sourceDocumentId").asLong()).put("sourceVersion", q.path("sourceVersion").asText())
            .put("samePerson", true).put("testMode", test);
        JsonNode proof = pcPost(route + "/adopt", adopt);
        assertThat(proof.path("reusedStoredDocument").asBoolean()).isTrue();
        assertThat(proof.path("scannedToday").asBoolean(true)).isFalse();
        long intake = proof.path("newIntakeId").asLong();
        assertThat(intake).isPositive();
        JsonNode declared = json.readTree("{\"name\":\"合成 太郎\",\"address\":\"現在の申告住所\",\"phone\":\"000-0000-0011\"}");
        Visit v = new Visit(id, issued.plainCode(), customer, document, intake, declared);
        ObjectNode envelope = json.createObjectNode(); envelope.set("declared", declared);
        agent("/counter-agent/step", v, step(v, "PROFILE", envelope), 204);
        ObjectNode selection = json.createObjectNode().put("sessionId", id.toString());
        selection.set("selection", json.createObjectNode().put("kind", "INDIVIDUAL"));
        agent("/counter-agent/registration/select", v, selection, 200);
        ObjectNode confirm = json.createObjectNode().put("sessionId", id.toString()); confirm.set("declared", declared);
        agent("/counter-agent/registration/confirm", v, confirm, 200);
        ObjectNode resolve = json.createObjectNode().put("sessionId", id.toString()).put("intakeId", intake)
            .put("intakeSha256", sha).put("currentVisitOnly", true); resolve.set("declared", declared);
        assertThat(agent("/counter-agent/registration/resolve-document", v, resolve, 200).path("state").asText()).isEqualTo(expectedState);
        return v;
    }
    private JsonNode pcPost(String route, ObjectNode body) throws Exception {
        var result = mvc.perform(post(route).header("Authorization", token()).contentType("application/json").content(body.toString()))
            .andExpect(status().isOk()).andReturn();
        return json.readTree(result.getResponse().getContentAsString());
    }
    private JsonNode agent(String route, Visit v, ObjectNode body, int expected) throws Exception {
        var result = mvc.perform(post(route).header("X-Counter-Key", v.key).contentType("application/json").content(body.toString()))
            .andExpect(status().is(expected)).andReturn();
        String response = result.getResponse().getContentAsString();
        return response.isBlank() ? json.nullNode() : json.readTree(response);
    }
    private ObjectNode step(Visit v, String step, ObjectNode envelope) {
        return json.createObjectNode().put("sessionId", v.id.toString()).put("step", step).put("submittedJson", envelope.toString());
    }
    private ObjectNode signature(Visit v) throws Exception {
        return json.createObjectNode().put("sessionId", v.id.toString()).put("imagePngBase64", Base64.getEncoder().encodeToString(image(true)))
            .put("strokeJson", "[[{\"x\":1,\"y\":1},{\"x\":6,\"y\":6}]]").put("imageWidth", 8).put("imageHeight", 8)
            .put("pointCount", 2).put("strokeCount", 1).put("durationMs", 10).put("inputKind", "TOUCH")
            .put("displayJson", jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, v.id))
            .put("consentVersion", "stored-front-test-v1");
    }
    private static byte[] image(boolean ink) throws Exception {
        var image = new BufferedImage(ink ? 8 : 20, ink ? 8 : 12, BufferedImage.TYPE_INT_ARGB);
        if (ink) {var g = image.createGraphics(); g.setColor(Color.BLACK); g.drawLine(1, 1, 6, 6); g.dispose();}
        var bytes = new ByteArrayOutputStream(); ImageIO.write(image, "png", bytes); return bytes.toByteArray();
    }
    private String token() {return "Bearer " + auth.getJwtUtil().generateToken(1L, "合成担当", "OPERATOR", epochs.currentFresh());}
    private int signatureCount(Visit v) {return jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?", Integer.class, v.id);}
    private String master(Visit v) {return jdbc.queryForObject("SELECT to_jsonb(c)::text FROM customers c WHERE id=?", String.class, v.customer);}
    private String document(Visit v) {return jdbc.queryForObject("SELECT to_jsonb(d)::text FROM customer_id_documents d WHERE id=?", String.class, v.document);}
    private String intake(Visit v) {return jdbc.queryForObject("SELECT to_jsonb(i)::text FROM customer_id_document_intake i WHERE id=?", String.class, v.intake);}
    private String frozen(Visit v) throws Exception {
        return json.writeValueAsString(List.of(jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?", v.id),
            jdbc.queryForList("SELECT * FROM counter_signatures WHERE session_id=?", v.id), master(v), document(v), intake(v)));
    }
}
