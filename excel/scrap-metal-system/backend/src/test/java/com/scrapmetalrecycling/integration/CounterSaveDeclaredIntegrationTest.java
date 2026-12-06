package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

/**
 * 🔴 便3: <b>段を動かさずに申告だけを控える</b>（停筆 1 秒ごと）を実 DB で見る。
 *
 * <h2>何を守っているのか</h2>
 *
 * <p>いま iPad が申告を返すのは<b>頁を離れる時と署名の時の 2 回だけ</b>で、
 * その間の入力は浏览器の中にしか無い。操作員には見えず、iPad が落ちれば消え、
 * 前端の差し替えも接客が終わるまで待たされる。</p>
 *
 * <p>⚠️ <b>{@code markStep} を使い回さなかった</b>理由をここで釘付けする ——
 * あちらは「これから入る段」を受け取って<b>一つ前の段の時刻列</b>へ刻む。
 * 段を動かさない目的であちらを呼ぶと、{@code step} が 3 つ目の意味を持つ。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("便3: 打っている途中の申告を控える（段も時刻も動かさない）")
class CounterSaveDeclaredIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("save_declared_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID deviceId;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource ds = new SimpleDriverDataSource(
                new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
    }

    @Test
    @DisplayName("🔴 控えは入るが、段も時刻列も 1 つも動かない")
    void 段も時刻も動かさない() {
        UUID s = liveSession();
        sessions.markStep(s, deviceId, "PROFILE", null);      // 段を PROFILE にして刻印を作る
        String stepBefore = stepOf(s);
        var stampsBefore = stamps(s);

        sessions.saveDeclared(s, deviceId, "{\"declared\":{\"phone\":\"090-1234-5678\"}}");

        assertThat(submittedOf(s)).contains("090-1234-5678");
        assertThat(stepOf(s)).as("段は動かない").isEqualTo(stepBefore);
        assertThat(stamps(s)).as("時刻列は 1 つも動かない").isEqualTo(stampsBefore);
    }

    @Test
    @DisplayName("🔴 空では上書きしない —— 打ちかけを消した便で控えを空へ戻さない")
    void 空では上書きしない() {
        UUID s = liveSession();
        sessions.saveDeclared(s, deviceId, "{\"declared\":{\"phone\":\"090-1111-2222\"}}");

        for (String empty : new String[]{null, "", "   "}) {
            sessions.saveDeclared(s, deviceId, empty);
            assertThat(submittedOf(s)).as("empty=%s", empty).contains("090-1111-2222");
        }
    }

    @Test
    @DisplayName("後から来た内容が前を置き換える（最後の停筆が勝つ）")
    void 後勝ち() {
        UUID s = liveSession();
        sessions.saveDeclared(s, deviceId, "{\"declared\":{\"phone\":\"090-0000-0000\"}}");
        sessions.saveDeclared(s, deviceId, "{\"declared\":{\"phone\":\"090-9999-9999\"}}");
        assertThat(submittedOf(s)).contains("090-9999-9999").doesNotContain("090-0000-0000");
    }

    @Test
    @DisplayName("🔴 終わった受付には書かない")
    void 終わった受付には書かない() {
        UUID s = liveSession();
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE id = ?", s);
        assertThatThrownBy(() -> sessions.saveDeclared(s, deviceId, "{\"declared\":{\"phone\":\"090-1\"}}"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    @DisplayName("🔴 別の端末からは書けない（受付を持っていない iPad が横から書かない）")
    void 別端末からは書けない() {
        UUID s = liveSession();
        assertThatThrownBy(() -> sessions.saveDeclared(s, UUID.randomUUID(), "{\"declared\":{}}"))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThat(submittedOf(s)).as("中身も変わっていない").isNull();
    }

    /* ───────── 下ごしらえ ───────── */

    /**
     * ⚠️ 列を省かない —— `operator_id` などは NOT NULL で、真の DB は<b>手を抜いた下ごしらえを拒む</b>。
     * 既存の `CounterIdentityBindsOnMarkStepIntegrationTest` と同じ形に揃えてある。
     */
    private UUID liveSession() {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE device_id=? AND status='IN_PROGRESS'",
                deviceId);
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, plate_no, step, status,
                   created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', '8888', 'IDENTITY', 'IN_PROGRESS', ?, ?, ?)
                """, id, deviceId, now, now, now.plusMinutes(10));
        return id;
    }

    private String stepOf(UUID s) {
        return jdbc.queryForObject("SELECT step FROM counter_sessions WHERE id = ?", String.class, s);
    }

    private String submittedOf(UUID s) {
        return jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id = ?", String.class, s);
    }

    /** 法定の時刻列。1 つでも動いたら段を動かしたのと同じ */
    private java.util.List<Object> stamps(UUID s) {
        return jdbc.queryForObject(
                "SELECT identity_confirmed_at, profile_confirmed_at, details_confirmed_at, signed_at "
                        + "FROM counter_sessions WHERE id = ?",
                (rs, n) -> java.util.Arrays.asList(
                        rs.getObject("identity_confirmed_at"), rs.getObject("profile_confirmed_at"),
                        rs.getObject("details_confirmed_at"), rs.getObject("signed_at")),
                s);
    }
}
