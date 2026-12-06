package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * テスト用の受付コードでだけ、実際のスキャナ・OCR を使わず「合成の証件」を読ませられる（模擬スキャン）。
 * 判定は<b>サーバーが受付の test_mode を読んで</b>行う（クライアントの申告は信じない）。実 PostgreSQL。
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterTestScanPostgresIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static TransactionTemplate tx;
    static CounterTestScanService scans;
    static final ObjectMapper JSON = new ObjectMapper();
    UUID device;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
        var sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        scans = new CounterTestScanService(jdbc, sessions);
    }

    @BeforeEach void reset() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customer_id_documents,customer_id_document_intake,customers CASCADE");
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
    }

    UUID session(boolean testMode, String step, String mode, LocalDateTime expires, UUID onDevice) {
        return session(UUID.randomUUID(), testMode, step, mode, expires, onDevice);
    }
    UUID session(UUID id, boolean testMode, String step, String mode, LocalDateTime expires, UUID onDevice) {
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,test_mode,reception_mode,created_at,updated_at,expires_at) "
                + "VALUES (?,?,1,'合成担当','tab','1847',?,'IN_PROGRESS','{}',?,?,?,?,?)",
                id, onDevice, step, testMode, mode, LocalDateTime.now(), LocalDateTime.now(), expires);
        return id;
    }
    UUID live() { return session(true, "PROFILE", "STANDARD", LocalDateTime.now().plusHours(1), device); }
    CounterTestScanService.Result scan(UUID session) { return tx.execute(s -> scans.scan(session, device)); }
    long intakes() { return jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake", Long.class); }

    @Test void aTestVisitGetsASyntheticFinishedFrontAttachedToTheSession() throws Exception {
        UUID id = live();
        var result = scan(id);
        assertThat(result.status()).isEqualTo("DONE");
        var row = jdbc.queryForMap("SELECT * FROM customer_id_document_intake WHERE id=?", result.intakeId());
        assertThat(row.get("is_test")).isEqualTo(true);                       // 合成の写しは必ずテストの印つき
        assertThat(row.get("ocr_status")).isEqualTo("DONE");                  // OCR は呼ばず、読み取り済みで作る
        assertThat(row.get("source")).isEqualTo("COUNTER");
        assertThat(row.get("side")).isEqualTo("FRONT");
        assertThat(row.get("attached_customer_id")).isNull();                 // 顧客へは結ばない（普通の預かりと同じ）
        assertThat((byte[]) row.get("image_bytes")).hasSizeGreaterThan(100);
        assertThat(row.get("byte_size")).isEqualTo(((byte[]) row.get("image_bytes")).length);
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?", Long.class, id)).isEqualTo(result.intakeId());
        var ocr = JSON.readTree((String) row.get("ocr_json"));
        assertThat(ocr.path("isReadable").asBoolean()).isTrue();
        assertThat(ocr.path("name").asText()).isNotBlank();
        assertThat(ocr.path("address").asText()).isNotBlank();
        assertThat(ocr.path("birthDate").asText()).matches("\\d{4}-\\d{2}-\\d{2}");
        assertThat(ocr.path("synthetic").asBoolean()).isTrue();               // 人が見ても合成と判る印
    }

    @Test void theSyntheticFieldsAreDeterministicPerSessionAndNameAFictionalPerson() throws Exception {
        UUID id = live();
        var first = scan(id);
        String ocr1 = jdbc.queryForObject("SELECT ocr_json FROM customer_id_document_intake WHERE id=?", String.class, first.intakeId());
        jdbc.update("UPDATE counter_sessions SET intake_id=NULL WHERE id=?", id);
        var second = scan(id);
        String ocr2 = jdbc.queryForObject("SELECT ocr_json FROM customer_id_document_intake WHERE id=?", String.class, second.intakeId());
        assertThat(ocr2).isEqualTo(ocr1);                                     // 種＝受付 id なので同じ受付は同じ中身
        assertThat(JSON.readTree(ocr1).path("name").asText()).matches("\\S+ \\S+");
        assertThat(JSON.readTree(ocr1).path("address").asText()).startsWith("架空県テスト市");   // 実在の住所に寄せない
    }

    @Test void eachNewVisitIsADifferentFictionalPersonSoTheSecondTestIsNotRecognisedAsTheFirst() throws Exception {
        // 大王 11-02: 以前は 2 人（田中太郎／鈴木花子）を回していたので、2 回目の「初めての客」が前のテストの客に認人された
        var people = new java.util.HashSet<String>();
        for (int round = 0; round < 12; round++) {
            jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE device_id=?", device);
            var result = scan(live());
            var ocr = JSON.readTree(jdbc.queryForObject("SELECT ocr_json FROM customer_id_document_intake WHERE id=?", String.class, result.intakeId()));
            assertThat(ocr.path("testPersona").asText()).isEqualTo("NEW");
            people.add(ocr.path("name").asText() + "|" + ocr.path("birthDate").asText());
        }
        assertThat(people).hasSize(12);
    }

    long testCustomerWithFront(boolean test, String plate, String name, String birth, String kind) {
        Long id = jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind,is_test) VALUES (?,?,?,?) RETURNING id",
                Long.class, name, plate, kind, test);
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_name_kana,id_address,id_birth_date,doc_no,doc_type,created_at,is_test) "
                + "VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE',?,'カナ',?,?::date,?,'運転免許証',CURRENT_TIMESTAMP,?)",
                id, "0".repeat(64), new byte[]{1}, name, "架空県" + name, birth, "9" + id, test);
        return id;
    }
    CounterTestScanService.Result scanAs(UUID session, CounterTestScanService.Persona p) { return tx.execute(s -> scans.scan(session, device, p)); }
    com.fasterxml.jackson.databind.JsonNode ocrOf(CounterTestScanService.Result r) throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT ocr_json FROM customer_id_document_intake WHERE id=?", String.class, r.intakeId()));
    }

    @Test void returningWithoutAnyTestCustomerIsRefusedWithAWayOut() {
        testCustomerWithFront(false, "1847", "本物 一郎", "1970-03-04", "INDIVIDUAL");   // 本物の客は数えない（車番が同じでも）
        UUID id = live();
        assertThatThrownBy(() -> scanAs(id, CounterTestScanService.Persona.RETURNING))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,
                        e -> assertThat(e.code()).isEqualTo("TEST_SCAN_NO_RETURNING"));
        assertThat(intakes()).isZero();
    }

    @Test void returningReadsATestCustomersFrontNeverARealOneAndPrefersThePlateOnThePc() throws Exception {
        testCustomerWithFront(false, "1847", "本物 一郎", "1970-03-04", "INDIVIDUAL");
        testCustomerWithFront(true, "1847", "株式会社テスト", "1971-01-01", "CORPORATE");   // 会社は個人の認人に使えない
        testCustomerWithFront(true, "1847", "車番 一致", "1980-05-06", "INDIVIDUAL");
        testCustomerWithFront(true, "2222", "最近 二郎", "1981-07-08", "INDIVIDUAL");
        var ocr = ocrOf(scanAs(live(), CounterTestScanService.Persona.RETURNING));
        assertThat(ocr.path("name").asText()).isEqualTo("車番 一致");
        assertThat(ocr.path("birthDate").asText()).isEqualTo("1980-05-06");
        assertThat(ocr.path("address").asText()).isEqualTo("架空県車番 一致");
        assertThat(ocr.path("testPersona").asText()).isEqualTo("RETURNING");
        assertThat(ocr.path("synthetic").asBoolean()).isTrue();
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE device_id=?", device);
        UUID other = session(true, "PROFILE", "STANDARD", LocalDateTime.now().plusHours(1), device);
        jdbc.update("UPDATE counter_sessions SET plate_no='3333' WHERE id=?", other);
        assertThat(ocrOf(scanAs(other, CounterTestScanService.Persona.RETURNING)).path("name").asText()).isEqualTo("最近 二郎");
    }

    @Test void choosingTheOtherPersonaReplacesTheSyntheticButPressingAgainKeepsIt() throws Exception {
        testCustomerWithFront(true, "2222", "最近 二郎", "1981-07-08", "INDIVIDUAL");
        UUID id = live();
        var fresh = scanAs(id, CounterTestScanService.Persona.NEW);
        assertThat(scanAs(id, CounterTestScanService.Persona.NEW)).isEqualTo(fresh);           // 押し直し（応答が届かなかった）
        var back = scanAs(id, CounterTestScanService.Persona.RETURNING);
        assertThat(back.intakeId()).isNotEqualTo(fresh.intakeId());                              // 選び直し
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?", Long.class, id)).isEqualTo(back.intakeId());
        assertThat(ocrOf(back).path("name").asText()).isEqualTo("最近 二郎");
        assertThat(CounterTestScanService.Persona.of(null)).isEqualTo(CounterTestScanService.Persona.NEW);
        assertThat(CounterTestScanService.Persona.of("bogus")).isEqualTo(CounterTestScanService.Persona.NEW);
    }

    @Test void aLiveSessionIsRefusedBecauseTheServerReadsTestModeNotTheClient() {
        UUID id = session(false, "PROFILE", "STANDARD", LocalDateTime.now().plusHours(1), device);
        assertThatThrownBy(() -> scan(id)).isInstanceOf(RuntimeException.class);
        assertThat(intakes()).isZero();
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?", Long.class, id)).isNull();
    }

    @Test void anotherDevicesSessionIsRefused() {
        UUID other = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'別端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当')",
                other, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "1".repeat(32), LocalDateTime.now());
        UUID id = session(true, "PROFILE", "STANDARD", LocalDateTime.now().plusHours(1), other);
        assertThatThrownBy(() -> scan(id)).isInstanceOf(ResourceNotFoundException.class);
        assertThat(intakes()).isZero();
    }

    @Test void onlyTheProfileStepOfAStandardUnexpiredVisitWithoutAScanIsAccepted() {
        // 端末ごとに生きた受付は 1 つなので、1 件ずつ作っては閉じる
        record Case(String step, String mode, long minutes) {}
        for (var bad : java.util.List.of(new Case("SIGNATURE", "STANDARD", 60), new Case("PROFILE", "CORPORATE_QUICK", 60), new Case("PROFILE", "STANDARD", -1))) {
            jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE device_id=?", device);
            UUID id = session(true, bad.step(), bad.mode(), LocalDateTime.now().plusMinutes(bad.minutes()), device);
            assertThatThrownBy(() -> scan(id)).isInstanceOf(RuntimeException.class);
        }
        assertThat(intakes()).isZero();
    }

    @Test void aSessionThatAlreadyHasAScanIsNotOverwritten() {
        UUID id = live();
        var first = scan(id);
        // 応答が端末へ届かずに押し直した回（Codex #879）: 同じ合成の預かりを返し、2 件目は作らない
        assertThat(scan(id)).isEqualTo(first);
        assertThat(intakes()).isEqualTo(1L);
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?", Long.class, id)).isEqualTo(first.intakeId());
    }

    @Test void aRealScanAlreadyAttachedIsNeverReplacedByTheFake() {
        UUID id = live();
        Long real = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, image_bytes, source, ocr_status, ocr_json, created_at, is_test) "
                + "VALUES ('1847','FRONT','image/jpeg',3,?,decode('000102','hex'),'COUNTER','DONE','{\"isReadable\":true}',?,TRUE) RETURNING id",
                Long.class, "r".repeat(64), LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?", real, id);
        assertThatThrownBy(() -> scan(id)).isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,
                e -> assertThat(e.code()).isEqualTo("TEST_SCAN_ALREADY_SCANNED"));   // 本物を読んだ受付は合成で置き換えない
        assertThat(intakes()).isEqualTo(1L);
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?", Long.class, id)).isEqualTo(real);
    }

    @Test void anOcrResultThatIsNotJsonIsRefusedNotA500() {   // A 審査 #879: ocr_json は TEXT。::jsonb だと JSON でない文字列で落ちた
        UUID id = live();
        Long real = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, image_bytes, source, ocr_status, ocr_json, created_at, is_test) "
                + "VALUES ('1847','FRONT','image/jpeg',3,?,decode('000102','hex'),'COUNTER','FAILED','not json',?,TRUE) RETURNING id",
                Long.class, "n".repeat(64), LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?", real, id);
        assertThatThrownBy(() -> scan(id)).isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,
                e -> assertThat(e.code()).isEqualTo("TEST_SCAN_ALREADY_SCANNED"));
        assertThat(intakes()).isEqualTo(1L);
    }

    @Test void aRealScanPathStillMarksNothingAsSyntheticAndTheFakeNeverTouchesACustomer() {
        UUID id = live();
        scan(id);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers", Long.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents", Long.class)).isZero();
    }

    @Test void returningLeavesTheTestCustomerAndTheirFrontUntouched() {
        long c = testCustomerWithFront(true, "1847", "車番 一致", "1980-05-06", "INDIVIDUAL");
        String before = jdbc.queryForObject("SELECT row_to_json(x)::text FROM (SELECT * FROM customers WHERE id=?) x", String.class, c);
        scanAs(live(), CounterTestScanService.Persona.RETURNING);
        assertThat(jdbc.queryForObject("SELECT row_to_json(x)::text FROM (SELECT * FROM customers WHERE id=?) x", String.class, c)).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents", Long.class)).isEqualTo(1L);
    }
}
