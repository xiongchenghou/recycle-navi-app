package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

/** Real PG15, full Flyway schema, isolated synthetic data. No production access. */
@Testcontainers(disabledWithoutDocker = true)
class CounterReceptionRecoveryIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("reception_recovery").withUsername("test").withPassword("test");
    static JdbcTemplate jdbc;
    static TransactionTemplate tx;
    CounterSessionService sessions;
    UUID device, old;
    static final CurrentActor OWNER = new CurrentActor(1L,"synthetic-owner","合成担当者","OPERATOR",Set.of());
    static final CurrentActor OTHER = new CurrentActor(2L,"synthetic-other","合成別担当者","OPERATOR",Set.of());
    static final CurrentActor ADMIN = new CurrentActor(2L,"synthetic-admin","合成管理者","ADMIN",Set.of());
    static LocalDateTime now() { return LocalDateTime.now(ZoneId.of("Asia/Tokyo")).withNano(0); }
    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(),PG.getJdbcUrl(),PG.getUsername(),PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds); tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
    }
    @BeforeEach void setup() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,counter_signatures,counter_shifts CASCADE");
        sessions = new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at) VALUES (?,'合成受付','PRIMARY',?, ?,?,'ACTIVE',?,'合成管理者',?)",
                device,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-", "")+"0".repeat(32),now(),now());
        old = reception("IN_PROGRESS","closed-original-tab",1L);
    }
    UUID reception(String status,String tab,long owner) {
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,submitted_json,created_at,updated_at,expires_at) VALUES (?,?,?,'合成担当者',?,'8801','PROFILE',?,'{\"slipType\":\"SALE\",\"total\":1000}','{\"declared\":{\"phone\":\"000-0000-1111\"}}',?,?,?)",
                id,device,owner,tab,status,now(),now(),now().plusHours(2));
        return id;
    }
    LocalDateTime version(UUID id) { return jdbc.queryForObject("SELECT updated_at FROM counter_sessions WHERE id=?",LocalDateTime.class,id); }
    String status(UUID id) { return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,id); }
    void recover(UUID id,String action,CurrentActor actor) { recover(id,version(id),action,actor); }
    void recover(UUID id,LocalDateTime version,String action,CurrentActor actor) { tx.executeWithoutResult(s->sessions.recoverSession(id,device,version,action,actor)); }
    Map<String,Object> payload(UUID id) {
        return jdbc.queryForMap("SELECT pc_tab_key,customer_id,slip_id,intake_id,step,display_json,submitted_json,identity_confirmed_at,profile_confirmed_at,details_confirmed_at,signed_at,submitted_at,collected_at,consent_agreed_at,consent_agreed_version FROM counter_sessions WHERE id=?",id);
    }
    CounterSignatureService.SaveCommand signature(UUID id) {
        return new CounterSignatureService.SaveCommand(id,device,Base64.getEncoder().encodeToString(new byte[]{(byte)137,80,78,71,13,10,26,10,1}),"[[1,2,3]]",10,10,3,1,500,false,"TOUCH",1000L,"{\"total\":1000}","test-v1");
    }
    void liveShift() {
        UUID shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成管理者',1,?)",shift,now());
        jdbc.update("UPDATE counter_devices SET shift_id=? WHERE id=?",shift,device);
    }
    UUID restart(LocalDateTime snapshot,CurrentActor actor,String tab,Long customer,String display) {
        return tx.execute(s->sessions.restartSession(old,device,snapshot,actor,tab,"5687",customer,null,display,"v1.5",null));
    }
    /** 読み直しの新しい受付でも、渡した時に控えた保存済み伝票を引き継ぐ（無いと本次の来店者の署名を結べない） */
    @Test void restartKeepsTheSlipsNotedAtHandoff() throws Exception {
        liveShift();
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?","{\"transactionVisitorSavedSlips\":[4242]}",old);
        UUID next=tx.execute(s->sessions.restartSession(old,device,version(old),OWNER,"current-new-purchase","5687",null,null,"{}","v1.5",null));
        var saved=new com.fasterxml.jackson.databind.ObjectMapper().readTree(payload(next).get("display_json").toString()).path("transactionVisitorSavedSlips");
        assertThat(saved.size()).isEqualTo(1);
        assertThat(saved.get(0).asLong()).isEqualTo(4242L);
    }
    @Test void explicitEndRetainsSignedHistoryAndReturnsOnlyTrustedTerminalMetadata() {
        tx.executeWithoutResult(s->new CounterSignatureService(jdbc).save(signature(old)));
        var before=payload(old);var signed=jdbc.queryForMap("SELECT * FROM counter_signatures WHERE session_id=?",old);
        recover(old,"END",OWNER);
        assertThat(status(old)).isEqualTo("CANCELLED");assertThat(payload(old)).isEqualTo(before);
        assertThat(jdbc.queryForMap("SELECT * FROM counter_signatures WHERE session_id=?",old)).usingRecursiveComparison().isEqualTo(signed);
        assertThat(sessions.recoveryResult(old,device,null,OWNER)).isEqualTo(new CounterSessionService.RecoveryResult("CANCELLED",null,null,version(old)));
        assertThatThrownBy(()->sessions.recoveryResult(old,device,null,OTHER)).isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(()->sessions.recoveryResult(old,UUID.randomUUID(),null,ADMIN)).isInstanceOf(ResourceNotFoundException.class);
    }
    @Test void restartIsAtomicFreshOcrAndSignedHistoryNeverBecomesTheNewSignature() {
        liveShift();tx.executeWithoutResult(s->new CounterSignatureService(jdbc).save(signature(old)));
        var before=payload(old);var signed=jdbc.queryForMap("SELECT * FROM counter_signatures WHERE session_id=?",old);
        UUID next=restart(version(old),ADMIN,"current-new-sale",null,"{\"slipType\":\"SALE\",\"idExitRoute\":\"CUSTOMER_INPUT\",\"idDoc\":{\"name\":\"old\"},\"declared\":{\"phone\":\"old\"}}");
        assertThat(next).isNotEqualTo(old);assertThat(status(old)).isEqualTo("CANCELLED");assertThat(payload(old)).isEqualTo(before);
        assertThat(jdbc.queryForMap("SELECT * FROM counter_signatures WHERE session_id=?",old)).usingRecursiveComparison().isEqualTo(signed);
        var fresh=payload(next);assertThat(fresh.get("pc_tab_key")).isEqualTo("current-new-sale");assertThat(fresh.get("step")).isEqualTo("PROFILE");
        assertThat(fresh.get("intake_id")).isNull();assertThat(fresh.get("signed_at")).isNull();assertThat(fresh.get("submitted_json")).isNull();
        assertThat(fresh.get("display_json").toString()).contains("\"restartScanner\":true","\"slipType\":\"SALE\"").doesNotContain("idExitRoute","idDoc","declared");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Long.class,next)).isZero();
        var result=sessions.recoveryResult(old,device,"current-new-sale",ADMIN);
        assertThat(result.restartedSessionId()).isEqualTo(next);assertThat(result.restartedStatus()).isEqualTo("PENDING");
        assertThat(sessions.recoveryResult(old,device,"other-tab",ADMIN).restartedSessionId()).isNull();
        assertThatThrownBy(()->tx.executeWithoutResult(s->new CounterSignatureService(jdbc).save(signature(old)))).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(()->sessions.saveDeclared(old,device,"{\"declared\":{}}" )).isInstanceOf(ResourceNotFoundException.class);
    }
    /**
     * 🔴 2026-10-11（OCR 平板の厳格化・審査 P2）: 「読み直し」は新規受付と同じく PC の今の明細を添え、
     * 銅なし 1 万円未満の便は読み直した後も氏名＋署名だけ（identityCheck=NAME_SIGN）のまま。添えなければ鍵が無い＝厳しい側
     */
    @Test void aRestartedPurchaseReceptionIsJudgedFromThePcsCurrentDetails() throws Exception {
        liveShift();
        long iron=jdbc.queryForObject("INSERT INTO products(name,category,unit_price) VALUES ('合成鉄R1','鉄類',100) ON CONFLICT(name) DO UPDATE SET category=EXCLUDED.category RETURNING id",Long.class);
        var items=java.util.List.of(new CounterQuickVisitService.AssessmentLine(iron,9_999L));
        UUID next=tx.execute(s->sessions.restartSession(old,device,version(old),OWNER,"current-new-purchase","5687",null,null,
                "{\"identityCheck\":\"NAME_SIGN\",\"contactWaiver\":{\"phone\":{\"at\":\"2000-01-01T00:00\"}}}","v1.5",items));
        var display=new com.fasterxml.jackson.databind.ObjectMapper().readTree(payload(next).get("display_json").toString());
        assertThat(display.path("identityCheck").asText()).isEqualTo("FULL");   // 2026-10-14〜 銅なし 1 万円未満も厳しい側
        assertThat(display.has("contactWaiver")).isFalse();
        // 対照: 明細を添えない読み直しは鍵が無い（厳しい側）—— PC の送った値は使わない
        UUID again=tx.execute(s->sessions.restartSession(next,device,version(next),OWNER,"current-new-purchase","5687",null,null,
                "{\"identityCheck\":\"NAME_SIGN\"}","v1.5",null));
        var strict=new com.fasterxml.jackson.databind.ObjectMapper().readTree(payload(again).get("display_json").toString());
        assertThat(strict.has("identityCheck")).isFalse();
    }
    @Test void failedNewReceptionRollsBackEndAndLeavesTheOriginalCustomerIntact() {
        var before=payload(old);jdbc.update("UPDATE counter_devices SET last_seen_at=NULL WHERE id=?",device);
        assertThatThrownBy(()->restart(version(old),OWNER,"current-new-sale",null,"{}")).isInstanceOf(IllegalStateException.class);
        assertThat(status(old)).isEqualTo("IN_PROGRESS");assertThat(payload(old)).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_sessions",Long.class)).isEqualTo(1);
    }
    @Test void restartCannotEndSomeoneElsesOrAChangedOrCollectedReception() {
        liveShift();var snapshot=version(old);
        assertThatThrownBy(()->restart(snapshot,OTHER,"new-tab",null,"{}")).isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(()->restart(snapshot.minusSeconds(1),OWNER,"new-tab",null,"{}")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(()->restart(snapshot,OWNER," ",null,"{}")).isInstanceOf(IllegalArgumentException.class);
        jdbc.update("UPDATE counter_sessions SET collected_at=? WHERE id=?",now(),old);
        assertThatThrownBy(()->restart(snapshot,ADMIN,"new-tab",null,"{}")).isInstanceOf(IllegalStateException.class);
        assertThat(status(old)).isEqualTo("IN_PROGRESS");
    }
    @Test void simultaneousRestartCreatesOnlyOneNewReceptionAndAnUncertainResponseCanBeResolved() throws Exception {
        liveShift();var snapshot=version(old);var start=new CountDownLatch(1);
        try(var executor=Executors.newFixedThreadPool(2)) {
            Callable<UUID> attempt=()->{start.await();try{return restart(snapshot,OWNER,"exact-new-tab",null,"{}");}catch(IllegalStateException e){return null;}};
            var one=executor.submit(attempt);var two=executor.submit(attempt);start.countDown();
            var ids=new ArrayList<UUID>();ids.add(one.get(5,TimeUnit.SECONDS));ids.add(two.get(5,TimeUnit.SECONDS));
            assertThat(ids.stream().filter(Objects::nonNull).count()).isEqualTo(1);
            var result=sessions.recoveryResult(old,device,"exact-new-tab",OWNER);
            assertThat(result.restartedSessionId()).isIn(ids.stream().filter(Objects::nonNull).toList());
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_sessions",Long.class)).isEqualTo(2);
    }
    @Test void restartResultCannotBeForgedByLegacyReasonOrClientDisplayKeys() {
        liveShift();assertThatThrownBy(()->tx.executeWithoutResult(s->sessions.operateFromPc(old,"CANCEL","RST:"+UUID.randomUUID(),OWNER))).isInstanceOf(IllegalArgumentException.class);
        recover(old,"END",OWNER);
        UUID ordinary=tx.execute(s->sessions.request(device,OWNER.operatorId(),OWNER.name(),"forged-tab",null,null,null,"{\"restartScanner\":true,\"restartSourceSessionId\":\""+old+"\"}","v1.5"));
        assertThat(payload(ordinary).get("display_json").toString()).doesNotContain("restartScanner","restartSourceSessionId");
        sessions.updateDisplay(ordinary,"{\"restartSourceSessionId\":\""+old+"\",\"restartScanner\":true}");
        assertThat(payload(ordinary).get("display_json").toString()).doesNotContain("restartScanner","restartSourceSessionId");
        jdbc.update("UPDATE counter_sessions SET cancel_reason=? WHERE id=?","RST:"+ordinary,old);
        assertThat(sessions.recoveryResult(old,device,"forged-tab",OWNER).restartedSessionId()).isNull();
    }
    @Test void ordinaryDetailsUpdatesPreserveTheServerRestartLinkAndDoNotRestartAgain() {
        liveShift();UUID next=restart(version(old),OWNER,"exact-new-tab",null,"{}");
        sessions.updateDisplay(next,"{\"total\":\"1000\",\"restartSourceSessionId\":\"forged\",\"restartScanner\":false}");
        assertThat(sessions.recoveryResult(old,device,"exact-new-tab",OWNER).restartedSessionId()).isEqualTo(next);
        assertThat(payload(next).get("display_json").toString()).contains("\"restartScanner\":true",old.toString()).doesNotContain("forged");
    }
    @Test void forcedRestartSkipsTheReturningCustomersStoredFrontDocumentButKeepsTheStoredOriginal() {
        liveShift();Long customer=jdbc.queryForObject("INSERT INTO customers(name,customer_kind,created_at,updated_at) VALUES ('合成客','INDIVIDUAL',?,?) RETURNING id",Long.class,now(),now());
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,doc_type,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,id_name,id_address,created_at,is_test) VALUES (?,'FRONT','DRIVERS_LICENSE','image/jpeg',3,?,decode('000102','hex'),'COUNTER','DONE','{\"name\":\"合成客\"}','合成客','合成住所',?,false)",customer,"a".repeat(64),now());
        UUID next=restart(version(old),OWNER,"new-real-scan",customer,"{}");
        assertThat(payload(next).get("intake_id")).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id=?",Long.class,customer)).isEqualTo(1);
        assertThat(sessions.readingFor(next,device).status()).isEqualTo("NONE");
    }
    @Test void discoversClosedTabAndOfflineOwnerWithoutGuessingByPlate() {
        UUID paused=reception("SUSPENDED","another-same-plate-tab",2L);
        jdbc.update("UPDATE counter_devices SET last_seen_at=NULL WHERE id=?",device);
        assertThat(sessions.findLiveByTab("new-tab")).isEmpty();
        var rows=sessions.recoverySessions(device,OWNER);
        assertThat(rows).extracting(CounterSessionService.RecoverySession::sessionId).containsExactly(old,paused);
        assertThat(rows.getFirst().pcTabKey()).isEqualTo("closed-original-tab");
        assertThat(rows.getFirst().canManage()).isTrue();assertThat(rows.get(1).canManage()).isFalse();
        assertThat(rows.getFirst().toString()).doesNotContain("000-0000-1111");
    }
    @Test void suspendRetainsDeclarationIntakeSignatureConfirmationAndBindings() {
        tx.executeWithoutResult(s->new CounterSignatureService(jdbc).save(signature(old)));
        jdbc.update("UPDATE counter_sessions SET customer_id=123,slip_id=456,intake_id=789,identity_confirmed_at=?,profile_confirmed_at=?,details_confirmed_at=?,signed_at=? WHERE id=?",now(),now(),now(),now(),old);
        var before=payload(old);var signatureBefore=jdbc.queryForMap("SELECT * FROM counter_signatures WHERE session_id=?",old);
        UUID waiting=reception("SUSPENDED","waiting",1L);
        recover(old,"SUSPEND",OWNER);
        assertThat(status(old)).isEqualTo("SUSPENDED");assertThat(payload(old)).isEqualTo(before);
        assertThat(jdbc.queryForMap("SELECT * FROM counter_signatures WHERE session_id=?",old)).usingRecursiveComparison().isEqualTo(signatureBefore);
        assertThat(status(waiting)).isEqualTo("SUSPENDED");
        UUID next=reception("PENDING","new-same-plate-order",1L);
        assertThat(jdbc.queryForList("SELECT id FROM counter_sessions WHERE device_id=? AND status IN ('PENDING','IN_PROGRESS')",UUID.class,device)).containsExactly(next);
        assertThat(payload(old)).isEqualTo(before);
    }
    @Test void ownerCanSuspendOfflineButCannotResumeUntilPadOnline() {
        jdbc.update("UPDATE counter_devices SET last_seen_at=NULL WHERE id=?",device);
        recover(old,"SUSPEND",OWNER);
        assertThatThrownBy(()->recover(old,"RESUME",OWNER)).isInstanceOf(IllegalStateException.class);
        assertThat(status(old)).isEqualTo("SUSPENDED");
        jdbc.update("UPDATE counter_devices SET last_seen_at=? WHERE id=?",now(),device);recover(old,"RESUME",OWNER);
        assertThat(status(old)).isEqualTo("PENDING");assertThat(payload(old).get("pc_tab_key")).isEqualTo("closed-original-tab");
    }
    @Test void otherOperatorCannotTakeOverButAdminCanExplicitlySuspendOnlySelectedSession() {
        var before=payload(old);
        assertThatThrownBy(()->recover(old,"SUSPEND",OTHER)).isInstanceOf(ForbiddenOperationException.class);
        assertThat(status(old)).isEqualTo("IN_PROGRESS");assertThat(payload(old)).isEqualTo(before);
        recover(old,"SUSPEND",ADMIN);assertThat(status(old)).isEqualTo("SUSPENDED");
    }
    @ParameterizedTest @ValueSource(strings={"FIELD","VIEWER","","UNKNOWN"}) void disallowedRoleCannotReadOrMutate(String role) {
        var actor=new CurrentActor(1L,"synthetic","合成",role,Set.of());
        assertThatThrownBy(()->sessions.recoverySessions(device,actor)).isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(()->recover(old,"SUSPEND",actor)).isInstanceOf(ForbiddenOperationException.class);
        assertThat(status(old)).isEqualTo("IN_PROGRESS");
    }
    @Test void missingActorFailsClosed() {
        assertThatThrownBy(()->sessions.recoverySessions(device,null)).isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(()->recover(old,"SUSPEND",new CurrentActor(null,"synthetic","合成","ADMIN",Set.of()))).isInstanceOf(ForbiddenOperationException.class);
    }
    @Test void wrongDeviceDoesNotAlterReception() {
        assertThatThrownBy(()->tx.executeWithoutResult(s->sessions.recoverSession(old,UUID.randomUUID(),version(old),"SUSPEND",ADMIN))).isInstanceOf(ResourceNotFoundException.class);
        assertThat(status(old)).isEqualTo("IN_PROGRESS");
    }
    @Test void staleVersionAndDoubleClickAreRejected() {
        LocalDateTime stale=version(old);jdbc.update("UPDATE counter_sessions SET updated_at=? WHERE id=?",stale.plusSeconds(1),old);
        assertThatThrownBy(()->recover(old,stale,"SUSPEND",OWNER)).isInstanceOf(IllegalStateException.class);
        recover(old,"SUSPEND",OWNER);assertThatThrownBy(()->recover(old,"SUSPEND",OWNER)).isInstanceOf(IllegalStateException.class);
        assertThat(status(old)).isEqualTo("SUSPENDED");
    }
    @ParameterizedTest @ValueSource(strings={"CANCELLED","EXPIRED","COMPLETED"}) void finishedReceptionsAreNeverReactivated(String state) {
        jdbc.update("UPDATE counter_sessions SET status=?,submitted_at=? WHERE id=?",state,now(),old);
        assertThat(sessions.recoverySessions(device,OWNER)).isEmpty();
        assertThatThrownBy(()->recover(old,"SUSPEND",OWNER)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(()->recover(old,"RESUME",OWNER)).isInstanceOf(IllegalStateException.class);assertThat(status(old)).isEqualTo(state);
    }
    @Test void collectedLiveReceptionIsNotAnOccupancyToCancel() {
        jdbc.update("UPDATE counter_sessions SET collected_at=? WHERE id=?",now(),old);
        assertThat(sessions.recoverySessions(device,OWNER)).isEmpty();
        assertThatThrownBy(()->recover(old,"SUSPEND",OWNER)).isInstanceOf(IllegalStateException.class);assertThat(status(old)).isEqualTo("IN_PROGRESS");
    }
    @Test void resumeRefusesAnotherLiveOrderEvenWithSamePlateAndDoesNotDiscardEither() {
        recover(old,"SUSPEND",OWNER);UUID next=reception("IN_PROGRESS","new-same-plate-tab",2L);
        var beforeOld=payload(old);var beforeNext=payload(next);
        assertThatThrownBy(()->recover(old,"RESUME",OWNER)).isInstanceOf(IllegalStateException.class);
        assertThat(status(old)).isEqualTo("SUSPENDED");assertThat(status(next)).isEqualTo("IN_PROGRESS");
        assertThat(payload(old)).isEqualTo(beforeOld);assertThat(payload(next)).isEqualTo(beforeNext);
    }
    @Test void lateOldPadRequestsCannotOverwritePausedReceptionOrNewSaleOrder() {
        recover(old,"SUSPEND",OWNER);UUID next=reception("IN_PROGRESS","new-sale-order",1L);
        var beforeOld=payload(old);var beforeNext=payload(next);
        assertThatThrownBy(()->sessions.saveDeclared(old,device,"{\"declared\":{\"phone\":\"old-late-value\"}}" )).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(()->sessions.attachIntake(old,device,987L)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(()->tx.executeWithoutResult(s->sessions.markStep(old,device,"DETAILS","{\"declared\":{}}"))).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(()->tx.executeWithoutResult(s->sessions.confirm(old,device,"{\"declared\":{}}","DETAILS"))).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(()->tx.executeWithoutResult(s->new CounterSignatureService(jdbc).save(signature(old)))).isInstanceOf(ResourceNotFoundException.class);
        assertThat(payload(old)).isEqualTo(beforeOld);assertThat(payload(next)).isEqualTo(beforeNext);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures",Long.class)).isZero();
    }
    @Test void concurrentPadChangeMustInvalidateTheOperatorsRecoverySnapshot() throws Exception {
        LocalDateTime snapshot=version(old);var locked=new CountDownLatch(1);var commit=new CountDownLatch(1);
        try(var executor=Executors.newFixedThreadPool(2)) {
            var writer=executor.submit(()->tx.executeWithoutResult(s->{
                jdbc.queryForList("SELECT id FROM counter_sessions WHERE id=? FOR UPDATE",old);
                jdbc.update("UPDATE counter_sessions SET updated_at=?,submitted_json=? WHERE id=?",snapshot.plusSeconds(2),"{\"declared\":{\"phone\":\"fresh-pad-input\"}}",old);locked.countDown();
                try { if(!commit.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("test writer timeout"); }
                catch(InterruptedException e) { Thread.currentThread().interrupt();throw new IllegalStateException(e); }
            }));
            assertThat(locked.await(5,TimeUnit.SECONDS)).isTrue();var recovery=executor.submit(()->recover(old,snapshot,"SUSPEND",OWNER));
            try {
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(4);boolean waiting=false;
                while(System.nanoTime()<deadline) {
                    waiting=jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE NOT granted)",Boolean.class);
                    if(waiting) break;Thread.sleep(20);
                }
                assertThat(waiting).as("recovery really contends on the session row").isTrue();
            } finally { commit.countDown(); }
            writer.get(5,TimeUnit.SECONDS);
            assertThatThrownBy(()->recovery.get(5,TimeUnit.SECONDS)).isInstanceOf(ExecutionException.class).hasCauseInstanceOf(IllegalStateException.class);
        }
        assertThat(status(old)).isEqualTo("IN_PROGRESS");assertThat(payload(old).get("submitted_json")).asString().contains("fresh-pad-input");
    }
    /** Real JWT signature/epoch filter, role interceptor and actor resolver; login endpoint is not exercised. */
    record PcClient(org.springframework.test.web.servlet.MockMvc mvc, String token) {}
    PcClient pcClient(long id, String tokenRole, String currentRole, boolean active, boolean authEnabled) {
        var jwt = new com.scrapmetalrecycling.util.JwtUtil("synthetic-local-recovery-test-key-0001",60_000);
        var auth = org.mockito.Mockito.mock(AuthService.class);
        org.mockito.Mockito.when(auth.getJwtUtil()).thenReturn(jwt);
        var epoch = org.mockito.Mockito.mock(AuthTokenEpochService.class);
        org.mockito.Mockito.when(epoch.currentFresh()).thenReturn(1L);
        var operators = org.mockito.Mockito.mock(com.scrapmetalrecycling.mapper.OperatorMapper.class);
        org.mockito.Mockito.when(operators.selectById(id)).thenReturn(com.scrapmetalrecycling.entity.Operator.builder()
                .id(id).loginCode("synthetic-"+id).name("合成操作員").role(currentRole).active(active).build());
        var capabilities = org.mockito.Mockito.mock(com.scrapmetalrecycling.mapper.OperatorCapabilityMapper.class);
        org.mockito.Mockito.when(capabilities.findActiveCapabilities("synthetic-"+id)).thenReturn(List.of());
        var actorResolver = new CurrentActorService(operators,capabilities);
        var transactions = new org.springframework.transaction.interceptor.TransactionInterceptor();
        transactions.setTransactionManager(tx.getTransactionManager());
        transactions.setTransactionAttributeSource(new org.springframework.transaction.annotation.AnnotationTransactionAttributeSource());
        var proxy = new org.springframework.aop.framework.ProxyFactory(sessions);
        proxy.setProxyTargetClass(true);proxy.addAdvice(transactions);
        var controller = new com.scrapmetalrecycling.controller.CounterController((CounterSessionService)proxy.getProxy(),
                null,null,null,null,null,null,null,null,actorResolver);
        var mvc = org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new com.scrapmetalrecycling.config.GlobalExceptionHandler())
                .addInterceptors(new com.scrapmetalrecycling.config.JwtAuthFilter(auth,epoch,authEnabled,"",false,"",""),
                        new com.scrapmetalrecycling.config.RoleAuthInterceptor()).build();
        return new PcClient(mvc,jwt.generateToken(id,"合成操作員",tokenRole));
    }
    int pcAction(PcClient client,String action,String body) throws Exception {
        var request=org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                .post("/counter/sessions/"+old+"/"+action).header("Authorization","Bearer "+client.token());
        if(body!=null) request.contentType(org.springframework.http.MediaType.APPLICATION_JSON).content(body);
        return client.mvc().perform(request).andReturn().getResponse().getStatus();
    }
    @ParameterizedTest @ValueSource(strings={"ADMIN","OPERATOR","FIELD_OPERATOR","ACCOUNTANT","VIEWER","UNKNOWN"})
    void ownEndAndTrustedResultKeepLegacyRoleCompatibilityWithoutOpeningOtherOwners(String role) throws Exception {
        var owner=pcClient(1L,role,role,true,true);
        var read=org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                .get("/counter/sessions/"+old+"/recovery-result").param("deviceId",device.toString()).header("Authorization","Bearer "+owner.token());
        var response=owner.mvc().perform(read).andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(200);assertThat(response.getContentAsString()).contains("updatedAt").doesNotContain("submittedJson","000-0000-1111");
        var body="{\"deviceId\":\""+device+"\",\"expectedUpdatedAt\":\""+version(old)+"\",\"action\":\"END\"}";
        assertThat(pcAction(owner,"recovery",body)).isEqualTo(204);assertThat(status(old)).isEqualTo("CANCELLED");
        if (!"ADMIN".equals(role)) {
            var other=pcClient(2L,role,role,true,true);
            assertThat(other.mvc().perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/counter/sessions/"+old+"/recovery-result")
                    .param("deviceId",device.toString()).header("Authorization","Bearer "+other.token())).andReturn().getResponse().getStatus()).isEqualTo(403);
        }
    }
    @ParameterizedTest @org.junit.jupiter.params.provider.CsvSource({"1,OPERATOR","2,ADMIN"})
    void realJwtHttpRestartAndReadbackReturnTheNewIdThenThePadClaimsFreshProfile(long operator,String role) throws Exception {
        liveShift();var client=pcClient(operator,role,role,true,true);
        var body="{\"deviceId\":\""+device+"\",\"expectedUpdatedAt\":\""+version(old)+"\",\"pcTabKey\":\"http-new-tab\",\"displayJson\":\"{}\"}";
        var response=client.mvc().perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/counter/sessions/"+old+"/restart")
                .header("Authorization","Bearer "+client.token()).contentType(org.springframework.http.MediaType.APPLICATION_JSON).content(body)).andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(200);
        UUID next=UUID.fromString(new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsString()).path("sessionId").asText());
        assertThat(sessions.recoveryResult(old,device,"http-new-tab","ADMIN".equals(role)?ADMIN:OWNER).restartedSessionId()).isEqualTo(next);
        assertThat(jdbc.queryForObject("SELECT operator_id FROM counter_sessions WHERE id=?",Long.class,next)).isEqualTo(operator);
        var claimed=tx.execute(s->sessions.claimPending(device).orElseThrow());
        assertThat(claimed.id()).isEqualTo(next);assertThat(claimed.step()).isEqualTo("PROFILE");
        assertThat(sessions.readingFor(next,device).status()).isEqualTo("NONE");
        assertThat(pcAction(client,"restart",body)).isEqualTo(409);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_sessions",Long.class)).isEqualTo(2);
    }
    @ParameterizedTest @org.junit.jupiter.params.provider.CsvSource({"2,OPERATOR,OPERATOR,true","2,ADMIN,OPERATOR,true","2,ADMIN,ADMIN,false","1,OPERATOR,VIEWER,true"})
    void actualHttpRestartRefusesCrossOwnerAndCurrentServerRoleOrActiveFailures(long id,String tokenRole,String currentRole,boolean active) throws Exception {
        var client=pcClient(id,tokenRole,currentRole,active,true);var before=payload(old);
        var body="{\"deviceId\":\""+device+"\",\"expectedUpdatedAt\":\""+version(old)+"\",\"pcTabKey\":\"http-new-tab\"}";
        assertThat(pcAction(client,"restart",body)).isEqualTo(403);
        assertThat(status(old)).isEqualTo("IN_PROGRESS");assertThat(payload(old)).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_sessions",Long.class)).isEqualTo(1);
    }
    @Test void oldOwnerCannotBindTheAdminsNewReceptionOnAnotherOperatorsTab() {
        liveShift();UUID next=restart(version(old),ADMIN,"admin-new-tab",null,"{}");
        assertThat(sessions.recoveryResult(old,device,"admin-new-tab",OWNER).restartedSessionId()).isNull();
        assertThat(sessions.recoveryResult(old,device,"admin-new-tab",ADMIN).restartedSessionId()).isEqualTo(next);
        assertThat(sessions.recoveryResult(old,device,null,OWNER).status()).isEqualTo("CANCELLED");
    }
    @Test void realHttpRestartFailureRollsBackTheOriginalEndThroughTheActualTransactionProxy() throws Exception {
        jdbc.update("UPDATE counter_devices SET last_seen_at=NULL WHERE id=?",device);
        var before=payload(old);var client=pcClient(1L,"OPERATOR","OPERATOR",true,true);
        var body="{\"deviceId\":\""+device+"\",\"expectedUpdatedAt\":\""+version(old)+"\",\"pcTabKey\":\"http-new-tab\"}";
        assertThat(pcAction(client,"restart",body)).isEqualTo(409);
        assertThat(status(old)).isEqualTo("IN_PROGRESS");assertThat(payload(old)).isEqualTo(before);
    }
    void prepareAction(String action) {
        if("resume".equals(action)) jdbc.update("UPDATE counter_sessions SET status='SUSPENDED' WHERE id=?",old);
    }
    @ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"suspend,OPERATOR","resume,OPERATOR","cancel,OPERATOR",
            "suspend,FIELD_OPERATOR","resume,FIELD_OPERATOR","cancel,FIELD_OPERATOR",
            "suspend,ACCOUNTANT","resume,ACCOUNTANT","cancel,ACCOUNTANT",
            "suspend,VIEWER","resume,VIEWER","cancel,VIEWER"})
    void legacyRoutesCannotBypassRecoveryOwner(String action,String role) throws Exception {
        prepareAction(action);var before=payload(old);String beforeStatus=status(old);
        assertThat(pcAction(pcClient(2L,role,role,true,true),action,null)).isEqualTo(403);
        assertThat(status(old)).isEqualTo(beforeStatus);assertThat(payload(old)).isEqualTo(before);
    }
    @ParameterizedTest @ValueSource(strings={"ADMIN","OPERATOR","FIELD_OPERATOR","ACCOUNTANT","VIEWER","UNKNOWN"})
    void legacyOwnLifecycleKeepsTheExistingRolePolicyAndRequestFormat(String role) throws Exception {
        var client=pcClient(1L,role,role,true,true);var before=payload(old);
        assertThat(pcAction(client,"suspend",null)).isEqualTo(204);
        assertThat(status(old)).isEqualTo("SUSPENDED");assertThat(payload(old)).isEqualTo(before);
        assertThat(pcAction(client,"resume",null)).isEqualTo(204);
        assertThat(status(old)).isEqualTo("PENDING");assertThat(payload(old)).isEqualTo(before);
        assertThat(pcAction(client,"cancel","{\"reason\":\"synthetic cancellation\"}")).isEqualTo(204);
        assertThat(status(old)).isEqualTo("CANCELLED");assertThat(payload(old).get("submitted_json")).isNull();
        assertThat(jdbc.queryForObject("SELECT cancel_reason FROM counter_sessions WHERE id=?",String.class,old))
                .isEqualTo("synthetic cancellation");
    }
    @Test void legacyAdminMayManageOtherOwnersUsingCurrentServerRole() throws Exception {
        var client=pcClient(2L,"OPERATOR","ADMIN",true,true);
        assertThat(pcAction(client,"suspend",null)).isEqualTo(204);
        assertThat(pcAction(client,"resume",null)).isEqualTo(204);
        assertThat(pcAction(client,"cancel",null)).isEqualTo(204);assertThat(status(old)).isEqualTo("CANCELLED");
    }
    @ParameterizedTest @ValueSource(strings={"suspend","resume","cancel"})
    void legacyStaleAdminClaimCannotBypassCurrentOwnerPolicy(String action) throws Exception {
        prepareAction(action);String before=status(old);var data=payload(old);
        assertThat(pcAction(pcClient(2L,"ADMIN","OPERATOR",true,true),action,null)).isEqualTo(403);
        assertThat(status(old)).isEqualTo(before);assertThat(payload(old)).isEqualTo(data);
    }
    @ParameterizedTest @ValueSource(strings={"suspend","resume","cancel"})
    void legacyInactiveOwnerFailsClosed(String action) throws Exception {
        prepareAction(action);String before=status(old);
        assertThat(pcAction(pcClient(1L,"OPERATOR","OPERATOR",false,true),action,null)).isEqualTo(403);
        assertThat(status(old)).isEqualTo(before);
    }
    @ParameterizedTest @ValueSource(strings={"suspend","resume","cancel"})
    void legacyMissingActorFailsClosedEvenWhenAuthenticationIsDisabled(String action) throws Exception {
        prepareAction(action);String before=status(old);
        assertThat(pcAction(pcClient(1L,"OPERATOR","OPERATOR",true,false),action,null)).isEqualTo(403);
        assertThat(status(old)).isEqualTo(before);
    }
    @ParameterizedTest @ValueSource(strings={"suspend","resume","cancel"})
    void legacyRoutesStillRequireJwt(String action) throws Exception {
        prepareAction(action);String before=status(old);var client=pcClient(1L,"OPERATOR","OPERATOR",true,true);
        int code=client.mvc().perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                .post("/counter/sessions/"+old+"/"+action)).andReturn().getResponse().getStatus();
        assertThat(code).isEqualTo(401);assertThat(status(old)).isEqualTo(before);
    }
    @Test void legacyCancelRetainsSignedDeclarationSignatureAndBindings() throws Exception {
        tx.executeWithoutResult(s->new CounterSignatureService(jdbc).save(signature(old)));
        jdbc.update("UPDATE counter_sessions SET signed_at=?,intake_id=789,customer_id=123,slip_id=456 WHERE id=?",now(),old);
        var before=payload(old);var signatureBefore=jdbc.queryForMap("SELECT * FROM counter_signatures WHERE session_id=?",old);
        assertThat(pcAction(pcClient(1L,"OPERATOR","OPERATOR",true,true),"cancel",null)).isEqualTo(204);
        assertThat(status(old)).isEqualTo("CANCELLED");assertThat(payload(old)).isEqualTo(before);
        assertThat(jdbc.queryForMap("SELECT * FROM counter_signatures WHERE session_id=?",old))
                .usingRecursiveComparison().isEqualTo(signatureBefore);
    }
    @Test void legacyPermissionAndLifecycleShareTheSessionRowTransaction() throws Exception {
        var client=pcClient(1L,"OPERATOR","OPERATOR",true,true);var locked=new CountDownLatch(1);var commit=new CountDownLatch(1);
        try(var executor=Executors.newFixedThreadPool(2)) {
            var writer=executor.submit(()->tx.executeWithoutResult(s->{
                jdbc.queryForList("SELECT id FROM counter_sessions WHERE id=? FOR UPDATE",old);
                jdbc.update("UPDATE counter_sessions SET operator_id=2 WHERE id=?",old);locked.countDown();
                try { if(!commit.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("test writer timeout"); }
                catch(InterruptedException e) { Thread.currentThread().interrupt();throw new IllegalStateException(e); }
            }));
            assertThat(locked.await(5,TimeUnit.SECONDS)).isTrue();var request=executor.submit(()->pcAction(client,"suspend",null));
            try {
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(4);boolean waiting=false;
                while(System.nanoTime()<deadline) {
                    waiting=jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE NOT granted)",Boolean.class);
                    if(waiting) break;Thread.sleep(20);
                }
                assertThat(waiting).as("owner check contends on the session row before lifecycle").isTrue();
            } finally { commit.countDown(); }
            writer.get(5,TimeUnit.SECONDS);assertThat(request.get(5,TimeUnit.SECONDS)).isEqualTo(403);
        }
        assertThat(status(old)).isEqualTo("IN_PROGRESS");
    }

}
