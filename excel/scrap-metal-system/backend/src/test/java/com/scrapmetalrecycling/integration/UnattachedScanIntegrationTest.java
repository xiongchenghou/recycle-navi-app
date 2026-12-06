package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException;
import com.scrapmetalrecycling.service.UnattachedScanService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.HexFormat;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 扫过证件却没挂到客户名下的受付（大王 2026-10-12 問答卡「照这个做」）。実 DB で、一覧に出る形・挂ける・「別の方」で外す。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 証明書が顧客に紐付いていない受付（実 DB）")
class UnattachedScanIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired UnattachedScanService service;
    @Autowired JdbcTemplate jdbc;

    static final CurrentActor ACTOR = new CurrentActor(1L, "op", "架空 操作員", "OPERATOR", Set.of());

    @BeforeEach
    void reset() {
        jdbc.execute("TRUNCATE counter_sessions, counter_session_slips, counter_devices, customer_id_document_audit, "
                + "customer_id_documents, customer_id_document_intake, slips, customers CASCADE");
    }

    @Test
    @DisplayName("🔴 主档が姓だけ → 一覧に「SURNAME_ONLY」で出る。挂けると写しが客に付き、名前が全名になり、一覧から消える")
    void surnameOnlyIsListedAndAttachExpandsTheName() throws Exception {
        long customer = customer("合成");
        long intake = scan(customer, "合成 太郎", false);
        var row = only();
        assertThat(row.intakeId()).isEqualTo(intake);
        assertThat(row.reason()).isEqualTo("SURNAME_ONLY");

        service.attach(intake, ACTOR);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?", Long.class, intake)).isEqualTo(customer);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id=? AND side='FRONT'", Integer.class, customer)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?", String.class, customer)).isEqualTo("合成 太郎");
        assertThat(service.list()).isEmpty();
        // 先に処理された行は二度目を止める
        assertThatThrownBy(() -> service.attach(intake, ACTOR)).isInstanceOf(IdDocumentException.class);
    }

    @Test
    @DisplayName("🔴 名前が違う（代理・家族）→ NAME_DIFFERS。「別の方」で外すと控えが残り、写しも顧客も書き換えない")
    void differentNameIsDismissedWithoutTouchingAnything() throws Exception {
        long customer = customer("合成 一郎");
        long intake = scan(customer, "別人 花子", false);
        assertThat(only().reason()).isEqualTo("NAME_DIFFERS");

        service.dismiss(intake, ACTOR);
        assertThat(service.list()).isEmpty();
        assertThat(jdbc.queryForMap("SELECT decision, reviewed_by_name FROM counter_intake_unattached_reviews WHERE intake_id=?", intake))
                .containsEntry("decision", "NOT_SAME_PERSON").containsEntry("reviewed_by_name", "架空 操作員");
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?", Long.class, intake)).isNull();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?", String.class, customer)).isEqualTo("合成 一郎");
    }

    @Test
    @DisplayName("出ない形: テストの受付・既に挂かった預かり・預かり以降の写しを客が持っている")
    void notListedWhenTestAttachedOrNewerFrontExists() throws Exception {
        long a = customer("合成 二郎");
        scan(a, "合成 二郎", true);                                    // テストの受付
        long b = customer("合成 三郎");
        long attached = scan(b, "合成 三郎", false);
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?, attached_at=CURRENT_TIMESTAMP WHERE id=?", b, attached);
        long c = customer("合成 四郎");
        scan(c, "合成 四郎", false);
        frontDocument(c, LocalDateTime.now(ZoneId.of("Asia/Tokyo")).plusMinutes(1));   // あとで新しい写しが付いた
        assertThat(service.list()).isEmpty();
        // 陽性対照: 同じ作りで条件を外せば出る
        long d = customer("合成 五郎");
        scan(d, "合成 五郎", false);
        assertThat(only().reason()).isEqualTo("SAME_NAME");
    }

    @Test
    @DisplayName("同名の別档案があるときは DUPLICATE_NAME（どの档案か人が見る）")
    void duplicateNameIsFlagged() throws Exception {
        long a = customer("合成 六郎");
        customer("合成六郎");
        scan(a, "合成 六郎", false);
        assertThat(only().reason()).isEqualTo("DUPLICATE_NAME");
    }

    @Test
    @DisplayName("🔴 区分が空でも名前が法人（株式会社…）なら出ない・挂けられない（運転手の写しを会社へ挂けない・A 審 #799）")
    void corporateByNameIsExcluded() throws Exception {
        long company = jdbc.queryForObject("INSERT INTO customers(name, plate_no, created_at, updated_at) "
                + "VALUES ('株式会社合成運輸', '13', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id", Long.class);
        long intake = scan(company, "合成 七郎", false);
        assertThat(service.list()).isEmpty();
        assertThatThrownBy(() -> service.attach(intake, ACTOR)).isInstanceOf(IdDocumentException.class);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?", Long.class, intake)).isNull();
    }

    private UnattachedScanService.Row only() {
        var rows = service.list();
        assertThat(rows).hasSize(1);
        return rows.getFirst();
    }

    private long customer(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name, customer_kind, plate_no, created_at, updated_at) "
                + "VALUES (?, 'INDIVIDUAL', '13', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id", Long.class, name);
    }

    private long scan(long customer, String declaredName, boolean test) throws Exception {
        LocalDateTime now = LocalDateTime.now(ZoneId.of("Asia/Tokyo"));
        byte[] image = png();
        String sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(image));
        long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, doc_type, mime, byte_size, sha256, image_bytes, "
                        + "source, ocr_status, ocr_json, created_at, is_test, id_name) VALUES ('13', 'FRONT', 'DRIVERS_LICENSE', 'image/png', ?, ?, ?, "
                        + "'COUNTER', 'DONE', CAST(? AS text), ?, ?, ?) RETURNING id",
                Long.class, image.length, sha, image, "{\"name\":\"" + declaredName + "\"}", now.minusMinutes(5), test, declaredName);
        UUID device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by) "
                        + "VALUES (?, '架空 端末', ?, ?, ?, ?, '架空')",
                device, "0".repeat(32), "0".repeat(64), device.toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, customer_id, step, status, submitted_json, "
                        + "submitted_at, signed_at, collected_at, intake_id, test_mode, created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, 'DONE', 'COMPLETED', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), device, customer, "{\"declared\":{\"name\":\"" + declaredName + "\"}}",
                now, now, now, intake, test, now.minusMinutes(5), now, now.plusHours(1));
        return intake;
    }

    private void frontDocument(long customer, LocalDateTime at) throws Exception {
        byte[] image = png();
        String sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(image));
        jdbc.update("INSERT INTO customer_id_documents(customer_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, ocr_status, created_at) "
                + "VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/png', ?, ?, ?, 'COUNTER', 'DONE', ?)", customer, image.length, sha, image, at);
    }

    private static byte[] png() throws Exception {
        BufferedImage img = new BufferedImage(64, 40, BufferedImage.TYPE_INT_RGB);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return out.toByteArray();
    }
}
