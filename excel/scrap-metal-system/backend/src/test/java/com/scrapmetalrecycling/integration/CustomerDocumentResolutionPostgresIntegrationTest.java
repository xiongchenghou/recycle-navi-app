package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CustomerDocumentResolution;
import com.scrapmetalrecycling.controller.CounterAgentRegistrationController;
import com.scrapmetalrecycling.controller.CustomerIdDocumentController;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.service.*;
import org.apache.ibatis.mapping.Environment;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.http.MediaType;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.time.LocalDateTime;
import java.util.UUID;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Real PG15/Flyway, real customer mappers, intake/audit and committed competing transactions. */
@Testcontainers(disabledWithoutDocker = true)
class CustomerDocumentResolutionPostgresIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static TransactionTemplate tx;
    static CustomerDocumentResolutionService resolver;
    static SimpleDriverDataSource dataSource;
    static CustomerService customers;
    static CustomerIdDocumentIntakeService intakes;
    static CustomerMergeService merger;
    static CurrentActorService actors;
    static final ObjectMapper JSON = new ObjectMapper();
    static final String SHA = "0".repeat(64);
    static final String OCR = "{\"name\":\"合成 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\",\"isReadable\":true}";
    UUID device;
    record Visit(UUID sessionId, long intakeId, UUID deviceId) {}

    @BeforeAll static void migrate() throws Exception {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        dataSource=ds;
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
        var config = new MybatisConfiguration();
        config.setMapUnderscoreToCamelCase(true);
        config.setEnvironment(new Environment("document-resolution", new SpringManagedTransactionFactory(), ds));
        config.addMapper(CustomerMapper.class);
        config.addMapper(SlipMapper.class);
        config.addMapper(CustomerFormerIdentityMapper.class);
        config.addMapper(CustomerMergeMapper.class);
        config.addMapper(CustomerPrepaidBalanceMapper.class);
        config.addMapper(OperatorMapper.class);
        config.addMapper(OperatorCapabilityMapper.class);
        var mappers = new SqlSessionTemplate(new MybatisSqlSessionFactoryBuilder().build(config));
        actors=new CurrentActorService(mappers.getMapper(OperatorMapper.class),mappers.getMapper(OperatorCapabilityMapper.class));
        customers = new CustomerService(mappers.getMapper(CustomerMapper.class), mappers.getMapper(SlipMapper.class),
                mappers.getMapper(CustomerFormerIdentityMapper.class), new CustomerHistoryMapper(jdbc,"archive_20260901"), jdbc);
        intakes=new CustomerIdDocumentIntakeService(jdbc, new CustomerIdDocumentAuditService(jdbc), mock(IdDocumentOcrService.class));
        var intakeProxy=new ProxyFactory(intakes);
        intakeProxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(ds),new AnnotationTransactionAttributeSource()));
        intakes=(CustomerIdDocumentIntakeService)intakeProxy.getProxy();
        merger=new CustomerMergeService(mappers.getMapper(CustomerMapper.class),mappers.getMapper(CustomerMergeMapper.class),
                mappers.getMapper(CustomerFormerIdentityMapper.class),mappers.getMapper(CustomerPrepaidBalanceMapper.class),new CustomerIdDocumentAuditService(jdbc));
        resolver = new CustomerDocumentResolutionService(jdbc,new CounterIdentityService(jdbc),customers,intakes,new CounterIdentityExclusionService(jdbc,""));
        var proxy=new ProxyFactory(resolver);
        proxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(ds),new AnnotationTransactionAttributeSource()));
        resolver=(CustomerDocumentResolutionService)proxy.getProxy();
    }
    @BeforeEach void resetOwnedDatabase() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当')",device,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-","")+"0".repeat(32),LocalDateTime.now());
    }
    Visit visit(String plate) { return visit(plate, OCR); }
    Visit visit(String plate, String ocrJson) {
        UUID visitDevice=UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当')",visitDevice,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-","")+"0".repeat(32),LocalDateTime.now());
        long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,doc_no,doc_type,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,'123456789012','DRIVERS_LICENSE',?) RETURNING id",Long.class,SHA,new byte[]{1},ocrJson,LocalDateTime.now());
        UUID session = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,intake_id,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','current-tab',?,'PROFILE','IN_PROGRESS','{}',?,?,?,?)",session,visitDevice,plate,intake,LocalDateTime.now(),LocalDateTime.now(),LocalDateTime.now().plusHours(1));
        return new Visit(session,intake,visitDevice);
    }
    /**
     * 2026-10-11: PC が明細（銅なし・1 万円未満・指定品目なし）を添えた受付 ＝ 氏名＋署名だけ（identityCheck=NAME_SIGN）。
     * 客の「とばす」と、証件の読み違いを客が直した氏名が今までどおり効くのはこの受付だけ。鍵の無い受付は厳しい側
     */
    Visit nameSign(Visit v) {
        try {
            var d=(com.fasterxml.jackson.databind.node.ObjectNode)JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.sessionId()));
            d.put("identityCheck","NAME_SIGN");
            jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",d.toString(),v.sessionId());
            return v;
        } catch(Exception e) {throw new IllegalStateException(e);}
    }
    CustomerDocumentResolution.Request request(Visit visit) { return request(visit, "合成 太郎"); }
    CustomerDocumentResolution.Request request(Visit visit, String name) {
        try { return new CustomerDocumentResolution.Request(visit.sessionId(), visit.intakeId(), SHA,
                JSON.readTree("{\"name\":\""+name+"\",\"address\":\"現在の申告住所\",\"phone\":\"000-0000-0011\"}")); }
        catch(Exception e) {throw new IllegalStateException(e);}
    }
    CustomerDocumentResolution resolve(Visit v, String name) {return tx.execute(s -> resolver.resolve(v.deviceId(),request(v,name)));}
    static String ocrOf(String name) {
        return "{\"name\":\""+name+"\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\",\"isReadable\":true}";
    }
    CustomerDocumentResolution resolve(Visit v) {return tx.execute(s -> resolver.resolve(v.deviceId(),request(v)));}
    long count(String table) {return jdbc.queryForObject("SELECT count(*) FROM "+table,Long.class);}
    long documentedCustomer(String name, String plate) {
        long customer=jdbc.queryForObject("INSERT INTO customers(name,plate_no,address,phone,customer_kind) VALUES (?,?, '旧住所','000-0000-0099','INDIVIDUAL') RETURNING id",Long.class,name,plate);
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE','合成 太郎','架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',?)",customer,SHA,new byte[]{1},LocalDateTime.now());
        return customer;
    }
    @Test void bindsTheUniqueDocumentAndUpgradesTheSurnameWithoutChangingVehicleOrPhone() {
        long customer=documentedCustomer("合成","8888");
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status) VALUES (987654,now(),?,'合成','8888','PRINTED')",customer);
        var visit=visit("9999");
        var result=resolve(visit);
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(customer);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,customer)).isEqualTo("合成 太郎");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,customer)).isEqualTo("8888");
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?",String.class,customer)).isEqualTo("000-0000-0099");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?",String.class,visit.sessionId())).isEqualTo("9999");
        assertThat(jdbc.queryForObject("SELECT customer_name FROM slips WHERE slip_no=987654",String.class)).isEqualTo("合成");
        assertThat(jdbc.queryForObject("SELECT former_name FROM customer_former_identities WHERE customer_id=?",String.class,customer)).isEqualTo("合成");
    }
    @Test void createsAndAttachesOnlyOnceAcrossRetriesAndTwoCommittedSessions() throws Exception {
        var a=visit("1111"); var b=visit("2222");
        var pool=Executors.newFixedThreadPool(2); var start=new CountDownLatch(1);
        try {
            var first=pool.submit(()->{start.await();return resolve(a);});
            var second=pool.submit(()->{start.await();return resolve(b);});start.countDown();
            var x=first.get(15,TimeUnit.SECONDS); var y=second.get(15,TimeUnit.SECONDS);
            assertThat(x.customerId()).isNotNull().isEqualTo(y.customerId());
            assertThat(resolve(a).customerId()).isEqualTo(x.customerId());
            assertThat(count("customers")).isEqualTo(1);
            assertThat(count("customer_id_documents")).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE attached_customer_id=?",Long.class,x.customerId())).isEqualTo(2);
        } finally {pool.shutdownNow();}
    }
    /** 🔴 Q-29: 受付の列 plate_no が空でも、表示 JSON の車号で新しい客を作る（本番 47083/47088/47089 の plate_no 空の再発防止） */
    @Test void aNewCustomerGetsThePlateFromTheSessionDisplayWhenTheColumnIsEmpty() {
        var v=visit("0000");
        jdbc.update("UPDATE counter_sessions SET plate_no=NULL,display_json=?::text WHERE id=?",
                "{\"plateNo\":\"247\",\"plateRegion\":\"高知\",\"plateClass\":\"430\",\"plateKana\":\"さ\"}",v.sessionId());
        var result=resolve(v);
        assertThat(result.customerId()).isNotNull();
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,result.customerId())).isEqualTo("247");
        assertThat(jdbc.queryForObject("SELECT plate_region FROM customers WHERE id=?",String.class,result.customerId())).isEqualTo("高知");
    }
    /** A #628 P3: 受付の車号が 0（＝車号なし）で表示 JSON にも車号が無いなら、新しい客の plate_no は '0' ではなく空 */
    @Test void aZeroPlateIsNotWrittenAsTheNewCustomersPlate() {
        var v=visit("0");
        var result=resolve(v);
        assertThat(result.customerId()).isNotNull();
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,result.customerId())).isNull();
    }
    @Test void aNewCustomerStillGetsTheSessionColumnPlateWhenPresent() {
        var v=visit("1357");
        var result=resolve(v);
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,result.customerId())).isEqualTo("1357");
    }
    @Test void ambiguousDocumentsDoNotCreateAnotherMasterOrChooseTheFirst() {
        documentedCustomer("合成","1111");documentedCustomer("合成","2222");
        var result=resolve(visit("3333"));
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        assertThat(result.customerId()).isNull();assertThat(count("customers")).isEqualTo(2);
    }
    @Test void wrongDeviceOrStaleImageCannotBindOrCreate() {
        var v=visit("4444");
        assertThatThrownBy(()->tx.execute(s->resolver.resolve(UUID.randomUUID(),request(v)))).isInstanceOf(IllegalArgumentException.class);
        var stale=new CustomerDocumentResolution.Request(v.sessionId(),v.intakeId(),"f".repeat(64),request(v).declared());
        assertThatThrownBy(()->tx.execute(s->resolver.resolve(v.deviceId(),stale))).isInstanceOf(IllegalStateException.class);
        assertThat(count("customers")).isZero();
    }

    @Test void selectingAndConfirmingAgainCannotEraseTheResolvedCustomer() {
        long customer=documentedCustomer("合成","1111");var v=visit("2222");resolve(v);
        var registration=new CounterPartyRegistrationService(jdbc);
        tx.execute(s->registration.select(v.sessionId(),v.deviceId(),new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null)));
        tx.execute(s->registration.confirm(v.sessionId(),v.deviceId(),request(v).declared()));
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isEqualTo(customer);
    }

    @Test void partialBirthOrUnconfirmedNewProfileDoesNotCreateOrPretendVerified() {
        var v=visit("5555");
        var unconfirmed=new CustomerDocumentResolution.Request(v.sessionId(),v.intakeId(),SHA,null);
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),unconfirmed)).state()).isEqualTo(CustomerDocumentResolution.State.INCOMPLETE);
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",OCR.replace("1990-01-02",""),v.intakeId());
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.INCOMPLETE);
        assertThat(count("customers")).isZero();assertThat(count("counter_signatures")).isZero();
    }

    /** 2026-10-08 Q-20261008-01 で意図的に変更: 車号の範囲に姓が合う旧い客がちょうど 1 人なら、選択頁ではなく機械が認定する
     *  （以前は NEEDS_CHOICE＝PC が押して選ぶ）。新しい重複客は作らない点は不変 */
    @Test void legacySurnameAndSamePlateAreRecognisedNotANewDuplicate() {
        long old=jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind) VALUES ('合成','6666','INDIVIDUAL') RETURNING id",Long.class);
        var result=resolve(visit("6666"));
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(old);assertThat(result.basis()).isEqualTo("PLATE_SURNAME");
        assertThat(count("customers")).isEqualTo(1);
    }

    @Test void conflictingDocumentNumberCannotFallBackToTheSameNameOrCreateADuplicate() {
        long old=documentedCustomer("合成","7777");
        jdbc.update("UPDATE customer_id_documents SET doc_no='999999999999' WHERE customer_id=?",old);
        var result=resolve(visit("7777"));
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        assertThat(count("customers")).isEqualTo(1);assertThat(result.customerId()).isNull();
    }

    @Test void pendingStoredEvidenceIsNotAnEmptySearchThatMayCreateANewMaster() {
        long old=documentedCustomer("合成","8888");
        jdbc.update("UPDATE customer_id_documents SET ocr_status='PENDING' WHERE customer_id=?",old);
        assertThat(resolve(visit("9999")).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        assertThat(count("customers")).isEqualTo(1);
    }

    @Test void signedCancelledExpiredSaleAndQuickSessionsNeverWriteIdentity() {
        for(String change:new String[]{"signed_at=now()","status='CANCELLED'","expires_at=now()-interval '1 hour'","display_json='{\"mode\":\"SALE\"}'","reception_mode='CORPORATE_QUICK'"}) {
            var v=visit("1234");jdbc.update("UPDATE counter_sessions SET "+change+" WHERE id=?",v.sessionId());
            // 署名済み（印刷前）は「署名した内容から変わっていない」の 409（2026-10-14）。どちらも何も書かない
            if(change.startsWith("signed_at")) assertThatThrownBy(()->resolve(v)).as(change).isInstanceOf(com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException.class)
                    .hasMessageContaining("署名済み");
            else assertThatThrownBy(()->resolve(v)).as(change).isInstanceOf(IllegalStateException.class);
        }
        assertThat(count("customers")).isZero();assertThat(count("customer_id_documents")).isZero();
    }

    @Test void aCorporateVisitDoesNotRenameTheCompanyOrCreateAPersonalCustomer() {
        long company=jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind,phone) VALUES ('合成会社','2345','CORPORATE','000-0000-9999') RETURNING id",Long.class);
        var v=visit("2345");jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=? WHERE id=?",company,"{\"partyKind\":\"CORPORATE\",\"pcCustomerId\":"+company+"}",v.sessionId());
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,company)).isEqualTo("合成会社");
        assertThat(count("customers")).isEqualTo(1);assertThat(count("customer_contacts")).isZero();
    }

    @Test void testIntakeCannotBindOrRenameARealCustomer() {
        long real=documentedCustomer("合成","3456");var v=visit("4567");
        jdbc.update("UPDATE counter_sessions SET test_mode=true WHERE id=?",v.sessionId());
        assertThatThrownBy(()->resolve(v)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE customer_id_document_intake SET is_test=true WHERE id=?",v.intakeId());
        var result=resolve(v);
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(result.customerId()).isNotEqualTo(real);
        assertThat(jdbc.queryForObject("SELECT is_test FROM customers WHERE id=?",Boolean.class,result.customerId())).isTrue();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,real)).isEqualTo("合成");
        assertThat(jdbc.queryForObject("SELECT is_test FROM customer_id_documents WHERE customer_id=?",Boolean.class,result.customerId())).isTrue();
    }

    @Test void actualAuditFailureRollsBackCreationDocumentAndBindingTogether() {
        var v=visit("5678");
        jdbc.execute("CREATE FUNCTION fail_resolution_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit write failure'; END $$");
        jdbc.execute("CREATE TRIGGER resolution_audit_failure BEFORE INSERT ON customer_id_document_audit FOR EACH ROW EXECUTE FUNCTION fail_resolution_audit()");
        try {
            assertThatThrownBy(()->resolve(v)).hasStackTraceContaining("synthetic audit write failure");
            assertThat(count("customers")).isZero();assertThat(count("customer_id_documents")).isZero();
            assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intakeId())).isNull();
            assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isNull();
        } finally {
            jdbc.execute("DROP TRIGGER resolution_audit_failure ON customer_id_document_audit");
            jdbc.execute("DROP FUNCTION fail_resolution_audit()");
        }
    }

    @Test void sameStableDocumentWithAConflictingBirthdayOrMissingStoredBirthdayIsNotNew() {
        long old=documentedCustomer("合成","6789");var v=visit("7890");
        jdbc.update("UPDATE customer_id_documents SET id_birth_date='1991-02-03' WHERE customer_id=?",old);
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        jdbc.update("UPDATE customer_id_documents SET id_birth_date=NULL WHERE customer_id=?",old);
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        assertThat(count("customers")).isEqualTo(1);
    }

    @Test void aContradictoryDeclaredPersonDoesNotRenameOrBindTheScannedPerson() throws Exception {
        long old=documentedCustomer("合成","8901");var v=visit("9012");
        var mismatch=new CustomerDocumentResolution.Request(v.sessionId(),v.intakeId(),SHA,JSON.readTree("{\"name\":\"別人 花子\",\"address\":\"現在の申告住所\",\"phone\":\"000-0000-0011\"}"));
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),mismatch)).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isNull();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,old)).isEqualTo("合成");
    }

    @Test void aNewMasterRequiresActualOcrNameNotJustADocumentNumberAndTypedName() {
        var v=visit("1122");jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",OCR.replace("合成 太郎",""),v.intakeId());
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.INCOMPLETE);
        assertThat(count("customers")).isZero();
    }

    @Test void theExistingBinderCannotTurnADocumentedAutomaticCustomerIntoAnUnboundRegistration() {
        long customer=documentedCustomer("合成","2233");var v=visit("3344");resolve(v);
        new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)).bindIfPossible(v.sessionId());
        var registration=new CounterPartyRegistrationService(jdbc);
        tx.execute(s->registration.select(v.sessionId(),v.deviceId(),new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null)));
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isEqualTo(customer);
    }

    /* 大王 2026-10-08「不要再挡任何客户的签字请求」（Q-20261008-07・車号 356 の実例）で口径が変わった:
       別の車号に控えの無い同姓同名の旧い主档が在るだけでは、この車号で選べる候補が無い ——
       以前はここで NEEDS_CHOICE（選べる物の無い選択頁＝客が署名へ進めない死路）を返していた。
       今は「車号の下に同姓が居なければ新客」（Q-20261008-01）どおり新客。二重は顧客統合で一つにする。 */
    @Test void theSameFullNameOnAnUnscannedMasterElsewhereNoLongerBlocksSigningAndCreatesANewPerson() {
        jdbc.update("INSERT INTO customers(name,plate_no,customer_kind) VALUES ('合成 太郎','4455','INDIVIDUAL')");
        assertThat(resolve(visit("5566")).state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(count("customers")).isEqualTo(2);
    }

    @Test void theSameFullNameOnAnUnscannedMasterOnThisPlateStillAsks() {
        jdbc.update("INSERT INTO customers(name,plate_no,customer_kind) VALUES ('合成 太郎','5566','INDIVIDUAL')");
        assertThat(resolve(visit("5566")).state()).isNotEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(count("customers")).isEqualTo(1);
    }

    @Test void missingDocumentNumberSupportsANewConfirmedPersonWithoutSqlTypeErrors() {
        var v=visit("6677");jdbc.update("UPDATE customer_id_document_intake SET doc_no=NULL,ocr_json=? WHERE id=?",OCR.replace("123456789012",""),v.intakeId());
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(count("customers")).isEqualTo(1);
    }

    @Test void aNewIntakeOrAnotherPcCustomerCannotBeOverwrittenByAnOldResult() {
        long old=documentedCustomer("合成","7788");var v=visit("8899");
        long picked=jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind) VALUES ('別人 花子','9900','INDIVIDUAL') RETURNING id",Long.class);
        jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=? WHERE id=?",picked,"{\"pcCustomerId\":"+picked+"}",v.sessionId());
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isEqualTo(picked);
        var next=visit("0011");jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",next.intakeId(),v.sessionId());
        assertThatThrownBy(()->resolve(v)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,old)).isEqualTo("合成");
    }

    @Test void overflowMustNotBeReportedAsASuccessfulEmptySearch() {
        for(int n=0;n<201;n++) jdbc.update("INSERT INTO customers(name,plate_no,birth_date,customer_kind) VALUES (?,?, '1990-01-02','INDIVIDUAL')","別人"+n,String.valueOf(n));
        assertThat(resolve(visit("2222")).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        assertThat(count("customers")).isEqualTo(201);
    }

    @Test void protectedPostUsesTheCredentialDeviceAndRunsTheRealTransactionalService() throws Exception {
        var v=visit("3333");var devices=mock(CounterDeviceService.class);
        when(devices.verify("synthetic-good-key")).thenReturn(java.util.Optional.of(new CounterDeviceService.VerifiedDevice(v.deviceId(),"合成端末","PRIMARY")));
        var mvc=MockMvcBuilders.standaloneSetup(new CounterAgentRegistrationController(devices,new CounterPartyRegistrationService(jdbc,resolver)))
                .addInterceptors(new JwtAuthFilter(mock(AuthService.class),mock(AuthTokenEpochService.class),true,"",false,"","")).build();
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key","synthetic-good-key")
                .contentType(MediaType.APPLICATION_JSON).content(JSON.writeValueAsString(request(v))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("CREATED"))
                .andExpect(jsonPath("$.intakeId").value(v.intakeId())).andExpect(jsonPath("$.intakeSha256").value(SHA));
        assertThat(count("customers")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isNotNull();
    }

    @Test void resolutionPreservesTheCanonicalConfirmedDeclarationAndPcOccupation() throws Exception {
        var v=visit("5555");var registration=new CounterPartyRegistrationService(jdbc);
        tx.execute(s->registration.select(v.sessionId(),v.deviceId(),new CounterPartyRegistrationService.Selection("SOLE_PROPRIETOR",null,null,null,null)));
        tx.execute(s->registration.confirm(v.sessionId(),v.deviceId(),request(v).declared()));
        jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(jsonb_set(display_json::jsonb,'{occupation}','\"PC職業\"'),' {plateSync}','{\"who\":{\"occupation\":\"OPERATOR\"}}')::text WHERE id=?",v.sessionId());
        String before=jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.sessionId());
        resolve(v);
        assertThat(JSON.readTree(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.sessionId()))).isEqualTo(JSON.readTree(before));
        var display=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.sessionId()));
        assertThat(display.path("occupation").asText()).isEqualTo("PC職業");
        assertThat(display.path("plateSync").path("who").path("occupation").asText()).isEqualTo("OPERATOR");
    }

    @Test void missingCredentialAndGetCannotCreateThroughTheNewRoute() throws Exception {
        var v=visit("4444");var devices=mock(CounterDeviceService.class);
        var mvc=MockMvcBuilders.standaloneSetup(new CounterAgentRegistrationController(devices,new CounterPartyRegistrationService(jdbc,resolver)))
                .addInterceptors(new JwtAuthFilter(mock(AuthService.class),mock(AuthTokenEpochService.class),true,"",false,"","")).build();
        mvc.perform(post("/counter-agent/registration/resolve-document").contentType(MediaType.APPLICATION_JSON).content(JSON.writeValueAsString(request(v))))
                .andExpect(status().isForbidden());
        mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key","invalid-device-key")
                .contentType(MediaType.APPLICATION_JSON).content(JSON.writeValueAsString(request(v))))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/counter-agent/registration/resolve-document")).andExpect(status().isMethodNotAllowed());
        assertThat(count("customers")).isZero();assertThat(count("customer_id_documents")).isZero();
    }

    @Test void partialExistingDeclarationMayMatchButCannotBecomeAnEmptyCanonicalConfirmation() throws Exception {
        long old=documentedCustomer("合成","8888");var v=visit("9999");
        var partial=new CustomerDocumentResolution.Request(v.sessionId(),v.intakeId(),SHA,JSON.readTree("{\"name\":\"合成 太郎\"}"));
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),partial)).customerId()).isEqualTo(old);
        var display=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.sessionId()));
        assertThat(display.path("partySelection").path("confirmed").asBoolean()).isFalse();
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.sessionId())).isNull();
        var sessions=new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
        sessions.markStep(v.sessionId(),v.deviceId(),"PROFILE",JSON.writeValueAsString(java.util.Map.of("declared",request(v).declared())));
        assertThat(JSON.readTree(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.sessionId()))
                .path("declared").path("phone").asText()).isEqualTo("000-0000-0011");
    }

    @Test void aNewPersonWithoutTheSameRequiredPhoneAsConfirmCannotCreateOrFreezeAProfile() throws Exception {
        var v=visit("9999");var incomplete=(com.fasterxml.jackson.databind.node.ObjectNode)request(v).declared().deepCopy();incomplete.remove("phone");
        var r=new CustomerDocumentResolution.Request(v.sessionId(),v.intakeId(),SHA,incomplete);
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),r)).state()).isEqualTo(CustomerDocumentResolution.State.INCOMPLETE);
        assertThat(count("customers")).isZero();
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.sessionId())).isNull();
    }

    // ── OCR 平板 v3.2 T2a: 電話を「とばす」（A 事前審査 10-10 ①）。印は電話が本当に空のときだけ効く
    static final String SKIPPED_AT="2026-10-10T15:00:00+09:00";
    CustomerDocumentResolution.Request phoneSkipped(Visit v,String name,String phone) throws Exception {
        return new CustomerDocumentResolution.Request(v.sessionId(),v.intakeId(),SHA,JSON.readTree(
                "{\"name\":\""+name+"\",\"address\":\"現在の申告住所\",\"phone\":\""+phone+"\",\"skipped\":{\"phone\":\""+SKIPPED_AT+"\"}}"));
    }
    JsonNode declaredOf(Visit v) throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.sessionId())).path("declared");
    }
    @Test void aSkippedPhoneStillRecognisesTheUniqueDocumentAndLeavesTheMasterPhoneAlone() throws Exception {
        long customer=documentedCustomer("合成 太郎","8888");var v=nameSign(visit("9999"));var r=phoneSkipped(v,"合成 太郎","");
        var result=tx.execute(s->resolver.resolve(v.deviceId(),r));
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(customer);
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?",String.class,customer)).isEqualTo("000-0000-0099");
        var display=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.sessionId()));
        assertThat(display.path("partySelection").path("confirmed").asBoolean()).isTrue();
        assertThat(declaredOf(v).path("skipped").path("phone").asText()).isEqualTo(SKIPPED_AT);
        assertThat(declaredOf(v).path("phone").asText()).isEmpty();
    }
    @Test void aNewPersonWhoSkippedThePhoneIsCreatedWithoutAPhoneInsteadOfADeadEnd() throws Exception {
        var v=nameSign(visit("9999"));var r=phoneSkipped(v,"合成 太郎","");
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),r)).state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(count("customers")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT phone FROM customers",String.class)).isNull();
    }
    @Test void aSkipMarkOnAPhoneThatWasTypedIsIgnored() throws Exception {
        var v=visit("9999");var r=phoneSkipped(v,"合成 太郎","000-0000-0011");
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),r)).state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(jdbc.queryForObject("SELECT phone FROM customers",String.class)).isEqualTo("000-0000-0011");
        assertThat(declaredOf(v).path("skipped").has("phone")).isFalse();
    }
    @Test void aSkippedPhoneWithTwoDocumentedCandidatesStillAsksInsteadOfReportingIncomplete() throws Exception {
        documentedCustomer("合成","1111");documentedCustomer("合成","2222");var v=visit("3333");var r=phoneSkipped(v,"合成 太郎","");
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),r)).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        assertThat(count("customers")).isEqualTo(2);
    }

    // ── OCR 平板 v3.2 T2b: 住所を「とばす」（A 事前審査 10-10 ②: 照合は住所を見ない・OCR の住所で埋めない）
    CustomerDocumentResolution.Request addressSkipped(Visit v,String name,String address) throws Exception {
        return new CustomerDocumentResolution.Request(v.sessionId(),v.intakeId(),SHA,JSON.readTree(
                "{\"name\":\""+name+"\",\"address\":\""+address+"\",\"phone\":\"000-0000-0011\",\"skipped\":{\"address\":\""+SKIPPED_AT+"\"}}"));
    }
    @Test void aSkippedAddressWithNoOcrAddressStillRecognisesTheDocumentAndLeavesTheMasterAddressAlone() throws Exception {
        long customer=documentedCustomer("合成 太郎","8888");
        var v=nameSign(visit("9999",OCR.replace("\"address\":\"架空県一丁目\",","")));var r=addressSkipped(v,"合成 太郎","");
        var result=tx.execute(s->resolver.resolve(v.deviceId(),r));
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id=?",String.class,customer)).isEqualTo("旧住所");
        assertThat(declaredOf(v).path("address").asText()).isEmpty();
        assertThat(declaredOf(v).path("skipped").path("address").asText()).isEqualTo(SKIPPED_AT);
    }
    @Test void aNewPersonWhoSkippedTheAddressIsCreatedWithoutAnAddressAndNeverGetsTheOcrAddress() throws Exception {
        var v=nameSign(visit("9999"));var r=addressSkipped(v,"合成 太郎","");
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),r)).state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(jdbc.queryForObject("SELECT address FROM customers",String.class)).isNull();
        assertThat(declaredOf(v).path("address").asText()).isEmpty();
    }
    @Test void aNewPersonWhoSkippedTheAddressWhileOcrReadNoAddressIsStillCreated() throws Exception {
        var v=nameSign(visit("9999",OCR.replace("\"address\":\"架空県一丁目\",","")));var r=addressSkipped(v,"合成 太郎","");
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),r)).state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
    }
    @Test void anAddressSkipMarkOnATypedAddressIsIgnored() throws Exception {
        var v=visit("9999");var r=addressSkipped(v,"合成 太郎","現在の申告住所");
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),r)).state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(declaredOf(v).path("skipped").has("address")).isFalse();
        assertThat(jdbc.queryForObject("SELECT address FROM customers",String.class)).isEqualTo("現在の申告住所");
    }
    @Test void aBlankAddressWithoutTheSkipMarkStillCannotCreateAMaster() throws Exception {
        var v=visit("9999");var r=addressSkipped(v,"合成 太郎","");
        ((com.fasterxml.jackson.databind.node.ObjectNode)r.declared()).remove("skipped");
        assertThat(tx.execute(s->resolver.resolve(v.deviceId(),r)).state()).isEqualTo(CustomerDocumentResolution.State.INCOMPLETE);
        assertThat(count("customers")).isZero();
    }

    @Test void resolverAndActualCustomerMergeCannotDeadlockOnOppositeCustomerAndSessionLocks() throws Exception {
        long source=documentedCustomer("合成","8888");
        long target=jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind) VALUES ('別の統合先','6666','INDIVIDUAL') RETURNING id",Long.class);
        var v=visit("9999");
        jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json='{\"pcCustomerId\":null}',identity_resolution=? WHERE id=?",source,
                "{\"outcome\":\"ONE\",\"customerId\":"+source+"}",v.sessionId());
        var customerLocked=new CountDownLatch(1);var sessionObserved=new CountDownLatch(1);
        var once=new java.util.concurrent.atomic.AtomicBoolean();
        var observedJdbc=new JdbcTemplate(dataSource) {
            @Override public java.util.List<java.util.Map<String,Object>> queryForList(String sql,Object... args) {
                var rows=super.queryForList(sql,args);
                if(sql.startsWith("SELECT * FROM counter_sessions WHERE id=? AND device_id=?") && once.compareAndSet(false,true))
                    sessionObserved.countDown();
                return rows;
            }
        };
        var observedResolver=new CustomerDocumentResolutionService(observedJdbc,new CounterIdentityService(observedJdbc),customers,intakes,new CounterIdentityExclusionService(observedJdbc,""));
        try(var pool=Executors.newFixedThreadPool(2)) {
            var merge=pool.submit(()->tx.execute(s->{
                jdbc.queryForList("SELECT id FROM customers WHERE id IN (?,?) ORDER BY id FOR UPDATE",source,target);
                customerLocked.countDown();
                try {if(!sessionObserved.await(5,TimeUnit.SECONDS)) throw new AssertionError("resolver did not read the current session");}
                catch(InterruptedException e) {Thread.currentThread().interrupt();throw new AssertionError(e);}
                return merger.merge(target,source,"合成並行検証","合成担当");
            }));
            assertThat(customerLocked.await(5,TimeUnit.SECONDS)).isTrue();
            var resolve=pool.submit(()->tx.execute(s->observedResolver.resolve(v.deviceId(),request(v))));
            assertThatCode(()->{merge.get(15,TimeUnit.SECONDS);resolve.get(15,TimeUnit.SECONDS);})
                    .as("実際の merge と resolver の両トランザクションが deadlock victim を出さず完了する")
                    .doesNotThrowAnyException();
        } finally {sessionObserved.countDown();}
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isEqualTo(target);
        assertThat(resolve(v).customerId()).isEqualTo(target);
    }

    @Test void twoStrongCandidatesCanContinueTheSameVisitAfterActualPcAttachWithoutMasterMerge() throws Exception {
        long first=documentedCustomer("合成","8888");long chosen=documentedCustomer("合成 太郎","7777");var v=visit("9999");
        var registration=new CounterPartyRegistrationService(jdbc,resolver);
        tx.execute(s->registration.select(v.sessionId(),v.deviceId(),new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null)));
        tx.execute(s->registration.confirm(v.sessionId(),v.deviceId(),request(v).declared()));
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        long operator=jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) VALUES ('合成選択担当',?,'OPERATOR',true) RETURNING id",Long.class,"synthetic-"+UUID.randomUUID());
        // JWT filter coverage is separate; resolve the authenticated subject against real current operator/capability rows.
        var mvc=MockMvcBuilders.standaloneSetup(new CustomerIdDocumentController(mock(CustomerIdDocumentService.class),mock(CustomerIdScanJobService.class),intakes,actors)).build();
        mvc.perform(post("/customers/{id}/id-document/attach",chosen).requestAttr("operatorId",operator)
                .contentType(MediaType.APPLICATION_JSON).content("{\"intakeId\":"+v.intakeId()+"}"))
                .andExpect(status().isOk());
        var resolved=resolve(v);
        assertThat(resolved.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(resolved.customerId()).isEqualTo(chosen);
        assertThat(resolved.basis()).isEqualTo("OPERATOR_ATTACHED");
        assertThat(count("customers")).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT merged_into_customer_id FROM customers WHERE id=?",Long.class,first)).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND customer_id=? AND action='ATTACH' AND actor_operator_id=? AND actor_role='OPERATOR'",Long.class,v.intakeId(),chosen,operator)).isEqualTo(1);
        // Confirmation retries and the real next-step path must retain the explicit choice.
        tx.execute(s->registration.confirm(v.sessionId(),v.deviceId(),request(v).declared()));
        var sessions=new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
        sessions.markStep(v.sessionId(),v.deviceId(),"SIGNATURE",JSON.writeValueAsString(java.util.Map.of("declared",request(v).declared())));
        assertThat(jdbc.queryForObject("SELECT step FROM counter_sessions WHERE id=?",String.class,v.sessionId())).isEqualTo("SIGNATURE");
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isEqualTo(chosen);
        assertThat(jdbc.queryForObject("SELECT signed_at FROM counter_sessions WHERE id=?",java.sql.Timestamp.class,v.sessionId())).isNull();
    }

    @Test void anAutomaticOrUnattributedAttachCannotPretendToBeTheOperatorChoice() {
        documentedCustomer("合成","8888");long chosen=documentedCustomer("合成 太郎","7777");var v=visit("9999");
        tx.execute(s->intakes.attach(chosen,null,v.intakeId(),new com.scrapmetalrecycling.dto.CurrentActor(1L,null,"合成担当",null,java.util.Set.of())));
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isNull();
    }

    @Test void actualPcAttachAndResolverUseTheSameCustomerBeforeIntakeLockOrder() throws Exception {
        long chosen=documentedCustomer("合成","8888");var v=visit("9999");
        var firstAttachLock=new CountDownLatch(1);var resolverRead=new CountDownLatch(1);var resolverCustomerLocked=new CountDownLatch(1);
        var customerFirst=new java.util.concurrent.atomic.AtomicBoolean();
        var attachJdbc=new JdbcTemplate(dataSource) {
            @Override public java.util.List<java.util.Map<String,Object>> queryForList(String sql,Object... args) {
                var rows=super.queryForList(sql,args);
                try {
                    if(sql.equals("SELECT id FROM customers WHERE id=? FOR UPDATE")) {
                        customerFirst.set(true);firstAttachLock.countDown();
                        if(!resolverRead.await(5,TimeUnit.SECONDS)) throw new AssertionError("resolver snapshot missing");
                    } else if(sql.contains("FROM customer_id_document_intake WHERE id = ? FOR UPDATE") && !customerFirst.get()) {
                        firstAttachLock.countDown();
                        if(!resolverCustomerLocked.await(5,TimeUnit.SECONDS)) throw new AssertionError("resolver customer lock missing");
                    }
                } catch(InterruptedException e) {Thread.currentThread().interrupt();throw new AssertionError(e);}
                return rows;
            }
        };
        var resolverJdbc=new JdbcTemplate(dataSource) {
            @Override public java.util.List<java.util.Map<String,Object>> queryForList(String sql,Object... args) {
                var rows=super.queryForList(sql,args);
                if(sql.equals("SELECT * FROM counter_sessions WHERE id=? AND device_id=?")) resolverRead.countDown();
                if(sql.equals("SELECT id FROM customers WHERE id=? FOR UPDATE")) resolverCustomerLocked.countDown();
                return rows;
            }
        };
        var realAttach=new CustomerIdDocumentIntakeService(attachJdbc,new CustomerIdDocumentAuditService(attachJdbc),mock(IdDocumentOcrService.class));
        var realResolve=new CustomerDocumentResolutionService(resolverJdbc,new CounterIdentityService(resolverJdbc),customers,intakes,new CounterIdentityExclusionService(resolverJdbc,""));
        try(var pool=Executors.newFixedThreadPool(2)) {
            var attach=pool.submit(()->tx.execute(s->realAttach.attach(chosen,null,v.intakeId(),
                    new com.scrapmetalrecycling.dto.CurrentActor(1L,"synthetic","合成担当","OPERATOR",java.util.Set.of()))));
            assertThat(firstAttachLock.await(5,TimeUnit.SECONDS)).isTrue();
            var resolve=pool.submit(()->tx.execute(s->realResolve.resolve(v.deviceId(),request(v))));
            assertThatCode(()->{attach.get(15,TimeUnit.SECONDS);resolve.get(15,TimeUnit.SECONDS);}).doesNotThrowAnyException();
        } finally {resolverRead.countDown();resolverCustomerLocked.countDown();}
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isEqualTo(chosen);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",Long.class,v.intakeId())).isEqualTo(1);
    }

    @Test void pcAttachRejectsChangedImageInsteadOfCopyingALaterFingerprint() {
        long chosen=documentedCustomer("合成","8888");var v=visit("9999");
        var changedJdbc=new JdbcTemplate(dataSource) {
            @Override public java.util.List<java.util.Map<String,Object>> queryForList(String sql,Object... args) {
                var rows=super.queryForList(sql,args);
                if(sql.equals("SELECT sha256,attached_customer_id FROM customer_id_document_intake WHERE id=?"))
                    jdbc.update("UPDATE customer_id_document_intake SET sha256=? WHERE id=?","1".repeat(64),v.intakeId());
                return rows;
            }
        };
        var attach=new CustomerIdDocumentIntakeService(changedJdbc,new CustomerIdDocumentAuditService(changedJdbc),mock(IdDocumentOcrService.class));
        assertThatThrownBy(()->tx.execute(s->attach.attach(chosen,null,v.intakeId(),null)))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class).hasMessageContaining("証明書が更新");
        assertThat(jdbc.queryForObject("SELECT sha256 FROM customer_id_documents WHERE customer_id=?",String.class,chosen)).isEqualTo(SHA);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intakeId())).isNull();
    }

    @Test void pcAttachCannotWriteIntoACustomerThatWasAlreadyMerged() {
        long source=documentedCustomer("合成","8888");long target=documentedCustomer("合成 太郎","7777");var v=visit("9999");
        tx.execute(s->merger.merge(target,source,"合成検証","合成担当"));
        assertThatThrownBy(()->tx.execute(s->intakes.attach(source,null,v.intakeId(),null)))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class).hasMessageContaining("お客様が更新");
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intakeId())).isNull();
    }

    @Test void actualConfirmedCorrectionWinsOverAnOcrNameWithAnEmbeddedBirthDateWithoutDestroyingRawEvidence() throws Exception {
        long old=documentedCustomer("合成","8888");var v=visit("9999");
        String raw=OCR.replace("合成 太郎","合成1990年1月2日 太郎");
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",raw,v.intakeId());
        jdbc.update("UPDATE counter_sessions SET display_json='{\"plateRegion\":\"品川\",\"plateClass\":\"300\",\"plateKana\":\"あ\"}' WHERE id=?",v.sessionId());
        var registration=new CounterPartyRegistrationService(jdbc,resolver);
        tx.execute(s->registration.select(v.sessionId(),v.deviceId(),new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null)));
        tx.execute(s->registration.confirm(v.sessionId(),v.deviceId(),request(v).declared()));
        var resolved=resolve(v);
        assertThat(resolved.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(resolved.customerId()).isEqualTo(old);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,old)).isEqualTo("合成 太郎");
        assertThat(jdbc.queryForObject("SELECT ocr_json FROM customer_id_document_intake WHERE id=?",String.class,v.intakeId())).isEqualTo(raw);
        assertThat(jdbc.queryForObject("SELECT id_name FROM customer_id_documents WHERE customer_id=?",String.class,old)).isEqualTo("合成1990年1月2日 太郎");
        var display=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.sessionId()));
        assertThat(display.path("plateRegion").asText()).isEqualTo("品川");
        assertThat(display.path("plateClass").asText()).isEqualTo("300");
        assertThat(display.path("plateKana").asText()).isEqualTo("あ");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?",String.class,v.sessionId())).isEqualTo("9999");
        assertThat(JSON.readTree(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.sessionId()))
                .path("declared").path("name").asText()).isEqualTo("合成 太郎");
    }

    @Test void aConfirmedNewPersonUsesTheExactCorrectedNameNotADateStrippingHeuristic() throws Exception {
        // 証件の読み違い（誤読）を客が直す形。本人確認が要る受付では証件と違う氏名は止まる（CounterPartyRegistrationIntegrationTest.strictName…）
        var v=nameSign(visit("9999"));
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",OCR.replace("合成 太郎","誤読1990年1月2日 太郎"),v.intakeId());
        var declared=(com.fasterxml.jackson.databind.node.ObjectNode)request(v).declared().deepCopy();declared.put("name","合成 1990 太郎");
        var registration=new CounterPartyRegistrationService(jdbc,resolver);
        tx.execute(s->registration.select(v.sessionId(),v.deviceId(),new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null)));
        tx.execute(s->registration.confirm(v.sessionId(),v.deviceId(),declared));
        var r=new CustomerDocumentResolution.Request(v.sessionId(),v.intakeId(),SHA,declared);
        var resolved=tx.execute(s->resolver.resolve(v.deviceId(),r));
        assertThat(resolved.state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,resolved.customerId())).isEqualTo("合成 1990 太郎");
    }

    // ───────── Q-20261008-01: 車号＋証件の姓で、その車号に姓が合う客がちょうど 1 人なら機械が認定する ─────────
    /** 証件の控えを持たない旧い客（姓だけ・車号だけ） */
    long plainCustomer(String name, String plate, String birth) {
        return jdbc.queryForObject("INSERT INTO customers(name,plate_no,address,phone,customer_kind,birth_date) VALUES (?,?, '旧住所','000-0000-0099','INDIVIDUAL',?::date) RETURNING id",
                Long.class, name, plate, birth);
    }

    @Test void theOnlySurnameUnderThePlateIsRecognisedWithoutAChoice() {
        long tamura=plainCustomer("合成","247",null);
        var result=resolve(visit("247"));
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(tamura);
        assertThat(result.basis()).isEqualTo("PLATE_SURNAME");
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions LIMIT 1",Long.class)).isEqualTo(tamura);
        // 姓→全名（語の境界が成り立つ）。他の欄（住所・電話）は申告で書き換えない
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,tamura)).isEqualTo("合成 太郎");
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id=?",String.class,tamura)).isEqualTo("旧住所");
        assertThat(count("customers")).isEqualTo(1);
    }

    /** 🔴 生産 10-11（受付 6e679797）: 老客「渡辺」（姓だけ）が証件「渡邉 謙成」で認められず新客 47159 が作られた。異体字は同じ人（大王 10-11） */
    @Test void aVariantCharacterSurnameIsStillTheSameOldCustomer() {
        long watanabe=plainCustomer("渡辺","247",null);
        var v=visit("247");jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?",ocrOf("渡邉 謙成"),v.intakeId());
        var result=resolve(v,"渡邉 謙成");
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(watanabe);
        assertThat(result.basis()).isEqualTo("PLATE_SURNAME");
        assertThat(count("customers")).isEqualTo(1);
    }

    /** 🔴 Q 交接 10-11 修法 7: PC が車号を入れずに渡し、後から打った車号（表示 JSON にだけ載る）でも同じ車号の老客を認める。
     *  以前は老客探しが受付の列 plate_no（空）だけを読み、新規作成は表示 JSON の車号を使ったので、同じ車号の重複档ができた */
    @Test void aPlateTypedAfterHandingOverStillFindsTheOldCustomerInsteadOfADuplicate() {
        long tamura=plainCustomer("合成","247",null);
        var v=visit("0000");
        jdbc.update("UPDATE counter_sessions SET plate_no=NULL,display_json=?::text WHERE id=?","{\"plateNo\":\"247\"}",v.sessionId());
        var result=resolve(v);
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(tamura);
        assertThat(result.basis()).isEqualTo("PLATE_SURNAME");
        assertThat(count("customers")).isEqualTo(1);
    }

    @Test void theCustomerWhoseMasterPlateIsEmptyIsFoundThroughARecentSlip() {
        long tamura=plainCustomer("合成",null,null);
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status) VALUES (100791,now(),?,'合成','247','PRINTED')",tamura);
        var result=resolve(visit("247"));
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(tamura);
        assertThat(result.basis()).isEqualTo("PLATE_SURNAME");
    }

    @Test void twoCustomersWithTheSurnameUnderThePlateBecomeANewCustomer() {
        long a=plainCustomer("合成","247",null);
        long b=jdbc.queryForObject("INSERT INTO customers(name,address,phone,customer_kind) VALUES ('合成','別住所','000-0000-0088','INDIVIDUAL') RETURNING id",Long.class);
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status) VALUES (100792,now(),?,'合成','247','PRINTED')",b);
        // 🔴 2026-10-22 で反転（大王「没扫过证件、没证件图片的人登记时不要再弹出来干扰」）: 同じ車号に同姓の無図の主档が
        // 2 人なら規則 R は 1 人に決められない → 選択頁は出さず新客。旧い 2 人は消さず残す（重复客户工作台で後から合併）
        var result=resolve(visit("247"));
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(result.customerId()).isNotIn(a,b);
        assertThat(count("customers")).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers WHERE id IN (?,?) AND name='合成'",Integer.class,a,b)).isEqualTo(2);
    }

    /** 🔴 2026-10-22 の新客の道でも、本番の一意索引（uk_customer_plate_full＝車牌五項＋車号＋名前）に当たって登録が止まらない（#1031 Codex P1）。
        同じ車号・同じ全名の無図の主档を規則 R で認めたのを操作員が取り消す → 同じ受付は新客。そのまま作ると索引に当たって取引ごと失敗するので、
        PC の「新しいお客様」（CounterPendingIdentityService）と同じく新しい客の主档に車号を持たせない（車号は伝票に残り、次回は証件で当たる） */
    @Test void aNewCustomerWithTheSameNameAndPlateAsANoImageRecordDoesNotHitTheUniqueIndex() {
        long a=plainCustomer("合成 太郎","247",null);
        var v=visit("247");
        assertThat(resolve(v).customerId()).isEqualTo(a);
        undo(v,a);
        jdbc.execute("CREATE UNIQUE INDEX uk_customer_plate_full ON customers (COALESCE(plate_region,''), COALESCE(plate_class,''), COALESCE(plate_kana,''), COALESCE(plate_no,''), name) WHERE plate_no IS NOT NULL AND plate_no <> '' AND merged_into_customer_id IS NULL");
        CustomerDocumentResolution again;
        try {
            again=resolve(v);
        } finally {
            jdbc.execute("DROP INDEX uk_customer_plate_full");
        }
        assertThat(again.state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(again.customerId()).isNotEqualTo(a);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,again.customerId())).isEqualTo("合成 太郎");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,again.customerId())).as("索引に当たるので主档に車号を持たせない").isNull();
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,a)).as("旧い主档は触らない").isEqualTo("247");
    }

    @Test void noOneUnderThePlateStartsTheNewCustomerFlow() {
        plainCustomer("合成","111",null);   // 別の車号
        var result=resolve(visit("247"));
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(count("customers")).isEqualTo(2);
    }

    @Test void aBirthDateOnBothSidesThatDiffersIsNotAutoRecognised() {
        long other=plainCustomer("合成","247","1985-05-05");   // 証件は 1990-01-02
        var result=resolve(visit("247"));
        assertThat(result.state()).isNotEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.basis()).isNotEqualTo("PLATE_SURNAME");
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,other)).isEqualTo("合成");
    }

    @Test void aMissingBirthDateOnTheMasterDoesNotBlockTheRecognition() {
        long tamura=plainCustomer("合成","247",null);
        assertThat(resolve(visit("247")).customerId()).isEqualTo(tamura);
    }

    @Test void aSurnameThatOnlySharesLeadingCharactersIsNotTheSameSurname() {
        // 主档「合成」 vs 証件「合成原 太郎」: 文字の前方一致では当たるが、語の境界では別の姓
        long hayashi=plainCustomer("合成","247",null);
        var v=visit("247",ocrOf("合成原 太郎"));
        var result=resolve(v,"合成原 太郎");
        assertThat(result.basis()).isNotEqualTo("PLATE_SURNAME");
        assertThat(result.state()).isNotEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,hayashi)).isEqualTo("合成");
    }

    @Test void aFullWidthSpaceStillSplitsTheSurname() {
        long tamura=plainCustomer("合成","247",null);
        var v=visit("247",ocrOf("合成　太郎"));
        var result=resolve(v,"合成　太郎");
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(tamura);
    }

    /** Q-20261008-11: 同車号に同姓が複数でも、証件の全名と完全一致するのがちょうど 1 人なら、その人に認定する（全名は姓より厳しい） */
    @Test void sameSurnameSeveralButExactlyOneFullNameMatchIsRecognised() {
        long surnameOnly=plainCustomer("合成","247",null);
        long full=plainCustomer("合成 太郎","247",null);
        var v=visit("247",ocrOf("合成　太郎"));
        var result=resolve(v,"合成　太郎");
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(full);
        assertThat(result.basis()).isEqualTo("PLATE_SURNAME");
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,surnameOnly)).isEqualTo("合成");   // 姓だけの別記録は触らない
    }

    @Test void sameSurnameSeveralAndTwoFullNameMatchesBecomesANewCustomer() {
        plainCustomer("合成 太郎","247",null);
        plainCustomer("合成 太郎","247",null);
        plainCustomer("合成","247",null);
        var before=jdbc.queryForList("SELECT id FROM customers",Long.class);
        var result=resolve(visit("247",ocrOf("合成　太郎")),"合成　太郎");
        assertThat(result.state()).isNotEqualTo(CustomerDocumentResolution.State.EXISTING);
        // 2026-10-22: 全名一致が 2 人で 1 人に決められない → 選択頁ではなく新客（既存の 3 人には付けない）
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(result.customerId()).isNotIn(before.toArray());
    }

    @Test void sameSurnameSeveralWhereTheFullNameCustomerBirthContradictsStillAsksTheOperator() {
        plainCustomer("合成","247",null);
        long full=plainCustomer("合成 太郎","247",null);
        jdbc.update("UPDATE customers SET birth_date='1970-01-01' WHERE id=?",full);
        var result=resolve(visit("247",ocrOf("合成　太郎")),"合成　太郎");
        assertThat(java.util.Objects.equals(result.customerId(),full)).isFalse();   // 生年月日が違う全名一致は認定しない
    }

    @Test void sameSurnameSeveralFullNameMatchIsNotRecognisedWhenAnotherUncertainCandidateExistsOutsideThePlate() {
        plainCustomer("合成","247",null);
        long full=plainCustomer("合成 太郎","247",null);
        long stored=documentedCustomer("合成","999");   // 別の車号に、控えを持つ同姓客（不確かな候補）
        jdbc.update("UPDATE customer_id_documents SET id_name='合成 次郎',id_birth_date='1980-01-01' WHERE customer_id=?",stored);
        var result=resolve(visit("247",ocrOf("合成　太郎")),"合成　太郎");
        assertThat(java.util.Objects.equals(result.customerId(),full)).isFalse();
    }

    @Test void sameSurnameSeveralFullNameMatchDoesNotOverrideAnotherCustomerPickedByThePc() {
        plainCustomer("合成","247",null);
        long full=plainCustomer("合成 太郎","247",null);
        long picked=plainCustomer("別人","999",null);
        var v=visit("247",ocrOf("合成　太郎"));
        jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=? WHERE id=?",picked,"{\"pcCustomerId\":"+picked+"}",v.sessionId());
        var result=resolve(v,"合成　太郎");
        assertThat(java.util.Objects.equals(result.customerId(),full)).isFalse();
    }

    @Test void sameSurnameSeveralFullNameMatchYieldsToAStrongDocumentMatch() {
        // 証件の控えで強く当たる客（別の車号）が居るときは、車号の範囲の全名一致よりそちらが先（matches が空でないので R は働かない）
        long stored=documentedCustomer("合成","999");
        plainCustomer("合成","247",null);
        long full=plainCustomer("合成 太郎","247",null);
        var result=resolve(visit("247"));
        assertThat(java.util.Objects.equals(result.customerId(),full)).isFalse();
        assertThat(result.basis()).isNotEqualTo("PLATE_SURNAME");
        assertThat(stored).isPositive();
    }

    @Test void aScannedNameWithoutAWhitespaceCannotBeSplitSoOnlyTheFullNameCanMatch() {
        long tamura=plainCustomer("合成","247",null);
        var v=visit("247",ocrOf("合成太郎"));
        var result=resolve(v,"合成太郎");
        assertThat(result.basis()).isNotEqualTo("PLATE_SURNAME");
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,tamura)).isEqualTo("合成");
    }

    @Test void aCustomerWithAStoredDocumentIsLeftToTheDocumentRules() {
        // 証件の控えを持つ客は R の対象外。控えの氏名・生年月日が別人なら、車号＋姓だけでは認定しない
        long stored=documentedCustomer("合成","247");
        jdbc.update("UPDATE customer_id_documents SET id_name='合成 次郎',id_birth_date='1980-01-01' WHERE customer_id=?",stored);
        var result=resolve(visit("247"));
        assertThat(result.basis()).isNotEqualTo("PLATE_SURNAME");
        assertThat(result.state()).isNotEqualTo(CustomerDocumentResolution.State.EXISTING);
    }

    @Test void aCorporateCustomerUnderThePlateIsNotRecognisedByTheSurname() {
        jdbc.update("INSERT INTO customers(name,plate_no,customer_kind) VALUES ('合成','247','CORPORATE')");
        var result=resolve(visit("247"));
        assertThat(result.basis()).isNotEqualTo("PLATE_SURNAME");
    }

    @Test void aCustomerPickedByThePcWhoIsSomeoneElseIsNotOverriddenByThePlateSurname() {
        long tamura=plainCustomer("合成","247",null);
        long picked=plainCustomer("別人","999",null);
        var v=visit("247");
        jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=? WHERE id=?",picked,"{\"pcCustomerId\":"+picked+"}",v.sessionId());
        var result=resolve(v);
        assertThat(result.state()).isNotEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isNull();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,tamura)).isEqualTo("合成");
    }

    @Test void afterTheRecognitionTheNextVisitIsTakenOverByTheDocumentRule() {
        // 接力: 1 回目は車号＋姓。証件が主档へ渡る（控えが付く）ので、2 回目は生年月日＋氏名の従来規則が一意に当たる
        long tamura=plainCustomer("合成","247",null);
        var first=resolve(visit("247"));
        assertThat(first.basis()).isEqualTo("PLATE_SURNAME");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id=? AND side='FRONT'",Long.class,tamura)).isEqualTo(1L);
        var second=resolve(visit("9999"));   // 車号が違っても当たる
        assertThat(second.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(second.customerId()).isEqualTo(tamura);
        assertThat(second.basis()).isNotEqualTo("PLATE_SURNAME");
    }

    // ───────── 場面矩阵（大王向けの試験報告の元データ。断言なし・結果を target/ へ書くだけ。-Dmatrix.label=new|current）─────────
    static String ocrOf(String name,String birth) {
        return "{\"name\":\""+name+"\",\"address\":\"架空県一丁目\","+(birth==null?"":"\"birthDate\":\""+birth+"\",")+"\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\",\"isReadable\":true}";
    }
    java.util.List<String> matrixRows=new java.util.ArrayList<>();
    void scenario(String id,String title,String plate,String customersDesc,String scanned,String scannedBirth,
                  java.util.function.Supplier<java.util.Map<String,Long>> setup) {
        resetOwnedDatabase();
        String outcome;
        String nameAfter="";
        try {
            var labels=setup.get();
            var v=visit(plate,ocrOf(scanned,scannedBirth));
            var result=resolve(v,scanned);
            String who="";
            if(result.customerId()!=null) {
                who=labels.entrySet().stream().filter(e->e.getValue().equals(result.customerId())).map(java.util.Map.Entry::getKey).findFirst().orElse("(新規)");
                nameAfter=jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,result.customerId());
            }
            outcome=result.state()+(result.basis()==null?"":"/"+result.basis())+(who.isEmpty()?"":" → "+who)
                    +(result.candidateIds()==null||result.candidateIds().isEmpty()?"":" 候補"+result.candidateIds().size()+"人");
            long made=count("customers")-labels.size();
            if(made>0) outcome+=" ［客を新規作成 "+made+"］";
        } catch(Exception e) { outcome="例外: "+e.getClass().getSimpleName()+" "+String.valueOf(e.getMessage()).replace('\t',' ').replace('\n',' '); }
        matrixRows.add(String.join("\t",id,title,plate,customersDesc,scanned+" / "+(scannedBirth==null?"生日なし":scannedBirth),outcome,nameAfter));
    }
    long mk(String name,String plate,String birth,String kind,boolean test) {
        return jdbc.queryForObject("INSERT INTO customers(name,plate_no,address,phone,customer_kind,birth_date,is_test) VALUES (?,?, '旧住所','000-0000-0099',?,?::date,?) RETURNING id",
                Long.class,name,plate,kind,birth,test);
    }
    java.util.Map<String,Long> one(String label,long id){ var m=new java.util.LinkedHashMap<String,Long>(); m.put(label,id); return m; }

    @Test void scenarioMatrixReport() throws Exception {
        String P="247";
        scenario("01","车号下仅1位，姓＝证件姓（主档只有姓）",P,"田村（无生日）","田村 弘己","1990-01-02",()->one("田村",mk("田村",P,null,"INDIVIDUAL",false)));
        scenario("02","车号下仅1位，全名完全相同",P,"田村 弘己（无生日）","田村 弘己","1990-01-02",()->one("田村弘己",mk("田村 弘己",P,null,"INDIVIDUAL",false)));
        scenario("03","车号下仅1位，同姓但名不同（疑似亲属）",P,"田村 一郎（无生日）","田村 弘己","1990-01-02",()->one("田村一郎",mk("田村 一郎",P,null,"INDIVIDUAL",false)));
        scenario("04","车号下同姓2位",P,"田村 ×2（无生日）","田村 弘己","1990-01-02",()->{var m=one("田村A",mk("田村",P,null,"INDIVIDUAL",false)); m.put("田村B",mk("田村",P,null,"INDIVIDUAL",false)); return m;});
        scenario("05","车号下0位（别的车号有田村）",P,"田村（车号 111）","田村 弘己","1990-01-02",()->one("田村",mk("田村","111",null,"INDIVIDUAL",false)));
        scenario("06","词界：林 vs 林田",P,"林","林田 太郎","1990-01-02",()->one("林",mk("林",P,null,"INDIVIDUAL",false)));
        scenario("07","词界：田村 vs 田村原",P,"田村","田村原 弘己","1990-01-02",()->one("田村",mk("田村",P,null,"INDIVIDUAL",false)));
        scenario("08","词界：佐藤 vs 佐藤木",P,"佐藤","佐藤木 一郎","1990-01-02",()->one("佐藤",mk("佐藤",P,null,"INDIVIDUAL",false)));
        scenario("09","词界：小林 ≠ 林",P,"林","小林 太郎","1990-01-02",()->one("林",mk("林",P,null,"INDIVIDUAL",false)));
        scenario("10","全角空白分隔",P,"田村","田村　弘己","1990-01-02",()->one("田村",mk("田村",P,null,"INDIVIDUAL",false)));
        scenario("11","半角空白分隔",P,"田村","田村 弘己","1990-01-02",()->one("田村",mk("田村",P,null,"INDIVIDUAL",false)));
        scenario("12","证件名没有空白（姓名连写）",P,"田村","田村弘己","1990-01-02",()->one("田村",mk("田村",P,null,"INDIVIDUAL",false)));
        scenario("13","生日：两边都有且不同",P,"田村（1985-05-05）","田村 弘己","1990-01-02",()->one("田村",mk("田村",P,"1985-05-05","INDIVIDUAL",false)));
        scenario("14","生日：主档没有",P,"田村（无生日）","田村 弘己","1990-01-02",()->one("田村",mk("田村",P,null,"INDIVIDUAL",false)));
        scenario("15","生日：证件没读到生日，主档有",P,"田村（1990-01-02）","田村 弘己",null,()->one("田村",mk("田村",P,"1990-01-02","INDIVIDUAL",false)));
        scenario("16","生日：两边相同",P,"田村（1990-01-02）","田村 弘己","1990-01-02",()->one("田村",mk("田村",P,"1990-01-02","INDIVIDUAL",false)));
        scenario("17","父子共用一车：主档只有姓「田村」（父），来的是儿子",P,"田村（父・无生日）","田村 弘己","1990-01-02",()->one("田村(父)",mk("田村",P,null,"INDIVIDUAL",false)));
        scenario("17b","父子共用一车：主档是父的全名，来的是儿子",P,"田村 一郎（父·1960-03-03）","田村 弘己","1990-01-02",()->one("田村一郎",mk("田村 一郎",P,"1960-03-03","INDIVIDUAL",false)));
        scenario("18","法人名下同车号",P,"田村（法人）","田村 弘己","1990-01-02",()->one("田村",mk("田村",P,null,"CORPORATE",false)));
        scenario("19","测试客（is_test）而本次是正式受付",P,"田村（测试客）","田村 弘己","1990-01-02",()->one("田村",mk("田村",P,null,"INDIVIDUAL",true)));
        scenario("20","已被统合的旧客（merged）",P,"田村（已统合到别人）","田村 弘己","1990-01-02",()->{long keep=mk("别的客","999",null,"INDIVIDUAL",false); long old=mk("田村",P,null,"INDIVIDUAL",false); jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?",keep,old); var m=one("别的客",keep); m.put("田村(已统合)",old); return m;});
        scenario("21","有证件控え的老客，控え的姓名/生日不同",P,"田村（有控え：田村 次郎 1980-01-01）","田村 弘己","1990-01-02",()->{long c=documentedCustomer("田村",P); jdbc.update("UPDATE customer_id_documents SET id_name='田村 次郎',id_birth_date='1980-01-01' WHERE customer_id=?",c); return one("田村",c);});
        scenario("22","有证件控え的老客，控え＝本次证件（09-25 规则）","555","田村（有控え：田村 弘己 1990-01-02，车号 247；今天用车号 555）","田村 弘己","1990-01-02",()->one("田村",documentedCustomer("田村",P)));
        scenario("23","PC 已手选别人",P,"田村（无生日）；PC 选了「别人」","田村 弘己","1990-01-02",()->one("田村",mk("田村",P,null,"INDIVIDUAL",false)));
        scenario("24","主档车号为空，但最近伝票的车号是 247",P,"田村（主档无车号；伝票车号 247）","田村 弘己","1990-01-02",()->{long c=mk("田村",null,null,"INDIVIDUAL",false); jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status) VALUES (100791,now(),?,'田村','247','PRINTED')",c); return one("田村",c);});
        scenario("25","同一人换车号（无控え）：主档车号 111，今天开 247",P,"田村（车号 111·无控え）","田村 弘己","1990-01-02",()->one("田村",mk("田村","111",null,"INDIVIDUAL",false)));
        scenario("26","证件读不全（缺姓名）",P,"田村（无生日）","","1990-01-02",()->one("田村",mk("田村",P,null,"INDIVIDUAL",false)));
        scenario("27","两位老客都有同一张证件的控え（证件号相同）",P,"田村×2（均有控え）","田村 弘己","1990-01-02",()->{var m=one("田村A",documentedCustomer("田村",P)); m.put("田村B",documentedCustomer("田村",P)); return m;});
        // 23 は PC の手選びを足して再実行（scenario() の既定は手選びなし）
        resetOwnedDatabase();
        { long t=mk("田村",P,null,"INDIVIDUAL",false); long picked=mk("别人","999",null,"INDIVIDUAL",false);
          var v=visit(P,ocrOf("田村 弘己","1990-01-02"));
          jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=? WHERE id=?",picked,"{\"pcCustomerId\":"+picked+"}",v.sessionId());
          var r=resolve(v,"田村 弘己");
          matrixRows.removeIf(x->x.startsWith("23\t"));
          matrixRows.add(String.join("\t","23","PC 已手选别人",P,"田村（无生日）；PC 选了「别人」","田村 弘己 / 1990-01-02",
                  r.state()+(r.basis()==null?"":"/"+r.basis())+(r.customerId()==null?" → (无绑定)":" → id"+r.customerId()),
                  jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,t))); }
        matrixRows.sort(java.util.Comparator.comparing(x->x.split("\t")[0]));
        var out=java.nio.file.Path.of("target","plate-surname-matrix-"+System.getProperty("matrix.label","new")+".tsv");
        java.nio.file.Files.write(out,matrixRows,java.nio.charset.StandardCharsets.UTF_8);
    }

    // ───────── 「別の人」の取消の控え（autoUndo）: 認定と同じ取引で、書いた物を id つきで残す ─────────
    com.fasterxml.jackson.databind.JsonNode undoOf(Visit v) throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,v.sessionId())).path("autoUndo");
    }

    @Test void autoUndoRecordsExactlyWhatTheRecognitionWrote() throws Exception {
        long tamura=plainCustomer("合成","247",null);
        long earlier=jdbc.queryForObject("INSERT INTO customer_former_identities(customer_id,former_name) VALUES (?, '合成') RETURNING id",Long.class,tamura);   // 早年の真の旧名（同名）
        var v=visit("247");
        var result=resolve(v);
        assertThat(result.basis()).isEqualTo("PLATE_SURNAME");
        var undo=undoOf(v);
        assertThat(undo.path("customerId").asLong()).isEqualTo(tamura);
        assertThat(undo.path("documentId").asLong()).isEqualTo(result.documentId());
        assertThat(undo.path("intakeId").asLong()).isEqualTo(v.intakeId());
        assertThat(undo.path("intakeSha256").asText()).isEqualTo(SHA);
        assertThat(undo.path("renamed").asBoolean()).isTrue();
        assertThat(undo.path("oldName").asText()).isEqualTo("合成");
        assertThat(undo.path("newName").asText()).isEqualTo("合成 太郎");
        // 旧名の行は<b>この認定が作った 1 行</b>の id（名前では探さない）
        long former=jdbc.queryForObject("SELECT MAX(id) FROM customer_former_identities WHERE customer_id=?",Long.class,tamura);
        assertThat(former).isNotEqualTo(earlier);
        assertThat(undo.path("formerIdentityId").asLong()).isEqualTo(former);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE id=? AND customer_id=?",Long.class,result.documentId(),tamura)).isEqualTo(1L);
    }

    @Test void autoUndoForAnUnchangedNameHasNoFormerIdentityAndAnEarlierSameNamedFormerRowIsNotClaimed() throws Exception {
        long tamura=plainCustomer("合成 太郎","247",null);
        jdbc.update("INSERT INTO customer_former_identities(customer_id,former_name) VALUES (?, '合成')",tamura);   // 早年の真の旧名
        var v=visit("247");
        assertThat(resolve(v).basis()).isEqualTo("PLATE_SURNAME");
        var undo=undoOf(v);
        assertThat(undo.path("renamed").asBoolean()).isFalse();
        assertThat(undo.has("formerIdentityId")).isFalse();
        assertThat(undo.has("oldName")).isFalse();
    }

    @Test void aDocumentBasedRecognitionLeavesNoAutoUndo() throws Exception {
        documentedCustomer("合成","8888");
        var v=visit("9999");
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(undoOf(v).isMissingNode()).isTrue();
    }

    @Test void autoUndoKeepsThePriorValuesOfTheColumnsTheRecognitionOverwrites() throws Exception {
        long tamura=plainCustomer("合成","247",null);
        jdbc.update("UPDATE customers SET name_kana='ゴウセイ',pinyin='hecheng',pinyin_initial='hc',id_document_copied_at='2020-01-02 03:04:05',id_document_copied_by='事務(紙)',id_document_type='紙の控え' WHERE id=?",tamura);
        var v=visit("247");
        assertThat(resolve(v).basis()).isEqualTo("PLATE_SURNAME");
        var prior=undoOf(v).path("prior");
        assertThat(prior.path("name_kana").asText()).isEqualTo("ゴウセイ");
        assertThat(prior.path("pinyin").asText()).isEqualTo("hecheng");
        assertThat(prior.path("pinyin_initial").asText()).isEqualTo("hc");
        assertThat(prior.path("id_document_copied_by").asText()).isEqualTo("事務(紙)");
        assertThat(prior.path("id_document_type").asText()).isEqualTo("紙の控え");
        assertThat(prior.path("id_document_copied_at").asText()).startsWith("2020-01-02");
        // 認定は名前の読みを作り直す（＝取消が戻さないと「旧名＋新しい読み」になる）
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,tamura)).isEqualTo("合成 太郎");
    }

    @Test void autoUndoPriorIsNullForColumnsThatWereEmptyBeforeTheRecognition() throws Exception {
        plainCustomer("合成","247",null);
        var v=visit("247");
        assertThat(resolve(v).basis()).isEqualTo("PLATE_SURNAME");
        var prior=undoOf(v).path("prior");
        assertThat(prior.has("id_document_copied_at")).isTrue();
        assertThat(prior.path("id_document_copied_at").isNull()).isTrue();
        assertThat(prior.path("id_document_type").isNull()).isTrue();
    }

    // ───────── 「別の人」: 自動認定の取消（Q-20261008-01・A 審 (a)〜(f)）─────────
    static final com.scrapmetalrecycling.dto.CurrentActor PC_ACTOR = new com.scrapmetalrecycling.dto.CurrentActor(1L,"synthetic","合成担当","OPERATOR",java.util.Set.of());
    CounterDocumentCustomerChoiceService choiceService() {
        var sessions=new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
        return new CounterDocumentCustomerChoiceService(jdbc,new CounterIdentityService(jdbc),intakes,sessions,new CustomerIdDocumentAuditService(jdbc));
    }
    CounterDocumentCustomerChoiceService.UndoResult undo(Visit v,long customer) {
        return undo(v,customer,SHA);
    }
    CounterDocumentCustomerChoiceService.UndoResult undo(Visit v,long customer,String sha) {
        var service=choiceService();
        return tx.execute(st->service.undoAutoRecognition(v.sessionId(),new CounterDocumentCustomerChoiceService.Undo("current-tab",v.intakeId(),sha,customer),PC_ACTOR));
    }
    java.util.Map<String,Object> masterColumns(long id) {
        return jdbc.queryForMap("SELECT name,name_kana,pinyin,pinyin_initial,id_document_copied_at,id_document_copied_by,id_document_type,address,phone,birth_date FROM customers WHERE id=?",id);
    }

    // ===== 大王 10-11 裁定 3: 老客と認めたら当日の車牌詳細で主档を上書き（空欄は補う・履歴を残す）。取消で戻す =====
    private void plateOnDisplay(Visit v,String region,String plateClass,String kana) {
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?","{\"plateRegion\":\""+region+"\",\"plateClass\":\""+plateClass+"\",\"plateKana\":\""+kana+"\"}",v.sessionId());
    }
    private java.util.Map<String,Object> plate(long id) {
        return jdbc.queryForMap("SELECT plate_region,region,plate_class,plate_kana FROM customers WHERE id=?",id);
    }
    @Test void recognisingAnOldCustomerTakesTodaysPlateDetailsWithHistoryAndTheUndoPutsThemBack() throws Exception {
        long w=plainCustomer("合成","247",null);
        jdbc.update("UPDATE customers SET plate_region='相模',region='相模',plate_class='400',plate_kana='あ' WHERE id=?",w);
        var before=plate(w);
        var v=visit("247");plateOnDisplay(v,"湘南","131","ら");
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(plate(w)).containsEntry("plate_region","湘南").containsEntry("region","湘南").containsEntry("plate_class","131").containsEntry("plate_kana","ら");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_events WHERE customer_id=? AND event_type='CONTACT_INFO_CHANGE' "
                + "AND (event_content LIKE '%plateRegion%' OR event_content LIKE '%plateClass%' OR event_content LIKE '%plateKana%')",Long.class,w)).isEqualTo(3L);
        undo(v,w);
        assertThat(plate(w)).isEqualTo(before);
    }
    /** A 審 #798 P1: 主档は 1 台分しか持たない。今日は別の車（車号が違う）で来た老客に、今日の地名などを古い車号へ貼らない */
    @Test void anotherCarTodayDoesNotPaintItsPlateDetailsOntoTheOldCarNumber() throws Exception {
        long w=documentedCustomer("合成 太郎","247");
        jdbc.update("UPDATE customers SET plate_region='相模',region='相模',plate_class='400',plate_kana='あ' WHERE id=?",w);
        var before=plate(w);
        var v=visit("999");plateOnDisplay(v,"湘南","131","ら");
        var result=resolve(v);
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(w);
        assertThat(plate(w)).isEqualTo(before);
    }
    // ===== 裁定 223〔仮番〕（大王 11-06 問答卡「先修错，两辆并列」）: 履歴の車を押した受付は档案の主車を書き換えない。手直し・iPad の直しは裁定 3 のまま =====
    private CounterSessionService plateWindow() {
        return new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
    }
    private String historyCar(long customer,String plateNo,String region,String plateClass,String kana) throws Exception {
        return JSON.writeValueAsString(java.util.Map.of("customerId",customer,"plateNo",plateNo,"plateRegion",region,"plateClass",plateClass,"plateKana",kana));
    }
    /** PC が履歴の車を押した後の受付（送り手の displayJson と同じ形） */
    private void chosenCarOnDisplay(Visit v,long customer,String plateNo) throws Exception {
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?","{\"plateRegion\":\"湘南\",\"plateClass\":\"131\",\"plateKana\":\"ら\",\"historyCar\":"+historyCar(customer,plateNo,"湘南","131","ら")+"}",v.sessionId());
    }
    private long masterCar(String plateNo) {
        long w=plainCustomer("合成",plateNo,null);
        jdbc.update("UPDATE customers SET plate_region='相模',region='相模',plate_class='400',plate_kana='あ' WHERE id=?",w);
        return w;
    }
    private long plateEvents(long w) {
        return jdbc.queryForObject("SELECT count(*) FROM customer_events WHERE customer_id=? AND event_type='CONTACT_INFO_CHANGE' "
                + "AND (event_content LIKE '%plateRegion%' OR event_content LIKE '%plateClass%' OR event_content LIKE '%plateKana%')",Long.class,w);
    }
    private String displayOf(Visit v) {
        return jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.sessionId());
    }
    @Test void aChosenHistoryCarKeepsTheMasterCarAndTheVisitStillShowsTheChosenOne() throws Exception {
        long w=masterCar("247");
        var before=plate(w);
        var v=visit("247");chosenCarOnDisplay(v,w,"247");
        var result=resolve(v);
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(w);
        assertThat(plate(w)).isEqualTo(before);
        assertThat(plateEvents(w)).isZero();
        assertThat(displayOf(v)).contains("湘南").contains("131");
    }
    @Test void aChosenHistoryCarWithAZeroPaddedPlateIsStillTheSameCar() throws Exception {
        long w=masterCar("247");
        var before=plate(w);
        var v=visit("247");chosenCarOnDisplay(v,w,"0247");
        resolve(v);
        assertThat(plate(w)).isEqualTo(before);
    }
    @Test void anOperatorEditAfterChoosingTheCarStillGoesToTheMaster() throws Exception {
        long w=masterCar("247");
        var v=visit("247");chosenCarOnDisplay(v,w,"247");
        plateWindow().updatePlate(v.sessionId(),null,java.util.Map.of("plateRegion","品川"));
        resolve(v);
        assertThat(plate(w)).containsEntry("plate_region","品川").containsEntry("plate_class","131").containsEntry("plate_kana","ら");
    }
    @Test void aCustomerEditOnTheIpadAfterChoosingTheCarStillGoesToTheMaster() throws Exception {
        long w=masterCar("247");
        var v=visit("247");chosenCarOnDisplay(v,w,"247");
        plateWindow().updatePlate(v.sessionId(),v.deviceId(),java.util.Map.of("plateKana","め"));
        resolve(v);
        assertThat(plate(w)).containsEntry("plate_region","湘南").containsEntry("plate_class","131").containsEntry("plate_kana","め");
    }
    @Test void aCustomerEditOfTheRegionAfterChoosingTheCarStillGoesToTheMaster() throws Exception {
        long w=masterCar("247");
        var v=visit("247");chosenCarOnDisplay(v,w,"247");
        plateWindow().updatePlate(v.sessionId(),v.deviceId(),java.util.Map.of("plateRegion","品川"));
        resolve(v);
        assertThat(plate(w)).containsEntry("plate_region","品川");
    }
    @Test void aCustomerEditOfTheClassAfterChoosingTheCarStillGoesToTheMaster() throws Exception {
        long w=masterCar("247");
        var v=visit("247");chosenCarOnDisplay(v,w,"247");
        plateWindow().updatePlate(v.sessionId(),v.deviceId(),java.util.Map.of("plateClass","300"));
        resolve(v);
        assertThat(plate(w)).containsEntry("plate_class","300");
    }
    @Test void theMarkOfAnotherCustomerDoesNotProtectThisOne() throws Exception {
        long w=masterCar("247");
        long other=plainCustomer("別人","9001",null);
        var v=visit("247");chosenCarOnDisplay(v,other,"247");
        resolve(v);
        assertThat(plate(w)).containsEntry("plate_region","湘南");
    }
    @Test void theMarkOfAnotherPlateDoesNotProtectThisVisit() throws Exception {
        long w=masterCar("247");
        var v=visit("247");chosenCarOnDisplay(v,w,"248");
        resolve(v);
        assertThat(plate(w)).containsEntry("plate_region","湘南");
    }
    /** 受付を開いたまま履歴の車を押す道: 変わった格と一緒に印が来る */
    @Test void thePlateWindowCarriesTheMarkFromThePc() throws Exception {
        long w=masterCar("247");
        var before=plate(w);
        var v=visit("247");plateOnDisplay(v,"相模","400","あ");
        plateWindow().updatePlate(v.sessionId(),null,java.util.Map.of("plateRegion","湘南","plateClass","131","plateKana","ら","historyCar",historyCar(w,"247","湘南","131","ら")));
        resolve(v);
        assertThat(plate(w)).isEqualTo(before);
    }
    /** 客が同じ値を打った後で履歴の車を押す: 格は変わらなくても印は残す */
    @Test void thePlateWindowStoresTheMarkEvenWhenNoFieldChanged() throws Exception {
        long w=masterCar("247");
        var before=plate(w);
        var v=visit("247");plateOnDisplay(v,"湘南","131","ら");
        plateWindow().updatePlate(v.sessionId(),null,java.util.Map.of("plateRegion","湘南","historyCar",historyCar(w,"247","湘南","131","ら")));
        resolve(v);
        assertThat(plate(w)).isEqualTo(before);
    }
    @Test void anOperatorEditWithoutTheMarkClearsIt() throws Exception {
        long w=masterCar("247");
        var v=visit("247");chosenCarOnDisplay(v,w,"247");
        plateWindow().updatePlate(v.sessionId(),null,java.util.Map.of("plateRegion","湘南"));
        assertThat(displayOf(v)).doesNotContain("historyCar");
        resolve(v);
        assertThat(plate(w)).containsEntry("plate_region","湘南");
    }
    @Test void theIpadCannotWriteTheMark() throws Exception {
        long w=masterCar("247");
        var v=visit("247");plateOnDisplay(v,"相模","400","あ");
        plateWindow().updatePlate(v.sessionId(),v.deviceId(),java.util.Map.of("plateRegion","湘南","historyCar",historyCar(w,"247","湘南","400","あ")));
        assertThat(displayOf(v)).doesNotContain("historyCar");
        resolve(v);
        assertThat(plate(w)).containsEntry("plate_region","湘南");
    }
    @Test void aBrokenMarkIsDroppedAndTheRecognitionStillWrites() throws Exception {
        long w=masterCar("247");
        var v=visit("247");plateOnDisplay(v,"相模","400","あ");
        plateWindow().updatePlate(v.sessionId(),null,java.util.Map.of("plateRegion","湘南","historyCar","{broken"));
        assertThat(displayOf(v)).doesNotContain("historyCar");
        resolve(v);
        assertThat(plate(w)).containsEntry("plate_region","湘南");
    }
    @Test void aMarkThatIsNotAnObjectIsDropped() {
        long w=masterCar("247");
        var v=visit("247");plateOnDisplay(v,"相模","400","あ");
        plateWindow().updatePlate(v.sessionId(),null,java.util.Map.of("plateRegion","湘南","historyCar","123"));
        assertThat(displayOf(v)).doesNotContain("historyCar");
    }
    /** 明細の送り手（列ごと上書き）: 印は通る */
    @Test void aDetailsPushCarriesTheMark() throws Exception {
        long w=masterCar("247");
        var before=plate(w);
        var v=visit("247");plateOnDisplay(v,"相模","400","あ");
        plateWindow().updateDisplay(v.sessionId(),"{\"plateRegion\":\"湘南\",\"plateClass\":\"131\",\"plateKana\":\"ら\",\"historyCar\":"+historyCar(w,"247","湘南","131","ら")+"}");
        resolve(v);
        assertThat(plate(w)).isEqualTo(before);
    }
    /** 客の直しの後に PC の古い印が来ても、正本の値（keepPlateCanonical）と違うので効かない */
    @Test void aDetailsPushWithAStaleMarkDoesNotOverrideTheCustomersEdit() throws Exception {
        long w=masterCar("247");
        var v=visit("247");plateOnDisplay(v,"相模","400","あ");
        String pushed="{\"plateRegion\":\"湘南\",\"plateClass\":\"131\",\"plateKana\":\"ら\",\"historyCar\":"+historyCar(w,"247","湘南","131","ら")+"}";
        plateWindow().updateDisplay(v.sessionId(),pushed);
        plateWindow().updatePlate(v.sessionId(),v.deviceId(),java.util.Map.of("plateKana","め"));
        plateWindow().updateDisplay(v.sessionId(),pushed);
        assertThat(displayOf(v)).contains("め").contains("historyCar");
        resolve(v);
        assertThat(plate(w)).containsEntry("plate_kana","め");
    }
    @Test void aPlateKeyTakenBySomeoneElseIsSkippedWithoutBlockingTheRecognition() throws Exception {
        long w=plainCustomer("合成","247",null);
        long other=plainCustomer("別人","9001",null);
        // 認定後の名前「合成 太郎」・247・湘南 131 ら が<b>別の客へ統合された行</b>として在る —— 事前の照合（findByPlateKey）は従来どおり相手に数える
        jdbc.update("INSERT INTO customers(name,plate_no,plate_region,region,plate_class,plate_kana,customer_kind,merged_into_customer_id) VALUES ('合成 太郎','247','湘南','湘南','131','ら','INDIVIDUAL',?)",other);
        var v=visit("247");plateOnDisplay(v,"湘南","131","ら");
        var result=resolve(v);
        assertThat(result.state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);
        assertThat(result.customerId()).isEqualTo(w);
        assertThat(plate(w).get("plate_region")).isNull();
    }
    /** 🔴 修法 8（本番 37072 ← 47159）: 統合向導で<b>この客へ</b>統合した行が同じ鍵を持っていても、今日の車牌詳細は写る。退役行は書き換えない */
    @Test void aRetiredRowMergedIntoThisCustomerDoesNotBlockTodaysPlate() throws Exception {
        long w=plainCustomer("合成","247",null);
        long retired=jdbc.queryForObject("INSERT INTO customers(name,plate_no,plate_region,region,plate_class,plate_kana,customer_kind,merged_into_customer_id) VALUES ('合成 太郎','247','湘南','湘南','131','ら','INDIVIDUAL',?) RETURNING id",Long.class,w);
        var v=visit("247");plateOnDisplay(v,"湘南","131","ら");
        var result=resolve(v);
        assertThat(result.customerId()).isEqualTo(w);
        assertThat(plate(w).get("plate_region")).isEqualTo("湘南");
        assertThat(plate(w).get("plate_kana")).isEqualTo("ら");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,retired)).as("退役行は触らない").isEqualTo("247");
    }
    /** 修法 8: 顧客編集でも、統合元（この客へ統合済み）と同じ氏名・車牌へ直せる。他の客へ統合された行・現役の行は従来どおり止める */
    @Test void theKeptCustomerCanTakeTheMergedSourcesNameAndPlate() {
        long kept=plainCustomer("渡辺","10",null);
        long source=jdbc.queryForObject("INSERT INTO customers(name,plate_no,plate_region,region,plate_class,plate_kana,customer_kind,merged_into_customer_id) VALUES ('渡邉 謙成','10','湘南','湘南','131','ら','INDIVIDUAL',?) RETURNING id",Long.class,kept);
        var dto=new com.scrapmetalrecycling.dto.CustomerDTO();
        dto.setName("渡邉 謙成");dto.setPlateNo("10");dto.setPlateRegion("湘南");dto.setPlateClass("131");dto.setPlateKana("ら");
        // 本番の索引（DataInitializer・V149 の定義＝生きている行だけ）も立てて、DB 側でも通ることを見る（Flyway だけの環境には索引が無い）
        jdbc.execute("CREATE UNIQUE INDEX uk_customer_plate_full ON customers (COALESCE(plate_region,''), COALESCE(plate_class,''), COALESCE(plate_kana,''), COALESCE(plate_no,''), name) WHERE plate_no IS NOT NULL AND plate_no <> '' AND merged_into_customer_id IS NULL");
        try {
            customers.update(kept,dto,"合成担当");
        } finally {
            jdbc.execute("DROP INDEX uk_customer_plate_full");
        }
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,kept)).isEqualTo("渡邉 謙成");
        assertThat(plate(kept).get("plate_region")).isEqualTo("湘南");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,source)).as("統合元は触らない").isEqualTo("10");

        long stranger=plainCustomer("別人","9002",null);
        jdbc.update("INSERT INTO customers(name,plate_no,plate_region,region,plate_class,plate_kana,customer_kind,merged_into_customer_id) VALUES ('高田 一郎','20','湘南','湘南','131','ら','INDIVIDUAL',?)",stranger);
        long other=plainCustomer("高田","20",null);
        var clash=new com.scrapmetalrecycling.dto.CustomerDTO();
        clash.setName("高田 一郎");clash.setPlateNo("20");clash.setPlateRegion("湘南");clash.setPlateClass("131");clash.setPlateKana("ら");
        assertThatThrownBy(()->customers.update(other,clash,"合成担当")).isInstanceOf(CustomerService.CustomerIdentityConflictException.class);

        // 本人へ統合済みの退役行が 2 行あっても（findByPlateKey は LIMIT 2・並びは統合先 id 順）、後から作られた他の客へ統合された行は見える（A の P3）
        long self=plainCustomer("高田","21",null);
        long later=plainCustomer("他人","9003",null);
        String ghost="INSERT INTO customers(name,plate_no,plate_region,region,plate_class,plate_kana,customer_kind,merged_into_customer_id) VALUES ('高田 二郎','21','湘南','湘南','131','ら','INDIVIDUAL',?)";
        jdbc.update(ghost,self);jdbc.update(ghost,self);jdbc.update(ghost,later);
        var crowded=new com.scrapmetalrecycling.dto.CustomerDTO();
        crowded.setName("高田 二郎");crowded.setPlateNo("21");crowded.setPlateRegion("湘南");crowded.setPlateClass("131");crowded.setPlateKana("ら");
        assertThatThrownBy(()->customers.update(self,crowded,"合成担当")).isInstanceOf(CustomerService.CustomerIdentityConflictException.class);
    }

    @Test void undoRestoresEverythingTheRecognitionWrote() throws Exception {
        long tamura=plainCustomer("合成","247",null);
        jdbc.update("UPDATE customers SET name_kana='ゴウセイ',pinyin='hecheng',pinyin_initial='hc',id_document_copied_at='2020-01-02 03:04:05.123456',id_document_copied_by='事務(紙)',id_document_type='紙の控え' WHERE id=?",tamura);
        long earlier=jdbc.queryForObject("INSERT INTO customer_former_identities(customer_id,former_name,source_customer_id,created_at) VALUES (?, '合成', ?, '2020-01-01 00:00:00') RETURNING id",Long.class,tamura,tamura);
        var before=masterColumns(tamura);
        var v=visit("247");
        var recognised=resolve(v);
        assertThat(recognised.basis()).isEqualTo("PLATE_SURNAME");
        assertThat(masterColumns(tamura).get("name")).isEqualTo("合成 太郎");

        var result=undo(v,tamura);

        assertThat(masterColumns(tamura)).isEqualTo(before);   // 名前・読み・証件標記・住所・電話・生年月日がすべて認定前のまま
        assertThat(count("customers")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id=?",Long.class,tamura)).isEqualTo(0L);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intakeId())).isNull();
        assertThat(jdbc.queryForList("SELECT id FROM customer_former_identities WHERE customer_id=?",Long.class,tamura)).containsExactly(earlier);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isNull();
        var resolution=JSON.readTree(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,v.sessionId()));
        assertThat(resolution.path("outcome").asText()).isEqualTo("AMBIGUOUS");
        assertThat(resolution.path("documentResolution").path("state").asText()).isEqualTo("NEEDS_CHOICE");
        assertThat(resolution.path("documentResolution").path("intakeId").asLong()).isEqualTo(v.intakeId());
        assertThat(resolution.has("autoUndo")).isFalse();
        assertThat(resolution.path("rejectedAutoCustomerIds").get(0).asLong()).isEqualTo(tamura);
        assertThat(result.candidateIds()).contains(tamura);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_former_identities WHERE customer_id=?",Long.class,tamura)).isEqualTo(1L);   // 認定が作った行は消え、早年の 1 行だけ
        java.util.List<Long> offered=new java.util.ArrayList<>();
        resolution.path("operatorChoiceCandidateIds").forEach(n->offered.add(n.asLong()));
        assertThat(offered).contains(tamura);   // PC の手選び候補に外した客も残る
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.sessionId())).doesNotContain("personalCustomerId\":"+tamura);
        var audit=jdbc.queryForMap("SELECT action,detail,document_id FROM customer_id_document_audit WHERE customer_id=? AND action='DELETE'",tamura);
        assertThat(audit.get("detail").toString()).contains("別の人").contains(v.sessionId().toString()).hasSizeLessThanOrEqualTo(300);
        assertThat(audit.get("document_id")).isNull();   // 削除した写しを指さない（SET NULL）
    }

    @Test void afterTheUndoTheSameVisitIsNotRecognisedAgainAndBecomesANewCustomer() {
        long tamura=plainCustomer("合成","247",null);
        var v=visit("247");
        assertThat(resolve(v).basis()).isEqualTo("PLATE_SURNAME");
        undo(v,tamura);
        // 🔴 2026-10-22 で反転: 取り消した後、同じ受付は規則 R で再認定しない。無図の主档は不確かな候補でもないので、選択頁ではなく新客
        var again=resolve(v);
        assertThat(again.state()).isEqualTo(CustomerDocumentResolution.State.CREATED);
        assertThat(again.customerId()).isNotEqualTo(tamura);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,tamura)).isEqualTo("合成");
        // 次回来店: 今回の新客が証件の控えを持ったので、次の受付はその新客に証件の番号で当たる（取り消した田村へは戻らない）
        var next=visit("247",ocrOf("合成 太郎"));
        var nextResult=resolve(next);
        assertThat(nextResult.basis()).isEqualTo("DOC_NO");
        assertThat(nextResult.customerId()).isEqualTo(again.customerId());
    }

    private void assertUndoRefusedAndNothingChanged(Visit v,long tamura,java.util.function.Supplier<?> attempt) {
        var masterBefore=masterColumns(tamura);
        var documentsBefore=count("customer_id_documents");
        var sessionBefore=jdbc.queryForMap("SELECT customer_id,identity_resolution,display_json FROM counter_sessions WHERE id=?",v.sessionId());
        assertThatThrownBy(attempt::get).isInstanceOf(RuntimeException.class);
        assertThat(masterColumns(tamura)).isEqualTo(masterBefore);
        assertThat(count("customer_id_documents")).isEqualTo(documentsBefore);
        assertThat(jdbc.queryForMap("SELECT customer_id,identity_resolution,display_json FROM counter_sessions WHERE id=?",v.sessionId())).isEqualTo(sessionBefore);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intakeId())).isEqualTo(tamura);
    }

    @Test void undoIsRefusedAfterTheSignatureConsentOrCollectionAndChangesNothing() {
        for (String column : java.util.List.of("signed_at","consent_agreed_at","collected_at")) {
            resetOwnedDatabase();
            long tamura=plainCustomer("合成","247",null);
            var v=visit("247");
            assertThat(resolve(v).basis()).isEqualTo("PLATE_SURNAME");
            jdbc.update("UPDATE counter_sessions SET "+column+"=now() WHERE id=?",v.sessionId());
            assertUndoRefusedAndNothingChanged(v,tamura,()->undo(v,tamura));
        }
    }

    @Test void undoIsRefusedWhenTheSessionWasNotAutoRecognisedOrTheRequestDoesNotMatch() {
        long tamura=plainCustomer("合成","247",null);
        var v=visit("247");
        assertThat(resolve(v).basis()).isEqualTo("PLATE_SURNAME");
        long other=plainCustomer("別人","999",null);
        assertUndoRefusedAndNothingChanged(v,tamura,()->undo(v,other));                   // 認定された客ではない
        assertUndoRefusedAndNothingChanged(v,tamura,()->undo(v,tamura,"f".repeat(64)));   // 別の証件
        jdbc.update("UPDATE counter_sessions SET identity_resolution=(identity_resolution::jsonb - 'autoUndo')::text WHERE id=?",v.sessionId());
        assertUndoRefusedAndNothingChanged(v,tamura,()->undo(v,tamura));                  // 控えの無い受付
    }

    @Test void undoIsRefusedAndRolledBackWhenTheFormerNameRowTheRecognitionMadeIsGone() {
        long tamura=plainCustomer("合成","247",null);
        var v=visit("247");
        assertThat(resolve(v).basis()).isEqualTo("PLATE_SURNAME");
        jdbc.update("DELETE FROM customer_former_identities WHERE customer_id=?",tamura);   // 控えの旧名の行が消されていた
        assertUndoRefusedAndNothingChanged(v,tamura,()->undo(v,tamura));   // 証件の複写の削除なども含め、何も変わらない
    }

    @Test void undoIsRefusedWhenTheRecognitionBasisIsNotThePlateSurname() {
        long tamura=plainCustomer("合成","247",null);
        var v=visit("247");
        assertThat(resolve(v).basis()).isEqualTo("PLATE_SURNAME");
        jdbc.update("UPDATE counter_sessions SET identity_resolution=jsonb_set(identity_resolution::jsonb,'{documentResolution,basis}','\"DOC_NO\"')::text WHERE id=?",v.sessionId());
        assertUndoRefusedAndNothingChanged(v,tamura,()->undo(v,tamura));
    }

    @Test void undoIsRefusedForAPcPickedOrDocumentBasedRecognition() {
        long documented=documentedCustomer("合成","8888");
        var v=visit("9999");
        assertThat(resolve(v).state()).isEqualTo(CustomerDocumentResolution.State.EXISTING);   // 証件の控え（DOC_NO 等）で認定
        var service=choiceService();
        assertThatThrownBy(()->tx.execute(st->service.undoAutoRecognition(v.sessionId(),new CounterDocumentCustomerChoiceService.Undo("current-tab",v.intakeId(),SHA,documented),PC_ACTOR)))
                .isInstanceOf(RuntimeException.class);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.sessionId())).isEqualTo(documented);
    }

    @Test void undoIsRefusedWhenTheMasterNameWasEditedOrAnotherDocumentOrAdoptionExists() {
        long tamura=plainCustomer("合成","247",null);
        var v=visit("247");
        assertThat(resolve(v).basis()).isEqualTo("PLATE_SURNAME");
        // 認定後に主档名が直された → 戻さない
        jdbc.update("UPDATE customers SET name='合成 太郎 改' WHERE id=?",tamura);
        assertUndoRefusedAndNothingChanged(v,tamura,()->undo(v,tamura));
        jdbc.update("UPDATE customers SET name='合成 太郎' WHERE id=?",tamura);
        // その客に別の面（BACK）の写しが増えた → 消さない
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) VALUES (?,'BACK','image/png',1,?,?,'COUNTER','DONE',?)",
                tamura,"1".repeat(64),new byte[]{1},LocalDateTime.now());
        assertUndoRefusedAndNothingChanged(v,tamura,()->undo(v,tamura));
        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=? AND side='BACK'",tamura);
        // 別の受付がこの写しを採用済み → 消さない
        jdbc.update("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,attached_customer_id,attached_at,attached_by_name,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,?,?,?)",
                SHA,new byte[]{1},tamura,LocalDateTime.now(),CounterSessionService.REUSED_FRONT_MARK,LocalDateTime.now());
        assertUndoRefusedAndNothingChanged(v,tamura,()->undo(v,tamura));
    }

    @Test void undoWritesTheLongestPossibleNamesIntoTheAuditDetail() {
        String surname="あ".repeat(48);
        String full=surname+" 太";   // 50 文字 —— 実際の上限は pinyin_initial VARCHAR(50)（1 文字 1 字）で、これを超える名前は認定の改名自体が落ちる（既存の制約）
        long tamura=plainCustomer(surname,"247",null);
        var v=visit("247",ocrOf(full));
        var recognised=resolve(v,full);
        assertThat(recognised.basis()).isEqualTo("PLATE_SURNAME");
        undo(v,tamura);
        assertThat(jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE customer_id=? AND action='DELETE'",String.class,tamura))
                .contains(surname).contains(full).hasSizeLessThanOrEqualTo(300);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,tamura)).isEqualTo(surname);
    }

    @Test void undoLeavesAnEarlierSameNamedFormerIdentityAndUnchangedNameRecognitionsUntouched() {
        long tamura=plainCustomer("合成 太郎","247",null);   // 名前は広げない認定
        long keep=jdbc.queryForObject("INSERT INTO customer_former_identities(customer_id,former_name,source_customer_id) VALUES (?, '合成', ?) RETURNING id",Long.class,tamura,tamura);
        var v=visit("247");
        assertThat(resolve(v).basis()).isEqualTo("PLATE_SURNAME");
        undo(v,tamura);
        assertThat(jdbc.queryForList("SELECT id FROM customer_former_identities WHERE customer_id=?",Long.class,tamura)).containsExactly(keep);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,tamura)).isEqualTo("合成 太郎");
    }

    // ── 2026-10-11: 本人確認が要る受付（identityCheck が無い）では、resolve も confirm と同じく客の「とばす」を効かせない
    @Test void strictResolveDoesNotFreezeATabletPhoneSkipButFreezesTheOperatorsWaiver() throws Exception {
        documentedCustomer("合成 太郎","8888");var v=visit("9999");var r=phoneSkipped(v,"合成 太郎","");
        tx.execute(s->resolver.resolve(v.deviceId(),r));
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.sessionId())).isNull();
        assertThat(JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.sessionId()))
                .path("partySelection").path("confirmed").asBoolean()).isFalse();

        var w=visit("9999");var sessions=new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
        var mark=sessions.recordContactWaiver(w.sessionId(),"PHONE",new com.scrapmetalrecycling.dto.CurrentActor(1L,null,"合成担当","OPERATOR",java.util.Set.of()));
        var rw=phoneSkipped(w,"合成 太郎","");
        tx.execute(s->resolver.resolve(w.deviceId(),rw));
        assertThat(declaredOf(w).path("phone").asText()).isEmpty();
        assertThat(declaredOf(w).path("skipped").path("phone").asText()).isEqualTo(mark.phone().at());
        assertThat(declaredOf(w).path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成担当");
    }
}
