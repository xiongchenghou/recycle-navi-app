package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.CounterIdentityMatch;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.time.LocalDate;
import java.util.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** Synthetic PG15: OCR completed after handover must still recognize the next visit. */
@Testcontainers(disabledWithoutDocker = true)
class CounterLateOcrIdentityIntegrationTest {
    @Container static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("late_ocr_identity_test").withUsername("test").withPassword("test");
    private static JdbcTemplate jdbc;
    private final List<Runnable> queued = new ArrayList<>();
    private IdDocumentOcrClient client;
    private IdDocumentOcrService ocr;
    private CustomerIdDocumentIntakeService intake;
    private long customerId, intakeId;
    @BeforeAll static void migrate() {
        var source = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }
    @BeforeEach void prepare() throws Exception {
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM customer_contacts");
        jdbc.update("DELETE FROM customers");
        customerId = jdbc.queryForObject("INSERT INTO customers (name,plate_no,customer_kind,phone,occupation) VALUES ('架空 太郎','8888','INDIVIDUAL','090-0000-0000','会社員') RETURNING id", Long.class);
        var png = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(8, 8, BufferedImage.TYPE_INT_RGB), "png", png);
        intakeId = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no,side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) VALUES ('8888','FRONT','image/png',?, ?,?,'COUNTER','PENDING',now()) RETURNING id", Long.class, png.size(), "a".repeat(64), png.toByteArray());
        client = mock(IdDocumentOcrClient.class);
        when(client.isConfigured()).thenReturn(true);
        when(client.extractOriented(any(), any())).thenReturn(Optional.of(fields("架空 太郎", "架空県架空市1-2", "1970-01-01")));
        ocr = new IdDocumentOcrService(jdbc, client, queued::add, true, 1568, 20_000_000, false);
        intake = new CustomerIdDocumentIntakeService(jdbc, mock(CustomerIdDocumentAuditService.class), ocr);
    }
    private static IdDocumentOcrClient.OcrFields fields(String name, String address, String birth) {
        return new IdDocumentOcrClient.OcrFields(name,address,birth,"123456789012","2030-01-01","運転免許証",true,null,null,null,null);
    }
    private CounterDocumentMatch.Probe nextScan() {
        return CounterDocumentMatch.Probe.fromReads(null,"架空 太郎",LocalDate.of(1970,1,1),"架空県架空市1-2","123456789012","運転免許証");
    }
    /** 証件の住所が「未定（届出後裏面に記載）」なら、前から在る住所を残す。読めた住所は今までどおり上書きする */
    @ParameterizedTest @ValueSource(booleans = {false, true})
    void anUndeterminedAddressReadDoesNotReplaceAKnownAddress(boolean undetermined) {
        when(client.extractOriented(any(), any())).thenReturn(Optional.of(
                fields("架空 太郎", undetermined ? "未定(届出後裏面に記載)" : "架空県架空市1-2", "1970-01-01")));
        long documentId = intake.attach(customerId, null, intakeId, null);
        jdbc.update("UPDATE customer_id_documents SET id_address = '架空県旧市9-9' WHERE id = ?", documentId);
        queued.removeFirst().run();
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_documents WHERE id = ?", String.class, documentId)).isEqualTo("DONE");
        assertThat(jdbc.queryForObject("SELECT id_address FROM customer_id_documents WHERE id = ?", String.class, documentId))
                .isEqualTo(undetermined ? "架空県旧市9-9" : "架空県架空市1-2");
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void pendingHandoverThenOcrAllowsTheNextVisitToResolveAndPrefill(boolean corporate) {
        Long contactId = null;
        if (corporate) {
            jdbc.update("UPDATE customers SET customer_kind='CORPORATE', name='架空商事株式会社' WHERE id=?",customerId);
            contactId = jdbc.queryForObject("INSERT INTO customer_contacts (customer_id,name,phone,created_at,updated_at) VALUES (?,'架空 太郎','090-1111-1111',now(),now()) RETURNING id",Long.class,customerId);
        }
        var masterBefore = jdbc.queryForMap("SELECT name,phone,occupation FROM customers WHERE id=?",customerId);
        long documentId = intake.attach(customerId,contactId,intakeId,null);
        assertThat(jdbc.queryForObject("SELECT id_birth_date FROM customer_id_documents WHERE id=?",LocalDate.class,documentId)).isNull();
        assertThat(queued).hasSize(1);
        queued.removeFirst().run();
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_documents WHERE id=?",String.class,documentId)).isEqualTo("DONE");
        var identity = new CounterIdentityService(jdbc);
        assertThat(identity.resolveDocument(nextScan(),contactId,corporate).outcome()).isEqualTo(CounterIdentityMatch.Outcome.ONE);
        var profile = identity.returningProfile(nextScan(),null,contactId,corporate).orElseThrow();
        assertThat(profile.customerId()).isEqualTo(customerId);
        assertThat(profile.phone()).isEqualTo(corporate ? "090-1111-1111" : "090-0000-0000");
        assertThat(profile.occupation()).isEqualTo(corporate ? null : "会社員");
        assertThat(jdbc.queryForMap("SELECT name,phone,occupation FROM customers WHERE id=?",customerId)).isEqualTo(masterBefore);
    }
    @Test void intakeOcrBeforeHandoverUsesTheSameColumns() {
        ocr.run(IdDocumentOcrService.Target.INTAKE,intakeId);
        assertThat(jdbc.queryForObject("SELECT id_birth_date FROM customer_id_document_intake WHERE id=?",LocalDate.class,intakeId)).isEqualTo(LocalDate.of(1970,1,1));
        long documentId = intake.attach(customerId,null,intakeId,null);
        assertThat(queued).isEmpty();
        assertThat(jdbc.queryForObject("SELECT id_name FROM customer_id_documents WHERE id=?",String.class,documentId)).isEqualTo("架空 太郎");
        assertThat(new CounterIdentityService(jdbc).resolveDocument(nextScan(),null,false).outcome()).isEqualTo(CounterIdentityMatch.Outcome.ONE);
    }
    @Test void aReviewCompletedWhileOcrRunsKeepsItsIdentityFields() {
        long id = intake.attach(customerId,null,intakeId,null);
        when(client.extractOriented(any(),any())).thenAnswer(inv -> {
            jdbc.update("UPDATE customer_id_documents SET id_name='確認済氏名',id_address='確認済住所',id_birth_date=DATE '1981-02-03',ocr_reviewed_at=now() WHERE id=?",id);
            return Optional.of(fields("架空 太郎","架空県架空市1-2","1970-01-01"));
        });
        queued.removeFirst().run();
        var row=jdbc.queryForMap("SELECT id_name,id_address,id_birth_date FROM customer_id_documents WHERE id=?",id);
        assertThat(row.get("id_name")).isEqualTo("確認済氏名");
        assertThat(row.get("id_address")).isEqualTo("確認済住所");
        assertThat(row.get("id_birth_date")).isEqualTo(java.sql.Date.valueOf("1981-02-03"));
    }
    @Test void unreadFieldsDoNotEraseExistingIdentity() {
        long id=intake.attach(customerId,null,intakeId,null);
        jdbc.update("UPDATE customer_id_documents SET id_name='架空 太郎',id_address='架空県架空市1-2',id_birth_date=DATE '1970-01-01' WHERE id=?",id);
        when(client.extractOriented(any(),any())).thenReturn(Optional.of(fields("  ",null,"invalid-date")));
        queued.removeFirst().run();
        assertThat(new CounterIdentityService(jdbc).returningProfile(nextScan(),null,null,false)).isPresent();
        assertThat(jdbc.queryForObject("SELECT id_name FROM customer_id_documents WHERE id=?",String.class,id)).isEqualTo("架空 太郎");
    }
    @Test void anOldOcrResponseCannotPopulateTheReplacementImage() {
        long id=intake.attach(customerId,null,intakeId,null);
        when(client.extractOriented(any(),any())).thenAnswer(inv -> {
            jdbc.update("UPDATE customer_id_documents SET sha256=?,ocr_status='PENDING' WHERE id=?","b".repeat(64),id);
            return Optional.of(fields("架空 太郎","架空県架空市1-2","1970-01-01"));
        });
        queued.removeFirst().run();
        var row=jdbc.queryForMap("SELECT ocr_status,id_name,id_address,id_birth_date FROM customer_id_documents WHERE id=?",id);
        assertThat(row.get("ocr_status")).isEqualTo("PENDING");
        assertThat(row.get("id_name")).isNull(); assertThat(row.get("id_address")).isNull(); assertThat(row.get("id_birth_date")).isNull();
    }
}
