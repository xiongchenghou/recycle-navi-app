package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import java.time.LocalDateTime;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

/** 独立合成 PG15。旧署名を本次へコピーせず、顧客・取引・申告の帰属を実 SQL で確かめる。 */
@Testcontainers(disabledWithoutDocker=true)
class CounterManualDeclarationIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final ObjectMapper JSON=new ObjectMapper();
    static final CurrentActor OWNER=new CurrentActor(1L,null,"合成担当者","OPERATOR",Set.of());
    UUID device,current,history;
    long customer;
    CounterManualDeclarationService manual;
    CounterSessionService sessions;
    @BeforeAll static void migrate() {
        var ds=new SimpleDriverDataSource(new org.postgresql.Driver(),PG.getJdbcUrl(),PG.getUsername(),PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();jdbc=new JdbcTemplate(ds);
    }
    @BeforeEach void setup() throws Exception {
        jdbc.execute("TRUNCATE counter_devices,customers,slips,counter_sessions CASCADE");
        sessions=new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
        manual=new CounterManualDeclarationService(jdbc,sessions);device=UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成受付','PRIMARY',?,?,?,'ACTIVE',?,'合成管理者')",device,"s".repeat(32),"h".repeat(64),"0".repeat(64),LocalDateTime.now());
        customer=jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind) VALUES ('手填 太郎','8801','INDIVIDUAL') RETURNING id",Long.class);
        history=reception("IN_PROGRESS");
        jdbc.update("UPDATE counter_sessions SET display_json='{}',submitted_json=?,signed_at=?,collected_at=?,consent_agreed_version='test-v1',consent_agreed_at=? WHERE id=?",
                "{\"declared\":{\"name\":\"手填 太郎\",\"address\":\"申告住所三丁目\",\"phone\":\"000-0000-0088\",\"age\":\"36\",\"registrationKind\":\"INDIVIDUAL\"}}",LocalDateTime.now(),LocalDateTime.now(),LocalDateTime.now(),history);
        new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(history,device,Base64.getEncoder().encodeToString(new byte[]{(byte)137,80,78,71,13,10,26,10,1}),"[[1,2,3]]",10,10,3,1,500,false,"TOUCH",1000L,null,"test-v1"));
        long slip=jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,created_at) VALUES (987654,CURRENT_DATE,?,'手填 太郎','8801','合成担当者',10,1000,91,'PURCHASE','SAVED','CASH',?) RETURNING id",Long.class,customer,LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET slip_id=?,status='COMPLETED',submitted_at=CURRENT_TIMESTAMP WHERE id=?",slip,history);
        current=reception("IN_PROGRESS");
    }
    UUID reception(String status) {
        UUID id=UUID.randomUUID();var now=LocalDateTime.now();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,customer_id,step,status,display_json,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当者','tab-1','9902',?,'PROFILE',?,'{}',?,?,?)",id,device,customer,status,now,now,now.plusHours(2));return id;
    }
    @Test void readsOnlySignedCollectedAttachedManualProfileForTheExplicitPcCustomer() {
        var found=manual.history(current,customer,OWNER).orElseThrow();
        assertThat(found.sourceSessionId()).isEqualTo(history);
        assertThat(found.declared().path("address").asText()).isEqualTo("申告住所三丁目");
        assertThat(found.declared().path("phone").asText()).isEqualTo("000-0000-0088");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,current)).isZero();
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"cancelled","test","unsigned","uncollected","no-consent","unattached","void","wrong-customer","fake-document","broken-json","missing-address"})
    void excludesUntrustworthyManualHistory(String shape) {
        switch(shape) {
            case "cancelled" -> jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?",history);
            case "test" -> jdbc.update("UPDATE counter_sessions SET test_mode=TRUE WHERE id=?",history);
            case "unsigned" -> jdbc.update("DELETE FROM counter_signatures WHERE session_id=?",history);
            case "uncollected" -> jdbc.update("UPDATE counter_sessions SET status='EXPIRED',collected_at=NULL WHERE id=?",history);
            case "no-consent" -> jdbc.update("UPDATE counter_sessions SET consent_agreed_at=NULL,consent_agreed_version=NULL WHERE id=?",history);
            case "unattached" -> jdbc.update("UPDATE counter_sessions SET slip_id=NULL WHERE id=?",history);
            case "void" -> jdbc.update("UPDATE slips SET status='VOID' WHERE id=(SELECT slip_id FROM counter_sessions WHERE id=?)",history);
            case "wrong-customer" -> jdbc.update("UPDATE slips SET customer_id=NULL WHERE id=(SELECT slip_id FROM counter_sessions WHERE id=?)",history);
            case "fake-document" -> jdbc.update("UPDATE counter_sessions SET submitted_json=? WHERE id=?","{\"idDocument\":{},\"declared\":{\"name\":\"別人\",\"address\":\"違う住所\",\"phone\":\"000-0000-0011\"}}",history);
            case "broken-json" -> jdbc.update("UPDATE counter_sessions SET submitted_json='not-json' WHERE id=?",history);
            case "missing-address" -> jdbc.update("UPDATE counter_sessions SET submitted_json=? WHERE id=?","{\"declared\":{\"name\":\"別人\",\"phone\":\"000-0000-0011\"}}",history);
        }
        assertThat(manual.history(current,customer,OWNER)).isEmpty();
    }
    @Test void explicitlyReusesTheSameCustomerDeclarationButNeverTheOldSignatureOrVehicle() throws Exception {
        manual.reuse(current,customer,history,OWNER);
        var row=jdbc.queryForMap("SELECT * FROM counter_sessions WHERE id=?",current);
        assertThat(row.get("intake_id")).isNull();assertThat(row.get("identity_resolution")).isNull();
        assertThat(row.get("signed_at")).isNull();assertThat(row.get("consent_agreed_at")).isNull();
        assertThat(row.get("plate_no")).isEqualTo("9902");
        var submitted=JSON.readTree(row.get("submitted_json").toString());
        assertThat(submitted.path("declared").path("address").asText()).isEqualTo("申告住所三丁目");
        assertThat(submitted.path("declarationSource").path("sessionId").asText()).isEqualTo(history.toString());
        assertThat(submitted.has("idDocument")).isFalse();assertThat(submitted.has("identityConfirmed")).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,current)).isZero();
        manual.reuse(current,customer,history,OWNER);
        assertThat(jdbc.queryForMap("SELECT * FROM counter_sessions WHERE id=?",current)).isEqualTo(row);
    }
    @Test void refusesWrongOperatorCustomerOrSourceAndSignedCurrentVisit() {
        assertThatThrownBy(()->manual.history(current,customer,new CurrentActor(2L,null,"別担当者","OPERATOR",Set.of()))).isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        assertThatThrownBy(()->manual.history(current,customer+100,OWNER)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(()->manual.reuse(current,customer,UUID.randomUUID(),OWNER)).isInstanceOf(com.scrapmetalrecycling.config.ResourceNotFoundException.class);
        jdbc.update("UPDATE counter_sessions SET signed_at=? WHERE id=?",LocalDateTime.now(),current);
        assertThatThrownBy(()->manual.reuse(current,customer,history,OWNER)).isInstanceOf(IllegalStateException.class);
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"expired","test","sale","quick","corporate","merged"})
    void refusesIneligibleCurrentReception(String shape) {
        switch(shape) {
            case "expired" -> jdbc.update("UPDATE counter_sessions SET expires_at=CURRENT_TIMESTAMP-INTERVAL '1 day' WHERE id=?",current);
            case "test" -> jdbc.update("UPDATE counter_sessions SET test_mode=TRUE WHERE id=?",current);
            case "sale" -> jdbc.update("UPDATE counter_sessions SET display_json='{\"mode\":\"SALE\"}' WHERE id=?",current);
            case "quick" -> jdbc.update("UPDATE counter_sessions SET reception_mode='CORPORATE_QUICK' WHERE id=?",current);
            case "corporate" -> jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?",customer);
            case "merged" -> {
                long other=jdbc.queryForObject("INSERT INTO customers(name,plate_no) VALUES ('別の合成客','8822') RETURNING id",Long.class);
                jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?",other,customer);
            }
        }
        assertThatThrownBy(()->manual.reuse(current,customer,history,OWNER)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,current)).isNull();
    }
    @Test void wakesTheTabletAfterExplicitReuse() {
        var notifications=new java.util.concurrent.atomic.AtomicInteger();
        sessions.addWaiter(notifications::incrementAndGet);
        manual.reuse(current,customer,history,OWNER);
        assertThat(notifications.get()).isEqualTo(1);
    }
    @Test void rejectsAnAutosaveFromBeforePcReuseWithoutChangingTheRestoredProfileOrSignature() {
        manual.reuse(current,customer,history,OWNER);
        String restored=jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,current);
        assertThatThrownBy(()->sessions.saveDeclared(current,device,"{\"declared\":{\"name\":\"古い値\",\"address\":\"旧住所\",\"phone\":\"000-0000-0011\"}}"))
                .isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,current)).isEqualTo(restored);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,current)).isZero();
    }
    @Test void rejectsEmptyRestorationAutosaveInsteadOfErasingAnExistingFirstManualDeclaration() {
        jdbc.update("UPDATE counter_sessions SET display_json='{\"idExitRoute\":\"CUSTOMER_INPUT\"}',submitted_json=? WHERE id=?",
                "{\"declared\":{\"name\":\"保存済みの手入力\",\"address\":\"保存済み住所\",\"phone\":\"000-0000-0088\"}}",current);
        String restored=jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,current);
        assertThatThrownBy(()->sessions.saveDeclared(current,device,"{\"declared\":{}}"))
                .isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,current)).isEqualTo(restored);
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"no-source","old-source"})
    void aDelayedSignatureCannotConsentToTheNewPcReusedDeclaration(String shape) {
        jdbc.update("UPDATE counter_sessions SET step='SIGNATURE' WHERE id=?",current);
        manual.reuse(current,customer,history,OWNER);
        String stored=jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,current);
        String oldDisplay="old-source".equals(shape)?"{\"manualSourceSessionId\":\""+UUID.randomUUID()+"\"}":"{}";
        assertThatThrownBy(()->new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(current,device,
                Base64.getEncoder().encodeToString(new byte[]{(byte)137,80,78,71,13,10,26,10,2}),
                "[[4,5,6]]",10,10,3,1,500,false,"TOUCH",1000L,oldDisplay,"test-v1"))).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,current)).isZero();
        var row=jdbc.queryForMap("SELECT submitted_json,consent_agreed_at,signed_at FROM counter_sessions WHERE id=?",current);
        assertThat(row.get("submitted_json")).isEqualTo(stored);
        assertThat(row.get("consent_agreed_at")).isNull();assertThat(row.get("signed_at")).isNull();
    }
    @Test void refusesTheWrongReuseSourceAndAcceptsCurrentEditsOnlyWithAFreshSignature() throws Exception {
        manual.reuse(current,customer,history,OWNER);
        String before=jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,current);
        String wrong=JSON.createObjectNode().put("manualSourceSessionId",UUID.randomUUID().toString())
                .set("declared",JSON.createObjectNode().put("name","遅れた別來源")).toString();
        assertThatThrownBy(()->sessions.saveDeclared(current,device,wrong)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,current)).isEqualTo(before);
        String valid=JSON.createObjectNode().put("manualSourceSessionId",history.toString())
                .set("declared",JSON.createObjectNode().put("name","手填 太郎").put("address","今回の申告住所").put("phone","000-0000-0044")).toString();
        sessions.saveDeclared(current,device,valid);
        sessions.markStep(current,device,"SIGNATURE",valid);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,current)).isZero();
        new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(current,device,
                Base64.getEncoder().encodeToString(new byte[]{(byte)137,80,78,71,13,10,26,10,2}),
                "[[4,5,6]]",10,10,3,1,500,false,"TOUCH",1000L,
                jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,current),"test-v1"));
        sessions.markStep(current,device,"DETAILS",valid);
        var row=jdbc.queryForMap("SELECT submitted_json,intake_id FROM counter_sessions WHERE id=?",current);
        var stored=JSON.readTree(row.get("submitted_json").toString());
        assertThat(stored.path("declared").path("address").asText()).isEqualTo("今回の申告住所");
        assertThat(stored.path("declarationSource").path("sessionId").asText()).isEqualTo(history.toString());
        assertThat(stored.has("manualSourceSessionId")).isFalse();assertThat(row.get("intake_id")).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,current)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,history)).isEqualTo(1);
    }
    @Test void preservesManualSourceAcrossDisplayUpdatesAndRejectsFabricatedDocumentConfirmation() throws Exception {
        manual.reuse(current,customer,history,OWNER);
        var sessions=new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
        sessions.updateDisplay(current,"{\"name\":\"手填 太郎\",\"manualSourceSessionId\":\"forged\"}");
        sessions.saveDeclared(current,device,"{\"manualSourceSessionId\":\""+history+"\",\"identityConfirmed\":true,\"idDocument\":{},\"declarationSource\":{\"kind\":\"DOCUMENT\"},\"declared\":{\"address\":\"今回訂正した住所\"}}");
        var row=jdbc.queryForMap("SELECT display_json,submitted_json FROM counter_sessions WHERE id=?",current);
        var display=JSON.readTree(row.get("display_json").toString());var submitted=JSON.readTree(row.get("submitted_json").toString());
        assertThat(display.path("manualSourceSessionId").asText()).isEqualTo(history.toString());
        assertThat(display.path("idExitRoute").asText()).isEqualTo("CUSTOMER_INPUT");
        assertThat(submitted.path("declarationSource").path("kind").asText()).isEqualTo("MANUAL_REUSED");
        assertThat(submitted.has("idDocument")).isFalse();assertThat(submitted.has("identityConfirmed")).isFalse();
        assertThat(submitted.path("declared").path("address").asText()).isEqualTo("今回訂正した住所");
    }

}
