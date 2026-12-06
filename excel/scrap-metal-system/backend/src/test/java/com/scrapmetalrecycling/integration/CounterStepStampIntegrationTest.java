package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterSessionService;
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
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 法定の刻印が<b>どの列へ入るか</b>を実 PostgreSQL で見る（便6・2026-09-20）。
 *
 * <h2>🔴 なぜ字面では足りないか</h2>
 *
 * <p>同じ表の同じ 4 列を、意味の<b>反対な 2 つの口径</b>が書く ——
 * {@code markStep} は「これから入る段」、{@code confirm} は「いま終わった段」。
 * 取り違えても例外は出ず、法定の時刻が静かに別の列へ入るだけ。
 * 源码を読む護りは「対応表がどう書いてあるか」しか言えないので、
 * <b>実際に走らせて列を読む</b>。</p>
 *
 * <p>⚠️ 断言は<b>他の列が空であること</b>も見る。片方だけ見ると
 * 「全部の列に入れる」変異が通ってしまう。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("カウンター: 段の刻印が入る列（実 DB）")
class CounterStepStampIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("counter_step_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID deviceId;
    private UUID sessionId;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void liveSession() {
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        LocalDateTime now = LocalDateTime.now();
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
        sessionId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, plate_no, "
                        + " step, status, created_at, updated_at, expires_at) "
                        + "VALUES (?,?,?,?,?, 'IDENTITY','IN_PROGRESS', ?, ?, ?)",
                sessionId, deviceId, 3L, "架空 操作員", "8888", now, now, now.plusHours(1));
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    private LocalDateTime stamp(String column) {
        return jdbc.queryForObject("SELECT " + column + " FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, sessionId);
    }

    private void assertOnly(String filled) {
        for (String column : new String[]{
                "identity_confirmed_at", "profile_confirmed_at", "details_confirmed_at", "signed_at"}) {
            if (column.equals(filled)) {
                assertThat(stamp(column)).as(column + " は刻まれる").isNotNull();
            } else {
                assertThat(stamp(column)).as(column + " は空のまま（全部に入れる変異を落とす）").isNull();
            }
        }
    }

    @Test
    @DisplayName("🔴 PROFILE へ入る ＝ 本人確認が済んだ（前端の advance('PROFILE') がこれ）")
    void enteringProfileStampsIdentity() {
        assertThat(stamp("identity_confirmed_at")).as("陽性対照: 刻む前は空").isNull();

        sessions.markStep(sessionId, deviceId, "PROFILE", null);

        assertOnly("identity_confirmed_at");
    }

    @Test
    @DisplayName("SIGNATURE へ入る ＝ お客様情報の確認が済んだ（偏移口径）")
    void enteringSignatureStampsProfile() {
        sessions.markStep(sessionId, deviceId, "SIGNATURE", null);
        assertOnly("profile_confirmed_at");
    }

    @Test
    @DisplayName("🔴 DETAILS へ入る ＝ 署名が済んだ（2026-09-20 の並べ替えで移った）")
    void enteringDetailsStampsSignature() {
        sessions.markStep(sessionId, deviceId, "DETAILS", null);
        assertOnly("signed_at");
    }

    @Test
    @DisplayName("🔴 DONE へ入る ＝ 明細の確認が済んだ（最後の段は DETAILS になった）")
    void enteringDoneStampsDetails() {
        sessions.markStep(sessionId, deviceId, "DONE", null);
        assertOnly("details_confirmed_at");
    }

    @Test
    @DisplayName("IDENTITY へ入る便は何も刻まない（一つ前が無い）")
    void enteringIdentityStampsNothing() {
        sessions.markStep(sessionId, deviceId, "IDENTITY", null);
        for (String column : new String[]{
                "identity_confirmed_at", "profile_confirmed_at", "details_confirmed_at", "signed_at"}) {
            assertThat(stamp(column)).as(column).isNull();
        }
    }

    @Test
    @DisplayName("🔴 confirm は逆の口径 —— 同じ 'DETAILS' で details_confirmed_at へ入る")
    void confirmStampsTheStepItself() {
        sessions.confirm(sessionId, deviceId, "{\"declared\":{}}", "DETAILS");
        assertOnly("details_confirmed_at");
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?",
                String.class, sessionId)).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("confirm('IDENTITY') は identity へ（本人確認だけで終わる便）")
    void confirmIdentityStampsIdentity() {
        sessions.confirm(sessionId, deviceId, "{\"declared\":{}}", "IDENTITY");
        assertOnly("identity_confirmed_at");
    }

    // ================================================================
    // 受け取り（収下）の門 —— 大王裁定 2026-09-20「签名一到就允许收下」
    // ================================================================

    private void signatureArrives() {
        jdbc.update("INSERT INTO counter_signatures (id, session_id, stroke_json, image_png, "
                        + " image_width, image_height, point_count, stroke_count, duration_ms, "
                        + " has_pressure, input_kind, captured_at, created_at) "
                        + "VALUES (?,?,'[]',decode('00','hex'),490,168,12,2,900,false,'TOUCH',?,?)",
                UUID.randomUUID(), sessionId, LocalDateTime.now(), LocalDateTime.now());
    }

    private boolean collected() {
        return jdbc.queryForObject("SELECT collected_at IS NOT NULL FROM counter_sessions WHERE id = ?",
                Boolean.class, sessionId);
    }

    /**
     * 🔴 <b>並べ替えが作った穴を塞ぐ。</b>署名 → 明細の順にすると {@code COMPLETED} は
     * 「客が明細まで確かめた」ときしか来ない。明細を送るのは係員なので、
     * 忙しい日に送られないまま客が帰ると<b>その単は永久に受け取れない</b> ——
     * 証件の写しが顧客へ移らず、署名も伝票に載らない。
     */
    @Test
    @DisplayName("🔴 署名が届いていれば、明細の確認前でも受け取れる")
    void signatureAloneIsEnoughToCollect() {
        // 陽性対照: 署名が無い段階では断られる
        assertThatThrownBy(() -> sessions.collect(sessionId))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("署名");
        assertThat(collected()).isFalse();

        signatureArrives();

        sessions.collect(sessionId);
        assertThat(collected()).isTrue();
        // ⚠️ 受け取っても受付は<b>終わっていない</b>（客はまだ明細を見ている）
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?",
                String.class, sessionId)).isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("署名を取らない便でも、客が送信し終えていれば受け取れる（従来の門も残す）")
    void completedWithoutSignatureStillCollects() {
        sessions.confirm(sessionId, deviceId, "{\"declared\":{}}", "DETAILS");

        sessions.collect(sessionId);

        assertThat(collected()).isTrue();
    }

    @Test
    @DisplayName("⚠️ 最初の 1 回だけ残す —— 客が戻って確認し直しても上書きしない")
    void theFirstStampWins() {
        sessions.markStep(sessionId, deviceId, "PROFILE", null);
        LocalDateTime first = stamp("identity_confirmed_at");
        assertThat(first).isNotNull();

        jdbc.update("UPDATE counter_sessions SET step = 'IDENTITY' WHERE id = ?", sessionId);
        sessions.markStep(sessionId, deviceId, "PROFILE", null);

        assertThat(stamp("identity_confirmed_at")).isEqualTo(first);
    }
}
