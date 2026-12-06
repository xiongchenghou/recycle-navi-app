package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterPartyRegistrationService;
import com.scrapmetalrecycling.util.CounterDocumentMatch.Probe;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;

/** Synthetic, real PostgreSQL evidence for read-only recovery of a previously collected phone. */
@Testcontainers(disabledWithoutDocker = true)
class CounterHistoricalPhoneIntegrationTest {
    @Container static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("historical_phone_test").withUsername("test").withPassword("test");
    static JdbcTemplate jdbc;
    static final ObjectMapper JSON = new ObjectMapper();
    static final LocalDate BIRTH = LocalDate.of(1990, 1, 2);
    static final String NAME = "合成再来 太郎", ADDRESS = "合成県一丁目", PHONE = "000-0000-0031";
    static final String NUMBER = "123456789012", TYPE = "DRIVERS_LICENSE";
    CounterIdentityService service;
    long customer, intake;
    UUID session;
    @BeforeAll static void migrate() {
        var source = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }
    @BeforeEach void setup() throws Exception {
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM customers");
        jdbc.update("DELETE FROM counter_signatures");
        service = new CounterIdentityService(jdbc);
        customer = customer();
        UUID device = UUID.randomUUID(); session = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成','PRIMARY',?,?,?,'ACTIVE',?,'合成')", device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
        // Intake index fields deliberately empty: history can retain identity material only in ocr_json.
        intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,attached_customer_id,attached_at,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,?,?,?) RETURNING id", Long.class, "0".repeat(64), new byte[]{1}, ocr(NUMBER, BIRTH), customer, now, now);
        String declared = JSON.writeValueAsString(Map.of("declared", Map.of("party", "INDIVIDUAL", "name", NAME, "phone", PHONE)));
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,customer_id,intake_id,step,status,submitted_json,identity_resolution,created_at,updated_at,expires_at) VALUES (?,?,1,'合成',?,?,?,'SIGNATURE','IN_PROGRESS',?,?,?, ?,?)", session, device, "tab-" + session, customer, intake, declared, "{\"outcome\":\"ONE\",\"customerId\":" + customer + "}", now, now, now.plusHours(2));
        String png = java.util.Base64.getEncoder().encodeToString(new byte[]{(byte)137,80,78,71,13,10,26,10,1});
        new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(session, device, png, "[[1,2,3]]", 10,10,3,1,500,false,"TOUCH",1000L,null,"test-v1"));
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED',submitted_at=?,signed_at=?,collected_at=? WHERE id=?", now, now, now, session);
    }
    String ocr(String number, LocalDate birth) throws Exception {return JSON.writeValueAsString(Map.of("name", NAME,"address",ADDRESS,"birthDate",birth.toString(),"docNo",number,"docType",TYPE));}
    long customer() {
        long id = jdbc.queryForObject("INSERT INTO customers(region,plate_no,name,created_at,updated_at) VALUES ('合成','1234',?,?,?) RETURNING id", Long.class, NAME, LocalDateTime.now(), LocalDateTime.now());
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,'FRONT','image/png',1,?,?,'COUNTER',?,?,?,?,?,?)", id, "0".repeat(64), new byte[]{1}, NAME, ADDRESS, BIRTH, NUMBER, TYPE, LocalDateTime.now());
        return id;
    }
    Probe probe(String number, String name, String address, LocalDate birth) {return new Probe(List.of(name), birth, address, number, TYPE);}
    String phone(Probe p) {return service.returningProfile(p, null, null, false).map(CounterIdentityService.ReturningProfile::phone).orElse(null);}
    Probe same() {return probe(NUMBER, NAME, ADDRESS, BIRTH);}
    @Test void recoversPhoneFromClosedCollectedSessionWithoutWritingMaster() throws Exception {
        assertThat(phone(same())).isEqualTo(PHONE);
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?", String.class, customer)).isNull();
        // A genuinely new session exposes the fallback through both iPad read and party selection.
        UUID device = jdbc.queryForObject("SELECT device_id FROM counter_sessions WHERE id=?", UUID.class, session);
        UUID next = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        long nextIntake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,?) RETURNING id",
                Long.class, "0".repeat(64), new byte[]{1}, ocr(NUMBER, BIRTH), now);
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,intake_id,step,status,display_json,created_at,updated_at,expires_at) VALUES (?,?,1,'合成',?,'1234',?,'PROFILE','IN_PROGRESS','{}',?,?,?)",
                next, device, "tab-" + next, nextIntake, now, now, now.plusHours(2));
        var sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, service), 10, 40);
        assertThat(sessions.readingFor(next, device).returning().phone()).isEqualTo(PHONE);
        var registration = new CounterPartyRegistrationService(jdbc);
        assertThat(registration.select(next, device, new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null))
                .selection().path("returningPerson").path("phone").asText()).isEqualTo(PHONE);
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?", String.class, customer)).isNull();
    }
    /** OCR 平板 v3.2 T2a（A 事前審査 10-10 ①(a)）: 電話を「とばした」新しい来店は、前回の電話を消す源にならない */
    @Test void aLaterVisitThatSkippedThePhoneDoesNotHideThePhoneFromTheEarlierVisit() throws Exception {
        UUID device = jdbc.queryForObject("SELECT device_id FROM counter_sessions WHERE id=?", UUID.class, session);
        UUID later = UUID.randomUUID();
        LocalDateTime then = LocalDateTime.now().plusMinutes(5);
        long laterIntake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,attached_customer_id,attached_at,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,?,?,?) RETURNING id",
                Long.class, "2".repeat(64), new byte[]{1}, ocr(NUMBER, BIRTH), customer, then, then);
        String skipped = JSON.writeValueAsString(Map.of("declared", Map.of("party", "INDIVIDUAL", "name", NAME, "phone", "",
                "skipped", Map.of("phone", "2026-10-10T15:00:00+09:00"))));
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,customer_id,intake_id,step,status,submitted_json,identity_resolution,created_at,updated_at,expires_at) VALUES (?,?,1,'合成',?,?,?,'SIGNATURE','IN_PROGRESS',?,?,?,?,?)",
                later, device, "tab-" + later, customer, laterIntake, skipped, "{\"outcome\":\"ONE\",\"customerId\":" + customer + "}", then, then, then.plusHours(2));
        String png = java.util.Base64.getEncoder().encodeToString(new byte[]{(byte)137,80,78,71,13,10,26,10,1});
        new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(later, device, png, "[[1,2,3]]", 10,10,3,1,500,false,"TOUCH",1000L,null,"test-v1"));
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED',submitted_at=?,signed_at=?,collected_at=? WHERE id=?", then, then, then, later);
        assertThat(phone(same())).isEqualTo(PHONE);
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?", String.class, customer)).isNull();
    }
    /** v3.2 T2b②: 前回住所をとばし今もどこにも無い客には、平板へ「強く頼む」印だけを渡す（住所そのものは渡さない） */
    @Test void theTabletReadingCarriesTheFirmAddressReminderOnlyAsAFlag() throws Exception {
        jdbc.update("UPDATE customer_id_documents SET id_address=NULL WHERE customer_id=?", customer);
        jdbc.update("UPDATE counter_sessions SET submitted_json=? WHERE id=?",
                JSON.writeValueAsString(Map.of("declared", Map.of("party", "INDIVIDUAL", "name", NAME, "phone", PHONE, "address", "",
                        "skipped", Map.of("address", "2026-10-10T16:30:00+09:00")))), session);
        UUID device = jdbc.queryForObject("SELECT device_id FROM counter_sessions WHERE id=?", UUID.class, session);
        UUID next = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        long nextIntake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,?) RETURNING id",
                Long.class, "0".repeat(64), new byte[]{1}, ocr(NUMBER, BIRTH), now);
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,intake_id,step,status,display_json,created_at,updated_at,expires_at) VALUES (?,?,1,'合成',?,'1234',?,'PROFILE','IN_PROGRESS','{}',?,?,?)",
                next, device, "tab-" + next, nextIntake, now, now, now.plusHours(2));
        var sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, service), 10, 40);
        var returning = sessions.readingFor(next, device).returning();
        assertThat(returning.addressSkippedLastTime()).isTrue();
        assertThat(returning.addressOnFile()).isFalse();
        jdbc.update("UPDATE customers SET address='合成県一丁目' WHERE id=?", customer);
        var again = sessions.readingFor(next, device).returning();
        assertThat(again.addressSkippedLastTime()).isFalse();
        assertThat(again.addressOnFile()).isTrue();
    }
    @Test void masterPhoneWinsAndPcSelectedOtherCustomerBlocksRecovery() {
        jdbc.update("UPDATE customers SET phone='000-0000-0099' WHERE id=?", customer);
        assertThat(phone(same())).isEqualTo("000-0000-0099");
        assertThat(service.returningProfile(same(), customer + 999, null, false)).isEmpty();
    }
    @Test void missingNumbersRequireExactFullNameAndDocumentAddress() {
        jdbc.update("UPDATE customer_id_documents SET doc_no=NULL WHERE customer_id=?", customer);
        assertThat(phone(probe("", NAME, ADDRESS, BIRTH))).isEqualTo(PHONE);
        assertThat(phone(probe("", "合成再来", ADDRESS, BIRTH))).isNull();
        assertThat(phone(probe("", NAME, "合成県一丁目二番地", BIRTH))).isNull();
    }
    @Test void currentDifferentCardOrBirthdayNeverReceivesHistory() {
        assertThat(phone(probe("999999999992", NAME, ADDRESS, BIRTH))).isNull();
        assertThat(phone(probe(NUMBER, NAME, ADDRESS, BIRTH.plusDays(1)))).isNull();
    }
    @Test void historicalContradictoryCardAndBirthAreRejected() throws Exception {
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?", ocr("999999999992", BIRTH), intake);
        assertThat(phone(same())).isNull();
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?", ocr(NUMBER, BIRTH.plusDays(1)), intake);
        assertThat(phone(same())).isNull();
    }
    @Test void ambiguousDocumentAndDifferentCustomerSharingPlateDoNotRecover() {
        long other = customer();
        assertThat(service.returningProfile(same(), null, null, false)).isEmpty();
        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=?", other);
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?", other, session);
        assertThat(phone(same())).isNull();
    }
    @ParameterizedTest @ValueSource(strings={"cancelled","uncollected","unsigned","missingSignature","sessionTest","customerTest","documentTest","intakeTest","notAttached","unfinishedOcr","back","ambiguous","corporate","brokenPayload"})
    void rejectsUntrustedHistory(String condition) {
        switch (condition) {
            case "cancelled" -> jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);
            case "uncollected" -> jdbc.update("UPDATE counter_sessions SET collected_at=NULL WHERE id=?", session);
            case "unsigned" -> jdbc.update("UPDATE counter_sessions SET signed_at=NULL WHERE id=?", session);
            case "missingSignature" -> jdbc.update("DELETE FROM counter_signatures WHERE session_id=?", session);
            case "sessionTest" -> jdbc.update("UPDATE counter_sessions SET test_mode=true WHERE id=?", session);
            case "customerTest" -> jdbc.update("UPDATE customers SET is_test=true WHERE id=?", customer);
            case "documentTest" -> jdbc.update("UPDATE customer_id_documents SET is_test=true WHERE customer_id=?", customer);
            case "intakeTest" -> jdbc.update("UPDATE customer_id_document_intake SET is_test=true WHERE id=?", intake);
            case "notAttached" -> jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=NULL,attached_at=NULL WHERE id=?", intake);
            case "unfinishedOcr" -> jdbc.update("UPDATE customer_id_document_intake SET ocr_status='PENDING' WHERE id=?", intake);
            case "back" -> jdbc.update("UPDATE customer_id_document_intake SET side='BACK' WHERE id=?", intake);
            case "ambiguous" -> jdbc.update("UPDATE counter_sessions SET identity_resolution='{\"outcome\":\"AMBIGUOUS\"}' WHERE id=?", session);
            case "corporate" -> jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?", customer);
            case "brokenPayload" -> jdbc.update("UPDATE counter_sessions SET submitted_json='{' WHERE id=?", session);
            default -> throw new AssertionError(condition);
        }
        assertThat(phone(same())).isNull();
    }
    @Test void attachedAndPlateAssistDoNotReceiveHistoricalFallback() {
        assertThat(service.attachedProfile(same(), customer, null, false).orElseThrow().phone()).isNull();
        assertThat(service.plateAssistProfile(same(), "1234")).isEmpty();
    }
}
