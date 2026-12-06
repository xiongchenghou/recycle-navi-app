package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.IdDocumentOcrService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.util.Base64;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * 🔴 画面からの写しの保存（{@code PUT /customers/{id}/id-document/{side}}）が、V109 以降の
 * <b>部分索引</b>に対して動くか（実 DB）。
 *
 * <p>V109 は {@code UNIQUE (customer_id, side)} を落とし、個人の行（{@code contact_id IS NULL}）と
 * 担当者の行で<b>部分索引 2 本</b>に割った。{@code CustomerIdDocumentIntakeService} は衝突の宛先を
 * {@code WHERE contact_id IS NULL} 付きに直したが、{@code CustomerIdDocumentService.save} は
 * {@code ON CONFLICT (customer_id, side)} のままで、PostgreSQL は
 * 「there is no unique or exclusion constraint matching the ON CONFLICT specification」で<b>毎回 500</b>
 * を返していた（2026-09-26 本地の隔離库で再現。顧客詳細の「登録する」→ファイル選択の経路）。</p>
 *
 * <p>SQL を文字列で比べる試験（{@code CustomerIdDocumentSqlScopeTest}）では原理的に捕まらない ——
 * 索引との突き合わせは実 DB でしか起きない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("写しの保存は V109 の部分索引で上書きできる（実 DB）")
class CustomerIdDocumentSaveUpsertIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("id_doc_upsert_test").withUsername("test").withPassword("test");

    private static final CurrentActor ACTOR = new CurrentActor(1L, "kakuu", "架空 操作員", "OPERATOR", Set.of());
    private static final String FIRST = Base64.getEncoder().encodeToString(new byte[]{1, 2, 3});
    private static final String SECOND = Base64.getEncoder().encodeToString(new byte[]{4, 5, 6, 7});

    private static JdbcTemplate jdbc;
    private CustomerIdDocumentService service;
    private long customerId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM customer_id_document_audit");
        jdbc.update("DELETE FROM customer_id_documents");
        customerId = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('架空 上書き客') RETURNING id", Long.class);
        service = new CustomerIdDocumentService(jdbc, new CustomerIdDocumentAuditService(jdbc),
                mock(IdDocumentOcrService.class), mock(CustomerService.class));
    }

    @Test
    @DisplayName("🔴 初回の保存が通る（以前は索引と合わず 500）")
    void firstSaveInserts() {
        long id = service.save(customerId, "FRONT", "image/png", FIRST, "運転免許証", "UPLOAD", ACTOR, null);

        assertThat(id).isPositive();
        assertThat(personalRows("FRONT")).isEqualTo(1);
    }

    @Test
    @DisplayName("同じ面を撮り直すと同じ行を上書きする（行は増えない・前の人の読み取りは捨てる）")
    void secondSaveOverwritesTheSameRow() {
        long first = service.save(customerId, "FRONT", "image/png", FIRST, null, "UPLOAD", ACTOR, null);
        jdbc.update("UPDATE customer_id_documents SET id_name = '前の人' WHERE id = ?", first);

        long second = service.save(customerId, "FRONT", "image/png", SECOND, null, "UPLOAD", ACTOR, null);

        assertThat(second).isEqualTo(first);
        assertThat(personalRows("FRONT")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT byte_size FROM customer_id_documents WHERE id = ?",
                Integer.class, first)).isEqualTo(4);
        assertThat(jdbc.queryForObject("SELECT id_name FROM customer_id_documents WHERE id = ?",
                String.class, first)).isNull();
    }

    @Test
    @DisplayName("担当者の写し（contact_id 付き）は個人の保存で触らない")
    void contactRowIsNotTouched() {
        long contactId = jdbc.queryForObject(
                "INSERT INTO customer_contacts(customer_id, name, created_at, updated_at) VALUES (?, '架空 担当', now(), now()) RETURNING id",
                Long.class, customerId);
        jdbc.update("INSERT INTO customer_id_documents "
                        + "(customer_id, contact_id, side, mime, byte_size, sha256, image_bytes, source, created_at) "
                        + "VALUES (?, ?, 'FRONT', 'image/png', 1, repeat('9', 64), ?, 'UPLOAD', now())",
                customerId, contactId, new byte[]{9});

        service.save(customerId, "FRONT", "image/png", FIRST, null, "UPLOAD", ACTOR, null);

        assertThat(personalRows("FRONT")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT byte_size FROM customer_id_documents WHERE contact_id = ?",
                Integer.class, contactId)).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 新しい画像を保存したら前画像の审核は失効し、新 OCR の氏名住所を書ける")
    void replacingPersonalImageInvalidatesPreviousMaterialReview() {
        long first=service.save(customerId,"FRONT","image/png",FIRST,null,"UPLOAD",ACTOR,null);
        jdbc.update("UPDATE customer_id_documents SET ocr_status='DONE',ocr_json=?,ocr_extracted_at=now()-interval '2 days',"
                +"ocr_reviewed_at=now()-interval '1 day',ocr_reviewed_by='合成前审核',id_name='合成旧名',id_address='合成旧住所' WHERE id=?",
                "{\"name\":\"合成旧名\",\"address\":\"合成旧住所\"}",first);
        service.save(customerId,"FRONT","image/png",SECOND,null,"UPLOAD",ACTOR,null);
        var stored=jdbc.queryForMap("SELECT ocr_reviewed_at,ocr_reviewed_by,ocr_status,id_name,id_address FROM customer_id_documents WHERE id=?",first);
        assertThat(stored.get("ocr_reviewed_at")).as("review belongs to the previous image").isNull();
        assertThat(stored.get("ocr_reviewed_by")).isNull();
        assertThat(stored.get("ocr_status")).isEqualTo("PENDING");
        assertThat(stored.get("id_name")).isNull();
        assertThat(stored.get("id_address")).isNull();
    }

    private int personalRows(String side) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_documents "
                + "WHERE customer_id = ? AND side = ? AND contact_id IS NULL", Integer.class, customerId, side);
    }
}
