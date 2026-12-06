package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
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
import java.util.Base64;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

/**
 * 明細の確認（V134）: 確認後の iPad は PC が閉じるまで残る（実 DB）。
 * 大王 2026-10-06「直到 PC 关闭」: 印刷・無操作 3 分・日終い以外の掃除で閉じない／PC の「iPad を閉じる」だけが閉じる。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("明細の確認: 確認後は PC が閉じるまで iPad に残る（実 DB）")
class CounterDetailConfirmationIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static JdbcTemplate jdbc;
    private static CounterSessionService sessions;
    private UUID device, session;

    private static final String SALE_DISPLAY =
            "{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":65562}}";
    private static final CurrentActor OWNER = new CurrentActor(1L, "owner", "担当", "OPERATOR", Set.of());
    private static final CurrentActor OTHER = new CurrentActor(2L, "other", "別人", "OPERATOR", Set.of());
    private static final CurrentActor ADMIN = new CurrentActor(3L, "admin", "管理者", "ADMIN", Set.of());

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
        session = saleSession(SALE_DISPLAY);
    }

    private UUID saleSession(String display) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                        + "created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DETAILS','IN_PROGRESS',?,"
                        + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '3 minutes')", id, device, display);
        return id;
    }

    private static CounterDetailConfirmations.SaleSignature sig() {
        byte[] png = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 1, 2, 3};
        return CounterDetailConfirmations.decodeSignature(Base64.getEncoder().encodeToString(png), 700, 240, 30, 2);
    }

    private String status(UUID id) {
        return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?", String.class, id);
    }

    private void expireNow(UUID id) {
        jdbc.update("UPDATE counter_sessions SET expires_at = CURRENT_TIMESTAMP - interval '10 minutes' WHERE id=?", id);
    }

    private void markPrinted() {
        long slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,plate_no,operator_name,total_net_weight,"
                + "total_amount,tax_amount,slip_type,status,payment_method,created_at,printed_at) VALUES (90701,CURRENT_TIMESTAMP,'合成',"
                + "'8888','合成担当',10,65562,5960,'SALE','SAVED','CASH',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id", Long.class);
        jdbc.update("UPDATE counter_sessions SET slip_id=? WHERE id=?", slip, session);
    }

    @Test @DisplayName("確認前の販売は従来どおり: 3 分で期限切れ・印刷で解放")
    void unconfirmedSaleKeepsOldBehaviour() {
        expireNow(session);
        sessions.expireStale();
        assertThat(status(session)).isEqualTo("EXPIRED");

        UUID printed = saleSession(SALE_DISPLAY);
        jdbc.update("UPDATE counter_sessions SET status='EXPIRED' WHERE id=?", session);
        session = printed; markPrinted();
        assertThat(sessions.outcomeOf(printed, device)).contains("COMPLETED");
        assertThat(status(printed)).isEqualTo("EXPIRED");
    }

    @Test @DisplayName("確認＋署名した販売は、無操作の期限・印刷・出納掃除のどれでも閉じず、iPad は AWAITING_PC")
    void confirmedSaleStaysAfterExpiryAndPrint() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        expireNow(session);
        sessions.sweep();
        assertThat(status(session)).isEqualTo("IN_PROGRESS");
        markPrinted();
        assertThat(sessions.outcomeOf(session, device)).contains(CounterSessionService.AWAITING_PC);
        assertThat(status(session)).isEqualTo("IN_PROGRESS");
        assertThat(sessions.currentForDevice(device)).isPresent();
        // 本人確認の法定列は書かない
        var row = jdbc.queryForMap("SELECT signed_at, details_confirmed_at, submitted_at, submitted_json FROM counter_sessions WHERE id=?", session);
        assertThat(row.values()).containsOnlyNulls();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_signatures", Integer.class)).isZero();
    }

    @Test @DisplayName("裁定 181 ②: 確認から 5 分たっても PC が閉じなければ device-state に札の材料・閉じたら消える（実 SQL）")
    void residentWaitAfterFiveMinutes() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        jdbc.update("UPDATE counter_detail_confirmations SET confirmed_at = ? WHERE session_id = ?",
                LocalDateTime.now(CounterSessionService.JST).minusMinutes(2), session);
        assertThat(sessions.deviceState(device).residentWait()).isNull();

        jdbc.update("UPDATE counter_detail_confirmations SET confirmed_at = ? WHERE session_id = ?",
                LocalDateTime.now(CounterSessionService.JST).minusMinutes(6), session);
        var wait = sessions.deviceState(device).residentWait();
        assertThat(wait).isNotNull();
        assertThat(wait.sessionId()).isEqualTo(session);
        assertThat(wait.pcTabKey()).isEqualTo("tab");
        assertThat(wait.plateNo()).isEqualTo("8888");
        assertThat(wait.waitedMinutes()).isEqualTo(6);

        assertThat(sessions.closeIpadFromPc(session, OWNER)).isTrue();
        assertThat(sessions.deviceState(device).residentWait()).isNull();
    }

    @Test @DisplayName("裁定 181 ②: 閉じた・古くなった確認は札にしない（受付が生きていても）")
    void closedOrInvalidatedConfirmationIsNoResidentWait() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        LocalDateTime old = LocalDateTime.now(CounterSessionService.JST).minusMinutes(9);
        jdbc.update("UPDATE counter_detail_confirmations SET confirmed_at = ?, closed_at = ?, closed_reason = 'PC_CLOSED' WHERE session_id = ?", old, old, session);
        assertThat(status(session)).isEqualTo("IN_PROGRESS");
        assertThat(sessions.deviceState(device).residentWait()).isNull();

        jdbc.update("UPDATE counter_detail_confirmations SET closed_at = NULL, closed_reason = NULL, invalidated_at = ? WHERE session_id = ?", old, session);
        assertThat(sessions.deviceState(device).residentWait()).isNull();
    }

    @Test @DisplayName("PC が閉じると終端へ落ち、iPad は COMPLETED。二度押しは何もしない")
    void pcCloseReleasesAndIsIdempotent() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        assertThat(sessions.closeIpadFromPc(session, OWNER)).isTrue();
        assertThat(status(session)).isEqualTo("EXPIRED");
        assertThat(sessions.outcomeOf(session, device)).contains("COMPLETED");
        assertThat(sessions.currentForDevice(device)).isEmpty();
        assertThat(sessions.closeIpadFromPc(session, OWNER)).isFalse();
        var view = sessions.detailConfirmationView(session).orElseThrow();
        assertThat(view.ipadShowing()).isFalse();
        assertThat(view.closedReason()).isEqualTo("PC_CLOSED");
    }

    @Test @DisplayName("確認済みで iPad に出たままの受付は、担当でない操作員も閉じられる（誰が閉じたかを残す・本人不在で営業を止めない）")
    void anyOperatorClosesResident() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        assertThat(sessions.closeIpadFromPc(session, OTHER)).isTrue();
        assertThat(CounterDetailConfirmations.active(jdbc, session)).isFalse();
        assertThat(jdbc.queryForObject("SELECT closed_by FROM counter_detail_confirmations WHERE session_id = ?", String.class, session))
                .isEqualTo(OTHER.loginCode());
    }

    @Test @DisplayName("常駐が無い受付は他人が押しても何も変わらない（接客中は閉じられない）")
    void noResidentNothingChanges() {
        String before = jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, session);
        assertThat(sessions.closeIpadFromPc(session, OTHER)).isFalse();
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, session)).isEqualTo(before);
    }

    @Test @DisplayName("古い版・合計の確認は 409 相当で受けない／署名の無い確認は拒む／他端末は拒む")
    void staleOrUnsignedOrForeignConfirmationRefused() {
        assertThatThrownBy(() -> sessions.confirmSaleDetails(session, device, "OLD", 65562L, sig()))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("更新");
        assertThatThrownBy(() -> sessions.confirmSaleDetails(session, device, "r1", 1L, sig()))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.confirmSaleDetails(session, UUID.randomUUID(), "r1", 65562L, sig()))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> CounterDetailConfirmations.decodeSignature("", 700, 240, 30, 2))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CounterDetailConfirmations.decodeSignature(
                Base64.getEncoder().encodeToString("notpng-notpng".getBytes()), 700, 240, 30, 2))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CounterDetailConfirmations.decodeSignature(
                Base64.getEncoder().encodeToString(new byte[]{(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 1}), 700, 240, 0, 0))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_detail_confirmations", Integer.class)).isZero();
    }

    @Test @DisplayName("重ね打ちは 1 行のまま。PC が同じ明細を送り直しても期限は縮まない")
    void duplicateConfirmAndSameRevResendKeepResident() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_detail_confirmations", Integer.class)).isEqualTo(1);
        LocalDateTime before = jdbc.queryForObject("SELECT expires_at FROM counter_sessions WHERE id=?", LocalDateTime.class, session);
        sessions.updateDisplay(session, "{\"mode\":\"SALE\",\"detailsRev\":\"r1\",\"detailsTotalYen\":65562}");
        assertThat(jdbc.queryForObject("SELECT expires_at FROM counter_sessions WHERE id=?", LocalDateTime.class, session)).isEqualTo(before);
        assertThat(CounterDetailConfirmations.active(jdbc, session)).isTrue();
    }

    @Test @DisplayName("PC が明細を直す（版が変わる）と確認は古くなり、確認し直しまで通常の期限に戻る。履歴は残る")
    void changedDetailsInvalidateConfirmation() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.updateDisplay(session, "{\"mode\":\"SALE\",\"detailsRev\":\"r2\",\"detailsTotalYen\":70000}");
        assertThat(CounterDetailConfirmations.active(jdbc, session)).isFalse();
        assertThat(sessions.outcomeOf(session, device)).contains("IN_PROGRESS");
        expireNow(session);
        sessions.expireStale();
        assertThat(status(session)).isEqualTo("EXPIRED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_detail_confirmations WHERE invalidated_at IS NOT NULL", Integer.class)).isEqualTo(1);
    }

    @Test @DisplayName("確認の再取得: 古い版を捨てて新しい版で確認し直せる（有効な行は常に 1 つ）")
    void reconfirmAfterChange() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        sessions.updateDisplay(session, "{\"mode\":\"SALE\",\"detailsRev\":\"r2\",\"detailsTotalYen\":70000}");
        sessions.confirmSaleDetails(session, device, "r2", 70000L, sig());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_detail_confirmations WHERE closed_at IS NULL AND invalidated_at IS NULL", Integer.class)).isEqualTo(1);
        assertThat(CounterDetailConfirmations.activeRevIs(jdbc, session, "r2")).isTrue();
        assertThat(CounterDetailConfirmations.activeRevIs(jdbc, session, "r1")).isFalse();
    }

    @Test @DisplayName("前のお客様が常駐中は次を渡せない。PC が閉じれば渡せる")
    void nextCustomerBlockedUntilClosed() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        assertThat(CounterDetailConfirmations.residentOnDevice(jdbc, device)).isTrue();
        assertThat(CounterDetailConfirmations.residentOnDeviceId(jdbc, device)).contains(session);
        sessions.closeIpadFromPc(session, OWNER);
        assertThat(CounterDetailConfirmations.residentOnDevice(jdbc, device)).isFalse();
    }

    @Test @DisplayName("🔴 買取の常駐中も次を渡せない（販売は liveSessionOn が別に挡むが、買取は COMPLETED なのでこの一道だけ・A 査読 #594 K5）")
    void purchaseResidentBlocksNextRequest() {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','777777','検証',1,CURRENT_TIMESTAMP)", UUID.randomUUID());
        UUID shift = jdbc.queryForObject("SELECT id FROM counter_shifts WHERE closed_at IS NULL LIMIT 1", UUID.class);
        jdbc.update("UPDATE counter_devices SET shift_id=?, last_seen_at=CURRENT_TIMESTAMP WHERE id=?", shift, device);
        UUID p = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "submitted_json,submitted_at,collected_at,details_confirmed_at,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DONE',"
                + "'COMPLETED','{\"mode\":\"PURCHASE\"}','{\"x\":1}',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,"
                + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP + interval '3 minutes')", p, device);
        CounterDetailConfirmations.recordPurchase(jdbc, p, device, "r1", 1000L, LocalDateTime.now());
        assertThatThrownBy(() -> sessions.request(device, 1L, "担当", "tab-next", "7777", null, null, "{\"mode\":\"PURCHASE\"}", null))
                .isInstanceOf(CounterDetailConfirmations.IpadResidentException.class)
                .satisfies(e -> assertThat(((CounterDetailConfirmations.IpadResidentException) e).getResidentSessionId()).isEqualTo(p));
        sessions.closeIpadFromPc(p, OWNER);
        assertThat(sessions.request(device, 1L, "担当", "tab-next", "7777", null, null, "{\"mode\":\"PURCHASE\"}", null)).isNotNull();
    }

    @Test @DisplayName("営業日が替わったら前日の常駐を閉じる（今日のものは閉じない）")
    void staleResidentsCloseAtEndOfBusinessDay() {
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        assertThat(sessions.closeStaleResidents(LocalDateTime.now())).isZero();
        assertThat(sessions.closeStaleResidents(LocalDateTime.now().plusDays(1))).isEqualTo(1);
        assertThat(status(session)).isEqualTo("EXPIRED");
        assertThat(sessions.detailConfirmationView(session).orElseThrow().closedReason()).isEqualTo("SHIFT_END");
        assertThat(sessions.outcomeOf(session, device)).contains("COMPLETED");
    }

    @Test @DisplayName("iPad が再読込・再接続しても、確認済みの常駐へ戻る（買取＝COMPLETED・販売＝IN_PROGRESS）。PC が閉じたら戻らない")
    void reconnectRestoresResidentUntilPcCloses() {
        // 販売
        sessions.confirmSaleDetails(session, device, "r1", 65562L, sig());
        assertThat(sessions.claimPending(device)).hasValueSatisfying(c -> assertThat(c.id()).isEqualTo(session));
        sessions.closeIpadFromPc(session, OWNER);
        assertThat(sessions.claimPending(device)).isEmpty();
        // 買取
        UUID p = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "submitted_json,submitted_at,collected_at,details_confirmed_at,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DONE',"
                + "'COMPLETED','{\"mode\":\"PURCHASE\",\"detailsSync\":{\"rev\":\"r1\",\"confirmedRev\":\"r1\"}}','{\"x\":1}',CURRENT_TIMESTAMP - interval '1 hour',"
                + "CURRENT_TIMESTAMP - interval '1 hour',CURRENT_TIMESTAMP - interval '1 hour',CURRENT_TIMESTAMP - interval '1 hour',"
                + "CURRENT_TIMESTAMP - interval '1 hour',CURRENT_TIMESTAMP - interval '1 hour')", p, device);
        assertThat(sessions.claimPending(device)).as("確認の印が無い買取は戻さない（従来どおり）").isEmpty();
        CounterDetailConfirmations.recordPurchase(jdbc, p, device, "r1", 1000L, LocalDateTime.now());
        var restored = sessions.claimPending(device).orElseThrow();
        assertThat(restored.id()).isEqualTo(p);
        assertThat(restored.step()).isEqualTo("DETAILS");
        assertThat(status(p)).as("読むだけ（行は動かさない）").isEqualTo("COMPLETED");
        sessions.closeIpadFromPc(p, OWNER);
        assertThat(sessions.claimPending(device)).as("PC が閉じたら二度と戻らない").isEmpty();
    }

    /** Q-20261008-19: 確認後（COMPLETED・PC 待ち）に PC が明細を送り直したら、iPad の版の材料（指紋）が動く。同じ中身の再送では動かない */
    @Test @DisplayName("🔴 確認後の PC の明細の再送で指紋が動く（長ポーリングが起きる）・同じ中身では動かない・他端末/非常駐は null")
    void awaitingFingerprintMovesWhenPcResendsDetails() {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);
        UUID p = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "submitted_json,submitted_at,collected_at,details_confirmed_at,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DONE',"
                + "'COMPLETED','{\"mode\":\"PURCHASE\",\"total\":1000}','{\"x\":1}',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,"
                + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", p, device);
        CounterDetailConfirmations.recordPurchase(jdbc, p, device, "r1", 1000L, LocalDateTime.now());
        assertThat(sessions.outcomeOf(p, device)).contains(CounterSessionService.AWAITING_PC);
        String before = sessions.awaitingDisplayFingerprint(p, device);
        assertThat(before).isNotNull().hasSize(32);
        sessions.updateDisplay(p, "{\"mode\":\"PURCHASE\",\"total\":2000}");
        String after = sessions.awaitingDisplayFingerprint(p, device);
        assertThat(after).isNotEqualTo(before);
        sessions.updateDisplay(p, "{\"mode\":\"PURCHASE\",\"total\":2000}");   // 同じ中身の送り直し
        assertThat(sessions.awaitingDisplayFingerprint(p, device)).isEqualTo(after);
        assertThat(sessions.awaitingDisplayFingerprint(p, UUID.randomUUID())).isNull();   // 別端末の受付は見せない
        assertThat(sessions.awaitingDisplayFingerprint(UUID.randomUUID(), device)).isNull();
    }

    @Test @DisplayName("買取: 確認済みの受付（COMPLETED）は、記入・時間では閉じず PC の閉じるだけで COMPLETED")
    void purchaseConfirmedStaysUntilPcCloses() {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);  // 次の客が待っていると従来は譲る
        UUID p = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "submitted_json,submitted_at,collected_at,details_confirmed_at,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DONE',"
                + "'COMPLETED','{\"mode\":\"PURCHASE\"}','{\"x\":1}',CURRENT_TIMESTAMP - interval '1 hour',CURRENT_TIMESTAMP - interval '1 hour',"
                + "CURRENT_TIMESTAMP - interval '1 hour',CURRENT_TIMESTAMP - interval '1 hour',CURRENT_TIMESTAMP - interval '1 hour',"
                + "CURRENT_TIMESTAMP - interval '1 hour')", p, device);
        // 確認の印が無い買取は従来どおり: 最後の動作から N 分過ぎれば iPad を放す
        assertThat(sessions.outcomeOf(p, device)).contains("COMPLETED");
        CounterDetailConfirmations.recordPurchase(jdbc, p, device, "r1", 1000L, LocalDateTime.now());
        assertThat(sessions.outcomeOf(p, device)).contains(CounterSessionService.AWAITING_PC);
        sessions.closeIpadFromPc(p, OWNER);
        assertThat(status(p)).isEqualTo("COMPLETED");
        assertThat(sessions.outcomeOf(p, device)).contains("COMPLETED");
    }
}
