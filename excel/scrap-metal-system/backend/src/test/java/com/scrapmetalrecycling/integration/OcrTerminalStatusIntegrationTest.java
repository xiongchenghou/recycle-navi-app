package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterCodeHasher;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.CounterShiftService.EntryStatus;
import com.scrapmetalrecycling.service.OcrTerminalPurpose;
import com.scrapmetalrecycling.service.OcrTerminalStatusService;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Choice;
import com.scrapmetalrecycling.service.RegisteredTerminalService.CodeKind;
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
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 開単頁の帯「営業中なのに使える OCR 端末が無い」（大王 2026-10-20 問答卡・D 窓 草稿 v2）。
 *
 * <ul>
 *   <li>営業中でつながっている端末が 0 台のときだけコードを出す。営業前・1 台でもつながっていれば出さない</li>
 *   <li>同じ権限の PC には同じ番号。使われた・取り消された・期限まで 60 秒を切ったら新しい番号</li>
 *   <li>ADMIN は登録のコード、操作員は今日だけのコード（登録は管理者だけ・10-19）</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("開単頁の帯: OCR 端末の状況と今日のコード（実 DB）")
class OcrTerminalStatusIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ocr_terminal_status_test").withUsername("test").withPassword("test");

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static JdbcTemplate jdbc;
    private RegisteredTerminalService registry;
    private CounterShiftService shifts;
    private OcrTerminalStatusService status;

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
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_device_audit");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM terminal_enroll_codes");
        jdbc.update("DELETE FROM registered_terminals");
        jdbc.update("DELETE FROM counter_shifts");
        jdbc.update("UPDATE terminal_registration_settings SET require_registered = FALSE");
        CounterCodeHasher hasher = new CounterCodeHasher("test-pepper-0123456789abcdef");
        CounterDeviceService devices = new CounterDeviceService(jdbc, hasher);
        registry = new RegisteredTerminalService(jdbc, hasher, List.of(new OcrTerminalPurpose(jdbc, 40)));
        shifts = new CounterShiftService(jdbc, devices, registry);
        status = new OcrTerminalStatusService(registry, shifts);
    }

    private OcrTerminalStatusService.Status admin() {
        return status.status("架空 管理者", "ADMIN");
    }

    private OcrTerminalStatusService.Status operator() {
        return status.status("架空 操作員", "OPERATOR");
    }

    private void openLive() {
        shifts.open("LIVE", 1L, "架空 太郎");
    }

    /** 登録して鍵を返す（営業前に登録） */
    private String register(String name) {
        String code = registry.issueCode("OCR", CodeKind.REGISTER, null, "架空 管理者", "ADMIN").code();
        return shifts.enroll(code, Choice.REGISTER, name).enrolled().plainKey();
    }

    private void markSeen(UUID counterDeviceId, LocalDateTime at) {
        jdbc.update("UPDATE counter_devices SET last_seen_at = ? WHERE id = ?", at, counterDeviceId);
    }

    @Test
    @DisplayName("営業前はコードを出さない（帯は青のまま）")
    void noCodeBeforeOpening() {
        var s = admin();
        assertThat(s.live()).isFalse();
        assertThat(s.code()).isNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM terminal_enroll_codes", Integer.class)).isZero();
    }

    @Test
    @DisplayName("🔴 営業中・登録 0 台: 同じ権限の PC には同じ番号。ADMIN は登録、操作員は今日だけ")
    void sameCodeForEveryPcOfTheSameRole() {
        openLive();
        var a1 = admin();
        assertThat(a1.live()).isTrue();
        assertThat(a1.registered()).isZero();
        assertThat(a1.connected()).isEmpty();
        assertThat(a1.code()).isNotNull();
        assertThat(a1.code().code()).matches("\\d{6}");
        assertThat(a1.code().kind()).isEqualTo(CodeKind.REGISTER);
        // 別の管理者の PC も同じ番号（谁先用都行）
        assertThat(status.status("架空 店長B", "ADMIN").code().code()).isEqualTo(a1.code().code());

        var o1 = operator();
        assertThat(o1.code().kind()).isEqualTo(CodeKind.TODAY);
        assertThat(operator().code().code()).isEqualTo(o1.code().code());
        // 10 秒ごとに訊かれても増えない（管理者 1 本・操作員 1 本）
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM terminal_enroll_codes", Integer.class)).isEqualTo(2);
    }

    @Test
    @DisplayName("🔴 操作員の番号では登録できない（今日だけ）・管理者の番号では登録できる")
    void operatorCodeCannotRegister() {
        openLive();
        String op = operator().code().code();
        assertThat(registry.peekCode("OCR", op)).contains(CodeKind.TODAY);
        String ad = admin().code().code();
        var e = shifts.enroll(ad, Choice.REGISTER, "受付1");
        assertThat(e.enrolled().terminalId()).isNotNull();
    }

    @Test
    @DisplayName("🔴 使われた番号は次に訊いたとき新しくなる。つながったらコードを出さず、つながった端末の名前を返す")
    void usedCodeRenewsAndConnectionHidesTheCode() {
        openLive();
        String first = operator().code().code();
        var entry = shifts.enroll(first, Choice.TODAY, "臨時：受付");
        assertThat(entry.status()).isEqualTo(EntryStatus.OPEN);
        UUID deviceId = entry.joined().device().id();

        // 入った直後でまだ応答が無い → つながっていない扱い。使われた番号は出さない
        markSeen(deviceId, null);
        var waiting = operator();
        assertThat(waiting.connected()).isEmpty();
        assertThat(waiting.code().code()).isNotEqualTo(first);

        markSeen(deviceId, LocalDateTime.now(JST));
        var on = operator();
        assertThat(on.code()).isNull();
        assertThat(on.connected()).extracting(OcrTerminalStatusService.ConnectedTerminal::name).containsExactly("臨時：受付");
        assertThat(on.connected().getFirst().todayId()).isEqualTo(deviceId);
        assertThat(on.connected().getFirst().registeredTerminalId()).isNull();
    }

    @Test
    @DisplayName("🔴 取り消された番号・期限まで 60 秒を切った番号は出さない（新しい番号）")
    void cancelledOrExpiringCodeRenews() {
        openLive();
        var first = admin().code();
        UUID id = jdbc.queryForObject("SELECT id FROM terminal_enroll_codes WHERE kind = 'REGISTER'", UUID.class);
        registry.cancelCode(id, "架空 管理者", "ADMIN");
        var second = admin().code();
        assertThat(second.code()).isNotEqualTo(first.code());

        jdbc.update("UPDATE terminal_enroll_codes SET expires_at = ? WHERE cancelled_at IS NULL AND kind = 'REGISTER'",
                LocalDateTime.now(JST).plusSeconds(30));
        assertThat(admin().code().code()).isNotEqualTo(second.code());
    }

    @Test
    @DisplayName("🔴 登録してあるがつながっていない: 名前と最後の接続（新しい順）・作廃は数えない・コードは出す")
    void registeredButOffline() {
        String key1 = register("受付1");
        register("受付2");
        String key3 = register("古い受付");
        UUID old = jdbc.queryForObject("SELECT id FROM registered_terminals WHERE name = '古い受付'", UUID.class);
        registry.revoke(old, "壊れた", "架空 管理者", "ADMIN");
        LocalDateTime yesterday = LocalDateTime.now(JST).minusDays(1).withNano(0);
        jdbc.update("UPDATE registered_terminals SET last_seen_at = ? WHERE name = '受付1'", yesterday);
        assertThat(key3).isNotNull();

        openLive();
        var s = admin();
        assertThat(s.registered()).isEqualTo(2);
        assertThat(s.connected()).isEmpty();
        assertThat(s.offline()).extracting(OcrTerminalStatusService.OfflineTerminal::name).containsExactly("受付1", "受付2");
        assertThat(s.offline().getFirst().lastSeenAt()).isEqualTo(yesterday);
        assertThat(s.offline().get(1).lastSeenAt()).isNull();
        assertThat(s.code()).isNotNull();

        // 受付1 が鍵で入って応答した → つながった。コードは出さない
        var entry = shifts.enterWithKey(key1);
        markSeen(entry.joined().device().id(), LocalDateTime.now(JST));
        var on = admin();
        assertThat(on.code()).isNull();
        assertThat(on.connected()).extracting(OcrTerminalStatusService.ConnectedTerminal::name).containsExactly("受付1");
        assertThat(on.offline()).extracting(OcrTerminalStatusService.OfflineTerminal::name).containsExactly("受付2");
    }

    @Test
    @DisplayName("🔴 最後の接続は鍵で入った時刻ではなく最後の心跳（朝入って昼に切れた端末は昼の時刻）・一覧も同じ")
    void lastSeenIsTheLastHeartbeatNotTheMorningEntry() {
        String key = register("受付1");
        openLive();
        var entry = shifts.enterWithKey(key);
        LocalDateTime morning = LocalDateTime.now(JST).minusHours(5).withNano(0);
        LocalDateTime noon = LocalDateTime.now(JST).minusHours(2).withNano(0);
        // 鍵で入ったのは朝。その後は CounterDeviceService.touch() の心跳だけが動き、昼に途切れた
        jdbc.update("UPDATE registered_terminals SET last_seen_at = ? WHERE name = '受付1'", morning);
        markSeen(entry.joined().device().id(), noon);

        var s = admin();
        assertThat(s.connected()).isEmpty();
        assertThat(s.offline()).extracting(OcrTerminalStatusService.OfflineTerminal::lastSeenAt).containsExactly(noon);
        assertThat(registry.list("OCR")).extracting(RegisteredTerminalService.TerminalRow::lastSeenAt).containsExactly(noon);

        // 心跳より鍵の時刻が新しい（入り直した直後）ならそちら
        LocalDateTime reentered = LocalDateTime.now(JST).minusMinutes(10).withNano(0);
        jdbc.update("UPDATE registered_terminals SET last_seen_at = ? WHERE name = '受付1'", reentered);
        assertThat(admin().offline().getFirst().lastSeenAt()).isEqualTo(reentered);
    }

    @Test
    @DisplayName("🔴 つながっていない端末は最後の接続が新しい順（どちらも時刻あり）・一度もつながっていない端末は後ろ（A 審査 #996 b_sort）")
    void offlineTerminalsAreListedNewestFirst() {
        register("受付1");
        register("受付2");
        register("予備");
        LocalDateTime earlier = LocalDateTime.now(JST).minusHours(2).withNano(0);
        LocalDateTime later = LocalDateTime.now(JST).minusHours(1).withNano(0);
        jdbc.update("UPDATE registered_terminals SET last_seen_at = ? WHERE name = '受付1'", earlier);
        jdbc.update("UPDATE registered_terminals SET last_seen_at = ? WHERE name = '受付2'", later);

        openLive();
        assertThat(admin().offline()).extracting(OcrTerminalStatusService.OfflineTerminal::name)
                .containsExactly("受付2", "受付1", "予備");
    }

    @Test
    @DisplayName("🔴 同じ登録端末に当日の資格の行が何本あっても、最後の接続はいちばん新しい心跳（A 審査 #996 b_beatmax）")
    void lastHeartbeatIsTheNewestRowOfTheTerminal() {
        String key = register("受付1");
        LocalDateTime enteredLongAgo = LocalDateTime.now(JST).minusHours(6).withNano(0);
        LocalDateTime oldShiftBeat = LocalDateTime.now(JST).minusHours(4).withNano(0);
        LocalDateTime newShiftBeat = LocalDateTime.now(JST).minusHours(2).withNano(0);

        openLive();
        UUID first = shifts.enterWithKey(key).joined().device().id();
        shifts.closeAllOpen();
        openLive();
        UUID second = shifts.enterWithKey(key).joined().device().id();
        assertThat(second).isNotEqualTo(first);
        jdbc.update("UPDATE registered_terminals SET last_seen_at = ? WHERE name = '受付1'", enteredLongAgo);
        // 新しい回の行を先に書き、古い回の行を後に書く（行の順や挿入順で決まらないこと）
        markSeen(second, newShiftBeat);
        markSeen(first, oldShiftBeat);

        assertThat(admin().offline()).extracting(OcrTerminalStatusService.OfflineTerminal::lastSeenAt).containsExactly(newShiftBeat);
        assertThat(registry.list("OCR")).extracting(RegisteredTerminalService.TerminalRow::lastSeenAt).containsExactly(newShiftBeat);
    }

    @Test
    @DisplayName("🔴 つながっているかは送る門と同じ秒数（40 秒）で決める —— 60 秒前の応答は離線＝黄色とコード、20 秒前はつながっている（#1002 Codex 指摘）")
    void connectedUsesTheSameThresholdAsTheDispatchGate() {
        String key = register("受付1");
        openLive();
        UUID device = shifts.enterWithKey(key).joined().device().id();

        markSeen(device, LocalDateTime.now(JST).minusSeconds(60));
        var stale = admin();
        assertThat(stale.connected()).isEmpty();
        assertThat(stale.offline()).extracting(OcrTerminalStatusService.OfflineTerminal::name).containsExactly("受付1");
        assertThat(stale.code()).isNotNull();

        markSeen(device, LocalDateTime.now(JST).minusSeconds(20));
        var fresh = admin();
        assertThat(fresh.connected()).extracting(OcrTerminalStatusService.ConnectedTerminal::name).containsExactly("受付1");
        assertThat(fresh.code()).isNull();
    }

    @Test
    @DisplayName("🔴 今日だけの端末も同じ秒数（40 秒）—— 60 秒前の応答は離線＝コードを出す、20 秒前はつながっている（#1002 Codex 指摘）")
    void todayOnlyUsesTheSameThresholdAsTheDispatchGate() {
        openLive();
        UUID device = shifts.enroll(operator().code().code(), Choice.TODAY, "臨時：受付").joined().device().id();

        markSeen(device, LocalDateTime.now(JST).minusSeconds(60));
        var stale = operator();
        assertThat(stale.connected()).isEmpty();
        assertThat(stale.code()).isNotNull();

        markSeen(device, LocalDateTime.now(JST).minusSeconds(20));
        var fresh = operator();
        assertThat(fresh.connected()).extracting(OcrTerminalStatusService.ConnectedTerminal::name).containsExactly("臨時：受付");
        assertThat(fresh.code()).isNull();
    }

    @Test
    @DisplayName("ADMIN・操作員以外の権限にはコードを出さない")
    void otherRolesGetNoCode() {
        openLive();
        var s = status.status("架空 閲覧者", "VIEWER");
        assertThat(s.live()).isTrue();
        assertThat(s.code()).isNull();
    }
}
