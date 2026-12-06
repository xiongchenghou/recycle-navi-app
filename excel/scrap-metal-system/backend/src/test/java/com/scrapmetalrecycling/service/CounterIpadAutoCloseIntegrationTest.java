package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.CounterIpadAutoClose;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

/**
 * 裁定 253〔仮番〕（大王 2026-11-10）: PC が印刷を出して 30 秒で iPad の確認済み明細を閉じ、PC の「再表示」で
 * もう一度だけ見せる（実 DB）。66/236「自動で閉じない」を覆す。印刷を出していない確認は従来どおり残る。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("確認済み明細: 印刷を出して 30 秒で閉じる・PC から再表示（実 DB）")
class CounterIpadAutoCloseIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static JdbcTemplate jdbc;
    private static CounterSessionService sessions;
    private UUID device, session;

    private static final String SALE_DISPLAY =
            "{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":65562}}";
    private static final CurrentActor OWNER = new CurrentActor(1L, "owner", "担当", "OPERATOR", Set.of());

    @BeforeAll static void database() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 3, 40);
    }

    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,slips CASCADE");
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        session = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DETAILS','IN_PROGRESS',?,"
                + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '3 minutes')", session, device, SALE_DISPLAY);
    }

    private static CounterDetailConfirmations.SaleSignature sig() {
        byte[] png = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 1, 2, 3};
        return CounterDetailConfirmations.decodeSignature(Base64.getEncoder().encodeToString(png), 700, 240, 30, 2);
    }

    private String status(UUID id) {
        return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?", String.class, id);
    }

    private String closedReason(UUID id) {
        return jdbc.queryForObject("SELECT closed_reason FROM counter_detail_confirmations WHERE session_id=?", String.class, id);
    }

    /** 30 秒が過ぎたことにする */
    private void timeUp(UUID id) {
        jdbc.update("UPDATE counter_detail_confirmations SET auto_close_at = auto_close_at - interval '31 seconds' WHERE session_id=?", id);
    }

    private void openShift() {
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','777777','検証',1,CURRENT_TIMESTAMP)", UUID.randomUUID());
        UUID shift = jdbc.queryForObject("SELECT id FROM counter_shifts WHERE closed_at IS NULL LIMIT 1", UUID.class);
        jdbc.update("UPDATE counter_devices SET shift_id=?, last_seen_at=CURRENT_TIMESTAMP WHERE id=?", shift, device);
    }

    /** 確認済みの買取（COMPLETED のまま iPad に常駐） */
    private UUID confirmedPurchase() {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);
        UUID p = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "submitted_json,submitted_at,collected_at,details_confirmed_at,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DONE',"
                + "'COMPLETED','{\"mode\":\"PURCHASE\",\"detailsSync\":{\"rev\":\"r1\",\"confirmedRev\":\"r1\"}}','{\"x\":1}',CURRENT_TIMESTAMP,"
                + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP + interval '3 minutes')", p, device);
        CounterDetailConfirmations.recordPurchase(jdbc, p, device, "r1", 1000L, LocalDateTime.now());
        return p;
    }

    @Test @DisplayName("印刷を出していない確認は閉じない（従来どおり）。確認が無い受付に印刷を出しても何も刻まない")
    void notPrintedStays() {
        assertThat(sessions.markPrintSent(session, OWNER)).as("確認前は刻まない").isFalse();
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.sweep();
        assertThat(sessions.claimPending(device)).isPresent();
        assertThat(status(session)).isEqualTo("IN_PROGRESS");
        var view = sessions.detailConfirmationView(session).orElseThrow();
        assertThat(view.ipadShowing()).isTrue();
        assertThat(view.autoCloseInMs()).isNull();
        assertThat(view.reshowable()).isFalse();
        assertThat(sessions.autoCloseInMs(session)).isNull();
    }

    @Test @DisplayName("販売: 印刷を出すと 30 秒の秒読み → 時間が来たら iPad が閉じ、iPad へは「完了」で返る")
    void saleClosesThirtySecondsAfterPrintSent() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        assertThat(sessions.markPrintSent(session, OWNER)).isTrue();
        var counting = sessions.detailConfirmationView(session).orElseThrow();
        assertThat(counting.ipadShowing()).isTrue();
        assertThat(counting.autoCloseInMs()).isBetween(25_000L, 30_000L);
        assertThat(sessions.autoCloseInMs(session)).isBetween(25_000L, 30_000L);
        assertThat(status(session)).as("秒読み中はまだ出ている").isEqualTo("IN_PROGRESS");

        timeUp(session);
        assertThat(sessions.outcomeOf(session, device)).contains("COMPLETED");
        assertThat(status(session)).isEqualTo("EXPIRED");
        assertThat(closedReason(session)).isEqualTo(CounterIpadAutoClose.CLOSED_AUTO);
        assertThat(sessions.claimPending(device)).as("欢迎页へ戻る").isEmpty();
        var closed = sessions.detailConfirmationView(session).orElseThrow();
        assertThat(closed.ipadShowing()).isFalse();
        assertThat(closed.reshowable()).isTrue();
        assertThat(closed.ipadBusy()).isFalse();
    }

    @Test @DisplayName("iPad が電波の外でも、掃除と PC の問い合わせが時刻どおり閉じる")
    void sweepAndPcViewCloseWithoutIpad() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.markPrintSent(session, OWNER);
        timeUp(session);
        sessions.sweep();
        assertThat(status(session)).isEqualTo("EXPIRED");

        UUID p = confirmedPurchase();
        sessions.markPrintSent(p, OWNER);
        timeUp(p);
        assertThat(sessions.detailConfirmationView(p).orElseThrow().ipadShowing()).isFalse();
        assertThat(closedReason(p)).isEqualTo(CounterIpadAutoClose.CLOSED_AUTO);
    }

    @Test @DisplayName("刷り直すと秒読みが 30 秒へ戻る")
    void reprintRestartsCountdown() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.markPrintSent(session, OWNER);
        jdbc.update("UPDATE counter_detail_confirmations SET auto_close_at = auto_close_at - interval '20 seconds' WHERE session_id=?", session);
        assertThat(sessions.autoCloseInMs(session)).isLessThan(11_000L);
        assertThat(sessions.markPrintSent(session, OWNER)).isTrue();
        assertThat(sessions.autoCloseInMs(session)).isBetween(25_000L, 30_000L);
    }

    @Test @DisplayName("販売の再表示: 同じ明細が iPad に戻り 30 秒で閉じる。確認・署名はそのまま")
    void saleReshow() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.markPrintSent(session, OWNER);
        timeUp(session);
        sessions.sweep();
        long confirmations = jdbc.queryForObject("SELECT COUNT(*) FROM counter_detail_confirmations WHERE session_id=?", Long.class, session);

        sessions.reshowIpad(session, OWNER);
        assertThat(status(session)).isEqualTo("IN_PROGRESS");
        assertThat(sessions.claimPending(device)).hasValueSatisfying(c -> assertThat(c.id()).isEqualTo(session));
        var view = sessions.detailConfirmationView(session).orElseThrow();
        assertThat(view.ipadShowing()).isTrue();
        assertThat(view.hasSignature()).isTrue();
        assertThat(view.autoCloseInMs()).isBetween(25_000L, 30_000L);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_detail_confirmations WHERE session_id=?", Long.class, session))
                .as("確認し直さない（行を足さない）").isEqualTo(confirmations);

        timeUp(session);
        assertThat(sessions.outcomeOf(session, device)).contains("COMPLETED");
        assertThat(status(session)).isEqualTo("EXPIRED");
        assertThat(sessions.detailConfirmationView(session).orElseThrow().reshowable()).as("何度でも").isTrue();
    }

    @Test @DisplayName("買取の再表示: COMPLETED のまま常駐へ戻り 30 秒で閉じる")
    void purchaseReshow() {
        UUID p = confirmedPurchase();
        sessions.markPrintSent(p, OWNER);
        timeUp(p);
        assertThat(sessions.claimPending(device)).isEmpty();
        assertThat(status(p)).isEqualTo("COMPLETED");

        sessions.reshowIpad(p, OWNER);
        var restored = sessions.claimPending(device).orElseThrow();
        assertThat(restored.id()).isEqualTo(p);
        assertThat(restored.step()).isEqualTo("DETAILS");
        assertThat(sessions.autoCloseInMs(p)).isBetween(25_000L, 30_000L);
        timeUp(p);
        assertThat(sessions.claimPending(device)).isEmpty();
    }

    @Test @DisplayName("「印刷成功」で閉じた明細は再表示できる。操作員が自分で閉じた明細は再表示しない")
    void printedCloseIsReshowableButManualCloseIsNot() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.markPrintSent(session, OWNER);
        assertThat(sessions.closeIpadFromPc(session, OWNER, true)).isTrue();
        assertThat(closedReason(session)).isEqualTo(CounterIpadAutoClose.CLOSED_PRINTED);
        assertThat(sessions.outcomeOf(session, device)).contains("COMPLETED");
        assertThat(sessions.detailConfirmationView(session).orElseThrow().reshowable()).isTrue();
        sessions.reshowIpad(session, OWNER);
        assertThat(status(session)).isEqualTo("IN_PROGRESS");

        assertThat(sessions.closeIpadFromPc(session, OWNER)).isTrue();
        assertThat(sessions.detailConfirmationView(session).orElseThrow().reshowable()).isFalse();
        assertThatThrownBy(() -> sessions.reshowIpad(session, OWNER)).isInstanceOf(IllegalStateException.class);
        assertThat(status(session)).isEqualTo("EXPIRED");
    }

    @Test @DisplayName("確認の後で明細が変わったら再表示しない")
    void changedDetailsNotReshowable() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.markPrintSent(session, OWNER);
        timeUp(session);
        sessions.sweep();
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",
                "{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r2\",\"total\":70000}}", session);
        assertThat(sessions.detailConfirmationView(session).orElseThrow().reshowable()).isFalse();
        assertThatThrownBy(() -> sessions.reshowIpad(session, OWNER)).isInstanceOf(IllegalStateException.class);
        assertThat(status(session)).isEqualTo("EXPIRED");
    }

    @Test @DisplayName("秒読み中に次のお客様を渡すと、前の明細はその場で閉じて次が通る。前の明細は「接客中」で再表示できない")
    void nextCustomerWinsDuringCountdown() {
        openShift();
        UUID p = confirmedPurchase();
        // 印刷を出していない常駐は従来どおり次を止める
        assertThatThrownBy(() -> sessions.request(device, 1L, "担当", "tab-next", "7777", null, null, "{\"mode\":\"PURCHASE\"}", null))
                .isInstanceOf(CounterDetailConfirmations.IpadResidentException.class);
        sessions.markPrintSent(p, OWNER);
        UUID next = sessions.request(device, 1L, "担当", "tab-next", "7777", null, null, "{\"mode\":\"PURCHASE\"}", null);
        assertThat(next).isNotNull();
        assertThat(closedReason(p)).isEqualTo(CounterIpadAutoClose.CLOSED_AUTO);

        var view = sessions.detailConfirmationView(p).orElseThrow();
        assertThat(view.reshowable()).isTrue();
        assertThat(view.ipadBusy()).isTrue();
        assertThatThrownBy(() -> sessions.reshowIpad(p, OWNER))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("接客中");
        assertThat(closedReason(p)).as("断ったら何も変えない").isEqualTo(CounterIpadAutoClose.CLOSED_AUTO);

        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", next);
        assertThat(sessions.detailConfirmationView(p).orElseThrow().ipadBusy()).isFalse();
        sessions.reshowIpad(p, OWNER);
        assertThat(sessions.claimPending(device)).hasValueSatisfying(c -> assertThat(c.id()).isEqualTo(p));
    }

    @Test @DisplayName("出ている最中の再表示は秒読みを 30 秒へ戻すだけ")
    void reshowWhileShowingRestartsCountdown() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.reshowIpad(session, OWNER);
        assertThat(sessions.autoCloseInMs(session)).isBetween(25_000L, 30_000L);
        assertThat(status(session)).isEqualTo("IN_PROGRESS");
    }

    @Test @DisplayName("🔴 時刻切れを見つけた直後に刷り直しが秒読みを延ばしたら閉じない（検索と閉じの間の競合・Codex P2）")
    void renewedBetweenFindAndCloseStaysOpen() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.markPrintSent(session, OWNER);
        timeUp(session);
        // 「時刻切れの検索」が返った直後に、別の PC が刷り直して秒読みを 30 秒へ戻した —— を差し込む
        JdbcTemplate racing = new JdbcTemplate(jdbc.getDataSource()) {
            @Override public <T> java.util.List<T> queryForList(String sql, Class<T> type, Object... args) {
                java.util.List<T> rows = super.queryForList(sql, type, args);
                if (sql.contains("auto_close_at <= ?")) sessions.markPrintSent(session, OWNER);
                return rows;
            }
        };
        CounterSessionService raced = new CounterSessionService(racing, new CorporateContactRecorder(racing),
                new CounterIdentityBinder(racing, new CounterIdentityService(racing)), 3, 40);

        assertThat(raced.closeDueResidents(null, session, LocalDateTime.now(CounterSessionService.JST))).isZero();
        assertThat(closedReason(session)).isNull();
        assertThat(status(session)).isEqualTo("IN_PROGRESS");
    }

    @Test @DisplayName("🔴 取引履歴から刷っても 30 秒で閉じる: 伝票 → 受付（1 枚目の slip_id・続きの counter_session_slips）を引いて秒読みを刻む（Codex P2 2026-11-11）")
    void historyPrintStartsCountdownBySlip() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        long first = slip(910001), second = slip(910002), other = slip(910003);
        jdbc.update("UPDATE counter_sessions SET slip_id=? WHERE id=?", first, session);
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,2,CURRENT_TIMESTAMP)", session, second);

        assertThat(sessions.markPrintSentForSlip(other, OWNER)).as("結び付いていない伝票は何もしない").isZero();
        assertThat(sessions.autoCloseInMs(session)).isNull();

        assertThat(sessions.markPrintSentForSlip(second, OWNER)).as("続きの 2 枚目からも引ける").isEqualTo(1);
        assertThat(sessions.autoCloseInMs(session)).isBetween(25_000L, 30_000L);
        jdbc.update("UPDATE counter_detail_confirmations SET auto_close_at=NULL WHERE session_id=?", session);
        assertThat(sessions.markPrintSentForSlip(first, OWNER)).as("1 枚目（slip_id）からも引ける").isEqualTo(1);
        assertThat(sessions.autoCloseInMs(session)).isBetween(25_000L, 30_000L);

        timeUp(session);
        sessions.detailConfirmationView(session);
        assertThat(closedReason(session)).isEqualTo(CounterIpadAutoClose.CLOSED_AUTO);
        assertThat(sessions.markPrintSentForSlip(first, OWNER)).as("閉じた後は刻まない").isZero();
    }

    private long slip(int no) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,plate_no,status,slip_type,is_test) "
                + "VALUES (?,CURRENT_TIMESTAMP,'8888','PRINTED','SALE',FALSE) RETURNING id", Long.class, no);
    }
}
