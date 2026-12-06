package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 台帳を書き換えたら前の内容を追記で残す（V119・大王 2026-09-26 11:3x・施行規則 8 条 3 項）。
 *
 * <p>残すのは<b>値が在った欄が変わった／消えた</b>ときだけ。空だった欄が埋まるのは記録の完成で、
 * 伝票の保存 → 受付の結び付けの流れで毎回起きるので、それまで残すと追記欄が雑音で埋まる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("台帳の書き換えを追記で残す（実 DB）")
class LedgerChangeHistoryIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ledger_changes_test").withUsername("test").withPassword("test");

    private static final ObjectMapper JSON = new ObjectMapper();
    private static JdbcTemplate jdbc;
    private SlipLegalLedgerService ledger;
    private long customerId;
    private long slipId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        // 🔴 1 本の接続で回す（本番は連接池＋取引で同じ接続）。SimpleDriverDataSource は文ごとに新しい接続を開くので、
        //    「誰が」を置いた設定（app.ledger_changed_by）が次の文へ届かず、試験だけが本番と違う形になる
        jdbc = new JdbcTemplate(new org.springframework.jdbc.datasource.SingleConnectionDataSource(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword(), true));
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        jdbc.update("DELETE FROM customer_contacts");
        jdbc.update("DELETE FROM customers");
        LocalDateTime now = LocalDateTime.now();
        customerId = jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, address, created_at, updated_at) "
                        + "VALUES ('架空','8888','架空 太郎','架空県架空市平和町 1-2-3',?,?) RETURNING id",
                Long.class, now, now);
        slipId = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name, "
                        + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                        + "VALUES (90501, ?, ?, '架空 太郎', '8888', '架空 操作員', 10, 1000, 91, "
                        + " 'PURCHASE', 'SAVED', 'CASH', ?) RETURNING id",
                Long.class, LocalDateTime.of(2026, 9, 26, 10, 30), customerId, now);
        ledger = new SlipLegalLedgerService(jdbc);
    }

    @Test
    @DisplayName("初めて書いた時は追記しない（前の内容が無い）")
    void firstWriteRecordsNothing() {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        assertThat(changes()).isEmpty();
    }

    @Test
    @DisplayName("何も変わらない保存し直しは追記しない")
    void unchangedResaveRecordsNothing() {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        assertThat(changes()).isEmpty();
    }

    @Test
    @DisplayName("🔴 値が変わったら、前と後・誰が・いつを 1 行残す")
    void changedValueIsAppended() throws Exception {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        jdbc.update("UPDATE customers SET address = '架空県架空市緑町 4-5-6' WHERE id = ?", customerId);

        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 修正者");

        List<Map<String, Object>> rows = changes();
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).get("changed_by")).isEqualTo("架空 修正者");
        assertThat(rows.get(0).get("changed_at")).isNotNull();
        assertThat(rows.get(0).get("slip_no")).isEqualTo(90501);
        JsonNode c = JSON.readTree(String.valueOf(rows.get(0).get("changes")));
        assertThat(c).hasSize(1);
        assertThat(c.get(0).get("field").asText()).isEqualTo("counterparty_address");
        assertThat(c.get(0).get("before").asText()).isEqualTo("架空県架空市平和町 1-2-3");
        assertThat(c.get(0).get("after").asText()).isEqualTo("架空県架空市緑町 4-5-6");
        // 台帳の行そのものは新しい値（差し替えは続ける。消さないのは前の内容）
        assertThat(jdbc.queryForObject("SELECT counterparty_address FROM slip_legal_ledger WHERE slip_id = ?",
                String.class, slipId)).isEqualTo("架空県架空市緑町 4-5-6");
    }

    @Test
    @DisplayName("🔴 値が消えたら（空に戻ったら）残す")
    void clearedValueIsAppended() throws Exception {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        jdbc.update("UPDATE customers SET address = NULL WHERE id = ?", customerId);

        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");

        JsonNode c = JSON.readTree(String.valueOf(changes().get(0).get("changes")));
        assertThat(c.get(0).get("field").asText()).isEqualTo("counterparty_address");
        assertThat(c.get(0).get("after").isNull()).isTrue();
    }

    @Test
    @DisplayName("空だった欄が埋まっただけ（記録の完成）は追記しない —— 受付を結び付けた後の書き直し")
    void fillingABlankIsNotAChange() {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        session();   // 受付が結び付き、確認方法（空 → 申告および署名）が入る

        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "カウンター受付");

        assertThat(jdbc.queryForObject("SELECT antique_check_method FROM slip_legal_ledger WHERE slip_id = ?",
                String.class, slipId)).as("陽性対照: 欄は実際に埋まった").isNotNull();
        assertThat(changes()).isEmpty();
    }

    @Test
    @DisplayName("1 回の保存で複数の欄が変われば、1 行にまとめる")
    void severalFieldsInOneSaveAreOneRow() throws Exception {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        jdbc.update("UPDATE customers SET address = '架空県別市 7' WHERE id = ?", customerId);
        jdbc.update("UPDATE slips SET total_amount = 2000 WHERE id = ?", slipId);

        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");

        List<Map<String, Object>> rows = changes();
        assertThat(rows).hasSize(1);
        JsonNode c = JSON.readTree(String.valueOf(rows.get(0).get("changes")));
        assertThat(c).extracting(n -> n.get("field").asText())
                .containsExactlyInAnyOrder("counterparty_address", "total_amount");
    }

    @Test
    @DisplayName("2 回直せば 2 行、古い行は消えない（追記専用）")
    void twoEditsAreTwoRows() {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        jdbc.update("UPDATE slips SET total_amount = 2000 WHERE id = ?", slipId);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        jdbc.update("UPDATE slips SET total_amount = 3000 WHERE id = ?", slipId);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");

        assertThat(changes()).hasSize(2);
    }

    @Test
    @DisplayName("誰か分からない経路（旧い呼び方）は「システム」と残す —— 空欄にしない")
    void unknownActorIsNamed() {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.EXCEL);
        jdbc.update("UPDATE slips SET total_amount = 2000 WHERE id = ?", slipId);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.EXCEL);

        assertThat(changes().get(0).get("changed_by")).isEqualTo("システム（EXCEL）");
    }

    /* ───────── どの経路の UPDATE でも残す（A の査読 2026-09-26: 追記は upsert だけでは足りない） ───────── */

    @Test
    @DisplayName("🔴 本人確認の欄（確認結果・理由）を直接書き換えても追記が残る —— 誰が書いたか分からなければ「直接更新」")
    void directUpdateOfTheCheckIsAppended() throws Exception {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        jdbc.update("UPDATE slip_legal_ledger SET check_outcome = 'CONFIRMED', check_reason_text = '理由A' WHERE slip_id = ?", slipId);
        jdbc.update("UPDATE slip_legal_ledger SET check_outcome = 'REJECTED', check_reason_text = '理由B' WHERE slip_id = ?", slipId);

        List<Map<String, Object>> rows = changes();
        assertThat(rows).as("1 回目は空が埋まっただけ・2 回目だけが変更").hasSize(1);
        assertThat(rows.get(0).get("changed_by")).isEqualTo("システム（直接更新）");
        JsonNode c = JSON.readTree(String.valueOf(rows.get(0).get("changes")));
        assertThat(c).extracting(n -> n.get("field").asText())
                .containsExactlyInAnyOrder("check_outcome", "check_reason_text");
    }

    @Test
    @DisplayName("🔴 顧客統合のように customer_id を直接付け替えても追記が残る（CustomerMergeMapper の形）")
    void mergeLikeDirectUpdateIsAppended() throws Exception {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        long other = jdbc.queryForObject("INSERT INTO customers (region, plate_no, name, created_at, updated_at) "
                + "VALUES ('架空','7777','架空 統合先',?,?) RETURNING id", Long.class, LocalDateTime.now(), LocalDateTime.now());
        jdbc.update("UPDATE slip_legal_ledger SET customer_id = ? WHERE customer_id = ?", other, customerId);

        JsonNode c = JSON.readTree(String.valueOf(changes().get(0).get("changes")));
        assertThat(c.get(0).get("field").asText()).isEqualTo("customer_id");
        assertThat(c.get(0).get("after").asText()).isEqualTo(String.valueOf(other));
    }

    /* ───────── 下ごしらえ ───────── */

    private List<Map<String, Object>> changes() {
        return jdbc.queryForList("SELECT c.changed_at, c.changed_by, c.slip_no, c.changes::text AS changes "
                + "FROM slip_legal_ledger_changes c JOIN slip_legal_ledger l ON l.id = c.ledger_id "
                + "WHERE l.slip_id = ? ORDER BY c.id", slipId);
    }

    private void session() {
        LocalDateTime now = LocalDateTime.now();
        UUID deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, "
                        + " issued_at, issued_by) VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')",
                deviceId, "0".repeat(32), "0".repeat(64),
                deviceId.toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id, step, "
                        + " status, submitted_json, submitted_at, signed_at, collected_at, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, 'DONE', 'COMPLETED', '{\"declared\":{}}', ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), deviceId, slipId, now, now, now, now, now, now.plusHours(1));
        // 本物の結び付け（attachSlip）は受付 ↔ 伝票の表にも 1 行書く（V124）。読み手はそちらを引く
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "SELECT id, slip_id, 1, created_at FROM counter_sessions WHERE slip_id IS NOT NULL "
                + "ON CONFLICT DO NOTHING");
    }
}
