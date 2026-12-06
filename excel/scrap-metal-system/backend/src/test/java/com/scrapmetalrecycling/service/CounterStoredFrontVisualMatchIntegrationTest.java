package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 目視照合 v3（大王 2026-10-10「宁可错了，也不能挡营业」・RULING-COUNTER-SKIP-SCAN-VISUAL-MATCH-20261010）。
 *
 * <p>旧写しは在るが厳密な条件（読取内容の人の確認・司機の生年月日）を満たさないとき、操作員が写しの顔を見て
 * 「同じ方です」と押せば採用できる。自動では採用しない。画像が壊れている・テストの写し・別人と判る写しは
 * 目視でも採用しない。記録は「本日提示」と名乗らず、目視照合だったことを印と監査に残す。実 PG と合成 PNG。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterStoredFrontVisualMatchIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    static final ObjectMapper JSON = new ObjectMapper();
    static final CurrentActor ACTOR = new CurrentActor(1L, "synthetic", "合成担当", "OPERATOR", Set.of());

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }
    @BeforeEach void isolate() {
        jdbc.execute("TRUNCATE counter_signatures,counter_sessions,counter_devices,counter_shifts,customer_id_document_intake,customer_id_documents,customer_contacts,customers CASCADE");
    }
    static TransactionTemplate tx() { return new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource())); }

    record Fx(long customer, long contact, long document, UUID device, UUID session, CounterSessionService sessions, CounterStoredFrontDocumentService stored) {}

    private static byte[] png() throws Exception {
        var out = new ByteArrayOutputStream(); ImageIO.write(new BufferedImage(20, 12, BufferedImage.TYPE_INT_RGB), "png", out);
        return out.toByteArray();
    }
    private static long document(long customer, Long contact, String name, String birth) throws Exception {
        var now = LocalDateTime.now(JST);
        byte[] image = png();
        return jdbc.queryForObject("INSERT INTO customer_id_documents(expires_on,customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,"
                + "ocr_extracted_at,ocr_reviewed_at,ocr_reviewed_by,created_at,id_name,id_address,id_birth_date) "
                + "VALUES (CURRENT_DATE + 3650,?,?,'FRONT','image/png',?,?,?,'COUNTER','DONE',?,?,?,'合成审核',?,?,'合成住所',?::date) RETURNING id", Long.class,
                customer, contact, image.length, IdDocumentOcrService.sha256Of(image), image,
                "{\"name\":\"" + name + "\",\"address\":\"合成住所\",\"birthDate\":\"" + birth + "\"}",
                now.minusDays(2), now.minusDays(1), now.minusDays(3), name, birth);
    }
    private static UUID device() {
        var now = LocalDateTime.now(JST);
        UUID device = UUID.randomUUID(), shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,?)", shift, now);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) "
                + "VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当',?,?)",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now, now, shift);
        return device;
    }
    private static CounterSessionService sessions() {
        return new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    /** 個人の客。写しは在るが読取内容を人が確認していない（生産で旧写し 476 枚のうち 244 枚がこの形） */
    Fx person() throws Exception {
        long customer = jdbc.queryForObject("INSERT INTO customers(name,address,customer_kind) VALUES ('合成 太郎','合成住所','INDIVIDUAL') RETURNING id", Long.class);
        long doc = document(customer, null, "合成 太郎", "1980-01-02");
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at=NULL, ocr_reviewed_by=NULL WHERE id=?", doc);
        UUID device = device();
        var sessions = sessions();
        UUID session = tx().execute(s -> sessions.request(device, 1L, "合成担当", "tab-1", "8888", customer, null,
                "{\"mode\":\"PURCHASE\",\"plateRegion\":\"湘南\",\"plateClass\":\"480\",\"plateKana\":\"き\"}", "v1"));
        return new Fx(customer, 0, doc, device, session, sessions, new CounterStoredFrontDocumentService(jdbc, sessions));
    }
    /** 法人の司機。写しは確認済みだが、司機档案に生年月日が無い（生産で 13 人がこの形・直接署名は 0 件だった） */
    Fx driver() throws Exception {
        long company = jdbc.queryForObject("INSERT INTO customers(name,address) VALUES ('合成運送（株）','会社所在地') RETURNING id", Long.class);
        long contact = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,created_at,updated_at) VALUES (?,'合成 一郎',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id",
                Long.class, company);
        long doc = document(company, contact, "合成 一郎", "1980-01-02");
        UUID device = device();
        var sessions = sessions();
        UUID session = tx().execute(s -> sessions.request(device, 1L, "合成担当", "tab-1", "8888", company, null,
                "{\"mode\":\"PURCHASE\",\"partyKind\":\"CORPORATE\",\"company\":{\"name\":\"合成運送\"},\"contact\":{\"id\":" + contact + ",\"name\":\"合成 一郎\"}}", "v1"));
        return new Fx(company, contact, doc, device, session, sessions, new CounterStoredFrontDocumentService(jdbc, sessions));
    }

    private ObjectNode qualify(Fx f) { return f.stored.qualification(f.session, "tab-1", ACTOR); }
    private ObjectNode qualifyDriver(Fx f) { return f.stored.driverQualification(f.session, "tab-1", ACTOR); }
    private CounterStoredFrontDocumentService.Adoption personRequest(Fx f, ObjectNode q, Boolean automatic, Boolean visual) {
        return new CounterStoredFrontDocumentService.Adoption("tab-1", f.device, f.customer, q.path("accountSelectionVersion").asText(),
                q.path("vehicleVersion").asText(), q.path("sourceDocumentId").asLong(), q.path("sourceVersion").asText(), true,
                q.path("testMode").asBoolean(), automatic, visual);
    }
    private CounterStoredFrontDocumentService.DriverAdoption driverRequest(Fx f, ObjectNode q, Boolean automatic, Boolean visual) {
        return new CounterStoredFrontDocumentService.DriverAdoption("tab-1", f.device, f.customer, f.contact, q.path("driverVersion").asText(),
                q.path("sourceDocumentId").asLong(), q.path("sourceVersion").asText(), q.path("testMode").asBoolean(), automatic, visual);
    }
    private long intakes() { return jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake", Long.class); }
    private String auditOf(ObjectNode proof) {
        return jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'", String.class,
                proof.path("newIntakeId").asLong());
    }

    // ───────────── 個人 ─────────────

    @Test void anUnreviewedPersonalFrontIsOfferedForVisualMatchButNotForAutomaticAdoption() throws Exception {
        var f = person();
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("MATERIAL_NOT_REVIEWED");
        assertThat(q.path("visualAdoptable").asBoolean()).as(q.toString()).isTrue();
        assertThat(q.path("sourceDocumentId").asLong()).isEqualTo(f.document);
        // 目視の印なし（＝自動・従来の「同じ方です」）は通さない
        assertThatThrownBy(() -> tx().execute(s -> f.stored.adopt(f.session, personRequest(f, q, null, null), ACTOR)))
                .hasMessageContaining("更新されました");
        // システムの自動採用は目を持たない —— 目視の印を付けても通さない
        assertThatThrownBy(() -> tx().execute(s -> f.stored.adopt(f.session, personRequest(f, q, true, true), ACTOR)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(intakes()).isZero();
    }

    @Test void aVisualMatchAdoptsTheFrontAndSaysSoInTheProofAndTheAudit() throws Exception {
        var f = person();
        var q = qualify(f);
        var proof = tx().execute(s -> f.stored.adopt(f.session, personRequest(f, q, null, true), ACTOR));
        assertThat(proof.path("historicalBasis").asText()).isEqualTo("STORED_FRONT_VISUAL_MATCH");
        assertThat(proof.path("visualMatch").asBoolean()).isTrue();
        assertThat(proof.path("unmetReason").asText()).isEqualTo("MATERIAL_NOT_REVIEWED");
        assertThat(proof.path("scannedToday").asBoolean(true)).isFalse();
        assertThat(proof.has("presentedToday")).isFalse();
        assertThat(jdbc.queryForObject("SELECT attached_by_name FROM customer_id_document_intake WHERE id=?", String.class,
                proof.path("newIntakeId").asLong())).isEqualTo(CounterSessionService.REUSED_FRONT_MARK);
        assertThat(auditOf(proof)).hasSizeLessThanOrEqualTo(300).startsWith("SF1;").endsWith(";vis=1").doesNotContain("auto=1");
        // 採用後の受付は「採用済み」として読める（validatedAdoption が目視の印を受け入れる）
        var again = qualify(f);
        assertThat(again.path("alreadyAdopted").asBoolean()).as(again.toString()).isTrue();
        assertThat(again.path("adoption").path("visualMatch").asBoolean()).isTrue();
        // 原本の写しは書き換えない（人の確認を捏造しない）
        assertThat(jdbc.queryForObject("SELECT ocr_reviewed_at FROM customer_id_documents WHERE id=?", Object.class, f.document)).isNull();
    }

    /** A 審 P3①: 来歴が目視なのに目視の印（visualMatch=true）が無い控えは、受付の現在の控えとして読まない */
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"false", "absent"})
    void aVisualBasisWithoutTheVisualMarkIsNotAcceptedAsTheCurrentProof(String mark) throws Exception {
        var f = person();
        var q = qualify(f);
        tx().execute(s -> f.stored.adopt(f.session, personRequest(f, q, null, true), ACTOR));
        String path = "'{" + CounterStoredFrontDocumentService.PROOF + ",visualMatch}'";
        if ("absent".equals(mark))
            jdbc.update("UPDATE counter_sessions SET display_json=(display_json::jsonb #- " + path + ")::text WHERE id=?", f.session);
        else
            jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb," + path + ",'false'::jsonb)::text WHERE id=?", f.session);
        assertThatThrownBy(() -> qualify(f)).hasMessageContaining("一致しません");
    }

    @Test void aStrictlyEligibleFrontIsStillAdoptedWithoutTheVisualMark() throws Exception {
        var f = person();
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at=ocr_extracted_at + interval '1 hour', ocr_reviewed_by='合成审核' WHERE id=?", f.document);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isTrue();
        assertThat(q.path("visualAdoptable").asBoolean()).isFalse();
        var proof = tx().execute(s -> f.stored.adopt(f.session, personRequest(f, q, true, null), ACTOR));
        assertThat(proof.path("historicalBasis").asText()).isEqualTo("STORED_REVIEWED_FRONT");
        assertThat(proof.has("visualMatch")).isFalse();
        assertThat(auditOf(proof)).endsWith(";auto=1").doesNotContain("vis=1");
    }

    @Test void aTestDocumentOrABrokenImageIsNeverOfferedForVisualMatch() throws Exception {
        var f = person();
        jdbc.update("UPDATE customer_id_documents SET is_test=TRUE WHERE id=?", f.document);
        var q = qualify(f);
        assertThat(q.path("reason").asText()).isEqualTo("TEST_DOCUMENT_IN_LIVE");
        assertThat(q.path("visualAdoptable").asBoolean()).isFalse();
        assertThatThrownBy(() -> tx().execute(s -> f.stored.adopt(f.session, personRequest(f, q, null, true), ACTOR)))
                .hasMessageContaining("更新されました");

        jdbc.update("UPDATE customer_id_documents SET is_test=FALSE, sha256=? WHERE id=?", "0".repeat(64), f.document);
        var broken = qualify(f);
        assertThat(broken.path("reason").asText()).isEqualTo("IMAGE_DIGEST_MISMATCH");
        assertThat(broken.path("visualAdoptable").asBoolean()).isFalse();
        assertThat(intakes()).isZero();
    }

    // ───────────── 法人の司機 ─────────────

    @Test void anExpiredDriverFrontIsNeitherAdoptedNorOfferedForVisualMatch() throws Exception {
        // 大王 2026-10-12「过期的要重新扫」: 法人の司機も同じ。期限切れの写しは目視でも使わず、今回読ませる
        var f = driver();
        jdbc.update("UPDATE customer_id_documents SET expires_on=CURRENT_DATE - 30 WHERE id=?", f.document());
        var q = qualifyDriver(f);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("FRONT_EXPIRED");
        assertThat(q.path("visualAdoptable").asBoolean()).as(q.toString()).isFalse();
    }

    @Test void aDriverWithoutABirthDateOnFileIsOfferedForVisualMatch() throws Exception {
        var f = driver();
        var q = qualifyDriver(f);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("DRIVER_BIRTH_UNVERIFIED");
        assertThat(q.path("visualAdoptable").asBoolean()).as(q.toString()).isTrue();
        assertThat(q.path("driverVersion").asText()).isNotBlank();
        assertThatThrownBy(() -> tx().execute(s -> f.stored.adoptDriver(f.session, driverRequest(f, q, null, null), ACTOR)))
                .hasMessageContaining("更新されました");
        assertThatThrownBy(() -> tx().execute(s -> f.stored.adoptDriver(f.session, driverRequest(f, q, true, true), ACTOR)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(intakes()).isZero();

        var stamp = tx().execute(s -> f.stored.adoptDriver(f.session, driverRequest(f, q, null, true), ACTOR));
        assertThat(stamp.path("historicalBasis").asText()).isEqualTo("STORED_FRONT_VISUAL_MATCH");
        assertThat(stamp.path("visualMatch").asBoolean()).isTrue();
        assertThat(stamp.path("unmetReason").asText()).isEqualTo("DRIVER_BIRTH_UNVERIFIED");
        assertThat(stamp.path("driverName").asText()).isEqualTo("合成 一郎");
        assertThat(auditOf(stamp)).startsWith("DD1;").endsWith(";vis=1");
        // 司機档案の生年月日は推測で埋めない（目視は生年月日の確認ではない）
        assertThat(jdbc.queryForObject("SELECT birth_date FROM customer_contacts WHERE id=?", Object.class, f.contact)).isNull();
        // 署名へ進める（直接署名の経路に乗る）
        f.sessions.claimPending(f.device);
        f.sessions.markStep(f.session, f.device, "SIGNATURE", null);
        assertThat(jdbc.queryForObject("SELECT step FROM counter_sessions WHERE id=?", String.class, f.session)).isEqualTo("SIGNATURE");
    }

    @Test void anUnreviewedDriverFrontWithAMatchingBirthIsOfferedForVisualMatch() throws Exception {
        var f = driver();
        jdbc.update("UPDATE customer_contacts SET birth_date='1980-01-02'::date WHERE id=?", f.contact);
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at=NULL, ocr_reviewed_by=NULL WHERE id=?", f.document);
        var q = qualifyDriver(f);
        assertThat(q.path("reason").asText()).isEqualTo("MATERIAL_NOT_REVIEWED");
        assertThat(q.path("visualAdoptable").asBoolean()).as(q.toString()).isTrue();
        assertThat(q.path("driverVersion").asText()).isNotBlank();
        var stamp = tx().execute(s -> f.stored.adoptDriver(f.session, driverRequest(f, q, null, true), ACTOR));
        assertThat(stamp.path("unmetReason").asText()).isEqualTo("MATERIAL_NOT_REVIEWED");
    }

    @Test void aDriverFrontOfAnotherPersonIsNeverOfferedForVisualMatch() throws Exception {
        var f = driver();
        // 写しの氏名が別の人
        jdbc.update("UPDATE customer_id_documents SET id_name='別人 次郎' WHERE id=?", f.document);
        var q = qualifyDriver(f);
        assertThat(q.path("reason").asText()).isEqualTo("DRIVER_DOCUMENT_PERSON_MISMATCH");
        assertThat(q.path("visualAdoptable").asBoolean()).isFalse();
        assertThatThrownBy(() -> tx().execute(s -> f.stored.adoptDriver(f.session,
                new CounterStoredFrontDocumentService.DriverAdoption("tab-1", f.device, f.customer, f.contact, "x", f.document, "y", false, null, true), ACTOR)))
                .hasMessageContaining("更新されました");
        // 生年月日が食い違う写しも同じ（同名の別人）
        jdbc.update("UPDATE customer_id_documents SET id_name='合成 一郎' WHERE id=?", f.document);
        jdbc.update("UPDATE customer_contacts SET birth_date='1999-09-09'::date WHERE id=?", f.contact);
        var mismatch = qualifyDriver(f);
        assertThat(mismatch.path("reason").asText()).isEqualTo("DRIVER_DOCUMENT_BIRTH_MISMATCH");
        assertThat(mismatch.path("visualAdoptable").asBoolean()).isFalse();
        assertThat(intakes()).isZero();
    }
}
