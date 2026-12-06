package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.IdDocumentIntakeTriageService;
import com.scrapmetalrecycling.service.IdDocumentIntakeTriageService.SweepResult;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.IntakeTriage.Bucket;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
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
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「登録が必要な身分証の写し」の振り分けと夜の整理（大王 2026-10-30・D 草稿 v1）を実 DB で。
 * 🔴 SQL の材料が正しく取れているか（同じ車号の撮り直し・前の写しの画像が残るか・受付の状態）を、
 * 振り分けの結果と整理の書き込みで確かめる。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 預かりの写しの振り分けと夜の整理（実 DB）")
class IdDocumentIntakeTriageIntegrationTest {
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

    @Autowired IdDocumentIntakeTriageService service;
    @Autowired JdbcTemplate jdbc;

    static final CurrentActor ADMIN = new CurrentActor(1L, "owner", "架空 管理者", "ADMIN", Set.of());
    static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    /** 画像ごとに sha256 を変える（同じ絵だと「前の写しが残っている」の判定が素通りする） */
    static final AtomicInteger IMAGE_SEQ = new AtomicInteger(1);

    @BeforeEach
    void reset() {
        jdbc.execute("TRUNCATE counter_sessions, counter_session_slips, counter_devices, customer_id_document_audit, "
                + "customer_id_documents, customer_id_document_intake, counter_intake_unattached_reviews, slips, customers CASCADE");
    }

    @Test
    @DisplayName("🔴 完了した受付・同名・客に写し無し → 頁に出ず自動の数へ。試し走りは書かず、本走りで客へ挂かる")
    void completedSameNameIsAttachedBySweep() throws Exception {
        long customer = customer("合成 太郎", "13");
        long intake = intake("13", "合成 太郎", minutesAgo(20), false);
        session(intake, customer, "COMPLETED", "合成 太郎", false);

        var view = service.triage();
        assertThat(view.rows()).isEmpty();
        assertThat(view.automatic()).containsEntry(Bucket.AUTO_ATTACH, 1);

        SweepResult dry = service.sweep(true, ADMIN);
        assertThat(dry).isEqualTo(new SweepResult(true, 1, 0, 0, 0, 0));
        assertThat(attachedTo(intake)).isNull();

        SweepResult real = service.sweep(false, ADMIN);
        assertThat(real).isEqualTo(new SweepResult(false, 1, 0, 0, 0, 0));
        assertThat(attachedTo(intake)).isEqualTo(customer);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id=?", Integer.class, customer))
                .isEqualTo(1);
        assertThat(service.triage().automatic()).containsEntry(Bucket.AUTO_ATTACH, 0);
    }

