package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.RegisteredTerminalService.Choice;
import com.scrapmetalrecycling.service.RegisteredTerminalService.CodeKind;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;

import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 🔴 開単頁の外場の帯（D 窓 草稿 v1・大王 2026-10-20 点頭 ①〜④）。
 *
 * <ul>
 *   <li>外場の開関・外場の営業の班・つながっている外場端末 0 台のときだけ外場のコードを出す（OCR とは別の番号）</li>
 *   <li>「今日は外場を使わない」は班に誰が・いつを残し、その班ではコードを出さない。次の班ではまた出る</li>
 *   <li>押されていても外場の平板がつながったことは答える（PC の緑の帯）</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("開単頁の帯: 外場端末の状況と今日のコード（実 DB）")
class FieldTerminalStatusIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("field_terminal_status_test").withUsername("test").withPassword("test");

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static JdbcTemplate jdbc;
    private static TransactionTemplate tx;
    private RegisteredTerminalService registry;
    private FieldEntryService entry;
    private FieldTerminalPresence presence;
    private OcrTerminalStatusService statuses;
    private FieldTerminalStatusService field;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
    }

    @BeforeEach
    void setUp() {
        jdbc.execute("TRUNCATE shared_work_events, shared_work_requests, shared_work_lines, shared_works, sw_device_bindings, "
                + "sw_principals, field_terminals, counter_device_audit, counter_devices, terminal_enroll_codes, "
                + "registered_terminals, counter_shifts CASCADE");
        jdbc.update("UPDATE terminal_registration_settings SET require_registered = FALSE");
        CounterCodeHasher hasher = new CounterCodeHasher("test-pepper-0123456789abcdef");
        FieldCredentialService credentials = new FieldCredentialService("synthetic-only-field-test-key");
        FieldBusinessCodec codec = new FieldBusinessCodec();
        FieldStateService states = mock(FieldStateService.class);
        when(states.state(any(), any())).thenReturn(object("sourceStates", List.of()));
        FieldRevocationService revocations = new FieldRevocationService(jdbc, codec, new FieldServerReceiptCodec(codec), states);
        FieldShiftService shifts = new FieldShiftService(jdbc, credentials, revocations);
        FieldTerminalService terminals = new FieldTerminalService(jdbc, credentials, shifts, revocations);
        presence = new FieldTerminalPresence();
        terminals.setPresence(presence);
        FieldTerminalPurpose purpose = new FieldTerminalPurpose(jdbc, shifts, revocations, presence);
        registry = new RegisteredTerminalService(jdbc, hasher, List.of(new OcrTerminalPurpose(jdbc, 40), purpose));
        entry = new FieldEntryService(jdbc, terminals, shifts, revocations, registry);
        CounterShiftService ocrShifts = new CounterShiftService(jdbc, new CounterDeviceService(jdbc, hasher), registry);
        statuses = new OcrTerminalStatusService(registry, ocrShifts);
        field = new FieldTerminalStatusService(jdbc, statuses, true);
    }

    private <T> T inTx(Supplier<T> body) {
        return tx.execute(status -> body.get());
    }

    private UUID openFieldLive() {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,purpose,mode,code,opened_by,opened_by_operator_id,opened_at) "
                + "VALUES (?,'FIELD','LIVE','111111','架空 太郎',7001,?)", id, LocalDateTime.now(JST));
        return id;
    }

    private void close(UUID shift) {
        jdbc.update("UPDATE counter_shifts SET closed_at = ?, closed_by = '架空 太郎' WHERE id = ?", LocalDateTime.now(JST), shift);
    }

    private FieldTerminalStatusService.FieldStatus admin() {
        return field.status("架空 管理者", "ADMIN");
    }

    private FieldTerminalStatusService.FieldStatus operator() {
        return field.status("架空 操作員", "OPERATOR");
    }

    /** 外場の登録端末を作って鍵を返す */
    private String register(String name) {
        String code = registry.issueCode(RegisteredTerminalService.FIELD, CodeKind.REGISTER, null, "架空 管理者", "ADMIN").code();
        Map<String, Object> r = inTx(() -> entry.enroll(code, Choice.REGISTER, name));
        return (String) r.get("terminalKey");
    }

    private int codes(String purpose) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM terminal_enroll_codes WHERE purpose = ?", Integer.class, purpose);
    }

    @Test
    @DisplayName("外場の開関が閉じていれば何も出さない（班が開いていてもコードを作らない）")
    void disabledShowsNothing() {
        openFieldLive();
        var off = new FieldTerminalStatusService(jdbc, statuses, false);
        var s = off.status("架空 管理者", "ADMIN");
        assertThat(s.enabled()).isFalse();
        assertThat(s.live()).isFalse();
        assertThat(s.code()).isNull();
        assertThat(codes("FIELD")).isZero();
        assertThatThrownBy(() -> off.dismiss("架空 操作員", "OPERATOR")).hasMessage("FIELD_DISABLED");
    }

    @Test
    @DisplayName("外場の営業の班が開いていなければコードを出さない")
    void noCodeWithoutLiveFieldShift() {
        var s = admin();
        assertThat(s.enabled()).isTrue();
        assertThat(s.live()).isFalse();
        assertThat(s.code()).isNull();
        assertThat(codes("FIELD")).isZero();
        assertThatThrownBy(() -> field.dismiss("架空 操作員", "OPERATOR")).hasMessage("NO_LIVE_FIELD_SHIFT");
    }

    @Test
    @DisplayName("🔴 ① 登録 0 台: 外場のコード（用途 FIELD）を同じ権限の PC に同じ番号で。ADMIN は登録、操作員は今日だけ")
    void fieldCodeWhenNothingRegistered() {
        openFieldLive();
        var a1 = admin();
        assertThat(a1.live()).isTrue();
        assertThat(a1.registered()).isZero();
        assertThat(a1.code().kind()).isEqualTo(CodeKind.REGISTER);
        assertThat(admin().code().code()).isEqualTo(a1.code().code());
        var o = operator();
        assertThat(o.code().kind()).isEqualTo(CodeKind.TODAY);
        assertThat(o.code().code()).isNotEqualTo(a1.code().code());
        assertThat(codes("FIELD")).isEqualTo(2);
        assertThat(codes("OCR")).isZero();
        // 外場の番号は外場の平板でだけ使える（OCR の登録簿では通らない）
        assertThat(inTx(() -> entry.code(a1.code().code()))).containsEntry("state", "CHOOSE");
    }

    @Test
    @DisplayName("🔴 外場の番号と OCR の番号は別（同じ権限でも、用途ごとに 1 つ）")
    void fieldAndOcrCodesAreSeparate() {
        openFieldLive();
        jdbc.update("INSERT INTO counter_shifts(id,purpose,mode,code,opened_by,opened_by_operator_id,opened_at) "
                + "VALUES (?,'OCR','LIVE','222222','架空 太郎',7001,?)", UUID.randomUUID(), LocalDateTime.now(JST));
        var f = admin();
        var o = statuses.status("架空 管理者", "ADMIN");
        assertThat(f.code()).isNotNull();
        assertThat(o.code()).isNotNull();
        assertThat(f.code().code()).isNotEqualTo(o.code().code());
        assertThat(admin().code().code()).isEqualTo(f.code().code());
        assertThat(statuses.status("架空 管理者", "ADMIN").code().code()).isEqualTo(o.code().code());
    }

    @Test
    @DisplayName("② 登録はあるがつながっていない: 台数と名前・最後の接続は昨日の最後の応答（再起動後は昨日入った時刻）")
    void registeredButOffline() {
        String key = register("外場 DT3");
        UUID yesterday = openFieldLive();
        inTx(() -> entry.enterWithKey(key));
        LocalDateTime entered = LocalDateTime.now(JST).minusDays(1).withHour(8).withMinute(0).withSecond(0).withNano(0);
        LocalDateTime lastBeat = entered.withHour(17).withMinute(40);
        jdbc.update("UPDATE field_terminals SET issued_at_ms = ?", ms(entered));
        jdbc.update("UPDATE registered_terminals SET last_seen_at = ?", entered);
        UUID row = jdbc.queryForObject("SELECT id FROM field_terminals", UUID.class);
        presence.seen(row, ms(lastBeat));
        close(yesterday);
        openFieldLive();

        var s = admin();
        assertThat(s.registered()).isEqualTo(1);
        assertThat(s.connected()).isEmpty();
        assertThat(s.offline()).singleElement().satisfies(t -> {
            assertThat(t.name()).isEqualTo("外場 DT3");
            assertThat(t.lastSeenAt()).isEqualTo(lastBeat);
        });
        assertThat(s.code()).isNotNull();

        restartWithoutHeartbeats();
        assertThat(admin().offline()).singleElement().satisfies(t -> assertThat(t.lastSeenAt()).isEqualTo(entered));
    }

    private static long ms(LocalDateTime t) {
        return t.atZone(JST).toInstant().toEpochMilli();
    }

    /** 心跳を忘れた presence で組み直す（後端の再起動） */
    private void restartWithoutHeartbeats() {
        presence = new FieldTerminalPresence();
        CounterCodeHasher hasher = new CounterCodeHasher("test-pepper-0123456789abcdef");
        FieldCredentialService credentials = new FieldCredentialService("synthetic-only-field-test-key");
        FieldBusinessCodec codec = new FieldBusinessCodec();
        FieldRevocationService revocations = new FieldRevocationService(jdbc, codec, new FieldServerReceiptCodec(codec),
                mock(FieldStateService.class));
        FieldShiftService shifts = new FieldShiftService(jdbc, credentials, revocations);
        FieldTerminalPurpose purpose = new FieldTerminalPurpose(jdbc, shifts, revocations, presence);
        registry = new RegisteredTerminalService(jdbc, hasher, List.of(new OcrTerminalPurpose(jdbc, 40), purpose));
        statuses = new OcrTerminalStatusService(registry, new CounterShiftService(jdbc, new CounterDeviceService(jdbc, hasher), registry));
        field = new FieldTerminalStatusService(jdbc, statuses, true);
    }

    @Test
    @DisplayName("🔴 ④ 外場端末が 1 台つながれば、つながった端末を返しコードは出さない")
    void connectedTerminalHidesTheCode() {
        String key = register("外場 DT3");
        openFieldLive();
        assertThat(admin().code()).isNotNull();
        inTx(() -> entry.enterWithKey(key));
        var s = admin();
        assertThat(s.connected()).extracting(OcrTerminalStatusService.ConnectedTerminal::name).containsExactly("外場 DT3");
        assertThat(s.offline()).isEmpty();
        assertThat(s.code()).isNull();
    }

    @Test
    @DisplayName("🔴 「今日は外場を使わない」: 誰が・いつを班に残し、コードを出さない。2 回目は最初の記録のまま")
    void dismissRecordsWhoAndWhen() {
        UUID shift = openFieldLive();
        LocalDateTime before = LocalDateTime.now(JST).withNano(0);
        var s = field.dismiss("架空 操作員", "OPERATOR");
        assertThat(s.dismissed()).isNotNull();
        assertThat(s.dismissed().by()).isEqualTo("架空 操作員");
        assertThat(s.dismissed().at()).isAfterOrEqualTo(before);
        assertThat(s.code()).isNull();
        assertThat(admin().code()).isNull();
        assertThat(codes("FIELD")).isZero();

        var again = field.dismiss("架空 管理者", "ADMIN");
        assertThat(again.dismissed().by()).isEqualTo("架空 操作員");
        assertThat(jdbc.queryForObject("SELECT banner_dismissed_by FROM counter_shifts WHERE id = ?", String.class, shift))
                .isEqualTo("架空 操作員");
    }

    @Test
    @DisplayName("🔴 操作員名は 100 字まで登録できる —— 64 字を超えても帯は閉じられ、記録は列の幅に切る（#1010 Codex 指摘）")
    void dismissClipsALongOperatorName() {
        UUID shift = openFieldLive();
        String longName = "架".repeat(100);
        var s = field.dismiss("  " + longName + "  ", "OPERATOR");
        assertThat(s.dismissed().by()).isEqualTo("架".repeat(64));
        assertThat(jdbc.queryForObject("SELECT banner_dismissed_by FROM counter_shifts WHERE id = ?", String.class, shift))
                .isEqualTo("架".repeat(64));
    }

    @Test
    @DisplayName("🔴 次の営業開始（新しい班）ではまた帯が出る")
    void nextShiftShowsTheBannerAgain() {
        UUID today = openFieldLive();
        field.dismiss("架空 操作員", "OPERATOR");
        close(today);
        openFieldLive();
        var s = admin();
        assertThat(s.dismissed()).isNull();
        assertThat(s.code()).isNotNull();
    }

    @Test
    @DisplayName("押されていても、外場の平板がつながったことは答える（PC の緑の帯）")
    void dismissedStillReportsConnection() {
        String key = register("外場 DT3");
        openFieldLive();
        field.dismiss("架空 操作員", "OPERATOR");
        inTx(() -> entry.enterWithKey(key));
        var s = operator();
        assertThat(s.dismissed()).isNotNull();
        assertThat(s.connected()).extracting(OcrTerminalStatusService.ConnectedTerminal::name).containsExactly("外場 DT3");
    }
}
