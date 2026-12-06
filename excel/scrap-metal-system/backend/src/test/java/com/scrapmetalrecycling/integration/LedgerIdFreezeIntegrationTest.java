package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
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
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 本人確認記録のために、台帳の 1 行へ「その取引で読んだ証件」を凍結する（V116・大王 2026-09-26 11:3x）。
 *
 * <p>金属盗対策法の本人確認記録は<b>写し・生年月日・書類の記号番号</b>を要る。顧客側の写しは
 * 次に来た日に上書きされるので、<b>取引ごとに</b>どの写しを見たかを台帳に持つ。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("台帳に取引時点の証明書を凍結する（実 DB）")
class LedgerIdFreezeIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ledger_freeze_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private SlipLegalLedgerService ledger;
    private long slipId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM customer_id_document_audit");
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        LocalDateTime now = LocalDateTime.now();
        slipId = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_name, plate_no, operator_name, "
                        + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                        + "VALUES (90301, ?, '架空 太郎', '8888', '架空 操作員', 10, 1000, 91, "
                        + " 'PURCHASE', 'SAVED', 'CASH', ?) RETURNING id",
                Long.class, LocalDateTime.of(2026, 9, 26, 10, 30), now);
        ledger = new SlipLegalLedgerService(jdbc);
    }

    /* ───────── 凍結する ───────── */

    @Test
    @DisplayName("🔴 受付で読んだ証明書（表）・生年月日・番号が台帳に載る")
    void freezesTheIntakeOfThisTransaction() {
        long intake = intake("FRONT", "運転免許証", "123456789012", "1980-04-01");
        session(intake, "COMPLETED");

        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("id_front_intake_id")).isEqualTo(intake);
        assertThat(((Date) r.get("frozen_birth_date")).toLocalDate()).isEqualTo(LocalDate.of(1980, 4, 1));
        assertThat(r.get("frozen_id_doc_no")).isEqualTo("123456789012");
    }

    @Test
    @DisplayName("🔴 マイナンバーカードの番号は台帳に入れない（番号法 20 条）—— 写しの参照と生年月日は入る")
    void neverFreezesAMyNumber() {
        long intake = intake("FRONT", "マイナンバーカード", "999988887777", "1980-04-01");
        session(intake, "COMPLETED");

        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("id_front_intake_id")).isEqualTo(intake);
        assertThat(r.get("frozen_id_doc_no")).isNull();
        assertThat(r.get("frozen_birth_date")).isNotNull();
    }

    @Test
    @DisplayName("🔴 受付が見えなくなってから保存し直しても、凍結した値は消えない")
    void resavingWithoutTheSessionKeepsTheFrozenValues() {
        long intake = intake("FRONT", "運転免許証", "123456789012", "1980-04-01");
        UUID s = session(intake, "COMPLETED");
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        // 伝票の保存点など、受付を読めない経路からもう一度 upsert が走る
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE id = ?", s);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("id_front_intake_id")).isEqualTo(intake);
        assertThat(r.get("frozen_id_doc_no")).isEqualTo("123456789012");
        assertThat(r.get("frozen_birth_date")).isNotNull();
    }

    @Test
    @DisplayName("受付が無い取引（Excel 経由など）は空のまま —— 推測で埋めない")
    void withoutACounterSessionNothingIsFrozen() {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.EXCEL);

        Map<String, Object> r = row();
        assertThat(r.get("id_front_intake_id")).isNull();
        assertThat(r.get("frozen_birth_date")).isNull();
        assertThat(r.get("frozen_id_doc_no")).isNull();
    }

    @Test
    @DisplayName("受付の預かり番号が指す行が無くても落ちない（外部キーに当てない）")
    void danglingIntakeIdIsIgnored() {
        session(424242L, "COMPLETED");

        assertThat(ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB)).isTrue();
        assertThat(row().get("id_front_intake_id")).isNull();
    }

    /* ───────── 消させない ───────── */

    @Test
    @DisplayName("🔴 台帳に使われた写しは、預かりの削除で消せない（409・理由のコード付き）")
    void intakeUsedByTheLedgerCannotBeDeleted() {
        long intake = intake("FRONT", "運転免許証", "123456789012", "1980-04-01");
        session(intake, "COMPLETED");
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        CustomerIdDocumentIntakeService intakes = new CustomerIdDocumentIntakeService(jdbc,
                new CustomerIdDocumentAuditService(jdbc), null);

        assertThatThrownBy(() -> intakes.delete(intake, admin()))
                .isInstanceOf(IdDocumentException.class)
                .satisfies(e -> assertThat(((IdDocumentException) e).code()).isEqualTo("INTAKE_USED_BY_LEDGER"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id = ?",
                Integer.class, intake)).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 コードを通らない DELETE も DB が止める（ON DELETE RESTRICT）")
    void theDatabaseRefusesToDeleteAReferencedIntake() {
        long intake = intake("FRONT", "運転免許証", "123456789012", "1980-04-01");
        session(intake, "COMPLETED");
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        assertThatThrownBy(() -> jdbc.update("DELETE FROM customer_id_document_intake WHERE id = ?", intake))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    @DisplayName("陽性対照: 台帳に使われていない預かりは従来どおり消せる")
    void unusedIntakeCanStillBeDeleted() {
        long intake = intake("FRONT", "運転免許証", "123456789012", "1980-04-01");
        CustomerIdDocumentIntakeService intakes = new CustomerIdDocumentIntakeService(jdbc,
                new CustomerIdDocumentAuditService(jdbc), null);

        intakes.delete(intake, admin());

        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id = ?",
                Integer.class, intake)).isZero();
    }

    /* ───────── 下ごしらえ ───────── */

    private Map<String, Object> row() {
        return jdbc.queryForMap("SELECT id_front_intake_id, frozen_birth_date, frozen_id_doc_no "
                + "FROM slip_legal_ledger WHERE slip_id = ?", slipId);
    }

    private long intake(String side, String docType, String docNo, String birthDate) {
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, doc_type, doc_no, mime, byte_size, "
                        + " sha256, image_bytes, source, ocr_status, ocr_json, created_at) "
                        + "VALUES ('8888', ?, ?, ?, 'image/jpeg', 3, ?, ?, 'COUNTER', 'DONE', CAST(? AS text), ?) "
                        + "RETURNING id",
                Long.class, side, docType, docNo, "sha-" + UUID.randomUUID(), new byte[]{1, 2, 3},
                "{\"name\":\"架空 太郎\",\"birthDate\":\"" + birthDate + "\"}", LocalDateTime.now());
    }

    private UUID session(Long intakeId, String status) {
        LocalDateTime now = LocalDateTime.now();
        UUID deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, "
                        + " issued_at, issued_by) VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')",
                deviceId, "0".repeat(32), "0".repeat(64),
                deviceId.toString().replace("-", "") + "0".repeat(32), now);
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id, step, "
                        + " status, submitted_json, submitted_at, signed_at, collected_at, intake_id, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, 'DONE', ?, '{\"declared\":{}}', ?, ?, ?, ?, ?, ?, ?)",
                id, deviceId, slipId, status, now, now, now, intakeId, now, now, now.plusHours(1));
        // 本物の結び付け（attachSlip）は受付 ↔ 伝票の表にも 1 行書く（V124）。読み手はそちらを引く
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "SELECT id, slip_id, 1, created_at FROM counter_sessions WHERE slip_id IS NOT NULL "
                + "ON CONFLICT DO NOTHING");
        return id;
    }

    private CurrentActor admin() {
        return new CurrentActor(1L, "admin", "架空 管理者", "ADMIN", Set.of());
    }
}
