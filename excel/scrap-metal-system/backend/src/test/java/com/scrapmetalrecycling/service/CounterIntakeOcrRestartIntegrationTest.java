package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/** Real retry/commit/queue loss/recovery/writeback on PostgreSQL; only the paid provider is fake. */
@Testcontainers(disabledWithoutDocker = true)
@ExtendWith(OutputCaptureExtension.class)
class CounterIntakeOcrRestartIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static JdbcTemplate jdbc;
    private static TransactionTemplate tx;
    private static final String SHA = "b".repeat(64);
    private final AtomicInteger providerCalls = new AtomicInteger();
    private final List<Runnable> oldQueue = new ArrayList<>();
    private long company;
    private long intake;
    private UUID session;
    private CurrentActor actor;
    private boolean providerFails;
    private Integer rotation;
    private final AtomicInteger separateMetadataUpdates = new AtomicInteger();

    @BeforeAll static void database() throws Exception {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
    }

    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customers,operators,customer_id_document_intake CASCADE");
        long operator = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) VALUES ('合成担当','restart-copy-test','OPERATOR',true) RETURNING id", Long.class);
        actor = new CurrentActor(operator, "restart-copy-test", "合成担当", "OPERATOR", Set.of());
        company = jdbc.queryForObject("INSERT INTO customers(name,plate_no,address,phone,customer_kind) VALUES ('合成法人','6219','会社住所','03-0000-0000','CORPORATE') RETURNING id", Long.class);
        intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) VALUES ('FRONT','image/png',3,?,?,'COUNTER','FAILED',CURRENT_TIMESTAMP-interval '5 minutes') RETURNING id", Long.class, SHA, new byte[]{1,2,3});
        UUID device = UUID.randomUUID();
        session = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成受付','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成担当')", device,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-","")+"0".repeat(32));
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,intake_id,customer_id,created_at,updated_at,expires_at) VALUES (?,?,?,'合成担当','restart-tab','6219','PROFILE','IN_PROGRESS','{}',?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '1 hour')",session,device,operator,intake,company);
    }

    @Test void copyRetrySurvivesQueueLossAndRecoveryWithoutFillingCompanyMaster() {
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?,attached_at=CURRENT_TIMESTAMP WHERE id=?",company,intake);
        retryThenLoseOldQueue();

        IdDocumentOcrService restarted = reader(Runnable::run);
        restarted.recoverStalled();
        restarted.recoverStalled();

        assertThat(providerCalls).hasValue(1);
        assertDone("customer_id_document_intake", intake);
        assertCompanyUnchanged();
    }

    @Test void pendingCopyPolicyTravelsThroughRealContactAttachAndRestartRecovery() {
        retryThenLoseOldQueue();
        long contact = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,phone,created_at,updated_at) VALUES (?,'合成運転手','090-0000-0000',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id",Long.class,company);
        var intakeService = new CustomerIdDocumentIntakeService(jdbc,new CustomerIdDocumentAuditService(jdbc),reader(oldQueue::add));
        long document = tx.execute(s -> intakeService.attach(company,contact,intake,actor));
        assertThat(oldQueue).hasSize(1);
        oldQueue.clear(); // Deploy/restart loses the second, formal-document executor as well.
        var masterBefore = jdbc.queryForMap("SELECT name,address,phone,id_document_type,updated_at FROM customers WHERE id=?",company);

        IdDocumentOcrService restarted = reader(Runnable::run);
        restarted.recoverStalled();
        restarted.recoverStalled();

        assertThat(providerCalls).hasValue(2); // Both existing pending targets are completed once.
        assertDone("customer_id_document_intake",intake);
        assertDone("customer_id_documents",document);
        assertThat(jdbc.queryForMap("SELECT name,address,phone,id_document_type,updated_at FROM customers WHERE id=?",company)).isEqualTo(masterBefore);
        assertThat(jdbc.queryForObject("SELECT contact_id FROM customer_id_documents WHERE id=?",Long.class,document)).isEqualTo(contact);
    }

    @Test void ordinaryDocumentRecoveryStillFillsBlankMasterType() {
        jdbc.update("UPDATE customers SET customer_kind='INDIVIDUAL' WHERE id=?",company);
        long document = jdbc.queryForObject("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) VALUES (?,'FRONT','image/png',3,?,?,'COUNTER','PENDING',CURRENT_TIMESTAMP-interval '5 minutes') RETURNING id",Long.class,company,SHA,new byte[]{1,2,3});
        reader(oldQueue::add).scheduleAfterCommit(document);
        assertThat(oldQueue).hasSize(1);
        oldQueue.clear();

        reader(Runnable::run).recoverStalled();

        assertThat(providerCalls).hasValue(1);
        assertDone("customer_id_documents",document);
        assertThat(jdbc.queryForObject("SELECT id_document_type FROM customers WHERE id=?",String.class,company)).isEqualTo("運転免許証");
    }

    @Test void ordinaryIntakeAndNonJobOcrWordsDoNotAcquireCopyOnlyPolicy() {
        jdbc.update("UPDATE customers SET customer_kind='INDIVIDUAL' WHERE id=?",company);
        jdbc.update("UPDATE customer_id_document_intake SET ocr_status='PENDING',ocr_json='{\"purpose\":\"RECEIPT_COPY\",\"version\":1,\"sourceSha256\":\""+SHA+"\"}',attached_customer_id=?,attached_at=CURRENT_TIMESTAMP WHERE id=?",company,intake);
        jdbc.update("UPDATE counter_sessions SET submitted_json='{\"declared\":{\"_ocrJob\":{\"version\":1,\"purpose\":\"RECEIPT_COPY\"}}}' WHERE id=?",session);

        reader(Runnable::run).recoverStalled();

        assertThat(providerCalls).hasValue(1);
        assertDone("customer_id_document_intake",intake);
        assertThat(jdbc.queryForObject("SELECT id_document_type FROM customers WHERE id=?",String.class,company)).isEqualTo("運転免許証");
    }

    /**
     * 署名・伝票に結び付いた写しは run が入口で返すので、投げ直しても永久に PENDING のまま。
     * 本番では 1 枚が 5 分ごとに 2,646 回投げ直され（WARN の大半）、古い順 LIMIT の枠も塞いでいた。
     */
    @Test void signedCopiesNeverReadDoNotHoldTheSweepSlotsOrRepeat(CapturedOutput output) {
        UUID device = jdbc.queryForObject("SELECT device_id FROM counter_sessions WHERE id=?",UUID.class,session);
        long operator = jdbc.queryForObject("SELECT operator_id FROM counter_sessions WHERE id=?",Long.class,session);
        List<Long> signed = new ArrayList<>();
        for (int i = 0; i < IdDocumentOcrService.SWEEP_BATCH; i++) {
            long id = pendingCopy(60 + i);
            signed.add(id);
            jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,intake_id,signed_at,created_at,updated_at,expires_at) VALUES (?,?,?,'合成担当','signed-tab','6219','PROFILE','CANCELLED','{}',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '1 hour')",UUID.randomUUID(),device,operator,id);
        }
        long lost = pendingCopy(30); // 署名の無い本物の取り残し。署名済みより新しいので、枠が塞がると永久に拾われない

        IdDocumentOcrService restarted = reader(Runnable::run);
        for (int pass = 0; pass < 3; pass++) restarted.recoverStalled();

        assertThat(providerCalls).as("本物の取り残しだけ読む").hasValue(1);
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_document_intake WHERE id=?",String.class,lost)).isEqualTo("DONE");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE ocr_status='PENDING' AND id = ANY(?)",Long.class,(Object)signed.toArray(new Long[0])))
                .as("署名済みの行は書き換えない").isEqualTo(signed.size());
        assertThat(output.getOut().split("resubmitting a stalled reading",-1).length-1).as("投げ直しの WARN は本物の 1 回だけ").isEqualTo(1);
        assertThat(output.getOut().split("leaves a signed copy unread",-1).length-1).as("署名済みは 1 枚につき 1 回だけ言う").isEqualTo(signed.size());
    }

    /** 印刷前の申告修正は署名を取り消して受付を残す（voidForEdit）。もう守られない写しは次の掃除で読み直す。 */
    @Test void aSignatureVoidedAfterTheSweepNoticedItLetsTheCopyBeReadAgain() {
        UUID device = jdbc.queryForObject("SELECT device_id FROM counter_sessions WHERE id=?",UUID.class,session);
        long operator = jdbc.queryForObject("SELECT operator_id FROM counter_sessions WHERE id=?",Long.class,session);
        long id = pendingCopy(60);
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,intake_id,signed_at,created_at,updated_at,expires_at) VALUES (?,?,?,'合成担当','signed-tab','6219','PROFILE','CANCELLED','{}',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '1 hour')",UUID.randomUUID(),device,operator,id);

        IdDocumentOcrService restarted = reader(Runnable::run);
        restarted.recoverStalled();
        assertThat(providerCalls).as("署名がある間は読まない").hasValue(0);

        jdbc.update("UPDATE counter_sessions SET signed_at=NULL WHERE intake_id=?",id);
        restarted.recoverStalled();

        assertThat(providerCalls).as("署名を取り消したら読む").hasValue(1);
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_document_intake WHERE id=?",String.class,id)).isEqualTo("DONE");
    }

    private long pendingCopy(int minutesAgo) {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) VALUES ('FRONT','image/png',3,?,?,'COUNTER','PENDING',CURRENT_TIMESTAMP-make_interval(mins => ?)) RETURNING id", Long.class, SHA, new byte[]{1,2,3}, minutesAgo);
    }

    @Test void uprightRotationCannotEraseTheFrozenCopyOnlyPolicy() throws Exception {
        var image = new java.awt.image.BufferedImage(12,8,java.awt.image.BufferedImage.TYPE_INT_RGB);
        image.setRGB(2,3,0xffffff);
        var bytes = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(image,"png",bytes);
        jdbc.update("UPDATE customer_id_document_intake SET image_bytes=?,byte_size=?,attached_customer_id=?,attached_at=CURRENT_TIMESTAMP WHERE id=?",bytes.toByteArray(),bytes.size(),company,intake);
        rotation = 180;
        retryThenLoseOldQueue();

        reader(Runnable::run).recoverStalled();

        assertThat(providerCalls).hasValue(1);
        assertDone("customer_id_document_intake",intake);
        var imageAfter = jdbc.queryForMap("SELECT sha256,mime FROM customer_id_document_intake WHERE id=?",intake);
        assertThat(imageAfter.get("sha256")).isNotEqualTo(SHA);
        assertThat(imageAfter.get("mime")).isEqualTo("image/jpeg");
        assertCompanyUnchanged();
    }

    @Test void rotatedCopyCannotFallBackToFailedWhenAMetadataOnlyStatementFails() throws Exception {
        byte[] image = syntheticPng();
        jdbc.update("UPDATE customer_id_document_intake SET image_bytes=?,byte_size=?,attached_customer_id=?,attached_at=CURRENT_TIMESTAMP WHERE id=?",image,image.length,company,intake);
        rotation = 180;
        retryThenLoseOldQueue();

        reader(Runnable::run,metadataFailureJdbc()).recoverStalled();
        reader(Runnable::run).recoverStalled();

        assertThat(providerCalls).hasValue(1);
        assertDone("customer_id_document_intake",intake);
        assertRotatedMetadata("customer_id_document_intake",intake);
        assertThat(separateMetadataUpdates).hasValue(0);
        assertCompanyUnchanged();
    }

    @Test void ordinaryRotatedDocumentStillCompletesAndFillsMasterAtomically() throws Exception {
        jdbc.update("UPDATE customers SET customer_kind='INDIVIDUAL' WHERE id=?",company);
        byte[] image = syntheticPng();
        long document = jdbc.queryForObject("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) VALUES (?,'FRONT','image/png',?,?,?,'UPLOAD','PENDING',CURRENT_TIMESTAMP-interval '5 minutes') RETURNING id",Long.class,company,image.length,SHA,image);
        rotation = 180;

        reader(Runnable::run,metadataFailureJdbc()).recoverStalled();

        assertDone("customer_id_documents",document);
        assertRotatedMetadata("customer_id_documents",document);
        assertThat(separateMetadataUpdates).hasValue(0);
        assertThat(jdbc.queryForObject("SELECT id_document_type FROM customers WHERE id=?",String.class,company)).isEqualTo("運転免許証");
    }

    private JdbcTemplate metadataFailureJdbc() {
        return new JdbcTemplate(jdbc.getDataSource()) {
            @Override public int update(String sql,Object... args) {
                if(sql.contains(" SET mime = 'image/jpeg', byte_size")) {
                    separateMetadataUpdates.incrementAndGet();
                    throw new org.springframework.dao.DataAccessResourceFailureException("synthetic post-DONE metadata failure");
                }
                return super.update(sql,args);
            }
        };
    }

    private byte[] syntheticPng() throws Exception {
        var image = new java.awt.image.BufferedImage(12,8,java.awt.image.BufferedImage.TYPE_INT_RGB);
        image.setRGB(2,3,0xffffff);
        var bytes = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(image,"png",bytes);
        return bytes.toByteArray();
    }

    private void assertRotatedMetadata(String table,long id) {
        var row = jdbc.queryForMap("SELECT sha256,mime,byte_size,image_bytes FROM "+table+" WHERE id=?",id);
        byte[] bytes = (byte[]) row.get("image_bytes");
        assertThat(row.get("mime")).isEqualTo("image/jpeg");
        assertThat(row.get("sha256")).isEqualTo(IdDocumentOcrService.sha256Of(bytes)).isNotEqualTo(SHA);
        assertThat(((Number)row.get("byte_size")).intValue()).isEqualTo(bytes.length);
    }

    @Test void failureKeepsCopyIntentAndAnExplicitRetryCanRecoverAgain() {
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?,attached_at=CURRENT_TIMESTAMP WHERE id=?",company,intake);
        retryThenLoseOldQueue();
        providerFails = true;
        reader(Runnable::run).recoverStalled();
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_document_intake WHERE id=?",String.class,intake)).isEqualTo("FAILED");
        var viewer = new CounterIntakeOcrViewService(jdbc,new CustomerIdDocumentAuditService(jdbc),reader(oldQueue::add));
        var failed = tx.execute(s -> viewer.read(intake,session,SHA,actor));
        assertThat(failed.fields().isEmpty()).isTrue();
        assertThat(failed.error()).isNotBlank();
        assertThat(jdbc.queryForObject("SELECT ocr_json FROM customer_id_document_intake WHERE id=?",String.class,intake)).contains("RECEIPT_COPY");
        retryThenLoseOldQueue();
        providerFails = false;

        reader(Runnable::run).recoverStalled();

        assertThat(providerCalls).hasValue(2);
        assertDone("customer_id_document_intake",intake);
        assertCompanyUnchanged();
    }

    @Test void newUploadClearsOldCopyIntentAndAllowsNormalNewSourceRecovery() {
        jdbc.update("UPDATE customers SET customer_kind='INDIVIDUAL' WHERE id=?",company);
        retryThenLoseOldQueue();
        var audit = new CustomerIdDocumentAuditService(jdbc);
        var ocr = reader(oldQueue::add);
        long document = tx.execute(s -> new CustomerIdDocumentIntakeService(jdbc,audit,ocr).attach(company,null,intake,actor));
        oldQueue.clear();
        byte[] newImage = new byte[]{7,8,9};
        // This save path does not call CustomerService; it uses the actual JDBC/audit/OCR services.
        var documents = new CustomerIdDocumentService(jdbc,audit,ocr,null);
        long replaced = tx.execute(s -> documents.save(company,"FRONT","image/png",Base64.getEncoder().encodeToString(newImage),null,"UPLOAD",actor,null));
        assertThat(replaced).isEqualTo(document);
        assertThat(jdbc.queryForObject("SELECT ocr_json FROM customer_id_documents WHERE id=?",String.class,document)).isNull();
        oldQueue.clear();

        reader(Runnable::run).recoverStalled();

        assertThat(providerCalls).hasValue(2);
        assertDone("customer_id_documents",document);
        assertThat(jdbc.queryForObject("SELECT sha256 FROM customer_id_documents WHERE id=?",String.class,document)).isEqualTo(IdDocumentOcrService.sha256Of(newImage));
        assertThat(jdbc.queryForObject("SELECT id_document_type FROM customers WHERE id=?",String.class,company)).isEqualTo("運転免許証");
    }

    private void retryThenLoseOldQueue() {
        var viewer = new CounterIntakeOcrViewService(jdbc,new CustomerIdDocumentAuditService(jdbc),reader(oldQueue::add));
        var pending = tx.execute(s -> viewer.retry(intake,session,SHA,actor));
        assertThat(pending.ocrStatus()).isEqualTo("PENDING");
        assertThat(pending.fields().isEmpty()).isTrue();
        assertThat(oldQueue).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT ocr_json FROM customer_id_document_intake WHERE id=?",String.class,intake))
            .contains("\"version\":1","\"purpose\":\"RECEIPT_COPY\"","\"sourceSha256\":\""+SHA+"\"");
        oldQueue.clear(); // A new service gets a new inFlight set and none of the old lambdas.
    }

    private IdDocumentOcrService reader(Executor executor) {
        return reader(executor,jdbc);
    }

    private IdDocumentOcrService reader(Executor executor,JdbcTemplate database) {
        IdDocumentOcrClient provider = new IdDocumentOcrClient() {
            @Override public boolean isConfigured() {return true;}
            @Override public String providerId() {return "synthetic-no-paid-call";}
            @Override public Optional<OcrFields> extract(byte[] bytes,String mime) {
                providerCalls.incrementAndGet();
                return providerFails ? Optional.empty() : Optional.of(new OcrFields("合成運転手","本人住所","1970-01-01","123456789012","2030-01-01","運転免許証",true,null,null,null,null,rotation));
            }
        };
        return new IdDocumentOcrService(database,provider,executor,true,1568,20_000_000,true);
    }

    private void assertDone(String table,long id) {
        var row = jdbc.queryForMap("SELECT ocr_status,ocr_json,id_name FROM "+table+" WHERE id=?",id);
        assertThat(row.get("ocr_status")).isEqualTo("DONE");
        assertThat(row.get("ocr_json").toString()).contains("合成運転手").doesNotContain("RECEIPT_COPY");
        assertThat(row.get("id_name")).isEqualTo("合成運転手");
    }

    private void assertCompanyUnchanged() {
        var row = jdbc.queryForMap("SELECT name,address,phone,id_document_type FROM customers WHERE id=?",company);
        assertThat(row.get("name")).isEqualTo("合成法人");
        assertThat(row.get("address")).isEqualTo("会社住所");
        assertThat(row.get("phone")).isEqualTo("03-0000-0000");
        assertThat(row.get("id_document_type")).isNull();
    }
}
