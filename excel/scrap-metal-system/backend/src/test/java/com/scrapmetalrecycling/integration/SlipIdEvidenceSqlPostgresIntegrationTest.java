package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.util.SlipIdEvidenceSql;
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

import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 証件の 8 態の SQL（{@link SlipIdEvidenceSql#STATE}）を<b>本物の PG15 + Flyway</b>で流す。
 *
 * <p>{@code SlipIdEvidenceSqlTest} は文字列しか見ない。ここは 1 つの態につき 1 枚の伝票を作り、
 * SQL が実際にその態を返すことを確かめる（一覧・絞り込み・統計・CSV はこの 1 本を import して使う —— 1.3 との分担 10-10）。</p>
 *
 * <p>読み口（mapper・service）は証件列の本体の PR に在るので、ここでは {@code FROM slips} に STATE を載せて JDBC で読む。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("証明書の 8 態の SQL（本物の PG15）")
class SlipIdEvidenceSqlPostgresIntegrationTest {

    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final LocalDateTime TXN = LocalDateTime.of(2026, 10, 5, 10, 0);
    static final byte[] BYTES = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xD9};

    @BeforeAll
    static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void reset() {
        jdbc.execute("TRUNCATE slip_visit_verifications, vba_sync_logs, slip_legal_ledger, customer_id_document_intake, "
                + "customer_id_documents, slips, customers CASCADE");
    }

    // ───────── 種まき（合成の値だけ） ─────────

    long customer(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name) VALUES (?) RETURNING id", Long.class, name);
    }

    long slip(int no, Long customerId, String type) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no, transaction_date, customer_id, customer_name, slip_type, status) "
                + "VALUES (?, ?, ?, '合成', ?, 'PRINTED') RETURNING id", Long.class, no, TXN, customerId, type);
    }

    void ledger(long slipId, int no, Long intakeId, String method) {
        jdbc.update("INSERT INTO slip_legal_ledger(slip_id, slip_no, origin, transacted_on, total_amount, id_front_intake_id, "
                        + "antique_check_method, created_at, updated_at) VALUES (?, ?, 'WEB', ?, 1000, ?, ?, ?, ?)",
                slipId, no, TXN.toLocalDate(), intakeId, method, TXN, TXN);
    }

    long intake(String mark) {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake(side, mime, byte_size, sha256, image_bytes, source, "
                        + "ocr_status, doc_type, attached_by_name, created_at) "
                        + "VALUES ('FRONT', 'image/jpeg', ?, ?, ?, 'COUNTER', 'DONE', '運転免許証', ?, ?) RETURNING id",
                Long.class, BYTES.length, "0".repeat(64), BYTES, mark, TXN.minusMinutes(5));
    }

    void document(long customerId, boolean test) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id, side, mime, byte_size, sha256, image_bytes, "
                        + "source, ocr_status, doc_type, is_test, created_at) "
                        + "VALUES (?, 'FRONT', 'image/jpeg', ?, ?, ?, 'UPLOAD', 'DONE', '運転免許証', ?, ?)",
                customerId, BYTES.length, "0".repeat(64), BYTES, test, TXN);
    }

    void visitSnapshot(long slipId, String receptionMode) {
        jdbc.update("INSERT INTO slip_visit_verifications(slip_id, session_id, snapshot_json, recorded_at) "
                + "VALUES (?, ?, CAST(? AS JSONB), ?)", slipId, UUID.randomUUID(),
                "{\"receptionMode\":\"" + receptionMode + "\"}", TXN);
    }

    Map<Long, String> states(List<Long> ids) {
        String in = ids.stream().map(String::valueOf).collect(Collectors.joining(","));
        Map<Long, String> out = new LinkedHashMap<>();
        jdbc.query("SELECT slips.id AS slip_id, " + SlipIdEvidenceSql.STATE + " AS state FROM slips WHERE slips.id IN (" + in + ")",
                rs -> { out.put(rs.getLong("slip_id"), rs.getString("state")); });
        return out;
    }

    // ───────── 態 ─────────

    @Test
    @DisplayName("🔴 8 態: 1 枚ずつ作った伝票に、SQL がその態を返す（普通の受付の控え・テストの写しは化けない）")
    void eachSlipGetsItsState() {
        long c1 = customer("控えあり");
        document(c1, false);
        long cTest = customer("テストの写しだけ");
        document(cTest, true);
        long cNone = customer("何も無い");

        long sale = slip(1, c1, "SALE");
        long thisSlip = slip(2, cNone, "PURCHASE");
        ledger(thisSlip, 2, intake(null), "ID_PRESENTED");
        long reusedByMark = slip(3, cNone, "PURCHASE");
        ledger(reusedByMark, 3, intake(CounterSessionService.REUSED_FRONT_MARK), "DECLARATION_AND_SIGNATURE");
        long reusedByMethod = slip(4, cNone, "PURCHASE");
        ledger(reusedByMethod, 4, intake(null), SlipIdEvidenceSql.REUSED_SIGNATURE_ONLY_METHOD);
        long corpQuick = slip(5, c1, "PURCHASE");
        ledger(corpQuick, 5, null, null);
        visitSnapshot(corpQuick, "CORPORATE_QUICK");
        long standardVisit = slip(6, cNone, "PURCHASE");
        ledger(standardVisit, 6, null, null);
        visitSnapshot(standardVisit, "STANDARD");
        long excel = slip(7, c1, "PURCHASE");
        ledger(excel, 7, null, null);
        jdbc.update("INSERT INTO vba_sync_logs(slip_no, status, source) VALUES (7, 'CREATED', 'web-recovery')");
        long onFile = slip(8, c1, "PURCHASE");
        ledger(onFile, 8, null, null);
        long testDocOnly = slip(9, cTest, "PURCHASE");
        ledger(testDocOnly, 9, null, null);
        long unknown = slip(10, c1, "PURCHASE");
        long nullType = slip(11, cNone, null);
        ledger(nullType, 11, null, "DECLARATION_AND_SIGNATURE");
        long corpByMethod = slip(12, cNone, "PURCHASE");
        ledger(corpByMethod, 12, null, "PC_VISIT_VERIFIED");

        Map<Long, String> got = states(List.of(sale, thisSlip, reusedByMark, reusedByMethod, corpQuick, standardVisit,
                excel, onFile, testDocOnly, unknown, nullType, corpByMethod));

        assertThat(got).containsEntry(sale, "SALE")
                .containsEntry(thisSlip, "THIS_SLIP")
                .containsEntry(reusedByMark, "REUSED")
                .containsEntry(reusedByMethod, "REUSED")
                .containsEntry(corpQuick, "CORP_QUICK")
                .containsEntry(corpByMethod, "CORP_QUICK")
                .containsEntry(standardVisit, "NONE")       // 普通の受付の控えは法人に化けない
                .containsEntry(excel, "EXCEL")
                .containsEntry(onFile, "ON_FILE")
                .containsEntry(testDocOnly, "NONE")         // テストの写しは数えない
                .containsEntry(unknown, "UNKNOWN")          // 台帳の行がまだ無い
                .containsEntry(nullType, "NONE")            // slip_type が NULL は仕入として扱う
                .hasSize(12);
        assertThat(got.values()).allMatch(SlipIdEvidenceSql.ALL::contains);
    }

    @Test
    @DisplayName("先に当たった物が勝つ: この取引の表＋Excel 同期でも THIS_SLIP、法人の控え＋控えの表でも CORP_QUICK")
    void firstMatchWins() {
        long c1 = customer("控えあり");
        document(c1, false);
        long thisAndExcel = slip(21, c1, "PURCHASE");
        ledger(thisAndExcel, 21, intake(null), "ID_PRESENTED");
        jdbc.update("INSERT INTO vba_sync_logs(slip_no, status, source) VALUES (21, 'CREATED', 'excel-vba')");
        long corpAndFile = slip(22, c1, "PURCHASE");
        ledger(corpAndFile, 22, null, "PC_VISIT_VERIFIED");

        Map<Long, String> got = states(List.of(thisAndExcel, corpAndFile));
        assertThat(got).containsEntry(thisAndExcel, "THIS_SLIP").containsEntry(corpAndFile, "CORP_QUICK");
    }
}
