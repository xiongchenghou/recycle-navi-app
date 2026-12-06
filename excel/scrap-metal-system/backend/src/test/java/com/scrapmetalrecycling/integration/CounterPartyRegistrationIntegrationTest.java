package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.time.LocalDateTime;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;

/** Synthetic, isolated PG15 business regressions; not a production-data or physical-device test. */
@Testcontainers(disabledWithoutDocker = true)
class CounterPartyRegistrationIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static TransactionTemplate tx;
    static final ObjectMapper JSON = new ObjectMapper();
    CounterPartyRegistrationService registration;
    CounterSessionService sessions;
    UUID device;
    UUID session;
    long intake;
    String plate;
    static final String OCR = "{\"name\":\"架空 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\"}";
    static final String PERSON = "{\"name\":\"架空 太郎\",\"address\":\"連絡先二丁目\",\"phone\":\"000-0000-0011\",\"occupation\":\"会社員\"}";
    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds); tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
    }
    @BeforeEach void setup() {
        // This PG15 container belongs only to this class; documents from another test must not
        // masquerade as a returning-person match for the shared synthetic OCR identity.
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
        registration = new CounterPartyRegistrationService(jdbc);
        sessions = new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
        device=UUID.randomUUID(); session=UUID.randomUUID(); plate=UUID.randomUUID().toString().substring(0,8);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成受付','PRIMARY',?, ?,?,'ACTIVE',?,'合成管理者')",device,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-", "")+"0".repeat(32),LocalDateTime.now());
        intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) VALUES ('FRONT','image/png',1,?,?,'UPLOAD','DONE',?,?) RETURNING id",Long.class,"0".repeat(64),new byte[]{1},OCR,LocalDateTime.now());
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,intake_id,created_at,updated_at,expires_at) VALUES (?,?,1,'合成操作員','tab-1',?,'PROFILE','IN_PROGRESS','{}',?,?,?,?)",session,device,plate,intake,LocalDateTime.now(),LocalDateTime.now(),LocalDateTime.now().plusHours(2));
    }
    long company(String companyPlate) {return jdbc.queryForObject("INSERT INTO customers(name,address,phone,plate_no,customer_kind) VALUES ('合成会社','会社住所','000-0000-9999',?,'CORPORATE') RETURNING id",Long.class,companyPlate);}
    @Test void selectedCompanyDetailsComeFromPcMasterNotTabletOrDriver() throws Exception {
        long pc=company("company-vehicle"); pcAssigned(pc);
        var selected=registration.select(session,device,new CounterPartyRegistrationService.Selection("CORPORATE",pc,"偽会社","司机地址","司机电话"));
        assertThat(selected.selection().path("company").path("address").asText()).isEqualTo("会社住所");
        assertThat(selected.selection().path("company").path("phone").asText()).isEqualTo("000-0000-9999");
        confirm(); complete(); var collected=collect();
        assertThat(JSON.readTree(collected.submittedJson()).path("declared").path("company").path("phone").asText()).isEqualTo("000-0000-9999");
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?",String.class,pc)).isEqualTo("000-0000-9999");
        assertThat(jdbc.queryForObject("SELECT phone FROM customer_contacts WHERE customer_id=?",String.class,pc)).isEqualTo("000-0000-0011");
    }
    @Test void explicitCompanyPhoneIsVisitSnapshotNotDriverPhoneOrMasterWrite() throws Exception {
        long pc=company("company-vehicle");registration.select(session,device,pcAssigned(pc));
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);
        declared.put("companyPhoneEdited",true);declared.set("company",JSON.createObjectNode().put("phone","000-0000-0088"));
        var confirmed=registration.confirm(session,device,declared);
        assertThat(confirmed.declared().path("company").path("phone").asText()).isEqualTo("000-0000-0088");
        complete();var collected=collect();
        assertThat(JSON.readTree(collected.submittedJson()).path("declared").path("company").path("phone").asText()).isEqualTo("000-0000-0088");
        assertThat(display().path("company").path("phone").asText()).isEqualTo("000-0000-0088");
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?",String.class,pc)).isEqualTo("000-0000-9999");
        assertThat(jdbc.queryForObject("SELECT phone FROM customer_contacts WHERE customer_id=?",String.class,pc)).isEqualTo("000-0000-0011");
    }
    @Test void sameConfirmedDriverCanCorrectOnlyThisVisitsCompanyPhoneBeforeSigning() throws Exception {
        long pc=company("company-vehicle");registration.select(session,device,pcAssigned(pc));confirm();
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);
        declared.put("companyPhoneEdited",true);declared.set("company",JSON.createObjectNode().put("phone","000-0000-0088"));
        assertThat(registration.confirm(session,device,declared).declared().path("company").path("phone").asText()).isEqualTo("000-0000-0088");
        // Reloaded clients may submit the unchanged driver without a fresh company edit marker.
        assertThat(registration.confirm(session,device,JSON.readTree(PERSON)).declared().path("company").path("phone").asText()).isEqualTo("000-0000-0088");
        declared.set("company",JSON.createObjectNode().put("phone",""));
        assertThat(registration.confirm(session,device,declared).declared().path("company").path("phone").asText()).isEmpty();
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?",String.class,pc)).isEqualTo("000-0000-9999");
    }
    CounterPartyRegistrationService.Selection pcAssigned(long id) {
        try {
            var assigned=(com.fasterxml.jackson.databind.node.ObjectNode)display(); assigned.put("pcCustomerId",id);
            jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=? WHERE id=?",id,assigned.toString(),session);
            return new CounterPartyRegistrationService.Selection("CORPORATE",id,null,null,null);
        } catch(Exception e) {throw new IllegalStateException(e);}
    }
    void confirm() throws Exception {registration.confirm(session,device,JSON.readTree(PERSON));}
    void complete() {
        if(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,session)==0) {
            String png=java.util.Base64.getEncoder().encodeToString(new byte[]{(byte)137,80,78,71,13,10,26,10,1});
            new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(session,device,png,"[[1,2,3]]",10,10,3,1,500,false,"TOUCH",1000L,null,"test-v1"));
        }
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED', submitted_at=now(), signed_at=? WHERE id=?",LocalDateTime.now(),session);
    }
    CounterSessionService.SessionRow collect() {return tx.execute(status->sessions.collect(session));}
    JsonNode display() throws Exception {return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,session));}
    long count(String table) {return jdbc.queryForObject("SELECT count(*) FROM "+table,Long.class);}
    @Test void rejectsBeforeScanAndAnotherDevice() {
        jdbc.update("UPDATE customer_id_document_intake SET ocr_status='PENDING' WHERE id=?",intake);
        assertThatThrownBy(()->registration.state(session,device)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->registration.state(session,UUID.randomUUID())).isInstanceOf(IllegalArgumentException.class);
    }

    @Test void restoresCurrentManualDeclarationWithoutInventingAnIntakeOrVerification() throws Exception {
        jdbc.update("UPDATE counter_sessions SET intake_id=NULL, display_json=?, submitted_json=? WHERE id=?",
                "{\"idExitRoute\":\"CUSTOMER_INPUT\"}",
                "{\"declared\":{\"name\":\"手填 太郎\",\"address\":\"申告住所三丁目\",\"phone\":\"000-0000-0088\",\"age\":\"36\"}}", session);
        var restored=registration.state(session,device);
        assertThat(restored.selection().path("kind").asText()).isEqualTo("INDIVIDUAL");
        assertThat(restored.declared().path("address").asText()).isEqualTo("申告住所三丁目");
        assertThat(restored.declared().path("phone").asText()).isEqualTo("000-0000-0088");
        assertThat(restored.declared().path("age").asText()).isEqualTo("36");
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,session)).isNull();
        assertThat(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,session)).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Long.class,session)).isZero();
        assertThatThrownBy(()->registration.state(session,UUID.randomUUID())).isInstanceOf(IllegalArgumentException.class);
    }

    @Test void doesNotRestoreManualHistoryThroughAnOrdinaryUnscannedOrSaleSession() {
        jdbc.update("UPDATE counter_sessions SET intake_id=NULL, submitted_json=? WHERE id=?", "{\"declared\":{"+"\"name\":\"手填 太郎\"}}",session);
        assertThatThrownBy(()->registration.state(session,device)).isInstanceOf(IllegalArgumentException.class);
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?", "{\"mode\":\"SALE\",\"idExitRoute\":\"CUSTOMER_INPUT\"}",session);
        assertThatThrownBy(()->registration.state(session,device)).isInstanceOf(IllegalStateException.class);
    }
    @Test void noPcCompanyCannotBeInferredFromCurrentOrFormerPlate() {
        long a=company(plate),b=company("elsewhere");
        jdbc.update("INSERT INTO customer_former_identities(customer_id,former_plate_no,created_at) VALUES (?,?,?)",b,plate,LocalDateTime.now());
        assertThat(registration.state(session,device).companies()).isEmpty();
        assertThat(registration.select(session,device,new CounterPartyRegistrationService.Selection("CORPORATE",a,null,null,null)).selection().path("companySelectionRequired").asBoolean()).isTrue();
    }
    @Test void selectConfirmReselectDoNotWriteMastersAndClearOldDeclaration() throws Exception {
        long a=company(plate),b=company(plate),customers=count("customers"),contacts=count("customer_contacts");
        registration.select(session,device,pcAssigned(a)); confirm();
        assertThat(count("customers")).isEqualTo(customers); assertThat(count("customer_contacts")).isEqualTo(contacts);
        registration.select(session,device,pcAssigned(b));
        assertThat(registration.state(session,device).declared().isMissingNode()).isTrue();
        assertThat(display().path("partySelection").path("confirmed").asBoolean()).isFalse();
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        assertThat(display().has("company")).isFalse(); assertThat(display().has("contact")).isFalse();
    }
    @Test void pcCreatedCompanyCollectIsAtomicAndIdempotentAndDoesNotForgeIdentityOne() throws Exception {
        long pc=company("new-plate"),customers=count("customers"),contacts=count("customer_contacts");
        jdbc.update("UPDATE counter_sessions SET identity_resolution=? WHERE id=?","{\"outcome\":\"NOT_FOUND\"}",session);
        var fresh=pcAssigned(pc);
        registration.select(session,device,fresh); confirm(); registration.select(session,device,fresh); confirm(); complete();
        var result=collect(); var repeated=collect();
        assertThat(count("customers")).isEqualTo(customers); assertThat(count("customer_contacts")).isEqualTo(contacts+1);
        assertThat(result.partyConfirmedCustomerId()).isEqualTo(pc).isEqualTo(repeated.customerId());
        assertThat(result.identityResolution()).contains("NOT_FOUND").doesNotContain("ONE");
        assertThat(display().path("partySelection").path("person").has("occupation")).isFalse();
    }
    @Test void pcDetailsCannotEraseCustomerChoiceAndStaleAutosaveCannotReplacePerson() throws Exception {
        long a=company(plate); registration.select(session,device,pcAssigned(a)); confirm();
        sessions.updateDisplay(session,"{\"partyKind\":\"INDIVIDUAL\",\"partySelection\":{\"companyId\":999},\"items\":[{\"name\":\"鉄\"}],\"total\":\"1000\"}");
        assertThat(display().path("partyKind").asText()).isEqualTo("CORPORATE");
        assertThat(display().path("partySelection").path("companyId").asLong()).isEqualTo(a);
        assertThat(display().path("items").size()).isEqualTo(1);
        assertThat(sessions.find(session).orElseThrow().collectedAt()).isNull();
        sessions.saveDeclared(session,device,"{\"declared\":{\"name\":\"古い人\",\"phone\":\"000-0000-0099\"}}");
        assertThat(registration.state(session,device).declared().path("name").asText()).isEqualTo("架空 太郎");
        assertThat(registration.state(session,device).declared().path("company").path("id").asLong()).isEqualTo(a);
    }
    long documentedContact(long company,String name,String phone) {
        long contact=jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,phone,birth_date,is_primary,created_at,updated_at) VALUES (?,?,?,'1990-01-02',false,?,?) RETURNING id",Long.class,company,name,phone,LocalDateTime.now(),LocalDateTime.now());
        jdbc.update("INSERT INTO customer_id_documents(customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,source,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,?,'FRONT','image/png',1,?,?,'UPLOAD',?,'架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',?)",company,contact,"0".repeat(64),new byte[]{1},name,LocalDateTime.now());
        return contact;
    }
    @Test void sameCompanyMatchingOnlyAndAmbiguityDoesNotCreateAnotherContact() throws Exception {
        long a=company(plate),b=company(plate); documentedContact(a,"架空 太郎","000-0000-0011"); documentedContact(b,"架空 太郎","000-0000-0022");
        var selected=registration.select(session,device,pcAssigned(a));
        assertThat(selected.displayJson()).contains("000-0000-0011").doesNotContain("000-0000-0022");
        long recent=documentedContact(a,"架空 太郎","000-0000-0033");long contacts=count("customer_contacts");
        // 2026-10-31（司機管理 V12）: 同じ会社に同じ人が 2 行あっても受付を止めない（最高指示「宁可记错，也不能挡营业」）。
        // 重複は画面の「合併」で 1 人にする。それまでは最近来た方へ決め打ちし、3 行目を作らない
        visit(recent,LocalDateTime.now().minusDays(1));
        var again=registration.select(session,device,pcAssigned(a));
        assertThat(again.selection().path("matchedContactId").asLong()).isEqualTo(recent);
        assertThat(again.displayJson()).contains("000-0000-0033");
        confirm();complete();collect();
        assertThat(display().path("partySelection").path("contactId").asLong()).isEqualTo(recent);
        assertThat(count("customer_contacts")).isEqualTo(contacts);
    }
    long visit(long contact,LocalDateTime at) {
        long customer=jdbc.queryForObject("SELECT customer_id FROM customer_contacts WHERE id=?",Long.class,contact);
        return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,visitor_contact_id,created_at) VALUES ((SELECT coalesce(max(slip_no),900000)+1 FROM slips),?,?,'合成会社',?,'合成操作員',10,1000,91,'PURCHASE','SAVED','CASH',?,?) RETURNING id",Long.class,at,customer,plate,contact,LocalDateTime.now());
    }
    long rosterContact(long company,String name,String birth) {
        return jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,phone,birth_date,is_primary,created_at,updated_at) VALUES (?,?,'000-0000-0077',CAST(? AS date),false,now(),now()) RETURNING id",Long.class,company,name,birth);
    }
    /** 2026-10-31 司機の重複の根因（Cools 3 人×2 行）: 名簿に同じ氏名＋生年月日の人が居るのに、写しが挂かっていないだけで 2 人目を作っていた */
    @Test void aRosterDriverWithoutAnAttachedIdIsRecognisedByNameAndBirthAndNotCreatedAgain() throws Exception {
        long a=company(plate),contact=rosterContact(a,"架空　太郎","1990-01-02");
        var selected=registration.select(session,device,pcAssigned(a));
        assertThat(selected.selection().path("matchedContactId").asLong()).isEqualTo(contact);
        confirm();complete();collect();
        assertThat(display().path("partySelection").path("contactId").asLong()).isEqualTo(contact);
        assertThat(count("customer_contacts")).isEqualTo(1);
    }
    /** 生年月日が名簿に無い人（Cools の 21 号）も氏名で同じ人。生年月日が両方あって違えば同姓同名の別人 */
    @Test void aRosterDriverWithoutBirthMatchesByNameButADifferentBirthIsAnotherPerson() throws Exception {
        long a=company(plate),noBirth=rosterContact(a,"架空 太郎",null);
        assertThat(registration.select(session,device,pcAssigned(a)).selection().path("matchedContactId").asLong()).isEqualTo(noBirth);
        jdbc.update("UPDATE customer_contacts SET birth_date='1971-05-05' WHERE id=?",noBirth);
        assertThat(registration.select(session,device,pcAssigned(a)).selection().has("matchedContactId")).isFalse();
        confirm();complete();collect();
        assertThat(count("customer_contacts")).isEqualTo(2);
    }
    /** 「不再来了」で収起した人がまた証件で来たら、受付が名簿へ戻す（108 の「隠した老客は戻る」と同じ） */
    @Test void aHiddenDriverWhoComesBackIsRestoredAndTheRestoreIsAudited() throws Exception {
        long a=company(plate),contact=documentedContact(a,"架空 太郎","000-0000-0011");
        jdbc.update("UPDATE customer_contacts SET hidden_at=now(),hidden_by_name='合成操作員' WHERE id=?",contact);
        registration.select(session,device,pcAssigned(a));confirm();complete();collect();
        assertThat(display().path("partySelection").path("contactId").asLong()).isEqualTo(contact);
        assertThat(jdbc.queryForObject("SELECT hidden_at IS NULL FROM customer_contacts WHERE id=?",Boolean.class,contact)).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_contact_audit WHERE contact_id=? AND action='RESTORE'",Long.class,contact)).isEqualTo(1);
        assertThat(count("customer_contacts")).isEqualTo(1);
    }
    /** 合併で吸収された行に挂かった写しで認めても、残った方の人として扱う（死んだ行へ来店を積まない） */
    @Test void anIdOnAMergedAwayRowResolvesToTheSurvivor() throws Exception {
        long a=company(plate),gone=documentedContact(a,"架空 太郎","000-0000-0011"),kept=rosterContact(a,"別名 次郎","1980-01-01");
        jdbc.update("UPDATE customer_contacts SET phone='000-0000-0044' WHERE id=?",kept);
        jdbc.update("UPDATE customer_contacts SET merged_into_contact_id=?,merged_at=now(),hidden_at=now() WHERE id=?",kept,gone);
        var selected=registration.select(session,device,pcAssigned(a));
        assertThat(selected.selection().path("matchedContactId").asLong()).isEqualTo(kept);
        assertThat(selected.displayJson()).contains("000-0000-0044").doesNotContain("000-0000-0011");
        confirm();complete();collect();
        assertThat(display().path("partySelection").path("contactId").asLong()).isEqualTo(kept);
        assertThat(count("customer_contacts")).isEqualTo(2);
    }
    @Test void collectedCompanyLinksSlipSignatureAndContactDocumentThenReturnsSamePersonsPhone() throws Exception {
        long a=company(plate); registration.select(session,device,pcAssigned(a)); confirm();
        var signatures=new CounterSignatureService(jdbc);
        String png=java.util.Base64.getEncoder().encodeToString(new byte[]{(byte)137,80,78,71,13,10,26,10,1});
        signatures.save(new CounterSignatureService.SaveCommand(session,device,png,"[[1,2,3]]",10,10,3,1,500,false,"TOUCH",1000L,null,"test-v1"));
        complete();var collected=collect();long contact=display().path("partySelection").path("contactId").asLong();
        assertThat(collected.customerId()).isEqualTo(a);assertThat(contact).isPositive();
        long slip=jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,created_at) VALUES (987654,?,?,?,?, '合成操作員',10,1000,91,'PURCHASE','SAVED','CASH',?) RETURNING id",Long.class,LocalDateTime.now(),a,"合成会社",plate,LocalDateTime.now());
        tx.executeWithoutResult(status->{sessions.attachSlip(session,slip);signatures.attachToSlip(session,slip);});
        assertThat(signatures.findMeta(session).orElseThrow().slipId()).isEqualTo(slip);
        assertThat(signatures.findPng(sessions.sessionForSlip(slip).orElseThrow())).isPresent();
        Long resolved=sessions.resolveHandoverContact(session,null);assertThat(resolved).isEqualTo(contact);
        var intakeService=new CustomerIdDocumentIntakeService(jdbc,org.mockito.Mockito.mock(CustomerIdDocumentAuditService.class),org.mockito.Mockito.mock(IdDocumentOcrService.class));
        tx.executeWithoutResult(status->intakeService.attach(a,resolved,intake,new com.scrapmetalrecycling.dto.CurrentActor(1L,"synthetic","合成操作員",null,java.util.Set.of())));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id=? AND contact_id=?",Long.class,a,contact)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id=? AND contact_id IS NULL",Long.class,a)).isZero();
        UUID next=UUID.randomUUID();jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,intake_id,created_at,updated_at,expires_at) VALUES (?,?,1,'合成操作員','tab-2',?,'PROFILE','IN_PROGRESS','{}',?,?,?,?)",next,device,plate,intake,LocalDateTime.now(),LocalDateTime.now(),LocalDateTime.now().plusHours(2));
        jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=? WHERE id=?",a,"{\"pcCustomerId\":"+a+"}",next);
        var returning=registration.select(next,device,new CounterPartyRegistrationService.Selection("CORPORATE",null,null,null,null));
        assertThat(returning.selection().path("matchedContactId").asLong()).isEqualTo(contact);
        assertThat(returning.selection().path("returningPerson").has("occupation")).isFalse();
        assertThat(returning.selection().path("returningPerson").path("phone").asText()).isEqualTo("000-0000-0011");
    }
    @Test void rescanningInvalidatesPriorCompanyPersonAndDeclaration() throws Exception {
        registration.select(session,device,pcAssigned(company(plate)));confirm();
        sessions.attachIntake(session,device,intake);
        assertThat(display().has("partySelection")).isFalse();
        assertThat(registration.state(session,device).declared().isMissingNode()).isTrue();
    }

    @Test void editingBeforeSignatureUpdatesConfirmedProfileWithoutWritingMasters() throws Exception {
        long a=company(plate), contacts=count("customer_contacts");registration.select(session,device,pcAssigned(a));confirm();
        var corrected=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);corrected.put("phone","000-0000-0077");
        registration.confirm(session,device,corrected);
        assertThat(registration.state(session,device).declared().path("phone").asText()).isEqualTo("000-0000-0077");
        assertThat(count("customer_contacts")).isEqualTo(contacts);
        // 署名後・印刷前の修正は署名を無効にして受ける（2026-10-14）。主档はやはり書かない
        jdbc.update("UPDATE counter_sessions SET signed_at=now() WHERE id=?",session);
        corrected.put("phone","000-0000-0088");
        registration.confirm(session,device,corrected);
        assertThat(registration.state(session,device).declared().path("phone").asText()).isEqualTo("000-0000-0088");
        assertThat(jdbc.queryForObject("SELECT signed_at FROM counter_sessions WHERE id=?",LocalDateTime.class,session)).isNull();
        assertThat(count("customer_contacts")).isEqualTo(contacts);
        // 印刷済みは従来どおり変えさせない（#58）
        jdbc.update("UPDATE counter_sessions SET signed_at=now(),slip_id=4242 WHERE id=?",session);
        corrected.put("phone","000-0000-0099");
        assertThatThrownBy(()->registration.confirm(session,device,corrected)).isInstanceOf(IllegalStateException.class);
    }

    @Test void concurrentOldAutosaveWaitsForConfirmedPartyBeforeDecidingWhatToWrite() throws Exception {
        registration.select(session,device,pcAssigned(company(plate)));
        try(var executor=java.util.concurrent.Executors.newSingleThreadExecutor()) {
            java.util.concurrent.atomic.AtomicReference<java.util.concurrent.Future<?>> pending=new java.util.concurrent.atomic.AtomicReference<>();
            tx.executeWithoutResult(status->{
                try {confirm();} catch(Exception e) {throw new RuntimeException(e);}
                pending.set(executor.submit(()->tx.executeWithoutResult(other->sessions.saveDeclared(session,device,"{\"declared\":{\"name\":\"古い人\"}}"))));
                long deadline=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(5);
                boolean blocked=false;
                while(System.nanoTime()<deadline) {
                    jdbc.execute("SELECT pg_stat_clear_snapshot()");
                    blocked=jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%counter_sessions%')",Boolean.class);
                    if(blocked) break;
                    try {Thread.sleep(10);} catch(InterruptedException e) {throw new RuntimeException(e);}
                }
                assertThat(blocked).as("concurrent autosave must reach the row lock before commit").isTrue();
            });
            pending.get().get(5,java.util.concurrent.TimeUnit.SECONDS);
        }
        assertThat(registration.state(session,device).declared().path("name").asText()).isEqualTo("架空 太郎");
    }

    @Test void existingCompletedNoSignatureExceptionCanCollectWithoutInventingASignature() throws Exception {
        long pc=company(plate),customers=count("customers"),contacts=count("customer_contacts");
        registration.select(session,device,pcAssigned(pc));confirm();
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED',submitted_at=now(),signed_at=now() WHERE id=?",session);
        collect();
        assertThat(count("customers")).isEqualTo(customers);assertThat(count("customer_contacts")).isEqualTo(contacts+1);
        assertThat(sessions.find(session).orElseThrow().collectedAt()).isNotNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,session)).isZero();
    }

    long personal(String phone) {
        return jdbc.queryForObject("INSERT INTO customers(name,address,phone,occupation,customer_kind) VALUES ('合成個人','住所',?,'自営業','INDIVIDUAL') RETURNING id", Long.class, phone);
    }
    @Test void pcAttachedPersonalProfileSurvivesBothPartySwitches() throws Exception {
        long person=personal("000-0000-0055");
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",person,session);
        var individual=new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null);
        var selected=registration.select(session,device,individual);
        assertThat(selected.selection().path("returningPerson").path("phone").asText()).isEqualTo("000-0000-0055");
        assertThat(selected.selection().path("returningPerson").path("occupation").asText()).isEqualTo("自営業");
        registration.select(session,device,new CounterPartyRegistrationService.Selection("CORPORATE",null,null,null,null));
        var restored=registration.select(session,device,individual);
        assertThat(restored.selection().path("pcCustomerId").asLong()).isEqualTo(person);
        assertThat(restored.selection().path("returningPerson").path("customerId").asLong()).isEqualTo(person);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,session)).isEqualTo(person);
        confirm();
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,session)).isEqualTo(person);
    }
    @Test void documentPointingToAnotherPersonCannotRestorePcSelectedCustomer() {
        long old=personal("000-0000-0055"), actual=personal("000-0000-0066");
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,'FRONT','image/png',1,?,?,'UPLOAD','架空 太郎','架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',?)",actual,"0".repeat(64),new byte[]{1},LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",old,session);
        var selected=registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        assertThat(selected.selection().path("returningPerson").path("phone").asText()).isEqualTo("000-0000-0066");
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,session)).isNull();
        new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)).bindIfPossible(session);
        assertThat(objectResolution().path("pickedCustomerId").asLong()).isEqualTo(old);
        assertThat(objectResolution().path("customerId").asLong()).isEqualTo(actual);
    }
    @Test void pcCompanyIsFirstCandidateWithoutAnyPlateHistoryAndCollectsWithoutNewMaster() throws Exception {
        long pc=company("new-company-vehicle"), plateCompany=company(plate), customers=count("customers");
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",pc,session);
        assertThat(registration.state(session,device).companies()).extracting(CounterPartyRegistrationService.Company::id).containsExactly(pc);
        registration.select(session,device,pcAssigned(pc));confirm();complete();
        assertThat(collect().customerId()).isEqualTo(pc);assertThat(count("customers")).isEqualTo(customers);
    }
    @Test void tabletNewCompanyFieldsNeverCreateAMasterOrReplacePcCompany() {
        long pc=company("pc-plate"),other=company(plate),customers=count("customers");pcAssigned(pc);
        var selected=registration.select(session,device,new CounterPartyRegistrationService.Selection("CORPORATE",other,"合成追加会社","入力住所","000-0000-0099"));
        assertThat(selected.selection().path("companyId").asLong()).isEqualTo(pc);
        assertThat(selected.companies()).extracting(CounterPartyRegistrationService.Company::id).containsExactly(pc);
        assertThat(count("customers")).isEqualTo(customers);
    }
    @Test void corporateVisitorDoesNotNeedOrPersistOccupation() throws Exception {
        registration.select(session,device,pcAssigned(company(plate)));
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);declared.remove("occupation");
        registration.confirm(session,device,declared);
        assertThat(display().path("partySelection").path("person").has("occupation")).isFalse();
        assertThat(registration.state(session,device).declared().path("contact").has("occupation")).isFalse();
        declared.put("occupation","会社員");registration.confirm(session,device,declared);
        assertThat(registration.state(session,device).declared().has("occupation")).isFalse();
    }

    @Test void pcAttachmentWithConflictingBirthDoesNotLeakTheOldPhoneOrBinding() {
        long old=personal("000-0000-0055");
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,id_birth_date,created_at) VALUES (?,'FRONT','image/png',1,?,?,'UPLOAD','1960-01-02',?)",old,"0".repeat(64),new byte[]{1},LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",old,session);
        var state=registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        assertThat(state.selection().has("returningPerson")).isFalse();
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,session)).isNull();
    }
    @Test void ocrAutoBindingDoesNotBecomeOriginalPcCompanyOrPersonalSelection() {
        long auto=personal("000-0000-0055");
        jdbc.update("UPDATE counter_sessions SET customer_id=?,identity_resolution=? WHERE id=?",auto,"{\"outcome\":\"ONE\",\"customerId\":"+auto+"}",session);
        var state=registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        assertThat(state.selection().path("pcCustomerId").isNull()).isTrue();
        assertThat(state.selection().has("returningPerson")).isFalse();
    }
    @Test void missingPcCompanyBoundarySurvivesRefreshAndCannotConfirm() throws Exception {
        company(plate);long customers=count("customers");
        registration.select(session,device,new CounterPartyRegistrationService.Selection("CORPORATE",null,"合成会社","入力住所","000-0000-0099"));
        var refreshed=registration.state(session,device);
        assertThat(refreshed.selection().path("companySelectionRequired").asBoolean()).isTrue();
        assertThat(refreshed.companies()).isEmpty();
        assertThatThrownBy(()->registration.confirm(session,device,JSON.readTree(PERSON))).isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,e->assertThat(e.code()).isEqualTo(CounterPartyRegistrationService.COMPANY_SELECTION_REQUIRED));
        assertThat(count("customers")).isEqualTo(customers);
    }
    @Test void pcCompanyBecomingMergedBeforeCollectKeepsTheSignatureAndRollsBackContactWrites() throws Exception {
        long pc=company(plate),other=company("elsewhere");registration.select(session,device,pcAssigned(pc));
        confirm();complete();jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?",other,pc);
        long customers=count("customers"),contacts=count("customer_contacts");
        assertThatThrownBy(this::collect).hasMessageContaining("PC");
        assertThat(count("customers")).isEqualTo(customers);assertThat(count("customer_contacts")).isEqualTo(contacts);
        assertThat(sessions.find(session).orElseThrow().collectedAt()).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,session)).isEqualTo(1);
    }

    @Test void pcOriginalAssignmentIsServerOwnedAndSurvivesRescan() throws Exception {
        long pc=personal("000-0000-0088"), unrelated=personal("000-0000-0099");
        jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=? WHERE id=?",pc,"{\"pcCustomerId\":"+pc+"}",session);
        sessions.updateDisplay(session,"{\"pcCustomerId\":"+unrelated+"}");
        assertThat(display().path("pcCustomerId").asLong()).isEqualTo(pc);
        var individual=new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null);
        registration.select(session,device,individual);
        sessions.attachIntake(session,device,intake);
        assertThat(display().path("pcCustomerId").asLong()).isEqualTo(pc);
        assertThat(registration.select(session,device,individual).selection().path("returningPerson").path("phone").asText()).isEqualTo("000-0000-0088");
    }
    @Test void corporateKindOnlyUsesPcCompanyEvenWhenItsMasterAddressAndPhoneAreEmpty() throws Exception {
        long pc=company("other-plate"), unrelated=company(plate);
        jdbc.update("UPDATE customers SET address=NULL,phone=NULL WHERE id=?",pc);
        jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=? WHERE id=?",pc,"{\"pcCustomerId\":"+pc+"}",session);
        var selected=registration.select(session,device,new CounterPartyRegistrationService.Selection("CORPORATE",null,null,null,null));
        assertThat(selected.selection().path("companyId").asLong()).isEqualTo(pc);
        assertThat(selected.companies()).extracting(CounterPartyRegistrationService.Company::id).containsExactly(pc);
        assertThat(selected.displayJson()).doesNotContain("000-0000-9999");
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);declared.remove("occupation");
        registration.confirm(session,device,declared);complete();collect();
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,session)).isEqualTo(pc);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM customer_contacts",Long.class)).isEqualTo(pc);
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id=?",String.class,pc)).isNull();
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?",String.class,pc)).isNull();
        assertThat(unrelated).isNotEqualTo(pc);
    }
    @Test void tabletCompanyAndVehicleHistoryCannotAssignTheTransactionCompany() throws Exception {
        long vehicle=company(plate), customers=count("customers");
        var selected=registration.select(session,device,new CounterPartyRegistrationService.Selection("CORPORATE",vehicle,"架空追加会社","住所","000"));
        assertThat(selected.selection().path("companySelectionRequired").asBoolean()).isTrue();
        assertThat(selected.selection().has("companyId")).isFalse();
        assertThat(selected.companies()).isEmpty();
        assertThatThrownBy(()->registration.confirm(session,device,JSON.readTree(PERSON))).isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,e->assertThat(e.code()).isEqualTo(CounterPartyRegistrationService.COMPANY_SELECTION_REQUIRED));
        assertThat(count("customers")).isEqualTo(customers);
    }
    @Test void noOccupationIndividualCanConfirmSignCollectAndPreserveMasterOccupation() throws Exception {
        long pc=personal("000-0000-0055");
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",pc,session);
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);declared.remove("occupation");
        registration.confirm(session,device,declared);complete();collect();
        assertThat(registration.state(session,device).declared().has("occupation")).isFalse();
        assertThat(jdbc.queryForObject("SELECT occupation FROM customers WHERE id=?",String.class,pc)).isEqualTo("自営業");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Long.class,session)).isEqualTo(1);
    }
    // ── OCR 平板 v3.2 T2a: 電話を「とばす」（A 事前審査 10-10 ①(a)）
    com.fasterxml.jackson.databind.node.ObjectNode phoneSkipped() throws Exception {
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);
        declared.put("phone","");declared.putObject("skipped").put("phone","2026-10-10T15:00:00+09:00");
        return declared;
    }
    /**
     * 2026-10-11: PC が明細（銅なし・1 万円未満・指定品目なし）を添えた受付 ＝ 氏名＋署名だけ（identityCheck=NAME_SIGN）。
     * 客の「とばす」が今までどおり効くのはこの受付だけ。鍵の無い受付（明細未確定）は厳しい側 —— 下の strict… の試験
     */
    void nameSign() throws Exception {
        var d=(com.fasterxml.jackson.databind.node.ObjectNode)display();d.put("identityCheck","NAME_SIGN");
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",d.toString(),session);
    }
    @Test void anIndividualWhoSkippedThePhoneConfirmsSignsAndCollectsWithoutTouchingTheMasterPhone() throws Exception {
        nameSign();
        long pc=personal("000-0000-0055");
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",pc,session);
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        var confirmed=registration.confirm(session,device,phoneSkipped());
        assertThat(confirmed.declared().path("skipped").path("phone").asText()).isEqualTo("2026-10-10T15:00:00+09:00");
        assertThat(display().path("partySelection").path("person").path("phone").asText()).isEmpty();
        complete();collect();
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?",String.class,pc)).isEqualTo("000-0000-0055");
    }
    @Test void aBlankPhoneWithoutTheSkipMarkIsStillRejected() throws Exception {
        nameSign();
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        var declared=phoneSkipped();declared.remove("skipped");
        assertThatThrownBy(()->registration.confirm(session,device,declared)).isInstanceOf(IllegalArgumentException.class);
    }
    @Test void aSkipMarkOnATypedPhoneIsDroppedFromTheConfirmedDeclaration() throws Exception {
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        var declared=phoneSkipped();declared.put("phone","000-0000-0011");
        var confirmed=registration.confirm(session,device,declared);
        assertThat(confirmed.declared().path("phone").asText()).isEqualTo("000-0000-0011");
        assertThat(confirmed.declared().has("skipped")).isFalse();
    }
    @Test void anAgeSkipMarkIsKeptOnlyWhileTheAgeIsBlank() throws Exception {
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);
        declared.put("age","");declared.putObject("skipped").put("age","2026-10-10T15:00:00+09:00");
        assertThat(registration.confirm(session,device,declared).declared().path("skipped").path("age").asText()).isEqualTo("2026-10-10T15:00:00+09:00");
    }
    @Test void anAgeSkipMarkOnATypedAgeIsDropped() throws Exception {
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);
        declared.put("age","45");declared.putObject("skipped").put("age","2026-10-10T15:00:00+09:00");
        assertThat(registration.confirm(session,device,declared).declared().has("skipped")).isFalse();
    }
    @Test void anIndividualWhoSkippedTheAddressConfirmsAndCollectsWithoutTouchingTheMasterAddress() throws Exception {
        nameSign();
        long pc=personal("000-0000-0055");
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",pc,session);
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);
        declared.put("address","");declared.putObject("skipped").put("address","2026-10-10T16:30:00+09:00");
        var confirmed=registration.confirm(session,device,declared);
        assertThat(confirmed.declared().path("skipped").path("address").asText()).isEqualTo("2026-10-10T16:30:00+09:00");
        assertThat(confirmed.declared().path("address").asText()).isEmpty();
        complete();collect();
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id=?",String.class,pc)).isEqualTo("住所");
    }
    @Test void aBlankAddressWithoutTheSkipMarkIsStillRejected() throws Exception {
        nameSign();
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);declared.put("address","");
        assertThatThrownBy(()->registration.confirm(session,device,declared)).isInstanceOf(IllegalArgumentException.class);
    }
    @Test void aCompanyDriverWhoSkippedThePhoneKeepsTheContactsStoredPhone() throws Exception {
        nameSign();
        long a=company("company-vehicle");
        long contact=jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,phone,birth_date,is_primary,created_at,updated_at) VALUES (?,'架空 太郎','000-0000-0011','1990-01-02',false,now(),now()) RETURNING id",Long.class,a);
        jdbc.update("INSERT INTO customer_id_documents(customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,?,'FRONT','image/png',1,?,?,'COUNTER','DONE','架空 太郎','架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',now())",a,contact,"1".repeat(64),new byte[]{1});
        registration.select(session,device,pcAssigned(a));
        registration.confirm(session,device,phoneSkipped());complete();collect();
        assertThat(display().path("partySelection").path("contactId").asLong()).isEqualTo(contact);
        assertThat(jdbc.queryForObject("SELECT phone FROM customer_contacts WHERE id=?",String.class,contact)).isEqualTo("000-0000-0011");
        assertThat(count("customer_contacts")).isEqualTo(1);
    }
    @Test void aNewCompanyDriverWhoSkippedThePhoneGetsAContactWithoutAnInventedPhone() throws Exception {
        nameSign();
        long a=company("company-vehicle");registration.select(session,device,pcAssigned(a));
        registration.confirm(session,device,phoneSkipped());complete();collect();
        assertThat(jdbc.queryForObject("SELECT phone FROM customer_contacts WHERE customer_id=?",String.class,a)).isNull();
    }

    @Test void corporateSelectionClearsPersonalSyncedOccupation() throws Exception {
        long pc=company(plate);pcAssigned(pc);
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?","{\"pcCustomerId\":"+pc+",\"occupation\":\"旧客の職業\",\"plateSync\":{\"who\":{\"occupation\":\"PC\",\"plateRegion\":\"PC\"}}}",session);
        registration.select(session,device,new CounterPartyRegistrationService.Selection("CORPORATE",null,null,null,null));
        assertThat(display().has("occupation")).isFalse();
        assertThat(display().path("plateSync").path("who").has("occupation")).isFalse();
        assertThat(display().path("plateSync").path("who").path("plateRegion").asText()).isEqualTo("PC");
    }
    @Test void declarationWithoutScanUsesOnlyPcCompanyAndDoesNotFakeDocumentIdentity() throws Exception {
        long pc=company("other-plate"),other=company(plate);pcAssigned(pc);
        jdbc.update("UPDATE counter_sessions SET intake_id=NULL WHERE id=?",session);
        sessions.saveDeclared(session,device,"{\"declared\":{\"party\":\"CORPORATE\",\"company\":{\"id\":"+other+",\"name\":\"別会社\"},\"contact\":{\"name\":\"申告 太郎\",\"phone\":\"000\"}}}");
        var declared=JSON.readTree(sessions.find(session).orElseThrow().submittedJson()).path("declared");
        assertThat(declared.path("company").path("id").asLong()).isEqualTo(pc);
        assertThat(declared.path("company").path("name").asText()).isEqualTo("合成会社");
        assertThat(declared.path("contact").path("name").asText()).isEqualTo("申告 太郎");
        assertThat(sessions.find(session).orElseThrow().identityResolution()).isNull();
        assertThat(count("customer_contacts")).isZero();
    }
    JsonNode objectResolution() {
        try { return JSON.readTree(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,session)); }
        catch(Exception e) {throw new IllegalStateException(e);}
    }

    /** #445 審査 B2: 係員が PC で書いた職業は、客の select で黙って消さない（PC には見えたままになるため）。 */
    @Test void operatorWrittenOccupationSurvivesIndividualSelect() throws Exception {
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",
                "{\"occupation\":\"建設業\",\"plateSync\":{\"rev\":1,\"by\":\"OPERATOR\",\"who\":{\"occupation\":\"OPERATOR\"}}}", session);
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        assertThat(display().path("occupation").asText()).isEqualTo("建設業");
        assertThat(display().path("plateSync").path("who").path("occupation").asText()).isEqualTo("OPERATOR");
    }

    /** 客側（旧 iPad）が書いた職業は、本人が決まらない select で従来どおり外す。 */
    @Test void customerWrittenOccupationIsStillClearedWhenPersonIsUnbound() throws Exception {
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",
                "{\"occupation\":\"会社員\",\"plateSync\":{\"rev\":1,\"by\":\"CUSTOMER\",\"who\":{\"occupation\":\"CUSTOMER\"}}}", session);
        registration.select(session,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        assertThat(display().has("occupation")).isFalse();
    }


    // ── 2026-10-11 OCR 平板の確認頁: 本人確認が要る受付（identityCheck が無い＝明細未確定・または FULL）
    static final com.scrapmetalrecycling.dto.CurrentActor OPERATOR=new com.scrapmetalrecycling.dto.CurrentActor(1L,null,"合成操作員","OPERATOR",java.util.Set.of());
    CounterPartyRegistrationService.Selection individual() {return new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null);}
    com.fasterxml.jackson.databind.node.ObjectNode person(String name) throws Exception {
        var d=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(PERSON);d.put("name",name);return d;
    }
    String submitted() {return jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,session);}
    static org.assertj.core.api.ThrowingConsumer<CustomerIdDocumentService.IdDocumentException> code(String expected) {
        return e->{assertThat(e.code()).isEqualTo(expected);assertThat(e.status().value()).isEqualTo(400);};
    }

    @Test void strictSessionDoesNotHonourTheTabletsOwnPhoneSkipAndFreezesNothing() throws Exception {
        registration.select(session,device,individual());
        String before=submitted();
        assertThatThrownBy(()->registration.confirm(session,device,phoneSkipped()))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,code("COUNTER_PHONE_REQUIRED"));
        assertThat(submitted()).isEqualTo(before);
        assertThat(display().path("partySelection").path("confirmed").asBoolean()).isFalse();
    }
    @Test void anOperatorPhoneWaiverLetsTheBlankPhoneThroughAndTheDeclarationSaysWhoReleasedIt() throws Exception {
        registration.select(session,device,individual());
        var mark=sessions.recordContactWaiver(session,"PHONE",OPERATOR);
        var declared=phoneSkipped();declared.remove("skipped");
        // 平板が偽った放行の写しは捨てる（server だけが書く）
        declared.putObject("skipReleasedBy").putObject("phone").put("by","偽の係員").put("at","2000-01-01T00:00");
        var confirmed=registration.confirm(session,device,declared);
        assertThat(confirmed.declared().path("phone").asText()).isEmpty();
        assertThat(confirmed.declared().path("skipped").path("phone").asText()).isEqualTo(mark.phone().at());
        assertThat(confirmed.declared().path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成操作員");
        assertThat(confirmed.declared().path("skipReleasedBy").path("phone").path("operatorId").asLong()).isEqualTo(1L);
        assertThat(confirmed.declared().path("skipReleasedBy").path("phone").path("at").asText()).isEqualTo(mark.phone().at());
        assertThat(confirmed.declared().path("skipReleasedBy").has("address")).isFalse();
        complete();collect();
        assertThat(JSON.readTree(submitted()).path("declared").path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成操作員");
    }
    @Test void aForgedReleaseOnATypedPhoneIsDroppedEvenWithoutAWaiver() throws Exception {
        registration.select(session,device,individual());
        var declared=person("架空 太郎");declared.putObject("skipReleasedBy").putObject("phone").put("by","偽の係員");
        assertThat(registration.confirm(session,device,declared).declared().has("skipReleasedBy")).isFalse();
    }
    @Test void strictSessionRejectsTheTabletsAddressSkipButAcceptsTheOperatorsAddressWaiver() throws Exception {
        registration.select(session,device,individual());
        var declared=person("架空 太郎");declared.put("address","");declared.putObject("skipped").put("address","2026-10-10T16:30:00+09:00");
        assertThatThrownBy(()->registration.confirm(session,device,declared))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,code("COUNTER_ADDRESS_REQUIRED"));
        // 電話の放行は住所を通さない
        sessions.recordContactWaiver(session,"PHONE",OPERATOR);
        assertThatThrownBy(()->registration.confirm(session,device,declared))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,code("COUNTER_ADDRESS_REQUIRED"));
        var mark=sessions.recordContactWaiver(session,"ADDRESS",OPERATOR);
        var confirmed=registration.confirm(session,device,declared);
        assertThat(confirmed.declared().path("skipped").path("address").asText()).isEqualTo(mark.address().at());
        assertThat(confirmed.declared().path("skipReleasedBy").path("address").path("by").asText()).isEqualTo("合成操作員");
        // 電話は書いてあるので、電話の放行は申告へ写らない
        assertThat(confirmed.declared().path("skipReleasedBy").has("phone")).isFalse();
        assertThat(confirmed.declared().path("skipped").has("phone")).isFalse();
    }
    @Test void aReturningPersonWhoseMasterHasAnAddressMayLeaveTheAddressBlankInAStrictSession() throws Exception {
        long pc=personal("000-0000-0055");
        registration.select(session,device,individual());
        // 証件・PC で決まった個人（select / resolve が書く personalCustomerId）
        var d=(com.fasterxml.jackson.databind.node.ObjectNode)display();
        ((com.fasterxml.jackson.databind.node.ObjectNode)d.path("partySelection")).put("personalCustomerId",pc);
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",d.toString(),session);
        var declared=person("架空 太郎");declared.put("address","");
        var confirmed=registration.confirm(session,device,declared);
        assertThat(confirmed.declared().path("address").asText()).isEmpty();
        assertThat(confirmed.declared().path("skipped").path("address").asText()).isNotBlank();
        assertThat(confirmed.declared().has("skipReleasedBy")).isFalse();
        // 対照: 主档に住所が無ければ通らない
        jdbc.update("UPDATE customers SET address=NULL WHERE id=?",pc);
        declared.put("phone","000-0000-0012");
        assertThatThrownBy(()->registration.confirm(session,device,declared))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,code("COUNTER_ADDRESS_REQUIRED"));
    }
    @Test void strictNameMustBeTheIdsFullNameButVariantKanjiAndSpacingCountAsTheSame() throws Exception {
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",OCR.replace("架空 太郎","渡邉 太郎"),intake);
        registration.select(session,device,individual());
        assertThatThrownBy(()->registration.confirm(session,device,person("渡辺")))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,code("COUNTER_NAME_NOT_ID_NAME"))
                .satisfies(e->assertThat(e.getMessage()).doesNotContain("渡邉").doesNotContain("太郎"));
        assertThat(display().path("partySelection").path("confirmed").asBoolean()).isFalse();
        assertThat(registration.confirm(session,device,person("渡辺 太郎")).declared().path("name").asText()).isEqualTo("渡辺 太郎");
        assertThat(registration.confirm(session,device,person("渡辺太郎")).declared().path("name").asText()).isEqualTo("渡辺太郎");
    }
    @Test void anOcrNameWithAGluedBirthDateStillMatchesTheDeclaredName() throws Exception {
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",OCR.replace("架空 太郎","栗 正道 昭和50年01月01日生"),intake);
        registration.select(session,device,individual());
        assertThat(registration.confirm(session,device,person("栗 正道")).declared().path("name").asText()).isEqualTo("栗 正道");
    }
    @Test void anIdWithoutAReadableNameIsNotComparedAndANameSignSessionKeepsTodaysNameRule() throws Exception {
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",OCR.replace("\"name\":\"架空 太郎\",",""),intake);
        registration.select(session,device,individual());
        assertThat(registration.confirm(session,device,person("読めない 証明書")).declared().path("name").asText()).isEqualTo("読めない 証明書");
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",OCR.replace("架空 太郎","渡邉 太郎"),intake);
        nameSign();
        assertThat(registration.confirm(session,device,person("渡辺")).declared().path("name").asText()).isEqualTo("渡辺");
    }
}