    @Test
    @DisplayName("🔴 客に古い写しが在る: その画像が預かりに残っていれば差し替え、残っていなければ頁に出す（旧的留履历）")
    void replaceOnlyWhenOldCopySurvives() throws Exception {
        LocalDateTime longAgo = minutesAgo(60 * 24 * 30);
        // A: 古い写しは預かり経由（画像が預かりの表に残る）
        long a = customer("合成 一郎", "21");
        byte[] old = png();
        long oldIntake = intake("21", "合成 一郎", longAgo, false, old);
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?, attached_at=? WHERE id=?", a, longAgo, oldIntake);
        document(a, old, longAgo);
        long newA = intake("21", "合成 一郎", minutesAgo(10), false);
        session(newA, a, "COMPLETED", "合成 一郎", false);
        // B: 古い写しは直に撮った物（預かりの表に無い）
        long b = customer("合成 二郎", "22");
        document(b, png(), longAgo);
        long newB = intake("22", "合成 二郎", minutesAgo(10), false);
        session(newB, b, "COMPLETED", "合成 二郎", false);

        var view = service.triage();
        assertThat(view.automatic()).containsEntry(Bucket.AUTO_ATTACH, 1);
        assertThat(view.rows()).singleElement().satisfies(r -> {
            assertThat(r.id()).isEqualTo(newB);
            assertThat(r.reason()).isEqualTo("OLD_COPY_NOT_KEPT");
            assertThat(r.sessionCustomerId()).isEqualTo(b);
        });

        assertThat(service.sweep(false, ADMIN).attached()).isEqualTo(1);
        assertThat(attachedTo(newA)).isEqualTo(a);
        assertThat(attachedTo(newB)).isNull();
        // 差し替えた後も、前の写しの画像は預かりの表に残っている
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id=? AND image_bytes IS NOT NULL",
                Integer.class, oldIntake)).isEqualTo(1);
    }

    @Test
    @DisplayName("名前が違う完了受付は頁に出す（自動で挂けない）")
    void nameDiffersIsShown() throws Exception {
        long customer = customer("合成 三郎", "23");
        long intake = intake("23", "別人 花子", minutesAgo(10), false);
        session(intake, customer, "COMPLETED", "別人 花子", false);
        assertThat(service.triage().rows()).singleElement()
                .satisfies(r -> assertThat(r.reason()).isEqualTo("NAME_DIFFERS"));
        assertThat(service.sweep(false, ADMIN).attached()).isZero();
        assertThat(attachedTo(intake)).isNull();
    }

    @Test
    @DisplayName("🔴 撮り直し: 同じ車号で 30 分以内に挂かった写しが在る受付なしの札は、時間が経ってから消える")
    void rescanDiscardIsDeletedAfterTheWindow() throws Exception {
        long customer = customer("合成 四郎", "31");
        long good = intake("31", "合成 四郎", minutesAgo(40), false);
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?, attached_at=? WHERE id=?", customer, minutesAgo(39), good);
        long junk = intake("31", "合成 四郎", minutesAgo(45), false);
        // 陰性対照: 別の車号・挂かった兄弟なしは人へ
        long stray = intake("4721", "合成 五郎", minutesAgo(45), false);

        var view = service.triage();
        assertThat(view.automatic()).containsEntry(Bucket.RESCAN_DISCARD, 1);
        assertThat(view.rows()).singleElement().satisfies(r -> {
            assertThat(r.id()).isEqualTo(stray);
            assertThat(r.reason()).isEqualTo("PLATE_NO_CUSTOMER");
        });

        assertThat(service.sweep(false, ADMIN)).isEqualTo(new SweepResult(false, 0, 1, 0, 0, 0));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id=?", Integer.class, junk)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='INTAKE_DELETE'",
                Integer.class, junk)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id=?", Integer.class, stray)).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 表が挂かって裏だけ待っている → 撮り直しではない（裏を消さない・Codex #1204 指摘）")
    void backOfAttachedFrontIsNotRescan() throws Exception {
        long customer = customer("合成 十郎", "33");
        long front = intake("33", "合成 十郎", minutesAgo(40), false);
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?, attached_at=? WHERE id=?", customer, minutesAgo(39), front);
        // 裏は氏名も生年月日も読めない（身元鍵が取れない＝同じ人と見なされる）ので、面を見ないと捨て札になる
        long back = intake("33", null, minutesAgo(45), false);
        jdbc.update("UPDATE customer_id_document_intake SET side='BACK', ocr_json='{}' WHERE id=?", back);

        var view = service.triage();
        assertThat(view.automatic()).containsEntry(Bucket.RESCAN_DISCARD, 0);
        assertThat(view.rows()).singleElement().satisfies(r -> assertThat(r.id()).isEqualTo(back));
        assertThat(service.sweep(false, ADMIN).discarded()).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id=?", Integer.class, back)).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 振り分けた後に客へ新しい写しが入ったら、挂ける直前に取り直して見送る（新しい写しを潰さない・Codex #1204 指摘）")
    void attachIsRecheckedInsideTheWrite() throws Exception {
        long customer = customer("合成 十一郎", "34");
        long intake = intake("34", "合成 十一郎", minutesAgo(20), false);
        session(intake, customer, "COMPLETED", "合成 十一郎", false);
        var classified = service.classifyAll().stream().filter(c -> c.row().id() == intake).findFirst().orElseThrow();
        assertThat(classified.verdict().bucket()).isEqualTo(Bucket.AUTO_ATTACH);

        // 一括の途中で操作員が直に登録した（預かりに画像は残らない）
        byte[] fresh = png();
        document(customer, fresh, LocalDateTime.now(JST));

        assertThat(service.attachIfStillAuto(classified, ADMIN)).isFalse();
        assertThat(attachedTo(intake)).isNull();
        assertThat(jdbc.queryForObject("SELECT sha256 FROM customer_id_documents WHERE customer_id=?", String.class, customer))
                .isEqualTo(sha(fresh));
    }

    @Test
    @DisplayName("撮り直しの最中（30 分以内）は消さない")
    void recentRescanIsKept() throws Exception {
        long customer = customer("合成 六郎", "32");
        long good = intake("32", "合成 六郎", minutesAgo(5), false);
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?, attached_at=? WHERE id=?", customer, minutesAgo(4), good);
        long junk = intake("32", "合成 六郎", minutesAgo(8), false);
        assertThat(service.triage().automatic()).containsEntry(Bucket.RESCAN_DISCARD, 1);
        assertThat(service.sweep(false, ADMIN).discarded()).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id=?", Integer.class, junk)).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 取消・テストの受付の写しは出さず、保存期間（3 年）が過ぎた物だけ消す")
    void dormantIsPurgedOnlyAfterRetention() throws Exception {
        long customer = customer("合成 七郎", "41");
        long recent = intake("41", "合成 七郎", minutesAgo(60), false);
        session(recent, customer, "CANCELLED", "合成 七郎", false);
        long oldOne = intake("41", "合成 七郎", LocalDateTime.now(JST).minusYears(3).minusDays(2), false);
        session(oldOne, customer, "EXPIRED", "合成 七郎", false);
        long test = intake("41", "合成 七郎", minutesAgo(60), true);
        session(test, customer, "COMPLETED", "合成 七郎", true);

        var view = service.triage();
        assertThat(view.rows()).isEmpty();
        assertThat(view.automatic()).containsEntry(Bucket.DORMANT, 3);

        assertThat(service.sweep(false, ADMIN)).isEqualTo(new SweepResult(false, 0, 0, 1, 0, 0));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id=?", Integer.class, oldOne)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id IN (?, ?)", Integer.class, recent, test))
                .isEqualTo(2);
    }

    @Test
    @DisplayName("受付が動いている写しは触らない・壊れた JSON で一覧が落ちない")
    void liveSessionAndBrokenJson() throws Exception {
        long customer = customer("合成 八郎", "51");
        long live = intake("51", "合成 八郎", minutesAgo(2), false);
        session(live, customer, "IN_PROGRESS", "合成 八郎", false);
        long broken = intake("52", "合成 九郎", minutesAgo(10), false);
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json='{not json' WHERE id=?", broken);

        var view = service.triage();
        assertThat(view.automatic()).containsEntry(Bucket.IN_FLIGHT, 1);
        assertThat(view.rows()).singleElement().satisfies(r -> {
            assertThat(r.id()).isEqualTo(broken);
            assertThat(r.ocrName()).isEmpty();
        });
        assertThat(service.sweep(false, ADMIN)).isEqualTo(new SweepResult(false, 0, 0, 0, 0, 0));
    }

    /* ── 道具 ── */

    private static LocalDateTime minutesAgo(long m) {
        return LocalDateTime.now(JST).minusMinutes(m);
    }

    private Long attachedTo(long intake) {
        return jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?", Long.class, intake);
    }

    private long customer(String name, String plate) {
        return jdbc.queryForObject("INSERT INTO customers(name, customer_kind, plate_no, created_at, updated_at) "
                + "VALUES (?, 'INDIVIDUAL', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id", Long.class, name, plate);
    }

    private long intake(String plate, String name, LocalDateTime at, boolean test) throws Exception {
        return intake(plate, name, at, test, png());
    }

    private long intake(String plate, String name, LocalDateTime at, boolean test, byte[] image) throws Exception {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, doc_type, mime, byte_size, sha256, image_bytes, "
                        + "source, ocr_status, ocr_json, created_at, is_test, id_name) VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/png', ?, ?, ?, "
                        + "'COUNTER', 'DONE', CAST(? AS text), ?, ?, ?) RETURNING id",
                Long.class, plate, image.length, sha(image), image, "{\"name\":\"" + name + "\"}", at, test, name);
    }

    private void session(long intake, long customer, String status, String declaredName, boolean test) {
        LocalDateTime now = LocalDateTime.now(JST);
        UUID device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by) "
                        + "VALUES (?, '架空 端末', ?, ?, ?, ?, '架空')",
                device, "0".repeat(32), "0".repeat(64), device.toString().replace("-", "") + "0".repeat(32), now);
        boolean done = "COMPLETED".equals(status);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, customer_id, step, status, submitted_json, "
                        + "submitted_at, signed_at, collected_at, intake_id, test_mode, created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), device, customer, done ? "DONE" : "IDENTITY", status,
                done ? "{\"declared\":{\"name\":\"" + declaredName + "\"}}" : null,
                done ? now : null, done ? now : null, done ? now : null, intake, test, now.minusMinutes(5), now, now.plusHours(1));
    }

    private void document(long customer, byte[] image, LocalDateTime at) throws Exception {
        jdbc.update("INSERT INTO customer_id_documents(customer_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, ocr_status, created_at) "
                + "VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/png', ?, ?, ?, 'COUNTER', 'DONE', ?)", customer, image.length, sha(image), image, at);
    }

    private static String sha(byte[] image) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(image));
    }

    private static byte[] png() throws Exception {
        BufferedImage img = new BufferedImage(16 + IMAGE_SEQ.getAndIncrement(), 40, BufferedImage.TYPE_INT_RGB);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return out.toByteArray();
    }
}
