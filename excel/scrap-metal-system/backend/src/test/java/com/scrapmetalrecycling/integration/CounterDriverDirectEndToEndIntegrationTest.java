package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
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
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Q-21 c2（大王 2026-10-07「証件は一回ずつ読まなくてよい・確認済みとして扱う」）の端から端まで（実 PG・実トランザクション）:
 * 採用 → 署名へ（確認時刻なし）→ 署名保存 → 明細 → 収下 → 伝票 → attach-slip（COUNTER_CONTACT_* 検査を通る）→ 法定台帳の行。
 * 台帳は「旧写し再利用・署名のみ」と読み、申告・本日提示と名乗らない。
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureMockMvc
@SpringBootTest(properties = {"app.auth.jwt-secret=driver-direct-e2e-secret-only-20261007", "app.auth.enabled=true",
    "app.counter.code-pepper=driver-direct-e2e-pepper", "app.id-document.ocr.enabled=false",
    "app.sync-health.vba-enabled=false", "app.public-price.scheduler.enabled=false", "app.product-feed.scheduler.enabled=false",
    "app.excel-emergency.scheduler.enabled=false", "app.id-document.scan-jobs.sweep.enabled=false"})
class CounterDriverDirectEndToEndIntegrationTest {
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
    @Autowired ObjectMapper json;
    static final CurrentActor ACTOR = new CurrentActor(1L, "synthetic", "合成担当", "OPERATOR", Set.of());
    static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    @BeforeEach void reset() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
    }

    private byte[] png(int w, int h) throws Exception {
        var image = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        var g = image.createGraphics(); g.setColor(java.awt.Color.BLACK); g.drawLine(2, 10, w - 10, 5); g.dispose();
        var out = new ByteArrayOutputStream(); ImageIO.write(image, "png", out); return out.toByteArray();
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void directSignEndToEndReachesTheLedgerAsASignatureOnlyConfirmationOnReusedFront(boolean collectRightAfterSignature) throws Exception {
        long slip = signAndSave(collectRightAfterSignature, false);
        // 厳密に使えた写しの便には目視照合の一言を書かない
        assertThat(jdbc.queryForObject("SELECT check_reason_text FROM slip_legal_ledger WHERE slip_id=?", String.class, slip)).isNull();
    }

    /**
     * 目視照合 v3（大王 2026-10-10）: 司機档案に生年月日が無い（生産で 13 人）ので厳密には使えない写しを、操作員が顔を見て採用した便。
     * 台帳の確認の方法・判定は直接署名と同じ（確認済・要対応にしない）で、「確認の理由（文）」に目視照合と書く。本日提示とは名乗らない。
     */
    @org.junit.jupiter.api.Test
    void aVisualMatchReachesTheLedgerAsTheSameSignatureOnlyConfirmationWithAVisualNote() throws Exception {
        long slip = signAndSave(true, true);
        var ledger = jdbc.queryForMap("SELECT * FROM slip_legal_ledger WHERE slip_id=?", slip);
        assertThat(ledger.get("antique_check_method")).isEqualTo("REUSED_FRONT_SIGNATURE_ONLY");
        assertThat(ledger.get("id_doc_presented_on")).isNull();
        assertThat((String) ledger.get("check_reason_text")).startsWith("目視照合").contains("本日提示なし").contains("生年月日の照合不可");
        // 監査にも目視の印（;vis=1）
        assertThat(jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'", String.class,
                ((Number) ledger.get("id_front_intake_id")).longValue())).endsWith(";vis=1");
    }

    private long signAndSave(boolean collectRightAfterSignature, boolean visual) throws Exception {
        var now = LocalDateTime.now(JST);
        UUID shift = UUID.randomUUID();
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)", shift);
        var issued = devices.issue("司機直署試験", "PRIMARY", "合成担当"); UUID device = issued.device().id();
        jdbc.update("UPDATE counter_devices SET last_seen_at=CURRENT_TIMESTAMP,shift_id=? WHERE id=?", shift, device);
        long company = jdbc.queryForObject("INSERT INTO customers(name,address,plate_no) VALUES ('合成運送（株）','会社所在地','1234') RETURNING id", Long.class);
        long driver = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,birth_date,created_at,updated_at) VALUES (?,'合成 一郎',?::date,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id",
                Long.class, company, visual ? null : "1980-01-02");
        byte[] front = png(60, 40);
        jdbc.update("INSERT INTO customer_id_documents(expires_on,customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,"
                + "ocr_extracted_at,ocr_reviewed_at,ocr_reviewed_by,created_at,id_name,id_address,id_birth_date,doc_no) "
                + "VALUES (CURRENT_DATE + 3650,?,?,'FRONT','image/png',?,?,?,'COUNTER','DONE',?::jsonb,?,?,'合成审核',?,'合成 一郎','司機住所','1980-01-02'::date,'123456789012')",
                company, driver, front.length, java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(front)), front,
                "{\"name\":\"合成 一郎\",\"address\":\"司機住所\",\"birthDate\":\"1980-01-02\",\"docNo\":\"123456789012\"}",
                now.minusDays(2), now.minusDays(1), now.minusDays(3));

        UUID id = sessions.request(device, 1L, "合成担当", "tab-dd", "1234", company, null,
            "{\"mode\":\"PURCHASE\",\"partyKind\":\"CORPORATE\",\"company\":{\"name\":\"合成運送\"},\"contact\":{\"id\":" + driver + ",\"name\":\"合成 一郎\"}}", "v1");
        var q = stored.driverQualification(id, "tab-dd", ACTOR);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isEqualTo(!visual);
        assertThat(q.path("visualAdoptable").asBoolean()).as(q.toString()).isEqualTo(visual);
        var stamp = stored.adoptDriver(id, new CounterStoredFrontDocumentService.DriverAdoption("tab-dd", device, company, driver,
            q.path("driverVersion").asText(), q.path("sourceDocumentId").asLong(), q.path("sourceVersion").asText(), false,
            visual ? null : Boolean.TRUE, visual ? Boolean.TRUE : null), ACTOR);
        long intake = stamp.path("newIntakeId").asLong();
        sessions.claimPending(device);

        sessions.markStep(id, device, "SIGNATURE", null);
        byte[] sig = png(40, 20);
        signatures.save(new CounterSignatureService.SaveCommand(id, device, java.util.Base64.getEncoder().encodeToString(sig),
            "[[{\"x\":2,\"y\":10},{\"x\":30,\"y\":5}]]", 40, 20, 2, 1, 100, false, "TOUCH", null,
            sessions.currentForDevice(device).orElseThrow().displayJson(), "dd-test-v1"));
        // 署名の直後に収下する形（Q-15 の自動収下は署名の時点で動く）と、明細確認の完了後に収下する形の両方で、台帳まで届く
        CounterSessionService.SessionRow collected = null;
        if (collectRightAfterSignature) {
            assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?", String.class, id)).isEqualTo("IN_PROGRESS");
            collected = sessions.collect(id);
        }
        sessions.markStep(id, device, "DETAILS", null);
        // 明細の確認（ここで OCR 端が申告を送っても、サーバの申告が勝つ）
        sessions.confirm(id, device, "{\"declared\":{\"name\":\"OCR端が送った偽の申告\",\"address\":\"偽住所\"}}", "DETAILS");
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?", String.class, id)).doesNotContain("偽の申告").doesNotContain("偽住所");
        if (!collectRightAfterSignature) collected = sessions.collect(id);
        assertThat(collected.customerId()).isEqualTo(company);

        var saved = slips.create(CreateSlipRequest.builder().customerId(company).customerName("合成運送").plateNo("1234")
            .operatorName("合成担当").counterSessionId(id).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build());
        String token = auth.getJwtUtil().generateToken(1L, "合成担当", "OPERATOR", epochs.currentFresh());
        // attach 段階の COUNTER_CONTACT_* 検査（司機の名前一致）を通ること
        mvc.perform(post("/counter/sessions/{id}/attach-slip", id).header("Authorization", "Bearer " + token)
            .contentType("application/json").content("{\"slipId\":" + saved.getId() + "}")).andExpect(status().isOk());

        // 署名が伝票に結ばれ、署名源に司機名＋会社名が凍結されている
        assertThat(signatures.signatureForSlip(saved.getId())).contains(sig);
        var frozen = json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?", String.class, id));
        assertThat(frozen.path("driverDirectSign").path("driverName").asText()).isEqualTo("合成 一郎");
        assertThat(frozen.path("driverDirectSign").path("companyName").asText()).isEqualTo("合成運送（株）");
        // 申告の来歴はサーバが作った REUSED_FRONT_DIRECT
        var submitted = json.readTree(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?", String.class, id));
        assertThat(submitted.path("declarationSource").path("kind").asText()).isEqualTo("REUSED_FRONT_DIRECT");
        // 台帳: 確認時刻を刻んでいない・凍結した預かり・本日提示ではない
        assertThat(jdbc.queryForObject("SELECT profile_confirmed_at FROM counter_sessions WHERE id=?", Object.class, id)).isNull();
        var ledger = jdbc.queryForMap("SELECT antique_check_method, theft_law_check, id_front_intake_id FROM slip_legal_ledger WHERE slip_id=?", saved.getId());
        assertThat(((Number) ledger.get("id_front_intake_id")).longValue()).isEqualTo(intake);
        assertThat(ledger.get("antique_check_method")).isEqualTo("REUSED_FRONT_SIGNATURE_ONLY");
        assertThat(ledger.get("antique_check_method")).isNotEqualTo("ID_PRESENTED");
        assertThat(ledger.get("theft_law_check")).isNotEqualTo("PRESENTED");
        // 紙の文言は「旧写し再利用・署名のみ」で、申告・本日提示と名乗らない
        assertThat(HonninKakuninPdfService.methodLine("REUSED_FRONT_SIGNATURE_ONLY"))
                .contains("旧写し再利用・署名のみ").doesNotContain("申告および署名").doesNotContain("提示の");
        return saved.getId();
    }
}
