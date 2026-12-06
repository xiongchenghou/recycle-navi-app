package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterSignatureService;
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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 <b>客が署名した申告は、期限切れ・取消・「私ではありません」で消さない</b>（RC-EXPIRY-KEEP-DECLARATION・2026-09-25）。
 *
 * <p>受付は作ってから 10 分で期限が切れ、掃除（{@code expireStale}）が {@code submitted_json} を
 * 無条件に NULL にしていた。署名は明細より前（裁定 09-19）なので、署名を済ませた客が
 * 明細を待つ間に 10 分を越えると、<b>署名した申告だけが消えて署名の絵は残る</b> ——
 * 何に署名したのかが分からない署名になる。本番で 1 件実際に起きた（Q-20260924-05）。</p>
 *
 * <p>口径（総指揮 2026-09-25 転達）: 署名した申告と署名は法定の記録で、期限切れ・取消・やり直しの
 * どれでも消さない。期限切れが無効にしてよいのは<b>署名していない</b>受付だけ。</p>
 *
 * <p>⚠️ 状態の遷移（EXPIRED / CANCELLED で iPad を空ける）は変えない。変えるのは「中身を捨てるか」だけ。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("同意して送信した申告は期限切れ・取消で消えない（実 DB）")
class CounterSignedDeclarationSurvivesIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("signed_declaration_test").withUsername("test").withPassword("test");

    private static final String DECLARED = "{\"declared\":{\"name\":\"架空 太郎\",\"phone\":\"090-0000-0000\"}}";

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private CounterSignatureService signatures;
    /** 1×1 の PNG（署名の保存が画像として受け取れる最小） */
    private static final byte[] PNG = java.util.Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");
    private UUID deviceId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM counter_signatures");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        signatures = new CounterSignatureService(jdbc);
    }

    /* ───────── 期限切れ ───────── */

    @Test
    @DisplayName("🔴 同意して送信を押した（版と時刻が控えてある）受付は、期限切れでも申告が残る（iPad は空ける）")
    void expiryKeepsAConsentedDeclaration() {
        UUID s = liveSession(true);
        signatureRow(s);
        consented(s);
        expired(s);

        sessions.expireStale();

        assertThat(status(s)).as("iPad は空ける").isEqualTo("EXPIRED");
        assertThat(declaration(s)).as("明確に同意した申告は法定の記録").isEqualTo(DECLARED);
    }

    /**
     * 🔴 大王 2026-09-26 13:3x（Q-20260924-05 ②）:「只有签名笔迹不算」。
     * 以前（#267）は署名の行か signed_at があれば残していた。
     */
    @Test
    @DisplayName("🔴 署名の筆跡だけ（同意の記録が無い）では残さない")
    void signatureAloneIsNotConsent() {
        UUID s = liveSession(true);
        signatureRow(s);
        expired(s);

        sessions.expireStale();

        assertThat(status(s)).isEqualTo("EXPIRED");
        assertThat(declaration(s)).as("筆跡だけは明確な同意ではない").isNull();
    }

    /**
     * 🔴 移行期（総指揮 0・2026-09-26）: iPad の前端は新しくならないことがある
     * （memory「iPad は新しい前端を永遠に受け取らない」）。古い iPad は版を送らないが、客は
     * 「同意して送信」を押している —— それを捨てると 09-25「署名した申告は消さない」に反する。
     * 押した時刻が在れば「同意した・版は不明（legacy）」として残す。移行期の終わりは未定。
     */
    @Test
    @DisplayName("🔴 移行期: 時刻だけ在って版が無い（古い iPad）でも残す —— 同意・版不明（legacy）")
    void legacyConsentWithoutVersionIsKept() {
        UUID s = liveSession(true);
        signatureRow(s);
        jdbc.update("UPDATE counter_sessions SET consent_agreed_at = ? WHERE id = ?", LocalDateTime.now(), s);
        expired(s);

        sessions.expireStale();

        assertThat(declaration(s)).isEqualTo(DECLARED);
    }

    @Test
    @DisplayName("陽性対照: 何もしていない受付は、これまでどおり期限切れで中身を捨てる")
    void expiryStillDiscardsAnUnconsentedDeclaration() {
        UUID s = liveSession(true);
        expired(s);

        sessions.expireStale();

        assertThat(status(s)).isEqualTo("EXPIRED");
        assertThat(declaration(s)).as("同意前の書きかけは主档へも台帳へも行かない").isNull();
    }

    @Test
    @DisplayName("署名の絵そのものは期限切れで消えない（中身を捨てても絵は残す）")
    void expiryKeepsTheSignatureItself() {
        UUID s = liveSession(true);
        signatureRow(s);
        expired(s);

        sessions.expireStale();

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_signatures WHERE session_id = ?",
                Integer.class, s)).isEqualTo(1);
    }

    /* ───────── 取消・「私ではありません」 ───────── */

    @Test
    @DisplayName("🔴 同意済みの受付を操作員が取り消しても、申告は残る")
    void cancelKeepsAConsentedDeclaration() {
        UUID s = liveSession(true);
        signatureRow(s);
        consented(s);

        sessions.cancel(s, "やり直し");

        assertThat(status(s)).isEqualTo("CANCELLED");
        assertThat(declaration(s)).isEqualTo(DECLARED);
    }

    @Test
    @DisplayName("🔴 署名だけの受付を取り消したら、申告は捨てる")
    void cancelDiscardsASignedButUnconsentedDeclaration() {
        UUID s = liveSession(true);
        signatureRow(s);

        sessions.cancel(s, "やり直し");

        assertThat(status(s)).isEqualTo("CANCELLED");
        assertThat(declaration(s)).isNull();
    }

    @Test
    @DisplayName("🔴 同意した後に「私ではありません」が押されても、申告は残る")
    void rejectKeepsAConsentedDeclaration() {
        UUID s = liveSession(true);
        signatureRow(s);
        consented(s);

        sessions.reject(s, deviceId);

        assertThat(status(s)).isEqualTo("CANCELLED");
        assertThat(declaration(s)).isEqualTo(DECLARED);
    }

    /* ───────── 一時中断は当日の営業終了まで（Q-20260924-05 ①） ───────── */

    @Test
    @DisplayName("🔴 一時中断したら、期限は当日の営業終了（営業後なら 23:59:59）へ延びる")
    void suspendLastsUntilTodaysClose() {
        UUID s = liveSession(true);
        LocalDateTime before = LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));

        sessions.suspend(s);

        LocalDateTime expires = jdbc.queryForObject(
                "SELECT expires_at FROM counter_sessions WHERE id = ?", LocalDateTime.class, s);
        assertThat(expires).isEqualTo(com.scrapmetalrecycling.util.CounterSuspendDeadline
                .until(before, java.time.LocalTime.of(17, 0)));
        assertThat(status(s)).isEqualTo("SUSPENDED");
    }

    @Test
    @DisplayName("営業終了を過ぎた中断は期限切れで終わる。同意済みの申告は残る")
    void suspendedPastCloseExpiresKeepingConsent() {
        UUID s = liveSession(true);
        signatureRow(s);
        consented(s);
        sessions.suspend(s);
        expired(s);   // 営業終了を過ぎた

        sessions.expireStale();

        assertThat(status(s)).isEqualTo("EXPIRED");
        assertThat(declaration(s)).isEqualTo(DECLARED);
    }

    /* ───────── 同意の控え（「同意して送信」＝ 署名の保存） ───────── */

    @Test
    @DisplayName("🔴 iPad が版を添えて署名を送ったら、版と時刻を受付に控える")
    void signatureWithVersionRecordsConsent() {
        UUID s = liveSession(true);

        signatures.save(command(s, "v1.5"));

        assertThat(jdbc.queryForObject("SELECT consent_agreed_version FROM counter_sessions WHERE id = ?",
                String.class, s)).isEqualTo("v1.5");
        assertThat(jdbc.queryForObject("SELECT consent_agreed_at FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, s)).isNotNull();
    }

    @Test
    @DisplayName("🔴 版を送らない古い iPad でも、押した時刻は控える（版は NULL＝不明のまま・推測で埋めない）")
    void legacySignatureRecordsTimeButNotVersion() {
        UUID s = liveSession(true);

        signatures.save(command(s, null));

        assertThat(jdbc.queryForObject("SELECT consent_agreed_at FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, s)).isNotNull();
        assertThat(jdbc.queryForObject("SELECT consent_agreed_version FROM counter_sessions WHERE id = ?",
                String.class, s)).isNull();
    }

    @Test
    @DisplayName("🔴 古い iPad が押して送った申告は、取消しても残る（端から端まで）")
    void legacyEndToEndKeepsDeclarationOnCancel() {
        UUID s = liveSession(true);
        signatures.save(command(s, null));

        sessions.cancel(s, "やり直し");

        assertThat(declaration(s)).isEqualTo(DECLARED);
    }

    @Test
    @DisplayName("書き直しても最初に同意した時刻は動かない")
    void firstConsentTimeIsKept() {
        UUID s = liveSession(true);
        signatures.save(command(s, "v1.5"));
        LocalDateTime first = jdbc.queryForObject(
                "SELECT consent_agreed_at FROM counter_sessions WHERE id = ?", LocalDateTime.class, s);

        signatures.save(command(s, "v1.5"));

        assertThat(jdbc.queryForObject("SELECT consent_agreed_at FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, s)).isEqualTo(first);
    }

    /* ───────── 下ごしらえ ───────── */

    private UUID liveSession(boolean withDeclaration) {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE device_id=? AND status IN ('PENDING','IN_PROGRESS')",
                deviceId);
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, plate_no, step, status, submitted_json,
                   created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', '8888', 'DETAILS', 'IN_PROGRESS', ?, ?, ?, ?)
                """, id, deviceId, withDeclaration ? DECLARED : null, now, now, now.plusMinutes(10));
        return id;
    }

    private void consented(UUID session) {
        jdbc.update("UPDATE counter_sessions SET consent_agreed_version = 'v1.5', consent_agreed_at = ? WHERE id = ?",
                LocalDateTime.now(), session);
    }

    private CounterSignatureService.SaveCommand command(UUID session, String consentVersion) {
        return new CounterSignatureService.SaveCommand(session, deviceId,
                java.util.Base64.getEncoder().encodeToString(PNG), "[[{\"x\":1,\"y\":1,\"t\":0}]]",
                10, 10, 3, 1, 500, false, "TOUCH", null, null, consentVersion);
    }

    private void expired(UUID session) {
        jdbc.update("UPDATE counter_sessions SET expires_at = ? WHERE id = ?",
                LocalDateTime.now().minusMinutes(1), session);
    }

    private void signatureRow(UUID session) {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_signatures
                  (id, session_id, stroke_json, image_png, image_width, image_height,
                   point_count, stroke_count, duration_ms, has_pressure, input_kind, captured_at, created_at)
                VALUES (?, ?, '[]', ?, 10, 10, 3, 1, 500, false, 'TOUCH', ?, ?)
                """, UUID.randomUUID(), session, new byte[]{1, 2, 3}, now, now);
        jdbc.update("UPDATE counter_sessions SET signed_at = ? WHERE id = ?", now, session);
    }

    private String status(UUID session) {
        return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, session);
    }

    private String declaration(UUID session) {
        return jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id = ?", String.class, session);
    }
}
