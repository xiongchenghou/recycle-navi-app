package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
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
import java.time.ZoneId;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 2026-10-29 本番（受付 e033f1de・伝票 102256）: 買取の客が署名して明細の頁（DETAILS）へ入った後、
 * PC が<b>明細を iPad へ送らないまま</b>印刷・出納帳へ記入した。記入で iPad を放す合図（{@code CounterAwaitRelease}）は
 * 客が明細を確認した受付（COMPLETED）しか見ないので、この受付は IN_PROGRESS のまま
 * 明細待ちの上限（12 時間・{@code CounterIdleExpiry.AWAITING_PC_HOURS}）まで残り、配布の門（接客 0 件）を塞いだ。
 * 直近 30 日に同じ形が 6 件（いずれも 12 時間後に期限切れ）。
 *
 * <p>受け取り済み（{@code collected_at}）で、結ばれた伝票が全部決着（買い＝記入・後日払い＝印刷）したら、
 * 次のお客様を渡したときと同じ終わり方（BOARD #38: COMPLETED・submitted_at は受け取った時刻）で閉じる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("記入済みの買取伝票に結ばれた受付は、明細を送っていなくても終わる（実 DB）")
class CounterSettledPurchaseReleaseIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("settled_release_test").withUsername("test").withPassword("test");

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final CurrentActor OPERATOR = new CurrentActor(1L, "owner", "架空 操作員", "OPERATOR", Set.of());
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
        jdbc.update("DELETE FROM counter_session_slips");
        jdbc.update("DELETE FROM counter_signatures");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM counter_shifts");
        jdbc.update("DELETE FROM slips WHERE slip_no >= 880000");
        jdbc.update("UPDATE counter_print_settings SET print_trigger = 'SIGNED' WHERE id = 1");
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by, last_seen_at) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者', ?)",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32),
                LocalDateTime.now(), LocalDateTime.now(JST));
        UUID shiftId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts (id, mode, code, opened_by, opened_by_operator_id, opened_at) "
                + "VALUES (?, 'LIVE', '123456', '架空 管理者', 1, ?)", shiftId, LocalDateTime.now());
        jdbc.update("UPDATE counter_devices SET shift_id = ? WHERE id = ?", shiftId, deviceId);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    @Test
    @DisplayName("🔴 本番の形: 署名・受け取り済み・明細は未送信・伝票は記入済み → 掃除で COMPLETED")
    void ledgerConfirmedSlipEndsTheSession() {
        UUID s = collectedInDetails();
        attach(s, slip(880001, "CASH", true, true));

        sessions.sweep();

        assertThat(status(s)).isEqualTo("COMPLETED");
        assertThat(jdbc.queryForObject("SELECT step FROM counter_sessions WHERE id = ?", String.class, s)).isEqualTo("DONE");
        assertThat(jdbc.queryForObject("SELECT details_confirmed_at FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, s)).as("客は明細を確かめていない —— 刻まない").isNull();
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id = ?", String.class, s))
                .as("署名した申告は残す（法定台帳が読む）").isEqualTo("{\"declared\":{\"name\":\"架空 太郎\"}}");
    }

    @Test
    @DisplayName("iPad が見に来た時点でも閉じる（掃除の 1 分を待たない）")
    void deviceLookClosesIt() {
        UUID s = collectedInDetails();
        attach(s, slip(880002, "CASH", true, true));

        assertThat(sessions.currentForDevice(deviceId)).isEmpty();
        assertThat(sessions.outcomeOf(s, deviceId)).contains("COMPLETED");
    }

    @Test
    @DisplayName("後日払いは印刷で決着（記入は払った日）")
    void payLaterSettlesOnPrint() {
        UUID s = collectedInDetails();
        attach(s, slip(880003, "PAY_LATER", true, false));

        sessions.sweep();

        assertThat(status(s)).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("陽性対照: 印刷しただけ（記入前）の現金伝票では閉じない")
    void printedButNotLedgerKeepsIt() {
        UUID s = collectedInDetails();
        attach(s, slip(880004, "CASH", true, false));

        sessions.sweep();

        assertThat(status(s)).isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("陽性対照: 続き伝票の 1 枚でも未記入なら閉じない")
    void oneUnsettledSlipInBundleKeepsIt() {
        UUID s = collectedInDetails();
        attach(s, slip(880005, "CASH", true, true));
        attach(s, slip(880006, "CASH", true, false));

        sessions.sweep();

        assertThat(status(s)).isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("陽性対照: まだ受け取っていない受付は、伝票が記入済みでも閉じない（客がまだ iPad を触っている）")
    void uncollectedKeepsIt() {
        UUID s = collectedInDetails();
        // submitted_at を入れておく —— 無いと COMPLETED の CHECK が代わりに止め、collected_at の条件を外しても赤くならない
        jdbc.update("UPDATE counter_sessions SET collected_at = NULL, submitted_at = ? WHERE id = ?", LocalDateTime.now(JST), s);
        attach(s, slip(880007, "CASH", true, true));

        sessions.sweep();

        assertThat(status(s)).isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("陽性対照: 確認済みで iPad に常駐している受付は閉じない（閉じるのは PC の「iPad を閉じる」）")
    void residentConfirmationKeepsIt() {
        UUID s = collectedInDetails();
        attach(s, slip(880008, "CASH", true, true));
        jdbc.update("INSERT INTO counter_detail_confirmations (id, session_id, device_id, kind, confirmed_at, confirmed_rev, confirmed_total) "
                + "VALUES (?, ?, ?, 'PURCHASE', ?, ?, 1000)", UUID.randomUUID(), s, deviceId, LocalDateTime.now(JST), "f".repeat(64));

        sessions.sweep();

        assertThat(status(s)).isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("陽性対照: 伝票に結ばれていない受付は閉じない")
    void unattachedKeepsIt() {
        UUID s = collectedInDetails();

        sessions.sweep();

        assertThat(status(s)).isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("V124 より前の形（slip_id だけ・束の行なし）でも、記入済みなら閉じる")
    void legacySlipIdOnlyEndsTheSession() {
        UUID s = collectedInDetails();
        jdbc.update("UPDATE counter_sessions SET slip_id = ? WHERE id = ?", slip(880009, "CASH", true, true), s);

        sessions.sweep();

        assertThat(status(s)).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("陽性対照: 買取の受付に販売伝票が混ざっていれば閉じない（売りの解放は releasePrintedSalesOn の口径）")
    void saleSlipInBundleKeepsIt() {
        UUID s = collectedInDetails();
        attach(s, slip(880010, "CASH", true, true));
        long sale = slip(880011, "CASH", true, true);
        jdbc.update("UPDATE slips SET slip_type = 'SALE' WHERE id = ?", sale);
        attach(s, sale);

        sessions.sweep();

        assertThat(status(s)).isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("🔴 署名後に刷る档（既定）: 明細を iPad へ送ってあれば、記入済みでも閉じない —— 客の確定を待つ（Codex #1854 P1）")
    void signedTriggerKeepsSessionWhoseDetailsWereSent() {
        UUID s = collectedInDetails();
        detailsSent(s);
        attach(s, slip(880011, "CASH", true, true));

        sessions.sweep();

        assertThat(status(s)).as("確定と 30 秒の自動クローズのために IN_PROGRESS のまま").isEqualTo("IN_PROGRESS");
        assertThat(sessions.currentForDevice(deviceId)).as("iPad も明細の頁から落ちない").isPresent();
    }

    @Test
    @DisplayName("署名後に刷る档でも、後日払いを刷っただけで明細を送ってある受付は閉じない")
    void signedTriggerKeepsPrintedPayLaterWhoseDetailsWereSent() {
        UUID s = collectedInDetails();
        detailsSent(s);
        attach(s, slip(880012, "PAY_LATER", true, false));

        sessions.sweep();

        assertThat(status(s)).isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("確認後に刷る档（従来）: 明細を送ってあっても記入で閉じる（これまでの動き）")
    void confirmedTriggerStillReleases() {
        jdbc.update("UPDATE counter_print_settings SET print_trigger = 'CONFIRMED' WHERE id = 1");
        // 刷る時機は数秒だけ写しを持つので、読み直す新しい service で確かめる
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        UUID s = collectedInDetails();
        detailsSent(s);
        attach(s, slip(880013, "CASH", true, true));

        sessions.sweep();

        assertThat(status(s)).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("保存済み伝票の回执にも署名の時刻と刷る時機が載る（読み込み直した PC が署名後の档で判定できる・Codex #1854 P2）")
    void detailsReceiptCarriesSignedAtAndTrigger() {
        UUID s = collectedInDetails();
        detailsSent(s);
        long slipId = slip(880014, "CASH", false, false);
        attach(s, slipId);

        var receipt = sessions.findDetailsReceipt(slipId).orElseThrow();

        assertThat(receipt.signedAt()).isNotNull();
        assertThat(receipt.printTrigger()).isEqualTo("SIGNED");
        assertThat(receipt.details().rev()).isEqualTo("r1");
    }

    @Test
    @DisplayName("🔴 署名後に刷る档: 記入済みの後で明細を撤回しても、iPad が見に来た・掃除だけでは閉じない —— 送り直せる（Codex #1872 P1）")
    void withdrawnAfterSettlementStaysUntilResent() {
        UUID s = collectedInDetails();
        detailsSent(s);
        attach(s, slip(880015, "CASH", true, true));

        sessions.withdrawDetails(s, OPERATOR);
        sessions.sweep();

        assertThat(sessions.currentForDevice(deviceId)).as("iPad は待ちの画面のまま残る").isPresent();
        assertThat(status(s)).isEqualTo("IN_PROGRESS");

        // 直した明細 r2 を送り直す → まだ客の確定待ちなので閉じない
        sessions.updateDisplay(s, "{\"mode\":\"PURCHASE\",\"items\":[{\"name\":\"鉄くず\"}],\"total\":\"¥900\",\"detailsRev\":\"r2\",\"detailsTotalYen\":900}");
        sessions.sweep();

        assertThat(status(s)).isEqualTo("IN_PROGRESS");
        assertThat(detailsSync(s, "rev")).isEqualTo("r2");
        assertThat(detailsSync(s, "withdrawnRev")).as("送り直しで撤回は終わる").isNull();
    }

    @Test
    @DisplayName("撤回中は刷る時機が「確認後」でも閉じない")
    void withdrawnStaysInConfirmedTriggerToo() {
        jdbc.update("UPDATE counter_print_settings SET print_trigger = 'CONFIRMED' WHERE id = 1");
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        UUID s = collectedInDetails();
        detailsSent(s);
        attach(s, slip(880016, "CASH", true, true));

        sessions.withdrawDetails(s, OPERATOR);
        sessions.sweep();

        assertThat(status(s)).isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("刷る時機が「確認後」: 撤回して送り直した版は、客の確定・刷り直しの前には閉じない（送った直後に iPad から消えない）")
    void resentDetailsStayUntilSettledAgainInConfirmedTrigger() {
        jdbc.update("UPDATE counter_print_settings SET print_trigger = 'CONFIRMED' WHERE id = 1");
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        UUID s = collectedInDetails();
        detailsSent(s);
        attach(s, slip(880017, "CASH", true, true));
        sessions.withdrawDetails(s, OPERATOR);
        resend(s, "PURCHASE");

        sessions.sweep();

        assertThat(status(s)).as("r2 は刷っても確かめてもいない").isEqualTo("IN_PROGRESS");

        sessions.markPrintSent(s, OPERATOR); // r2 を刷り直した → 従来の規則へ戻る
        sessions.sweep();
        assertThat(status(s)).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("🔴 販売: 刷った後に撤回 → iPad が見に来ても閉じない → 送り直せる → 刷り直せば従来どおり閉じる（Codex #1875 P2）")
    void withdrawnPrintedSaleStaysUntilReprinted() {
        UUID s = printedSaleWithDetailsSent(880018);
        sessions.withdrawDetails(s, OPERATOR);

        assertThat(sessions.currentForDevice(deviceId)).as("撤回中は待ちの画面のまま残る").isPresent();
        sessions.claimPending(deviceId);
        assertThat(sessions.outcomeOf(s, deviceId)).contains("IN_PROGRESS");
        resend(s, "SALE");
        assertThat(sessions.currentForDevice(deviceId)).as("送り直した版を客が見られる").isPresent();
        assertThat(detailsSync(s, "rev")).isEqualTo("r2");

        sessions.markPrintSent(s, OPERATOR);
        assertThat(sessions.currentForDevice(deviceId)).isEmpty();
        assertThat(status(s)).isEqualTo("EXPIRED");
    }

    @Test
    @DisplayName("送り直した版を口頭で確かめれば（confirmedRev）、刷り直さなくても従来どおり閉じる")
    void resentThenVerballyConfirmedSaleReleases() {
        UUID s = printedSaleWithDetailsSent(880020);
        sessions.withdrawDetails(s, OPERATOR);
        resend(s, "SALE");
        assertThat(sessions.currentForDevice(deviceId)).isPresent();

        jdbc.update("UPDATE counter_sessions SET display_json = jsonb_set(display_json::jsonb, '{detailsSync,confirmedRev}', '\"r2\"')::text WHERE id = ?", s);
        assertThat(sessions.currentForDevice(deviceId)).isEmpty();
    }

    @Test
    @DisplayName("陽性対照: 撤回していない販売は、刷れば iPad が見に来た時点で閉じる")
    void printedSaleWithoutWithdrawalStillReleases() {
        UUID s = printedSaleWithDetailsSent(880019);

        assertThat(sessions.currentForDevice(deviceId)).isEmpty();
        assertThat(status(s)).isEqualTo("EXPIRED");
    }

    private UUID printedSaleWithDetailsSent(long no) {
        UUID s = collectedInDetails();
        jdbc.update("UPDATE counter_sessions SET collected_at = NULL, submitted_json = NULL, display_json = '{\"mode\":\"SALE\","
                + "\"items\":[{\"name\":\"鉄くず\"}],\"detailsSync\":{\"rev\":\"r1\",\"total\":1000,\"printedRev\":\"r1\"}}' WHERE id = ?", s);
        long sale = slip(no, "CASH", true, false);
        jdbc.update("UPDATE slips SET slip_type = 'SALE' WHERE id = ?", sale);
        attach(s, sale);
        return s;
    }

    /** 直した明細 r2 を送り直す */
    private void resend(UUID session, String mode) {
        sessions.updateDisplay(session, "{\"mode\":\"" + mode + "\",\"items\":[{\"name\":\"鉄くず\"}],"
                + "\"total\":\"¥900\",\"detailsRev\":\"r2\",\"detailsTotalYen\":900}");
    }

    /** PC が明細 r1（合計 1000）を iPad へ送った（detailsSync はサーバだけが書く印） */
    private void detailsSent(UUID session) {
        jdbc.update("UPDATE counter_sessions SET display_json = '{\"mode\":\"PURCHASE\",\"details\":{\"rev\":\"r1\",\"total\":1000},"
                + "\"detailsSync\":{\"rev\":\"r1\",\"total\":1000}}' WHERE id = ?", session);
    }

    /** 本番の行と同じ形: 署名・受け取り済み、DETAILS、明細（items）は届いていない、期限は 12 時間先 */
    private UUID collectedInDetails() {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, pc_tab_key, plate_no, step, status,
                   display_json, submitted_json, consent_agreed_at, signed_at, collected_at,
                   created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', 'tab-1', '1234', 'DETAILS', 'IN_PROGRESS',
                        '{"mode":"PURCHASE"}', '{"declared":{"name":"架空 太郎"}}', ?, ?, ?, ?, ?, ?)
                """, id, deviceId, now, now, now, now, now, now.plusHours(12));
        return id;
    }

    private long slip(long no, String method, boolean printed, boolean ledger) {
        LocalDateTime now = LocalDateTime.now(JST);
        return jdbc.queryForObject("INSERT INTO slips (slip_no, transaction_date, customer_name, plate_no, status, "
                        + "slip_type, payment_method, is_test, printed_at, ledger_confirmed_at) "
                        + "VALUES (?, ?, '架空 太郎', '1234', ?, 'PURCHASE', ?, false, ?, ?) RETURNING id",
                Long.class, no, now, ledger ? "LEDGER_CONFIRMED" : "PRINTED", method,
                printed ? now : null, ledger ? now : null);
    }

    private void attach(UUID session, long slipId) {
        jdbc.update("UPDATE counter_sessions SET slip_id = COALESCE(slip_id, ?) WHERE id = ?", slipId, session);
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                        + "VALUES (?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM counter_session_slips WHERE session_id = ?), ?)",
                session, slipId, session, LocalDateTime.now(JST));
    }

    private String detailsSync(UUID id, String key) {
        return jdbc.queryForObject("SELECT display_json::jsonb -> 'detailsSync' ->> ? FROM counter_sessions WHERE id = ?",
                String.class, key, id);
    }

    private String status(UUID id) {
        return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, id);
    }
}
