package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.IdDocumentOcrService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 テストの受付で預かった写しが、<b>本物の客の本物の写しを上書きしない</b>ことを実 DB で確かめる（2026-10-16）。
 *
 * <p>紐付けは顧客×面で {@code ON CONFLICT DO UPDATE} する（同じ人の撮り直しは置き換える）。
 * V123 以来、テストの預かりもこの道を通り、上書きした行の {@code is_test} を写し側に合わせていた ——
 * テストの受付で本物の客を手選びすると、その客の法定の写し（画像・証件番号・期限）が
 * 模擬スキャンの絵に<b>置き換わって消えていた</b>。上書きは ON CONFLICT の中なので、実際に衝突させないと判らない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("テストの預かりは本物の写しを上書きしない（実 DB）")
class TestIntakeKeepsRealCopyIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("intake_keep_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CustomerIdDocumentIntakeService intake;
    private long customerId;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void setup() {
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM customers");
        LocalDateTime now = LocalDateTime.now();
        customerId = jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, created_at, updated_at) "
                        + "VALUES ('東京','7777','架空',?,?) RETURNING id", Long.class, now, now);
        intake = new CustomerIdDocumentIntakeService(jdbc,
                Mockito.mock(CustomerIdDocumentAuditService.class),
                Mockito.mock(IdDocumentOcrService.class));
    }

    private long intakeOf(String sha, boolean test) {
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, "
                        + " image_bytes, source, ocr_status, ocr_json, doc_no, created_at, is_test) "
                        + "VALUES ('7777','FRONT','image/jpeg',3,?,decode('000102','hex'),"
                        + " 'COUNTER','DONE','{\"isReadable\":true}', ?, ?, ?) RETURNING id",
                Long.class, sha, "DOC-" + sha, LocalDateTime.now(), test);
    }

    private Map<String, Object> front() {
        var rows = jdbc.queryForList("SELECT id, trim(sha256) AS sha256, trim(doc_no) AS doc_no, is_test FROM customer_id_documents "  // sha256 は CHAR(64)
                + "WHERE customer_id = ? AND side = 'FRONT' AND contact_id IS NULL", customerId);
        assertThat(rows).hasSize(1);
        return rows.getFirst();
    }

    private static CurrentActor actor() {
        return new CurrentActor(1L, "op", "受付 花子", null, Set.of());
    }

    @Test
    @DisplayName("🔴 本物の写しが在る客へテストの預かりを付けても、本物の写しはそのまま残る")
    void aTestIntakeDoesNotReplaceARealCopy() {
        long real = intake.attach(customerId, null, intakeOf("real-1", false), actor());
        long fake = intakeOf("fake-1", true);

        long returned = intake.attach(customerId, null, fake, actor());

        Map<String, Object> doc = front();
        assertThat(doc.get("sha256")).isEqualTo("real-1");
        assertThat(doc.get("doc_no")).isEqualTo("DOC-real-1");
        assertThat(doc.get("is_test")).isEqualTo(false);
        assertThat(returned).as("呼び手には残した本物の写しを返す").isEqualTo(real);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",
                Long.class, fake)).as("預かりの側は紐付け済みになる（受付は先へ進める）").isEqualTo(customerId);
    }

    @Test
    @DisplayName("陽性対照: 本物の撮り直しは今までどおり置き換える")
    void aRealRescanStillReplaces() {
        intake.attach(customerId, null, intakeOf("real-1", false), actor());
        intake.attach(customerId, null, intakeOf("real-2", false), actor());

        assertThat(front().get("sha256")).isEqualTo("real-2");
    }

    @Test
    @DisplayName("写しの無い客へのテストの預かりは今までどおり書き、印を付ける")
    void aTestIntakeOnAnEmptyCustomerIsWrittenAndMarked() {
        intake.attach(customerId, null, intakeOf("fake-1", true), actor());

        assertThat(front().get("sha256")).isEqualTo("fake-1");
        assertThat(front().get("is_test")).isEqualTo(true);
    }

    @Test
    @DisplayName("テストの写しの上にテストの預かりは置き換えてよい")
    void aTestIntakeReplacesATestCopy() {
        intake.attach(customerId, null, intakeOf("fake-1", true), actor());
        intake.attach(customerId, null, intakeOf("fake-2", true), actor());

        assertThat(front().get("sha256")).isEqualTo("fake-2");
        assertThat(front().get("is_test")).isEqualTo(true);
    }
}
