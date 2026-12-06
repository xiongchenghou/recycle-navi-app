package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.BeforeEach;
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

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 作廃伝票の物理削除は採番序列に<b>触れない</b>（消した番号は欠番のまま・大王 2026-11-05 問答卡）。
 * 印刷した伝票（印刷取消の後も含む）は消さない。
 *
 * <p>歴史: 旧実装は削除で序列を戻していた。表全体の MAX へ戻した頃は、本番の MINVALUE=100000 で setval が失敗し、
 * commit が静かに rollback して<b>画面は成功と言うのに作廃伝票が消えなかった</b>（BOARD #14）。
 * 全部のケースを本番の姿（MINVALUE=100000）で確かめる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=slip-no-sequence-band-test-only-secret-do-not-use",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
        "app.id-document.scan-jobs.sweep.enabled=false",
        "app.id-document.ocr.enabled=false",
        "app.slip.no-floor=100000",
})
@DisplayName("統合: 物理削除しても採番序列は動かさず、印刷した伝票は消さない（旧: 最後の番号だけ戻す（本番の MINVALUE の下で）")
class SlipNoSequenceBandIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("slip_no_band")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired SlipService slipService;
    @Autowired JdbcTemplate jdbc;

    @BeforeEach
    void productionShape() {
        jdbc.update("DELETE FROM slip_no_reservations");
        jdbc.update("DELETE FROM slip_audit_log");
        jdbc.update("DELETE FROM slips");
        // reset-for-golive.sh と同じ張り方（本番の min_value=100000 を実測済み）
        jdbc.execute("ALTER SEQUENCE slip_no_seq MINVALUE 100000 START WITH 100000 RESTART WITH 100000");
    }

    private void seqAt(long lastIssued) {
        jdbc.queryForObject("SELECT setval('slip_no_seq', ?, true)", Long.class, lastIssued);
    }

    private long insertSlip(int slipNo, String status) {
        return jdbc.queryForObject(
                "INSERT INTO slips(slip_no, transaction_date, slip_type, status, total_amount, tax_amount, total_net_weight) "
                        + "VALUES (?, now(), 'PURCHASE', ?, 0, 0, 0) RETURNING id",
                Long.class, slipNo, status);
    }

    private boolean exists(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM slips WHERE id = ?", Long.class, id) == 1L;
    }

    /** 序列を進めずに「次に出る番号」を読む（nextval すると次のケースの前提が崩れる） */
    private long nextToIssue() {
        return jdbc.queryForObject(
                "SELECT last_value + CASE WHEN is_called THEN 1 ELSE 0 END FROM slip_no_seq", Long.class);
    }

    @Test
    @DisplayName("① Excel の印刷していない作廃伝票を消す → 消える・序列は動かない")
    void deletingExcelSlipLeavesSequenceAlone() {
        seqAt(100031);
        insertSlip(53332, "PRINTED");
        long excelVoid = insertSlip(51945, "VOID");

        slipService.permanentDelete(excelVoid, "admin");

        assertThat(exists(excelVoid)).as("🔴 序列に触ると静かに rollback して伝票が消えなかった歴史がある").isFalse();
        assertThat(nextToIssue()).isEqualTo(100032L);
    }

    @Test
    @DisplayName("② 最後に払い出した番号を消しても回収しない（Web 帯がそれ 1 枚でも）")
    void deletingLastIssuedDoesNotReclaim() {
        seqAt(100032);
        insertSlip(53332, "PRINTED");
        long only = insertSlip(100032, "VOID");

        slipService.permanentDelete(only, "admin");

        assertThat(exists(only)).isFalse();
        assertThat(nextToIssue()).as("消した番号は欠番のまま。次は 1 つ先").isEqualTo(100033L);
    }

    @Test
    @DisplayName("③ 途中の番号を消しても序列はそのまま")
    void deletingMiddleLeavesSequenceAlone() {
        seqAt(100033);
        long middle = insertSlip(100032, "VOID");
        insertSlip(100033, "PRINTED");

        slipService.permanentDelete(middle, "admin");

        assertThat(exists(middle)).isFalse();
        assertThat(nextToIssue()).isEqualTo(100034L);
    }

    @Test
    @DisplayName("一括: 末尾から続けて消しても回収しない")
    void batchDeleteDoesNotReclaim() {
        seqAt(100034);
        insertSlip(100032, "PRINTED");
        long a = insertSlip(100033, "VOID");
        long b = insertSlip(100034, "VOID");

        assertThat(slipService.batchPermanentDelete(java.util.List.of(a, b), "admin")).isEqualTo(2);

        assertThat(exists(a)).isFalse();
        assertThat(exists(b)).isFalse();
        assertThat(nextToIssue()).isEqualTo(100035L);
    }

    @Test
    @DisplayName("🔴 消した番号の残り予約があっても、次の採番で同じ番号が出ない")
    void deletedNumberIsNotIssuedAgainThroughLeftoverReservation() {
        seqAt(100032);
        long only = insertSlip(100032, "VOID");
        jdbc.update("INSERT INTO slip_no_reservations(slip_no, reserved_at) VALUES (100032, now() - interval '2 days')");

        slipService.permanentDelete(only, "admin");

        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_no_reservations WHERE slip_no = 100032", Long.class))
                .as("予約が残ると失効予約の再利用で番号が戻る").isZero();
    }

    private void assertRefused(long id) {
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> slipService.permanentDelete(id, "admin"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("印刷した伝票");
        assertThat(exists(id)).isTrue();
    }

    @Test
    @DisplayName("🔴 PRINT の監査がある作廃伝票は消せない（印刷取消で printed_at が消えた形）")
    void printAuditRefuses() {
        long id = insertSlip(100040, "VOID");
        jdbc.update("INSERT INTO slip_audit_log(slip_id, slip_no, action) VALUES (?, 100040, 'PRINT')", id);
        assertRefused(id);
    }

    @Test
    @DisplayName("🔴 Excel の形（監査なし・printed_at だけ）の作廃伝票は消せない")
    void printedAtRefuses() {
        long id = insertSlip(51946, "VOID");
        jdbc.update("UPDATE slips SET printed_at = now() WHERE id = ?", id);
        assertRefused(id);
    }

    @Test
    @DisplayName("作廃前の状態が印刷済みの伝票は消せない")
    void previousStatusRefuses() {
        long id = insertSlip(51947, "VOID");
        jdbc.update("UPDATE slips SET previous_status = 'LEDGER_CONFIRMED' WHERE id = ?", id);
        assertRefused(id);
    }

    @Test
    @DisplayName("成功の印刷記録がある伝票は消せない・飛ばし／失敗の記録だけなら消せる")
    void printLogSuccessRefusesButSkippedDoesNot() {
        long printed = insertSlip(100041, "VOID");
        jdbc.update("INSERT INTO print_logs(slip_id, slip_no, print_type, result) VALUES (?, 100041, 'FIRST', 'SUCCESS')", printed);
        assertRefused(printed);

        long skipped = insertSlip(100042, "VOID");
        jdbc.update("INSERT INTO print_logs(slip_id, slip_no, print_type, result) VALUES (?, 100042, 'FIRST', 'SKIPPED')", skipped);
        jdbc.update("INSERT INTO print_logs(slip_id, slip_no, print_type, result) VALUES (?, 100042, 'FIRST', 'FAILED')", skipped);
        slipService.permanentDelete(skipped, "admin");
        assertThat(exists(skipped)).isFalse();
    }

    @Test
    @DisplayName("代理印刷が受理された伝票は消せない（複数枚の依頼の 2 枚目でも）")
    void acceptedAgentJobRefuses() {
        long first = insertSlip(100043, "VOID");
        long second = insertSlip(100044, "VOID");
        jdbc.update("INSERT INTO slip_agent_print_jobs(slip_id, root_slip_id, slip_ids, request_key, status, target_agent_id, pdf_bytes, created_at, expires_at, updated_at) "
                + "VALUES (?, ?, ARRAY[?, ?]::bigint[], 'band-test-1', 'ACCEPTED', 'agent', ''::bytea, now(), now(), now())", first, first, first, second);
        assertRefused(first);
        assertRefused(second);
    }

    @Test
    @DisplayName("一括: 印刷した伝票が混じれば 1 枚も消さない")
    void batchWithPrintedDeletesNothing() {
        long clean = insertSlip(100045, "VOID");
        long printed = insertSlip(100046, "VOID");
        jdbc.update("UPDATE slips SET printed_at = now() WHERE id = ?", printed);

        org.assertj.core.api.Assertions
                .assertThatThrownBy(() -> slipService.batchPermanentDelete(java.util.List.of(clean, printed), "admin"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("No.100046");

        assertThat(exists(clean)).isTrue();
        assertThat(exists(printed)).isTrue();
    }

    @Test
    @DisplayName("画面の釦の材料: 伝票の列が語る物は DTO の everPrinted に出る")
    void dtoCarriesEverPrinted() {
        long clean = insertSlip(100047, "VOID");
        long printed = insertSlip(100048, "VOID");
        jdbc.update("UPDATE slips SET printed_at = now() WHERE id = ?", printed);

        assertThat(slipService.getById(clean).getEverPrinted()).isFalse();
        assertThat(slipService.getById(printed).getEverPrinted()).isTrue();
    }
}
