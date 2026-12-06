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
 * Q-21（大王 2026-10-07）: 法人の候補行で PC が選んだ司機の保存済み表写しを、その司機の受付に採用する。
 * 実 PG と合成 PNG。別の司機の写し・他社の司機・個人受付への取り違えが起きないことを確かめる。
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterDriverDirectAdoptionIntegrationTest {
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

    record Fx(long company, long otherCompany, long driver, long otherDriver, long foreignDriver, long document, UUID device,
              UUID session, CounterSessionService sessions, CounterStoredFrontDocumentService stored) {}

    private byte[] png() throws Exception {
        var out = new ByteArrayOutputStream(); ImageIO.write(new BufferedImage(20, 12, BufferedImage.TYPE_INT_RGB), "png", out);
        return out.toByteArray();
    }
    private long driver(long company, String name, String birth) {
        return jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,birth_date,created_at,updated_at) VALUES (?,?,?::date,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id",
                Long.class, company, name, birth);
    }
    private long document(long company, Long contact, String name, String birth, byte[] image) {
        var now = LocalDateTime.now(JST);
        return jdbc.queryForObject("INSERT INTO customer_id_documents(customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,"
                + "ocr_extracted_at,ocr_reviewed_at,ocr_reviewed_by,created_at,id_name,id_address,id_birth_date,expires_on) "
                // 有効期限は読めている（読めない・切れた写しは流用しない —— 大王 10-12「过期的要重新扫」・#770）
                + "VALUES (?,?,'FRONT','image/png',?,?,?,'COUNTER','DONE',?,?,?,'合成审核',?,?,'司機住所',?::date,CURRENT_DATE + 3650) RETURNING id", Long.class,
                company, contact, image.length, IdDocumentOcrService.sha256Of(image), image,
                "{\"name\":\"" + name + "\",\"address\":\"司機住所\",\"birthDate\":\"" + birth + "\"}",
                now.minusDays(2), now.minusDays(1), now.minusDays(3), name, birth);
    }
    Fx fixture(boolean test) throws Exception {
        var now = LocalDateTime.now(JST);
        byte[] image = png();
        // 🔴 生産の形: Excel から来た会社は customer_kind が NULL。社名の法人格で法人と判る（以前は CORPORATE を書いていて生産と逆だった）
        long company = jdbc.queryForObject("INSERT INTO customers(name,address) VALUES ('合成運送（株）','会社所在地') RETURNING id", Long.class);
        long other = jdbc.queryForObject("INSERT INTO customers(name,address) VALUES ('株式会社合成他社','他社所在地') RETURNING id", Long.class);
        long driver = driver(company, "合成 一郎", "1980-01-02");
        long otherDriver = driver(company, "合成 二郎", "1981-02-03");
        long foreign = driver(other, "合成 三郎", "1982-03-04");
        long doc = document(company, driver, "合成 一郎", "1980-01-02", image);
        document(company, otherDriver, "合成 二郎", "1981-02-03", image);
        document(other, foreign, "合成 三郎", "1982-03-04", image);
        UUID device = UUID.randomUUID(), shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,?,'123456','合成担当',1,?)", shift, test ? "TEST" : "LIVE", now);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) "
                + "VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当',?,?)",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now, now, shift);
        var sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        UUID session = tx().execute(s -> sessions.request(device, 1L, "合成担当", "tab-1", "8888", company, null,
                "{\"mode\":\"PURCHASE\",\"partyKind\":\"CORPORATE\",\"company\":{\"name\":\"合成運送\"},\"contact\":{\"id\":" + driver + ",\"name\":\"合成 一郎\"}}", "v1"));
        return new Fx(company, other, driver, otherDriver, foreign, doc, device, session, sessions, new CounterStoredFrontDocumentService(jdbc, sessions));
    }
    private CounterStoredFrontDocumentService.DriverAdoption request(Fx f, ObjectNode q, boolean auto) {
        return new CounterStoredFrontDocumentService.DriverAdoption("tab-1", f.device, f.company, f.driver, q.path("driverVersion").asText(),
                q.path("sourceDocumentId").asLong(), q.path("sourceVersion").asText(), q.path("testMode").asBoolean(), auto);
    }
    private ObjectNode qualify(Fx f) { return f.stored.driverQualification(f.session, "tab-1", ACTOR); }
    private String display(Fx f) { return jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, f.session); }

    @Test void theChosenDriversOwnStoredFrontQualifiesAndIsAdoptedWithAServerStamp() throws Exception {
        var f = fixture(false);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isTrue();
        assertThat(q.path("sourceDocumentId").asLong()).isEqualTo(f.document);
        var stamp = tx().execute(s -> f.stored.adoptDriver(f.session, request(f, q, true), ACTOR));
        assertThat(stamp.path("contactId").asLong()).isEqualTo(f.driver);
        assertThat(stamp.path("driverName").asText()).isEqualTo("合成 一郎");
        assertThat(stamp.path("companyName").asText()).isEqualTo("合成運送（株）");
        assertThat(stamp.path("scannedToday").asBoolean(true)).isFalse();
        // サーバの印が display_json に載り、新しい預かりが受付に結ばれた
        var shown = JSON.readTree(display(f));
        assertThat(shown.path(CounterSessionService.DRIVER_DIRECT_SIGN).path("newIntakeId").asLong()).isEqualTo(stamp.path("newIntakeId").asLong());
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?", Long.class, f.session)).isEqualTo(stamp.path("newIntakeId").asLong());
        // 再利用の印（台帳で「本日提示ではない」と読む根拠）
        assertThat(jdbc.queryForObject("SELECT attached_by_name FROM customer_id_document_intake WHERE id=?", String.class, stamp.path("newIntakeId").asLong()))
                .isEqualTo(CounterSessionService.REUSED_FRONT_MARK);
        // 留痕: 自動採用の印と司機
        assertThat(jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'", String.class,
                stamp.path("newIntakeId").asLong())).contains("DD1;").contains(";c=" + f.driver).endsWith(";auto=1");
        // 原本の写しの日付・中身は変えない
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_documents WHERE customer_id=?", Integer.class, f.company)).isEqualTo(2);
    }

    @Test void theSourceIsTheChosenDriversOwnDocumentNotAnotherDriversOfTheSameCompany() throws Exception {
        var f = fixture(false);
        // 同じ会社の別の司機（二郎）を選んだ受付では、二郎自身の写しだけが候補になる
        jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb,'{contact,id}',to_jsonb(?::bigint))::text WHERE id=?", f.otherDriver, f.session);
        long expected = jdbc.queryForObject("SELECT id FROM customer_id_documents WHERE customer_id=? AND contact_id=?", Long.class, f.company, f.otherDriver);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isTrue();
        assertThat(q.path("sourceDocumentId").asLong()).isEqualTo(expected).isNotEqualTo(f.document);
    }

    private Fx adopted() throws Exception {
        var f = fixture(false);
        var q = qualify(f);
        tx().execute(s -> f.stored.adoptDriver(f.session, request(f, q, true), ACTOR));
        f.sessions.claimPending(f.device);
        return f;
    }
    private String signaturePng() { return java.util.Base64.getEncoder().encodeToString(new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10, 1}); }
    private CounterSignatureService.SaveCommand sign(Fx f, String clientDisplay) {
        return new CounterSignatureService.SaveCommand(f.session, f.device, signaturePng(), "[[1,2,3]]", 10, 10, 3, 1, 500, false, "TOUCH", 1000L, clientDisplay, "test-v1");
    }

    @Test void enteringSignatureSkipsTheConfirmationStampsAndTheServerWritesTheDirectSource() throws Exception {
        var f = adopted();
        f.sessions.markStep(f.session, f.device, "SIGNATURE", "{\"declared\":{\"name\":\"iPadが送った偽の申告\"}}");
        var row = jdbc.queryForMap("SELECT step, identity_confirmed_at, profile_confirmed_at, submitted_json FROM counter_sessions WHERE id=?", f.session);
        assertThat(row.get("step")).isEqualTo("SIGNATURE");
        // 客は確認頁を見ていない → 本人確認・申告確認の時刻は刻まない
        assertThat(row.get("identity_confirmed_at")).isNull();
        assertThat(row.get("profile_confirmed_at")).isNull();
        var submitted = JSON.readTree((String) row.get("submitted_json"));
        assertThat(submitted.path("declarationSource").path("kind").asText()).isEqualTo("REUSED_FRONT_DIRECT");
        assertThat(submitted.path("declarationSource").path("driverName").asText()).isEqualTo("合成 一郎");
        assertThat(submitted.path("declarationSource").path("companyName").asText()).isEqualTo("合成運送（株）");
        assertThat(submitted.path("declared").path("contact").path("id").asLong()).isEqualTo(f.driver);
        // iPad が送った申告は使わない
        assertThat((String) row.get("submitted_json")).doesNotContain("偽の申告");
    }

    @Test void theSignatureFreezesTheServerStampWithDriverAndCompanyNamesAndIgnoresAClientForgery() throws Exception {
        var f = adopted();
        f.sessions.markStep(f.session, f.device, "SIGNATURE", null);
        new CounterSignatureService(jdbc).save(sign(f, "{\"driverDirectSign\":{\"driverName\":\"偽の司機\",\"companyName\":\"偽の会社\"}}"));
        var frozen = JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?", String.class, f.session));
        assertThat(frozen.path("driverDirectSign").path("driverName").asText()).isEqualTo("合成 一郎");
        assertThat(frozen.path("driverDirectSign").path("companyName").asText()).isEqualTo("合成運送（株）");
        assertThat(frozen.toString()).doesNotContain("偽の司機").doesNotContain("偽の会社");
    }

    @Test void aStaleScreenIsRefusedWhenTheChosenDriverChangedAfterAdoption() throws Exception {
        var f = adopted();
        jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb,'{contact,id}',to_jsonb(?::bigint))::text WHERE id=?", f.otherDriver, f.session);
        assertThatThrownBy(() -> f.sessions.markStep(f.session, f.device, "SIGNATURE", null))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("読み直してください");
        assertThatThrownBy(() -> new CounterSignatureService(jdbc).save(sign(f, null)))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("読み直してください");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_signatures", Integer.class)).isZero();
    }

    @Test void aSessionWithoutTheStampBehavesAsBefore() throws Exception {
        var f = fixture(false);
        f.sessions.claimPending(f.device);
        f.sessions.markStep(f.session, f.device, "SIGNATURE", null);
        // 印が無い通常の受付は、従来どおり profile の確認時刻を刻む（印のある受付だけが特別）
        assertThat(jdbc.queryForObject("SELECT profile_confirmed_at FROM counter_sessions WHERE id=?", Object.class, f.session)).isNotNull();
    }

    @Test void aSecondAdoptionOfTheSameChoiceIsIdempotent() throws Exception {
        var f = fixture(false);
        var q = qualify(f);
        var first = tx().execute(s -> f.stored.adoptDriver(f.session, request(f, q, false), ACTOR));
        var again = tx().execute(s -> f.stored.adoptDriver(f.session, request(f, q, false), ACTOR));
        assertThat(again.path("newIntakeId").asLong()).isEqualTo(first.path("newIntakeId").asLong());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake", Integer.class)).isEqualTo(1);
    }

    @Test void anotherDriversFrontMustNotBeHungOnTheChosenDriver() throws Exception {
        var f = fixture(false);
        // 選ばれた司機（一郎）の写しの中身が別の人（二郎）に差し替わっている状況
        jdbc.update("UPDATE customer_id_documents SET id_name='合成 二郎', ocr_json=?::jsonb WHERE customer_id=? AND contact_id=?",
                "{\"name\":\"合成 二郎\",\"address\":\"司機住所\",\"birthDate\":\"1981-02-03\"}", f.company, f.driver);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("DRIVER_DOCUMENT_PERSON_MISMATCH");
        var forged = new CounterStoredFrontDocumentService.DriverAdoption("tab-1", f.device, f.company, f.driver, "x", f.document, "y", false, false);
        assertThatThrownBy(() -> tx().execute(s -> f.stored.adoptDriver(f.session, forged, ACTOR)))
                .hasMessageContaining("更新されました");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake", Integer.class)).isZero();
    }

    /** D（Q-20261009-05）: 生年月日の食い違いは氏名の食い違いと<b>別の理由</b>で返す（画面とログで見分ける） */
    @Test void aDifferentBirthDateIsAMismatchEvenWhenTheNameMatches() throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customer_id_documents SET id_birth_date='1999-09-09'::date, ocr_json=?::jsonb WHERE id=?",
                "{\"name\":\"合成 一郎\",\"address\":\"司機住所\",\"birthDate\":\"1999-09-09\"}", f.document);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("DRIVER_DOCUMENT_BIRTH_MISMATCH");
    }

    /** T12: 証件の「髙田」と档案の「高田」のような旧字体・異体字は同じ人（老客の認人と同じ口径 CounterDocumentMatch.nameKey） */
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"髙田 裕一,高田 裕一", "山﨑 太郎,山崎 太郎", "髙田　裕一,高田裕一"})
    void variantKanjiInTheDocumentNameIsTheSameDriver(String documentName, String contactName) throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customer_contacts SET name=? WHERE id=?", contactName, f.driver);
        jdbc.update("UPDATE customer_id_documents SET id_name=? WHERE id=?", documentName, f.document);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isTrue();
    }

    /** 同じ口径で、柜台で読んだ写しの自動確認（G1）も通る */
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"髙田 裕一,高田 裕一", "山﨑 太郎,山崎 太郎"})
    void variantKanjiAlsoPassesTheCounterStamp(String documentName, String contactName) throws Exception {
        var g = signedWithUnreviewedDocuments();
        jdbc.update("UPDATE customer_contacts SET name=? WHERE id=?", contactName, g.driver);
        jdbc.update("UPDATE customer_id_documents SET id_name=? WHERE id=?", documentName, g.document);
        assertThat(stamper().confirmDriverIdentity(g.session, slip(g.company, 900120 + Math.floorMod(documentName.hashCode(), 900)), g.document, ACTOR)).isTrue();
    }

    @Test void aGenuinelyDifferentSurnameIsStillAPersonMismatch() throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customer_contacts SET name='高田 裕一' WHERE id=?", f.driver);
        jdbc.update("UPDATE customer_id_documents SET id_name='高木 裕一' WHERE id=?", f.document);
        assertThat(qualify(f).path("reason").asText()).isEqualTo("DRIVER_DOCUMENT_PERSON_MISMATCH");
    }

    @Test void aMissingBirthDateOnEitherSideCannotBeVerifiedAndStaysManual() throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customer_contacts SET birth_date=NULL WHERE id=?", f.driver);
        var noProfileBirth = qualify(f);
        assertThat(noProfileBirth.path("eligible").asBoolean()).isFalse();
        assertThat(noProfileBirth.path("reason").asText()).isEqualTo("DRIVER_BIRTH_UNVERIFIED");
        jdbc.update("UPDATE customer_contacts SET birth_date='1980-01-02'::date WHERE id=?", f.driver);
        jdbc.update("UPDATE customer_id_documents SET id_birth_date=NULL WHERE id=?", f.document);
        var noDocumentBirth = qualify(f);
        assertThat(noDocumentBirth.path("eligible").asBoolean()).isFalse();
        assertThat(noDocumentBirth.path("reason").asText()).isEqualTo("DRIVER_BIRTH_UNVERIFIED");
    }

    @Test void aDriverOfAnotherCompanyIsNotAcceptedAndCreatesNothing() throws Exception {
        var f = fixture(false);
        // 受付の司機を他社の司機に書き換える（PC の偽装を模す）
        jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb,'{contact,id}',to_jsonb(?::bigint))::text WHERE id=?", f.foreignDriver, f.session);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("DRIVER_NOT_OF_COMPANY");
        var bad = new CounterStoredFrontDocumentService.DriverAdoption("tab-1", f.device, f.company, f.foreignDriver, "x", f.document, "y", false, false);
        assertThatThrownBy(() -> tx().execute(s -> f.stored.adoptDriver(f.session, bad, ACTOR))).isInstanceOf(RuntimeException.class);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake", Integer.class)).isZero();
    }

    @Test void aStaleVersionIsRefusedWhenTheDriverRecordChangedAfterQualifying() throws Exception {
        var f = fixture(false);
        var q = qualify(f);
        jdbc.update("UPDATE customer_contacts SET updated_at=updated_at + interval '1 minute' WHERE id=?", f.driver);
        assertThatThrownBy(() -> tx().execute(s -> f.stored.adoptDriver(f.session, request(f, q, false), ACTOR)))
                .hasMessageContaining("更新されました");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake", Integer.class)).isZero();
    }

    @Test void aRelaxedStateStaysManual() throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at=NULL WHERE id=?", f.document);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("MATERIAL_NOT_REVIEWED");
    }

    @Test void aTestDocumentIsNotUsedInALiveShift() throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customer_id_documents SET is_test=TRUE WHERE id=?", f.document);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("TEST_DOCUMENT_IN_LIVE");
    }

    /**
     * 🔴 生産の customer_kind は 2026-10-08 時点で CORPORATE が 0 件（9,996 件が NULL）。区分が空の会社でも、
     * 社名の法人格・登録番号で法人と判る客は司機の直接署名の対象（統一の判定 CustomerCategoryResolver.isCorporate）。
     */
    @Test void aCompanyWithoutStoredKindIsRecognisedAsCorporateByItsName() throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customers SET customer_kind=NULL, name='株式会社合成運送' WHERE id=?", f.company);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isTrue();
        assertThat(q.path("reason").asText("")).isNotEqualTo("NOT_CORPORATE_CUSTOMER");
    }

    @Test void aCustomerWithoutStoredKindWhoseNameIsAPersonIsStillNotACorporateDriverCustomer() throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customers SET customer_kind=NULL, name='合成 太郎' WHERE id=?", f.company);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("NOT_CORPORATE_CUSTOMER");
    }

    @Test void aStoredIndividualKindStillWinsOverACompanyLikeName() throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customers SET customer_kind='INDIVIDUAL', name='株式会社合成運送' WHERE id=?", f.company);
        assertThat(qualify(f).path("reason").asText()).isEqualTo("NOT_CORPORATE_CUSTOMER");
    }

    @Test void anIndividualReceptionIsNotADriverReception() throws Exception {
        var f = fixture(false);
        long person = jdbc.queryForObject("INSERT INTO customers(name,address,customer_kind) VALUES ('合成 個人','住所','INDIVIDUAL') RETURNING id", Long.class);
        // 先に法人の受付を閉じて端末を空ける
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", f.session);
        UUID individual = tx().execute(s -> f.sessions.request(f.device, 1L, "合成担当", "tab-2", "9999", person, null, "{\"mode\":\"PURCHASE\"}", "v1"));
        // 法人の受付・司機を装っても（display を偽造）、客が個人なら「法人でない客」で止まる（どの門で止まったかを 1 つに固定）
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",
                "{\"mode\":\"PURCHASE\",\"partyKind\":\"CORPORATE\",\"contact\":{\"id\":" + f.driver + "}}", individual);
        var q = f.stored.driverQualification(individual, "tab-2", ACTOR);
        assertThat(q.path("eligible").asBoolean()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("NOT_CORPORATE_CUSTOMER");
    }

    @Test void aSaleReceptionOfACompanyIsNotADriverReception() throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb,'{mode}','\"SALE\"')::text WHERE id=?", f.session);
        assertThat(qualify(f).path("reason").asText()).isEqualTo("NOT_CORPORATE_RECEPTION");
    }

    /** T1: Excel から来た会社（区分 NULL）の法人格の書き方いろいろ。どれも司機の直接署名の対象 */
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"合成ブリッチ工業（株）", "株式会社合成", "合成㈱", "(株)合成"})
    void excelImportedCompaniesWithNullKindPassTheCorporateGate(String name) throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customers SET customer_kind=NULL, name=? WHERE id=?", name, f.company);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).as(name + " " + q).isTrue();
        assertThat(q.path("sourceDocumentId").asLong()).isEqualTo(f.document);
    }

    /* ══════════════ G1・F9（Q-20261009-05 B）: 柜台で読んだ司機の写しに「確認済み」を写し単位で押す ══════════════ */

    private CounterIdAutoTranscribeService stamper() {
        return new CounterIdAutoTranscribeService(jdbc, null, null, new CustomerIdDocumentAuditService(jdbc));
    }
    private CustomerIdDocumentService documents() {
        return new CustomerIdDocumentService(jdbc, new CustomerIdDocumentAuditService(jdbc),
                org.mockito.Mockito.mock(IdDocumentOcrService.class), null);
    }
    private long slip(long customer, int no) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status,slip_type,is_test) "
                + "VALUES (?,CURRENT_TIMESTAMP,?,'合成運送（株）','8888','SAVED','PURCHASE',false) RETURNING id", Long.class, no, customer);
    }
    private String reviewedBy(long document) {
        return jdbc.queryForObject("SELECT ocr_reviewed_by FROM customer_id_documents WHERE id=?", String.class, document);
    }
    private long docOf(long customer, Long contact) {
        return jdbc.queryForObject("SELECT id FROM customer_id_documents WHERE customer_id=? AND contact_id IS NOT DISTINCT FROM ? AND side='FRONT'",
                Long.class, customer, contact);
    }
    /** 柜台で今日読んだ直後の形: 写しは誰も確認していない・受付は署名済み */
    private Fx signedWithUnreviewedDocuments() throws Exception {
        var f = fixture(false);
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at=NULL, ocr_reviewed_by=NULL");
        jdbc.update("UPDATE counter_sessions SET signed_at=? WHERE id=?", LocalDateTime.now(JST), f.session);
        return f;
    }

    /** T9: 署名した受付の司機の写しだけに印が付き、次の来店では旧写しが使える。同じ会社の別の司機の写しは触らない */
    @Test void aSignedDriverVisitStampsOnlyThatDriversDocumentAndTheNextVisitQualifies() throws Exception {
        var f = signedWithUnreviewedDocuments();
        long otherDoc = docOf(f.company, f.otherDriver);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900101), f.document, ACTOR)).isTrue();
        assertThat(reviewedBy(f.document)).isEqualTo(CounterIdAutoTranscribeService.AUTO_CONFIRMED_BY);
        assertThat(reviewedBy(otherDoc)).isNull();
        assertThat(jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE document_id=? AND action='REVIEW'",
                String.class, f.document)).contains("司機").contains("900101");
        // 次の来店（まだ署名していない受付）では、この写しが司機の直接署名に使える
        jdbc.update("UPDATE counter_sessions SET signed_at=NULL WHERE id=?", f.session);
        var q = qualify(f);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isTrue();
        assertThat(q.path("sourceDocumentId").asLong()).isEqualTo(f.document);
    }

    @Test void theDriverStampNeedsASignedLiveVisitOfTheSameCompany() throws Exception {
        var f = signedWithUnreviewedDocuments();
        jdbc.update("UPDATE counter_sessions SET signed_at=NULL WHERE id=?", f.session);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900102), f.document, ACTOR)).as("未署名").isFalse();
        jdbc.update("UPDATE counter_sessions SET signed_at=? WHERE id=?", LocalDateTime.now(JST), f.session);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.otherCompany, 900103), f.document, ACTOR)).as("別の会社の伝票").isFalse();
        jdbc.update("UPDATE counter_sessions SET test_mode=true WHERE id=?", f.session);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900104), f.document, ACTOR)).as("テストの回").isFalse();
        assertThat(reviewedBy(f.document)).isNull();
    }

    @Test void theDriverStampIsOnlyForTheChosenDriverAndTheSamePerson() throws Exception {
        var f = signedWithUnreviewedDocuments();
        long otherDoc = docOf(f.company, f.otherDriver);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900105), otherDoc, ACTOR)).as("選んだ司機の写しではない").isFalse();
        jdbc.update("UPDATE customer_id_documents SET id_name='合成 別人' WHERE id=?", f.document);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900106), f.document, ACTOR)).as("氏名が違う").isFalse();
        jdbc.update("UPDATE customer_id_documents SET id_name='合成 一郎', id_birth_date='1999-09-09' WHERE id=?", f.document);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900107), f.document, ACTOR)).as("生年月日が違う").isFalse();
        assertThat(reviewedBy(f.document)).isNull();
        assertThat(reviewedBy(otherDoc)).isNull();
    }

    @Test void aMissingBirthDateOnOneSideDoesNotBlockTheStamp() throws Exception {
        var f = signedWithUnreviewedDocuments();
        jdbc.update("UPDATE customer_contacts SET birth_date=NULL WHERE id=?", f.driver);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900108), f.document, ACTOR)).isTrue();
    }

    /* ══════════════ G2（大王 2026-10-09 問答卡）: 司機档案の生年月日が空のときだけ、証件の生年月日で埋める ══════════════ */

    private String contactBirth(long contact) {
        return jdbc.queryForObject("SELECT birth_date::text FROM customer_contacts WHERE id=?", String.class, contact);
    }
    private java.util.List<java.util.Map<String, Object>> contactAudit(long contact) {
        return jdbc.queryForList("SELECT action, actor_name, before_json::text AS b, after_json::text AS a, created_at "
                + "FROM customer_contact_audit WHERE contact_id=? ORDER BY id", contact);
    }

    @Test void anEmptyDriverBirthDateIsFilledFromTheConfirmedDocumentWithATrace() throws Exception {
        var f = signedWithUnreviewedDocuments();
        jdbc.update("UPDATE customer_contacts SET birth_date=NULL WHERE id=?", f.driver);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900110), f.document, ACTOR)).isTrue();
        assertThat(contactBirth(f.driver)).isEqualTo("1980-01-02");
        var trail = contactAudit(f.driver);
        assertThat(trail).hasSize(1);
        assertThat(trail.getFirst().get("action")).isEqualTo("UPDATE");
        assertThat(trail.getFirst().get("actor_name")).isEqualTo(ACTOR.name());
        assertThat(trail.getFirst().get("created_at")).isNotNull();
        assertThat((String) trail.getFirst().get("b")).contains("\"birthDate\": null");
        assertThat((String) trail.getFirst().get("a")).contains("\"birthDate\": \"1980-01-02\"").contains("900110");
        // 同じ司機の別の写し・他の司機の档案は触らない
        assertThat(contactBirth(f.otherDriver)).isEqualTo("1981-02-03");
        // 次の来店では生年月日の門も通る
        jdbc.update("UPDATE counter_sessions SET signed_at=NULL WHERE id=?", f.session);
        assertThat(qualify(f).path("eligible").asBoolean()).isTrue();
    }

    @Test void anExistingDriverBirthDateIsNeverOverwrittenNorAudited() throws Exception {
        var f = signedWithUnreviewedDocuments();
        // 档案と証件が同じ日: 書き換え不要・留痕も無し
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900111), f.document, ACTOR)).isTrue();
        assertThat(contactBirth(f.driver)).isEqualTo("1980-01-02");
        assertThat(contactAudit(f.driver)).isEmpty();
        // 档案と証件が違う日: 別人の疑い。上書きもしないし、印も押さない
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at=NULL, ocr_reviewed_by=NULL, id_birth_date='1990-09-09' WHERE id=?", f.document);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900112), f.document, ACTOR)).isFalse();
        assertThat(contactBirth(f.driver)).isEqualTo("1980-01-02");
        assertThat(contactAudit(f.driver)).isEmpty();
    }

    @Test void theBirthDateIsNotFilledWhenTheDocumentIsNotConfirmedAsThisDriver() throws Exception {
        var f = signedWithUnreviewedDocuments();
        jdbc.update("UPDATE customer_contacts SET birth_date=NULL WHERE id=?", f.driver);
        jdbc.update("UPDATE customer_id_documents SET id_name='合成 別人' WHERE id=?", f.document);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900113), f.document, ACTOR)).isFalse();
        jdbc.update("UPDATE customer_id_documents SET id_name='合成 一郎' WHERE id=?", f.document);
        jdbc.update("UPDATE counter_sessions SET signed_at=NULL WHERE id=?", f.session);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900114), f.document, ACTOR)).as("未署名").isFalse();
        assertThat(contactBirth(f.driver)).isNull();
        assertThat(contactAudit(f.driver)).isEmpty();
    }

    @Test void aDocumentWithoutABirthDateFillsNothing() throws Exception {
        var f = signedWithUnreviewedDocuments();
        jdbc.update("UPDATE customer_contacts SET birth_date=NULL WHERE id=?", f.driver);
        jdbc.update("UPDATE customer_id_documents SET id_birth_date=NULL WHERE id=?", f.document);
        assertThat(stamper().confirmDriverIdentity(f.session, slip(f.company, 900115), f.document, ACTOR)).isTrue();
        assertThat(contactBirth(f.driver)).isNull();
        assertThat(contactAudit(f.driver)).isEmpty();
    }

    @Test void anEarlierHumanReviewIsKept() throws Exception {
        var f2 = signedWithUnreviewedDocuments();
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at=?, ocr_reviewed_by='人の確認' WHERE id=?", LocalDateTime.now(JST).minusDays(1), f2.document);
        assertThat(stamper().confirmDriverIdentity(f2.session, slip(f2.company, 900109), f2.document, ACTOR)).isFalse();
        assertThat(reviewedBy(f2.document)).isEqualTo("人の確認");
    }

    /** T10（F9）: 会社の写しを「確認済み」にしても、司機たちの写しには印が付かない（誰も見ていない写しを確認済みにしない） */
    @Test void reviewingTheCompanyDocumentDoesNotStampItsDriversDocuments() throws Exception {
        var f = signedWithUnreviewedDocuments();
        long companyDoc = document(f.company, null, "合成運送（株）", "1980-01-02", png());
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at=NULL, ocr_reviewed_by=NULL WHERE id=?", companyDoc);
        long otherDoc = docOf(f.company, f.otherDriver);
        documents().markReviewed(f.company, "FRONT", ACTOR);
        assertThat(reviewedBy(companyDoc)).isNotNull();
        assertThat(reviewedBy(f.document)).isNull();
        assertThat(reviewedBy(otherDoc)).isNull();
        jdbc.update("UPDATE counter_sessions SET signed_at=NULL WHERE id=?", f.session);
        assertThat(qualify(f).path("reason").asText()).isEqualTo("MATERIAL_NOT_REVIEWED");
    }

    @Test void theDocumentEndpointsActOnTheNamedDriversDocumentOnly() throws Exception {
        var f = signedWithUnreviewedDocuments();
        long otherDoc = docOf(f.company, f.otherDriver);
        var svc = documents();
        svc.markReviewed(f.company, "FRONT", ACTOR, false, f.driver);
        assertThat(reviewedBy(f.document)).isNotNull();
        assertThat(reviewedBy(otherDoc)).isNull();
        assertThat(svc.ocrView(f.company, "FRONT", f.otherDriver).fields().name()).isEqualTo("合成 二郎");
        svc.applyOcr(f.company, "FRONT", null, "直した住所", null, null, ACTOR, f.otherDriver);
        assertThat(jdbc.queryForObject("SELECT id_address FROM customer_id_documents WHERE id=?", String.class, otherDoc)).isEqualTo("直した住所");
        assertThat(jdbc.queryForObject("SELECT id_address FROM customer_id_documents WHERE id=?", String.class, f.document)).isEqualTo("司機住所");
        // 他社の司機を名指ししても、この会社の写しには届かない
        assertThatThrownBy(() -> svc.markReviewed(f.company, "FRONT", ACTOR, false, f.foreignDriver)).isNotNull();
        svc.delete(f.company, "FRONT", ACTOR, f.otherDriver);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_documents WHERE id IN (?,?)", Integer.class, otherDoc, f.document)).isEqualTo(1);
        // 会社の写しが無い会社で、会社として（担当者を言わずに）触ると、司機の写しには届かず 404
        assertThatThrownBy(() -> svc.markReviewed(f.company, "FRONT", ACTOR)).isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        assertThat(reviewedBy(f.document)).isNotNull();
    }

    /**
     * T8（Q-20261009-05 E1）: 終了・署名済み・期限切れの受付は「内容が変わった」ではなく <b>COUNTER_SESSION_CLOSED</b>（409）。
     * 画面はこの符号で帯を黙って閉じる（記入済みの伝票に「再確認」「読み取り」を出さない）。旧写しが本当に変わった 409 とは混ぜない。
     */
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"signed", "cancelled", "expired"})
    void aClosedReceptionAnswersSessionClosed(String how) throws Exception {
        var f = fixture(false);
        String sql = switch (how) {
            case "signed" -> "UPDATE counter_sessions SET signed_at=CURRENT_TIMESTAMP WHERE id=?";
            case "cancelled" -> "UPDATE counter_sessions SET status='CANCELLED', cancel_reason='合成の取消' WHERE id=?";
            default -> "UPDATE counter_sessions SET expires_at=CURRENT_TIMESTAMP - INTERVAL '1 hour' WHERE id=?";
        };
        jdbc.update(sql, f.session);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> qualify(f))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, e -> {
                    org.assertj.core.api.Assertions.assertThat(e.code()).isEqualTo("COUNTER_SESSION_CLOSED");
                    org.assertj.core.api.Assertions.assertThat(e.status()).isEqualTo(org.springframework.http.HttpStatus.CONFLICT);
                });
    }
}
