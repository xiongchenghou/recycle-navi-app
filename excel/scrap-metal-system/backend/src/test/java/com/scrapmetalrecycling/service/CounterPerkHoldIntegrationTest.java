package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.CounterIpadAutoClose;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.mock;

/**
 * 特典の新版: 客が選び終わるまで、印刷の 30 秒も「印刷成功」も iPad を閉じない（大王 2026-12-09「没选完不自动关」）。
 * 旧版・関・特典の無い受付の閉じ方は 1 つも変えない。店員が閉じる・次のお客様は今までどおりすぐ通る（実 DB）。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("特典の新版: 選び終わるまで iPad を閉じない（実 DB）")
class CounterPerkHoldIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static final CurrentActor OWNER = new CurrentActor(1L, "owner", "担当", "OPERATOR", Set.of());
    private static JdbcTemplate jdbc;
    private static CounterSessionService sessions;
    private static CounterPerkService perks;
    private static CounterPerkChoiceService choices;
    private UUID device, session;

    @BeforeAll static void database() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 3, 40);
        perks = new CounterPerkService(jdbc, mock(PerkNameVoiceService.class));
        choices = new CounterPerkChoiceService(jdbc, sessions, perks);
    }

    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,counter_shifts,slips CASCADE");
        perks.setDisplayMode("NEW", "admin");
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        UUID shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','777777','検証',1,CURRENT_TIMESTAMP)", shift);
        jdbc.update("UPDATE counter_devices SET shift_id=?, last_seen_at=CURRENT_TIMESTAMP WHERE id=?", shift, device);
        session = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(CounterSessionService.JST);
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "signed_at,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DETAILS','IN_PROGRESS',"
                + "'{\"mode\":\"PURCHASE\",\"detailsRev\":\"r1\",\"detailsSync\":{\"rev\":\"r1\",\"total\":120000}}',?,?,?,?)",
                session, device, now, now, now, now.plusMinutes(3));
    }

    private void confirm(boolean perkPending) {
        sessions.confirm(session, device, "{\"identityConfirmed\":true}", "DETAILS", null, null, perkPending);
    }

    private void choose(String value) { choices.customerChoice(session, device, value); }

    private LocalDateTime autoCloseAt() {
        return jdbc.queryForObject("SELECT auto_close_at FROM counter_detail_confirmations WHERE session_id=? "
                + "AND closed_at IS NULL AND invalidated_at IS NULL", LocalDateTime.class, session);
    }

    private String closedReason() {
        return jdbc.queryForObject("SELECT closed_reason FROM counter_detail_confirmations WHERE session_id=? "
                + "ORDER BY confirmed_at DESC LIMIT 1", String.class, session);
    }

    private boolean onIpad() { return CounterDetailConfirmations.active(jdbc, session); }

    private static LocalDateTime later(int seconds) { return LocalDateTime.now(CounterSessionService.JST).plusSeconds(seconds); }

    /** seconds 秒後の世界で、時刻による閉じを走らせる */
    private void closeDueIn(int seconds) { sessions.closeDueResidents(null, null, later(seconds)); }

    private long secondsToClose() {
        return Duration.between(LocalDateTime.now(CounterSessionService.JST), autoCloseAt()).toSeconds();
    }

    private String cue() {
        var cues = choices.cuesOn(device);
        return cues.isEmpty() ? null : cues.getFirst().choice();
    }

    private long ledger() {
        long slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,plate_no,status,slip_type,is_test,payment_method) "
                + "VALUES (910001,CURRENT_TIMESTAMP,'8888','PRINTED','PURCHASE',FALSE,'CASH') RETURNING id", Long.class);
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,CURRENT_TIMESTAMP)", session, slip);
        jdbc.update("UPDATE slips SET ledger_confirmed_at=? WHERE id=?", LocalDateTime.now(CounterSessionService.JST), slip);
        return slip;
    }

    @Test @DisplayName("🔴 確定 → 選ぶ前に印刷: 30 秒では閉じない。選んだ時から 30 秒で閉じる")
    void printedBeforeChoiceWaitsForTheChoice() {
        confirm(false);
        choose(null);
        assertThat(sessions.markPrintSent(session, OWNER)).isTrue();
        closeDueIn(31);
        assertThat(onIpad()).as("選ぶ前は 30 秒で閉じない").isTrue();
        assertThat(sessions.autoCloseInMs(session)).as("選ぶ前は秒読みを出さない（iPad も PC も）").isNull();
        assertThat(sessions.detailConfirmationView(session).orElseThrow().autoCloseInMs()).isNull();

        choose("DECLINED");
        assertThat(secondsToClose()).isBetween(25L, 30L);
        assertThat(sessions.autoCloseInMs(session)).isBetween(25_000L, 30_000L);
        closeDueIn(31);
        assertThat(closedReason()).isEqualTo(CounterIpadAutoClose.CLOSED_AUTO);
    }

    @Test @DisplayName("🔴 署名後に刷る店: 紙が先 → 確定。確定の知らせに「まだ選んでいない」が付いていれば、隙間なしで待つ")
    void printedBeforeConfirmWaitsFromTheVeryConfirm() {
        assertThat(sessions.markPrintSent(session, OWNER)).as("確定前は刻まない").isFalse();
        assertThat(sessions.closeIpadFromPc(session, OWNER, true)).as("確定前の「印刷成功」は何も閉じない").isFalse();
        confirm(true);
        assertThat(cue()).isEqualTo("NONE");
        closeDueIn(31);
        assertThat(sessions.closeIpadFromPc(session, OWNER, true)).as("確定の直後の「印刷成功」でも閉じない").isFalse();
        assertThat(onIpad()).isTrue();
        choose("DECLINED");
        assertThat(secondsToClose()).isBetween(25L, 30L);
    }

    @Test @DisplayName("🔴 紙が先・確定の時は盆がまだ読めていない: 後から届いた「まだ選んでいます」で 30 秒を待ちへ替える")
    void lateNoneStopsTheRunningCountdown() {
        sessions.markPrintSent(session, OWNER);
        confirm(false);
        assertThat(secondsToClose()).isBetween(25L, 30L);
        choose(null);
        closeDueIn(31);
        assertThat(onIpad()).isTrue();
    }

    @Test @DisplayName("🔴 選ぶ前の「印刷成功」では閉じない。印刷の合図が届いていなくても、選べば 30 秒で閉じる")
    void printSuccessBeforeChoiceDoesNotClose() {
        confirm(true);
        assertThat(sessions.closeIpadFromPc(session, OWNER, true)).isFalse();
        assertThat(onIpad()).isTrue();
        choose("OMAKASE");
        assertThat(secondsToClose()).isBetween(25L, 30L);
    }

    @Test @DisplayName("🔴 選んだ直後の「印刷成功」は、選んだ時＋30 秒まで待つ。30 秒を過ぎていれば今までどおりその場で閉じる")
    void printSuccessAfterChoiceKeepsThirtySeconds() {
        confirm(true);
        choose("DECLINED");
        assertThat(sessions.closeIpadFromPc(session, OWNER, true)).isFalse();
        assertThat(secondsToClose()).isBetween(25L, 30L);
        jdbc.update("UPDATE counter_sessions SET display_json = jsonb_set(display_json::jsonb, '{perkChoice,chosenAt}', to_jsonb(?::text))::text WHERE id=?",
                later(-31).toString(), session);
        assertThat(sessions.closeIpadFromPc(session, OWNER, true)).isTrue();
        assertThat(closedReason()).isEqualTo(CounterIpadAutoClose.CLOSED_PRINTED);
    }

    @Test @DisplayName("選び直し・同じ物の押し直しも、その時から 30 秒（iPad と同じ数え方）。PC の札の時刻は同じ物では動かない")
    void pressingAgainRestartsThirtySeconds() {
        confirm(true);
        sessions.markPrintSent(session, OWNER);
        choose("DECLINED");
        var at = choices.cuesOn(device).getFirst().at();
        jdbc.update("UPDATE counter_detail_confirmations SET auto_close_at = auto_close_at - interval '20 seconds' WHERE session_id=?", session);
        choose("DECLINED");
        assertThat(secondsToClose()).isBetween(25L, 30L);
        assertThat(choices.cuesOn(device).getFirst().at()).isEqualTo(at);
    }

    @Test @DisplayName("選んだ後の印刷は、印刷から 30 秒（遅い方）。印刷していなければ選んでも閉じない")
    void choiceThenPrint() {
        confirm(true);
        choose("DECLINED");
        assertThat(autoCloseAt()).isNull();
        closeDueIn(3600);
        assertThat(onIpad()).isTrue();
        sessions.markPrintSent(session, OWNER);
        assertThat(secondsToClose()).isBetween(25L, 30L);
    }

    @Test @DisplayName("🔴 選ぶ前でも、店員の「iPad を閉じる」と次のお客様はすぐ通る")
    void staffAndNextCustomerAreNeverHeldUp() {
        confirm(true);
        sessions.markPrintSent(session, OWNER);
        UUID next = sessions.request(device, 1L, "担当", "tab-next", "7777", null, null, "{\"mode\":\"PURCHASE\"}", null);
        assertThat(next).isNotNull();
        assertThat(onIpad()).isFalse();

        fixture();
        confirm(true);
        assertThat(sessions.closeIpadFromPc(session, OWNER, false)).isTrue();
        assertThat(closedReason()).isEqualTo(CounterDetailConfirmations.CLOSED_BY_PC);
    }

    @Test @DisplayName("🔴 iPad が電波の外で何も言って来ない: 印刷から 10 分で後端が閉じる（受付を開いたままにしない）")
    void silentIpadIsClosedAfterTenMinutes() {
        confirm(true);
        sessions.markPrintSent(session, OWNER);
        closeDueIn(9 * 60);
        assertThat(onIpad()).isTrue();
        closeDueIn(10 * 60 + 1);
        assertThat(onIpad()).isFalse();
    }

    @Test @DisplayName("2 分だれも触らず iPad が自分で閉じた（UNCHOSEN）: 刷ってあれば後端もすぐ閉じ、後から刷れば 30 秒")
    void unchosenReleasesTheHold() {
        confirm(true);
        sessions.markPrintSent(session, OWNER);
        choose("UNCHOSEN");
        closeDueIn(1);
        assertThat(onIpad()).isFalse();
        assertThat(cue()).isEqualTo("UNCHOSEN");

        fixture();
        confirm(true);
        choose("UNCHOSEN");
        sessions.markPrintSent(session, OWNER);
        assertThat(secondsToClose()).isBetween(25L, 30L);
    }

    @Test @DisplayName("🔴 2 分で閉じた後の「再表示」は、iPad が見分けられる印を残す（明細の版は同じなので、印が無いと拾わない）。送り直しでも消えない")
    void reshowLeavesAMarkForTheIpad() {
        confirm(true);
        sessions.markPrintSent(session, OWNER);
        choose("UNCHOSEN");
        closeDueIn(1);
        assertThat(reshownAt()).isNull();
        sessions.reshowIpad(session, OWNER);
        assertThat(onIpad()).isTrue();
        String first = reshownAt();
        assertThat(first).isNotBlank();
        sessions.reshowIpad(session, OWNER);
        assertThat(reshownAt()).as("押すたびに変わる").isNotEqualTo(first);
        String second = reshownAt();
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"detailsRev\":\"r1\",\"detailsTotalYen\":120000,\"ipadReshownAt\":\"x\"}");
        assertThat(reshownAt()).as("サーバだけが書く").isEqualTo(second);
    }

    @Test @DisplayName("🔴 「未選択」で閉じた受付の再表示は、もう一度「まだ選んでいます」から（30 秒で閉じない）。選び終えた受付の再表示は今までどおり 30 秒")
    void reshowAfterUnchosenWaitsAgain() {
        confirm(true);
        sessions.markPrintSent(session, OWNER);
        choose("UNCHOSEN");
        closeDueIn(1);
        sessions.reshowIpad(session, OWNER);
        assertThat(cue()).isEqualTo("NONE");
        closeDueIn(31);
        assertThat(onIpad()).as("選ぶ画面がまた出たので 30 秒では閉じない").isTrue();
        choose("DECLINED");
        closeDueIn(31);
        assertThat(onIpad()).isFalse();
        sessions.reshowIpad(session, OWNER);
        assertThat(secondsToClose()).isBetween(25L, 30L);
    }

    private String reshownAt() {
        return jdbc.queryForObject("SELECT display_json::jsonb->>'ipadReshownAt' FROM counter_sessions WHERE id=?", String.class, session);
    }

    @Test @DisplayName("🔴 選ばないまま閉じたら、PC の札は「まだ選んでいます」で止まらず「未選択」")
    void cueAfterCloseIsUnchosen() {
        confirm(true);
        assertThat(cue()).isEqualTo("NONE");
        sessions.closeIpadFromPc(session, OWNER, false);
        assertThat(cue()).isEqualTo("UNCHOSEN");
    }

    @Test @DisplayName("🔴 改単して送り直したら前の「未選択」を消し、確定し直すと「まだ選んでいます」から。選んだ物は残る")
    void resendDropsTheOldUnchosen() {
        confirm(true);
        choose("UNCHOSEN");
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"detailsRev\":\"r2\",\"detailsTotalYen\":130000}");
        assertThat(cue()).as("送り直した後、確定し直す前").isNull();
        confirm(true);
        assertThat(cue()).isEqualTo("NONE");
        choose("DECLINED");
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"detailsRev\":\"r3\",\"detailsTotalYen\":140000}");
        confirm(false);
        assertThat(cue()).isEqualTo("DECLINED");
    }

    @Test @DisplayName("🔴 「印刷成功」に続けて記入された後でも、客は選べて PC に出る。選ばずに閉じたら札は下りる")
    void choiceAfterLedgerStillReachesThePc() {
        confirm(true);
        sessions.markPrintSent(session, OWNER);
        ledger();
        assertThat(cue()).as("まだ選んでいる間は残す").isEqualTo("NONE");
        choose("DECLINED");
        assertThat(cue()).isEqualTo("DECLINED");
        assertThat(secondsToClose()).isBetween(25L, 30L);

        fixture();
        confirm(true);
        ledger();
        sessions.closeIpadFromPc(session, OWNER, false);
        assertThat(cue()).isNull();

        fixture();
        confirm(true);
        choose("DECLINED");
        ledger();
        assertThat(cue()).as("選んだ後の記入では今までどおり下りる").isNull();
    }

    @ParameterizedTest @ValueSource(strings = {"CLASSIC", "OFF"})
    @DisplayName("旧版・関は今までどおり: 選ばなくても印刷から 30 秒・「印刷成功」はその場で閉じる・選んでも延びない")
    void otherModesAreUnchanged(String mode) {
        perks.setDisplayMode(mode, "admin");
        confirm(false);
        choose(null);
        sessions.markPrintSent(session, OWNER);
        assertThat(secondsToClose()).isBetween(25L, 30L);
        LocalDateTime before = autoCloseAt();
        choose("DECLINED");
        assertThat(autoCloseAt()).isEqualTo(before);
        closeDueIn(31);
        assertThat(closedReason()).isEqualTo(CounterIpadAutoClose.CLOSED_AUTO);

        fixture();
        perks.setDisplayMode(mode, "admin");
        confirm(false);
        choose(null);
        assertThat(sessions.closeIpadFromPc(session, OWNER, true)).isTrue();
        assertThat(cue()).as("旧版の札は閉じても「まだ」のまま").isEqualTo("NONE");
    }

    @Test @DisplayName("新版でも特典を出さない受付（金額不足・月結）は今までどおり 30 秒・「印刷成功」で閉じる")
    void noPerkScreenMeansNoHold() {
        confirm(false);
        sessions.markPrintSent(session, OWNER);
        closeDueIn(31);
        assertThat(closedReason()).isEqualTo(CounterIpadAutoClose.CLOSED_AUTO);

        fixture();
        confirm(false);
        assertThat(sessions.closeIpadFromPc(session, OWNER, true)).isTrue();
        assertThat(closedReason()).isEqualTo(CounterIpadAutoClose.CLOSED_PRINTED);
    }
}
