package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 客が明細を確認した後に操作員が明細を直したら、新しい明細で<b>もう一度確認してもらう</b>
 * （大王 2026-09-27 営業中「客人确认的金额必须和最终金额一致」・0 経由）。実 DB で確かめる。
 *
 * <p>明細の状態（最後に送った修訂と合計・客が確認した修訂と合計・確認の記録）は、受付の
 * {@code display_json} の {@code detailsSync}（サーバだけが書く）に持つ。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("明細を直したら客にもう一度確認してもらう（実 DB）")
class CounterDetailsReconfirmIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("details_reconfirm_test").withUsername("test").withPassword("test");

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

    @Test
    @DisplayName("確認の後に同じ内容を送り直しても、客を煩わせない（確認済みのまま）")
    void 同じ内容なら確認済みのまま() throws Exception {
        UUID s = confirmedWith("rev-A", 20000);
        sessions.updateDisplay(s, details("rev-A", 20000));

        assertThat(status(s)).isEqualTo("COMPLETED");
        assertThat(sync(s).path("confirmedRev").asText()).isEqualTo("rev-A");
    }

    @Test
    @DisplayName("🔴 確認の後に明細が変わって送ったら、受付を開き直して確認を取り消す（iPad の確認釦が戻る）")
    void 明細が変われば開き直す() throws Exception {
        UUID s = confirmedWith("rev-A", 20000);

        sessions.updateDisplay(s, details("rev-B", 25000));

        assertThat(status(s)).isEqualTo("IN_PROGRESS");
        assertThat(jdbc.queryForObject("SELECT step FROM counter_sessions WHERE id = ?", String.class, s))
                .isEqualTo("DETAILS");
        assertThat(jdbc.queryForObject("SELECT details_confirmed_at FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, s)).as("旧い確認は数えない").isNull();
        assertThat(sync(s).path("rev").asText()).isEqualTo("rev-B");
        assertThat(sync(s).path("total").asLong()).isEqualTo(25000);
        assertThat(sync(s).path("confirmedRev").asText()).as("確認したのはまだ旧い修訂").isEqualTo("rev-A");
    }

    @Test
    @DisplayName("🔴 拆単: 客が見た修訂と今の修訂が違えば確定しない（見ていない金額を確認済みにしない）。今の修訂なら通る")
    void 見ていない修訂は確定しない() throws Exception {
        UUID s = confirmedWith("rev-A", 20000);
        sessions.updateDisplay(s, details("rev-B", 25000));

        assertThatThrownBy(() -> sessions.confirm(s, deviceId, "{\"declared\":{}}", "DETAILS", null, "rev-A"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("明細が更新されています");
        assertThat(sync(s).path("confirmedRev").asText()).as("旧い確認のまま").isEqualTo("rev-A");
        assertThat(status(s)).isNotEqualTo("COMPLETED");

        sessions.confirm(s, deviceId, "{\"declared\":{}}", "DETAILS", null, "rev-B");
        assertThat(sync(s).path("confirmedRev").asText()).isEqualTo("rev-B");
        assertThat(status(s)).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("🔴 拆単: 署名の無い受付は確定できない（iPad の判断だけに任せない）")
    void 拆単は署名なしで確定しない() throws Exception {
        UUID s = confirmedWith("rev-A", 20000);
        sessions.updateDisplay(s, details("rev-B", 25000).replaceFirst("\\{", "{\"splitTurn\":{\"no\":1,\"of\":2},"));
        jdbc.update("UPDATE counter_sessions SET signed_at = NULL WHERE id = ?", s);

        assertThatThrownBy(() -> sessions.confirm(s, deviceId, "{\"declared\":{}}", "DETAILS", null, "rev-B"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("署名が済んでいません");
        assertThat(status(s)).isNotEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("🔴 開き直した受付を客が確認すると新しい修訂と合計を記録し、確認の記録は 2 行残る。申告は上書きしない")
    void 確認し直しを記録する() throws Exception {
        UUID s = confirmedWith("rev-A", 20000);
        String declaredBefore = jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id = ?",
                String.class, s);
        sessions.updateDisplay(s, details("rev-B", 25000));

        // iPad が再読込していて申告が空でも、先に送った申告を消さない
        sessions.confirm(s, deviceId, "{\"declared\":{}}", "DETAILS");

        assertThat(status(s)).isEqualTo("COMPLETED");
        assertThat(jdbc.queryForObject("SELECT details_confirmed_at FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, s)).isNotNull();
        JsonNode sync = sync(s);
        assertThat(sync.path("confirmedRev").asText()).isEqualTo("rev-B");
        assertThat(sync.path("confirmedTotal").asLong()).isEqualTo(25000);
        assertThat(sync.path("log")).hasSize(2);
        assertThat(sync.path("log").get(0).path("total").asLong()).isEqualTo(20000);
        assertThat(sync.path("log").get(1).path("total").asLong()).isEqualTo(25000);
        assertThat(sync.path("log").get(1).path("at").asText()).isNotBlank();
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id = ?", String.class, s))
                .as("申告は最初に送られたもののまま").isEqualTo(declaredBefore);
    }

    @Test
    @DisplayName("iPad が次のお客様の接客中なら開き直せない（理由を言う・前の受付はそのまま）")
    void 次の客がいれば開き直せない() {
        UUID s = confirmedWith("rev-A", 20000);
        pcClosesIpad(s);   // V134: 確認済みの iPad は PC が閉じるまで次を渡せない
        UUID next = sessions.request(deviceId, 1L, "架空 操作員", "tab-2", "7777", null, null, null, null);
        sessions.claimPending(deviceId);
        assertThat(status(next)).isEqualTo("IN_PROGRESS");

        assertThatThrownBy(() -> sessions.updateDisplay(s, details("rev-B", 25000)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("次のお客様");
        assertThat(status(s)).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("出納帳へ記入した後（売りは印刷した後）は送れない")
    void 記入の後は送れない() {
        UUID s = confirmedWith("rev-A", 20000);
        long slip = slip("PURCHASE", 20000);
        attach(s, slip);
        jdbc.update("UPDATE slips SET status = 'LEDGER_CONFIRMED', ledger_confirmed_at = ? WHERE id = ?",
                LocalDateTime.now(JST), slip);

        assertThatThrownBy(() -> sessions.updateDisplay(s, details("rev-B", 25000)))
                .isInstanceOf(IllegalStateException.class);
        assertThat(status(s)).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("🔴 開き直した受付が無操作で切れても取り消さない（送信済み・未確認へ戻す。申告も残す）")
    void 切れても取り消さない() throws Exception {
        UUID s = confirmedWith("rev-A", 20000);
        sessions.updateDisplay(s, details("rev-B", 25000));
        jdbc.update("UPDATE counter_sessions SET expires_at = ? WHERE id = ?", LocalDateTime.now(JST).minusMinutes(1), s);

        sessions.expireStale();

        assertThat(status(s)).isEqualTo("COMPLETED");
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id = ?", String.class, s))
                .isNotNull();
        assertThat(sync(s).path("confirmedRev").asText()).as("確認は旧い修訂のまま＝未確認").isEqualTo("rev-A");
    }

    @Test
    @DisplayName("門: 客が確認した金額と伝票の金額が一致していれば通す。iPad を使っていない・確認していない伝票も通す")
    void 門は一致なら通す() {
        long plain = slip("PURCHASE", 20000);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, plain)).as("iPad を使っていない").isEmpty();

        UUID s = confirmedWith("rev-A", 20000);
        long slip = slip("PURCHASE", 20000);
        attach(s, slip);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).isEmpty();

        pcClosesIpad(s);   // V134: 確認済みの iPad は PC が閉じるまで次を渡せない
        UUID never = requestedAtDetails();
        long other = slip("PURCHASE", 5000);
        attach(never, other);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, other)).as("まだ一度も確認していない").isEmpty();
    }

    @Test
    @DisplayName("🔴 門: 確認の後に伝票の金額が変わった（送り直していない）なら止めて、両方の金額を言う")
    void 門は金額違いを止める() {
        UUID s = confirmedWith("rev-A", 20000);
        long slip = slip("PURCHASE", 20000);
        attach(s, slip);
        jdbc.update("UPDATE slips SET total_amount = 25000 WHERE id = ?", slip);

        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip).orElseThrow().message())
                .contains("¥20,000").contains("¥25,000").contains("明細を送る");
    }

    @Test
    @DisplayName("🔴 門: 新しい明細を送ったのに客がまだ確認していなければ止める")
    void 門は未確認を止める() {
        UUID s = confirmedWith("rev-A", 20000);
        long slip = slip("PURCHASE", 25000);
        attach(s, slip);
        sessions.updateDisplay(s, details("rev-B", 25000));

        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip).orElseThrow().message())
                .contains("まだ確認");
    }

    @Test
    @DisplayName("🔴 署名なしで強制印刷した伝票（FORCED_PRINT）は、客がまだ確認していなくても・金額が違っても止めない（大王 2026-10-14「绝对强制」）")
    void 強制印刷は門を通す() {
        UUID s = confirmedWith("rev-A", 20000);
        long slip = slip("PURCHASE", 25000);
        attach(s, slip);
        sessions.updateDisplay(s, details("rev-B", 25000));
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).as("対照: 旗が無ければ止まる").isPresent();

        jdbc.update("UPDATE slips SET transaction_profile_choice = ? WHERE id = ?",
                "{\"generatedBy\":\"FORCED_PRINT\",\"forcedBy\":\"架空 操作員\"}", slip);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).isEmpty();
        jdbc.update("UPDATE slips SET total_amount = 30000 WHERE id = ?", slip);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).as("金額違いも").isEmpty();
    }

    @Test
    @DisplayName("🔴 出口: 客が帰った後に明細を直して送った（開き直したまま）→「口頭で確認しました」で記録して通す。iPad も空ける")
    void 口頭確認で通す() throws Exception {
        UUID s = confirmedWith("rev-A", 20000);
        long slip = slip("PURCHASE", 25000);
        attach(s, slip);
        sessions.updateDisplay(s, details("rev-B", 25000));
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).isPresent();

        Long recorded = sessions.recordVerbalConfirmation(slip, "CUSTOMER_LEFT", "", "架空 操作員");

        assertThat(recorded).isEqualTo(25000L);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).as("門は通る").isEmpty();
        assertThat(status(s)).as("開き直したままの受付は送信済みへ戻す（iPad を空ける）").isEqualTo("COMPLETED");
        JsonNode last = sync(s).path("log").get(sync(s).path("log").size() - 1);
        assertThat(last.path("kind").asText()).isEqualTo("VERBAL");
        assertThat(last.path("by").asText()).isEqualTo("架空 操作員");
        assertThat(last.path("reason").asText()).isEqualTo("CUSTOMER_LEFT");
        assertThat(last.path("rev").asText()).isEqualTo("rev-B");
        assertThat(last.path("total").asLong()).isEqualTo(25000);
        assertThat(last.path("at").asText()).isNotBlank();
    }

    @Test
    @DisplayName("🔴 出口: 直したのに送り直していない（金額違い）→ 口頭確認は伝票のいまの金額を記録して通す")
    void 口頭確認は伝票の金額を記録する() throws Exception {
        UUID s = confirmedWith("rev-A", 20000);
        long slip = slip("PURCHASE", 20000);
        attach(s, slip);
        jdbc.update("UPDATE slips SET total_amount = 24000 WHERE id = ?", slip);

        sessions.recordVerbalConfirmation(slip, "IPAD_UNAVAILABLE", "電池切れ", "架空 操作員");

        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slip)).isEmpty();
        assertThat(sync(s).path("confirmedTotal").asLong()).isEqualTo(24000);
        assertThat(sync(s).path("log").get(1).path("note").asText()).isEqualTo("電池切れ");
    }

    @Test
    @DisplayName("出口の形: 理由は必須・「その他」は備考も必須。止められていない伝票には使えない")
    void 口頭確認の形() {
        UUID s = confirmedWith("rev-A", 20000);
        long slip = slip("PURCHASE", 20000);
        attach(s, slip);
        assertThatThrownBy(() -> sessions.recordVerbalConfirmation(slip, "CUSTOMER_LEFT", "", "架空"))
                .as("門に止められていない").isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE slips SET total_amount = 21000 WHERE id = ?", slip);
        assertThatThrownBy(() -> sessions.recordVerbalConfirmation(slip, "OTHER", "  ", "架空"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.recordVerbalConfirmation(slip, "WHATEVER", "x", "架空"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.recordVerbalConfirmation(slip, null, "x", "架空"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("PC の受付条は最後に送った修訂と、客が確認した修訂・合計を読める（送信済みを再読込で失わない）")
    void PCは修訂を読める() {
        UUID s = confirmedWith("rev-A", 20000);
        sessions.updateDisplay(s, details("rev-B", 25000));

        var d = sessions.find(s).orElseThrow().details();
        assertThat(d.rev()).isEqualTo("rev-B");
        assertThat(d.total()).isEqualTo(25000L);
        assertThat(d.confirmedRev()).isEqualTo("rev-A");
        assertThat(d.confirmedTotal()).isEqualTo(20000L);
    }

    /* ───────── 下ごしらえ ───────── */

    /** PC の「iPad を閉じる」と同じ結果（操作員の資格検査は別の試験が見る） */
    private void pcClosesIpad(UUID session) {
        jdbc.update("UPDATE counter_detail_confirmations SET closed_at = CURRENT_TIMESTAMP, closed_reason = 'PC_CLOSED' "
                + "WHERE session_id = ? AND closed_at IS NULL", session);
    }

    private static String details(String rev, long total) {
        return "{\"items\":[{\"name\":\"上銅\"}],\"total\":\"¥" + String.format("%,d", total)
                + "\",\"detailsRev\":\"" + rev + "\",\"detailsTotalYen\":" + total + "}";
    }

    private UUID requestedAtDetails() {
        UUID s = sessions.request(deviceId, 1L, "架空 操作員", "tab-1", "8888", null, null, null, null);
        sessions.claimPending(deviceId);
        sessions.markStep(s, deviceId, "SIGNATURE", null);
        sessions.markStep(s, deviceId, "DETAILS", null);
        return s;
    }

    private UUID confirmedWith(String rev, long total) {
        UUID s = requestedAtDetails();
        sessions.updateDisplay(s, details(rev, total));
        sessions.confirm(s, deviceId, "{\"declared\":{\"name\":\"架空 太郎\"}}", "DETAILS");
        assertThat(status(s)).isEqualTo("COMPLETED");
        return s;
    }

    private long slip(String type, long total) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,customer_name,status,slip_type,total_amount,tax_amount,"
                + "total_net_weight,transaction_date) VALUES (?, '架空 太郎', 'PRINTED', ?, ?, 0, 10, CURRENT_DATE) "
                + "RETURNING id", Long.class, NEXT_SLIP_NO.getAndIncrement(), type, total);
    }

    /** 本物の attachSlip と同じく、受付の 1 枚目の列と「受付 ↔ 伝票」の表の両方へ結ぶ（V124） */
    private void attach(UUID session, long slipId) {
        jdbc.update("UPDATE counter_sessions SET slip_id = ? WHERE id = ?", slipId, session);
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "VALUES (?, ?, (SELECT COUNT(*) + 1 FROM counter_session_slips WHERE session_id = ?), ?)",
                session, slipId, session, LocalDateTime.now(JST));
    }

    private String status(UUID s) {
        return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, s);
    }

    private JsonNode sync(UUID s) throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?",
                String.class, s)).path("detailsSync");
    }
}
