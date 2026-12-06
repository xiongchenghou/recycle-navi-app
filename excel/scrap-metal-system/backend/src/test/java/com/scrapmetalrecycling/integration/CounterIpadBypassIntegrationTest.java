package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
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
import java.time.ZoneId;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 買取で iPad が使えない（故障・電池切れ）とき、署名なしで進める記録（総司令 2026-10-06）。実 DB で確かめる。
 * 受付に display_json.ipadBypass の印を押して受付を畳み、伝票の監査ログ（slip_audit_log）へ伝票番号つきで 1 行残す。
 * 移行は無い。detailsConfirmBlock はこの印を確認済みと同じに通す。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("買取で iPad が使えないとき署名なしで進める記録（実 DB）")
class CounterIpadBypassIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ipad_bypass_test").withUsername("test").withPassword("test");

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final java.util.concurrent.atomic.AtomicInteger NEXT_SLIP_NO =
            new java.util.concurrent.atomic.AtomicInteger(920000);
    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID deviceId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM counter_signatures");
        jdbc.update("DELETE FROM counter_session_slips");
        jdbc.update("DELETE FROM slip_audit_log WHERE action = 'COUNTER_IPAD_UNAVAILABLE'");
        jdbc.update("DELETE FROM slips WHERE slip_no >= 920000");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM counter_shifts");
        jdbc.update("DELETE FROM company_settings");
        jdbc.update("INSERT INTO company_settings (company_name) VALUES ('架空商事')");
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        jdbc.update("UPDATE counter_devices SET last_seen_at = ? WHERE id = ?", LocalDateTime.now(JST), deviceId);
        UUID shiftId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts (id, mode, code, opened_by, opened_by_operator_id, opened_at) "
                + "VALUES (?, 'LIVE', '123456', '架空 管理者', 1, ?)", shiftId, LocalDateTime.now());
        jdbc.update("UPDATE counter_devices SET shift_id = ? WHERE id = ?", shiftId, deviceId);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    private static final CurrentActor OWNER = new CurrentActor(1L, "owner", "担当 太郎", "OPERATOR", Set.of());
    private static final CurrentActor OTHER_OPERATOR = new CurrentActor(2L, "other", "別の 操作員", "OPERATOR", Set.of());
    private static final CurrentActor ADMIN = new CurrentActor(9L, "admin", "管理 者", "ADMIN", Set.of());

    @Test
    @DisplayName("受付に印を押して畳む: 取消・印・iPad が空く。理由・備考・誰が・いつが残る")
    void 受付に印を押して畳む() throws Exception {
        UUID s = running();
        sessions.recordIpadUnavailableFromPc(s, null, "IPAD_UNAVAILABLE", "  電池切れ  ", OWNER);

        assertThat(status(s)).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT cancel_reason FROM counter_sessions WHERE id = ?", String.class, s))
                .isEqualTo("IPAD_UNAVAILABLE");
        JsonNode stamp = bypass(s);
        assertThat(stamp.path("reason").asText()).isEqualTo("IPAD_UNAVAILABLE");
        assertThat(stamp.path("note").asText()).as("前後の空白は除く").isEqualTo("電池切れ");
        assertThat(stamp.path("by").asText()).isEqualTo("担当 太郎");
        assertThat(stamp.path("at").asText()).isNotBlank();
        // 保存前（slipId なし）は伝票の監査行は無い（前端が保存後に足す）
        assertThat(auditCount()).isZero();
        // iPad が空く: 次のお客様の受付を起こせる
        UUID next = sessions.request(deviceId, 1L, "架空 操作員", "tab-2", "7777", null, null, null, null);
        assertThat(status(next)).isIn("PENDING", "IN_PROGRESS");
    }

    @Test
    @DisplayName("🔴 伝票が保存済みなら、伝票番号・理由・操作員・時刻つきで監査ログへ 1 行（同じ伝票へ 2 回目は足さない）")
    void 保存済みなら監査ログへ() throws Exception {
        long slip = slip("PURCHASE", 20000);
        UUID s = running();
        sessions.recordIpadUnavailableFromPc(s, slip, "OTHER", "タブレットが起動しない", OWNER);

        var rows = jdbc.queryForList("SELECT slip_no, action, operator_name, new_data, created_at FROM slip_audit_log WHERE slip_id = ?", slip);
        assertThat(rows).hasSize(1);
        assertThat(rows.getFirst().get("action")).isEqualTo("COUNTER_IPAD_UNAVAILABLE");
        assertThat(rows.getFirst().get("slip_no")).isEqualTo(jdbc.queryForObject("SELECT slip_no FROM slips WHERE id = ?", Integer.class, slip));
        assertThat(rows.getFirst().get("operator_name")).isEqualTo("担当 太郎");
        JsonNode data = JSON.readTree(rows.getFirst().get("new_data").toString());
        assertThat(data.path("reason").asText()).isEqualTo("OTHER");
        assertThat(data.path("note").asText()).isEqualTo("タブレットが起動しない");
        assertThat(data.path("sessionId").asText()).isEqualTo(s.toString());
        assertThat(rows.getFirst().get("created_at")).isNotNull();
        // 受付の無い経路からの再送でも行は増えない
        assertThat(sessions.recordIpadUnavailableForSlip(slip, "OTHER", "再送", OWNER)).isFalse();
        assertThat(auditCount()).isEqualTo(1);
    }

    @Test
    @DisplayName("受付が無い伝票は、伝票の監査ログだけに記録できる（作廃済み・存在しない伝票は断る）")
    void 受付なしは監査ログだけ() {
        long slip = slip("PURCHASE", 20000);
        assertThat(sessions.recordIpadUnavailableForSlip(slip, "IPAD_UNAVAILABLE", "", OWNER)).isTrue();
        assertThat(auditCount()).isEqualTo(1);
        long voided = slip("PURCHASE", 1000);
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", voided);
        assertThatThrownBy(() -> sessions.recordIpadUnavailableForSlip(voided, "IPAD_UNAVAILABLE", "", OWNER))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.recordIpadUnavailableForSlip(987654321L, "IPAD_UNAVAILABLE", "", OWNER))
                .isInstanceOf(com.scrapmetalrecycling.config.ResourceNotFoundException.class);
    }

    @Test
    @DisplayName("🔴 客の確認待ちで止められる伝票は、印があれば門を通る（印が無ければ止まる＝陽性対照）")
    void 門は印があれば通る() {
        UUID s = requestedAtDetails();
        sessions.updateDisplay(s, details("rev-A", 20000));
        sessions.confirm(s, deviceId, "{\"declared\":{\"name\":\"架空 太郎\"}}", "DETAILS"); // 客が rev-A を確認
        sessions.updateDisplay(s, details("rev-B", 25000)); // 明細を直した → 開き直して再確認待ち
        assertThat(status(s)).isEqualTo("IN_PROGRESS");
        long slip = slip("PURCHASE", 25000);
        attach(s, slip);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).as("客はまだ rev-B を確認していない").isPresent();

        sessions.recordIpadUnavailableFromPc(s, null, "IPAD_UNAVAILABLE", "", OWNER);

        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).as("印があれば通す").isEmpty();
    }

    @Test
    @DisplayName("🔴 A の探針: PC が display_json に ipadBypass を混ぜても印は作れない（updateDisplay・request とも剥がす）。門は止まったまま")
    void 偽の印は作れない() throws Exception {
        UUID s = requestedAtDetails();
        sessions.updateDisplay(s, details("rev-A", 20000));
        sessions.confirm(s, deviceId, "{\"declared\":{\"name\":\"架空 太郎\"}}", "DETAILS");
        sessions.updateDisplay(s, details("rev-B", 25000)); // 開き直し＝再確認待ち
        long slip = slip("PURCHASE", 25000);
        attach(s, slip);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).as("陽性対照: 止まっている").isPresent();

        String forged = details("rev-B", 25000).replaceFirst("\\}$", ",\"ipadBypass\":{\"reason\":\"FORGED\",\"by\":\"偽\"}}");
        sessions.updateDisplay(s, forged);

        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).as("偽の印では通らない").isPresent();
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, s))
                .doesNotContain("FORGED").doesNotContain("ipadBypass");
        assertThat(status(s)).as("受付も動いていない").isEqualTo("IN_PROGRESS");
        assertThat(auditCount()).isZero();

        // 受付を起こす入口（request）でも同じ
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE id = ?", s); // iPad を空ける
        UUID created = sessions.request(deviceId, 1L, "架空 操作員", "tab-9", "6666", null, null,
                "{\"mode\":\"PURCHASE\",\"ipadBypass\":{\"reason\":\"FORGED\"}}", null);
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, created))
                .doesNotContain("FORGED").doesNotContain("ipadBypass");
    }

    @Test
    @DisplayName("応答が失われて再送されても成功扱い（畳んだ受付の再押下）。伝票が決まっていれば監査行は 1 行だけ足す")
    void 再送は成功扱い() {
        UUID s = running();
        sessions.recordIpadUnavailableFromPc(s, null, "IPAD_UNAVAILABLE", "", OWNER);
        long slip = slip("PURCHASE", 20000);
        sessions.recordIpadUnavailableFromPc(s, slip, "IPAD_UNAVAILABLE", "", OWNER); // 再送（今度は伝票あり）
        sessions.recordIpadUnavailableFromPc(s, slip, "IPAD_UNAVAILABLE", "", OWNER); // もう 1 回
        assertThat(status(s)).isEqualTo("CANCELLED");
        assertThat(auditCount()).isEqualTo(1);
        // 印の無い取消済みの受付は従来どおり断る（この出口で何かを書き換えさせない）
        UUID plain = running();
        sessions.cancel(plain, "OPERATOR");
        assertThatThrownBy(() -> sessions.recordIpadUnavailableFromPc(plain, null, "IPAD_UNAVAILABLE", "", OWNER))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("販売の伝票には記録できない（受付なしの入口でも）")
    void 販売の伝票は断る() {
        long sale = slip("SALE", 5000);
        assertThatThrownBy(() -> sessions.recordIpadUnavailableForSlip(sale, "IPAD_UNAVAILABLE", "", OWNER))
                .isInstanceOf(IllegalStateException.class);
        assertThat(auditCount()).isZero();
    }

    @Test
    @DisplayName("出口の形: 理由は 2 つだけ・「その他」は備考必須・備考は 200 字まで。何も書き換わらない")
    void 入力の検査() throws Exception {
        UUID s = running();
        assertThatThrownBy(() -> sessions.recordIpadUnavailableFromPc(s, null, null, "x", OWNER))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.recordIpadUnavailableFromPc(s, null, "CUSTOMER_LEFT", "x", OWNER))
                .as("客が帰ったは別の出口の理由").isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.recordIpadUnavailableFromPc(s, null, "OTHER", "   ", OWNER))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.recordIpadUnavailableFromPc(s, null, "OTHER", "あ".repeat(201), OWNER))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(status(s)).as("拒んだら受付は動かない").isIn("PENDING", "IN_PROGRESS");
        assertThat(jdbc.queryForObject("SELECT display_json LIKE '%ipadBypass%' FROM counter_sessions WHERE id = ?", Boolean.class, s)).isFalse();
        sessions.recordIpadUnavailableFromPc(s, null, "OTHER", "あ".repeat(200), OWNER); // 200 字ちょうどは通る
        assertThat(status(s)).isEqualTo("CANCELLED");
    }

    @Test
    @DisplayName("他の操作員の受付は押せない（管理者は押せる）。終わった受付・販売の受付も断る")
    void 権限と状態の検査() {
        UUID s = running();
        assertThatThrownBy(() -> sessions.recordIpadUnavailableFromPc(s, null, "IPAD_UNAVAILABLE", "", OTHER_OPERATOR))
                .isInstanceOf(ForbiddenOperationException.class);
        assertThat(status(s)).isIn("PENDING", "IN_PROGRESS");
        sessions.recordIpadUnavailableFromPc(s, null, "IPAD_UNAVAILABLE", "", ADMIN);
        assertThat(status(s)).isEqualTo("CANCELLED");
        // 同じ印で畳んだ受付への再押下は成功扱い（応答が失われた再送）。印の無い終わった受付は 再送の別テストで断る
        sessions.recordIpadUnavailableFromPc(s, null, "IPAD_UNAVAILABLE", "", ADMIN);
        assertThat(status(s)).isEqualTo("CANCELLED");

        UUID sale = running();
        jdbc.update("UPDATE counter_sessions SET display_json = '{\"mode\":\"SALE\"}' WHERE id = ?", sale);
        assertThatThrownBy(() -> sessions.recordIpadUnavailableFromPc(sale, null, "IPAD_UNAVAILABLE", "", ADMIN))
                .as("販売の受付は明細表示のみ").isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.recordIpadUnavailableFromPc(UUID.randomUUID(), null, "IPAD_UNAVAILABLE", "", ADMIN))
                .isInstanceOf(com.scrapmetalrecycling.config.ResourceNotFoundException.class);
    }

    @Test
    @DisplayName("🔴 PC が添えた伝票はこの受付の伝票でなければならない: 結び付いた別の伝票／車号の違う未結付の伝票は断る（A 審 P2）")
    void 受付の伝票でなければ断る() {
        // 結び付き済み: 別の伝票を添えると断る（受付は畳まれず、監査行も増えない）
        UUID bound = running();
        long mine = slip("PURCHASE", 20000);
        long other = slip("PURCHASE", 30000);
        attach(bound, mine);
        assertThatThrownBy(() -> sessions.recordIpadUnavailableFromPc(bound, other, "IPAD_UNAVAILABLE", "", OWNER))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(status(bound)).isIn("PENDING", "IN_PROGRESS");
        assertThat(auditCount()).isZero();
        sessions.recordIpadUnavailableFromPc(bound, mine, "IPAD_UNAVAILABLE", "", OWNER);
        assertThat(status(bound)).isEqualTo("CANCELLED");
        assertThat(auditCount()).isEqualTo(1);

        // 未結付（署名前に iPad が使えなくなった）: 車号が違えば断る、同じ車号（先頭 0 の違いは同じ）なら通す
        UUID unbound = running(); // 車号 8888
        long wrongPlate = slipWithPlate("1234", "担当 太郎");
        assertThatThrownBy(() -> sessions.recordIpadUnavailableFromPc(unbound, wrongPlate, "IPAD_UNAVAILABLE", "", OWNER))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(status(unbound)).isIn("PENDING", "IN_PROGRESS");
        long samePlate = slipWithPlate("08888", "担当 太郎");
        sessions.recordIpadUnavailableFromPc(unbound, samePlate, "IPAD_UNAVAILABLE", "", OWNER);
        assertThat(status(unbound)).isEqualTo("CANCELLED");
        assertThat(auditCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("受付の無い伝票への記録は、その伝票の操作員本人か管理者だけ（名前の無い伝票は通す）（A 審 P2）")
    void 伝票の操作員本人か管理者だけ() {
        long taroSlip = slipWithPlate("8888", "担当 太郎");
        assertThatThrownBy(() -> sessions.recordIpadUnavailableForSlip(taroSlip, "IPAD_UNAVAILABLE", "", OTHER_OPERATOR))
                .isInstanceOf(ForbiddenOperationException.class);
        assertThat(auditCount()).isZero();
        assertThat(sessions.recordIpadUnavailableForSlip(taroSlip, "IPAD_UNAVAILABLE", "", OWNER)).isTrue();

        long adminTarget = slipWithPlate("8888", "担当 太郎");
        assertThat(sessions.recordIpadUnavailableForSlip(adminTarget, "IPAD_UNAVAILABLE", "", ADMIN)).isTrue();

        long nameless = slip("PURCHASE", 1000); // operator_name 無し（Excel 由来の形）
        assertThat(sessions.recordIpadUnavailableForSlip(nameless, "IPAD_UNAVAILABLE", "", OTHER_OPERATOR)).isTrue();
        assertThat(auditCount()).isEqualTo(3);
    }

    /* ───────── 下ごしらえ ───────── */

    private static String details(String rev, long total) {
        return "{\"items\":[{\"name\":\"上銅\"}],\"total\":\"¥" + String.format("%,d", total)
                + "\",\"detailsRev\":\"" + rev + "\",\"detailsTotalYen\":" + total + "}";
    }

    private UUID running() {
        UUID s = sessions.request(deviceId, 1L, "架空 操作員", "tab-1", "8888", null, null, null, null);
        sessions.claimPending(deviceId);
        return s;
    }

    private UUID requestedAtDetails() {
        UUID s = running();
        sessions.markStep(s, deviceId, "SIGNATURE", null);
        sessions.markStep(s, deviceId, "DETAILS", null);
        return s;
    }

    private long slip(String type, long total) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,customer_name,status,slip_type,total_amount,tax_amount,"
                + "total_net_weight,transaction_date) VALUES (?, '架空 太郎', 'PRINTED', ?, ?, 0, 10, CURRENT_DATE) "
                + "RETURNING id", Long.class, NEXT_SLIP_NO.getAndIncrement(), type, total);
    }

    private long slipWithPlate(String plateNo, String operatorName) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,customer_name,plate_no,operator_name,status,slip_type,total_amount,tax_amount,"
                + "total_net_weight,transaction_date) VALUES (?, '架空 太郎', ?, ?, 'PRINTED', 'PURCHASE', 20000, 0, 10, CURRENT_DATE) "
                + "RETURNING id", Long.class, NEXT_SLIP_NO.getAndIncrement(), plateNo, operatorName);
    }

    private void attach(UUID session, long slipId) {
        jdbc.update("UPDATE counter_sessions SET slip_id = ? WHERE id = ?", slipId, session);
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "VALUES (?, ?, (SELECT COUNT(*) + 1 FROM counter_session_slips WHERE session_id = ?), ?)",
                session, slipId, session, LocalDateTime.now(JST));
    }

    private String status(UUID s) {
        return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, s);
    }

    private JsonNode bypass(UUID s) throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?",
                String.class, s)).path("ipadBypass");
    }

    private int auditCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM slip_audit_log WHERE action = 'COUNTER_IPAD_UNAVAILABLE'", Integer.class);
    }
}
