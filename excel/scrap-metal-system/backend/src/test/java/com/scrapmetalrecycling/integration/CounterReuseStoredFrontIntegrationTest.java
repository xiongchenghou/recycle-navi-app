package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterStoredFrontDocumentService;
import com.scrapmetalrecycling.dto.CurrentActor;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.Set;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 大王 2026-09-29: 証件の写し（表）が既に在る個人の老客は、受付で読み直させない。
 * PC が客を決めて渡した後、操作員が今回の同人確認を明示すると、その写しが今回の預かりとして複製され、
 * iPad は既存の復帰経路で確認頁から始まる。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("老客は前回の写しを再利用して読み取りを省く（実 DB）")
class CounterReuseStoredFrontIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("reuse_front_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID deviceId;
    private UUID shiftId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM counter_signatures");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM counter_shifts");
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM customer_id_documents");
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by, last_seen_at) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者', ?)",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32),
                LocalDateTime.now(), LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")));
        shiftId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts (id, mode, code, opened_by, opened_by_operator_id, opened_at) "
                + "VALUES (?, 'LIVE', '123456', '架空 管理者', 1, ?)", shiftId, LocalDateTime.now());
        jdbc.update("UPDATE counter_devices SET shift_id = ? WHERE id = ?", shiftId, deviceId);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    private long customer(String kind) {
        LocalDateTime now = LocalDateTime.now();
        return jdbc.queryForObject("INSERT INTO customers (name, customer_kind, created_at, updated_at) "
                + "VALUES ('架空 太郎', ?, ?, ?) RETURNING id", Long.class, kind, now, now);
    }

    private static byte[] fixtureImage() {
        try{
            var out=new ByteArrayOutputStream();
            ImageIO.write(new BufferedImage(20,12,BufferedImage.TYPE_INT_RGB),"png",out);
            return out.toByteArray();
        } catch(Exception ex){throw new IllegalStateException(ex);}
    }
    private static String fixtureDigest(byte[] image) {
        try{return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(image));}
        catch(Exception ex){throw new IllegalStateException(ex);}
    }
    private void storedFront(long customerId,String ocrStatus,boolean test) {
        byte[] image=fixtureImage();
        jdbc.update("INSERT INTO customer_id_documents(expires_on,customer_id,side,doc_type,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,"
                +"id_name,id_address,id_birth_date,created_at,is_test,ocr_extracted_at,ocr_reviewed_at,ocr_reviewed_by) "
                +"VALUES (CURRENT_DATE + 3650,?,'FRONT','DRIVERS_LICENSE','image/png',?,?,?,'COUNTER',?,?,'架空 太郎','架空県一丁目',DATE '1980-01-02',?,?,?,?,'合成审核')",
                customerId,image.length,fixtureDigest(image),image,ocrStatus,
                "{\"name\":\"架空 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1980-01-02\"}",
                LocalDateTime.of(2026,1,10,9,0),test,LocalDateTime.of(2026,1,10,9,1),LocalDateTime.of(2026,1,10,9,2));
    }
    private UUID explicitlyAdopt(long customerId,String display) {
        UUID session=request(customerId,display);
        assertThat(intakeOf(session)).as("no current-person confirmation at dispatch").isNull();
        var actor=new CurrentActor(1L,"synthetic","架空 操作員","OPERATOR",Set.of());
        var stored=new CounterStoredFrontDocumentService(jdbc,sessions);
        var q=stored.qualification(session,"tab-1",actor);
        assertThat(q.path("eligible").asBoolean()).isTrue();
        new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource())).executeWithoutResult(s->
                stored.adopt(session,new CounterStoredFrontDocumentService.Adoption("tab-1",deviceId,customerId,
                        q.path("accountSelectionVersion").asText(),q.path("vehicleVersion").asText(),q.path("sourceDocumentId").asLong(),
                        q.path("sourceVersion").asText(),true,q.path("testMode").asBoolean(),null),actor));
        return session;
    }

    private UUID request(Long customerId, String displayJson) {
        return sessions.request(deviceId, 1L, "架空 操作員", "tab-1", "8888", customerId, null, displayJson, "v1.5");
    }

    private Long intakeOf(UUID session) {
        return jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id = ?", Long.class, session);
    }

    @Test
    @DisplayName("🔴 表の写しが在る個人の老客: 預かりが複製され、OCR 済み・同じ客へ attached・再利用の印付き")
    void storedFrontIsReused() {
        long c = customer("INDIVIDUAL");
        storedFront(c, "DONE", false);
        UUID session = explicitlyAdopt(c, "{}");

        Long intake = intakeOf(session);
        assertThat(intake).isNotNull();
        Map<String, Object> row = jdbc.queryForMap("SELECT ocr_status, ocr_json, attached_customer_id, attached_by_name, "
                + "side, source, id_birth_date FROM customer_id_document_intake WHERE id = ?", intake);
        assertThat(row.get("ocr_status")).isEqualTo("DONE");
        assertThat(row.get("ocr_json").toString()).contains("架空 太郎");
        assertThat(((Number) row.get("attached_customer_id")).longValue()).isEqualTo(c);
        assertThat(row.get("attached_by_name")).isEqualTo(CounterSessionService.REUSED_FRONT_MARK);
        assertThat(row.get("side")).isEqualTo("FRONT");
        // 保存済みの写しは触らない（日付を今日へ書き換えない）
        assertThat(jdbc.queryForObject("SELECT created_at FROM customer_id_documents WHERE customer_id = ?",
                LocalDateTime.class, c)).isEqualTo(LocalDateTime.of(2026, 1, 10, 9, 0));
    }

    @Test
    @DisplayName("🔴 #835 後も: 写しの在る老客は 1 万円未満・銅なしの便でも読ませず確認頁へ（RULINGS 第 2 条「扫过→不扫」）")
    void storedFrontStillSkipsTheScanForASmallVisitAfter835() {
        long c = customer("INDIVIDUAL");
        storedFront(c, "DONE", false);
        long iron = jdbc.queryForObject("INSERT INTO products(name,category,unit_price) VALUES ('合成鉄835','鉄類',100) "
                + "ON CONFLICT(name) DO UPDATE SET category=EXCLUDED.category RETURNING id", Long.class);
        UUID session = explicitlyAdopt(c, "{}");
        sessions.updateDisplay(session, "{}", java.util.List.of(new com.scrapmetalrecycling.service.CounterQuickVisitService.AssessmentLine(iron, 5_850L)));

        assertThat(sessions.claimPending(deviceId)).isPresent();   // 平板が受け取る
        // 預かり（写しの複製・OCR 済み）が在るので登録の頁が開く ＝ 平板は読み取りを出さずに確認頁から（形式の選択はその頁で）
        org.assertj.core.api.Assertions.assertThatCode(() ->
                new com.scrapmetalrecycling.service.CounterPartyRegistrationService(jdbc).state(session, deviceId)).doesNotThrowAnyException();
        assertThat(jdbc.queryForObject("SELECT i.ocr_status FROM counter_sessions s JOIN customer_id_document_intake i ON i.id=s.intake_id WHERE s.id=?",
                String.class, session)).isEqualTo("DONE");
        // 確認頁は厳しい側（電話が無ければ補う）
        assertThat(sessions.find(session).orElseThrow().identityCheck()).isEqualTo("FULL");
    }

    @Test
    @DisplayName("🔴 RULINGS 第 2 条: 主档に氏名・住所が在っても写しが無ければ「扫过」ではない → 読ませる（登録の頁は開かない）")
    void nameAndAddressWithoutAStoredFrontStillScans() {
        long c = customer("INDIVIDUAL");
        jdbc.update("UPDATE customers SET address='架空県一丁目' WHERE id=?", c);
        UUID session = request(c, "{}");
        assertThat(intakeOf(session)).isNull();
        var actor = new CurrentActor(1L, "synthetic", "架空 操作員", "OPERATOR", Set.of());
        assertThat(new CounterStoredFrontDocumentService(jdbc, sessions).qualification(session, "tab-1", actor)
                .path("eligible").asBoolean()).isFalse();
        assertThat(sessions.claimPending(deviceId)).isPresent();
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                        new com.scrapmetalrecycling.service.CounterPartyRegistrationService(jdbc).state(session, deviceId))
                .hasMessageContaining("証明書を読み取ってください");
    }

    @Test
    @DisplayName("写しが無い・OCR 未了・法人・PC が客を決めていない —— どれも従来どおり読み取りから")
    void noReuseWithoutAUsableStoredFront() {
        long noDoc = customer("INDIVIDUAL");
        assertThat(intakeOf(request(noDoc, "{}"))).isNull();
        jdbc.update("DELETE FROM counter_sessions");

        long pending = customer("INDIVIDUAL");
        storedFront(pending, "PENDING", false);
        assertThat(intakeOf(request(pending, "{}"))).isNull();
        jdbc.update("DELETE FROM counter_sessions");

        long corp = customer("CORPORATE");
        storedFront(corp, "DONE", false);
        assertThat(intakeOf(request(corp, "{\"partyKind\":\"CORPORATE\"}"))).isNull();
        jdbc.update("DELETE FROM counter_sessions");

        assertThat(intakeOf(request(null, "{}"))).isNull();
    }

    @Test
    @DisplayName("テストの写しは営業の回で再利用しない")
    void testCopyIsNotReusedInLiveShift() {
        long c = customer("INDIVIDUAL");
        storedFront(c, "DONE", true);
        assertThat(intakeOf(request(c, "{}"))).isNull();
    }

    @ParameterizedTest
    @CsvSource({"LIVE,false", "TEST,false", "TEST,true"})
    @DisplayName("空の表画像は OCR 済みでも営業・テストの受付へ複製しない")
    void emptyStoredFrontIsNotReused(String shiftMode, boolean testDocument) {
        jdbc.update("UPDATE counter_shifts SET mode=? WHERE id=?", shiftMode, shiftId);
        long c = customer("INDIVIDUAL");
        storedFront(c, "DONE", testDocument);
        // Historical metadata may claim three bytes while the BYTEA itself is empty.
        jdbc.update("UPDATE customer_id_documents SET image_bytes=? WHERE customer_id=?", new byte[0], c);
        assertThat(jdbc.queryForObject("SELECT OCTET_LENGTH(image_bytes) FROM customer_id_documents WHERE customer_id=?",
                Integer.class, c)).isZero();
        String before = jdbc.queryForObject("SELECT to_jsonb(d)::text FROM customer_id_documents d WHERE customer_id=?", String.class, c);

        assertThat(intakeOf(request(c, "{}"))).isNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT to_jsonb(d)::text FROM customer_id_documents d WHERE customer_id=?", String.class, c))
                .isEqualTo(before);
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    @DisplayName("非空の営業・テストの写しはテストの回で従来どおり再利用できる")
    void nonEmptyStoredFrontIsStillReusedInTestShift(boolean testDocument) {
        jdbc.update("UPDATE counter_shifts SET mode='TEST' WHERE id=?", shiftId);
        long c = customer("INDIVIDUAL");
        storedFront(c, "DONE", testDocument);
        Long intake = intakeOf(explicitlyAdopt(c, "{}"));
        assertThat(intake).isNotNull();
        assertThat(jdbc.queryForObject("SELECT OCTET_LENGTH(image_bytes) FROM customer_id_document_intake WHERE id=?", Integer.class, intake))
                .isEqualTo(fixtureImage().length);
        assertThat(jdbc.queryForObject("SELECT is_test FROM customer_id_document_intake WHERE id=?", Boolean.class, intake)).isTrue();
    }
}
