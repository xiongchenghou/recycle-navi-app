package com.scrapmetalrecycling.integration;

import org.flywaydb.core.Flyway;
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
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V124 の埋め戻し —— <b>移行の直前にある 1 対 1 の結び付きが、束の表へ全部写るか</b>。
 *
 * <p>🔴 受付（{@code counter_sessions}）は reset-for-golive で消える側で、2026-09-25 の切り替えで実際に消した。
 * 署名（{@code counter_signatures}・KEEP）は {@code slip_id} を持ったまま残っている。受付の側からしか
 * 写さないと、切り替え前に署名した伝票の再印刷で署名欄が空になる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("V124: 受付 ↔ 伝票の結び付きを束の表へ写す（実 DB・移行の前後）")
class CounterSessionSlipsBackfillIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("backfill_test").withUsername("test").withPassword("test");

    @Test
    @DisplayName("受付が在る結び付き・受付が消えて署名だけ残る結び付き・同じ伝票が 2 受付に在る行 を写す")
    void backfillsFromSessionsAndOrphanSignatures() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").target("123").load().migrate();
        JdbcTemplate jdbc = new JdbcTemplate(ds);

        UUID device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                device, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        LocalDateTime t0 = LocalDateTime.of(2026, 9, 24, 10, 0);

        UUID live = session(jdbc, device, 5001L, t0);                   // ① 受付も署名も在る
        signature(jdbc, live, device, 5001L, t0);
        UUID gone = UUID.randomUUID();                                  // ② 受付は消え、署名だけ残る
        signature(jdbc, gone, device, 5002L, t0);
        UUID older = session(jdbc, device, 5003L, t0);                  // ③ 同じ伝票が 2 受付に（新しい方を採る）
        UUID newer = session(jdbc, device, 5003L, t0.plusMinutes(5));
        session(jdbc, device, null, t0);                                // ④ 伝票の無い受付は写さない

        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();

        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT session_id, slip_id, seq FROM counter_session_slips ORDER BY slip_id");
        assertThat(rows).hasSize(3);
        assertThat(rows.get(0)).containsEntry("session_id", live).containsEntry("slip_id", 5001L);
        assertThat(rows.get(1)).as("受付が消えていても署名から写る").containsEntry("session_id", gone)
                .containsEntry("slip_id", 5002L);
        assertThat(rows.get(2)).containsEntry("session_id", newer).containsEntry("slip_id", 5003L);
        assertThat(rows).allSatisfy(r -> assertThat(((Number) r.get("seq")).intValue()).isEqualTo(1));
        assertThat(older).isNotEqualTo(newer);
    }

    private static UUID session(JdbcTemplate jdbc, UUID device, Long slipId, LocalDateTime at) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, plate_no, step, status, slip_id,
                   created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', '8888', 'SIGNATURE', 'CANCELLED', ?, ?, ?, ?)
                """, id, device, slipId, at, at, at.plusMinutes(10));
        return id;
    }

    private static void signature(JdbcTemplate jdbc, UUID session, UUID device, long slipId, LocalDateTime at) {
        jdbc.update("INSERT INTO counter_signatures (id, session_id, slip_id, signed_total, display_json, "
                        + "stroke_json, image_png, image_width, image_height, point_count, stroke_count, "
                        + "duration_ms, has_pressure, input_kind, device_id, captured_at, created_at) "
                        + "VALUES (?,?,?,1000,NULL,'[[1]]',?,10,10,3,1,500,false,'TOUCH',?,?,?)",
                UUID.randomUUID(), session, slipId, new byte[]{1}, device, at, at);
    }
}
