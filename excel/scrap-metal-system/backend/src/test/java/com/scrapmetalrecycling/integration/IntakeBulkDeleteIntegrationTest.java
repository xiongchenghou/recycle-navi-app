package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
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
import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 預かりのまとめ削除（大王の指摘 2026-09-19「为什么不能批量操作呢」）。実 PostgreSQL。
 *
 * <h2>🔴 この試験が守っているのは「速さ」ではなく「事故の形」</h2>
 *
 * <p>2026-09-19、本番で 27 件をまとめて消したとき、<b>本物のお客様 1 件</b>が紛れていた。
 * 消えた行は `customer_id_documents` にも `customers` にも当日の伝票にも痕跡が無く、
 * 監査の detail は「預かりを削除」の 6 文字だけだったので、<b>何を消したのか答えられなかった</b>
 * （RDS の時点復旧まで行った）。</p>
 *
 * <p>だから見るのは 3 つ: ①まとめて消せること ②<b>消した中身が監査に残ること</b>
 * ③紐付け済みは<b>飛ばして残りを消し切る</b>こと（途中で止めると人が選び直す羽目になる）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("預かりのまとめ削除（実 DB）")
class IntakeBulkDeleteIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("bulk_test").withUsername("t").withPassword("t");

    private static JdbcTemplate jdbc;
    private CustomerIdDocumentIntakeService service;
    private long customerId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setup() {
        jdbc.update("DELETE FROM customer_id_document_audit");
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM customers");
        LocalDateTime now = LocalDateTime.now();
        customerId = jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, created_at, updated_at) "
                        + "VALUES ('横浜','1','架空',?,?) RETURNING id", Long.class, now, now);
        service = new CustomerIdDocumentIntakeService(jdbc,
                new CustomerIdDocumentAuditService(jdbc), null);
    }

    private long intake(String name, String plate, Long attachedTo) {
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake "
                        + "(plate_no, side, mime, byte_size, sha256, image_bytes, source, ocr_status, "
                        + " ocr_json, attached_customer_id, attached_at, created_at) "
                        + "VALUES (?, 'FRONT', 'image/jpeg', 3, ?, ?, 'COUNTER', 'DONE', "
                        + " CAST(? AS text), ?, ?, ?) RETURNING id",
                Long.class, plate, "sha-" + name, new byte[] { 1, 2, 3 },
                "{\"name\":\"" + name + "\"}", attachedTo,
                // ⚠️ ck_cid_intake_attached_pair: 顧客と時刻は<b>必ず対</b>
                attachedTo == null ? null : LocalDateTime.now(), LocalDateTime.now());
    }

    private CurrentActor admin() {
        return new CurrentActor(1L, "admin", "大王", "ADMIN", Set.of());
    }

    @Test
    @DisplayName("まとめて消せる")
    void deletesAll() {
        long a = intake("試験 太郎", "8888", null);
        long b = intake("試験太 郎", "8888", null);

        var result = service.deleteAll(List.of(a, b), admin());

        assertThat(result.deleted()).containsExactlyInAnyOrder(a, b);
        assertThat(result.skipped()).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake", Long.class))
                .isEqualTo(0L);
    }

    @Test
    @DisplayName("🔴 消した中身が監査に残る（誰の写しだったか、後から答えられる）")
    void auditKeepsWhatWasDeleted() {
        long id = intake("鏡 邦章", "1234", null);

        service.deleteAll(List.of(id), admin());

        String detail = jdbc.queryForObject(
                "SELECT detail FROM customer_id_document_audit WHERE action = 'INTAKE_DELETE'",
                String.class);
        assertThat(detail).contains("鏡 邦章").contains("1234");
    }

    @Test
    @DisplayName("紐付け済みは飛ばし、残りは消し切る（途中で止めない）")
    void skipsAttachedAndFinishesTheRest() {
        long attached = intake("既に渡した人", "77", customerId);
        long free1 = intake("試験 太郎", "8888", null);
        long free2 = intake("試験太郎", "8888", null);

        var result = service.deleteAll(List.of(free1, attached, free2), admin());

        assertThat(result.deleted()).containsExactlyInAnyOrder(free1, free2);
        assertThat(result.skipped()).singleElement().satisfies(s -> {
            assertThat(s.intakeId()).isEqualTo(attached);
            assertThat(s.reason()).isEqualTo("INTAKE_ALREADY_ATTACHED");
        });
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake", Long.class))
                .isEqualTo(1L);
    }

    @Test
    @DisplayName("空の一覧でも落ちない")
    void emptyIsFine() {
        assertThat(service.deleteAll(List.of(), admin()).deleted()).isEmpty();
        assertThat(service.deleteAll(null, admin()).skipped()).isEmpty();
    }
}
