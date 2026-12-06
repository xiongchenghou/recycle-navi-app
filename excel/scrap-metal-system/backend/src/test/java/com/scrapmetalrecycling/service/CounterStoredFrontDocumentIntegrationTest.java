package com.scrapmetalrecycling.service;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.UUID;
import java.util.Set;
import java.util.Base64;
import java.io.ByteArrayInputStream;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import java.util.Optional;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.controller.CounterAgentController;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;
import jakarta.servlet.http.HttpServletRequest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

/** 本次の明確な同人判断なしに、存在する写しだけで採用しない。実 PG と合成 PNG。 */
@Testcontainers(disabledWithoutDocker = true)
class CounterStoredFrontDocumentIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void isolateFixture() {
        // Only this class's Testcontainers PG; an open pairing code cannot be reused between cases.
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,counter_shifts,customer_id_document_intake,customer_id_documents,customers CASCADE");
    }

    @Test
    void openingDoesNotSilentlyAdoptAnExistingReviewedDocument() throws Exception {
        var now = LocalDateTime.now(JST);
        var imageOut = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(20,12,BufferedImage.TYPE_INT_RGB),"png",imageOut);
        byte[] image = imageOut.toByteArray();
        long customer = jdbc.queryForObject("INSERT INTO customers(name,address,customer_kind) VALUES ('合成 太郎','合成住所','INDIVIDUAL') RETURNING id",Long.class);
        jdbc.update("INSERT INTO customer_id_documents(expires_on,customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,ocr_reviewed_at,ocr_reviewed_by,created_at) "
                +"VALUES (CURRENT_DATE + 3650,?,'FRONT','image/png',?,?,?,'COUNTER','DONE',?,?,'合成担当',?)",
                customer,image.length,IdDocumentOcrService.sha256Of(image),image,"{\"name\":\"合成 太郎\",\"address\":\"合成住所\",\"birthDate\":\"1980-01-02\"}",now.minusDays(1),now.minusDays(2));
        UUID device = UUID.randomUUID(), shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,?)",shift,now);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当',?,?)",
                device,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-","")+"0".repeat(32),now,now,shift);
        var sessions = new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
        UUID session = sessions.request(device,1L,"合成担当","original-tab","8888",customer,null,
                "{\"mode\":\"PURCHASE\",\"storedFrontAdoption\":{\"samePerson\":true},\"storedFrontSourceContextRequired\":true}","v1");
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,session)).isNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake",Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,session))
                .doesNotContain("storedFrontAdoption","storedFrontSourceContextRequired");
    }

    static final CurrentActor ACTOR=new CurrentActor(1L,"synthetic","合成担当","OPERATOR",Set.of());
    static final ObjectMapper JSON=new ObjectMapper();
    record Fixture(long customer,long document,UUID device,UUID session,CounterSessionService sessions,CounterStoredFrontDocumentService stored) {}
    static TransactionTemplate tx(){return new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));}
    Fixture fixture(boolean test) throws Exception {
        var now=LocalDateTime.now(JST);
        var out=new ByteArrayOutputStream();ImageIO.write(new BufferedImage(20,12,BufferedImage.TYPE_INT_RGB),"png",out);
        byte[] image=out.toByteArray();
        long customer=jdbc.queryForObject("INSERT INTO customers(name,address,customer_kind) VALUES ('合成 太郎','合成住所','INDIVIDUAL') RETURNING id",Long.class);
        long document=jdbc.queryForObject("INSERT INTO customer_id_documents(expires_on,customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,"
                +"ocr_extracted_at,ocr_reviewed_at,ocr_reviewed_by,created_at,id_name,id_address) "
                +"VALUES (CURRENT_DATE + 3650,?,'FRONT','image/png',?,?,?,'COUNTER','DONE',?,?,?,'合成审核',?,'合成 太郎','合成住所') RETURNING id",Long.class,
                customer,image.length,IdDocumentOcrService.sha256Of(image),image,
                "{\"name\":\"合成 太郎\",\"address\":\"合成住所\",\"birthDate\":\"1980-01-02\"}",
                now.minusDays(2),now.minusDays(1),now.minusDays(3));
        UUID device=UUID.randomUUID(),shift=UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,?,'123456','合成担当',1,?)",shift,test?"TEST":"LIVE",now);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) "
                +"VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当',?,?)",
                device,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-","")+"0".repeat(32),now,now,shift);
        var sessions=new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
        UUID session=tx().execute(s->sessions.request(device,1L,"合成担当","original-tab","8888",customer,null,
                "{\"mode\":\"PURCHASE\",\"plateRegion\":\"湘南\",\"plateClass\":\"480\",\"plateKana\":\"き\"}","v1"));
        return new Fixture(customer,document,device,session,sessions,new CounterStoredFrontDocumentService(jdbc,sessions));
    }
    ObjectNode qualify(Fixture f){return f.stored.qualification(f.session,"original-tab",ACTOR);}
    CounterStoredFrontDocumentService.Adoption request(Fixture f,ObjectNode q,boolean samePerson){
        return new CounterStoredFrontDocumentService.Adoption("original-tab",f.device,f.customer,
                q.path("accountSelectionVersion").asText(),q.path("vehicleVersion").asText(),q.path("sourceDocumentId").asLong(),
                q.path("sourceVersion").asText(),samePerson,q.path("testMode").asBoolean(),null);
    }
    CounterStoredFrontDocumentService.Adoption automatic(CounterStoredFrontDocumentService.Adoption r){
        return new CounterStoredFrontDocumentService.Adoption(r.pcTabKey(),r.deviceId(),r.customerId(),r.accountSelectionVersion(),
                r.vehicleVersion(),r.sourceDocumentId(),r.sourceVersion(),r.samePerson(),r.testMode(),true);
    }
    ObjectNode adopt(Fixture f,ObjectNode q){return tx().execute(s->f.stored.adopt(f.session,request(f,q,true),ACTOR));}
    long count(Fixture f){return jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake WHERE attached_customer_id=?",Long.class,f.customer);}
    /** 平板が台に置かせた 1 枚を受付へ結ぶ（読めた／読めなかったは ocr_status と ocr_json） */
    long attachIntake(Fixture f,String ocrStatus,String ocrJson){
        Long intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no,side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) "
                +"VALUES ('8888','FRONT','image/jpeg',3,?,decode('000102','hex'),'COUNTER',?,?,?) RETURNING id",
                Long.class,UUID.randomUUID().toString().replace("-","").repeat(2),ocrStatus,ocrJson,LocalDateTime.now(JST));
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",intake,f.session);
        return intake;
    }
    /*
     * 🔴 「証明書がない」第二便（大王 10-17「照草稿做」）: 客が一度置いて読めなかった 1 枚が結ばれたまま操作員が
     * 「前回の写しを使う」を選ぶと、資格は CURRENT_DOCUMENT_EXISTS・採用は「今回の読み取りが始まっています」で断っていた。
     */
    @Test void anUnreadCardDoesNotBlockTheStoredCopyAndAdoptingReplacesIt() throws Exception {
        var f=fixture(false);
        long unread=attachIntake(f,"FAILED",null);
        var q=qualify(f);
        assertThat(q.path("eligible").asBoolean()).as(q.toString()).isTrue();
        assertThat(f.stored.storedCopyUsable(f.session)).isTrue();
        adopt(f,q);
        Long now=jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,f.session);
        assertThat(now).isNotNull().isNotEqualTo(unread);   // 旧写しの複製に置き換わった
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake WHERE id=?",Integer.class,unread)).isOne();   // 行は残す
    }
    @Test void aCardThatWasReadStillBlocksTheStoredCopy() throws Exception {
        var f=fixture(false);
        attachIntake(f,"DONE","{\"isReadable\":true,\"name\":\"合成 太郎\",\"address\":\"合成住所\"}");
        assertThat(qualify(f).path("reason").asText()).isEqualTo("CURRENT_DOCUMENT_EXISTS");
        assertThat(f.stored.storedCopyUsable(f.session)).isFalse();
    }
    /** A 審査 #886: 読み取り中の 1 枚は「証件が無い」に数えない —— 旧写しで上書きすると数秒後に読めた証件が負ける */
    @Test void aCardStillBeingReadBlocksTheStoredCopyAndIsKept() throws Exception {
        var f=fixture(false);
        long pending=attachIntake(f,"PENDING",null);
        assertThat(qualify(f).path("reason").asText()).isEqualTo("CURRENT_DOCUMENT_EXISTS");
        assertThat(f.stored.storedCopyUsable(f.session)).isFalse();
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,f.session)).isEqualTo(pending);
    }
    /**
     * 大王 2026-12-06「每次都像是开盲盒一样」: 押す前の予告（preview）は、押した後の資格（qualification）と同じ答えを出す。
     * 1 つの客の写しを状態ごとに変え、両方の eligible・reason が揃うことを確かめる。
     */
    @Test void previewBeforeHandoffAgreesWithTheQualificationAfterIt() throws Exception {
        var f=fixture(false);
        java.util.function.Consumer<String> same=label->{
            var q=qualify(f);var p=f.stored.preview(f.customer,false);
            assertThat(p.path("eligible").asBoolean()).as(label+" eligible q="+q+" p="+p).isEqualTo(q.path("eligible").asBoolean());
            assertThat(p.path("reason").asText(null)).as(label+" reason").isEqualTo(q.path("reason").asText(null));
            assertThat(p.path("expiryState").asText()).as(label+" expiry").isEqualTo(q.path("expiryState").asText());
            assertThat(p.path("visualAdoptable").asBoolean()).as(label+" visual").isEqualTo(q.path("visualAdoptable").asBoolean());
            // 候補一覧（A c349: 画像をデコードしない一括の判定）も同じ答え。live／test の両方
            for (boolean mode : new boolean[]{false, true}) {
                var one=f.stored.preview(f.customer,mode);
                var batch=f.stored.candidateReasons(java.util.List.of(f.customer)).get(f.customer);
                assertThat(batch).as(label+" batch present").isNotNull();
                assertThat(batch[mode?1:0]).as(label+" batch reason test="+mode).isEqualTo(one.path("eligible").asBoolean()?null:one.path("reason").asText(null));
            }
        };
        same.accept("使える");
        assertThat(f.stored.preview(f.customer,false).path("eligible").asBoolean()).isTrue();
        jdbc.update("UPDATE customer_id_documents SET expires_on=? WHERE id=?",java.time.LocalDate.now(JST).minusDays(1),f.document);
        same.accept("期限切れ");
        assertThat(f.stored.preview(f.customer,false).path("reason").asText()).isEqualTo("FRONT_EXPIRED");
        jdbc.update("UPDATE customer_id_documents SET expires_on=NULL WHERE id=?",f.document);
        same.accept("期限不明");
        jdbc.update("UPDATE customer_id_documents SET expires_on=CURRENT_DATE + 3650, ocr_reviewed_at=NULL WHERE id=?",f.document);
        same.accept("未確認");
        assertThat(f.stored.preview(f.customer,false).path("reason").asText()).isEqualTo("MATERIAL_NOT_REVIEWED");
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at=ocr_extracted_at+interval '1 hour' WHERE id=?",f.document);
        jdbc.update("UPDATE customers SET address=NULL WHERE id=?",f.customer);
        jdbc.update("UPDATE customer_id_documents SET ocr_json=(ocr_json::jsonb - 'address')::text, doc_no='123456789012' WHERE id=?",f.document);
        same.accept("住所なし");
        assertThat(f.stored.preview(f.customer,false).path("reason").asText()).isEqualTo("MASTER_PROFILE_INCOMPLETE");
        jdbc.update("UPDATE customers SET address='合成住所' WHERE id=?",f.customer);
        jdbc.update("UPDATE customer_id_documents SET is_test=true WHERE id=?",f.document);
        same.accept("本番にテストの写し");
        jdbc.update("UPDATE customer_id_documents SET is_test=false WHERE id=?",f.document);
        jdbc.update("UPDATE customers SET customer_kind=NULL,name='株式会社合成運送' WHERE id=?",f.customer);
        same.accept("社名の客");
        assertThat(f.stored.preview(f.customer,false).path("reason").asText()).isEqualTo("NOT_PERSONAL_CUSTOMER");
    }

    @Test void previewSaysNoStoredFrontForACustomerWithoutAnyCopyAndNoCustomerWhenNoneIsPicked() throws Exception {
        var f=fixture(false);
        jdbc.update("DELETE FROM customer_id_documents WHERE id=?",f.document);
        assertThat(qualify(f).path("reason").asText()).isEqualTo("NO_STORED_FRONT");
        assertThat(f.stored.preview(f.customer,false).path("reason").asText()).isEqualTo("NO_STORED_FRONT");
        var none=f.stored.preview(null,false);
        assertThat(none.path("eligible").asBoolean()).isFalse();
        assertThat(none.path("reason").asText()).isEqualTo("NO_CUSTOMER");
    }

    @Test void previewReportsWhetherTheMasterHasAPhone() throws Exception {
        var f=fixture(false);
        assertThat(f.stored.preview(f.customer,false).path("phonePresent").asBoolean()).isFalse();
        jdbc.update("UPDATE customers SET phone='090-0000-0000' WHERE id=?",f.customer);
        assertThat(f.stored.preview(f.customer,false).path("phonePresent").asBoolean()).isTrue();
    }

    @Test void storedCopyUsableFollowsTheQualification() throws Exception {
        var f=fixture(false);
        assertThat(f.stored.storedCopyUsable(f.session)).isTrue();
        jdbc.update("UPDATE customers SET customer_kind=NULL,name='株式会社合成運送' WHERE id=?",f.customer);
        assertThat(f.stored.storedCopyUsable(f.session)).isFalse();   // 法人は個人の写しの対象外
    }

    /** 区分が空でも社名で法人と判る客は「個人の旧い写しの再利用」の対象にしない（統一の判定・区分空＝個人とみなさない） */
    @Test void aCustomerWithoutKindButACompanyNameIsNotTreatedAsPersonal() throws Exception {
        var f=fixture(false);
        jdbc.update("UPDATE customers SET customer_kind=NULL,name='株式会社合成運送' WHERE id=?",f.customer);
        var q=qualify(f);
        assertThat(q.path("eligible").asBoolean()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("NOT_PERSONAL_CUSTOMER");
    }
    @Test void aCustomerWithoutKindAndAPersonalNameStaysPersonal() throws Exception {
        var f=fixture(false);
        jdbc.update("UPDATE customers SET customer_kind=NULL WHERE id=?",f.customer);
        assertThat(qualify(f).path("eligible").asBoolean()).as(qualify(f).toString()).isTrue();
    }
    /** T6: 個人の取引資料の控え（seed）は、区分 NULL の会社（社名に法人格）には作らない。個人名なら作る */
    @Test void transactionProfileSeedIsNotWrittenForANullKindCompany() throws Exception {
        long company=jdbc.queryForObject("INSERT INTO customers(name,address) VALUES ('合成（株）','会社住所') RETURNING id",Long.class);
        var display=new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode().put("mode","PURCHASE");
        CounterTransactionProfileService.seed(jdbc,display,company,"8888");
        assertThat(display.has(CounterTransactionProfileService.SEED)).isFalse();
        long person=jdbc.queryForObject("INSERT INTO customers(name,address) VALUES ('合成 花子','個人住所') RETURNING id",Long.class);
        var shown=new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode().put("mode","PURCHASE");
        CounterTransactionProfileService.seed(jdbc,shown,person,"8888");
        assertThat(shown.path(CounterTransactionProfileService.SEED).path("accountId").asLong()).isEqualTo(person);
    }
    @Test void explicitAdoptionCopiesActualBytesAndRecordsOnlyKnownFacts() throws Exception {
        var f=fixture(false);var master=jdbc.queryForMap("SELECT * FROM customer_id_documents WHERE id=?",f.document);
        var q=qualify(f);assertThat(q.path("eligible").asBoolean()).isTrue();
        var proof=adopt(f,q);
        assertThat(proof.path("samePerson").asBoolean()).isTrue();
        assertThat(proof.path("reusedStoredDocument").asBoolean()).isTrue();
        assertThat(proof.path("scannedToday").asBoolean(true)).isFalse();
        assertThat(proof.has("presentedToday")).isFalse();
        assertThat(proof.path("newIntakeId").asLong()).isPositive();
        var copy=jdbc.queryForMap("SELECT * FROM customer_id_document_intake WHERE id=?",proof.path("newIntakeId").asLong());
        assertThat((byte[])copy.get("image_bytes")).isEqualTo((byte[])master.get("image_bytes"));
        assertThat(copy.get("attached_customer_id")).isEqualTo(f.customer);
        assertThat(copy.get("source")).isEqualTo("COUNTER");
        assertThat(jdbc.queryForMap("SELECT * FROM customer_id_documents WHERE id=?",f.document)).usingRecursiveComparison().isEqualTo(master);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_audit WHERE intake_id=? AND document_id=? AND action='ATTACH'",Long.class,
                proof.path("newIntakeId").asLong(),f.document)).isEqualTo(1);
        String audit=jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE intake_id=? AND document_id=? AND action='ATTACH'",String.class,
                proof.path("newIntakeId").asLong(),f.document);
        assertThat(audit).hasSizeLessThanOrEqualTo(300).isEqualTo("SF1;s="+f.session
                +";src="+proof.path("sourceVersion").asText()+";copy="+proof.path("newIntakeVersion").asText()
                +";a="+proof.path("accountSelectionVersion").asText()+";v="+proof.path("vehicleVersion").asText()+";same=1;scan=0;t=0");
    }
    @Test void automaticAdoptionIsMarkedInTheAuditAndManualIsNot() throws Exception {
        var auto=fixture(false);var qa=qualify(auto);
        var pa=tx().execute(s->auto.stored.adopt(auto.session,automatic(request(auto,qa,true)),ACTOR));
        String autoDetail=jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",String.class,
                pa.path("newIntakeId").asLong());
        assertThat(autoDetail).hasSizeLessThanOrEqualTo(300).endsWith(";t=0;auto=1");
    }
    @Test void manualAdoptionAuditCarriesNoAutomaticMark() throws Exception {
        var manual=fixture(false);var qm=qualify(manual);var pm=adopt(manual,qm);
        String manualDetail=jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",String.class,
                pm.path("newIntakeId").asLong());
        assertThat(manualDetail).doesNotContain("auto=1");
    }
    @Test void historicalReviewNeverSubstitutesCurrentSamePersonConfirmation() throws Exception {
        var f=fixture(false);var q=qualify(f);
        assertThatThrownBy(()->tx().execute(s->f.stored.adopt(f.session,request(f,q,false),ACTOR))).isInstanceOf(IllegalArgumentException.class);
        assertThat(count(f)).isZero();
    }
    @Test void sourceSlotChangeBeforeAdoptionRejectsWithoutCopy() throws Exception {
        var f=fixture(false);var q=qualify(f);
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_by='合成更新者' WHERE id=?",f.document);
        assertThatThrownBy(()->adopt(f,q)).isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        assertThat(count(f)).isZero();
    }
    @Test void identicalRetryUsesFrozenCopyEvenAfterArchivedSlotChanges() throws Exception {
        var f=fixture(false);var q=qualify(f);var first=adopt(f,q);
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_by='合成后更新' WHERE id=?",f.document);
        assertThat(adopt(f,q).toString()).isEqualTo(first.toString());
        assertThat(count(f)).isEqualTo(1);
        assertThat(qualify(f).path("alreadyAdopted").asBoolean()).isTrue();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",Long.class,first.path("newIntakeId").asLong())).isEqualTo(1);
    }
    @Test void sourceMaterialChangedAfterCopyFailsProofValidation() throws Exception {
        var f=fixture(false);var proof=adopt(f,qualify(f));
        jdbc.update("UPDATE customer_id_document_intake SET id_name='合成别名' WHERE id=?",proof.path("newIntakeId").asLong());
        assertThatThrownBy(()->qualify(f)).isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
    }
    @Test void differentDeviceCustomerOrVehicleCannotAdopt() throws Exception {
        var f=fixture(false);var q=qualify(f);var request=request(f,q,true);
        var wrong=new CounterStoredFrontDocumentService.Adoption(request.pcTabKey(),UUID.randomUUID(),request.customerId(),
                request.accountSelectionVersion(),request.vehicleVersion(),request.sourceDocumentId(),request.sourceVersion(),true,false,null);
        assertThatThrownBy(()->tx().execute(s->f.stored.adopt(f.session,wrong,ACTOR))).isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        f.sessions.updateDisplay(f.session,"{\"mode\":\"PURCHASE\",\"plateRegion\":\"品川\",\"plateClass\":\"480\",\"plateKana\":\"き\"}");
        assertThatThrownBy(()->adopt(f,q)).isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        assertThat(count(f)).isZero();
    }
    @Test void otherTabOrOperatorCannotSeeQualification() throws Exception {
        var f=fixture(false);
        assertThatThrownBy(()->f.stored.qualification(f.session,"other-tab",ACTOR)).isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        assertThatThrownBy(()->f.stored.qualification(f.session,"original-tab",new CurrentActor(2L,"synthetic","合成别担当","ADMIN",Set.of())))
                .isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
    }
    @Test void newImageReviewMustBelongToCurrentExtraction() throws Exception {
        var f=fixture(false);
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at=ocr_extracted_at-interval '1 second' WHERE id=?",f.document);
        assertThat(qualify(f).path("reason").asText()).isEqualTo("REVIEW_STALE_FOR_CURRENT_MATERIAL");
    }
    @Test void liveReceptionNeverAdoptsTestImage() throws Exception {
        var f=fixture(false);jdbc.update("UPDATE customer_id_documents SET is_test=true WHERE id=?",f.document);
        assertThat(qualify(f).path("reason").asText()).isEqualTo("TEST_DOCUMENT_IN_LIVE");assertThat(count(f)).isZero();
    }
    @Test void testReceptionMayCopyLiveMaterialButCopyStaysTest() throws Exception {
        var f=fixture(true);var proof=adopt(f,qualify(f));
        assertThat(jdbc.queryForObject("SELECT is_test FROM customer_id_document_intake WHERE id=?",Boolean.class,proof.path("newIntakeId").asLong())).isTrue();
        assertThat(jdbc.queryForObject("SELECT is_test FROM customer_id_documents WHERE id=?",Boolean.class,f.document)).isFalse();
    }
    @Test void bytesRatherThanDeclaredDigestDecideQualification() throws Exception {
        var f=fixture(false);jdbc.update("UPDATE customer_id_documents SET sha256=repeat('0',64) WHERE id=?",f.document);
        assertThat(qualify(f).path("reason").asText()).isEqualTo("IMAGE_DIGEST_MISMATCH");
        // 候補一覧は画像を Java へ運ばないが、要約は DB で計算して同じく見破る（A c349）
        assertThat(f.stored.candidateReasons(java.util.List.of(f.customer)).get(f.customer)[0]).isEqualTo("IMAGE_DIGEST_MISMATCH");
    }
    @Test void candidateReasonsSaysNoStoredFrontAndSkipsUnknownCustomers() throws Exception {
        var f=fixture(false);
        jdbc.update("DELETE FROM customer_id_documents WHERE id=?",f.document);
        var r=f.stored.candidateReasons(java.util.List.of(f.customer, -1L));
        assertThat(r.get(f.customer)).containsExactly("NO_STORED_FRONT","NO_STORED_FRONT");
        assertThat(r.get(-1L)).containsExactly("CUSTOMER_CHANGED","CUSTOMER_CHANGED");
        assertThat(f.stored.candidateReasons(java.util.List.of())).isEmpty();
    }
    @Test void expiryTodayIsValidAndUnknownIsNotInventedAsExpired() throws Exception {
        var f=fixture(false);
        jdbc.update("UPDATE customer_id_documents SET expires_on=NULL WHERE id=?",f.document);
        assertThat(qualify(f).path("expiryState").asText()).isEqualTo("UNKNOWN");
        // 大王 2026-10-12: 期限が読めない写しは使わず今回読ませる（目視にも回さない）
        assertThat(qualify(f).path("eligible").asBoolean()).isFalse();
        assertThat(qualify(f).path("reason").asText()).isEqualTo("FRONT_EXPIRY_UNKNOWN");
        assertThat(qualify(f).path("visualAdoptable").asBoolean()).isFalse();
        jdbc.update("UPDATE customer_id_documents SET expires_on=? WHERE id=?",java.time.LocalDate.now(JST),f.document);
        assertThat(qualify(f).path("expiryState").asText()).isEqualTo("VALID");
        assertThat(qualify(f).path("eligible").asBoolean()).isTrue();
    }
    @Test void anExpiredStoredFrontIsNotReusedEvenByAVisualMatch() throws Exception {
        // 大王 2026-10-12（問答卡）「过期的要重新扫」
        var f=fixture(false);
        jdbc.update("UPDATE customer_id_documents SET expires_on=? WHERE id=?",java.time.LocalDate.now(JST).minusDays(1),f.document);
        var q=qualify(f);
        assertThat(q.path("eligible").asBoolean()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("FRONT_EXPIRED");
        assertThat(q.path("visualAdoptable").asBoolean()).isFalse();
    }
    @Test void aCustomerWithoutAnyAddressIsNotTreatedAsScannedBefore() throws Exception {
        // 大王 2026-10-12「没有姓名，没有地址，都要扫描」: 主档にも写しの読みにも住所が無ければ読ませる。どちらかに在れば足りる
        var f=fixture(false);
        jdbc.update("UPDATE customers SET address=NULL WHERE id=(SELECT customer_id FROM customer_id_documents WHERE id=?)",f.document);
        assertThat(qualify(f).path("eligible").asBoolean()).isTrue();   // 写しの読みに住所がある
        // 番号は残す（住所も番号も無い写しは元から IDENTITY_MATERIAL_INCOMPLETE）
        jdbc.update("UPDATE customer_id_documents SET ocr_json=(ocr_json::jsonb - 'address')::text, doc_no='123456789012' WHERE id=?",f.document);
        var q=qualify(f);
        assertThat(q.path("eligible").asBoolean()).isFalse();
        assertThat(q.path("reason").asText()).isEqualTo("MASTER_PROFILE_INCOMPLETE");
    }
    @Test void lateLegacyPhotoStartedBeforeAdoptionCannotOverwriteOrCreateOrphan() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));
        f.sessions.liveContext(f.session,f.device); // request started before PC chose stored material
        var proof=adopt(f,qualify(f));long before=jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake",Long.class);
        var devices=mock(CounterDeviceService.class);
        when(devices.verify("synthetic-key")).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(f.device,"合成端末","PRIMARY")));
        var http=mock(HttpServletRequest.class);when(http.getHeader("X-Counter-Key")).thenReturn("synthetic-key");
        var intake=new CustomerIdDocumentIntakeService(jdbc,new CustomerIdDocumentAuditService(jdbc),mock(IdDocumentOcrService.class));
        var controller=new CounterAgentController(devices,f.sessions,mock(CounterSignatureService.class),intake,mock(CounterShiftService.class),mock(CounterTestScanService.class),25000L);
        var body=new CounterAgentController.IdDocumentRequest(f.session,"FRONT","image/png","AQID","DRIVERS_LICENSE");
        assertThatThrownBy(()->tx().execute(s->controller.idDocument(http,body))).isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake",Long.class)).isEqualTo(before);
        assertThat(qualify(f).path("adoption").toString()).isEqualTo(proof.toString());
    }

    @Test void explicitCurrentSourceRescanCreatesNewIntakeAndLeavesArchivedCopyUnchanged() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        var previous=jdbc.queryForMap("SELECT * FROM customer_id_document_intake WHERE id=?",proof.path("newIntakeId").asLong());
        var expected=new CounterSessionService.DocumentSourceContext(proof.path("newIntakeId").asLong(),proof.path("newIntakeVersion").asText(),
                proof.path("accountSelectionVersion").asText(),proof.path("vehicleVersion").asText(),false);
        var devices=mock(CounterDeviceService.class);
        when(devices.verify("synthetic-key")).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(f.device,"合成端末","PRIMARY")));
        var http=mock(HttpServletRequest.class);when(http.getHeader("X-Counter-Key")).thenReturn("synthetic-key");
        var intake=new CustomerIdDocumentIntakeService(jdbc,new CustomerIdDocumentAuditService(jdbc),mock(IdDocumentOcrService.class));
        var controller=new CounterAgentController(devices,f.sessions,mock(CounterSignatureService.class),intake,mock(CounterShiftService.class),mock(CounterTestScanService.class),25000L);
        var body=new CounterAgentController.IdDocumentRequest(f.session,"FRONT","image/png","AQID","DRIVERS_LICENSE",expected);
        var result=tx().execute(s->controller.idDocument(http,body)).getBody();
        assertThat(result.intakeId()).isNotEqualTo(proof.path("newIntakeId").asLong());
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,f.session)).isEqualTo(result.intakeId());
        assertThat(jdbc.queryForMap("SELECT * FROM customer_id_document_intake WHERE id=?",proof.path("newIntakeId").asLong())).usingRecursiveComparison().isEqualTo(previous);
        var display=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session));
        assertThat(display.has("storedFrontAdoption")).isFalse();
        assertThat(jdbc.queryForObject("SELECT signed_at FROM counter_sessions WHERE id=?",java.sql.Timestamp.class,f.session)).isNull();
    }
    @ParameterizedTest @CsvSource({"plateRegion,品川","plateClass,500","plateKana,あ"})
    void currentExplicitRescanAfterAdoptionAndPlateEditKeepsOldEvidence(String field,String value) throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        long priorId=proof.path("newIntakeId").asLong();
        var previous=jdbc.queryForMap("SELECT * FROM customer_id_document_intake WHERE id=?",priorId);
        var audit=jdbc.queryForList("SELECT * FROM customer_id_document_audit WHERE intake_id=? ORDER BY id",priorId);
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,f.device,java.util.Map.of(field,value)));
        var current=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session));
        var seed=current.path("transactionProfileSeed");
        assertThat(seed.path("vehicleVersion").asText()).isNotEqualTo(proof.path("vehicleVersion").asText());
        assertThat(current.path("storedFrontAdoption").toString()).isEqualTo(proof.toString());
        // The dedicated rescan branch must not silently re-confirm the old adoption or allow a new signature.
        assertThatThrownBy(()->qualify(f)).isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        var signatures=new CounterSignatureService(jdbc);
        assertThatThrownBy(()->tx().execute(s->signatures.save(new CounterSignatureService.SaveCommand(f.session,f.device,
                Base64.getEncoder().encodeToString((byte[])previous.get("image_bytes")),"[[1,2,3]]",20,12,3,1,500,false,"TOUCH",1000L,current.toString(),"v1"))))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,e->assertThat(e.code()).isEqualTo("STORED_DOCUMENT_CHANGED"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_signatures WHERE session_id=?",Long.class,f.session)).isZero();
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"PROFILE",null));
        var expected=new CounterSessionService.DocumentSourceContext(priorId,proof.path("newIntakeVersion").asText(),
                seed.path("accountSelectionVersion").asText(),seed.path("vehicleVersion").asText(),false);
        var devices=mock(CounterDeviceService.class);
        when(devices.verify("synthetic-key")).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(f.device,"合成端末","PRIMARY")));
        var http=mock(HttpServletRequest.class);when(http.getHeader("X-Counter-Key")).thenReturn("synthetic-key");
        var intake=new CustomerIdDocumentIntakeService(jdbc,new CustomerIdDocumentAuditService(jdbc),mock(IdDocumentOcrService.class));
        var controller=new CounterAgentController(devices,f.sessions,mock(CounterSignatureService.class),intake,mock(CounterShiftService.class),mock(CounterTestScanService.class),25000L);
        var body=new CounterAgentController.IdDocumentRequest(f.session,"FRONT","image/png",Base64.getEncoder().encodeToString((byte[])previous.get("image_bytes")),"DRIVERS_LICENSE",expected);
        // Old capture and no-context legacy cannot become current by clearing or rebasing the proof.
        var stale=new CounterSessionService.DocumentSourceContext(priorId,proof.path("newIntakeVersion").asText(),
                proof.path("accountSelectionVersion").asText(),proof.path("vehicleVersion").asText(),false);
        for(var oldBody:java.util.List.of(new CounterAgentController.IdDocumentRequest(f.session,"FRONT","image/png",body.imageBase64(),"DRIVERS_LICENSE"),
                new CounterAgentController.IdDocumentRequest(f.session,"FRONT","image/png",body.imageBase64(),"DRIVERS_LICENSE",stale))){
            assertThatThrownBy(()->tx().execute(s->controller.idDocument(http,oldBody)))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake",Long.class)).isEqualTo(1);
        }
        long[] newId={0};
        assertThatCode(()->newId[0]=tx().execute(s->controller.idDocument(http,body)).getBody().intakeId()).doesNotThrowAnyException();
        assertThat(newId[0]).isNotEqualTo(priorId);
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,f.session)).isEqualTo(newId[0]);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,f.session)).isEqualTo(f.customer);
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?",String.class,f.session)).isEqualTo("8888");
        var after=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session));
        assertThat(after.path(field).asText()).isEqualTo(value);
        assertThat(after.has("storedFrontAdoption")).isFalse();
        assertThat(after.path("transactionProfileSeed").path("vehicleVersion")).isEqualTo(seed.path("vehicleVersion"));
        assertThat(jdbc.queryForMap("SELECT * FROM customer_id_document_intake WHERE id=?",priorId)).usingRecursiveComparison().isEqualTo(previous);
        assertThat(jdbc.queryForList("SELECT * FROM customer_id_document_audit WHERE intake_id=? ORDER BY id",priorId)).usingRecursiveComparison().isEqualTo(audit);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_signatures WHERE session_id=?",Long.class,f.session)).isZero();
        // The same receipt must never fall back to no-context legacy after an explicit replacement removed the proof.
        var lateLegacy=new CounterAgentController.IdDocumentRequest(f.session,"FRONT","image/png",body.imageBase64(),"DRIVERS_LICENSE");
        assertThatThrownBy(()->tx().execute(s->controller.idDocument(http,lateLegacy)))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake",Long.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,f.session)).isEqualTo(newId[0]);
        assertThatThrownBy(()->tx().execute(s->controller.idDocument(http,body)))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        for(String payload:java.util.List.of("{}","{\"storedFrontSourceContextRequired\":false,\"storedFrontAdoption\":{}}")) {
            tx().executeWithoutResult(s->f.sessions.updateDisplay(f.session,payload));
            assertThat(JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session))
                    .path("storedFrontSourceContextRequired").asBoolean()).isTrue();
            tx().executeWithoutResult(s->f.sessions.saveDeclared(f.session,f.device,payload));
            tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"PROFILE",payload));
            assertThat(JSON.readTree(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,f.session))
                    .path("storedFrontSourceContextRequired").asBoolean()).isTrue();
            assertThatThrownBy(()->tx().execute(s->controller.idDocument(http,lateLegacy)))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        }
        var freshSeed=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session)).path("transactionProfileSeed");
        var currentContext=new CounterSessionService.DocumentSourceContext(newId[0],
                jdbc.queryForObject("SELECT sha256 FROM customer_id_document_intake WHERE id=?",String.class,newId[0]),
                freshSeed.path("accountSelectionVersion").asText(),freshSeed.path("vehicleVersion").asText(),false);
        for(var wrong:java.util.List.of(
                new CounterSessionService.DocumentSourceContext(newId[0],currentContext.sourceVersion(),currentContext.accountSelectionVersion(),currentContext.vehicleVersion(),null),
                new CounterSessionService.DocumentSourceContext(newId[0],currentContext.sourceVersion(),currentContext.accountSelectionVersion(),currentContext.vehicleVersion(),true),
                new CounterSessionService.DocumentSourceContext(newId[0],currentContext.sourceVersion(),"old-account",currentContext.vehicleVersion(),false),
                new CounterSessionService.DocumentSourceContext(newId[0],currentContext.sourceVersion(),currentContext.accountSelectionVersion(),"old-vehicle",false)))
            assertThatThrownBy(()->tx().execute(s->controller.idDocument(http,new CounterAgentController.IdDocumentRequest(
                    f.session,"FRONT","image/png",body.imageBase64(),"DRIVERS_LICENSE",wrong))))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        jdbc.update("UPDATE counter_sessions SET expires_at=? WHERE id=?",LocalDateTime.now(JST).minusSeconds(1),f.session);
        assertThatThrownBy(()->tx().execute(s->{f.sessions.requireDocumentSourceContext(f.session,f.device,currentContext);return null;}))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        jdbc.update("UPDATE counter_sessions SET expires_at=? WHERE id=?",LocalDateTime.now(JST).plusMinutes(3),f.session);
        var currentBody=new CounterAgentController.IdDocumentRequest(f.session,"FRONT","image/png",body.imageBase64(),"DRIVERS_LICENSE",currentContext);
        long nextId=tx().execute(s->controller.idDocument(http,currentBody)).getBody().intakeId();
        assertThat(nextId).isNotEqualTo(newId[0]);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake",Long.class)).isEqualTo(3);
        String latest=jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session);
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        UUID newSignature=tx().execute(s->signatures.save(new CounterSignatureService.SaveCommand(f.session,f.device,
                body.imageBase64(),"[[1,2,3]]",20,12,3,1,500,false,"TOUCH",1000L,latest,"v1")));
        assertThat(JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE id=?",String.class,newSignature))
                .path("serverSignedSource").path("id").asLong()).isEqualTo(nextId);
        var signedContext=new CounterSessionService.DocumentSourceContext(nextId,
                jdbc.queryForObject("SELECT sha256 FROM customer_id_document_intake WHERE id=?",String.class,nextId),
                freshSeed.path("accountSelectionVersion").asText(),freshSeed.path("vehicleVersion").asText(),false);
        assertThatThrownBy(()->tx().execute(s->controller.idDocument(http,new CounterAgentController.IdDocumentRequest(
                f.session,"FRONT","image/png",body.imageBase64(),"DRIVERS_LICENSE",signedContext))))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        tx().executeWithoutResult(s->f.sessions.confirm(f.session,f.device,"{\"detailsConfirmed\":true,\"storedFrontSourceContextRequired\":false}","DETAILS"));
        assertThat(JSON.readTree(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,f.session))
                .path("storedFrontSourceContextRequired").asBoolean()).isTrue();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake",Long.class)).isEqualTo(3);
    }

    @Test void legacyClaimedSessionConstructorsKeepAnUnknownDomainInsteadOfInventingLive() {
        var id=UUID.randomUUID();var now=LocalDateTime.now(JST);
        for(var old:java.util.List.of(
                new CounterSessionService.ClaimedSession(id,"PROFILE","{}","v1",now),
                new CounterSessionService.ClaimedSession(id,"PROFILE","{}","v1",now,"STANDARD"),
                new CounterSessionService.ClaimedSession(id,"PROFILE","{}","v1",now,"STANDARD",null))) {
            assertThat(old.testMode()).isNull();
            assertThat(old.id()).isEqualTo(id);
            assertThat(old.displayJson()).isEqualTo("{}");
        }
    }

    @ParameterizedTest @CsvSource({"false", "true"})
    void claimedAndCurrentResponsesExposeThePersistedSessionDomain(boolean test) throws Exception {
        var wire=new ObjectMapper().findAndRegisterModules();
        var f=fixture(test);
        var claim=tx().execute(s->f.sessions.claimPending(f.device)).orElseThrow();
        assertThat(wire.valueToTree(claim).path("testMode").isBoolean()).isTrue();
        assertThat(wire.valueToTree(claim).path("testMode").asBoolean()).isEqualTo(test);
        var current=f.sessions.currentForDevice(f.device).orElseThrow();
        assertThat(wire.valueToTree(current).path("testMode").isBoolean()).isTrue();
        assertThat(wire.valueToTree(current).path("testMode").asBoolean()).isEqualTo(test);
        var proof=adopt(f,qualify(f));
        var captured=new CounterSessionService.DocumentSourceContext(proof.path("newIntakeId").asLong(),proof.path("newIntakeVersion").asText(),
                proof.path("accountSelectionVersion").asText(),proof.path("vehicleVersion").asText(),wire.valueToTree(current).path("testMode").asBoolean());
        var devices=mock(CounterDeviceService.class);
        when(devices.verify("synthetic-key")).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(f.device,"合成端末","PRIMARY")));
        var http=mock(HttpServletRequest.class);when(http.getHeader("X-Counter-Key")).thenReturn("synthetic-key");
        var intake=new CustomerIdDocumentIntakeService(jdbc,new CustomerIdDocumentAuditService(jdbc),mock(IdDocumentOcrService.class));
        var controller=new CounterAgentController(devices,f.sessions,mock(CounterSignatureService.class),intake,mock(CounterShiftService.class),mock(CounterTestScanService.class),25000L);
        byte[] image=jdbc.queryForObject("SELECT image_bytes FROM customer_id_documents WHERE id=?",byte[].class,f.document);
        long first=tx().execute(s->controller.idDocument(http,new CounterAgentController.IdDocumentRequest(
                f.session,"FRONT","image/png",Base64.getEncoder().encodeToString(image),"DRIVERS_LICENSE",captured))).getBody().intakeId();
        var response=wire.valueToTree(f.sessions.currentForDevice(f.device).orElseThrow());
        assertThat(response.path("testMode").isBoolean()).isTrue();
        assertThat(response.path("testMode").asBoolean()).isEqualTo(test);
        assertThat(JSON.readTree(response.path("displayJson").asText()).has("storedFrontAdoption")).isFalse();
        var seed=JSON.readTree(response.path("displayJson").asText()).path("transactionProfileSeed");
        var secondContext=new CounterSessionService.DocumentSourceContext(first,
                jdbc.queryForObject("SELECT sha256 FROM customer_id_document_intake WHERE id=?",String.class,first),
                seed.path("accountSelectionVersion").asText(),seed.path("vehicleVersion").asText(),response.path("testMode").asBoolean());
        long second=tx().execute(s->controller.idDocument(http,new CounterAgentController.IdDocumentRequest(
                f.session,"FRONT","image/png",Base64.getEncoder().encodeToString(image),"DRIVERS_LICENSE",secondContext))).getBody().intakeId();
        assertThat(second).isNotEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT is_test FROM customer_id_document_intake WHERE id=?",Boolean.class,second)).isEqualTo(test);
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,f.session)).isEqualTo(second);
    }

    long legacyUpload(Fixture f,UUID session) {
        var devices=mock(CounterDeviceService.class);
        when(devices.verify("synthetic-key")).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(f.device,"合成端末","PRIMARY")));
        var http=mock(HttpServletRequest.class);when(http.getHeader("X-Counter-Key")).thenReturn("synthetic-key");
        var intake=new CustomerIdDocumentIntakeService(jdbc,new CustomerIdDocumentAuditService(jdbc),mock(IdDocumentOcrService.class));
        var controller=new CounterAgentController(devices,f.sessions,mock(CounterSignatureService.class),intake,mock(CounterShiftService.class),mock(CounterTestScanService.class),25000L);
        byte[] image=jdbc.queryForObject("SELECT image_bytes FROM customer_id_documents WHERE id=?",byte[].class,f.document);
        return tx().execute(s->controller.idDocument(http,new CounterAgentController.IdDocumentRequest(
                session,"FRONT","image/png",Base64.getEncoder().encodeToString(image),"DRIVERS_LICENSE"))).getBody().intakeId();
    }

    @Test void clientCannotForgeContextRequirementForAnOrdinaryFirstScan() throws Exception {
        var f=fixture(false);
        tx().executeWithoutResult(s->f.sessions.updateDisplay(f.session,"{\"storedFrontSourceContextRequired\":true}"));
        tx().execute(s->f.sessions.claimPending(f.device));
        tx().executeWithoutResult(s->f.sessions.saveDeclared(f.session,f.device,"{\"storedFrontSourceContextRequired\":true}"));
        for(String column:java.util.List.of("display_json","submitted_json"))
            assertThat(JSON.readTree(jdbc.queryForObject("SELECT "+column+" FROM counter_sessions WHERE id=?",String.class,f.session))
                    .has("storedFrontSourceContextRequired")).isFalse();
        long first=legacyUpload(f,f.session);
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,f.session)).isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake",Long.class)).isEqualTo(1);
    }

    @Test void explicitRestartStartsANewSourceDomainAndRejectsLateOldReceiptUploads() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        var before=jdbc.queryForMap("SELECT * FROM counter_sessions WHERE id=?",f.session);
        String client=((String)before.get("display_json"));
        UUID next=tx().execute(s->f.sessions.restartSession(f.session,f.device,((java.sql.Timestamp)before.get("updated_at")).toLocalDateTime(),
                ACTOR,"original-tab","8888",f.customer,null,client,"v1",null));
        var row=jdbc.queryForMap("SELECT * FROM counter_sessions WHERE id=?",next);
        var display=JSON.readTree((String)row.get("display_json"));
        assertThat(display.has("storedFrontSourceContextRequired")).isFalse();
        assertThat(display.has("storedFrontAdoption")).isFalse();
        assertThat(row.get("intake_id")).isNull();
        assertThat(row.get("customer_id")).isEqualTo(f.customer);
        assertThat(display.path("plateRegion").asText()).isEqualTo("湘南");
        assertThat(display.path("plateClass").asText()).isEqualTo("480");
        assertThat(display.path("plateKana").asText()).isEqualTo("き");
        tx().execute(s->f.sessions.claimPending(f.device));
        long first=legacyUpload(f,next);
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,next)).isEqualTo(first);
        assertThatThrownBy(()->legacyUpload(f,f.session))
                .isInstanceOf(com.scrapmetalrecycling.config.ResourceNotFoundException.class);
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,f.session)).isEqualTo(proof.path("newIntakeId").asLong());
        assertThat(count(f)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake",Long.class)).isEqualTo(2);
    }

    @Test void restoringTheVisiblePlateDoesNotReviveOldCaptureVersions() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,f.device,java.util.Map.of("plateRegion","品川")));
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,f.device,java.util.Map.of("plateRegion","湘南")));
        var seed=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session)).path("transactionProfileSeed");
        assertThat(seed.path("vehicle").path("plateRegion").asText()).isEqualTo("湘南");
        assertThat(seed.path("vehicleVersion").asText()).isNotEqualTo(proof.path("vehicleVersion").asText());
        var stale=new CounterSessionService.DocumentSourceContext(proof.path("newIntakeId").asLong(),proof.path("newIntakeVersion").asText(),
                proof.path("accountSelectionVersion").asText(),proof.path("vehicleVersion").asText(),false);
        assertThatThrownBy(()->tx().execute(s->{f.sessions.requireDocumentSourceContext(f.session,f.device,stale);return null;}))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        var current=new CounterSessionService.DocumentSourceContext(stale.intakeId(),stale.sourceVersion(),stale.accountSelectionVersion(),seed.path("vehicleVersion").asText(),false);
        assertThatCode(()->tx().execute(s->{f.sessions.requireDocumentSourceContext(f.session,f.device,current);return null;})).doesNotThrowAnyException();
        assertThat(count(f)).isEqualTo(1);
    }
    @Test void currentRescanAfterPlateChangeStillRejectsSignedSourceAndPreservesItsSignature() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        var image=(byte[])jdbc.queryForMap("SELECT image_bytes FROM customer_id_document_intake WHERE id=?",proof.path("newIntakeId").asLong()).get("image_bytes");
        var signatures=new CounterSignatureService(jdbc);
        String display=jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session);
        UUID signature=tx().execute(s->signatures.save(new CounterSignatureService.SaveCommand(f.session,f.device,
                Base64.getEncoder().encodeToString(image),"[[1,2,3]]",20,12,3,1,500,false,"TOUCH",1000L,display,"v1")));
        var original=jdbc.queryForMap("SELECT * FROM counter_signatures WHERE id=?",signature);
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,f.device,java.util.Map.of("plateRegion","品川")));
        var seed=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session)).path("transactionProfileSeed");
        var expected=new CounterSessionService.DocumentSourceContext(proof.path("newIntakeId").asLong(),proof.path("newIntakeVersion").asText(),
                seed.path("accountSelectionVersion").asText(),seed.path("vehicleVersion").asText(),false);
        assertThatThrownBy(()->tx().execute(s->{f.sessions.requireDocumentSourceContext(f.session,f.device,expected);return null;}))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        assertThat(jdbc.queryForMap("SELECT * FROM counter_signatures WHERE id=?",signature)).usingRecursiveComparison().isEqualTo(original);
        assertThat(count(f)).isEqualTo(1);
    }
    private UUID signNow(Fixture f,byte[] image) {
        String display=jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session);
        var signatures=new CounterSignatureService(jdbc);
        return tx().execute(s->signatures.save(new CounterSignatureService.SaveCommand(f.session,f.device,
                Base64.getEncoder().encodeToString(image),"[[1,2,3]]",20,12,3,1,500,false,"TOUCH",1000L,display,"v1")));
    }
    private byte[] copiedImage(ObjectNode proof) {
        return (byte[])jdbc.queryForMap("SELECT image_bytes FROM customer_id_document_intake WHERE id=?",proof.path("newIntakeId").asLong()).get("image_bytes");
    }
    /** 🔴 老客の新車: 詳しい車牌は交した後で判ることが多い（空でも交せる）。旧写しの採用後に PC で直しても客は署名できる */
    @ParameterizedTest @CsvSource({"plateRegion,品川","plateClass,500","plateKana,あ"})
    void operatorPlateEditAfterAdoptionStillLetsTheCustomerSign(String field,String value) throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,null,java.util.Map.of(field,value)));
        assertThat(qualify(f).path("alreadyAdopted").asBoolean()).isTrue();
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        UUID signature=signNow(f,copiedImage(proof));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_signatures WHERE id=?",Long.class,signature)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,f.session)).isEqualTo(proof.path("newIntakeId").asLong());
    }
    /** 客がもう署名頁に居るときに PC が直しても、書いた署名は通る（普通に読み取った受付と同じ） */
    @Test void operatorPlateEditWhileTheCustomerIsOnTheSignaturePageStillSigns() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,null,java.util.Map.of("plateRegion","品川")));
        assertThat(signNow(f,copiedImage(proof))).isNotNull();
    }
    /** 🔴 対照: 旧写しを使わず今回読んだ受付は、署名頁で PC が車牌を直しても今も署名できる（旧写しの受付だけが止まっていた） */
    @Test void controlAScannedVisitSignsAfterAnOperatorPlateEdit() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));
        long intake=attachIntake(f,"DONE","{\"name\":\"合成 太郎\",\"address\":\"合成住所\"}");
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,null,java.util.Map.of("plateRegion","品川")));
        assertThat(signNow(f,(byte[])jdbc.queryForMap("SELECT image_bytes FROM customer_id_documents WHERE id=?",f.document).get("image_bytes"))).isNotNull();
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,f.session)).isEqualTo(intake);
    }
    /** 直した後の 2 回目の明細送信で受付全体が 409 にならない（採用の控えは送信のたびに照合される） */
    @Test void detailsPushAfterAnOperatorPlateEditKeepsTheAdoption() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,null,java.util.Map.of("plateRegion","品川")));
        tx().executeWithoutResult(s->f.sessions.updateDisplay(f.session,"{\"mode\":\"PURCHASE\",\"plateRegion\":\"品川\",\"plateClass\":\"480\",\"plateKana\":\"き\"}"));
        var after=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session));
        assertThat(after.path("storedFrontAdoption").path("newIntakeId").asLong()).isEqualTo(proof.path("newIntakeId").asLong());
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        assertThat(signNow(f,copiedImage(proof))).isNotNull();
    }
    /** 🔴 PC の明細送信だけが直した車牌を運んできた場合（updatePlate を通らない経路）も、採用は外れず客は署名できる */
    @Test void detailsPushAloneCarryingANewPlateKeepsTheAdoption() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.updateDisplay(f.session,"{\"mode\":\"PURCHASE\",\"plateRegion\":\"品川\",\"plateClass\":\"480\",\"plateKana\":\"き\"}"));
        var after=display(f);
        assertThat(after.path("transactionProfileSeed").path("vehicle").path("plateRegion").asText()).isEqualTo("品川");
        assertThat(after.path("storedFrontAdoption").path("vehicleVersion")).isEqualTo(after.path("transactionProfileSeed").path("vehicleVersion"));
        assertThat(after.path("storedFrontAdoption").path("vehicleEdits").size()).isEqualTo(1);
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        assertThat(signNow(f,copiedImage(proof))).isNotNull();
    }
    /** 🔴 iPad が読む口（長ポーリングが見る display_json）に直した値が出る。長ポーリングの版はこの文字列の変化で進む */
    @Test void theTabletReadsTheEditedPlateInBothCases() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));adopt(f,qualify(f));
        String before=f.sessions.currentForDevice(f.device).orElseThrow().displayJson();
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,null,java.util.Map.of("plateRegion","品川")));
        String details=f.sessions.currentForDevice(f.device).orElseThrow().displayJson();
        assertThat(details).isNotEqualTo(before);
        assertThat(JSON.readTree(details).path("plateRegion").asText()).isEqualTo("品川");
        tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR));
        String number=f.sessions.currentForDevice(f.device).orElseThrow().displayJson();
        assertThat(number).isNotEqualTo(details);
        assertThat(JSON.readTree(number).path("plateNo").asText()).isEqualTo("4444");
        assertThat(JSON.readTree(number).path("plateRegion").asText()).isEqualTo("品川");
    }
    private CounterStoredFrontDocumentService.PlateFollow follow(Fixture f,String plate) {
        return new CounterStoredFrontDocumentService.PlateFollow("original-tab",f.customer,plate);
    }
    private String sessionPlate(Fixture f) {
        return jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?",String.class,f.session);
    }
    private com.fasterxml.jackson.databind.JsonNode display(Fixture f) throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session));
    }
    /** 🔴 大王 11-06 問答卡「受付跟着改，客人直接签」: 採用後に PC が車号を直すと受付・iPad の表示も今回の車号になり、客は同じ写しのまま署名できる */
    @Test void plateNumberEditFollowsTheVisitAndTheCustomerSigns() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        var out=tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR));
        assertThat(out.path("followed").asBoolean()).isTrue();
        assertThat(sessionPlate(f)).isEqualTo("4444");
        var after=display(f);
        assertThat(after.path("plateNo").asText()).isEqualTo("4444");
        assertThat(after.path("storedFrontAdoption").path("newIntakeId").asLong()).isEqualTo(proof.path("newIntakeId").asLong());
        assertThat(after.path("storedFrontAdoption").path("vehicleVersion")).isEqualTo(after.path("transactionProfileSeed").path("vehicleVersion"));
        assertThat(after.path("transactionProfileSeed").path("vehicle").path("plateNo").asText()).isEqualTo("4444");
        // 痕跡: 何から何へ。採用した写しは同じまま
        var edit=after.path("storedFrontAdoption").path("vehicleEdits").get(0);
        assertThat(edit.path("from").path("plateNo").asText()).isEqualTo("8888");
        assertThat(edit.path("to").path("plateNo").asText()).isEqualTo("4444");
        assertThat(edit.path("fromVersion").asText()).isEqualTo(proof.path("vehicleVersion").asText());
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customer_id_document_intake WHERE id=?",String.class,proof.path("newIntakeId").asLong())).isEqualTo("4444");
        // 档案の車号は書かない（187・204）
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id=?",String.class,f.customer)).isNull();
        assertThat(qualify(f).path("alreadyAdopted").asBoolean()).isTrue();
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        assertThat(signNow(f,copiedImage(proof))).isNotNull();
    }
    /** 署名中の iPad は明細を預かる（筆の下で再描画しない）ので、古い表示のまま署名が届く。それでも受付は新しい番号のまま */
    @Test void plateNumberEditFollowsWhileTheCustomerIsOnTheSignaturePage() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        String held=jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session);
        assertThat(tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR)).path("followed").asBoolean()).isTrue();
        assertThat(display(f).path("plateNo").asText()).isEqualTo("4444");
        var signatures=new CounterSignatureService(jdbc);
        UUID signature=tx().execute(s->signatures.save(new CounterSignatureService.SaveCommand(f.session,f.device,
                Base64.getEncoder().encodeToString(copiedImage(proof)),"[[1,2,3]]",20,12,3,1,500,false,"TOUCH",1000L,held,"v1")));
        assertThat(signature).isNotNull();
        assertThat(sessionPlate(f)).isEqualTo("4444");
        assertThat(display(f).path("plateNo").asText()).isEqualTo("4444");
        var frozen=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE id=?",String.class,signature))
                .path("serverSignedSource").path("storedFrontAdoption");
        assertThat(frozen.path("vehicleVersion")).isEqualTo(display(f).path("transactionProfileSeed").path("vehicleVersion"));
    }
    /** 同じ番号の再送で版を進めない・痕跡を増やさない */
    @Test void plateNumberEditIsIdempotent() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));adopt(f,qualify(f));
        tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR));
        var once=display(f);
        assertThat(tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR)).path("followed").asBoolean()).isTrue();
        assertThat(display(f)).isEqualTo(once);
    }
    /** 🔴 放開するのは「同じ客・旧写しを採用済み・未署名」の 1 つだけ。他は受付の車号を今までどおり書き換えない（別の来場を混ぜない） */
    @Test void plateNumberStaysOnTheVisitOnceSigned() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        signNow(f,copiedImage(proof));
        assertThat(tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR)).path("followed").asBoolean()).isFalse();
        assertThat(sessionPlate(f)).isEqualTo("8888");
        assertThat(display(f).path("plateNo").asText("")).isNotEqualTo("4444");
    }
    @Test void plateNumberStaysOnAScannedVisit() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));attachIntake(f,"DONE","{\"name\":\"合成 太郎\",\"address\":\"合成住所\"}");
        assertThat(tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR)).path("followed").asBoolean()).isFalse();
        assertThat(sessionPlate(f)).isEqualTo("8888");
    }
    @Test void plateNumberStaysWhenThePcHasAnotherCustomer() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));adopt(f,qualify(f));
        var other=new CounterStoredFrontDocumentService.PlateFollow("original-tab",f.customer+1,"4444");
        assertThat(tx().execute(s->f.stored.followPlateNo(f.session,other,ACTOR)).path("followed").asBoolean()).isFalse();
        assertThat(sessionPlate(f)).isEqualTo("8888");
    }
    /** 🔴 followable の条件は 1 つずつ効く（A の #1404 意見: 署名の試験は全部を同時に立てるので、どれを外しても緑だった）。列を 1 つだけ立てて止まることを見る */
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"status='SUSPENDED'","signed_at=TIMESTAMP '2026-11-07 10:00:00'","collected_at=TIMESTAMP '2026-11-07 10:00:00'","slip_id=987654"})
    void plateNumberStaysWhenOneColumnSaysTheVisitMovedOn(String column) throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));adopt(f,qualify(f));
        jdbc.update("UPDATE counter_sessions SET "+column+" WHERE id=?",f.session);
        assertThat(tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR)).path("followed").asBoolean()).isFalse();
        assertThat(sessionPlate(f)).isEqualTo("8888");
    }
    @Test void plateNumberStaysWhenOnlyTheSlipLinkTableKnowsTheVisit() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));adopt(f,qualify(f));
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,987654,1,TIMESTAMP '2026-11-07 10:00:00')",f.session);
        assertThat(tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR)).path("followed").asBoolean()).isFalse();
        assertThat(sessionPlate(f)).isEqualTo("8888");
    }
    @Test void plateNumberStaysWhenOnlyASignatureRowRemains() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));adopt(f,qualify(f));
        jdbc.update("INSERT INTO counter_signatures(id,session_id,stroke_json,image_png,image_width,image_height,point_count,stroke_count,duration_ms,has_pressure,input_kind,captured_at,created_at) "
                +"VALUES (?,?,'[]',?,1,1,1,1,1,false,'TOUCH',TIMESTAMP '2026-11-07 10:00:00',TIMESTAMP '2026-11-07 10:00:00')",UUID.randomUUID(),f.session,new byte[]{1});
        assertThat(tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR)).path("followed").asBoolean()).isFalse();
        assertThat(sessionPlate(f)).isEqualTo("8888");
    }
    /** 別人の来場を記録した受付（SEPARATE_VISITOR）は控えが今の車号を持つので動かさない */
    @Test void plateNumberStaysWhenTheVisitRecordedASeparateVisitor() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));adopt(f,qualify(f));
        jdbc.update("UPDATE counter_sessions SET display_json=(display_json::jsonb||jsonb_build_object(?::text,jsonb_build_object('plateNo','8888')))::text WHERE id=?",
                CounterSeparateVisitorService.VISITOR,f.session);
        assertThat(tx().execute(s->f.stored.followPlateNo(f.session,follow(f,"4444"),ACTOR)).path("followed").asBoolean()).isFalse();
        assertThat(sessionPlate(f)).isEqualTo("8888");
    }
    @Test void plateNumberFollowBelongsToTheOriginalTabAndOperator() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));adopt(f,qualify(f));
        var other=new CounterStoredFrontDocumentService.PlateFollow("other-tab",f.customer,"4444");
        assertThatThrownBy(()->f.stored.followPlateNo(f.session,other,ACTOR)).isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        assertThat(sessionPlate(f)).isEqualTo("8888");
    }
    @ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"","12345","12a"})
    void plateNumberFollowRejectsAnythingButAPlate(String plate) throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));adopt(f,qualify(f));
        assertThatThrownBy(()->f.stored.followPlateNo(f.session,follow(f,plate),ACTOR)).isInstanceOf(IllegalArgumentException.class);
        assertThat(sessionPlate(f)).isEqualTo("8888");
    }
    /** 🔴 署名の後に PC が詳細を直しても明細は送れる。書いた署名の控え（採用の写し）は書き換えない */
    @Test void operatorPlateEditAfterSigningKeepsDetailsFlowingAndTheSignedRecordFrozen() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        UUID signature=signNow(f,copiedImage(proof));
        var signed=jdbc.queryForMap("SELECT * FROM counter_signatures WHERE id=?",signature);
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,null,java.util.Map.of("plateRegion","品川")));
        tx().executeWithoutResult(s->f.sessions.updateDisplay(f.session,"{\"mode\":\"PURCHASE\",\"plateRegion\":\"品川\",\"plateClass\":\"480\",\"plateKana\":\"き\"}",null));
        assertThat(display(f).path("storedFrontAdoption").path("vehicleEdits").size()).isEqualTo(1);
        assertThat(jdbc.queryForMap("SELECT * FROM counter_signatures WHERE id=?",signature)).usingRecursiveComparison().isEqualTo(signed);
        var frozen=JSON.readTree((String)signed.get("display_json")).path("serverSignedSource").path("storedFrontAdoption");
        assertThat(frozen.path("vehicleVersion").asText()).isEqualTo(proof.path("vehicleVersion").asText());
        assertThat(frozen.has("vehicleEdits")).isFalse();
    }
    /** PC の詳細の直しごとに痕跡が残る（何から何へ・採用の版がどう進んだか） */
    @Test void operatorPlateEditLeavesATrailOnTheAdoption() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,null,java.util.Map.of("plateRegion","品川")));
        var edit=display(f).path("storedFrontAdoption").path("vehicleEdits").get(0);
        assertThat(edit.path("from").path("plateRegion").asText()).isEqualTo("湘南");
        assertThat(edit.path("to").path("plateRegion").asText()).isEqualTo("品川");
        assertThat(edit.path("fromVersion").asText()).isEqualTo(proof.path("vehicleVersion").asText());
        assertThat(edit.path("toVersion").asText()).isEqualTo(display(f).path("storedFrontAdoption").path("vehicleVersion").asText());
        assertThat(edit.path("by").asText()).isEqualTo("OPERATOR");
        assertThat(edit.path("at").asText()).isNotBlank();
    }
    @Test void vehicleEditCannotMakeMutatedAdoptedImageAValidRescanSource() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.updatePlate(f.session,f.device,java.util.Map.of("plateRegion","品川")));
        jdbc.update("UPDATE customer_id_document_intake SET image_bytes=? WHERE id=?",new byte[]{1,2,3},proof.path("newIntakeId").asLong());
        var seed=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session)).path("transactionProfileSeed");
        var expected=new CounterSessionService.DocumentSourceContext(proof.path("newIntakeId").asLong(),proof.path("newIntakeVersion").asText(),
                seed.path("accountSelectionVersion").asText(),seed.path("vehicleVersion").asText(),false);
        assertThatThrownBy(()->tx().execute(s->{f.sessions.requireDocumentSourceContext(f.session,f.device,expected);return null;}))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        assertThat(count(f)).isEqualTo(1);
    }

    @Test void staleExplicitSourceVersionDoesNotSaveAnyImage() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        var expected=new CounterSessionService.DocumentSourceContext(proof.path("newIntakeId").asLong(),"wrong-version",
                proof.path("accountSelectionVersion").asText(),proof.path("vehicleVersion").asText(),false);
        assertThatThrownBy(()->tx().execute(s->{f.sessions.requireDocumentSourceContext(f.session,f.device,expected);return null;}))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        assertThat(count(f)).isEqualTo(1);
    }

    @Test void expiredAdoptedSourceCannotAcceptARescanBeforeTheSweeperRuns() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        var expected=new CounterSessionService.DocumentSourceContext(proof.path("newIntakeId").asLong(),proof.path("newIntakeVersion").asText(),
                proof.path("accountSelectionVersion").asText(),proof.path("vehicleVersion").asText(),false);
        jdbc.update("UPDATE counter_sessions SET expires_at=? WHERE id=?",LocalDateTime.now(JST).minusSeconds(1),f.session);
        assertThatThrownBy(()->tx().execute(s->{f.sessions.requireDocumentSourceContext(f.session,f.device,expected);return null;}))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        assertThat(count(f)).isEqualTo(1);
    }

    @Test void actualAdoptNewSignatureAndConfirmationKeepTheCopiedSource() throws Exception {
        var f=fixture(false);tx().execute(s->f.sessions.claimPending(f.device));
        jdbc.update("UPDATE customer_id_documents SET doc_type='運転免許証',expires_on='2030-01-01' WHERE id=?",f.document);
        var proof=adopt(f,qualify(f));
        tx().executeWithoutResult(s->f.sessions.markStep(f.session,f.device,"SIGNATURE",null));
        var image=(byte[])jdbc.queryForMap("SELECT image_bytes FROM customer_id_document_intake WHERE id=?",proof.path("newIntakeId").asLong()).get("image_bytes");
        String display=jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,f.session);
        var signatures=new CounterSignatureService(jdbc);
        UUID signature=tx().execute(s->signatures.save(new CounterSignatureService.SaveCommand(f.session,f.device,
                Base64.getEncoder().encodeToString(image),"[[1,2,3]]",20,12,3,1,500,false,"TOUCH",1000L,display,"v1")));
        var frozen=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE id=?",String.class,signature)).path("serverSignedSource");
        assertThat(frozen.path("id").asLong()).isEqualTo(proof.path("newIntakeId").asLong());
        assertThat(frozen.path("storedFrontAdoption").path("reusedStoredDocument").asBoolean()).isTrue();
        assertThat(frozen.path("storedFrontAdoption").has("presentedToday")).isFalse();
        long slip=jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,created_at) "
                +"VALUES (90645,CURRENT_TIMESTAMP,?,'合成取引名','8888','合成担当',10,1000,91,'PURCHASE','SAVED','CASH',CURRENT_TIMESTAMP) RETURNING id",Long.class,f.customer);
        tx().executeWithoutResult(s->{
            f.sessions.confirm(f.session,f.device,"{\"detailsConfirmed\":true}","DETAILS");
            jdbc.update("UPDATE counter_sessions SET slip_id=?,collected_at=CURRENT_TIMESTAMP WHERE id=?",slip,f.session);
            jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,CURRENT_TIMESTAMP)",f.session,slip);
            signatures.attachToSlip(f.session,slip);
            new SlipLegalLedgerService(jdbc).upsertFor(slip,SlipLegalLedgerService.Origin.WEB,"合成担当");
        });
        jdbc.update("UPDATE customer_id_documents SET doc_type='在留カード',id_name='合成后来资料' WHERE id=?",f.document);
        var paper=new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者");
        assertThat(paper.intakeId()).isEqualTo(proof.path("newIntakeId").asLong());
        StringBuilder text=new StringBuilder();
        try(var pdf=new PdfDocument(new PdfReader(new ByteArrayInputStream(paper.pdf())))){
            for(int page=1;page<=pdf.getNumberOfPages();page++)text.append(PdfTextExtractor.getTextFromPage(pdf.getPage(page)));
        }
        assertThat(java.text.Normalizer.normalize(text,java.text.Normalizer.Form.NFKC))
                .contains("運転免許証").doesNotContain("合成后来资料","在留カード","この取引のとき iPad で読み取った画像");
        java.nio.file.Files.write(java.nio.file.Path.of(System.getProperty("java.io.tmpdir"),"stored-front-adopt-sign-confirmation.pdf"),paper.pdf());
    }
    @Test void storedAdoptionKeepsReturningPhoneWithoutUsingTailPlateAsIdentity() throws Exception {
        var f=fixture(false);jdbc.update("UPDATE customers SET phone='090-0000-1234' WHERE id=?",f.customer);
        tx().execute(s->f.sessions.claimPending(f.device));var proof=adopt(f,qualify(f));
        var read=f.sessions.readingFor(f.session,f.device);
        assertThat(read.intakeId()).isEqualTo(proof.path("newIntakeId").asLong());
        assertThat(read.returning()).isNotNull();
        assertThat(read.returning().phone()).isEqualTo("090-0000-1234");
        assertThat(read.name()).isEqualTo("合成 太郎");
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
