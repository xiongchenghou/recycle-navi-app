package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.HonninKakuninPdfService;
import com.scrapmetalrecycling.service.HonninKakuninPrintService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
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

import javax.imageio.ImageIO;
import javax.sql.DataSource;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 本人確認書を刷るたびに監査を残す（大王 2026-09-26 12:1x「每打印一次都记审计（谁、什么时候、哪一张伝票）」）。
 * 証件の写しを紙に出した便は、証件の閲覧としても残す（画像の口と同じ INTAKE_VIEW）。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("本人確認書の印刷の監査（実 DB）")
class HonninKakuninPrintAuditIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("honnin_audit_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private HonninKakuninPrintService print;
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
        jdbc.update("DELETE FROM slip_audit_log");
        jdbc.update("DELETE FROM customer_id_document_audit");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        LocalDateTime now = LocalDateTime.now();
        slipId = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_name, plate_no, operator_name, "
                        + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                        + "VALUES (90701, ?, '架空 太郎', '8888', '架空 操作員', 10, 1000, 91, "
                        + " 'PURCHASE', 'PRINTED', 'CASH', ?) RETURNING id",
                Long.class, now, now);
        ledger = new SlipLegalLedgerService(jdbc);
        print = new HonninKakuninPrintService(new HonninKakuninPdfService(jdbc), jdbc,
                new CustomerIdDocumentAuditService(jdbc));
    }

    @Test
    @DisplayName("🔴 刷ったら 誰が・いつ・どの伝票 を伝票の監査に残す（写しの無い便でも）")
    void everyPrintIsAudited() {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.EXCEL);

        byte[] pdf = print.print(slipId, operator());

        assertThat(pdf).isNotEmpty();
        Map<String, Object> a = jdbc.queryForMap(
                "SELECT slip_no, action, operator_name, operator_id, created_at FROM slip_audit_log WHERE slip_id = ?", slipId);
        assertThat(a.get("action")).isEqualTo("HONNIN_PRINT");
        assertThat(a.get("slip_no")).isEqualTo(90701);
        assertThat(a.get("operator_name")).isEqualTo("架空 操作員");
        assertThat(((Number) a.get("operator_id")).longValue()).isEqualTo(7L);
        assertThat(a.get("created_at")).isNotNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit", Integer.class))
                .as("写しを刷っていない便は証明書の閲覧を残さない").isZero();
    }

    @Test
    @DisplayName("🔴 証明書の写しを刷った便は、証明書の閲覧（INTAKE_VIEW）も残す")
    void printingTheIdImageIsAnIdView() throws Exception {
        long intake = intake();
        session(intake);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");

        print.print(slipId, operator());

        Map<String, Object> a = jdbc.queryForMap(
                "SELECT intake_id, action, detail FROM customer_id_document_audit WHERE intake_id = ?", intake);
        assertThat(a.get("action")).isEqualTo("INTAKE_VIEW");
        assertThat((String) a.get("detail")).contains("本人確認書").contains("90701");
    }

    @Test
    @DisplayName("2 回刷れば 2 行（まとめない）")
    void twoPrintsAreTwoRows() {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.EXCEL);
        print.print(slipId, operator());
        print.print(slipId, operator());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id = ? AND action = 'HONNIN_PRINT'",
                Integer.class, slipId)).isEqualTo(2);
    }

    @Test
    @DisplayName("🔴 2026-09-26 より前の取引は 1 枚刷りでも出さない（刷った記録も残さない）")
    void transactionsBeforeTheStartDateAreRefused() {
        jdbc.update("UPDATE slips SET transaction_date = TIMESTAMP '2026-09-25 10:00' WHERE id = ?", slipId);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.EXCEL);

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> print.print(slipId, operator()))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("2026年9月26日以降");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log", Integer.class)).isZero();
    }

    private CurrentActor operator() {
        return new CurrentActor(7L, "op07", "架空 操作員", "OPERATOR", Set.of());
    }

    private long intake() throws Exception {
        BufferedImage img = new BufferedImage(40, 25, BufferedImage.TYPE_INT_RGB);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        byte[] png = out.toByteArray();
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, doc_type, doc_no, mime, byte_size, "
                        + " sha256, image_bytes, source, ocr_status, ocr_json, created_at) "
                        + "VALUES ('8888', 'FRONT', '運転免許証', '123456789012', 'image/png', ?, ?, ?, 'COUNTER', 'DONE', "
                        + " '{\"birthDate\":\"1980-04-01\"}', ?) RETURNING id",
                Long.class, png.length, "sha-" + UUID.randomUUID(), png, LocalDateTime.now());
    }

    private void session(long intakeId) {
        LocalDateTime now = LocalDateTime.now();
        UUID deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, "
                        + " issued_at, issued_by) VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')",
                deviceId, "0".repeat(32), "0".repeat(64),
                deviceId.toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id, step, "
                        + " status, submitted_json, submitted_at, signed_at, collected_at, intake_id, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, 'DONE', 'COMPLETED', '{\"declared\":{}}', ?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), deviceId, slipId, now, now, now, intakeId, now, now, now.plusHours(1));
        // 本物の結び付け（attachSlip）は受付 ↔ 伝票の表にも 1 行書く（V124）。読み手はそちらを引く
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "SELECT id, slip_id, 1, created_at FROM counter_sessions WHERE slip_id IS NOT NULL "
                + "ON CONFLICT DO NOTHING");
    }
}
