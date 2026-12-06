package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterIdAutoTranscribeService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CounterStoredFrontDocumentService;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Q-20261009-05 §6 の走査（三ブリッチ／高田）を<b>生産の形</b>で通す（1.0 の 10-10 生産只読: 会社は区分 NULL・法人格あり・登録番号あり、
 * 司機档案の氏名は「髙」で生年月日あり、その写し 1 枚は OCR 済み・未確認・氏名「髙」）。
 *
 * <p>発布後の最初の来店: 旧写しは未確認なので直接署名は MATERIAL_NOT_REVIEWED → 柜台で証件を読み、署名し、伝票に結ぶ（本物の
 * {@code intake.attach} を通る attach-slip）→ G1 がその司機の写し 1 枚に確認済みを押す → 2 回目の来店で直接署名が使える。
 * 対照: 司機档案の生年月日が空なら G2 が証件の生年月日で埋める（生産のこの司機は既にあるので書かない）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureMockMvc
@SpringBootTest(properties = {"app.auth.jwt-secret=driver-first-visit-e2e-secret-20261010", "app.auth.enabled=true",
    "app.counter.code-pepper=driver-first-visit-e2e-pepper", "app.id-document.ocr.enabled=false",
    "app.sync-health.vba-enabled=false", "app.public-price.scheduler.enabled=false", "app.product-feed.scheduler.enabled=false",
    "app.excel-emergency.scheduler.enabled=false", "app.id-document.scan-jobs.sweep.enabled=false"})
class CounterDriverFirstVisitEndToEndIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterDeviceService devices;
    @Autowired CounterSessionService sessions;
    @Autowired CounterSignatureService signatures;
    @Autowired CounterStoredFrontDocumentService stored;
    @Autowired SlipService slips;
    @Autowired AuthService auth;
    @Autowired AuthTokenEpochService epochs;
    @Autowired MockMvc mvc;
    static final CurrentActor ACTOR = new CurrentActor(1L, "synthetic", "合成担当", "OPERATOR", Set.of());
    static final String DOC_NAME = "髙田 裕一";      // 生産: 写しの氏名は「髙」
    static final String BIRTH = "1975-05-06";

    @BeforeEach void reset() {
        jdbc.execute("TRUNCATE counter_sessions,counter_signatures,counter_devices,customer_id_documents,customer_contacts,customer_contact_audit,"
                + "customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
    }

    private byte[] png(int w, int h, int seed) throws Exception {
        var image = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        var g = image.createGraphics(); g.setColor(java.awt.Color.BLACK); g.drawLine(2, seed % h, w - 10, 5); g.dispose();
        var out = new ByteArrayOutputStream(); ImageIO.write(image, "png", out); return out.toByteArray();
    }
    private static String sha(byte[] b) throws Exception {
        return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(b));
    }

    record Fx(UUID device, long company, long driver, long oldDocument) {}

    /** 生産の形: 区分 NULL・法人格つき・登録番号つきの会社、氏名「髙」の司機（生年月日は contactBirth）、OCR 済み・未確認の旧写し 1 枚 */
    private Fx productionShape(String contactBirth) throws Exception { return productionShape(contactBirth, DOC_NAME); }

    private Fx productionShape(String contactBirth, String contactName) throws Exception {
        UUID shift = UUID.randomUUID();
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)", shift);
        var issued = devices.issue("司機初回試験", "PRIMARY", "合成担当"); UUID device = issued.device().id();
        jdbc.update("UPDATE counter_devices SET last_seen_at=CURRENT_TIMESTAMP,shift_id=? WHERE id=?", shift, device);
        long company = jdbc.queryForObject("INSERT INTO customers(name,address,plate_no,invoice_registration) "
                + "VALUES ('合成ブリッチ工業（株）','会社所在地','4593','T1234567890123') RETURNING id", Long.class);
        long driver = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,birth_date,created_at,updated_at) "
                + "VALUES (?,?,?::date,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id", Long.class, company, contactName, contactBirth);
        byte[] old = png(60, 40, 7);
        long oldDoc = jdbc.queryForObject("INSERT INTO customer_id_documents(customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,source,"
                + "ocr_status,ocr_json,ocr_extracted_at,created_at,id_name,id_address,id_birth_date,expires_on) "
                + "VALUES (?,?,'FRONT','image/png',?,?,?,'COUNTER','DONE',?::jsonb,CURRENT_TIMESTAMP - INTERVAL '10 days',"
                + "CURRENT_TIMESTAMP - INTERVAL '10 days',?,'司機住所',?::date,CURRENT_DATE + 3650) RETURNING id", Long.class,
                company, driver, old.length, sha(old), old,
                "{\"name\":\"" + DOC_NAME + "\",\"address\":\"司機住所\",\"birthDate\":\"" + BIRTH + "\"}", DOC_NAME, BIRTH);
        return new Fx(device, company, driver, oldDoc);
    }

    private UUID request(Fx f, String tab) {
        return sessions.request(f.device(), 1L, "合成担当", tab, "4593", f.company(), null,
                "{\"mode\":\"PURCHASE\",\"partyKind\":\"CORPORATE\",\"company\":{\"name\":\"合成ブリッチ工業（株）\"},"
                        + "\"contact\":{\"id\":" + f.driver() + ",\"name\":\"" + DOC_NAME + "\"}}", "v1");
    }

    /** 柜台で今日読んだ証件（預かり）。id_birth_date 列は紐付けるときに埋まるので、ここでは ocr_json にだけ入れる（生産の形） */
    private void scanToday(UUID session) throws Exception {
        byte[] img = png(60, 40, 23);
        Long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(plate_no,side,doc_type,mime,byte_size,sha256,image_bytes,source,"
                + "ocr_status,ocr_json,ocr_extracted_at,created_at,expires_on) VALUES ('4593','FRONT','DRIVERS_LICENSE','image/png',?,?,?,'COUNTER','DONE',?,?,?,CURRENT_DATE + 3650) RETURNING id",
                Long.class, img.length, sha(img), img,
                "{\"name\":\"" + DOC_NAME + "\",\"address\":\"司機住所\",\"birthDate\":\"" + BIRTH + "\"}",
                // 読み取りが済んだ時刻（OCR が書く。資格の門は「確認がこの時刻より後か」で材料の版を見る）
                java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")).minusMinutes(1),
                java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")).minusMinutes(2));
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?", intake, session);
    }

    /** 署名→明細→収下→伝票→attach-slip（本物の intake.attach・G1/G2 を通る） */
    private long signAndAttach(Fx f, UUID session, String declaredName) throws Exception {
        long slipId = signUntilSlip(f, session, declaredName);
        String token = auth.getJwtUtil().generateToken(1L, "合成担当", "OPERATOR", epochs.currentFresh());
        mvc.perform(post("/counter/sessions/{id}/attach-slip", session).header("Authorization", "Bearer " + token)
                .contentType("application/json").content("{\"slipId\":" + slipId + "}")).andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.handedOver").value(true));
        return slipId;
    }

    /** 署名→明細→収下→伝票（attach の手前まで）。申告は OCR 端が送る形 */
    private long signUntilSlip(Fx f, UUID session, String declaredName) throws Exception {
        sessions.claimPending(f.device());
        sessions.markStep(session, f.device(), "SIGNATURE", null);
        byte[] sig = png(40, 20, 3);
        signatures.save(new CounterSignatureService.SaveCommand(session, f.device(), java.util.Base64.getEncoder().encodeToString(sig),
                "[[{\"x\":2,\"y\":10},{\"x\":30,\"y\":5}]]", 40, 20, 2, 1, 100, false, "TOUCH", null,
                sessions.currentForDevice(f.device()).orElseThrow().displayJson(), "first-visit-v1"));
        sessions.markStep(session, f.device(), "DETAILS", null);
        sessions.confirm(session, f.device(), "{}", "DETAILS");
        sessions.collect(session);
        var saved = slips.create(CreateSlipRequest.builder().customerId(f.company()).customerName("合成ブリッチ工業（株）").plateNo("4593")
                .operatorName("合成担当").counterSessionId(session).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                        .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build());
        // OCR 端が送った申告の形（法人の受付は、証件から読んだ担当者本人の id・氏名・生年月日）。交接はこれを司機档案と照らす
        jdbc.update("UPDATE counter_sessions SET submitted_json=? WHERE id=?", "{\"declared\":{\"party\":\"CORPORATE\",\"contact\":{\"id\":"
                + f.driver() + ",\"name\":\"" + declaredName + "\",\"birthDate\":\"" + BIRTH + "\"}}}", session);
        return saved.getId();
    }

    @ParameterizedTest(name = "司機档案の生年月日 = {0}")
    @ValueSource(strings = {"existing", "empty", "newFormName"})
    void afterOneSignedScanVisitTheDriverCanSignDirectlyNextTime(String contactBirthCase) throws Exception {
        // newFormName: 司機档案は新字体「高田」、証件と OCR 端の申告は旧字体「髙田」（交接・確認・資格の 3 か所が同じ人と見る）
        var f = productionShape("empty".equals(contactBirthCase) ? null : BIRTH,
                "newFormName".equals(contactBirthCase) ? "高田 裕一" : DOC_NAME);

        // 発布直後の最初の来店: 旧写しは未確認なので、直接署名はまだ使えない（読み取りへ）
        UUID first = request(f, "tab-1");
        assertThat(stored.driverQualification(first, "tab-1", ACTOR).path("reason").asText()).isEqualTo("MATERIAL_NOT_REVIEWED");

        // 柜台で証件を読み、署名して伝票に結ぶ
        scanToday(first);
        signAndAttach(f, first, DOC_NAME);

        // G1: その司機の写し（読み直しで同じ行が上書きされる）に「証件で自動確認」が押された
        var doc = jdbc.queryForMap("SELECT id, ocr_reviewed_by, id_name FROM customer_id_documents WHERE customer_id=? AND contact_id=? AND side='FRONT'",
                f.company(), f.driver());
        assertThat(((Number) doc.get("id")).longValue()).isEqualTo(f.oldDocument());
        assertThat(doc.get("ocr_reviewed_by")).isEqualTo(CounterIdAutoTranscribeService.AUTO_CONFIRMED_BY);
        assertThat(doc.get("id_name")).isEqualTo(DOC_NAME);

        // G2: 档案に生年月日が在れば触らない（生産の高田はこちら）、空なら証件の日で埋めて留痕
        assertThat(jdbc.queryForObject("SELECT birth_date::text FROM customer_contacts WHERE id=?", String.class, f.driver())).isEqualTo(BIRTH);
        int audits = jdbc.queryForObject("SELECT COUNT(*) FROM customer_contact_audit WHERE contact_id=?", Integer.class, f.driver());
        assertThat(audits).isEqualTo("empty".equals(contactBirthCase) ? 1 : 0);

        // 2 回目の来店: 直接署名が使える（法人判定・異体字・生年月日・確認済みの門をすべて通る）
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED' WHERE id=? AND status<>'COMPLETED'", first);
        UUID second = request(f, "tab-2");
        var q = stored.driverQualification(second, "tab-2", ACTOR);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isTrue();
        assertThat(q.path("sourceDocumentId").asLong()).isEqualTo(f.oldDocument());
    }

    /** A の指摘 P3: 数字・記号だけの申告名は「名が無い」。鍵が空同士で担当者と一致させて交接しない */
    @org.junit.jupiter.api.Test
    void aDeclaredNameWithoutLettersDoesNotHandOverToANamelessContact() throws Exception {
        var f = productionShape(BIRTH, "1234");
        UUID first = request(f, "tab-1");
        scanToday(first);
        String token = auth.getJwtUtil().generateToken(1L, "合成担当", "OPERATOR", epochs.currentFresh());
        long slip = signUntilSlip(f, first, "5678");
        mvc.perform(post("/counter/sessions/{id}/attach-slip", first).header("Authorization", "Bearer " + token)
                .contentType("application/json").content("{\"slipId\":" + slip + "}")).andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.handedOver").value(false));
    }
}
