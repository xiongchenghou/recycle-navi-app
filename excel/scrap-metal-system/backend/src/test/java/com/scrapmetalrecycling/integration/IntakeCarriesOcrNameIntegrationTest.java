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
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 読めた氏名・生年月日が、預かりから控えへ<b>実際に運ばれる</b>ことを実 DB で確かめる（便1）。
 *
 * <h2>なぜ実 DB でなければ意味が無いか</h2>
 *
 * <p>この便で直したのは <b>INSERT の列と ON CONFLICT の SET</b>。
 * 文字列を比べるだけの口径ガードは、列を足し忘れても通ってしまう
 * （そもそも 2026-09-20 まで <b>3 列が運ばれていなかったのに、既存のテストは全部緑だった</b>）。
 * 部分索引 2 本に割れた {@code ON CONFLICT} も、実際に衝突させないと形が合っているか判らない。</p>
 *
 * <h2>実測（2026-09-20・本番）</h2>
 *
 * <p>預かり 6 件すべてに {@code ocr_json} と {@code expires_on} が入っているのに、
 * {@code id_name} と {@code id_birth_date} は <b>0 件</b>だった。
 * OCR は読めていて、運ぶ所だけが抜けていた。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("読めた氏名が控えへ運ばれる（便1・実 DB）")
class IntakeCarriesOcrNameIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("intake_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CustomerIdDocumentIntakeService intake;
    private long customerId;

    private static final String OCR_JSON =
            "{\"name\":\"駒場 誠\",\"address\":\"神奈川県相模原市南区麻溝台 5-6-7\","
                    + "\"birthDate\":\"1978-04-02\",\"docType\":\"運転免許証\",\"isReadable\":true}";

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
                        + "VALUES ('東京','8888','駒場',?,?) RETURNING id", Long.class, now, now);

        intake = new CustomerIdDocumentIntakeService(jdbc,
                Mockito.mock(CustomerIdDocumentAuditService.class),
                Mockito.mock(IdDocumentOcrService.class));
    }

    private long intakeWith(String ocrJson) {
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, "
                        + " image_bytes, source, ocr_status, ocr_json, created_at) "
                        + "VALUES ('8888','FRONT','image/jpeg',3,?,decode('000102','hex'),"
                        + " 'COUNTER','DONE', ?, ?) RETURNING id",
                Long.class, "sha" + System.nanoTime(), ocrJson, LocalDateTime.now());
    }

    private Map<String, Object> document() {
        return jdbc.queryForList(
                "SELECT id_name, id_address, id_birth_date FROM customer_id_documents "
                        + "WHERE customer_id = ? AND side = 'FRONT'", customerId).get(0);
    }

    private static CurrentActor actor() {
        return new CurrentActor(1L, "op", "受付 花子", null, Set.of());
    }

    @Test
    @DisplayName("🔴 ocr_json の氏名・住所・生年月日が控えの列に入る（ここが 2026-09-20 まで抜けていた）")
    void carriesName() {
        intake.attach(customerId, null, intakeWith(OCR_JSON), actor());

        Map<String, Object> doc = document();
        assertThat(doc.get("id_name")).isEqualTo("駒場 誠");
        assertThat(doc.get("id_address")).isEqualTo("神奈川県相模原市南区麻溝台 5-6-7");
        assertThat(((java.sql.Date) doc.get("id_birth_date")).toLocalDate())
                .isEqualTo(LocalDate.of(1978, 4, 2));
    }

    @Test
    @DisplayName("読めなかった回は空のまま（推測で埋めない）")
    void unreadableStaysNull() {
        intake.attach(customerId, null, intakeWith("{\"isReadable\":false}"), actor());

        Map<String, Object> doc = document();
        assertThat(doc.get("id_name")).isNull();
        assertThat(doc.get("id_birth_date")).isNull();
    }

    @Test
    @DisplayName("ocr_json が無くても紐付けは成立する（写しが移らないより空欄のほうがまし）")
    void noOcrJsonStillAttaches() {
        long id = intake.attach(customerId, null, intakeWith(null), actor());

        assertThat(id).isPositive();
        assertThat(document().get("id_name")).isNull();
    }

    @Test
    @DisplayName("🔴 二度目に読めなかったとき、前に読めていた字を消さない")
    void secondAttachKeepsEarlierName() {
        intake.attach(customerId, null, intakeWith(OCR_JSON), actor());
        assertThat(document().get("id_name")).isEqualTo("駒場 誠");

        // 撮り直したが今度は読めなかった（同じ customer_id + side なので ON CONFLICT を通る）
        intake.attach(customerId, null, intakeWith("{\"isReadable\":false}"), actor());

        assertThat(document().get("id_name"))
                .as("COALESCE(EXCLUDED.id_name, 旧値) が効いていないと、読めた記録が消える")
                .isEqualTo("駒場 誠");
    }

    @Test
    @DisplayName("証明書を替えた回は新しい字で上書きする（doc_no・expires_on と同じ向き）")
    void secondAttachOverwritesWithNewName() {
        intake.attach(customerId, null, intakeWith(OCR_JSON), actor());
        intake.attach(customerId, null,
                intakeWith("{\"name\":\"駒場 誠一\",\"birthDate\":\"1978-04-02\"}"), actor());

        assertThat(document().get("id_name")).isEqualTo("駒場 誠一");
    }

    @Test
    @DisplayName("🔴 住所が「未定（届出後裏面に記載）」の証件を読み直しても、前に読めていた住所を消さない。住所が読めた回は上書きする")
    void anUndeterminedAddressDoesNotReplaceAKnownOne() {
        String undetermined = "{\"name\":\"駒場 誠\",\"address\":\"未定(届出後裏面に記載)\"}";
        intake.attach(customerId, null, intakeWith(undetermined), actor());
        assertThat(document().get("id_address")).as("他に無ければ読めた字のまま残す").isEqualTo("未定(届出後裏面に記載)");

        intake.attach(customerId, null, intakeWith(OCR_JSON), actor());
        assertThat(document().get("id_address")).isEqualTo("神奈川県相模原市南区麻溝台 5-6-7");

        intake.attach(customerId, null, intakeWith(undetermined), actor());
        assertThat(document().get("id_address")).isEqualTo("神奈川県相模原市南区麻溝台 5-6-7");
    }

    @Test
    @DisplayName("預かりの段階で人が確かめた値が在れば、そちらを優先する")
    void intakeColumnWins() {
        long id = intakeWith(OCR_JSON);
        jdbc.update("UPDATE customer_id_document_intake SET id_name = '駒場 まこと' WHERE id = ?", id);

        intake.attach(customerId, null, id, actor());

        assertThat(document().get("id_name")).isEqualTo("駒場 まこと");
        assertThat(document().get("id_address"))
                .as("確かめられていない欄は OCR の値のまま")
                .isEqualTo("神奈川県相模原市南区麻溝台 5-6-7");
    }
}
