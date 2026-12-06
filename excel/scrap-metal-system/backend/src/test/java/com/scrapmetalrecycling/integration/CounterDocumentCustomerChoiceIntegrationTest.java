package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.dto.CustomerDocumentResolution;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.util.List;
import java.math.BigDecimal;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Actual PC JWT/filter and PostgreSQL transactions for the two failed GUI exits. */
@Testcontainers(disabledWithoutDocker=true)
@AutoConfigureMockMvc
@SpringBootTest(properties={"app.auth.jwt-secret=current-document-choice-test-secret-only-20261002","app.auth.enabled=true",
    "app.counter.code-pepper=synthetic-choice-pepper-only","app.id-document.ocr.enabled=false","app.sync-health.vba-enabled=false","app.public-price.scheduler.enabled=false",
    "app.product-feed.scheduler.enabled=false","app.excel-emergency.scheduler.enabled=false","app.id-document.scan-jobs.sweep.enabled=false",
    // 0 時の自動終了が走るとテストの回が閉じ、受付の鍵が 401 になる（CI 2026-11-29 00:00:19 JST に実際に赤）
    "app.counter.shift-midnight-cron=-","app.field.shift-midnight-cron=-"})
class CounterDocumentCustomerChoiceIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.migrated("postgres:15-alpine");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",PG::getJdbcUrl);r.add("spring.datasource.username",PG::getUsername);r.add("spring.datasource.password",PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterSessionService sessions;
    @Autowired CounterPartyRegistrationService registration;
    @Autowired CustomerService customers;
    @Autowired AuthService auth;
    @Autowired AuthTokenEpochService epochs;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired CounterDeviceService devices;
    @Autowired CounterIdentityBinder binder;
    @Autowired PlatformTransactionManager transactions;
    @Autowired SlipService slips;
    @Autowired SlipPrintService prints;
    @Autowired CounterSignatureService signatures;
    @Autowired SlipLegalLedgerService ledger;
    private static final String SHA="a".repeat(64);
    private static final String TAB="current-choice-tab";
    private static final String OCR="{\"name\":\"合成 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\",\"isReadable\":true}";
    record Visit(UUID id,UUID device,long intake,long first,long chosen,JsonNode declared,String key) {}

    @BeforeEach void resetOwnedDatabase() {
        jdbc.execute("TRUNCATE counter_sessions,counter_signatures,counter_session_slips,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
        jdbc.update("UPDATE operators SET role='OPERATOR',active=true WHERE id=1");
    }

    @ParameterizedTest @ValueSource(booleans={false,true})
    void explicitReselectOrMulticandidateChoiceUnblocksTheUnchangedResolver(boolean multiple) throws Exception {
        Visit v=visit(multiple);
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        String submitted=jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.id);
        JsonNode person=display(v).path("partySelection").path("person");
        var master=demographics(v.chosen);
        ObjectNode context=context(v);
        assertThat(context.path("expectedPcCustomerId").isNull()).isEqualTo(multiple);
        choose(v,context,v.chosen).andExpect(status().isOk()).andExpect(jsonPath("$.expectedPcCustomerId").value(v.chosen));
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake)).isEqualTo(v.chosen);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH' AND actor_operator_id=1 AND actor_role='OPERATOR'",Integer.class,v.intake)).isEqualTo(1);
        var selected=display(v);
        assertThat(selected.path("pcCustomerId").asLong()).isEqualTo(v.chosen);
        assertThat(selected.path("partySelection").path("pcCustomerId").asLong()).isEqualTo(v.chosen);
        assertThat(selected.path("partySelection").path("person")).isEqualTo(person);
        assertThat(selected.path("items").get(0).path("unitPrice").asInt()).isEqualTo(100);
        assertThat(selected.path("total").asInt()).isEqualTo(1000);
        assertThat(sessions.find(v.id).orElseThrow().plateNo()).isEqualTo(multiple?"9639":"9539");
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.id)).isEqualTo(submitted);
        assertThat(demographics(v.chosen)).isEqualTo(master);
        assertThat(jdbc.queryForObject("SELECT id_document_copied_at IS NOT NULL AND id_document_copied_by IS NOT NULL AND id_document_type='DRIVERS_LICENSE' FROM customers WHERE id=?",Boolean.class,v.chosen)).isTrue();
        assertThat(sessions.find(v.id).orElseThrow().signedAt()).isNull();
        assertThat(sessions.find(v.id).orElseThrow().slipId()).isNull();
        String version=display(v).path("operatorDocumentChoiceVersion").asText();
        ObjectNode fresh=json.createObjectNode().put("sessionId",v.id.toString()).put("operatorDocumentChoiceVersion",version);
        fresh.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/confirm").header("X-Counter-Key",v.key).contentType("application/json").content(fresh.toString())).andExpect(status().isOk());
        var result=resolve(v);
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(v.chosen);
        assertThat(result.basis()).isEqualTo("OPERATOR_ATTACHED");
        String beforeRetry=snapshot(v);
        choose(v,context(v),v.chosen).andExpect(status().isOk());
        assertThat(snapshot(v)).isEqualTo(beforeRetry);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",Integer.class,v.intake)).isEqualTo(1);
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope,version);
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).contains("OPERATOR_ATTACHED",SHA);
        mvc.perform(get(route(v)).header("Authorization",token("OPERATOR")).param("pcTabKey",TAB)).andExpect(status().isConflict());
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope,version);
        sessions.collect(v.id);
        var save=CreateSlipRequest.builder().customerId(v.chosen).customerName("合成 太郎").counterPcTabKey(TAB).plateNo(multiple?"9639":"9539")
            .operatorName("合成担当").counterSessionId(v.id).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
        adoptProfileChoicesIntoSave(v,save,"CONFIRMED_IDENTITY","CONFIRMED_IDENTITY");
        var savedResponse=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated()).andReturn();
        var saved=json.readValue(savedResponse.getResponse().getContentAsString(),com.scrapmetalrecycling.dto.SlipDTO.class);
        sessions.attachSlip(v.id,saved.getId());
        assertThat(prints.renderPrintPdf(saved.getId(),false,"合成担当")).startsWith("%PDF".getBytes());
        assertThat(sessions.find(v.id).orElseThrow().slipId()).isEqualTo(saved.getId());
        assertThat(demographics(v.chosen)).isEqualTo(master);
    }

    @Test void existingCopyMarkersAreNotOverwritten() throws Exception {
        Visit v=visit(false);
        jdbc.update("UPDATE customers SET id_document_copied_at='2020-01-02',id_document_copied_by='既存記録',id_document_type='PASSPORT' WHERE id=?",v.chosen);
        var before=jdbc.queryForMap("SELECT id_document_copied_at,id_document_copied_by,id_document_type FROM customers WHERE id=?",v.chosen);
        choose(v,context(v),v.chosen).andExpect(status().isOk());
        assertThat(jdbc.queryForMap("SELECT id_document_copied_at,id_document_copied_by,id_document_type FROM customers WHERE id=?",v.chosen)).isEqualTo(before);
    }

    @ParameterizedTest
    @ValueSource(strings={"SHA","INTAKE","PICKED","OTHER_TAB","OTHER_OWNER","CANCELLED","EXPIRED","SIGNATURE_STEP","SIGNED_AT","SIGNATURE_ROW","CONSENT","SUBMITTED","SESSION_SLIP","COLLECTED","SLIP","SALE","QUICK","COMPANY","CONTACT","PC_COMPANY","CHOSEN_COMPANY","BACK","NOT_DONE","UNREADABLE","TEST_SCOPE","CUSTOMER_SCOPE","MERGED","NOT_STRONG","FOREIGN_ATTACH","UNATTRIBUTED_ATTACH","TRUNCATED","MANUAL"})
    void changedOrUnsupportedSourceIsRejectedWithoutAnyPartialWrite(String invalid) throws Exception {
        Visit v=visit(false);
        ObjectNode context=context(v);
        switch(invalid) {
            case "SHA" -> jdbc.update("UPDATE customer_id_document_intake SET sha256=? WHERE id=?","b".repeat(64),v.intake);
            case "INTAKE" -> jdbc.update("UPDATE counter_sessions SET intake_id=NULL WHERE id=?",v.id);
            case "PICKED" -> jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb,'{pcCustomerId}',to_jsonb(?::bigint))::text WHERE id=?",v.chosen,v.id);
            case "OTHER_TAB" -> context.put("pcTabKey","other-tab");
            case "OTHER_OWNER" -> jdbc.update("UPDATE counter_sessions SET operator_id=999 WHERE id=?",v.id);
            case "CANCELLED" -> jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?",v.id);
            case "EXPIRED" -> jdbc.update("UPDATE counter_sessions SET expires_at=CURRENT_TIMESTAMP-interval '1 minute' WHERE id=?",v.id);
            case "SIGNATURE_STEP" -> jdbc.update("UPDATE counter_sessions SET step='SIGNATURE' WHERE id=?",v.id);
            case "SIGNED_AT" -> jdbc.update("UPDATE counter_sessions SET signed_at=CURRENT_TIMESTAMP WHERE id=?",v.id);
            case "CONSENT" -> jdbc.update("UPDATE counter_sessions SET consent_agreed_at=CURRENT_TIMESTAMP WHERE id=?",v.id);
            case "SUBMITTED" -> jdbc.update("UPDATE counter_sessions SET submitted_at=CURRENT_TIMESTAMP WHERE id=?",v.id);
            case "SESSION_SLIP" -> jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,999,1,CURRENT_TIMESTAMP)",v.id);
            case "SIGNATURE_ROW" -> jdbc.update("INSERT INTO counter_signatures(id,session_id,stroke_json,image_png,image_width,image_height,point_count,stroke_count,duration_ms,has_pressure,input_kind,captured_at,created_at) VALUES (?,?,'[[1,2]]',?,1,1,1,1,1,false,'TOUCH',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",UUID.randomUUID(),v.id,new byte[]{1});
            case "COLLECTED" -> jdbc.update("UPDATE counter_sessions SET collected_at=CURRENT_TIMESTAMP WHERE id=?",v.id);
            case "SLIP" -> jdbc.update("UPDATE counter_sessions SET slip_id=999 WHERE id=?",v.id);
            case "SALE" -> display(v,"{mode}","\"SALE\"");
            case "QUICK" -> jdbc.update("UPDATE counter_sessions SET reception_mode='CORPORATE_QUICK' WHERE id=?",v.id);
            case "COMPANY" -> display(v,"{partySelection,kind}","\"CORPORATE\"");
            case "CONTACT" -> display(v,"{contact}","{\"id\":9}");
            case "PC_COMPANY" -> jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?",v.first);
            case "CHOSEN_COMPANY" -> jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?",v.chosen);
            case "BACK" -> jdbc.update("UPDATE customer_id_document_intake SET side='BACK' WHERE id=?",v.intake);
            case "NOT_DONE" -> jdbc.update("UPDATE customer_id_document_intake SET ocr_status='PENDING' WHERE id=?",v.intake);
            case "UNREADABLE" -> jdbc.update("UPDATE customer_id_document_intake SET ocr_json=jsonb_set(ocr_json::jsonb,'{isReadable}','false')::text WHERE id=?",v.intake);
            case "TEST_SCOPE" -> jdbc.update("UPDATE customer_id_document_intake SET is_test=true WHERE id=?",v.intake);
            case "CUSTOMER_SCOPE" -> jdbc.update("UPDATE customers SET is_test=true WHERE id=?",v.chosen);
            case "MERGED" -> jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?",v.first,v.chosen);
            case "NOT_STRONG" -> jdbc.update("UPDATE customer_id_documents SET id_birth_date='1980-01-02' WHERE customer_id=?",v.chosen);
            case "FOREIGN_ATTACH" -> jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?,attached_at=CURRENT_TIMESTAMP WHERE id=?",v.first,v.intake);
            case "UNATTRIBUTED_ATTACH" -> jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?,attached_at=CURRENT_TIMESTAMP WHERE id=?",v.chosen,v.intake);
            case "TRUNCATED" -> {
                var ids=jdbc.queryForList("INSERT INTO customers(name,customer_kind) SELECT '合成 太郎','INDIVIDUAL' FROM generate_series(1,201) RETURNING id",Long.class);
                for(long id:ids) document(id);
            }
            case "MANUAL" -> display(v,"{idExitRoute}","\"CUSTOMER_INPUT\"");
        }
        String before=snapshot(v);
        int expected=List.of("OTHER_TAB","OTHER_OWNER").contains(invalid)?403:409;
        var response=choose(v,context,v.chosen).andExpect(status().is(expected));
        if(expected==409) response.andExpect(jsonPath("$.code").value("COUNTER_DOCUMENT_CHOICE_CHANGED"));
        assertThat(snapshot(v)).isEqualTo(before);
    }

    @Test void arbitraryNoncandidateCannotBeSelected() throws Exception {
        Visit v=visit(false);ObjectNode context=context(v);String before=snapshot(v);
        choose(v,context,v.first).andExpect(status().isConflict());
        assertThat(snapshot(v)).isEqualTo(before);
    }

    @Test void realAuditFailureRollsBackArchiveCopyMarkersAndSessionTogether() throws Exception {
        Visit v=visit(false);ObjectNode context=context(v);String before=snapshot(v);
        jdbc.execute("ALTER TABLE customer_id_document_audit ADD CONSTRAINT choice_test_audit_failure CHECK(action<>'ATTACH')");
        try {choose(v,context,v.chosen).andExpect(status().is5xxServerError());}
        finally {jdbc.execute("ALTER TABLE customer_id_document_audit DROP CONSTRAINT choice_test_audit_failure");}
        assertThat(snapshot(v)).isEqualTo(before);
    }

    @Test void actualAuthenticationAndRoleFiltersProtectBothEndpoints() throws Exception {
        Visit v=visit(false);ObjectNode body=context(v).put("chosenCustomerId",v.chosen);String before=snapshot(v);
        mvc.perform(get(route(v)).param("pcTabKey",TAB)).andExpect(status().isUnauthorized());
        mvc.perform(post(route(v)).contentType("application/json").content(body.toString())).andExpect(status().isUnauthorized());
        jdbc.update("UPDATE operators SET role='FIELD_OPERATOR' WHERE id=1");
        mvc.perform(get(route(v)).header("Authorization",token("FIELD_OPERATOR")).param("pcTabKey",TAB)).andExpect(status().isForbidden());
        mvc.perform(post(route(v)).header("Authorization",token("FIELD_OPERATOR")).contentType("application/json").content(body.toString())).andExpect(status().isForbidden());
        assertThat(snapshot(v)).isEqualTo(before);
    }

    @Test void concurrentExplicitChoicesHaveOneWinnerAndOneAudit() throws Exception {
        Visit v=visit(true);ObjectNode context=context(v);var start=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->{start.await();return choose(v,context.deepCopy(),v.first).andReturn().getResponse().getStatus();});
            var b=pool.submit(()->{start.await();return choose(v,context.deepCopy(),v.chosen).andReturn().getResponse().getStatus();});
            start.countDown();assertThat(List.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
        }
        long winner=jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",Integer.class,v.intake)).isEqualTo(1);
        assertThat(sessions.find(v.id).orElseThrow().customerId()).isEqualTo(winner);
        assertThat(display(v).path("pcCustomerId").asLong()).isEqualTo(winner);
        String version=display(v).path("operatorDocumentChoiceVersion").asText();
        registration.confirm(v.id,v.device,v.declared,version);
        assertThat(resolve(v).customerId()).isEqualTo(winner);
    }

    @Test void missingExpectedPickCannotImpersonateAnExplicitNullCompareAndSwap() throws Exception {
        Visit v=visit(true);ObjectNode body=context(v);body.remove("expectedPcCustomerId");body.put("chosenCustomerId",v.chosen);
        String before=snapshot(v);
        mvc.perform(post(route(v)).header("Authorization",token("OPERATOR")).contentType("application/json").content(body.toString())).andExpect(status().isBadRequest());
        assertThat(snapshot(v)).isEqualTo(before);
    }

    @Test void oldBinderReadThenBlockedWriteCannotEraseTheCommittedOperatorChoice() throws Exception {
        Visit v=visit(false);ObjectNode context=context(v);
        try(var pool=Executors.newSingleThreadExecutor()) {
            var waiter=new java.util.concurrent.atomic.AtomicReference<java.util.concurrent.Future<?>>();
            new TransactionTemplate(transactions).executeWithoutResult(tx->{
                for(long customer:List.of(v.first,v.chosen).stream().sorted().toList()) jdbc.queryForList("SELECT id FROM customers WHERE id=? FOR UPDATE",customer);
                jdbc.queryForList("SELECT id FROM counter_sessions WHERE id=? FOR UPDATE",v.id);
                int ownerPid=jdbc.queryForObject("SELECT pg_backend_pid()",Integer.class);
                waiter.set(pool.submit(()->binder.bindIfPossible(v.id)));
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);boolean waiting=false;
                while(System.nanoTime()<deadline) {
                    jdbc.queryForObject("SELECT pg_stat_clear_snapshot()",Object.class);
                    waiting=jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE ?=ANY(pg_blocking_pids(pid)) AND query LIKE 'UPDATE counter_sessions SET identity_resolution%')",Boolean.class,ownerPid);
                    if(waiting) break;
                    try {Thread.sleep(5);} catch(InterruptedException e) {Thread.currentThread().interrupt();throw new RuntimeException(e);}
                }
                assertThat(waiting).as("real old binder reached its UPDATE after reading the old source").isTrue();
                try {choose(v,context,v.chosen).andExpect(status().isOk());} catch(Exception e) {throw new RuntimeException(e);}
            });
            waiter.get().get(10,TimeUnit.SECONDS);
        }
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).contains("operatorChoiceRecheckRequired");
        assertThat(sessions.find(v.id).orElseThrow().customerId()).isEqualTo(v.chosen);
    }

    @ParameterizedTest @ValueSource(strings={"SIGNATURE","STEP","FINISH","PROFILE_CONFIRM","PARTY_SELECT","RESOLVER",
        "SIGNATURE_AFTER","STEP_AFTER","FINISH_AFTER","PROFILE_CONFIRM_AFTER","PARTY_SELECT_AFTER","RESOLVER_AFTER"})
    void realDeviceFilterRejectsRequestsMadeBeforeTheOperatorChoice(String action) throws Exception {
        Visit v=visit(false);String oldDisplay=display(v).toString();
        choose(v,context(v),v.chosen).andExpect(status().isOk());
        if(action.endsWith("_AFTER")) {registration.confirm(v.id,v.device,v.declared,display(v).path("operatorDocumentChoiceVersion").asText());resolve(v);}
        String before=snapshot(v);
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString());String endpoint;
        switch(action.replace("_AFTER","")) {
            case "SIGNATURE" -> {
                body=signature(v,oldDisplay);
                endpoint="/counter-agent/signature";
            }
            case "STEP" -> {body.put("step","SIGNATURE").put("submittedJson",json.writeValueAsString(java.util.Map.of("declared",v.declared)));endpoint="/counter-agent/step";}
            case "FINISH" -> {body.put("step","DETAILS").put("submittedJson",json.writeValueAsString(java.util.Map.of("declared",v.declared)));endpoint="/counter-agent/confirm";}
            case "PROFILE_CONFIRM" -> {body.set("declared",v.declared);endpoint="/counter-agent/registration/confirm";}
            case "RESOLVER" -> {body.put("intakeId",v.intake).put("intakeSha256",SHA);body.set("declared",v.declared);endpoint="/counter-agent/registration/resolve-document";}
            default -> {body.set("selection",json.createObjectNode().put("kind","INDIVIDUAL"));endpoint="/counter-agent/registration/select";}
        }
        mvc.perform(post(endpoint).header("X-Counter-Key",v.key).contentType("application/json").content(body.toString()))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("COUNTER_DOCUMENT_CHOICE_CHANGED"));
        assertThat(snapshot(v)).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isZero();
    }

    @Test void freshVersionDoesNotReplaceActualCurrentProfileConfirmationOrResolvedProof() throws Exception {
        Visit v=visit(false);choose(v,context(v),v.chosen).andExpect(status().isOk());
        String version=display(v).path("operatorDocumentChoiceVersion").asText();
        ObjectNode resolver=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",SHA).put("operatorDocumentChoiceVersion",version);
        resolver.set("declared",v.declared);
        String before=snapshot(v);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json").content(resolver.toString())).andExpect(status().isConflict());
        assertThat(snapshot(v)).isEqualTo(before);
        ObjectNode signature=signature(v,display(v).toString());
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json").content(signature.toString())).andExpect(status().isConflict());
        registration.confirm(v.id,v.device,v.declared,version);
        before=snapshot(v);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json").content(signature.toString())).andExpect(status().isConflict());
        var contradicted=v.declared.deepCopy();((ObjectNode)contradicted).put("phone","000-0000-7777");resolver.set("declared",contradicted);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json").content(resolver.toString())).andExpect(status().isConflict());
        assertThat(snapshot(v)).isEqualTo(before);
        assertThat(resolve(v).basis()).isEqualTo("OPERATOR_ATTACHED");
    }

    @ParameterizedTest @ValueSource(strings={"NULL","EMPTY","LEGACY_AMBIGUOUS","STALE_SHA"})
    void damagedProofCannotBeTreatedAsAReleasedChoiceGate(String proof) throws Exception {
        Visit v=visit(false);choose(v,context(v),v.chosen).andExpect(status().isOk());
        registration.confirm(v.id,v.device,v.declared,display(v).path("operatorDocumentChoiceVersion").asText());resolve(v);
        switch(proof) {
            case "NULL" -> jdbc.update("UPDATE counter_sessions SET identity_resolution=NULL WHERE id=?",v.id);
            case "EMPTY" -> jdbc.update("UPDATE counter_sessions SET identity_resolution='{}' WHERE id=?",v.id);
            case "LEGACY_AMBIGUOUS" -> jdbc.update("UPDATE counter_sessions SET identity_resolution='{\"outcome\":\"AMBIGUOUS\"}' WHERE id=?",v.id);
            case "STALE_SHA" -> jdbc.update("UPDATE customer_id_document_intake SET sha256=? WHERE id=?","b".repeat(64),v.intake);
        }
        String before=snapshot(v);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json").content(signature(v,display(v).toString()).toString())).andExpect(status().isConflict());
        assertThat(snapshot(v)).isEqualTo(before);
    }

    @Test void ordinaryDisplayPushCannotForgeOrEraseTheServerOwnedChoiceAndConfirmationVersions() throws Exception {
        Visit v=visit(false);choose(v,context(v),v.chosen).andExpect(status().isOk());
        String version=display(v).path("operatorDocumentChoiceVersion").asText();registration.confirm(v.id,v.device,v.declared,version);
        sessions.updateDisplay(v.id,"{\"operatorDocumentChoiceVersion\":\"forged\",\"operatorDocumentChoiceConfirmedVersion\":\"forged\",\"pcCustomerId\":999}",null);
        assertThat(display(v).path("operatorDocumentChoiceVersion").asText()).isEqualTo(version);
        assertThat(display(v).path("operatorDocumentChoiceConfirmedVersion").asText()).isEqualTo(version);
        assertThat(display(v).path("pcCustomerId").asLong()).isEqualTo(v.chosen);
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).contains("operatorChoiceRecheckRequired");
    }

    @Test void newReceptionCannotImportClientSuppliedChoiceOrConfirmationVersions() throws Exception {
        Visit v=visit(false,"{\"mode\":\"PURCHASE\",\"operatorDocumentChoiceVersion\":\"forged\",\"operatorDocumentChoiceConfirmedVersion\":\"forged\"}");
        assertThat(display(v).has("operatorDocumentChoiceVersion")).isFalse();
        assertThat(display(v).has("operatorDocumentChoiceConfirmedVersion")).isFalse();
    }

    @ParameterizedTest @ValueSource(strings={"MISSING","INDIVIDUAL","SOLE_PROPRIETOR"})
    void currentIndividualChoiceCanRestoreMissingKindOrChangeIndividualRegistrationForm(String previousKind) throws Exception {
        Visit v=visit(false);choose(v,context(v),v.chosen).andExpect(status().isOk());
        String version=display(v).path("operatorDocumentChoiceVersion").asText();
        ObjectNode current=(ObjectNode)display(v);
        ObjectNode previous=(ObjectNode)current.path("partySelection");
        if("MISSING".equals(previousKind)) previous.remove("kind"); else previous.put("kind",previousKind);
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",current.toString(),v.id);
        String next="INDIVIDUAL".equals(previousKind)?"SOLE_PROPRIETOR":"INDIVIDUAL";
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("operatorDocumentChoiceVersion",version);
        body.set("selection",json.createObjectNode().put("kind",next));
        mvc.perform(post("/counter-agent/registration/select").header("X-Counter-Key",v.key)
            .contentType("application/json").content(body.toString()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.selection.kind").value(next));
        assertThat(display(v).path("operatorDocumentChoiceVersion").asText()).isEqualTo(version);
        assertThat(display(v).has("operatorDocumentChoiceConfirmedVersion")).isFalse();
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).contains("operatorChoiceRecheckRequired");
    }

    @Test void freshSelectKeepsTypedDeclarationAndPendingAuthorityButCannotSwitchToCompany() throws Exception {
        Visit v=visit(false);choose(v,context(v),v.chosen).andExpect(status().isOk());
        String version=display(v).path("operatorDocumentChoiceVersion").asText();
        registration.confirm(v.id,v.device,v.declared,version);resolve(v);
        String declared=jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.id);
        registration.select(v.id,v.device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null),version);
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.id)).isEqualTo(declared);
        assertThat(display(v).path("operatorDocumentChoiceVersion").asText()).isEqualTo(version);
        assertThat(display(v).has("operatorDocumentChoiceConfirmedVersion")).isFalse();
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).contains("operatorChoiceRecheckRequired");
        String before=snapshot(v);
        var body=json.createObjectNode().put("sessionId",v.id.toString()).put("operatorDocumentChoiceVersion",version);
        body.set("selection",json.createObjectNode().put("kind","CORPORATE"));
        mvc.perform(post("/counter-agent/registration/select").header("X-Counter-Key",v.key).contentType("application/json").content(body.toString())).andExpect(status().isConflict());
        assertThat(snapshot(v)).isEqualTo(before);
    }

    @ParameterizedTest @ValueSource(booleans={false,true})
    void legacyExplicitChoiceAttachesCurrentProofAndContinuesTheSameVisit(boolean historicalPlate) throws Exception {
        Visit v=legacyVisit();
        if(historicalPlate) {
            jdbc.update("UPDATE customers SET plate_no='7000',birth_date='1990-01-02' WHERE id=?",v.chosen);
            legacyHistory(v,"SAVED",false);
        }
        var master=demographics(v.chosen);String submitted=jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.id);
        int count=jdbc.queryForObject("SELECT count(*) FROM customers",Integer.class);
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        choose(v,context(v),v.chosen).andExpect(status().isOk());
        assertThat(sessions.find(v.id).orElseThrow().customerId()).isEqualTo(v.chosen);
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).contains("operatorChoiceRecheckRequired").doesNotContain("OPERATOR_ATTACHED");
        String version=display(v).path("operatorDocumentChoiceVersion").asText();
        var step=json.createObjectNode().put("sessionId",v.id.toString()).put("step","SIGNATURE")
            .put("submittedJson",json.writeValueAsString(java.util.Map.of("declared",v.declared))).put("operatorDocumentChoiceVersion",version);
        mvc.perform(post("/counter-agent/step").header("X-Counter-Key",v.key).contentType("application/json").content(step.toString())).andExpect(status().isConflict());
        var confirmed=json.createObjectNode().put("sessionId",v.id.toString()).put("operatorDocumentChoiceVersion",version);confirmed.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/confirm").header("X-Counter-Key",v.key).contentType("application/json").content(confirmed.toString())).andExpect(status().isOk());
        var result=resolve(v);
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(v.chosen);assertThat(result.basis()).isEqualTo("OPERATOR_ATTACHED");
        String retry=snapshot(v);choose(v,context(v),v.chosen).andExpect(status().isOk());assertThat(snapshot(v)).isEqualTo(retry);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH' AND actor_operator_id=1 AND actor_role='OPERATOR'",Integer.class,v.intake)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT id_birth_date FROM customer_id_documents WHERE customer_id=? AND side='FRONT'",java.time.LocalDate.class,v.chosen)).isEqualTo(java.time.LocalDate.of(1990,1,2));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers",Integer.class)).isEqualTo(count);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers WHERE merged_into_customer_id IS NOT NULL",Integer.class)).isZero();
        // The existing resolver deliberately expands a confirmed legacy surname, and nothing else.
        assertThat(master.get("name")).isEqualTo("合成");
        var expectedMaster=new java.util.HashMap<>(master);expectedMaster.put("name",v.declared.path("name").asText());
        assertThat(demographics(v.chosen)).isEqualTo(expectedMaster);
        assertThat(sessions.find(v.id).orElseThrow().plateNo()).isEqualTo("9539");
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.id)).isEqualTo(submitted);
        mvc.perform(post("/counter-agent/step").header("X-Counter-Key",v.key).contentType("application/json").content(step.toString())).andExpect(status().isNoContent());
        assertThat(sessions.find(v.id).orElseThrow().step()).isEqualTo("SIGNATURE");
        assertThat(sessions.find(v.id).orElseThrow().signedAt()).isNull();
    }

    @Test void legacyNeedsChoicePersistsOnlyCurrentEligibleCandidatesAndSurvivesBinder() throws Exception {
        Visit v=legacyVisit();assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        JsonNode blocked=json.readTree(sessions.find(v.id).orElseThrow().identityResolution());
        assertThat(blocked.path("documentResolution").path("state").asText()).isEqualTo("NEEDS_CHOICE");
        assertThat(blocked.path("documentResolution").path("intakeId").asLong()).isEqualTo(v.intake);
        assertThat(blocked.path("documentResolution").path("intakeSha256").asText()).isEqualTo(SHA);
        assertThat(blocked.path("pickedCustomerId").asLong()).isEqualTo(v.chosen);
        assertThat(blocked.path("operatorChoiceCandidateIds").isArray()).isTrue();
        assertThat(java.util.stream.StreamSupport.stream(blocked.path("operatorChoiceCandidateIds").spliterator(),false)
                .map(JsonNode::asLong).toList()).containsExactly(v.chosen);
        assertThat(blocked.path("operatorChoiceRecheckRequired").asBoolean()).isTrue();
        assertThat(blocked.path("documentResolution").path("customerId").isNull()).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id=?",Integer.class,v.chosen)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",Integer.class,v.intake)).isZero();
        new TransactionTemplate(transactions).execute(status->binder.bindIfPossible(v.id));
        assertThat(json.readTree(sessions.find(v.id).orElseThrow().identityResolution())).isEqualTo(blocked);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isConflict());
        var step=json.createObjectNode().put("sessionId",v.id.toString()).put("step","SIGNATURE")
            .put("submittedJson",json.writeValueAsString(java.util.Map.of("declared",v.declared)));
        mvc.perform(post("/counter-agent/step").header("X-Counter-Key",v.key).contentType("application/json").content(step.toString())).andExpect(status().isConflict());
    }

    @Test void currentUnresolvedLegacyProofBlocksAssociatedFormalCreateWithoutWrites() throws Exception {
        Visit v=legacyVisit();assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        String before=snapshot(v);
        var request=CreateSlipRequest.builder().customerId(v.chosen).customerName("合成 太郎").plateNo("9539")
            .operatorName("合成担当").slipType("PURCHASE").paymentMethod("CASH").counterSessionId(v.id)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(request))).andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("COUNTER_DOCUMENT_CHOICE_RECHECK_REQUIRED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips",Integer.class)).isZero();
        assertThat(snapshot(v)).isEqualTo(before);
    }

    @Test void legacyVisitWithoutStoredConflictIsRecognisedByPlateSurnameWithoutAChoicePage() throws Exception {
        // 🔴 大王 2026-10-22: 別の車号の同名「合成 太郎」が控えを持たない（無図）なら不確かな候補に数えない ——
        // 以前はこれが規則 R を止めて選択頁を出していた。今は車号＋姓で 1 人の「合成」をそのまま認める（選択頁なし）
        Visit v=legacyVisit();jdbc.update("DELETE FROM customer_id_documents");
        var result=resolve(v);
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(v.chosen);
        assertThat(result.basis()).isEqualTo("PLATE_SURNAME");
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).doesNotContain("NEEDS_CHOICE");
    }

    @Test void correctedNameUsesActualStableNumberAndPreservesTheRawArchive() throws Exception {
        Visit v=legacyVisit();ObjectNode raw=(ObjectNode)json.readTree(OCR);raw.put("name","別人 花子");
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",raw.toString(),v.intake);
        // 2026-10-11: 証件と違う氏名で確定できるのは氏名＋署名だけの受付（NAME_SIGN）。本人確認が要る受付では止まる
        ObjectNode nameSign=(ObjectNode)display(v);nameSign.put("identityCheck","NAME_SIGN");
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",nameSign.toString(),v.id);
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        choose(v,context(v),v.chosen).andExpect(status().isOk());
        String version=display(v).path("operatorDocumentChoiceVersion").asText();
        registration.confirm(v.id,v.device,v.declared,version);
        var result=resolve(v);assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(v.chosen);assertThat(result.basis()).isEqualTo("OPERATOR_ATTACHED");
        assertThat(jdbc.queryForObject("SELECT id_name FROM customer_id_documents WHERE customer_id=? AND side='FRONT'",String.class,v.chosen)).isEqualTo("別人 花子");
        assertThat(jdbc.queryForObject("SELECT ocr_json FROM customer_id_document_intake WHERE id=?",String.class,v.intake)).isEqualTo(raw.toString());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",Integer.class,v.intake)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers",Integer.class)).isEqualTo(2);
    }

    @Test void correctedNameWithoutStableNumberCannotManufactureFreshStrongProof() throws Exception {
        Visit v=legacyVisit();ObjectNode raw=(ObjectNode)json.readTree(OCR);raw.put("name","別人 花子").put("docType","OTHER");raw.remove("docNo");
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=?,doc_type='OTHER',doc_no=NULL WHERE id=?",raw.toString(),v.intake);
        // 番号が無いと別の車号の食い違う控えは引けない。同じ車号へ移して、選択頁が出る形（不確かな候補あり）を保つ（2026-10-22）
        jdbc.update("UPDATE customers SET plate_no='9539' WHERE id IN (SELECT customer_id FROM customer_id_documents)");
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        String before=snapshot(v);choose(v,context(v),v.chosen).andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("COUNTER_DOCUMENT_CHOICE_CHANGED"));
        assertThat(snapshot(v)).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",Integer.class,v.intake)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id=?",Integer.class,v.chosen)).isZero();
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).contains("NEEDS_CHOICE").doesNotContain("OPERATOR_ATTACHED");
    }

    @ParameterizedTest @ValueSource(strings={"DOB_CONFLICT","FRONT_DOB_CONFLICT","FRONT_NUMBER_CONFLICT","CROSS_TEST","COMPANY","MERGED","DIFFERENT_PLATE","NAME_NOT_PREFIX","PLATE_ZERO","VOID_HISTORY","TEST_HISTORY","NO_BIRTH","SHA","INTAKE","PICK_CHANGED","OTHER_OWNER","OTHER_TAB","SIGNED","SIGNATURE_ROW","SUBMITTED","SLIP","BACK","PENDING","UNREADABLE","TRUNCATED"})
    void legacyChoiceRejectsChangedOrUnqualifiedSourcesAtomically(String invalid) throws Exception {
        Visit v=legacyVisit();ObjectNode ctx=context(v);
        switch(invalid) {
            case "DOB_CONFLICT" -> jdbc.update("UPDATE customers SET birth_date='1980-01-02' WHERE id=?",v.chosen);
            case "FRONT_DOB_CONFLICT" -> {document(v.chosen);jdbc.update("UPDATE customer_id_documents SET id_birth_date='1980-01-02' WHERE customer_id=?",v.chosen);}
            case "FRONT_NUMBER_CONFLICT" -> {document(v.chosen);jdbc.update("UPDATE customer_id_documents SET doc_no='999999999999' WHERE customer_id=?",v.chosen);}
            case "CROSS_TEST" -> jdbc.update("UPDATE customers SET is_test=true WHERE id=?",v.chosen);
            case "COMPANY" -> jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?",v.chosen);
            case "MERGED" -> jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?",jdbc.queryForObject("SELECT id FROM customers WHERE id<>? LIMIT 1",Long.class,v.chosen),v.chosen);
            case "DIFFERENT_PLATE" -> jdbc.update("UPDATE customers SET plate_no='7000' WHERE id=?",v.chosen);
            case "NAME_NOT_PREFIX" -> jdbc.update("UPDATE customers SET name='別人' WHERE id=?",v.chosen);
            case "PLATE_ZERO" -> {jdbc.update("UPDATE customers SET name='合成 太郎',plate_no='0' WHERE id=?",v.chosen);jdbc.update("UPDATE counter_sessions SET plate_no='0' WHERE id=?",v.id);}
            case "VOID_HISTORY" -> {jdbc.update("UPDATE customers SET plate_no='7000' WHERE id=?",v.chosen);legacyHistory(v,"VOID",false);}
            case "TEST_HISTORY" -> {jdbc.update("UPDATE customers SET plate_no='7000' WHERE id=?",v.chosen);legacyHistory(v,"SAVED",true);}
            case "NO_BIRTH" -> jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",OCR.replace("1990-01-02",""),v.intake);
            case "SHA" -> jdbc.update("UPDATE customer_id_document_intake SET sha256=? WHERE id=?","b".repeat(64),v.intake);
            case "INTAKE" -> jdbc.update("UPDATE counter_sessions SET intake_id=NULL WHERE id=?",v.id);
            case "PICK_CHANGED" -> display(v,"{pcCustomerId}",String.valueOf(jdbc.queryForObject("SELECT id FROM customers WHERE id<>? LIMIT 1",Long.class,v.chosen)));
            case "OTHER_OWNER" -> jdbc.update("UPDATE counter_sessions SET operator_id=999 WHERE id=?",v.id);
            case "OTHER_TAB" -> ctx.put("pcTabKey","other-tab");
            case "SIGNED" -> jdbc.update("UPDATE counter_sessions SET signed_at=CURRENT_TIMESTAMP WHERE id=?",v.id);
            case "SIGNATURE_ROW" -> jdbc.update("INSERT INTO counter_signatures(id,session_id,stroke_json,image_png,image_width,image_height,point_count,stroke_count,duration_ms,has_pressure,input_kind,captured_at,created_at) VALUES (?,?,'[[1,2]]',?,1,1,1,1,1,false,'TOUCH',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",UUID.randomUUID(),v.id,new byte[]{1});
            case "SUBMITTED" -> jdbc.update("UPDATE counter_sessions SET submitted_at=CURRENT_TIMESTAMP WHERE id=?",v.id);
            case "SLIP" -> jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,999,1,CURRENT_TIMESTAMP)",v.id);
            case "BACK" -> jdbc.update("UPDATE customer_id_document_intake SET side='BACK' WHERE id=?",v.intake);
            case "PENDING" -> jdbc.update("UPDATE customer_id_document_intake SET ocr_status='PENDING' WHERE id=?",v.intake);
            case "UNREADABLE" -> jdbc.update("UPDATE customer_id_document_intake SET ocr_json=jsonb_set(ocr_json::jsonb,'{isReadable}','false')::text WHERE id=?",v.intake);
            case "TRUNCATED" -> jdbc.update("INSERT INTO customers(name,birth_date,customer_kind) SELECT '別人','1990-01-02','INDIVIDUAL' FROM generate_series(1,201)");
        }
        String before=snapshot(v);int status=List.of("OTHER_OWNER","OTHER_TAB").contains(invalid)?403:409;
        choose(v,ctx,v.chosen).andExpect(status().is(status));assertThat(snapshot(v)).isEqualTo(before);
    }

    @Test void legacyAuditFailureRollsBackCurrentArchiveAndPendingChoice() throws Exception {
        Visit v=legacyVisit();ObjectNode ctx=context(v);String before=snapshot(v);
        jdbc.execute("ALTER TABLE customer_id_document_audit ADD CONSTRAINT legacy_choice_audit_failure CHECK(action<>'ATTACH')");
        try {choose(v,ctx,v.chosen).andExpect(status().is5xxServerError());}
        finally {jdbc.execute("ALTER TABLE customer_id_document_audit DROP CONSTRAINT legacy_choice_audit_failure");}
        assertThat(snapshot(v)).isEqualTo(before);
    }

    @Test void legacyConcurrentChoicesHaveOneOwnerAndOneAttachAudit() throws Exception {
        Visit v=legacyVisit();long other=jdbc.queryForObject("SELECT id FROM customers WHERE id<>? LIMIT 1",Long.class,v.chosen);
        jdbc.update("UPDATE customers SET plate_no='9539' WHERE id=?",other);
        ObjectNode ctx=context(v);var start=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->{start.await();return choose(v,ctx.deepCopy(),v.chosen).andReturn().getResponse().getStatus();});
            var b=pool.submit(()->{start.await();return choose(v,ctx.deepCopy(),other).andReturn().getResponse().getStatus();});
            start.countDown();assertThat(List.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",Integer.class,v.intake)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers",Integer.class)).isEqualTo(2);
    }

    @ParameterizedTest @ValueSource(strings={"ORDER_NAME","DOCUMENT_NAME"})
    void differentConfirmedVisitorCanSignWithoutChangingOrArchivingEitherMaster(String nameChoice) throws Exception {
        Visit v=visit(false);
        jdbc.update("UPDATE customer_id_document_intake SET expires_on='2028-12-31' WHERE id=?",v.intake);
        var firstMaster=demographics(v.first);var secondMaster=demographics(v.chosen);
        documentNotUnique();
        int documents=jdbc.queryForObject("SELECT count(*) FROM customer_id_documents",Integer.class);
        ObjectNode request=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake)
            .put("intakeSha256",SHA).put("currentVisitOnly",true);
        request.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key)
            .contentType("application/json").content(request.toString()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("VISIT_ONLY"))
            .andExpect(jsonPath("$.customerId").value(v.first)).andExpect(jsonPath("$.documentId").doesNotExist());
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).contains("SEPARATE_VISITOR").doesNotContain("\"ONE\"","OPERATOR_ATTACHED");
        sessions.markStep(v.id,v.device,"SIGNATURE",json.writeValueAsString(java.util.Map.of("declared",v.declared)));
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",json.writeValueAsString(java.util.Map.of("declared",v.declared)));
        sessions.collect(v.id);
        String signedDisplay=jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id);
        String visitorVersion=display(v).path("currentTransactionVisitor").path("version").asText();
        String selectedName="ORDER_NAME".equals(nameChoice)?"誤選の別人":"合成 太郎";
        ObjectNode choice=json.createObjectNode().put("pcTabKey",TAB).put("visitorVersion",visitorVersion).putNull("expectedChoiceVersion").put("choice",nameChoice);
        mvc.perform(post("/counter/sessions/"+v.id+"/display-name-choice").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(choice.toString())).andExpect(status().isOk()).andExpect(jsonPath("$.name").value(selectedName));
        String nameVersion=display(v).path("transactionDisplayNameChoice").path("version").asText();
        var save=CreateSlipRequest.builder().customerId(v.first).customerName(selectedName).plateNo("9539")
            .operatorName("合成担当").clientRequestKey(UUID.randomUUID().toString()).counterSessionId(v.id).counterNameChoiceVersion(nameVersion).counterPcTabKey(TAB).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
        // 新受付では旧氏名二択だけでなく、住所を含めて明示選択する。
        adoptProfileChoicesIntoSave(v,save,"ORDER_NAME".equals(nameChoice)?"REGISTERED":"CONFIRMED_IDENTITY","CONFIRMED_IDENTITY");
        String otherToken="Bearer "+auth.getJwtUtil().generateToken(2L,"他の合成担当","ADMIN",epochs.currentFresh());
        mvc.perform(post("/slips").header("Authorization",otherToken).contentType("application/json").content(json.writeValueAsString(save)))
            .andExpect(status().isForbidden());
        for(String wrongType:new String[]{"sale"," SALE ",null}) {
            save.setSlipType(wrongType);
            mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(save)))
                .andExpect(status().isConflict());
        }
        save.setSlipType("PURCHASE");
        var saveResult=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(save)))
            .andExpect(status().isCreated()).andReturn();
        var saved=json.readValue(saveResult.getResponse().getContentAsString(),com.scrapmetalrecycling.dto.SlipDTO.class);
        mvc.perform(post("/slips").header("Authorization",otherToken).contentType("application/json").content(json.writeValueAsString(save)))
            .andExpect(status().isForbidden());
        save.setCounterSessionId(null);
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(save)))
            .andExpect(status().isConflict());
        save.setCounterSessionId(v.id);
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(save)))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.id").value(saved.getId()));
        long oldSlip=jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status,slip_type,is_test) VALUES (900001,CURRENT_TIMESTAMP,?,?,?,'SAVED','PURCHASE',false) RETURNING id",Long.class,v.first,selectedName,"9539");
        String beforeHistoricalAttempt=snapshot(v);
        mvc.perform(post("/counter/sessions/"+v.id+"/attach-slip").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.createObjectNode().put("slipId",oldSlip).put("pcTabKey",TAB).toString()))
            .andExpect(status().isConflict());
        assertThat(snapshot(v)).isEqualTo(beforeHistoricalAttempt);
        var oldBefore=jdbc.queryForMap("SELECT * FROM slips WHERE id=?",oldSlip);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/slips/"+oldSlip)
            .header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(save)))
            .andExpect(status().isConflict());
        assertThat(jdbc.queryForMap("SELECT * FROM slips WHERE id=?",oldSlip)).isEqualTo(oldBefore);
        mvc.perform(post("/counter/sessions/"+v.id+"/attach-slip").header("Authorization",otherToken)
            .contentType("application/json").content(json.createObjectNode().put("slipId",saved.getId()).put("pcTabKey",TAB).toString()))
            .andExpect(status().isForbidden());
        mvc.perform(post("/counter/sessions/"+v.id+"/attach-slip").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.createObjectNode().put("slipId",saved.getId()).put("pcTabKey",TAB).toString()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.attempted").value(false));
        assertThat(jdbc.queryForMap("SELECT customer_id,customer_name,plate_no,payment_method,total_amount FROM slips WHERE id=?",saved.getId()))
            .containsEntry("customer_id",v.first).containsEntry("customer_name",selectedName).containsEntry("plate_no","9539").containsEntry("payment_method","CASH");
        assertThat(jdbc.queryForMap("SELECT counterparty_name,counterparty_address,counterparty_phone,id_front_intake_id FROM slip_legal_ledger WHERE slip_id=?",saved.getId()))
            .containsEntry("counterparty_name","合成 太郎").containsEntry("counterparty_address","現在の訂正済申告住所")
            .containsEntry("counterparty_phone","000-0000-0011").containsEntry("id_front_intake_id",v.intake);
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id)).isEqualTo(signedDisplay);
        byte[] pdf=prints.renderPrintPdf(saved.getId(),false,"合成担当");
        assertThat(signatures.signatureForSlip(saved.getId())).isPresent();
        try(var document=new com.itextpdf.kernel.pdf.PdfDocument(new com.itextpdf.kernel.pdf.PdfReader(new java.io.ByteArrayInputStream(pdf)))) {
            assertThat(java.text.Normalizer.normalize(com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor.getTextFromPage(document.getPage(1)),java.text.Normalizer.Form.NFKC))
                .contains(java.text.Normalizer.normalize(selectedName,java.text.Normalizer.Form.NFKC));
            var images=document.getPage(1).getResources().getResource(com.itextpdf.kernel.pdf.PdfName.XObject);
            boolean inkFound=false;
            for(var key:images.keySet()) {
                var stream=images.getAsStream(key);
                if(stream==null || !com.itextpdf.kernel.pdf.PdfName.Image.equals(stream.getAsName(com.itextpdf.kernel.pdf.PdfName.Subtype))) continue;
                var ink=new com.itextpdf.kernel.pdf.xobject.PdfImageXObject(stream).getBufferedImage();
                int black=0;for(int y=0;y<ink.getHeight();y++) for(int x=0;x<ink.getWidth();x++) if((ink.getRGB(x,y)&0xffffff)==0) black++;
                if(ink.getWidth()<=8 && ink.getHeight()<=8 && black==6) inkFound=true;
            }
            assertThat(inkFound).as("actual synthetic visitor ink embedded in order PDF").isTrue();
        }
        assertThat(demographics(v.first)).isEqualTo(firstMaster);assertThat(demographics(v.chosen)).isEqualTo(secondMaster);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents",Integer.class)).isEqualTo(documents);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake)).isNull();
        assertThat(sessions.idDocumentHandover(v.id)).isEmpty();
        jdbc.update("UPDATE counter_sessions SET expires_at=CURRENT_TIMESTAMP-interval '1 hour',status='EXPIRED' WHERE id=?",v.id);
        jdbc.update("UPDATE customers SET merged_into_customer_id=?,customer_kind='CORPORATE' WHERE id=?",v.chosen,v.first);
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=?,doc_no='999999999999',expires_on='2030-12-31' WHERE id=?",OCR.replace("1990-01-02","1980-01-02").replace("合成 太郎","後日の別人"),v.intake);
        ledger.upsertFor(saved.getId(),SlipLegalLedgerService.Origin.WEB,"合成再構築");
        assertThat(jdbc.queryForMap("SELECT counterparty_kind,counterparty_name,counterparty_address,counterparty_phone,frozen_birth_date,frozen_id_doc_no,id_doc_expires_on FROM slip_legal_ledger WHERE slip_id=?",saved.getId()))
            .containsEntry("counterparty_kind","INDIVIDUAL")
            .containsEntry("counterparty_name","合成 太郎").containsEntry("counterparty_address","現在の訂正済申告住所")
            .containsEntry("counterparty_phone","000-0000-0011").containsEntry("frozen_birth_date",java.sql.Date.valueOf("1990-01-02"))
            .containsEntry("frozen_id_doc_no","123456789012").containsEntry("id_doc_expires_on",java.sql.Date.valueOf("2028-12-31"));
    }

    @ParameterizedTest @ValueSource(strings={"BEFORE_COLLECT","AFTER_COLLECT"})
    void completedSignedVisitCanBeCollectedAndSavedAfterTheActivityDeadline(String expiryStage) throws Exception {
        Visit v=visit(false);resolveVisit(v);
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);
        sessions.confirm(v.id,v.device,envelope,"DETAILS");
        assertThat(sessions.find(v.id).orElseThrow().status()).isEqualTo("COMPLETED");
        String signedDisplay=jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id);
        var masterBefore=demographics(v.first);
        if("AFTER_COLLECT".equals(expiryStage)) sessions.collect(v.id);
        jdbc.update("UPDATE counter_sessions SET expires_at=? WHERE id=?",
            java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")).minusMinutes(1),v.id);
        if("BEFORE_COLLECT".equals(expiryStage)) sessions.collect(v.id);
        ObjectNode choice=json.createObjectNode().put("pcTabKey",TAB)
            .put("visitorVersion",display(v).path("currentTransactionVisitor").path("version").asText())
            .putNull("expectedChoiceVersion").put("choice","ORDER_NAME");
        mvc.perform(post("/counter/sessions/"+v.id+"/display-name-choice").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(choice.toString())).andExpect(status().isOk());
        String choiceVersion=display(v).path("transactionDisplayNameChoice").path("version").asText();
        var save=CreateSlipRequest.builder().customerId(v.first).customerName("誤選の別人").plateNo("9539")
            .operatorName("合成担当").clientRequestKey(UUID.randomUUID().toString()).counterSessionId(v.id)
            .counterNameChoiceVersion(choiceVersion).counterPcTabKey(TAB).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
        adoptProfileChoicesIntoSave(v,save,"REGISTERED","CONFIRMED_IDENTITY");
        var result=mvc.perform(post("/slips").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.writeValueAsString(save))).andExpect(status().isCreated()).andReturn();
        long slipId=json.readTree(result.getResponse().getContentAsString()).path("id").asLong();
        mvc.perform(post("/counter/sessions/"+v.id+"/attach-slip").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.createObjectNode().put("slipId",slipId).put("pcTabKey",TAB).toString()))
            .andExpect(status().isOk());
        assertThat(signatures.signatureForSlip(slipId)).isPresent();
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id)).isEqualTo(signedDisplay);
        assertThat(demographics(v.first)).isEqualTo(masterBefore);
        assertThat(jdbc.queryForMap("SELECT customer_id,customer_name,plate_no,payment_method FROM slips WHERE id=?",slipId))
            .containsEntry("customer_id",v.first).containsEntry("customer_name","誤選の別人")
            .containsEntry("plate_no","9539").containsEntry("payment_method","CASH");
    }

    @Test void aCompletedTimestampWithoutInkStillCannotAuthorizeANameChoice() throws Exception {
        Visit v=visit(false);resolveVisit(v);
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED',submitted_at=CURRENT_TIMESTAMP,signed_at=CURRENT_TIMESTAMP,collected_at=CURRENT_TIMESTAMP,expires_at=? WHERE id=?",
            java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")).minusMinutes(1),v.id);
        ObjectNode choice=json.createObjectNode().put("pcTabKey",TAB)
            .put("visitorVersion",display(v).path("currentTransactionVisitor").path("version").asText())
            .putNull("expectedChoiceVersion").put("choice","ORDER_NAME");
        mvc.perform(post("/counter/sessions/"+v.id+"/display-name-choice").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(choice.toString())).andExpect(status().isConflict());
        assertThat(display(v).has("transactionDisplayNameChoice")).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isZero();
    }

    /**
     * 🔴 本番 No.102801（2026-11-07）・No.102310（10-30）: 先に保存した伝票を OCR へ渡し、本次の来店者（SEPARATE_VISITOR）になると、
     * 「本次の署名から保存された伝票」の一覧に入らず、結び付けが毎回 409 → 署名が紙に載らない。
     * 渡した時に PC のタブの保存済み伝票を控え、その伝票だけ結べるようにする。
     */
    @Test void aSlipSavedBeforeHandoffGetsTheSeparateVisitorsSignature() throws Exception {
        long[] saved=new long[1];
        afterHandoff=(id,customer)->{saved[0]=presavedSlip(customer);sessions.noteHandoffSlips(id,List.of(saved[0]));};
        Visit v=visit(false);long slip=saved[0];
        signAsSeparateVisitor(v);
        mvc.perform(post("/counter/sessions/"+v.id+"/attach-slip").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.createObjectNode().put("slipId",slip).put("pcTabKey",TAB).toString()))
            .andExpect(status().isOk());
        assertThat(signatures.signatureForSlip(slip)).isPresent();
        // 台帳は署名した本人（登録側の別人の住所を載せない）
        assertThat(jdbc.queryForMap("SELECT counterparty_name,counterparty_address,id_front_intake_id FROM slip_legal_ledger WHERE slip_id=?",slip))
            .containsEntry("counterparty_name","合成 太郎").containsEntry("counterparty_address","現在の訂正済申告住所").containsEntry("id_front_intake_id",v.intake);
        assertThat(prints.renderPrintPdf(slip,false,"合成担当")).startsWith("%PDF".getBytes());
    }
    /** 控えるのは同じ客の未印刷の買取だけ。別の客・印刷済み・他の受付に結ばれた伝票は、PC が送ってきても控えない */
    @Test void handoffOnlyNotesThisCustomersUnprintedPurchaseSlips() throws Exception {
        long[] slips=new long[4];
        afterHandoff=(id,customer)->{
            long other=customers.create(CustomerDTO.builder().name("別の合成客").plateNo("9539").customerKind("INDIVIDUAL").build()).getId();
            slips[0]=handoffSlip(900102,other);
            slips[1]=handoffSlip(900103,customer);jdbc.update("UPDATE slips SET status='PRINTED' WHERE id=?",slips[1]);
            slips[2]=handoffSlip(900104,customer);jdbc.update("UPDATE slips SET slip_type='SALE' WHERE id=?",slips[2]);
            slips[3]=handoffSlip(900105,customer);
            sessions.noteHandoffSlips(id,List.of(slips[0],slips[1],slips[2]));
            assertThat(jdbc.queryForObject("SELECT COALESCE(jsonb_array_length(display_json::jsonb->'transactionVisitorSavedSlips'),0)>0 FROM counter_sessions WHERE id=?",Boolean.class,id)).isFalse();
        };
        Visit v=visit(false);
        signAsSeparateVisitor(v);
        for(long slip:slips) {
            mvc.perform(post("/counter/sessions/"+v.id+"/attach-slip").header("Authorization",token("OPERATOR"))
                .contentType("application/json").content(json.createObjectNode().put("slipId",slip).put("pcTabKey",TAB).toString()))
                .andExpect(status().isConflict());
            assertThat(signatures.signatureForSlip(slip)).isEmpty();
        }
    }
    /** 本物の「OCR へ渡す」要求で控えられる。存在しない番号が混ざっても渡すことは失敗にしない */
    @Test void handoffRequestNotesSavedSlipsAndNeverFailsBecauseOfThem() throws Exception {
        Visit v=visit(false);
        long slip=presavedSlip(v.first);
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?",v.id);
        var body=json.createObjectNode().put("deviceId",v.device.toString()).put("pcTabKey",TAB).put("plateNo","9539").put("customerId",v.first);
        body.putArray("savedSlipIds").add(slip).add(999_999_999L);
        String created=mvc.perform(post("/counter/sessions").header("Authorization",token("OPERATOR")).contentType("application/json").content(body.toString()))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        UUID next=UUID.fromString(json.readTree(created).path("sessionId").asText());
        var saved=json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,next)).path("transactionVisitorSavedSlips");
        assertThat(saved.size()).isEqualTo(1);
        assertThat(saved.get(0).asLong()).isEqualTo(slip);
    }
    /** PC が「OCR へ渡す」と同時に控える場面（受付を作った直後）を試験で作る */
    private java.util.function.BiConsumer<UUID,Long> afterHandoff;
    /** 渡す前に PC が保存した伝票（受付を指さない普通の保存） */
    private long presavedSlip(long customer) {
        try {
            var save=CreateSlipRequest.builder().customerId(customer).customerName("合成 太郎").plateNo("9539")
                .operatorName("合成担当").clientRequestKey(UUID.randomUUID().toString()).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                    .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
            String body=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(save)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
            return json.readTree(body).path("id").asLong();
        } catch (Exception e) { throw new IllegalStateException(e); }
    }
    private long handoffSlip(int slipNo,long customer) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status,slip_type,is_test) VALUES (?,CURRENT_TIMESTAMP,?,'合成 太郎','9539','SAVED','PURCHASE',false) RETURNING id",Long.class,slipNo,customer);
    }
    private void signAsSeparateVisitor(Visit v) throws Exception {
        jdbc.update("UPDATE customer_id_document_intake SET expires_on='2028-12-31' WHERE id=?",v.intake);
        documentNotUnique();
        ObjectNode request=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake)
            .put("intakeSha256",SHA).put("currentVisitOnly",true);
        request.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key)
            .contentType("application/json").content(request.toString()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("VISIT_ONLY"));
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);
        sessions.collect(v.id);
    }
    @Test void sameNameDifferentAddressVisitorCanSignWithoutUpdatingTheRegisteredCustomer() throws Exception {
        Visit v=visit(false);
        jdbc.update("DELETE FROM customer_id_documents");document(v.first);
        jdbc.update("UPDATE customers SET name='合成 太郎',address='変更前の登録住所' WHERE id=?",v.first);
        jdbc.update("UPDATE customers SET name='無関係な合成顧客' WHERE id=?",v.chosen);
        var masterBefore=demographics(v.first);
        documentNotUnique();
        int documents=jdbc.queryForObject("SELECT count(*) FROM customer_id_documents",Integer.class);
        resolveVisit(v);
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);
        assertThat(sessions.find(v.id).orElseThrow().signedAt()).isNotNull();
        assertThat(demographics(v.first)).isEqualTo(masterBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents",Integer.class)).isEqualTo(documents);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake)).isNull();
        assertThat(display(v).path("currentTransactionVisitor").path("person").path("address").asText())
            .isEqualTo(v.declared.path("address").asText());
    }

    /**
     * 🔴 車号の無い受付（plate_no が SQL NULL）でも、本次の来店者は署名へ進める（2026-10-10 P0 一页纸③）。
     * 以前は記録時に JSON の null を書き、照合で {@code NullNode.asText()=="null"} と SQL NULL を比べて永久に不一致 →
     * 署名の段で必ず 409 COUNTER_VISITOR_CHANGED だった。
     */
    @Test void aVisitWithoutPlateNumberCanStillSignAsTheCurrentVisitor() throws Exception {
        Visit v=visit(false);
        jdbc.update("DELETE FROM customer_id_documents");document(v.first);
        jdbc.update("UPDATE customers SET name='合成 太郎',address='変更前の登録住所' WHERE id=?",v.first);
        jdbc.update("UPDATE customers SET name='無関係な合成顧客' WHERE id=?",v.chosen);
        jdbc.update("UPDATE counter_sessions SET plate_no=NULL WHERE id=?",v.id);
        resolveVisit(v);
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);
        assertThat(sessions.find(v.id).orElseThrow().signedAt()).isNotNull();
        assertThat(display(v).path("currentTransactionVisitor").path("plateNo").isNull()).isTrue();
    }

    /** 🔴 車号の無い来店者は署名・収下の後、伝票（車号 null／空）も保存できる —— 今の受付（表示資料の選択あり・:236 の照合） */
    @ParameterizedTest @ValueSource(strings={"NULL","EMPTY"})
    void aVisitWithoutPlateNumberCanSaveItsSlipThroughTheProfileChoice(String plate) throws Exception {
        Visit v=visit(false,"{\"mode\":\"PURCHASE\"}",false,"合成 太郎","現在の訂正済申告住所");
        jdbc.update("DELETE FROM customer_id_documents");
        // 派単から車号の無い受付（派単時の表示資料の種は車号 null を "" で控える ＝ vehicle(display,null)）
        jdbc.update("UPDATE counter_sessions SET plate_no=NULL, display_json=jsonb_set(display_json::jsonb,'{transactionProfileSeed,vehicle,plateNo}','\"\"')::text WHERE id=?",v.id);
        sessions.markStep(v.id,v.device,"PROFILE",json.writeValueAsString(java.util.Map.of("declared",v.declared)));
        registration.select(v.id,v.device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        registration.confirm(v.id,v.device,v.declared);
        resolveVisit(v);
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
        ObjectNode context=profileContext(v);
        var save=profileSave(v,(ObjectNode)context.path("transactionProfileChoice"),context);
        save.setPlateNo("NULL".equals(plate)?null:"");
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated());
    }

    /** 🔴 同じく、表示資料の選択が無い旧い受付（氏名二択だけ・:206 の照合）でも車号 null／空で保存できる */
    @ParameterizedTest @ValueSource(strings={"NULL","EMPTY"})
    void aLegacyVisitWithoutPlateNumberCanSaveItsSlipThroughTheNameChoice(String plate) throws Exception {
        Visit v=visit(false);
        jdbc.update("UPDATE counter_sessions SET plate_no=NULL WHERE id=?",v.id);
        documentNotUnique();
        ObjectNode request=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake)
            .put("intakeSha256",SHA).put("currentVisitOnly",true);
        request.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key)
            .contentType("application/json").content(request.toString())).andExpect(status().isOk()).andExpect(jsonPath("$.state").value("VISIT_ONLY"));
        sessions.markStep(v.id,v.device,"SIGNATURE",json.writeValueAsString(java.util.Map.of("declared",v.declared)));
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",json.writeValueAsString(java.util.Map.of("declared",v.declared)));
        sessions.collect(v.id);
        // 表示資料の選択（transactionProfileSeed）を持たない旧い受付の形にする —— 保存の照合は来店者の側（:206）を通る
        jdbc.update("UPDATE counter_sessions SET display_json=(display_json::jsonb - 'transactionProfileSeed' - 'transactionProfileChoice')::text WHERE id=?",v.id);
        String visitorVersion=display(v).path("currentTransactionVisitor").path("version").asText();
        ObjectNode choice=json.createObjectNode().put("pcTabKey",TAB).put("visitorVersion",visitorVersion).putNull("expectedChoiceVersion").put("choice","DOCUMENT_NAME");
        mvc.perform(post("/counter/sessions/"+v.id+"/display-name-choice").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(choice.toString())).andExpect(status().isOk());
        String nameVersion=display(v).path("transactionDisplayNameChoice").path("version").asText();
        var save=CreateSlipRequest.builder().customerId(v.first).customerName("合成 太郎").plateNo("NULL".equals(plate)?null:"")
            .operatorName("合成担当").clientRequestKey(UUID.randomUUID().toString()).counterSessionId(v.id).counterNameChoiceVersion(nameVersion).counterPcTabKey(TAB).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(save)))
            .andExpect(status().isCreated());
    }

    @ParameterizedTest @CsvSource({"LEGACY,false","LEGACY,true","AMBIGUOUS,false","AMBIGUOUS,true"})
    void sameProfileWithoutUniqueArchivedProofCanSignAndSaveWithoutClaimingMasterIdentity(String evidence,boolean testMode) throws Exception {
        Visit v=visit(false,"{\"mode\":\"PURCHASE\"}",true,"合成 太郎","現在の訂正済申告住所");
        jdbc.update("DELETE FROM customer_id_documents");
        if("AMBIGUOUS".equals(evidence)) {document(v.first);document(v.chosen);}
        if(testMode) {
            jdbc.update("UPDATE customers SET is_test=true WHERE id IN (?,?)",v.first,v.chosen);
            jdbc.update("UPDATE customer_id_documents SET is_test=true");
            jdbc.update("UPDATE customer_id_document_intake SET is_test=true WHERE id=?",v.intake);
            jdbc.update("UPDATE counter_sessions SET test_mode=true WHERE id=?",v.id);
            jdbc.update("UPDATE counter_shifts SET mode='TEST' WHERE id=(SELECT shift_id FROM counter_devices WHERE id=?)",v.device);
        }
        documentNotUnique();
        var master=demographics(v.first);int documents=jdbc.queryForObject("SELECT count(*) FROM customer_id_documents",Integer.class);
        // Same confirmed name/address is not sufficient archived proof. The strict resolver remains unresolved.
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        resolveVisit(v);
        var frozen=display(v).path("currentTransactionVisitor");
        assertThat(frozen.path("accountId").asLong()).isEqualTo(v.first);
        assertThat(frozen.path("testMode").asBoolean()).isEqualTo(testMode);
        assertThat(frozen.path("intakeId").asLong()).isEqualTo(v.intake);
        assertThat(frozen.path("sha256").asText()).isEqualTo(SHA);
        assertThat(frozen.path("person")).isEqualTo(display(v).path("partySelection").path("person"));
        assertThat(display(v).path("pcCustomerId").asLong()).isEqualTo(v.first);
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).contains("SEPARATE_VISITOR").doesNotContain("\"ONE\"","OPERATOR_ATTACHED");
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
        ObjectNode context=profileContext(v);
        assertThat(context.path("ready").asBoolean()).isTrue();
        assertThat(context.path("transactionProfileChoice").path("generatedBy").asText()).isEqualTo("UNCHANGED_DEFAULT");
        var save=profileSave(v,(ObjectNode)context.path("transactionProfileChoice"),context);
        var response=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated()).andReturn();
        long slipId=json.readTree(response.getResponse().getContentAsString()).path("id").asLong();
        sessions.attachSlip(v.id,slipId);
        assertThat(signatures.signatureForSlip(slipId)).isPresent();
        assertThat(prints.renderPrintPdf(slipId,false,"合成担当")).startsWith("%PDF".getBytes());
        assertThat(demographics(v.first)).isEqualTo(master);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents",Integer.class)).isEqualTo(documents);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake)).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",Integer.class,v.intake)).isZero();
        assertThat(sessions.find(v.id).orElseThrow().plateNo()).isEqualTo("9539");
    }

    @Test void unchangedKnownPersonalNameKeepsItsExistingVerifiedDocumentPath() throws Exception {
        Visit v=visit(false);jdbc.update("DELETE FROM customer_id_documents");document(v.first);
        jdbc.update("UPDATE customers SET name='合成 太郎',address=? WHERE id=?",v.declared.path("address").asText(),v.first);
        jdbc.update("UPDATE customers SET name='無関係な合成顧客' WHERE id=?",v.chosen);
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",SHA).put("currentVisitOnly",true);
        body.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json")
            .content(body.toString())).andExpect(status().isOk()).andExpect(jsonPath("$.state").value("EXISTING"));
        assertThat(display(v).has("currentTransactionVisitor")).isFalse();
        assertThat(sessions.find(v.id).orElseThrow().identityResolution()).contains("\"ONE\"");
    }

    @ParameterizedTest @ValueSource(strings={"SIGNATURE"," signature ","DETAILS"," details "})
    void timestampOnlyCompletionDoesNotReplaceAnActualSignature(String step) throws Exception {
        Visit v=visit(false);resolveVisit(v);
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        mvc.perform(post("/counter-agent/confirm").header("X-Counter-Key",v.key).contentType("application/json")
            .content(json.createObjectNode().put("sessionId",v.id.toString()).put("step",step).put("submittedJson",envelope).toString()))
            .andExpect(status().isConflict());
        assertThat(sessions.find(v.id).orElseThrow().signedAt()).isNull();
        jdbc.update("UPDATE counter_sessions SET signed_at=CURRENT_TIMESTAMP,collected_at=CURRENT_TIMESTAMP WHERE id=?",v.id);
        ObjectNode choice=json.createObjectNode().put("pcTabKey",TAB).put("visitorVersion",display(v).path("currentTransactionVisitor").path("version").asText())
            .putNull("expectedChoiceVersion").put("choice","ORDER_NAME");
        mvc.perform(post("/counter/sessions/"+v.id+"/display-name-choice").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(choice.toString())).andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isZero();
        assertThat(display(v).has("transactionDisplayNameChoice")).isFalse();
    }

    @ParameterizedTest @ValueSource(strings={"SHA","OCR","IMAGE","INTAKE","PICKED","DEVICE","OWNER","TAB","CANCELLED","EXPIRED","DECLARED","KIND","SCOPE","ATTACHED","MERGED","CORPORATE"})
    void independentVisitorCannotSignAfterItsActualSourceChanges(String invalid) throws Exception {
        Visit v=visit(false);resolveVisit(v);
        sessions.markStep(v.id,v.device,"SIGNATURE",json.writeValueAsString(java.util.Map.of("declared",v.declared)));
        String signedDisplay=display(v).toString();
        switch(invalid) {
            case "SHA" -> jdbc.update("UPDATE customer_id_document_intake SET sha256=? WHERE id=?","b".repeat(64),v.intake);
            case "OCR" -> jdbc.update("UPDATE customer_id_document_intake SET ocr_json=jsonb_set(ocr_json::jsonb,'{address}','\"変更住所\"')::text WHERE id=?",v.intake);
            case "IMAGE" -> jdbc.update("UPDATE customer_id_document_intake SET image_bytes=? WHERE id=?",new byte[]{2},v.intake);
            case "INTAKE" -> jdbc.update("UPDATE counter_sessions SET intake_id=NULL WHERE id=?",v.id);
            case "PICKED" -> display(v,"{pcCustomerId}",Long.toString(v.chosen));
            case "DEVICE" -> display(v,"{currentTransactionVisitor,deviceId}","\"other-device\"");
            case "OWNER" -> jdbc.update("UPDATE counter_sessions SET operator_id=999 WHERE id=?",v.id);
            case "TAB" -> jdbc.update("UPDATE counter_sessions SET pc_tab_key='other-tab' WHERE id=?",v.id);
            case "CANCELLED" -> jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?",v.id);
            case "EXPIRED" -> jdbc.update("UPDATE counter_sessions SET expires_at=CURRENT_TIMESTAMP-interval '1 minute' WHERE id=?",v.id);
            case "DECLARED" -> jdbc.update("UPDATE counter_sessions SET submitted_json=jsonb_set(submitted_json::jsonb,'{declared,name}','\"変更氏名\"')::text WHERE id=?",v.id);
            case "KIND" -> display(v,"{partySelection,kind}","\"CORPORATE\"");
            case "SCOPE" -> jdbc.update("UPDATE customer_id_document_intake SET is_test=true WHERE id=?",v.intake);
            case "ATTACHED" -> jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?,attached_at=CURRENT_TIMESTAMP WHERE id=?",v.chosen,v.intake);
            case "MERGED" -> jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?",v.chosen,v.first);
            case "CORPORATE" -> jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?",v.first);
        }
        String before=snapshot(v);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,signedDisplay).toString())).andExpect(status().is(List.of("CANCELLED","EXPIRED").contains(invalid)?404:409));
        assertThat(snapshot(v)).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isZero();
    }

    @Test void displayNameChoicesUseCurrentOwnerTabAndCasAndNeverGrantMasterWrites() throws Exception {
        Visit v=visit(false);resolveVisit(v);
        sessions.markStep(v.id,v.device,"SIGNATURE",json.writeValueAsString(java.util.Map.of("declared",v.declared)));
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",json.writeValueAsString(java.util.Map.of("declared",v.declared)));sessions.collect(v.id);
        ObjectNode choice=json.createObjectNode().put("pcTabKey",TAB)
            .put("visitorVersion",display(v).path("currentTransactionVisitor").path("version").asText()).putNull("expectedChoiceVersion");
        String route="/counter/sessions/"+v.id+"/display-name-choice";
        mvc.perform(post(route).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(choice.deepCopy().put("pcTabKey","other-tab").put("choice","ORDER_NAME").toString())).andExpect(status().isForbidden());
        String before=snapshot(v);var start=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->{start.await();return mvc.perform(post(route).header("Authorization",token("OPERATOR")).contentType("application/json")
                .content(choice.deepCopy().put("choice","ORDER_NAME").toString())).andReturn().getResponse().getStatus();});
            var b=pool.submit(()->{start.await();return mvc.perform(post(route).header("Authorization",token("OPERATOR")).contentType("application/json")
                .content(choice.deepCopy().put("choice","DOCUMENT_NAME").toString())).andReturn().getResponse().getStatus();});
            start.countDown();assertThat(List.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
        }
        String after=snapshot(v);
        mvc.perform(post(route).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(choice.put("choice","DOCUMENT_NAME").toString())).andExpect(status().isConflict());
        assertThat(snapshot(v)).isEqualTo(after).isNotEqualTo(before);
        assertThat(org.assertj.core.api.Assertions.catchThrowable(()->sessions.attachIntake(v.id,v.device,v.intake))).isNotNull();
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/customers/"+v.first+"/declared-fields")
            .header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.createObjectNode().put("counterSessionId",v.id.toString()).put("phone","000-0000-0001").toString()))
            .andExpect(status().isConflict());
        assertThat(demographics(v.first).get("phone")).isNull();
    }

    @org.springframework.beans.factory.annotation.Autowired com.scrapmetalrecycling.service.CounterSeparateVisitorService visitors96;
    private void resolveExpect(Visit v,String state) throws Exception {
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",SHA).put("currentVisitOnly",true);
        body.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json")
            .content(body.toString())).andExpect(status().isOk()).andExpect(jsonPath("$.state").value(state));
    }
    private JsonNode identity96(Visit v) throws Exception {
        return json.readTree(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,v.id));
    }
    private long sessionCustomer(Visit v) {
        return jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.id);
    }
    private static final com.scrapmetalrecycling.dto.CurrentActor ACTOR96=new com.scrapmetalrecycling.dto.CurrentActor(1L,null,"合成担当","OPERATOR",java.util.Set.of());

    @Test void ruling96UniqueDocumentSwitchesToThatCustomerAndRemembersA() throws Exception {
        Visit v=visit(false);
        resolveExpect(v,"EXISTING");
        assertThat(sessionCustomer(v)).isEqualTo(v.chosen);
        assertThat(identity96(v).path("swappedFrom").path("customerId").asLong()).isEqualTo(v.first);
        assertThat(identity96(v).path("swappedFrom").path("created").asBoolean()).isFalse();
        assertThat(identity96(v).has("pickedCustomerId")).isFalse();
        assertThat(demographics(v.first).get("phone")).isNull();
    }
    @Test void ruling96NobodyOnTheDocumentCreatesANewCustomerAndLeavesAAlone() throws Exception {
        Visit v=visit(false);
        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=?",v.chosen);
        var a=demographics(v.first);
        resolveExpect(v,"CREATED");
        long b=sessionCustomer(v);
        assertThat(b).isNotIn(v.first,v.chosen);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,b)).isEqualTo("合成 太郎");
        assertThat(identity96(v).path("swappedFrom").path("created").asBoolean()).isTrue();
        assertThat(demographics(v.first)).isEqualTo(a);
    }
    @Test void ruling96SameNameWithAnotherAddressStaysOnA() throws Exception {
        Visit v=visit(false,"{\"mode\":\"PURCHASE\",\"total\":1000,\"items\":[{\"productName\":\"合成鉄\",\"unitPrice\":100}]}",true,"合成 太郎","別の登録住所");
        resolveExpect(v,"VISIT_ONLY");
        assertThat(sessionCustomer(v)).isEqualTo(v.first);
        assertThat(identity96(v).has("swappedFrom")).isFalse();
    }
    /**
     * #1362 A 審: 受付の kind が個人でも、PC で選んだ A が法人・個人事業主・登録番号ありなら替えない（運転手が iPad を個人のまま進める便）。
     * 証件の主档が居ても居なくても同じで、運転手の主档を作らない。法人 A は main と同じく受付が断る（PC で選び直す）。それ以外は A のまま本次来店者。
     */
    @ParameterizedTest
    @org.junit.jupiter.params.provider.MethodSource("ruling96CompanyAccounts")
    void ruling96CompanyAccountIsNeverSwitched(String kind,String name,String registration,boolean refused,boolean documentOnFile) throws Exception {
        Visit v=visit(false);
        jdbc.update("UPDATE customers SET customer_kind=?,name=?,invoice_registration=? WHERE id=?",kind,name,registration,v.first);
        if(!documentOnFile) jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=?",v.chosen);
        long customersBefore=jdbc.queryForObject("SELECT count(*) FROM customers",Long.class);
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",SHA).put("currentVisitOnly",true);
        body.set("declared",v.declared);
        var call=mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json").content(body.toString()));
        if(refused) {
            call.andExpect(status().isConflict());
            assertThat(call.andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("法人");
        } else {
            call.andExpect(status().isOk()).andExpect(jsonPath("$.state").value("VISIT_ONLY"));
            assertThat(identity96(v).path("outcome").asText()).isEqualTo("SEPARATE_VISITOR");
            assertThat(sessionCustomer(v)).isEqualTo(v.first);
        }
        // 断られた便の受付はまだ誰にも紐付かない（customer_id は NULL のまま）。証件の人へは決して移らない
        assertThat(java.util.Objects.equals(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.id),v.chosen)).isFalse();
        assertThat(identity96(v).has("swappedFrom")).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers",Long.class)).isEqualTo(customersBefore);
    }
    static java.util.stream.Stream<org.junit.jupiter.params.provider.Arguments> ruling96CompanyAccounts() {
        Object[][] accounts={
            {"CORPORATE","合成商事株式会社","T1234567890123",true},{"CORPORATE","合成商事株式会社",null,true},
            {"SOLE_PROPRIETOR","合成屋","T1234567890123",false},{"SOLE_PROPRIETOR","合成屋",null,false},
            {null,"合成屋","T1234567890123",false},{null,"合成商事株式会社",null,true},
            {"INDIVIDUAL","誤選の別人","T1234567890123",false}};
        return java.util.Arrays.stream(accounts).flatMap(a->java.util.stream.Stream.of(true,false)
            .map(onFile->org.junit.jupiter.params.provider.Arguments.of(a[0],a[1],a[2],a[3],onFile)));
    }
    @Test void ruling96SecondResolveOfTheSameDocumentKeepsTheWayBackToA() throws Exception {
        Visit v=visit(false);
        resolveExpect(v,"EXISTING");
        var first=identity96(v);
        var firstCustomers=jdbc.queryForObject("SELECT count(*) FROM customers",Long.class);
        resolveExpect(v,"EXISTING");
        assertThat(identity96(v)).isEqualTo(first);
        assertThat(sessionCustomer(v)).isEqualTo(v.chosen);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers",Long.class)).isEqualTo(firstCustomers);
        // A へ戻した後の再送も、戻した状態と「B に替える」を消さない
        var returned=visitors96.swapAccount(v.id,new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,first.path("swappedFrom").path("version").asText(),"ORIGINAL"),ACTOR96);
        var back=identity96(v);
        resolveExpect(v,"VISIT_ONLY");
        assertThat(identity96(v)).isEqualTo(back);
        assertThat(sessionCustomer(v)).isEqualTo(v.first);
        assertThat(returned.path("version").asText()).isNotBlank();
    }
    @Test void ruling96SecondResolveOfANewCustomerDoesNotCreateAnother() throws Exception {
        Visit v=visit(false);
        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=?",v.chosen);
        resolveExpect(v,"CREATED");
        long b=sessionCustomer(v);
        var first=identity96(v);
        var customersAfter=jdbc.queryForObject("SELECT count(*) FROM customers",Long.class);
        resolveExpect(v,"CREATED");
        assertThat(sessionCustomer(v)).isEqualTo(b);
        assertThat(identity96(v)).isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers",Long.class)).isEqualTo(customersAfter);
    }
    @Test void ruling96DocumentAttachedToAnotherCustomerStaysOnA() throws Exception {
        Visit v=visit(false);
        long other=customers.create(CustomerDTO.builder().name("別の合成客").plateNo("6666").address("別の合成住所").customerKind("INDIVIDUAL").build()).getId();
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?,attached_at=CURRENT_TIMESTAMP,attached_by_name='合成担当' WHERE id=?",other,v.intake);
        resolveExpect(v,"VISIT_ONLY");
        assertThat(sessionCustomer(v)).isEqualTo(v.first);
        assertThat(identity96(v).has("swappedFrom")).isFalse();
    }
    /** 先に「本次の来店者」として受付に控えた便は、後から証件が替えられる形になっても、読み直しで B へ替えない（#1487 A 審 B8） */
    @Test void ruling96VisitAlreadyHeldAsASeparateVisitorIsNotSwitchedOnReread() throws Exception {
        Visit v=visit(false);
        long other=customers.create(CustomerDTO.builder().name("別の合成客").plateNo("6666").address("別の合成住所").customerKind("INDIVIDUAL").build()).getId();
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?,attached_at=CURRENT_TIMESTAMP,attached_by_name='合成担当' WHERE id=?",other,v.intake);
        resolveExpect(v,"VISIT_ONLY");
        assertThat(identity96(v).path("outcome").asText()).isEqualTo("SEPARATE_VISITOR");
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=NULL,attached_at=NULL,attached_by_name=NULL WHERE id=?",v.intake);
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",SHA).put("currentVisitOnly",true);
        body.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json").content(body.toString()))
            .andExpect(status().isConflict());
        assertThat(sessionCustomer(v)).isEqualTo(v.first);
        assertThat(identity96(v).has("swappedFrom")).isFalse();
    }
    @Test void ruling96DocumentThatIsNotUniqueStaysOnA() throws Exception {
        Visit v=visit(false);
        documentNotUnique();
        resolveExpect(v,"VISIT_ONLY");
        assertThat(sessionCustomer(v)).isEqualTo(v.first);
    }
    @Test void ruling96ReturnToAKeepsTheInkAndCanSwitchBack() throws Exception {
        Visit v=visit(false);
        resolveExpect(v,"EXISTING");
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
        String ink=jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id);
        String firstVersion=identity96(v).path("swappedFrom").path("version").asText();
        assertThat(org.assertj.core.api.Assertions.catchThrowable(()->visitors96.swapAccount(v.id,
            new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,"stale","ORIGINAL"),ACTOR96))).isNotNull();

        var returned=visitors96.swapAccount(v.id,new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,firstVersion,"ORIGINAL"),ACTOR96);
        assertThat(sessionCustomer(v)).isEqualTo(v.first);
        assertThat(identity96(v).path("outcome").asText()).isEqualTo("SEPARATE_VISITOR");
        assertThat(identity96(v).path("nameChoice").path("name").asText()).isEqualTo("誤選の別人");
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id)).isEqualTo(ink);
        assertThat(display(v).path("name").asText()).isEqualTo("誤選の別人");
        ObjectNode context=profileContext(v);
        assertThat(context.path("ready").asBoolean()).as(context.toString()).isTrue();
        assertThat(context.path("transactionProfileChoice").path("generatedBy").asText()).isEqualTo("RETURNED_TO_ORDER_ACCOUNT");
        assertThat(context.path("transactionProfileChoice").path("name").path("value").asText()).isEqualTo("誤選の別人");

        var back=visitors96.swapAccount(v.id,new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,returned.path("version").asText(),"DOCUMENT"),ACTOR96);
        assertThat(sessionCustomer(v)).isEqualTo(v.chosen);
        assertThat(identity96(v).path("outcome").asText()).isEqualTo("ONE");
        assertThat(identity96(v).path("swappedFrom").path("version").asText()).isEqualTo(back.path("version").asText()).isNotEqualTo(firstVersion);
        assertThat(display(v).has("currentTransactionVisitor")).isFalse();
        assertThat(display(v).path("name").asText()).isEqualTo("合成 太郎");
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id)).isEqualTo(ink);

        // もう一度 A へ戻し、署名をやり直さず A 名義で本当に保存できる（紙は名義 A・署名は B）
        visitors96.swapAccount(v.id,new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,back.path("version").asText(),"ORIGINAL"),ACTOR96);
        context=profileContext(v);
        var save=profileSave(v,(ObjectNode)context.path("transactionProfileChoice"),context);
        var response=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated()).andReturn();
        var saved=json.readTree(response.getResponse().getContentAsString());
        sessions.attachSlip(v.id,saved.path("id").asLong());
        assertThat(saved.path("customerId").asLong()).isEqualTo(v.first);
        assertThat(jdbc.queryForObject("SELECT customer_name FROM slips WHERE id=?",String.class,saved.path("id").asLong())).isEqualTo("誤選の別人");
        assertThat(jdbc.queryForObject("SELECT transaction_profile_choice FROM slips WHERE id=?",String.class,saved.path("id").asLong())).doesNotContain("SAVE_FALLBACK");
        assertThat(signatures.signatureForSlip(saved.path("id").asLong())).isPresent();
        assertThat(prints.renderPrintPdf(saved.path("id").asLong(),false,"合成担当")).startsWith("%PDF".getBytes());
        // 保存の後は替えられない
        assertThat(org.assertj.core.api.Assertions.catchThrowable(()->visitors96.swapAccount(v.id,
            new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,returned.path("version").asText(),"DOCUMENT"),ACTOR96))).isNotNull();
    }
    @Test void ruling96SwitchedVisitSavesUnderBAndTheStalePcTabIsRefused() throws Exception {
        Visit v=visit(false);
        resolveExpect(v,"EXISTING");
        assertThat(display(v).path("name").asText()).isEqualTo("合成 太郎");
        ObjectNode seed=(ObjectNode)display(v).path("transactionProfileSeed");
        assertThat(seed.path("accountId").asLong()).isEqualTo(v.chosen);
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
        assertThat(identity96(v).has("swappedFrom")).as("署名の後も A に戻す の元が残る").isTrue();
        ObjectNode context=profileContext(v);
        assertThat(context.path("ready").asBoolean()).as(context.toString()).isTrue();
        // G6: PC のタブがまだ A のままなら保存を止めて B を教える（画面はこれで B へ替わる）
        // B の登録住所が今回の申告と違う便は、今までどおり PC で今回の資料を選ぶ
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(profileBody(context,"REGISTERED","REGISTERED").toString())).andExpect(status().isOk());
        context=profileContext(v);
        var stale=profileSave(v,(ObjectNode)context.path("transactionProfileChoice"),context);
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(stale))).andExpect(status().isConflict());
        ObjectNode save=json.valueToTree(stale);save.put("customerId",v.chosen).put("clientRequestKey",UUID.randomUUID().toString());
        var response=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(save.toString())).andExpect(status().isCreated()).andReturn();
        var saved=json.readTree(response.getResponse().getContentAsString());
        sessions.attachSlip(v.id,saved.path("id").asLong());
        assertThat(saved.path("customerId").asLong()).isEqualTo(v.chosen);
        assertThat(signatures.signatureForSlip(saved.path("id").asLong())).isPresent();
    }
    @Test void ruling96ReturnBeforeSigningThenBackAndReturnAgainStillSaves() throws Exception {
        Visit v=visit(false);
        resolveExpect(v,"EXISTING");
        var returned=visitors96.swapAccount(v.id,new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,identity96(v).path("swappedFrom").path("version").asText(),"ORIGINAL"),ACTOR96);
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
        // 署名の後でも A の登録のまま。両方の名前を訊かない
        assertThat(profileContext(v).path("transactionProfileChoice").path("generatedBy").asText()).isEqualTo("RETURNED_TO_ORDER_ACCOUNT");
        var back=visitors96.swapAccount(v.id,new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,returned.path("version").asText(),"DOCUMENT"),ACTOR96);
        visitors96.swapAccount(v.id,new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,back.path("version").asText(),"ORIGINAL"),ACTOR96);
        ObjectNode context=profileContext(v);
        assertThat(context.path("ready").asBoolean()).as(context.toString()).isTrue();
        var save=profileSave(v,(ObjectNode)context.path("transactionProfileChoice"),context);
        var response=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated()).andReturn();
        long slip=json.readTree(response.getResponse().getContentAsString()).path("id").asLong();
        sessions.attachSlip(v.id,slip);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM slips WHERE id=?",Long.class,slip)).isEqualTo(v.first);
        assertThat(signatures.signatureForSlip(slip)).isPresent();
    }
    @Test void ruling96WrongTabOrOperatorCannotSwap() throws Exception {
        Visit v=visit(false);
        resolveExpect(v,"EXISTING");
        String version=identity96(v).path("swappedFrom").path("version").asText();
        assertThat(org.assertj.core.api.Assertions.catchThrowable(()->visitors96.swapAccount(v.id,
            new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap("other-tab",version,"ORIGINAL"),ACTOR96))).isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        assertThat(org.assertj.core.api.Assertions.catchThrowable(()->visitors96.swapAccount(v.id,
            new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,version,"ORIGINAL"),
            new com.scrapmetalrecycling.dto.CurrentActor(999L,null,"別人","OPERATOR",java.util.Set.of())))).isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        assertThat(sessionCustomer(v)).isEqualTo(v.chosen);
    }
    @Test void ruling96TypedOrderNameComesBackWithA() throws Exception {
        Visit v=visit(false);
        ObjectNode typed=(ObjectNode)display(v);typed.put("name","手打ちの別表記");
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",typed.toString(),v.id);
        resolveExpect(v,"EXISTING");
        assertThat(identity96(v).path("swappedFrom").path("orderName").asText()).isEqualTo("手打ちの別表記");
        visitors96.swapAccount(v.id,new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,identity96(v).path("swappedFrom").path("version").asText(),"ORIGINAL"),ACTOR96);
        assertThat(display(v).path("name").asText()).isEqualTo("手打ちの別表記");
        assertThat(display(v).path("currentTransactionVisitor").path("orderName").asText()).isEqualTo("手打ちの別表記");
    }
    /** #1362 査読: 前端は手打ちの名前を CUSTOM で選び直す。A へ戻した受付でもその経路で保存できる（紙の名前は手打ちのまま） */
    @Test void ruling96ReturnedVisitCanSaveATypedNameAfterCollect() throws Exception {
        Visit v=visit(false);
        resolveExpect(v,"EXISTING");
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
        visitors96.swapAccount(v.id,new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,identity96(v).path("swappedFrom").path("version").asText(),"ORIGINAL"),ACTOR96);
        ObjectNode context=profileContext(v);
        assertThat(context.path("transactionProfileChoice").path("generatedBy").asText()).isEqualTo("RETURNED_TO_ORDER_ACCOUNT");
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(profileBody(context,"CUSTOM","REGISTERED").toString())).andExpect(status().isOk());
        context=profileContext(v);
        var response=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(profileSave(v,(ObjectNode)context.path("transactionProfileChoice"),context)))).andExpect(status().isCreated()).andReturn();
        long slip=json.readTree(response.getResponse().getContentAsString()).path("id").asLong();
        assertThat(jdbc.queryForObject("SELECT customer_name FROM slips WHERE id=?",String.class,slip)).isEqualTo("本次手入力の別名");
        assertThat(jdbc.queryForObject("SELECT customer_id FROM slips WHERE id=?",Long.class,slip)).isEqualTo(v.first);
    }
    @Test void ruling96TypedNameEqualToTheDocumentIsNotSomeoneElse() throws Exception {
        Visit v=visit(false);
        ObjectNode typed=(ObjectNode)display(v);typed.put("name","合成 太郎");
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",typed.toString(),v.id);
        resolveExpect(v,"VISIT_ONLY");
        assertThat(sessionCustomer(v)).isEqualTo(v.first);
    }
    @Test void ruling96SplitOffReceptionIsNotSwitched() throws Exception {
        Visit v=visit(false);
        String splitVersion=UUID.randomUUID().toString();
        ObjectNode split=(ObjectNode)display(v);split.put("operatorDocumentChoiceVersion",splitVersion).put("operatorDocumentChoiceConfirmedVersion",splitVersion);
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",split.toString(),v.id);
        // 版を持たせて送る（版が無いと手前の門で 409 になり、替える条件の「拆単は替えない」まで届かない・#1362 A 審）
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",SHA).put("currentVisitOnly",true)
            .put("operatorDocumentChoiceVersion",splitVersion);
        body.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json").content(body.toString()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("NEEDS_CHOICE"));
        assertThat(display(v).path("pcCustomerId").asLong()).isEqualTo(v.first);
        assertThat(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,v.id)).satisfiesAnyOf(
            x->assertThat(x).isNull(),x->assertThat(x).doesNotContain("swappedFrom"));
    }
    @Test void ruling96AlreadySavedUnderAStaysOnA() throws Exception {
        Visit v=visit(false);
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,999,1,CURRENT_TIMESTAMP)",v.id);
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",SHA).put("currentVisitOnly",true);
        body.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json")
            .content(body.toString())).andExpect(status().isConflict());
        assertThat(display(v).path("pcCustomerId").asLong()).isEqualTo(v.first);
        assertThat(identity96(v).has("swappedFrom")).isFalse();
    }
    @Test void ruling96CannotSwapAfterTheSlipIsSaved() throws Exception {
        Visit v=visit(false);
        resolveExpect(v,"EXISTING");
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,999,1,CURRENT_TIMESTAMP)",v.id);
        String version=identity96(v).path("swappedFrom").path("version").asText();
        assertThat(org.assertj.core.api.Assertions.catchThrowable(()->visitors96.swapAccount(v.id,
            new com.scrapmetalrecycling.service.CounterSeparateVisitorService.AccountSwap(TAB,version,"ORIGINAL"),ACTOR96))).isNotNull();
    }

    /** 裁定 96 の Q3: 証件で 1 人に決まらない受付だけが A のまま本次の来店者になる（1 人に決まる受付は B へ替わる） */
    private void documentNotUnique() {
        if(jdbc.queryForObject("SELECT count(*) FROM customers WHERE plate_no='6666'",Integer.class)>0) return;
        document(customers.create(CustomerDTO.builder().name("合成 太郎").plateNo("6666").address("もう一つの記録").customerKind("INDIVIDUAL").build()).getId());
    }
    private void resolveVisit(Visit v) throws Exception {
        documentNotUnique();
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",SHA).put("currentVisitOnly",true);
        body.set("declared",v.declared);
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json")
            .content(body.toString())).andExpect(status().isOk()).andExpect(jsonPath("$.state").value("VISIT_ONLY"));
    }

    @ParameterizedTest
    @CsvSource({"REGISTERED,REGISTERED","REGISTERED,CONFIRMED_IDENTITY","REGISTERED,CUSTOM",
        "CONFIRMED_IDENTITY,REGISTERED","CONFIRMED_IDENTITY,CONFIRMED_IDENTITY","CONFIRMED_IDENTITY,CUSTOM",
        "CUSTOM,REGISTERED","CUSTOM,CONFIRMED_IDENTITY","CUSTOM,CUSTOM"})
    void transactionNameAndAddressChoicesPersistWithoutChangingTheSignedPersonOrMaster(String nameSource,String addressSource) throws Exception {
        Visit v=signedCollectedVisit();
        var before=demographics(v.first);String signed=jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id);
        ObjectNode context=profileContext(v);
        ObjectNode body=profileBody(context,nameSource,addressSource);
        var result=mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json").content(body.toString()))
            .andExpect(status().isOk()).andReturn();
        ObjectNode choice=(ObjectNode)json.readTree(result.getResponse().getContentAsString());
        assertThat(choice.path("name").path("source").asText()).isEqualTo(nameSource);
        assertThat(choice.path("address").path("source").asText()).isEqualTo(addressSource);
        var save=profileSave(v,choice,context);
        var saved=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(save)))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.customerName").value(choice.path("name").path("value").asText()))
            .andExpect(jsonPath("$.transactionAddress").value(choice.path("address").path("value").asText())).andReturn();
        long slipId=json.readTree(saved.getResponse().getContentAsString()).path("id").asLong();
        mvc.perform(post("/counter/sessions/"+v.id+"/attach-slip").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.createObjectNode().put("slipId",slipId).put("pcTabKey",TAB).toString())).andExpect(status().isOk());
        assertThat(signatures.signatureForSlip(slipId)).isPresent();
        assertThat(demographics(v.first)).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id)).isEqualTo(signed);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake)).isNull();
        assertThat(jdbc.queryForMap("SELECT counterparty_name,counterparty_address FROM slip_legal_ledger WHERE slip_id=?",slipId))
            .containsEntry("counterparty_name",v.declared.path("name").asText()).containsEntry("counterparty_address",v.declared.path("address").asText());
    }

    @Test void profileChoiceRejectsWrongOwnerStaleVersionAndStaleRepeatButDoesNotEraseSignature() throws Exception {
        Visit v=signedCollectedVisit();ObjectNode context=profileContext(v);ObjectNode body=profileBody(context,"CUSTOM","CUSTOM");
        mvc.perform(post(profileRoute(v)).header("Authorization",token("STAFF")).contentType("application/json").content(body.toString())).andExpect(status().isForbidden());
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json").content(body.deepCopy().put("vehicleVersion","stale").toString())).andExpect(status().isConflict());
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json").content(body.toString())).andExpect(status().isOk());
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json").content(body.toString())).andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
    }

    @Test void uncollectedSignedVisitCanContinueButCannotYetChooseTransactionProfile() throws Exception {
        Visit v=signedCollectedVisit();jdbc.update("UPDATE counter_sessions SET collected_at=NULL WHERE id=?",v.id);
        ObjectNode context=profileContext(v);
        assertThat(context.path("reason").asText()).isEqualTo("WAITING_COLLECTION");
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json").content(profileBody(context,"CUSTOM","CUSTOM").toString())).andExpect(status().isConflict());
        assertThat(sessions.find(v.id).orElseThrow().status()).isEqualTo("COMPLETED");
    }

    /** 🔴 2026-11-27 大王「还是修，当保险」: 署名して収下も済んだのに確認した住所が空の受付を「署名待ち」と言わない。
     *  言うと PC は「資料の受け取りを待っています」のまま誰も進めない。待っても直らない理由で返し、保存は SAVE_FALLBACK で通す */
    @Test void signedCollectedVisitWithABlankAddressIsNotReportedAsWaitingForTheSignature() throws Exception {
        Visit v=visit(false,"{\"mode\":\"PURCHASE\"}",true,"合成 太郎","現在の訂正済申告住所");
        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=?",v.chosen);jdbc.update("UPDATE customers SET name='別の合成人物' WHERE id=?",v.chosen);document(v.first);
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(display(v).has("currentTransactionVisitor")).isFalse();
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        // 署名した人の住所が空（実物では 30 日 0 件・保険）。受付側も同じ形にそろえる
        jdbc.update("UPDATE counter_signatures SET display_json=jsonb_set(display_json::jsonb,'{partySelection,person,address}','\"\"'::jsonb,false)::text WHERE session_id=?",v.id);
        jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb,'{partySelection,person,address}','\"\"'::jsonb,false)::text WHERE id=?",v.id);
        assertThat(profileContext(v).path("reason").asText()).as("収下前は今までどおり待つ").isIn("WAITING_COLLECTION","WAITING_SIGNATURE");
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
        ObjectNode context=profileContext(v);
        assertThat(context.path("reason").asText()).isEqualTo("SIGNED_PROFILE_INCOMPLETE");
        assertThat(context.path("ready").asBoolean()).isFalse();
        var save=profileSave(v,json.createObjectNode(),context);
        save.setCustomerName(context.path("registered").path("name").asText());save.setTransactionAddress("画面で補った住所");save.setCounterProfileChoiceRev(null);
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated())
            .andExpect(jsonPath("$.transactionAddress").value("画面で補った住所"))
            .andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("SAVE_FALLBACK"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
    }

    /** #1891 A 審 nit: 住所が空の署名済み受付（SIGNED_PROFILE_INCOMPLETE）は赤帯の出口「登録の氏名と住所で保存」も使える。
     *  白名単から外すと 409 で出口が塞がり、PC には待つしか残らない */
    @Test void aSignedVisitWithABlankAddressCanUseTheRegisteredFallback() throws Exception {
        Visit v=signedNormalVisit(true);
        jdbc.update("UPDATE counter_signatures SET display_json=jsonb_set(display_json::jsonb,'{partySelection,person,address}','\"\"'::jsonb,false)::text WHERE session_id=?",v.id);
        jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb,'{partySelection,person,address}','\"\"'::jsonb,false)::text WHERE id=?",v.id);
        assertThat(profileContext(v).path("reason").asText()).isEqualTo("SIGNED_PROFILE_INCOMPLETE");
        var choice=(ObjectNode)json.readTree(fallback(v).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(choice.path("generatedBy").asText()).isEqualTo("SOURCE_CHANGED_REGISTERED");
        assertThat(choice.path("reason").asText()).isEqualTo("SIGNED_PROFILE_INCOMPLETE");
        assertThat(choice.path("address").path("value").asText()).isNotBlank();
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(profileSave(v,choice,profileContext(v))))).andExpect(status().isCreated())
            .andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("SOURCE_CHANGED_REGISTERED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
    }

    /** 🔴 10-14 大王「阻挡营业…打印总是被挡」: 一組が選ばれていなくても保存は止めず、画面の氏名＋登録住所で SAVE_FALLBACK の控えを残す */
    @Test void legacyNameChoiceWithoutTheNewAddressDecisionSavesWithTheFallbackSnapshot() throws Exception {
        Visit v=signedCollectedVisit();
        ObjectNode oldBody=json.createObjectNode().put("pcTabKey",TAB).put("choice","ORDER_NAME")
                .put("visitorVersion",display(v).path("currentTransactionVisitor").path("version").asText()).putNull("expectedChoiceVersion");
        mvc.perform(post("/counter/sessions/"+v.id+"/display-name-choice").header("Authorization",token("OPERATOR"))
                .contentType("application/json").content(oldBody.toString())).andExpect(status().isOk());
        ObjectNode old=(ObjectNode)display(v).path("transactionDisplayNameChoice");
        // 旧二択だけで一組が無い → 止めない。画面の氏名と受付時点の登録住所で控えを作り、印を残す。
        ObjectNode context=profileContext(v);
        var save=profileSave(v,json.createObjectNode(),context);
        save.setCustomerName("誤選の別人");save.setTransactionAddress(null);save.setCounterProfileChoiceRev(null);
        save.setCounterNameChoiceVersion(old==null?null:old.path("version").asText());
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated())
            .andExpect(jsonPath("$.customerName").value("誤選の別人"))
            .andExpect(jsonPath("$.transactionAddress").value(context.path("registered").path("address").asText()))
            .andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("SAVE_FALLBACK"))
            .andExpect(jsonPath("$.transactionProfileChoice.fallbackReason").isNotEmpty());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips",Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
    }

    /** 🔴 生産 101147（10-12）: 主档名と署名の氏名が空白 1 つだけ違い、既定の控えが作られず「選んでから保存」で止まった。空白は違いにしない */
    @Test void aNameThatDiffersOnlyByASpaceStillGetsTheAutomaticSnapshot() throws Exception {
        Visit v=visit(false,"{\"mode\":\"PURCHASE\"}",true,"合成太郎","現在の訂正済申告住所");
        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=?",v.chosen);jdbc.update("UPDATE customers SET name='別の合成人物' WHERE id=?",v.chosen);document(v.first);
        var resolved=resolve(v);assertThat(resolved.state()).as("normal resolver: %s",resolved).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(display(v).has("currentTransactionVisitor")).isFalse();
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
        ObjectNode context=profileContext(v);
        assertThat(context.path("difference").path("name").asBoolean()).isFalse();
        assertThat(context.path("transactionProfileChoice").path("generatedBy").asText()).isEqualTo("UNCHANGED_DEFAULT");
    }

    @Test void matchingPersonalProfileKeepsTheNormalFlowAndGetsAnAutomaticSnapshot() throws Exception {
        Visit v=visit(false,"{\"mode\":\"PURCHASE\"}",true,"合成 太郎","現在の訂正済申告住所");
        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=?",v.chosen);jdbc.update("UPDATE customers SET name='別の合成人物' WHERE id=?",v.chosen);document(v.first);
        var resolved=resolve(v);assertThat(resolved.state()).as("normal resolver: %s",resolved).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(display(v).has("currentTransactionVisitor")).isFalse();
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
        ObjectNode context=profileContext(v);
        assertThat(context.path("ready").asBoolean()).isTrue();
        assertThat(context.path("transactionProfileChoice").path("generatedBy").asText()).isEqualTo("UNCHANGED_DEFAULT");
        ObjectNode choice=(ObjectNode)context.path("transactionProfileChoice");
        var save=profileSave(v,choice,context);
        // 旧クライアントの省略は、この同名同址のサーバー既定だけで互換保存する。
        save.setCounterProfileChoiceRev(null);save.setCounterAccountSelectionVersion(null);save.setCounterVehicleVersion(null);save.setTransactionAddress(null);
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated())
            .andExpect(jsonPath("$.transactionAddress").value("現在の訂正済申告住所"))
            .andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("UNCHANGED_DEFAULT"));
    }

    @Test void aClientExitLabelCannotTurnAScannedVisitIntoTheLegacySavePathButStillSaves() throws Exception {
        Visit v=signedCollectedVisit();ObjectNode context=profileContext(v);
        ObjectNode incoming=(ObjectNode)display(v).deepCopy();incoming.put("idExitRoute","OPERATOR_INPUT");
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/counter/sessions/"+v.id+"/display")
            .header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.createObjectNode().put("displayJson",incoming.toString()).toString())).andExpect(status().isNoContent());
        var save=profileSave(v,json.createObjectNode(),context);save.setCustomerName("誤選の別人");save.setCounterProfileChoiceRev(null);
        // 旧経路（印なし保存）には化けない —— 受付の控えの門を通り、合わなければ SAVE_FALLBACK の印付きで保存（10-14 止めない）
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated())
            .andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("SAVE_FALLBACK"));
        assertThat(profileContext(v).path("reason").asText()).isNotEqualTo("NOT_APPLICABLE");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips",Integer.class)).isEqualTo(1);
    }

    @Test void completedPcPlateCorrectionInvalidatesOnlyTheVehicleChoiceAndKeepsActualInk() throws Exception {
        Visit v=signedCollectedVisit();ObjectNode before=profileContext(v);
        String ink=jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id);
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(profileBody(before,"CUSTOM","CUSTOM").toString())).andExpect(status().isOk());
        var put=org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/counter/sessions/"+v.id+"/plate");
        mvc.perform(put.header("Authorization",token("OPERATOR")).contentType("application/json")
            .content("{\"plateRegion\":\"合成\",\"pcTabKey\":\"wrong\"}")).andExpect(status().isForbidden());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/counter/sessions/"+v.id+"/plate")
            .header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.createObjectNode().put("pcTabKey",TAB).put("plateRegion","合成").put("plateClass","400").put("plateKana","あ").toString()))
            .andExpect(status().isNoContent());
        ObjectNode after=profileContext(v);
        assertThat(after.path("vehicleVersion").asText()).isNotEqualTo(before.path("vehicleVersion").asText());
        assertThat(after.path("identityVersion").asText()).isEqualTo(before.path("identityVersion").asText());
        assertThat(after.path("transactionProfileChoice").isMissingNode()).isTrue();
        assertThat(after.path("vehicle").path("plateRegion").asText()).isEqualTo("合成");
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,v.id)).isEqualTo(ink);
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(profileBody(before,"CUSTOM","CUSTOM").toString())).andExpect(status().isConflict());
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(profileBody(after,"CUSTOM","CUSTOM").toString())).andExpect(status().isOk());
    }

    @Test void changedSourceIsVisibleBeforeOfferingAChoice() throws Exception {
        Visit v=signedCollectedVisit();jdbc.update("UPDATE customer_id_document_intake SET sha256=? WHERE id=?","b".repeat(64),v.intake);
        ObjectNode context=profileContext(v);
        assertThat(context.path("ready").asBoolean()).isFalse();assertThat(context.path("canReselect").asBoolean()).isFalse();
        assertThat(context.path("reason").asText()).isEqualTo("IDENTITY_SOURCE_CHANGED");
    }

    @Test void reopeningAndRetryingOneOrderKeepsItsSnapshotAfterAnotherOrderIsChosen() throws Exception {
        Visit v=signedCollectedVisit();ObjectNode context=profileContext(v);
        var a=saveProfile(v,context,"REGISTERED","CONFIRMED_IDENTITY");
        long aId=a.path("id").asLong();ObjectNode choiceA=(ObjectNode)a.path("transactionProfileChoice");
        var b=saveProfile(v,profileContext(v),"CUSTOM","CUSTOM");
        ObjectNode choiceB=(ObjectNode)b.path("transactionProfileChoice");
        for(long id:List.of(aId,b.path("id").asLong())) {
            mvc.perform(post("/counter/sessions/"+v.id+"/attach-slip").header("Authorization",token("OPERATOR")).contentType("application/json")
                .content(json.createObjectNode().put("slipId",id).put("pcTabKey",TAB).toString())).andExpect(status().isOk());
        }
        var reopened=mvc.perform(get(profileRoute(v)).header("Authorization",token("OPERATOR")).param("pcTabKey",TAB).param("slipId",Long.toString(aId)))
            .andExpect(status().isOk()).andReturn();
        ObjectNode again=(ObjectNode)json.readTree(reopened.getResponse().getContentAsString());
        assertThat(again.path("transactionProfileChoice")).isEqualTo(choiceA);
        assertThat(again.path("choiceRev").asText()).isEqualTo(choiceB.path("choiceRev").asText());
        var retry=profileSave(v,choiceA,context);retry.setVersion(a.path("version").asInt());
        retry.setClientRequestKey(jdbc.queryForObject("SELECT client_request_key FROM slips WHERE id=?",String.class,aId));
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(retry)))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.id").value(aId))
            .andExpect(jsonPath("$.transactionProfileChoice.choiceRev").value(choiceA.path("choiceRev").asText()));
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/slips/"+aId).header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.writeValueAsString(retry))).andExpect(status().isOk())
            .andExpect(jsonPath("$.customerName").value(choiceA.path("name").path("value").asText()))
            .andExpect(jsonPath("$.transactionProfileChoice.choiceRev").value(choiceA.path("choiceRev").asText()));
        assertThat(jdbc.queryForObject("SELECT transaction_profile_choice FROM slips WHERE id=?",String.class,b.path("id").asLong()))
            .isEqualTo(choiceB.toString());
    }
    @Test void savedProfileReselectionUsesBoundPendingReceiptAndUpdatesOnlyItsOrder() throws Exception {
        Visit v=signedCollectedVisit();ObjectNode initial=profileContext(v);
        JsonNode a=saveProfile(v,initial,"REGISTERED","CONFIRMED_IDENTITY");
        JsonNode b=saveProfile(v,profileContext(v),"CUSTOM","CUSTOM");
        long aId=a.path("id").asLong(),bId=b.path("id").asLong();
        ObjectNode choiceA=(ObjectNode)a.path("transactionProfileChoice"),choiceB=(ObjectNode)b.path("transactionProfileChoice");
        for(long target:List.of(aId,bId)) mvc.perform(post("/counter/sessions/"+v.id+"/attach-slip")
            .header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.createObjectNode().put("slipId",target).put("pcTabKey",TAB).toString())).andExpect(status().isOk());
        ObjectNode before=savedProfileContext(v,aId);
        ObjectNode request=profileBody(before,"CONFIRMED_IDENTITY","REGISTERED");
        request.put("slipId",aId).put("expectedSlipVersion",before.path("expectedSlipVersion").asInt()+1);
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(request.toString())).andExpect(status().isConflict());
        request.put("expectedSlipVersion",before.path("expectedSlipVersion").asInt());
        var chosen=mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(request.toString())).andExpect(status().isOk()).andReturn();
        ObjectNode pending=(ObjectNode)json.readTree(chosen.getResponse().getContentAsString());
        // 回包が失われても、別の伝票の控えを混ぜず、この伝票に紐づく未保存選択だけ回読できる。
        ObjectNode recovered=savedProfileContext(v,aId);
        assertThat(recovered.path("transactionProfileChoice")).isEqualTo(choiceA);
        assertThat(recovered.path("pendingTransactionProfileChoice")).isEqualTo(pending);
        assertThat(savedProfileContext(v,bId).path("pendingTransactionProfileChoice").isMissingNode()).isTrue();
        var update=profileSave(v,pending,recovered);update.setVersion(before.path("expectedSlipVersion").asInt());
        // 別の伝票の未保存選択を持ち込んでも止めない（10-14）—— B は印付きの控えで保存され、A の未保存選択は消費されない
        var updateB=profileSave(v,pending,recovered);updateB.setVersion(jdbc.queryForObject("SELECT version FROM slips WHERE id=?",Integer.class,bId));
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/slips/"+bId)
            .header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(updateB)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("SAVE_FALLBACK"));
        assertThat(savedProfileContext(v,aId).path("pendingTransactionProfileChoice")).isEqualTo(pending);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/slips/"+aId)
            .header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(update)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.customerName").value(pending.path("name").path("value").asText()))
            .andExpect(jsonPath("$.transactionAddress").value(pending.path("address").path("value").asText()))
            .andExpect(jsonPath("$.transactionProfileChoice.choiceRev").value(pending.path("choiceRev").asText()));
        assertThat(json.readTree(jdbc.queryForObject("SELECT transaction_profile_choice FROM slips WHERE id=?",String.class,bId)).path("generatedBy").asText()).isEqualTo("SAVE_FALLBACK");
        ObjectNode saved=savedProfileContext(v,aId);
        assertThat(saved.path("transactionProfileChoice")).isEqualTo(pending);
        assertThat(saved.path("pendingTransactionProfileChoice").isMissingNode()).isTrue();
    }

    @Test void savedPendingReceiptDisappearsWhenSignedSourceChanges() throws Exception {
        Visit v=signedCollectedVisit();JsonNode a=saveProfile(v,profileContext(v),"REGISTERED","CONFIRMED_IDENTITY");
        long aId=a.path("id").asLong();
        mvc.perform(post("/counter/sessions/"+v.id+"/attach-slip").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.createObjectNode().put("slipId",aId).put("pcTabKey",TAB).toString()))
            .andExpect(status().isOk());
        ObjectNode context=savedProfileContext(v,aId),request=profileBody(context,"CUSTOM","CUSTOM");
        request.put("slipId",aId).put("expectedSlipVersion",context.path("expectedSlipVersion").asInt());
        mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(request.toString())).andExpect(status().isOk());
        assertThat(savedProfileContext(v,aId).path("pendingTransactionProfileChoice").isObject()).isTrue();
        jdbc.update("UPDATE customer_id_document_intake SET sha256=? WHERE id=?","b".repeat(64),v.intake);
        ObjectNode changed=savedProfileContext(v,aId);
        assertThat(changed.path("ready").asBoolean()).isFalse();
        assertThat(changed.path("pendingTransactionProfileChoice").isMissingNode()).isTrue();
        assertThat(changed.path("transactionProfileChoice")).isEqualTo(a.path("transactionProfileChoice"));
    }

    private ObjectNode savedProfileContext(Visit v,long slipId) throws Exception {
        var response=mvc.perform(get(profileRoute(v)).header("Authorization",token("OPERATOR"))
            .param("pcTabKey",TAB).param("slipId",Long.toString(slipId))).andExpect(status().isOk()).andReturn();
        return (ObjectNode)json.readTree(response.getResponse().getContentAsString());
    }

    private JsonNode saveProfile(Visit v,ObjectNode context,String name,String address) throws Exception {
        var response=mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(profileBody(context,name,address).toString())).andExpect(status().isOk()).andReturn();
        var choice=(ObjectNode)json.readTree(response.getResponse().getContentAsString());
        var saved=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(profileSave(v,choice,context)))).andExpect(status().isCreated()).andReturn();
        return json.readTree(saved.getResponse().getContentAsString());
    }
    private void adoptProfileChoicesIntoSave(Visit v,CreateSlipRequest save,String name,String address) throws Exception {
        ObjectNode context=profileContext(v);
        var response=mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(profileBody(context,name,address).toString())).andExpect(status().isOk()).andReturn();
        JsonNode choice=json.readTree(response.getResponse().getContentAsString());
        save.setCustomerName(choice.path("name").path("value").asText());save.setTransactionAddress(choice.path("address").path("value").asText());
        save.setCounterProfileChoiceRev(choice.path("choiceRev").asText());save.setCounterAccountSelectionVersion(context.path("accountSelectionVersion").asText());
        save.setCounterVehicleVersion(context.path("vehicleVersion").asText());save.setCounterNameChoiceVersion(null);
    }

    // ===== 大王 2026-10-12 A（生産 101147）: 署名済みで選び直せない受付は「登録の氏名と住所で保存」・署名は伝票へ =====
    private void breakSignedSource(Visit v) {
        jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb,'{transactionProfileSeed,signedSource,doc_no}','\"changed\"')::text WHERE id=?",v.id);
    }
    private org.springframework.test.web.servlet.ResultActions fallback(Visit v) throws Exception {
        return mvc.perform(post(profileRoute(v)+"/registered-fallback").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.createObjectNode().put("pcTabKey",TAB).toString()));
    }
    @Test void aSignedVisitThatCannotBeChosenSavesWithTheRegisteredProfileAndKeepsTheSignature() throws Exception {
        Visit v=signedCollectedVisit();breakSignedSource(v);
        ObjectNode context=profileContext(v);
        assertThat(context.path("ready").asBoolean()).isFalse();
        assertThat(context.path("canReselect").asBoolean()).isFalse();
        var choice=(ObjectNode)json.readTree(fallback(v).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(choice.path("generatedBy").asText()).isEqualTo("SOURCE_CHANGED_REGISTERED");
        assertThat(choice.path("name").path("source").asText()).isEqualTo("REGISTERED");
        var save=profileSave(v,choice,context);
        var created=mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(save)))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("SOURCE_CHANGED_REGISTERED")).andReturn();
        long slipId=json.readTree(created.getResponse().getContentAsString()).path("id").asLong();
        // 署名は伝票へ結ばれる（出口を使っても外れない）
        sessions.attachSlip(v.id,slipId);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_session_slips WHERE session_id=? AND slip_id=?",Integer.class,v.id,slipId)).isEqualTo(1);
        // 違う名前で保存し直しても止めない（10-14）—— 画面の名前で SAVE_FALLBACK の印付き控え
        save.setCustomerName("別の名前");save.setClientRequestKey(UUID.randomUUID().toString());
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(save)))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.customerName").value("別の名前"))
            .andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("SAVE_FALLBACK"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_session_slips WHERE session_id=? AND slip_id=?",Integer.class,v.id,slipId)).isEqualTo(1);
    }
    /** 🔴 生産 10-14（大王の截図①）: 外国名の客・登録住所も空 → 「氏名と住所をそれぞれ選び…」で止まっていた。止めずに保存し、印と空の住所をそのまま残す（主档は書き換えない） */
    @Test void aForeignNameWithAnEmptyAddressSavesWithTheFallbackAndLeavesTheMasterAlone() throws Exception {
        Visit v=signedCollectedVisit(visit(false,"{\"mode\":\"PURCHASE\",\"total\":1000,\"items\":[{\"productName\":\"合成鉄\",\"unitPrice\":100}]}",true,"合成 旧口座",""));
        ObjectNode context=profileContext(v);
        var save=profileSave(v,json.createObjectNode(),context);
        save.setCustomerName("GOUSEI TARO");save.setTransactionAddress(null);save.setCounterProfileChoiceRev(null);
        var body=json.readTree(mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        assertThat(body.path("customerName").asText()).isEqualTo(com.scrapmetalrecycling.util.JapaneseNameNormalizer.normalize("GOUSEI TARO"));
        assertThat(body.path("transactionAddress").asText()).isEmpty();
        assertThat(body.path("transactionProfileChoice").path("generatedBy").asText()).isEqualTo("SAVE_FALLBACK");
        assertThat(body.path("transactionProfileChoice").path("address").path("source").asText()).isEqualTo("REGISTERED");
        assertThat(jdbc.queryForObject("SELECT coalesce(address,'') FROM customers WHERE id=?",String.class,v.first)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,v.first)).isEqualTo("合成 旧口座");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
    }
    /** 🔴 10-14 大王の截図②「今回の表示資料を選び直してから保存してください」: 選んだ後に版が動いても止めず、画面の値で SAVE_FALLBACK 保存 */
    @Test void aStaleChosenVersionSavesWithTheFallbackInsteadOfAConflict() throws Exception {
        Visit v=signedCollectedVisit();
        JsonNode chosen=saveProfile(v,profileContext(v),"REGISTERED","CONFIRMED_IDENTITY");
        assertThat(chosen.path("transactionProfileChoice").path("generatedBy").asText()).isNotEqualTo("SAVE_FALLBACK");
        // 1 便目で控えが固まった後、同じタブの 2 便目を古い版で送る
        ObjectNode context=profileContext(v);
        var save=profileSave(v,(ObjectNode)chosen.path("transactionProfileChoice"),context);
        save.setCounterAccountSelectionVersion("stale-version");save.setCounterProfileChoiceRev("stale-rev");
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated())
            .andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("SAVE_FALLBACK"));
    }
    /** 🔴 大王 11-06 問答卡 A「客户留着，只改本单」: 署名・収下の後に PC で車号を手で直しても、同じ客のまま保存でき、档案の車号も客の数も変わらない */
    @Test void aPlateCorrectedAfterSigningKeepsTheCustomerAndSavesWithTheFallback() throws Exception {
        Visit v=signedCollectedVisit();ObjectNode context=profileContext(v);
        var choice=(ObjectNode)json.readTree(mvc.perform(post(profileRoute(v)).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(profileBody(context,"REGISTERED","CONFIRMED_IDENTITY").toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        String masterPlate=jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,v.first);
        int customers=jdbc.queryForObject("SELECT count(*) FROM customers",Integer.class);
        var save=profileSave(v,choice,context);save.setPlateNo("5678");
        var body=json.readTree(mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        assertThat(body.path("customerId").asLong()).isEqualTo(v.first);
        assertThat(body.path("plateNo").asText()).isEqualTo("5678");
        assertThat(body.path("transactionProfileChoice").path("generatedBy").asText()).isEqualTo("SAVE_FALLBACK");
        assertThat(body.path("transactionProfileChoice").path("fallbackReason").asText()).contains("車牌");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,v.first)).isEqualTo(masterPlate);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers",Integer.class)).isEqualTo(customers);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
    }
    /** 総司令 10-14 c: 「取り違え」の門は動かさない —— 別の PC タブから受付を名乗る保存は従来どおり止める */
    @Test void theFallbackNeverCoversASaveFromAnotherPcTab() throws Exception {
        Visit v=signedCollectedVisit();ObjectNode context=profileContext(v);
        var save=profileSave(v,json.createObjectNode(),context);
        save.setCustomerName("合成 太郎");save.setCounterProfileChoiceRev(null);save.setCounterPcTabKey("another-tab");
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips",Integer.class)).isZero();
    }
    /** A 審査 #841 P1: 降級は客の確認（署名＋収下）の後だけ。署名前は従来どおり 409（署名しない客は強制印刷の出口） */
    @Test void theFallbackNeverSavesBeforeTheCustomerHasSigned() throws Exception {
        Visit v=visit(false);resolveVisit(v);ObjectNode context=profileContext(v);
        var save=profileSave(v,json.createObjectNode(),context);
        save.setCustomerName("合成 太郎");save.setCounterProfileChoiceRev(null);
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips",Integer.class)).isZero();
    }
    /** A 審査 #841 P1: 署名済みでも OCR から収下していなければ降級しない */
    @Test void theFallbackNeverSavesASignedVisitThatIsNotCollectedYet() throws Exception {
        Visit v=visit(false);resolveVisit(v);String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");
        assertThat(jdbc.queryForObject("SELECT collected_at FROM counter_sessions WHERE id=?",Object.class,v.id)).isNull();
        ObjectNode context=profileContext(v);
        var save=profileSave(v,json.createObjectNode(),context);
        save.setCustomerName("合成 太郎");save.setCounterProfileChoiceRev(null);
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips",Integer.class)).isZero();
    }
    /** A 審査 #841 P3: 受付と別の顧客へ保存する取り違えは、署名・収下の後でも降級しない。
     *  最初に止めるのは SlipService.refuseSlipForAnotherPerson（G6）—— 降級側の顧客一致を外してもこの用例は 409 のまま（二重の守り） */
    @Test void theFallbackNeverCoversASaveForAnotherCustomer() throws Exception {
        Visit v=signedCollectedVisit();ObjectNode context=profileContext(v);
        assertThat(v.chosen).isNotEqualTo(v.first);
        var save=profileSave(v,json.createObjectNode(),context);
        save.setCustomerName("合成 太郎");save.setCounterProfileChoiceRev(null);save.setCustomerId(v.chosen);
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips",Integer.class)).isZero();
    }
    /** 🔴 強制印刷（大王 2026-10-14）: 別タブ（取り違えの門で 409）でも、旗が立てば受付を見ずに保存する。受付には結ばず、空の住所は主档へ書かない */
    @Test void aForcedPrintSavesEvenWhereTheMixUpGuardWouldStopAndNeverBindsTheVisit() throws Exception {
        Visit v=signedCollectedVisit(visit(false,"{\"mode\":\"PURCHASE\",\"total\":1000,\"items\":[{\"productName\":\"合成鉄\",\"unitPrice\":100}]}",true,"合成 旧口座",""));
        ObjectNode context=profileContext(v);
        var save=profileSave(v,json.createObjectNode(),context);
        save.setCustomerName("GOUSEI TARO");save.setTransactionAddress(null);save.setCounterProfileChoiceRev(null);save.setCounterPcTabKey("another-tab");
        mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isConflict());                 // 対照
        save.setForcePrint(true);
        var body=json.readTree(mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(save))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        assertThat(body.path("transactionProfileChoice").path("generatedBy").asText()).isEqualTo("FORCED_PRINT");
        assertThat(body.path("transactionAddress").asText()).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_session_slips WHERE slip_id=?",Integer.class,body.path("id").asLong())).isZero();
        assertThat(jdbc.queryForObject("SELECT coalesce(address,'') FROM customers WHERE id=?",String.class,v.first)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,v.first)).isEqualTo("合成 旧口座");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
    }
    @Test void theRegisteredFallbackIsOnlyForASignedVisitThatCannotBeChosen() throws Exception {
        Visit v=signedCollectedVisit();
        fallback(v).andExpect(status().isConflict());              // 普通に選べる便は普通に選ぶ
        mvc.perform(post(profileRoute(v)+"/registered-fallback").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.createObjectNode().put("pcTabKey","another-tab").toString())).andExpect(status().isForbidden());
    }
    /** 🔴 101147 の形: 伝票は受付なしで先に保存済み（どの受付にも結ばれていない）→ 新しい受付で登録保存 → 更新で受付を名乗って署名を結ぶ */
    @Test void anAlreadySavedSlipCanBeResavedWithTheRegisteredProfileAndGetsTheSignature() throws Exception {
        Visit v=signedNormalVisit(true);
        ObjectNode before=profileContext(v);
        ObjectNode plain=json.createObjectNode();plain.putObject("name").put("value","合成 太郎");plain.putObject("address").put("value","受付なしの住所");plain.put("choiceRev","none");
        var first=profileSave(v,plain,before);
        first.setCounterSessionId(null);first.setCounterPcTabKey(null);first.setCounterProfileChoiceRev(null);
        first.setCounterAccountSelectionVersion(null);first.setCounterVehicleVersion(null);first.setTransactionAddress(null);
        var saved=json.readTree(mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(first))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        long slipId=saved.path("id").asLong();int version=saved.path("version").asInt();
        breakSignedSource(v);
        var choice=(ObjectNode)json.readTree(mvc.perform(post(profileRoute(v)+"/registered-fallback").header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.createObjectNode().put("pcTabKey",TAB).put("slipId",slipId).put("expectedSlipVersion",version).toString()))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        var update=profileSave(v,choice,profileContext(v));
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/slips/"+slipId).header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.writeValueAsString(update)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("SOURCE_CHANGED_REGISTERED"));
        sessions.attachSlip(v.id,slipId);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_session_slips WHERE session_id=? AND slip_id=?",Integer.class,v.id,slipId)).isEqualTo(1);
    }
    /** 普通の受付（別の来店者ではない・証件で一意）。署名まで。collect=true なら収下も */
    private Visit signedNormalVisit(boolean collect) throws Exception {
        Visit v=visit(false,"{\"mode\":\"PURCHASE\"}",true,"合成 太郎","現在の訂正済申告住所");
        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=?",v.chosen);jdbc.update("UPDATE customers SET name='別の合成人物' WHERE id=?",v.chosen);document(v.first);
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");
        if(collect) sessions.collect(v.id);
        return v;
    }
    /** A 審 #786 P1: 署名済みでも収下前（先に署名して認人前）は登録保存を使わせない */
    @Test void theRegisteredFallbackWaitsForTheCollection() throws Exception {
        Visit v=signedNormalVisit(false);
        assertThat(profileContext(v).path("reason").asText()).isEqualTo("WAITING_COLLECTION");
        fallback(v).andExpect(status().isConflict());
    }
    @Test void theRegisteredFallbackNeedsASignature() throws Exception {
        Visit u=visit(false);resolveVisit(u);
        fallback(u).andExpect(status().isConflict());              // 署名が無い便は使えない
    }

    private Visit signedCollectedVisit() throws Exception {
        return signedCollectedVisit(visit(false));
    }
    private Visit signedCollectedVisit(Visit v) throws Exception {
        resolveVisit(v);String envelope=json.writeValueAsString(java.util.Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);return v;
    }
    private String profileRoute(Visit v) {return "/counter/sessions/"+v.id+"/transaction-profile-choice";}
    private ObjectNode profileContext(Visit v) throws Exception {
        var response=mvc.perform(get(profileRoute(v)).header("Authorization",token("OPERATOR")).param("pcTabKey",TAB)).andExpect(status().isOk()).andReturn();
        return (ObjectNode)json.readTree(response.getResponse().getContentAsString());
    }
    private ObjectNode profileBody(ObjectNode context,String nameSource,String addressSource) {
        var body=json.createObjectNode().put("pcTabKey",TAB).put("expectedChoiceRev",context.path("choiceRev").asText(null));
        for(String key:List.of("accountSelectionVersion","identityVersion","vehicleVersion")) body.set(key,context.path(key));
        var name=json.createObjectNode().put("source",nameSource);if("CUSTOM".equals(nameSource)) name.put("customValue","本次手入力の別名");
        var address=json.createObjectNode().put("source",addressSource);if("CUSTOM".equals(addressSource)) address.put("customValue","本次手入力の別住所");
        body.set("name",name);body.set("address",address);return body;
    }
    private CreateSlipRequest profileSave(Visit v,ObjectNode choice,ObjectNode context) {
        return CreateSlipRequest.builder().customerId(v.first).customerName(choice.path("name").path("value").asText())
            .transactionAddress(choice.path("address").path("value").asText()).plateNo("9539")
            .operatorName("合成担当").clientRequestKey(UUID.randomUUID().toString()).counterSessionId(v.id).counterPcTabKey(TAB)
            .counterProfileChoiceRev(choice.path("choiceRev").asText()).counterAccountSelectionVersion(context.path("accountSelectionVersion").asText())
            .counterVehicleVersion(context.path("vehicleVersion").asText()).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
    }

    private Visit legacyVisit() throws Exception {
        Visit v=visit(false);
        /* 2026-10-22 大王「没扫过证件、没证件图片的人登记时不要再弹出来干扰」: 控えを持たない旧い主档は選択頁を作らない。
           選択頁が<b>別の理由で</b>出たときに操作員が無図の老客を選ぶ流れ（#22 ②）を守るため、別の車号の同名の客に
           生年月日の食い違う控えを残す（＝控えの食い違い＝不確かな候補）。これが無いと規則 R が「合成」をそのまま認める
           （→ legacyVisitWithoutStoredConflict…）。 */
        jdbc.update("UPDATE customer_id_documents SET id_birth_date='1980-01-02' WHERE customer_id=?",v.chosen);
        jdbc.update("UPDATE customers SET name='合成',plate_no='9539',birth_date=NULL WHERE id=?",v.first);
        return new Visit(v.id,v.device,v.intake,v.first,v.first,v.declared,v.key);
    }
    private void legacyHistory(Visit v,String status,boolean test) {
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status,is_test) VALUES (777777,CURRENT_TIMESTAMP,?,'合成','9539',?,?)",v.chosen,status,test);
    }

    private Visit visit(boolean multiple) throws Exception {
        return visit(multiple,"{\"mode\":\"PURCHASE\",\"total\":1000,\"items\":[{\"productName\":\"合成鉄\",\"unitPrice\":100}]}",true);
    }
    private Visit visit(boolean multiple,String initialDisplay) throws Exception {
        return visit(multiple,initialDisplay,false);
    }
    private Visit visit(boolean multiple,String initialDisplay,boolean profile) throws Exception {
        return visit(multiple,initialDisplay,profile,"誤選の別人","登録側の合成住所");
    }
    private Visit visit(boolean multiple,String initialDisplay,boolean profile,String registeredName,String registeredAddress) throws Exception {
        UUID shift=UUID.randomUUID();
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)",shift);
        var issued=devices.issue("選択試験","PRIMARY","検証");UUID device=issued.device().id();
        jdbc.update("UPDATE counter_devices SET last_seen_at=?,shift_id=? WHERE id=?",java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")),shift,device);
        long first=customers.create(CustomerDTO.builder().name(registeredName).address(registeredAddress).plateNo("8888").customerKind("INDIVIDUAL").build()).getId();
        long chosen=customers.create(CustomerDTO.builder().name("合成 太郎").plateNo("7777").address("既存主档住所").phone("000-0000-0099").customerKind("INDIVIDUAL").build()).getId();
        document(chosen);if(multiple) document(first);
        UUID id=sessions.request(device,1L,"合成担当",TAB,multiple?"9639":"9539",multiple?null:first,null,initialDisplay,null);
        if(afterHandoff!=null) afterHandoff.accept(id,first);
        sessions.claimPending(device);
        long intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,doc_no,doc_type,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,'123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP) RETURNING id",Long.class,SHA,new byte[]{1},OCR);
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",intake,id);
        var declared=json.readTree("{\"name\":\"合成 太郎\",\"address\":\"現在の訂正済申告住所\",\"phone\":\"000-0000-0011\"}");
        if(profile) {
            sessions.markStep(id,device,"PROFILE",json.writeValueAsString(java.util.Map.of("declared",declared)));
            registration.select(id,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
            registration.confirm(id,device,declared);
        }
        return new Visit(id,device,intake,first,chosen,declared,issued.plainCode());
    }
    private void document(long customer) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE','合成 太郎','架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP)",customer,"0".repeat(64),new byte[]{1});
    }
    private CustomerDocumentResolution resolve(Visit v) throws Exception {
        return registration.resolveDocument(v.device,new CustomerDocumentResolution.Request(v.id,v.intake,SHA,v.declared,display(v).path("operatorDocumentChoiceVersion").asText(null)));
    }
    private ObjectNode signature(Visit v,String display) throws Exception {
        var image=new java.awt.image.BufferedImage(8,8,java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var ink=image.createGraphics();ink.setColor(java.awt.Color.BLACK);ink.drawLine(1,1,6,6);ink.dispose();
        var bytes=new java.io.ByteArrayOutputStream();javax.imageio.ImageIO.write(image,"png",bytes);
        return json.createObjectNode().put("sessionId",v.id.toString()).put("imagePngBase64",java.util.Base64.getEncoder().encodeToString(bytes.toByteArray()))
            .put("strokeJson","[[{\"x\":1,\"y\":1},{\"x\":6,\"y\":6}]]").put("imageWidth",8).put("imageHeight",8)
            .put("pointCount",2).put("strokeCount",1).put("durationMs",10).put("inputKind","TOUCH").put("displayJson",display).put("consentVersion","choice-test-v1");
    }
    private String route(Visit v) {return "/counter/sessions/"+v.id+"/document-customer-choice";}
    private String token(String role) {return "Bearer "+auth.getJwtUtil().generateToken(1L,"合成担当",role,epochs.currentFresh());}
    private ObjectNode context(Visit v) throws Exception {
        MvcResult result=mvc.perform(get(route(v)).header("Authorization",token("OPERATOR")).param("pcTabKey",TAB)).andExpect(status().isOk()).andReturn();
        return (ObjectNode)json.readTree(result.getResponse().getContentAsString());
    }
    private org.springframework.test.web.servlet.ResultActions choose(Visit v,ObjectNode context,long chosen) throws Exception {
        return mvc.perform(post(route(v)).header("Authorization",token("OPERATOR")).contentType("application/json").content(context.deepCopy().put("chosenCustomerId",chosen).toString()));
    }
    private void display(Visit v,String path,String value) {jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb,?::text[],?::jsonb)::text WHERE id=?",path,value,v.id);}
    private JsonNode display(Visit v) throws Exception {return json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.id));}
    private java.util.Map<String,Object> demographics(long customer) {return jdbc.queryForMap("SELECT name,address,birth_date,phone,occupation,plate_no,plate_region,plate_class,plate_kana,customer_kind FROM customers WHERE id=?",customer);}
    private String snapshot(Visit v) throws Exception {
        return json.writeValueAsString(List.of(jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?",v.id),
            jdbc.queryForList("SELECT * FROM customer_id_document_intake WHERE id=?",v.intake),
            jdbc.queryForList("SELECT * FROM customers ORDER BY id"),jdbc.queryForList("SELECT * FROM customer_id_documents ORDER BY id"),
            jdbc.queryForList("SELECT * FROM customer_id_document_audit WHERE intake_id=? ORDER BY id",v.intake),
            jdbc.queryForList("SELECT * FROM counter_signatures WHERE session_id=? ORDER BY id",v.id),
            jdbc.queryForList("SELECT * FROM counter_session_slips WHERE session_id=? ORDER BY seq",v.id)));
    }
}
