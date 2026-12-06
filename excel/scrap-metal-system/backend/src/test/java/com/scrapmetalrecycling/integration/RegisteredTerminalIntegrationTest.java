package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterCodeHasher;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.CounterShiftService.EntryStatus;
import com.scrapmetalrecycling.service.OcrTerminalPurpose;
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
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 固定端末の登録（V166・大王 2026-10-19 Q 窓の問答卡・最終草稿 v2・総司令窓の 4 問）。
 *
 * <ul>
 *   <li>登録した端末だけが営業の回へ入る（鍵）。知らない鍵・作廃した鍵は入れない</li>
 *   <li>6 桁は 10 分・1 回きり。登録・鍵の作り直しは ADMIN だけ、今日だけは操作員も出せる</li>
 *   <li>今日だけは営業開始の前に打ってもコードを使わない（待たせる）</li>
 *   <li>テストの回はテストのコードのまま。鍵はテストの回へ入らない</li>
 *   <li>二段の上線: 「未登録の端末を通さない」を入れるまで営業の回の 6 桁でも入れる</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("固定端末の登録（OCR）（実 DB）")
class RegisteredTerminalIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("registered_terminal_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterDeviceService devices;
    private RegisteredTerminalService registry;
    private CounterShiftService shifts;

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
        devices = new CounterDeviceService(jdbc, hasher);
        registry = new RegisteredTerminalService(jdbc, hasher, List.of(new OcrTerminalPurpose(jdbc, 40)));
        shifts = new CounterShiftService(jdbc, devices, registry);
    }

    private String registerCode() {
        return registry.issueCode("OCR", CodeKind.REGISTER, null, "架空 管理者", "ADMIN").code();
    }

    private String todayCode() {
        return registry.issueCode("OCR", CodeKind.TODAY, null, "架空 操作員", "OPERATOR").code();
    }

    /** 登録して鍵を返す */
    private String register(String name) {
        var e = shifts.enroll(registerCode(), Choice.REGISTER, name);
        assertThat(e.enrolled().plainKey()).startsWith("term1.");
        return e.enrolled().plainKey();
    }

    private void openLive() {
        shifts.open("LIVE", 1L, "架空 太郎");
    }

    @Test
    @DisplayName("🔴 登録 → 営業開始の前は待つ → 開いたら鍵で入る（名前は登録した名前・資格で受付の通路が動く）")
    void registeredTerminalEntersAfterOpening() {
        var enrolled = shifts.enroll(registerCode(), Choice.REGISTER, "受付1");
        assertThat(enrolled.status()).isEqualTo(EntryStatus.WAITING);
        String key = enrolled.enrolled().plainKey();
        assertThat(shifts.enterWithKey(key).status()).isEqualTo(EntryStatus.WAITING);

        openLive();
        var entry = shifts.enterWithKey(key);
        assertThat(entry.status()).isEqualTo(EntryStatus.OPEN);
        assertThat(entry.joined().device().deviceName()).isEqualTo("受付1");
        assertThat(entry.joined().mode()).isEqualTo("LIVE");
        assertThat(devices.verify(entry.joined().plainCode())).isPresent();
        UUID terminalId = enrolled.enrolled().terminalId();
        assertThat(jdbc.queryForObject("SELECT registered_terminal_id FROM counter_devices WHERE id = ?", UUID.class,
                entry.joined().device().id())).isEqualTo(terminalId);
        // 鍵は平文で残さない
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals WHERE key_lookup = ? OR key_verifier = ?",
                Integer.class, key, key)).isZero();
    }

    @Test
    @DisplayName("🔴 知らない鍵・形の違う鍵は入れない")
    void unknownKeyIsNotRegistered() {
        openLive();
        assertThat(shifts.enterWithKey("term1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA").status())
                .isEqualTo(EntryStatus.NOT_REGISTERED);
        assertThat(shifts.enterWithKey(null).status()).isEqualTo(EntryStatus.NOT_REGISTERED);
        assertThat(shifts.enterWithKey("").status()).isEqualTo(EntryStatus.NOT_REGISTERED);
    }

    @Test
    @DisplayName("🔴 作廃した端末は鍵で入れず、今日出ていた資格もその場で止まる")
    void revokedTerminalStopsImmediately() {
        String key = register("受付1");
        openLive();
        var entry = shifts.enterWithKey(key);
        UUID id = registry.verifyKey("OCR", key).orElseThrow().id();

        registry.revoke(id, "紛失", "架空 管理者", "ADMIN");

        assertThat(devices.verify(entry.joined().plainCode())).isEmpty();
        assertThat(shifts.enterWithKey(key).status()).isEqualTo(EntryStatus.NOT_REGISTERED);
        assertThat(jdbc.queryForObject("SELECT revoked_reason FROM registered_terminals WHERE id = ?", String.class, id))
                .isEqualTo("紛失");
    }

    @Test
    @DisplayName("🔴 鍵を作り直すと古い鍵は使えず、古い鍵で出ていた資格も止まる。名前と行はそのまま")
    void rekeyInvalidatesOldKey() {
        String oldKey = register("受付1");
        openLive();
        var oldEntry = shifts.enterWithKey(oldKey);
        UUID id = registry.verifyKey("OCR", oldKey).orElseThrow().id();

        String code = registry.issueCode("OCR", CodeKind.REKEY, id, "架空 管理者", "ADMIN").code();
        var rekeyed = shifts.enroll(code, Choice.TODAY, "無視される名前");

        assertThat(rekeyed.status()).isEqualTo(EntryStatus.OPEN);
        assertThat(rekeyed.enrolled().terminalId()).isEqualTo(id);
        assertThat(rekeyed.enrolled().name()).isEqualTo("受付1");
        assertThat(devices.verify(oldEntry.joined().plainCode())).isEmpty();
        assertThat(shifts.enterWithKey(oldKey).status()).isEqualTo(EntryStatus.NOT_REGISTERED);
        assertThat(shifts.enterWithKey(rekeyed.enrolled().plainKey()).status()).isEqualTo(EntryStatus.OPEN);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 登録・鍵の作り直しをした人＝そのコードを出した人（平板に人は居ない）。誰が端末を足したか後から辿れる（Q 査読 #981）")
    void registeredByIsTheCodeIssuer() {
        String code = registry.issueCode("OCR", CodeKind.REGISTER, null, "架空 店長A", "ADMIN").code();
        UUID id = shifts.enroll(code, Choice.REGISTER, "受付1").enrolled().terminalId();
        assertThat(jdbc.queryForObject("SELECT registered_by FROM registered_terminals WHERE id = ?", String.class, id))
                .isEqualTo("架空 店長A");
        assertThat(registry.list("OCR").getFirst().registeredBy()).isEqualTo("架空 店長A");

        String rekey = registry.issueCode("OCR", CodeKind.REKEY, id, "架空 店長B", "ADMIN").code();
        shifts.enroll(rekey, Choice.TODAY, "無視される名前");
        assertThat(jdbc.queryForObject("SELECT rekeyed_by FROM registered_terminals WHERE id = ?", String.class, id))
                .isEqualTo("架空 店長B");
        assertThat(jdbc.queryForObject("SELECT registered_by FROM registered_terminals WHERE id = ?", String.class, id))
                .isEqualTo("架空 店長A");
    }

    @Test
    @DisplayName("🔴 6 桁は 1 回きり。2 回目は無いのと同じ")
    void codeIsSingleUse() {
        String code = registerCode();
        shifts.enroll(code, Choice.REGISTER, "受付1");
        assertThatThrownBy(() -> shifts.enroll(code, Choice.REGISTER, "受付2"))
                .isInstanceOf(RegisteredTerminalService.NoSuchCodeException.class);
        assertThat(registry.peekCode("OCR", code)).isEmpty();
    }

    @Test
    @DisplayName("🔴 期限（10 分）を過ぎたコードは使えない")
    void expiredCodeIsRejected() {
        String code = registerCode();
        jdbc.update("UPDATE terminal_enroll_codes SET expires_at = expires_at - INTERVAL '11 minutes'");
        assertThat(registry.peekCode("OCR", code)).isEmpty();
        assertThatThrownBy(() -> shifts.enroll(code, Choice.REGISTER, "受付1"))
                .isInstanceOf(RegisteredTerminalService.NoSuchCodeException.class);
    }

    @Test
    @DisplayName("🔴 今日だけ: 名前は必須（草稿 v2「両方とも名前を付ける」）。営業開始の前に打ってもコードを使わずに待たせる。開いてから打ち直せば付けた名前で入れる（登録簿には残らない）")
    void todayCodeWaitsWithoutBeingConsumed() {
        String code = todayCode();
        // 名前が無ければ営業前でも先に断る（待たせてから「名前が無い」と言わない）
        assertThatThrownBy(() -> shifts.enroll(code, Choice.TODAY, "  "))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> shifts.enroll(code, Choice.TODAY, null))
                .isInstanceOf(IllegalArgumentException.class);

        assertThat(shifts.enroll(code, Choice.TODAY, "臨時：受付").status()).isEqualTo(EntryStatus.WAITING);
        assertThat(registry.peekCode("OCR", code)).contains(CodeKind.TODAY);

        openLive();
        var entry = shifts.enroll(code, Choice.TODAY, " 臨時：受付 ");
        assertThat(entry.status()).isEqualTo(EntryStatus.OPEN);
        assertThat(entry.enrolled().todayOnly()).isTrue();
        assertThat(entry.enrolled().plainKey()).isNull();
        assertThat(entry.joined().device().deviceName()).isEqualTo("臨時：受付");
        assertThat(devices.verify(entry.joined().plainCode())).isPresent();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals", Integer.class)).isZero();
        assertThat(new OcrTerminalPurpose(jdbc, 40).todayOnly()).extracting(t -> t.name()).containsExactly("臨時：受付");
    }

    @Test
    @DisplayName("🔴 今日だけのコードでは登録できない（コードは使われずに残る）")
    void todayCodeCannotRegister() {
        String code = todayCode();
        assertThatThrownBy(() -> shifts.enroll(code, Choice.REGISTER, "受付1"))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);
        assertThat(registry.peekCode("OCR", code)).contains(CodeKind.TODAY);
    }

    @Test
    @DisplayName("登録のコードは「今日だけ使う」にも使える（草稿 B の 2 択）")
    void registerCodeCanBeUsedForToday() {
        openLive();
        var entry = shifts.enroll(registerCode(), Choice.TODAY, "臨時：受付");
        assertThat(entry.status()).isEqualTo(EntryStatus.OPEN);
        assertThat(entry.enrolled().todayOnly()).isTrue();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals", Integer.class)).isZero();
    }

    @Test
    @DisplayName("🔴 同じ名前は使えない（コードは使われずに残る）。作廃した端末の名前は使い回せる")
    void duplicateNameIsRejected() {
        String first = register("受付1");
        String code = registerCode();
        assertThatThrownBy(() -> shifts.enroll(code, Choice.REGISTER, " 受付1 "))
                .isInstanceOf(RegisteredTerminalService.DuplicateNameException.class);
        assertThat(registry.peekCode("OCR", code)).contains(CodeKind.REGISTER);

        registry.revoke(registry.verifyKey("OCR", first).orElseThrow().id(), "入れ替え", "架空 管理者", "ADMIN");
        assertThat(shifts.enroll(code, Choice.REGISTER, "受付1").enrolled().plainKey()).isNotNull();
    }

    @Test
    @DisplayName("🔴 登録・鍵の作り直し・作廃・名前の変更・通さないの切替は ADMIN だけ。今日だけは操作員も出せる")
    void onlyAdminRegisters() {
        assertThatThrownBy(() -> registry.issueCode("OCR", CodeKind.REGISTER, null, "架空 操作員", "OPERATOR"))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);
        String key = register("受付1");
        UUID id = registry.verifyKey("OCR", key).orElseThrow().id();
        assertThatThrownBy(() -> registry.issueCode("OCR", CodeKind.REKEY, id, "架空 操作員", "OPERATOR"))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);
        assertThatThrownBy(() -> registry.revoke(id, "x", "架空 操作員", "OPERATOR"))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);
        assertThatThrownBy(() -> registry.rename(id, "受付2", "架空 操作員", "OPERATOR"))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);
        assertThatThrownBy(() -> registry.setRequireRegistered(true, "架空 操作員", "OPERATOR"))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);
        assertThat(registry.issueCode("OCR", CodeKind.TODAY, null, "架空 操作員", "OPERATOR").code()).matches("\\d{6}");
        // DB の CHECK も同じ線を持つ（後端の判定を外されても行が作れない）
        assertThatThrownBy(() -> jdbc.update("INSERT INTO terminal_enroll_codes (id, purpose, kind, code_lookup, issued_at, "
                        + "issued_by, issued_role, expires_at) VALUES (?, 'OCR', 'REGISTER', ?, now(), 'x', 'OPERATOR', now())",
                UUID.randomUUID(), "f".repeat(64)))
                .hasMessageContaining("ck_enroll_code_role");
    }

    @Test
    @DisplayName("🔴 鍵はテストの回へ入らない（営業の回だけ）。テストの回はテストのコードで今までどおり")
    void keyNeverEntersTestShift() {
        String key = register("受付1");
        var test = shifts.open("TEST", 1L, "架空 太郎");
        assertThat(shifts.enterWithKey(key).status()).isEqualTo(EntryStatus.WAITING);
        assertThat(shifts.join(test.code())).isPresent();
    }

    @Test
    @DisplayName("🔴 二段の上線: 通さないを入れるまでは営業の回の 6 桁でも入れる。入れた後は入れない（テストの回は入れる）")
    void liveCodeIsAcceptedOnlyDuringFirstStage() {
        var live = shifts.open("LIVE", 1L, "架空 太郎");
        var test = shifts.open("TEST", 1L, "架空 太郎");
        assertThat(shifts.join(live.code())).isPresent();

        registry.setRequireRegistered(true, "架空 管理者", "ADMIN");

        assertThat(shifts.join(live.code())).isEmpty();
        assertThat(shifts.join(test.code())).isPresent();
    }

    @Test
    @DisplayName("同じ端末が入り直すと前の資格は止まる（一覧に同じ端末が 2 つ並ばない）")
    void reenteringReplacesPreviousCredential() {
        String key = register("受付1");
        openLive();
        var first = shifts.enterWithKey(key);
        var second = shifts.enterWithKey(key);
        assertThat(devices.verify(first.joined().plainCode())).isEmpty();
        assertThat(devices.verify(second.joined().plainCode())).isPresent();
        UUID shiftId = jdbc.queryForObject("SELECT id FROM counter_shifts WHERE mode = 'LIVE'", UUID.class);
        assertThat(shifts.devicesOf(shiftId)).extracting(CounterShiftService.ShiftDevice::name).containsExactly("受付1");
    }

    @Test
    @DisplayName("今日だけの端末は今すぐ切れる。登録端末は「今すぐ切る」の対象にならない")
    void cutTodayOnlyStopsTodayOnlyDevices() {
        String key = register("受付1");
        openLive();
        var reg = shifts.enterWithKey(key);
        var today = shifts.enroll(todayCode(), Choice.TODAY, "臨時：受付");
        OcrTerminalPurpose ocr = new OcrTerminalPurpose(jdbc, 40);

        assertThat(ocr.cutToday(reg.joined().device().id(), "架空 操作員")).isFalse();
        assertThat(ocr.cutToday(today.joined().device().id(), "架空 操作員")).isTrue();
        assertThat(devices.verify(today.joined().plainCode())).isEmpty();
        assertThat(devices.verify(reg.joined().plainCode())).isPresent();
    }

    @Test
    @DisplayName("取り消したコードは使えない")
    void cancelledCodeIsRejected() {
        var issued = registry.issueCode("OCR", CodeKind.REGISTER, null, "架空 管理者", "ADMIN");
        assertThat(registry.cancelCode(issued.id(), "架空 管理者", "ADMIN")).isTrue();
        assertThat(registry.peekCode("OCR", issued.code())).isEmpty();
        assertThat(registry.openCodes("OCR")).isEmpty();
    }

    @Test
    @DisplayName("外場（FIELD）のコードは OCR の口では使えない")
    void fieldCodeDoesNotWorkForOcr() {
        String code = registry.issueCode("FIELD", CodeKind.REGISTER, null, "架空 管理者", "ADMIN").code();
        assertThat(registry.peekCode("OCR", code)).isEmpty();
        assertThatThrownBy(() -> shifts.enroll(code, Choice.REGISTER, "外場1"))
                .isInstanceOf(RegisteredTerminalService.NoSuchCodeException.class);
    }

    @Test
    @DisplayName("🔴 今日だけのコードで登録できないのは登録簿そのものの門（入口の前置きの検査を通らない経路＝外場でも効く・A #981 変異 b_todayreg）")
    void todayCodeCannotRegisterAtTheRegistryItself() {
        String code = todayCode();
        assertThatThrownBy(() -> registry.consumeCode("OCR", code, Choice.REGISTER, "受付1"))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals", Integer.class)).isZero();
        assertThat(registry.peekCode("OCR", code)).contains(CodeKind.TODAY);
    }

    @Test
    @DisplayName("🔴 鍵を作り直した時点で、つながっている古い平板の資格が止まる（入り直しを待たない・A #981 変異 b_rekeyrevoke）")
    void rekeyStopsConnectedTabletWithoutReentry() {
        String oldKey = register("受付1");
        openLive();
        var oldEntry = shifts.enterWithKey(oldKey);
        UUID id = registry.verifyKey("OCR", oldKey).orElseThrow().id();
        String code = registry.issueCode("OCR", CodeKind.REKEY, id, "架空 管理者", "ADMIN").code();

        // 回へは入らず、鍵の作り直しだけ（「同じ端末の入り直し」で止まる経路を通さない）
        registry.consumeCode("OCR", code, Choice.TODAY, null);

        assertThat(devices.verify(oldEntry.joined().plainCode())).isEmpty();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_devices WHERE registered_terminal_id = ? AND status = 'ACTIVE'",
                Integer.class, id)).isZero();
    }

    @Test
    @DisplayName("🔴 コードで入る平板は 1 回 30 台まで（店の外から叩き続けても行が増えない）。登録端末は数えない（大王: 台数の上限なし・A #981 変異 b_full）")
    void codeJoinedTabletsAreCappedButRegisteredAreNot() {
        String key = register("受付1");
        var live = shifts.open("LIVE", 1L, "架空 太郎");
        for (int i = 0; i < CounterShiftService.MAX_DEVICES_PER_SHIFT; i++) {
            assertThat(shifts.join(live.code())).isPresent();
        }
        assertThatThrownBy(() -> shifts.join(live.code()))
                .isInstanceOf(CounterShiftService.ShiftFullException.class);
        assertThatThrownBy(() -> shifts.enroll(todayCode(), Choice.TODAY, "臨時：受付"))
                .isInstanceOf(CounterShiftService.ShiftFullException.class);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_devices WHERE shift_id = ? AND status = 'ACTIVE'",
                Integer.class, live.id())).isEqualTo(CounterShiftService.MAX_DEVICES_PER_SHIFT);

        assertThat(shifts.enterWithKey(key).status()).isEqualTo(EntryStatus.OPEN);
    }
}
