package com.scrapmetalrecycling.migration;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.sql.Date;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 台帳の証件凍結（本人確認記録）の<b>過去分の回填</b>。
 *
 * <p>凍結の移行の手前（V115＝受付端末の削除）まで当てて過去の取引を置き、その後に移行を当てる。
 * 回填は受付に伝票と預かりの両方が結び付いた取引だけ。壊れた読みで移行ごと落とさない。</p>
 *
 * <p>⚠️ 規則 A: 凍結の移行は仮番号。振り直したら {@link #BEFORE} も直す。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("台帳の証明書凍結: 過去分の回填（実 DB・移行の前後）")
class LedgerIdFreezeBackfillMigrationTest {

    /** 凍結の移行の 1 つ手前 */
    private static final String BEFORE = "115";

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ledger_freeze_backfill").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private static long licenseLedger, myNumberLedger, brokenJsonLedger, backSideLedger, noSessionLedger,
            twoSessionsLedger, license, myNumber, newerIntake;

    @BeforeAll
    static void migrateAroundTheBackfill() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").target(BEFORE).load().migrate();
        jdbc = new JdbcTemplate(ds);

        license = intake("FRONT", "運転免許証", "123456789012", "{\"birthDate\":\"1980-04-01\"}");
        licenseLedger = ledgerWithSession(90401, license, LocalDateTime.now().minusDays(3));

        myNumber = intake("FRONT", "マイナンバーカード", "999988887777", "{\"birthDate\":\"1975-01-02\"}");
        myNumberLedger = ledgerWithSession(90402, myNumber, LocalDateTime.now().minusDays(3));

        long broken = intake("FRONT", "運転免許証", "222233334444", "{これは壊れた JSON");
        brokenJsonLedger = ledgerWithSession(90403, broken, LocalDateTime.now().minusDays(3));

        long back = intake("BACK", "運転免許証", null, "{}");
        backSideLedger = ledgerWithSession(90404, back, LocalDateTime.now().minusDays(3));

        noSessionLedger = ledger(90405);

        // 伝票 1 枚に受付が 2 つ: 署名の新しい方を取る（台帳の書き込みと同じ選び方）
        long older = intake("FRONT", "運転免許証", "111111111111", "{\"birthDate\":\"1990-01-01\"}");
        newerIntake = intake("FRONT", "運転免許証", "555555555555", "{\"birthDate\":\"1991-02-03\"}");
        twoSessionsLedger = ledgerWithSession(90406, older, LocalDateTime.now().minusDays(5));
        session(slipOf(twoSessionsLedger), newerIntake, LocalDateTime.now().minusDays(1));

        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
    }

    @Test
    @DisplayName("🔴 過去の取引にも、その時の証明書・生年月日・番号が入る")
    void backfillsPastTransactions() {
        Map<String, Object> r = frozen(licenseLedger);
        assertThat(r.get("id_front_intake_id")).isEqualTo(license);
        assertThat(((Date) r.get("frozen_birth_date")).toLocalDate()).isEqualTo(LocalDate.of(1980, 4, 1));
        assertThat(r.get("frozen_id_doc_no")).isEqualTo("123456789012");
    }

    @Test
    @DisplayName("🔴 マイナンバーカードの番号は回填でも入れない")
    void backfillNeverCopiesAMyNumber() {
        Map<String, Object> r = frozen(myNumberLedger);
        assertThat(r.get("id_front_intake_id")).isEqualTo(myNumber);
        assertThat(r.get("frozen_id_doc_no")).isNull();
    }

    @Test
    @DisplayName("壊れた読みでも移行は通り、生年月日だけ空・番号と写しは入る")
    void brokenOcrJsonDoesNotBreakTheMigration() {
        Map<String, Object> r = frozen(brokenJsonLedger);
        assertThat(r.get("id_front_intake_id")).isNotNull();
        assertThat(r.get("frozen_birth_date")).isNull();
        assertThat(r.get("frozen_id_doc_no")).isEqualTo("222233334444");
    }

    @Test
    @DisplayName("裏面の預かりは「表」として入れない・受付が無い取引は空のまま")
    void backSideAndNoSessionStayEmpty() {
        assertThat(frozen(backSideLedger).get("id_front_intake_id")).isNull();
        assertThat(frozen(noSessionLedger).get("id_front_intake_id")).isNull();
    }

    @Test
    @DisplayName("受付が 2 つある伝票は、署名の新しい方の証明書を取る")
    void picksTheLatestSignedSession() {
        assertThat(frozen(twoSessionsLedger).get("id_front_intake_id")).isEqualTo(newerIntake);
        assertThat(frozen(twoSessionsLedger).get("frozen_id_doc_no")).isEqualTo("555555555555");
    }

    /* ───────── 下ごしらえ（V115 の形で書く） ───────── */

    private static Map<String, Object> frozen(long ledgerId) {
        return jdbc.queryForMap("SELECT id_front_intake_id, frozen_birth_date, frozen_id_doc_no "
                + "FROM slip_legal_ledger WHERE id = ?", ledgerId);
    }

    private static long slipOf(long ledgerId) {
        return jdbc.queryForObject("SELECT slip_id FROM slip_legal_ledger WHERE id = ?", Long.class, ledgerId);
    }

    private static long intake(String side, String docType, String docNo, String ocrJson) {
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, doc_type, doc_no, mime, byte_size, "
                        + " sha256, image_bytes, source, ocr_status, ocr_json, created_at) "
                        + "VALUES ('8888', ?, ?, ?, 'image/jpeg', 3, ?, ?, 'COUNTER', 'DONE', CAST(? AS text), ?) "
                        + "RETURNING id",
                Long.class, side, docType, docNo, "sha-" + UUID.randomUUID(), new byte[]{1, 2, 3},
                ocrJson, LocalDateTime.now());
    }

    private static long ledger(int slipNo) {
        LocalDateTime now = LocalDateTime.now();
        long slipId = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_name, plate_no, operator_name, "
                        + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                        + "VALUES (?, ?, '架空 太郎', '8888', '架空 操作員', 10, 1000, 91, "
                        + " 'PURCHASE', 'PRINTED', 'CASH', ?) RETURNING id",
                Long.class, slipNo, now.minusDays(3), now);
        return jdbc.queryForObject(
                "INSERT INTO slip_legal_ledger (slip_id, slip_no, origin, transacted_on, total_amount, "
                        + " created_at, updated_at) VALUES (?, ?, 'WEB', ?, 1000, ?, ?) RETURNING id",
                Long.class, slipId, slipNo, LocalDate.now().minusDays(3), now, now);
    }

    private static long ledgerWithSession(int slipNo, long intakeId, LocalDateTime signedAt) {
        long ledgerId = ledger(slipNo);
        session(slipOf(ledgerId), intakeId, signedAt);
        return ledgerId;
    }

    private static void session(long slipId, long intakeId, LocalDateTime signedAt) {
        LocalDateTime now = LocalDateTime.now();
        UUID deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, "
                        + " issued_at, issued_by) VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')",
                deviceId, "0".repeat(32), "0".repeat(64),
                deviceId.toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id, step, "
                        + " status, submitted_json, submitted_at, signed_at, collected_at, intake_id, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, 'DONE', 'COMPLETED', '{}', ?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), deviceId, slipId, signedAt, signedAt, signedAt, intakeId,
                signedAt, signedAt, signedAt.plusHours(1));
    }
}
