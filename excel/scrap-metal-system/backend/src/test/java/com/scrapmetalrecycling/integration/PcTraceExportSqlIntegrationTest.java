package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 開単軌跡 阶段 2 / Task 1: scripts/pc-trace/export-day.sql が「当日に始まった trace」だけを 1 つの JSON で返す。
 * 🔴 SQL 原文を読んで :'day' を字面量へ置き換えて実行する（psql を使わない）。実 DB で固定する。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 開単軌跡の当日エクスポート SQL（実 DB）")
class PcTraceExportSqlIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired org.springframework.transaction.PlatformTransactionManager txm;

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private static long ms(String jst) {
        return LocalDateTime.parse(jst).atZone(JST).toInstant().toEpochMilli();
    }

    private void event(UUID trace, String type, String jst, boolean test, String field) {
        jdbc.update("""
                INSERT INTO pc_trace_events (event_uid, trace_id, is_test, browser_id, app_version, event_type,
                                             field, value_after, client_ts, occurred_at, received_at)
                VALUES (?, ?, ?, ?, 'v-test', ?, ?, ?, ?, ?::timestamp, ?::timestamp)
                """, UUID.randomUUID(), trace, test, UUID.randomUUID(), type, field, "値-" + field,
                ms(jst), jst, jst);
    }

    private JsonNode export(String day) throws Exception {
        String sql = Files.readString(Path.of("../scripts/pc-trace/export-day.sql"));
        String literal = sql.replace(":'day'", "'" + day + "'");
        assertThat(literal).doesNotContain(":'day'");
        return MAPPER.readTree(jdbc.queryForObject(literal, String.class));
    }

    @Test
    @DisplayName("開始日が当日の trace だけ（跨午夜の後半・テスト行を含む）／前日は除く／並びは client_ts,id／空日は []")
    void exportsOnlyTracesStartedOnDay() throws Exception {
        UUID a = UUID.randomUUID(), b = UUID.randomUUID(), c = UUID.randomUUID(), d = UUID.randomUUID();
        // A: 当日 3 行（わざと逆順で入れて並び替えを見る）
        event(a, "FIELD", "2026-10-24T10:00:05", false, "a2");
        event(a, "TRACE_START", "2026-10-24T10:00:00", false, "a1");
        event(a, "MILESTONE", "2026-10-24T10:00:09", false, "a3");
        // B: 23:58 開始、翌日 00:03 に印刷
        event(b, "TRACE_START", "2026-10-24T23:58:00", false, "b1");
        event(b, "MILESTONE", "2026-10-25T00:03:00", false, "PRINTED");
        // C: 前日
        event(c, "TRACE_START", "2026-10-23T12:00:00", false, "c1");
        // E: 3 日前に開始し当日にも行がある（候補の窓には入るが、帰属日は開始日なので除く）
        UUID early = UUID.randomUUID();
        event(early, "TRACE_START", "2026-10-21T09:00:00", false, "e1");
        event(early, "FIELD", "2026-10-24T09:00:00", false, "e2");
        // D: 2 行目だけ is_test
        event(d, "TRACE_START", "2026-10-24T11:00:00", false, "d1");
        event(d, "FIELD", "2026-10-24T11:00:03", true, "d2");

        jdbc.update("""
                INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by)
                VALUES (?, 'テスト端末', repeat('a',32), repeat('b',64), repeat('c',64), now(), 'test')
                """, UUID.fromString("00000000-0000-0000-0000-0000000000d1"));
        jdbc.update("""
                INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, status, created_at, updated_at, expires_at, signed_at)
                VALUES (?, ?, 1, 'op', 'CANCELLED', '2026-10-24 10:00:00', '2026-10-24 10:05:00', '2026-10-24 10:10:00', '2026-10-24 10:04:00'),
                       (?, ?, 1, 'op', 'CANCELLED', '2026-10-23 10:00:00', '2026-10-23 10:05:00', '2026-10-23 10:10:00', NULL)
                """, UUID.randomUUID(), UUID.fromString("00000000-0000-0000-0000-0000000000d1"),
                UUID.randomUUID(), UUID.fromString("00000000-0000-0000-0000-0000000000d1"));
        jdbc.update("""
                INSERT INTO counter_ux_events (event_uid, device_id, event_type, page, app_version, client_ts, occurred_at, received_at)
                VALUES (?, ?, 'PAGE_ENTER', 'p01', 'v', ?, '2026-10-24 10:00:00', '2026-10-24 10:00:00'),
                       (?, ?, 'PAGE_ENTER', 'p01', 'v', ?, '2026-10-23 10:00:00', '2026-10-23 10:00:00')
                """, UUID.randomUUID(), UUID.randomUUID(), ms("2026-10-24T10:00:00"),
                UUID.randomUUID(), UUID.randomUUID(), ms("2026-10-23T10:00:00"));

        // 平板の接口の待ち（V220）: server_ms / http_status を書き出す
        jdbc.update("""
                INSERT INTO counter_ux_events (event_uid, device_id, event_type, page, control, dwell_ms, server_ms, http_status,
                                               app_version, client_ts, occurred_at, received_at)
                VALUES (?, ?, 'API', 'p09', 'api:confirm', 840, 120, 200, 'v', ?, '2026-10-24 10:00:01', '2026-10-24 10:00:01')
                """, UUID.randomUUID(), UUID.randomUUID(), ms("2026-10-24T10:00:01"));

        JsonNode doc = export("2026-10-24");
        assertThat(doc.get("day").asText()).isEqualTo("2026-10-24");
        JsonNode apiRow = doc.get("counterUx").get(1);
        assertThat(apiRow.get("eventType").asText()).isEqualTo("API");
        assertThat(apiRow.get("dwellMs").asInt()).isEqualTo(840);
        assertThat(apiRow.get("serverMs").asInt()).isEqualTo(120);
        assertThat(apiRow.get("httpStatus").asInt()).isEqualTo(200);
        assertThat(doc.get("counterUx").get(0).get("serverMs").isNull()).isTrue();

        // V220 が本番に入る前の夜（列が無い）でも SELECT ごと落ちない —— 取引の中で列を落として書き出し、巻き戻す
        org.springframework.transaction.support.TransactionTemplate tx = new org.springframework.transaction.support.TransactionTemplate(txm);
        tx.executeWithoutResult(status -> {
            jdbc.execute("ALTER TABLE counter_ux_events DROP COLUMN server_ms, DROP COLUMN http_status");
            try {
                JsonNode old = export("2026-10-24");
                assertThat(old.get("counterUx")).hasSize(2);
                assertThat(old.get("counterUx").get(1).get("serverMs").isNull()).isTrue();
                assertThat(old.get("counterUx").get(1).get("httpStatus").isNull()).isTrue();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            } finally {
                status.setRollbackOnly();
            }
        });
        assertThat(jdbc.queryForObject("SELECT server_ms FROM counter_ux_events WHERE event_type = 'API'", Integer.class)).isEqualTo(120);

        Set<String> ids = new HashSet<>();
        doc.get("traces").forEach(t -> ids.add(t.get("traceId").asText()));
        assertThat(ids).containsExactlyInAnyOrder(a.toString(), b.toString(), d.toString());

        for (JsonNode t : doc.get("traces")) {
            String id = t.get("traceId").asText();
            List<Long> ts = new ArrayList<>();
            t.get("events").forEach(e -> ts.add(e.get("clientTs").asLong()));
            assertThat(ts).isSorted();
            assertThat(t.get("startTs").asLong()).isEqualTo(ts.get(0));
            if (id.equals(b.toString())) {
                assertThat(t.get("events")).hasSize(2);
                assertThat(t.get("events").get(1).get("field").asText()).isEqualTo("PRINTED");
                assertThat(t.get("isTest").asBoolean()).isFalse();
            }
            if (id.equals(d.toString())) {
                assertThat(t.get("isTest").asBoolean()).isTrue();
            }
            if (id.equals(a.toString())) {
                assertThat(t.get("events").get(0).get("eventType").asText()).isEqualTo("TRACE_START");
                assertThat(t.get("events").get(0).get("valueAfter").asText()).isEqualTo("値-a1");
            }
        }

        assertThat(doc.get("counterUx")).hasSize(2);
        assertThat(doc.get("counterSessions")).hasSize(1);
        assertThat(doc.get("counterSessions").get(0).get("signedAt").asText()).startsWith("2026-10-24");

        // 当日 0 単: null ではなく空配列
        JsonNode empty = export("2026-01-01");
        assertThat(empty.get("traces").isArray()).isTrue();
        assertThat(empty.get("traces")).isEmpty();
        assertThat(empty.get("counterUx").isArray()).isTrue();
        assertThat(empty.get("counterUx")).isEmpty();
        assertThat(empty.get("counterSessions").isArray()).isTrue();
        assertThat(empty.get("counterSessions")).isEmpty();
        assertThat(empty.get("slipPrints")).isEmpty();
        assertThat(empty.get("slipAudits")).isEmpty();
    }

    @Test
    @DisplayName("新客／老客（受付前に証件があったか）・認人結果・印後の再印刷/作廃を伝票へ繋ぐ／旧値新値と customer_id は出さない")
    void exportsCustomerKindAndPostPrintActions() throws Exception {
        UUID dev = UUID.fromString("00000000-0000-0000-0000-0000000000d2");
        jdbc.update("""
                INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by)
                VALUES (?, 'テスト端末2', repeat('a',32), repeat('d',64), repeat('e',64), now(), 'test')
                """, dev);
        long oldCust = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('8101', '架空 老客', now(), now()) RETURNING id", Long.class);
        long newCust = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('8102', '架空 新客', now(), now()) RETURNING id", Long.class);
        // 老客の証件は前の週に保存済み。新客の証件は受付の後に保存（＝今回の扫描で建档）
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, created_at) "
                + "VALUES (?, 'FRONT', 'image/png', 1, repeat('1', 64), ?, 'UPLOAD', '2026-10-17 09:00:00')", oldCust, new byte[]{1});
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, created_at) "
                + "VALUES (?, 'FRONT', 'image/png', 1, repeat('2', 64), ?, 'UPLOAD', '2026-10-26 10:03:00')", newCust, new byte[]{1});
        // 新客は受付に customer_id が無く、伝票の側にだけある
        long slipNew = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,status,slip_type,is_test) "
                + "VALUES (990001, '2026-10-26 10:05:00', ?, '架空 新客', 'PRINTED', 'PURCHASE', false) RETURNING id", Long.class, newCust);
        UUID sOld = UUID.randomUUID(), sNew = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, status, customer_id, created_at, updated_at, expires_at,
                                              identity_resolution, cancel_reason)
                VALUES (?, ?, 1, 'op', 'CANCELLED', ?, '2026-10-26 09:00:00', '2026-10-26 09:05:00', '2026-10-26 09:10:00',
                        '{"outcome":"ONE","customerId":1}', 'CUSTOMER_LEFT')
                """, sOld, dev, oldCust);
        jdbc.update("""
                INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, status, slip_id, created_at, updated_at, expires_at,
                                              identity_resolution)
                VALUES (?, ?, 1, 'op', 'CANCELLED', ?, '2026-10-26 10:00:00', '2026-10-26 10:05:00', '2026-10-26 10:10:00', 'not json')
                """, sNew, dev, slipNew);

        UUID trace = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO pc_trace_events (event_uid, trace_id, slip_id, is_test, browser_id, app_version, event_type,
                                             client_ts, occurred_at, received_at)
                VALUES (?, ?, ?, false, ?, 'v-test', 'TRACE_START', ?, '2026-10-26 10:01:00', '2026-10-26 10:01:00')
                """, UUID.randomUUID(), trace, slipNew, UUID.randomUUID(), ms("2026-10-26T10:01:00"));
        jdbc.update("INSERT INTO print_logs (slip_id, slip_no, print_type, result, error_message, created_at) VALUES "
                + "(?, 990001, 'FIRST', 'SUCCESS', NULL, '2026-10-26 10:06:00'), (?, 990001, 'REPRINT', 'FAILED', '紙切れ', '2026-10-26 10:07:00')",
                slipNew, slipNew);
        jdbc.update("INSERT INTO slip_audit_log (slip_id, slip_no, action, old_data, new_data, created_at) VALUES "
                + "(?, 990001, 'PRINT', '{\"customerName\":\"架空 新客\"}', '{}', '2026-10-26 10:06:00'), "
                + "(?, 990001, 'VOID', '{}', '{\"customerName\":\"架空 新客\"}', '2026-10-26 10:08:00')", slipNew, slipNew);

        JsonNode doc = export("2026-10-26");
        JsonNode sessions = doc.get("counterSessions");
        JsonNode old = null, fresh = null;
        for (JsonNode s : sessions) {
            if (s.get("id").asText().equals(sOld.toString())) old = s;
            if (s.get("id").asText().equals(sNew.toString())) fresh = s;
        }
        assertThat(old).isNotNull();
        assertThat(fresh).isNotNull();
        assertThat(old.get("hadIdDocBefore").asBoolean()).as("前の週に証件あり＝老客").isTrue();
        assertThat(old.get("identityOutcome").asText()).isEqualTo("ONE");
        assertThat(old.get("cancelReason").asText()).isEqualTo("CUSTOMER_LEFT");
        assertThat(old.get("deviceId").asText()).isEqualTo(dev.toString());
        assertThat(fresh.get("hadIdDocBefore").asBoolean()).as("証件は受付の後＝新客（客は伝票側から取る）").isFalse();
        assertThat(fresh.get("identityOutcome").isNull()).as("壊れた JSON でも全体を落とさない").isTrue();
        assertThat(fresh.has("customerId")).isFalse();

        assertThat(doc.get("slipPrints")).hasSize(2);
        assertThat(doc.get("slipPrints").get(1).get("printType").asText()).isEqualTo("REPRINT");
        assertThat(doc.get("slipPrints").get(1).has("errorMessage")).isFalse();
        assertThat(doc.get("slipAudits")).hasSize(2);
        assertThat(doc.get("slipAudits").get(1).get("action").asText()).isEqualTo("VOID");
        assertThat(doc.toString()).as("旧値・新値の客名を書き出さない").doesNotContain("架空 新客");
    }

    @Test
    @DisplayName("撮り直しで created_at が上書きされた老客も老客／テスト証件だけの客は本番受付で新客／古い伝票の過去の印刷・作廃は今日に入れない")
    void customerKindSurvivesRescanAndOldSlipHistoryIsExcluded() throws Exception {
        UUID dev = UUID.fromString("00000000-0000-0000-0000-0000000000d3");
        jdbc.update("""
                INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by)
                VALUES (?, 'テスト端末3', repeat('a',32), repeat('f',64), repeat('0',64), now(), 'test')
                """, dev);
        long rescanned = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('8201', '架空 撮り直し', now(), now()) RETURNING id", Long.class);
        long testOnly = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('8202', '架空 試験証件', now(), now()) RETURNING id", Long.class);
        // 撮り直し: 写しの行は 1 枚だけで、created_at は本受付の後（upsert が上書きした）。最初に取ったのは監査に残る
        long rescannedDoc = jdbc.queryForObject("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, created_at) "
                + "VALUES (?, 'FRONT', 'image/png', 1, repeat('3', 64), ?, 'UPLOAD', '2026-10-27 09:03:00') RETURNING id",
                Long.class, rescanned, new byte[]{1});
        jdbc.update("INSERT INTO customer_id_document_audit (customer_id, document_id, action, document_side, created_at) "
                + "VALUES (?, ?, 'SCAN', 'FRONT', '2026-09-01 10:00:00')", rescanned, rescannedDoc);
        // テスト証件だけ: 写しもテスト・監査はテストの預かりを指す
        long testDoc = jdbc.queryForObject("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, created_at, is_test) "
                + "VALUES (?, 'FRONT', 'image/png', 1, repeat('4', 64), ?, 'UPLOAD', '2026-10-20 09:00:00', TRUE) RETURNING id",
                Long.class, testOnly, new byte[]{1});
        long testIntake = jdbc.queryForObject("INSERT INTO customer_id_document_intake (side, mime, byte_size, sha256, image_bytes, source, created_at, is_test) "
                + "VALUES ('FRONT', 'image/png', 1, repeat('5', 64), ?, 'COUNTER', '2026-10-20 08:59:00', TRUE) RETURNING id",
                Long.class, new byte[]{1});
        jdbc.update("INSERT INTO customer_id_document_audit (customer_id, document_id, intake_id, action, document_side, created_at) "
                + "VALUES (?, ?, ?, 'ATTACH', 'FRONT', '2026-10-20 09:00:00')", testOnly, testDoc, testIntake);
        UUID sRescan = UUID.randomUUID(), sTestOnly = UUID.randomUUID(), sTestMode = UUID.randomUUID();
        for (Object[] r : new Object[][]{{sRescan, rescanned, false}, {sTestOnly, testOnly, false}, {sTestMode, testOnly, true}}) {
            jdbc.update("""
                    INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, status, customer_id, created_at, updated_at, expires_at, test_mode)
                    VALUES (?, ?, 1, 'op', 'CANCELLED', ?, '2026-10-27 09:00:00', '2026-10-27 09:05:00', '2026-10-27 09:10:00', ?)
                    """, r[0], dev, r[1], r[2]);
        }

        // 今日の trace に、今日の伝票と 4 日前の伝票の両方が出る。古い伝票の過去の再印刷・作廃は今日の数に入れない
        long today = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,status,slip_type,is_test) "
                + "VALUES (990101, '2026-10-27 09:20:00', ?, '架空 撮り直し', 'PRINTED', 'PURCHASE', false) RETURNING id", Long.class, rescanned);
        long older = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,status,slip_type,is_test) "
                + "VALUES (990102, '2026-10-23 15:00:00', ?, '架空 撮り直し', 'PRINTED', 'PURCHASE', false) RETURNING id", Long.class, rescanned);
        UUID trace = UUID.randomUUID();
        for (long slip : new long[]{today, older}) {
            jdbc.update("""
                    INSERT INTO pc_trace_events (event_uid, trace_id, slip_id, is_test, browser_id, app_version, event_type,
                                                 client_ts, occurred_at, received_at)
                    VALUES (?, ?, ?, false, ?, 'v-test', 'MILESTONE', ?, '2026-10-27 09:21:00', '2026-10-27 09:21:00')
                    """, UUID.randomUUID(), trace, slip, UUID.randomUUID(), ms("2026-10-27T09:21:00"));
        }
        jdbc.update("INSERT INTO print_logs (slip_id, slip_no, print_type, result, created_at) VALUES "
                + "(?, 990101, 'FIRST', 'SUCCESS', '2026-10-27 09:22:00'), "
                + "(?, 990102, 'FIRST', 'SUCCESS', '2026-10-23 15:01:00'), (?, 990102, 'REPRINT', 'FAILED', '2026-10-23 15:02:00')",
                today, older, older);
        jdbc.update("INSERT INTO slip_audit_log (slip_id, slip_no, action, created_at) VALUES "
                + "(?, 990101, 'PRINT', '2026-10-27 09:22:00'), (?, 990102, 'PRINT', '2026-10-23 15:01:00'), (?, 990102, 'VOID', '2026-10-23 16:00:00')",
                today, older, older);

        JsonNode doc = export("2026-10-27");
        java.util.Map<String, Boolean> kind = new java.util.HashMap<>();
        for (JsonNode s : doc.get("counterSessions")) kind.put(s.get("id").asText(), s.get("hadIdDocBefore").asBoolean());
        assertThat(kind.get(sRescan.toString())).as("写しの行の時刻は上書きされたが、監査に 9 月の SCAN がある＝老客").isTrue();
        assertThat(kind.get(sTestOnly.toString())).as("テストの写し・テストの預かりだけ＝本番受付では新客").isFalse();
        assertThat(kind.get(sTestMode.toString())).as("テスト受付ならテストの証件も数える").isTrue();

        assertThat(doc.get("slipPrints")).hasSize(1);
        assertThat(doc.get("slipPrints").get(0).get("slipId").asLong()).isEqualTo(today);
        assertThat(doc.get("slipAudits")).hasSize(1);
        assertThat(doc.get("slipAudits").get(0).get("slipId").asLong()).isEqualTo(today);
    }
}
