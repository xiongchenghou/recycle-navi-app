package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.CounterJoinAttemptLimiter;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Choice;
import com.scrapmetalrecycling.service.RegisteredTerminalService.CodeKind;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 🔴 外場の固定端末（DT3）の登録（V164・大王 2026-10-19 Q 窓の問答卡・最終草稿 v2・総司令窓の定稿）。
 *
 * <ul>
 *   <li>登録した端末だけが営業（LIVE）の班次へ鍵で入る。鍵はテストの班次へ入らない</li>
 *   <li>作廃・鍵の作り直し・入り直しで、今日出ていた資格はその場で止まり、握っていた行も放す</li>
 *   <li>今日だけは名前を付ける・営業の班次が開くまでコードを使わない・登録には使えない</li>
 *   <li>二段の上線: 「未登録の端末を通さない」を入れるまで営業の班次の 6 桁でも入れる（テストはいつでも）</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("固定端末の登録（外場）（実 DB）")
class FieldRegisteredTerminalIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("field_registered_terminal_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private static TransactionTemplate tx;
    private RegisteredTerminalService registry;
    private FieldCredentialService credentials;
    private FieldShiftService shifts;
    private FieldTerminalService terminals;
    private FieldTerminalPresence presence;
    private FieldEntryService entry;
    private FieldTerminalPurpose purpose;
    private CounterCodeHasher hasher;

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
                + "sw_principals, field_terminals, terminal_enroll_codes, registered_terminals, counter_shifts CASCADE");
        jdbc.update("UPDATE terminal_registration_settings SET require_registered = FALSE");
        hasher = new CounterCodeHasher("test-pepper-0123456789abcdef");
        credentials = new FieldCredentialService("synthetic-only-field-test-key");
        FieldBusinessCodec codec = new FieldBusinessCodec();
        FieldStateService states = mock(FieldStateService.class);
        when(states.state(any(), any())).thenReturn(object("sourceStates", List.of()));
        FieldRevocationService revocations = new FieldRevocationService(jdbc, codec, new FieldServerReceiptCodec(codec), states);
        shifts = new FieldShiftService(jdbc, credentials, revocations);
        terminals = new FieldTerminalService(jdbc, credentials, shifts, revocations);
        presence = new FieldTerminalPresence();
        terminals.setPresence(presence);
        purpose = new FieldTerminalPurpose(jdbc, shifts, revocations, presence);
        registry = new RegisteredTerminalService(jdbc, hasher, List.of(new OcrTerminalPurpose(jdbc, 40), purpose));
        terminals.setRegistry(registry);
        entry = new FieldEntryService(jdbc, terminals, shifts, revocations, registry);
    }

    private <T> T inTx(Supplier<T> body) {
        return tx.execute(status -> body.get());
    }

    private UUID openShift(String mode, String code) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,purpose,mode,code,opened_by,opened_by_operator_id,opened_at) "
                + "VALUES (?,'FIELD',?,?,'架空 太郎',7001,now())", id, mode, code);
        return id;
    }

    private String issue(CodeKind kind, UUID target) {
        return registry.issueCode(RegisteredTerminalService.FIELD, kind, target, "架空 管理者",
                kind == CodeKind.TODAY ? "OPERATOR" : "ADMIN").code();
    }

    /** 登録して鍵を返す（営業開始の前なので WAITING・鍵だけ渡る） */
    private String register(String name) {
        Map<String, Object> r = inTx(() -> entry.enroll(issue(CodeKind.REGISTER, null), Choice.REGISTER, name));
        assertThat(r.get("state")).isEqualTo("WAITING");
        assertThat((String) r.get("terminalKey")).startsWith("term1.");
        return (String) r.get("terminalKey");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> join(Map<String, Object> reply) {
        return (Map<String, Object>) reply.get("join");
    }

    private static String credential(Map<String, Object> reply) {
        return (String) join(reply).get("credential");
    }

    private static int status(Runnable r) {
        try {
            r.run();
        } catch (FieldProtocolException e) {
            return e.status();
        }
        return 200;
    }

    private static String code(Runnable r) {
        try {
            r.run();
        } catch (FieldProtocolException e) {
            return e.code();
        }
        return null;
    }

    @Test
    @DisplayName("🔴 登録 → 営業開始の前は待つ → 開いたら鍵で営業の班次へ（名前は登録名・資格はそのまま使える）")
    void registeredEntersLiveAfterOpening() {
        String key = register("外場1");
        assertThat(inTx(() -> entry.enterWithKey(key)).get("state")).isEqualTo("WAITING");

        UUID live = openShift("LIVE", "111111");
        Map<String, Object> r = inTx(() -> entry.enterWithKey(key));
        assertThat(r).containsEntry("wireVersion", "field-enter/1").containsEntry("state", "OPEN")
                .containsEntry("terminalName", "外場1").containsEntry("terminalKey", null).containsEntry("todayOnly", false);
        assertThat(join(r)).containsEntry("wireVersion", "field-join/1").containsEntry("terminalLabel", "外場1");
        var verified = terminals.verify(credential(r));
        assertThat(verified.principal().shiftId()).isEqualTo(live);
        assertThat(verified.principal().mode()).isEqualTo("LIVE");
        UUID registered = registry.verifyKey(RegisteredTerminalService.FIELD, key).orElseThrow().id();
        assertThat(jdbc.queryForObject("SELECT registered_terminal_id FROM field_terminals WHERE id = ?::uuid",
                UUID.class, join(r).get("terminalId"))).isEqualTo(registered);
        // 鍵は平文で残さない
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals WHERE key_lookup = ? OR key_verifier = ?",
                Integer.class, key, key)).isZero();
    }

    @Test
    @DisplayName("🔴 鍵の lookup は当たるが verifier が違う → 401 NOT_REGISTERED・最後の接続も打たない（#982 A 査読）")
    void lookupHitButVerifierMismatchIsRefused() {
        String key = register("外場1");
        openShift("LIVE", "111111");
        String salt = jdbc.queryForObject("SELECT key_salt FROM registered_terminals WHERE name = '外場1'", String.class).trim();
        LocalDateTime seen = LocalDateTime.of(2026, 10, 1, 9, 0);
        // lookup はそのまま（同じ行に当たる）・verifier だけ別の鍵のものへ
        jdbc.update("UPDATE registered_terminals SET key_verifier = ?, last_seen_at = ? WHERE name = '外場1'",
                hasher.verifier(key + "x", salt), seen);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals WHERE key_lookup = ?", Integer.class,
                hasher.lookup(key))).isEqualTo(1);
        assertThat(code(() -> inTx(() -> entry.enterWithKey(key)))).isEqualTo("NOT_REGISTERED");
        assertThat(registry.verifyKey(RegisteredTerminalService.FIELD, key)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT last_seen_at FROM registered_terminals WHERE name = '外場1'", LocalDateTime.class))
                .isEqualTo(seen);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM field_terminals WHERE registered_terminal_id IS NOT NULL",
                Integer.class)).isZero();
    }

    @Test
    @DisplayName("🔴 知らない鍵・OCR の鍵・空は 401 NOT_REGISTERED")
    void unknownOrOcrKeyIsNotRegistered() {
        openShift("LIVE", "111111");
        assertThat(code(() -> inTx(() -> entry.enterWithKey("term1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"))))
                .isEqualTo("NOT_REGISTERED");
        assertThat(status(() -> inTx(() -> entry.enterWithKey(null)))).isEqualTo(401);
        String ocrKey = registry.consumeCode(RegisteredTerminalService.OCR,
                registry.issueCode(RegisteredTerminalService.OCR, CodeKind.REGISTER, null, "架空 管理者", "ADMIN").code(),
                Choice.REGISTER, "受付1").plainKey();
        assertThat(code(() -> inTx(() -> entry.enterWithKey(ocrKey)))).isEqualTo("NOT_REGISTERED");
    }

    @Test
    @DisplayName("🔴 営業の班次が開いていて登録端末もあるとき、/field-agent/enter に知らない鍵・作廃した鍵・OCR の鍵 → 401 NOT_REGISTERED、資格は 1 本も出ない（A 査読 10-20）")
    void enterEndpointRefusesForeignKeysWithoutIssuing() {
        String kept = register("外場1");            // 取り違えて入れる相手がいる状態にしておく
        String revoked = register("外場2");
        UUID revokedId = registry.verifyKey(RegisteredTerminalService.FIELD, revoked).orElseThrow().id();
        tx.executeWithoutResult(s -> registry.revoke(revokedId, "紛失", "架空 管理者", "ADMIN"));
        String ocrKey = registry.consumeCode(RegisteredTerminalService.OCR,
                registry.issueCode(RegisteredTerminalService.OCR, CodeKind.REGISTER, null, "架空 管理者", "ADMIN").code(),
                Choice.REGISTER, "受付1").plainKey();
        openShift("LIVE", "111111");
        com.scrapmetalrecycling.controller.FieldAgentController controller = new com.scrapmetalrecycling.controller.FieldAgentController(
                terminals, new FieldBusinessCodec(), mock(FieldReadService.class), entry, new CounterJoinAttemptLimiter(), mock(FieldPlateCandidateService.class), mock(FieldUsualProductService.class), mock(FieldProductCategoryService.class), mock(FieldCommonRemarkService.class));
        for (String key : new String[] {"term1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", revoked, ocrKey}) {
            byte[] body = ("{\"terminalKey\":\"" + key + "\"}").getBytes(StandardCharsets.UTF_8);
            assertThatThrownBy(() -> inTx(() -> controller.enter(body)))
                    .isInstanceOfSatisfying(FieldProtocolException.class, e -> {
                        assertThat(e.status()).isEqualTo(401);
                        assertThat(e.code()).isEqualTo("NOT_REGISTERED");
                    });
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM field_terminals", Integer.class)).as(key).isZero();
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sw_principals", Integer.class)).as(key).isZero();
        }
        // 正しい鍵なら入れる（この試験が「誰も入れない」で通っているのではないことの確かめ）
        assertThat(inTx(() -> entry.enterWithKey(kept)).get("state")).isEqualTo("OPEN");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM field_terminals", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 鍵はテストの班次へ入らない（テストの班次しか開いていなければ待つ）")
    void keyNeverEntersTest() {
        String key = register("外場1");
        openShift("TEST", "222222");
        assertThat(inTx(() -> entry.enterWithKey(key)).get("state")).isEqualTo("WAITING");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM field_terminals", Integer.class)).isZero();
    }

    @Test
    @DisplayName("🔴 作廃: 今日出ていた資格はその場で止まり、握っていた行を放す。鍵はもう入れない")
    void revokeStopsCredentialAndReleasesLease() {
        String key = register("外場1");
        UUID live = openShift("LIVE", "111111");
        Map<String, Object> r = inTx(() -> entry.enterWithKey(key));
        String cred = credential(r);
        String terminalId = (String) join(r).get("terminalId");
        String deviceKey = (String) join(r).get("deviceKey");
        UUID work = seedLeasedLine(live, terminalId, deviceKey);

        UUID registered = registry.verifyKey(RegisteredTerminalService.FIELD, key).orElseThrow().id();
        tx.executeWithoutResult(s -> registry.revoke(registered, "紛失", "架空 管理者", "ADMIN"));

        assertThat(status(() -> terminals.verify(cred))).isEqualTo(401);
        assertThat(jdbc.queryForObject("SELECT revoked_reason FROM field_terminals WHERE id = ?::uuid", String.class, terminalId))
                .isEqualTo("TERMINAL_REVOKED");
        assertThat(jdbc.queryForObject("SELECT lease_actor_kind FROM shared_work_lines WHERE work_id = ?", String.class, work))
                .isNull();
        assertThat(code(() -> inTx(() -> entry.enterWithKey(key)))).isEqualTo("NOT_REGISTERED");
    }

    @Test
    @DisplayName("🔴 鍵の作り直し: 6 桁を打つとその場で新しい鍵で入り、古い鍵・古い資格は止まる")
    void rekeyReplacesKeyAndStopsOldCredential() {
        String key = register("外場1");
        openShift("LIVE", "111111");
        String oldCred = credential(inTx(() -> entry.enterWithKey(key)));
        UUID registered = registry.verifyKey(RegisteredTerminalService.FIELD, key).orElseThrow().id();

        String rekey = issue(CodeKind.REKEY, registered);
        Map<String, Object> r = inTx(() -> entry.code(rekey));
        assertThat(r.get("state")).isEqualTo("OPEN");
        String newKey = (String) r.get("terminalKey");
        assertThat(newKey).startsWith("term1.").isNotEqualTo(key);
        assertThat(r.get("terminalName")).isEqualTo("外場1");
        assertThat(status(() -> terminals.verify(oldCred))).isEqualTo(401);
        assertThat(terminals.verify(credential(r)).principal().mode()).isEqualTo("LIVE");
        assertThat(code(() -> inTx(() -> entry.enterWithKey(key)))).isEqualTo("NOT_REGISTERED");
        assertThat(inTx(() -> entry.enterWithKey(newKey)).get("state")).isEqualTo("OPEN");
    }

    @Test
    @DisplayName("🔴 入り直し: 同じ登録端末が鍵で入り直すと前の資格は外れる（PC の一覧に幽霊を残さない）")
    void reEntryReplacesEarlierCredential() {
        String key = register("外場1");
        openShift("LIVE", "111111");
        String first = credential(inTx(() -> entry.enterWithKey(key)));
        String second = credential(inTx(() -> entry.enterWithKey(key)));
        assertThat(status(() -> terminals.verify(first))).isEqualTo(401);
        assertThat(terminals.verify(second)).isNotNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM field_terminals WHERE status = 'ACTIVE'", Integer.class))
                .isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 今日だけ: 営業開始の前はコードを使わずに待つ → 開いたら名前つきで入る・2 回目は使えない")
    void todayOnlyWaitsWithoutConsuming() {
        String today = issue(CodeKind.TODAY, null);
        assertThat(inTx(() -> entry.code(today))).containsEntry("state", "CHOOSE").containsEntry("codeKind", "TODAY");
        assertThat(inTx(() -> entry.enroll(today, Choice.TODAY, "臨時：外場")).get("state")).isEqualTo("WAITING");

        openShift("LIVE", "111111");
        Map<String, Object> r = inTx(() -> entry.enroll(today, Choice.TODAY, "臨時：外場"));
        assertThat(r).containsEntry("state", "OPEN").containsEntry("todayOnly", true).containsEntry("terminalKey", null);
        assertThat(join(r).get("terminalLabel")).isEqualTo("臨時：外場");
        assertThat(jdbc.queryForObject("SELECT registered_terminal_id FROM field_terminals WHERE id = ?::uuid",
                UUID.class, join(r).get("terminalId"))).isNull();
        assertThat(code(() -> inTx(() -> entry.enroll(today, Choice.TODAY, "臨時：外場")))).isEqualTo("NOT_AUTHORIZED");
    }

    @Test
    @DisplayName("🔴 今日だけのコードで登録はできない・名前が無ければ断る（待たせる前に）")
    void todayCodeCannotRegisterAndNeedsName() {
        String today = issue(CodeKind.TODAY, null);
        assertThat(code(() -> inTx(() -> entry.enroll(today, Choice.REGISTER, "外場1")))).isEqualTo("TODAY_ONLY_CODE");
        assertThat(code(() -> inTx(() -> entry.enroll(today, Choice.TODAY, "  ")))).isEqualTo("INVALID_NAME");
        assertThat(code(() -> inTx(() -> entry.enroll(today, Choice.TODAY, null)))).isEqualTo("INVALID_NAME");
        // まだ使える
        assertThat(registry.peekCode(RegisteredTerminalService.FIELD, today)).contains(CodeKind.TODAY);
    }

    @Test
    @DisplayName("🔴 登録用のコードは打っただけでは使わない（CHOOSE）・同じ名前は 409")
    void registerCodeChoosesThenDuplicateNameIs409() {
        register("外場1");
        String code = issue(CodeKind.REGISTER, null);
        assertThat(inTx(() -> entry.code(code))).containsEntry("state", "CHOOSE").containsEntry("codeKind", "REGISTER");
        assertThat(registry.peekCode(RegisteredTerminalService.FIELD, code)).contains(CodeKind.REGISTER);
        assertThat(code(() -> inTx(() -> entry.enroll(code, Choice.REGISTER, "外場1")))).isEqualTo("DUPLICATE_NAME");
        assertThat(registry.peekCode(RegisteredTerminalService.FIELD, code)).contains(CodeKind.REGISTER);
    }

    @Test
    @DisplayName("🔴 二段の上線: 営業の班次の 6 桁は「未登録の端末を通さない」が切れている間だけ・テストはいつでも")
    void liveShiftCodeOnlyWhileRegistrationNotRequired() {
        openShift("LIVE", "111111");
        openShift("TEST", "222222");
        assertThat(inTx(() -> entry.code("111111")).get("state")).isEqualTo("OPEN");

        jdbc.update("UPDATE terminal_registration_settings SET require_registered = TRUE");
        assertThat(code(() -> inTx(() -> entry.code("111111")))).isEqualTo("NOT_AUTHORIZED");
        Map<String, Object> test = inTx(() -> entry.code("222222"));
        assertThat(test).containsEntry("state", "OPEN").containsEntry("todayOnly", true);
        assertThat(terminals.verify(credential(test)).principal().mode()).isEqualTo("TEST");
    }

    @Test
    @DisplayName("🔴 OCR のコードは外場では使えない（外場の 6 桁としても通らない）")
    void ocrCodeDoesNotWorkForField() {
        openShift("LIVE", "111111");
        String ocr = registry.issueCode(RegisteredTerminalService.OCR, CodeKind.REGISTER, null, "架空 管理者", "ADMIN").code();
        assertThat(code(() -> inTx(() -> entry.code(ocr)))).isEqualTo("NOT_AUTHORIZED");
        assertThat(code(() -> inTx(() -> entry.enroll(ocr, Choice.REGISTER, "外場1")))).isEqualTo("NOT_AUTHORIZED");
        assertThat(registry.peekCode(RegisteredTerminalService.OCR, ocr)).contains(CodeKind.REGISTER);
    }

    @Test
    @DisplayName("PC の一覧: 今日だけは名前・つながっているか、登録端末は connected に出る。今日だけを外すと資格が止まる（登録端末は外さない）")
    void todayOnlyListingAndCut() {
        String key = register("外場1");
        openShift("LIVE", "111111");
        Map<String, Object> reg = inTx(() -> entry.enterWithKey(key));
        String today = issue(CodeKind.TODAY, null);
        Map<String, Object> t = inTx(() -> entry.enroll(today, Choice.TODAY, "臨時：外場"));
        UUID todayId = UUID.fromString((String) join(t).get("terminalId"));
        UUID regTerminal = UUID.fromString((String) join(reg).get("terminalId"));

        var listed = purpose.todayOnly();
        assertThat(listed).extracting(RegisteredTerminalPurpose.TodayOnly::name).containsExactly("臨時：外場");
        assertThat(listed.getFirst().connected()).isTrue();
        UUID registered = registry.verifyKey(RegisteredTerminalService.FIELD, key).orElseThrow().id();
        assertThat(purpose.connected()).isEqualTo(Set.of(registered));

        assertThat(inTx(() -> purpose.cutToday(regTerminal, "架空 操作員"))).isFalse();
        assertThat(inTx(() -> purpose.cutToday(todayId, "架空 操作員"))).isTrue();
        assertThat(status(() -> terminals.verify(credential(t)))).isEqualTo(401);
        assertThat(terminals.verify(credential(reg))).isNotNull();
        assertThat(purpose.todayOnly()).isEmpty();
        assertThat(inTx(() -> purpose.cutToday(todayId, "架空 操作員"))).isFalse();
    }

    @Test
    @DisplayName("🔴 PC の一覧の版: 登録端末ごとに最後に応答した資格の行が名乗った版（昨日の古い版で今日を上書きしない・今日だけ／名乗らない端末は出さない）（11-13 DT3）")
    void appVersionsFollowTheLatestAnsweringRow() {
        String key = register("外場1");
        UUID yesterday = openShift("LIVE", "111111");
        UUID row1 = UUID.fromString((String) join(inTx(() -> entry.enterWithKey(key))).get("terminalId"));
        jdbc.update("UPDATE counter_shifts SET closed_at = now(), closed_by = '架空 太郎' WHERE id = ?", yesterday);
        openShift("LIVE", "333333");
        UUID row2 = UUID.fromString((String) join(inTx(() -> entry.enterWithKey(key))).get("terminalId"));
        assertThat(row2).isNotEqualTo(row1);
        UUID registered = registry.verifyKey(RegisteredTerminalService.FIELD, key).orElseThrow().id();
        Map<String, Object> t = inTx(() -> entry.enroll(issue(CodeKind.TODAY, null), Choice.TODAY, "臨時：外場"));
        UUID todayRow = UUID.fromString((String) join(t).get("terminalId"));

        presence.seen(row1, 2_000_000_000_000L);
        presence.version(row1, "b2026-11-12.2242.gdc0a-6b2");
        presence.seen(row2, 1_000_000_000_000L);
        presence.version(row2, "b2026-11-13.1012.g31f6-2c4");
        presence.version(todayRow, "b2026-11-13.1012.g31f6-2c4");
        assertThat(purpose.appVersions()).as("最後に応答したのは row1").isEqualTo(Map.of(registered, "b2026-11-12.2242.gdc0a-6b2"));

        presence.seen(row2, 3_000_000_000_000L);
        assertThat(purpose.appVersions()).as("今日の行が後から応答した").isEqualTo(Map.of(registered, "b2026-11-13.1012.g31f6-2c4"));
    }

    @Test
    @DisplayName("版を名乗っていない端末は一覧の版に出ない")
    void appVersionsOmitSilentTerminals() {
        String key = register("外場1");
        openShift("LIVE", "111111");
        inTx(() -> entry.enterWithKey(key));
        assertThat(purpose.appVersions()).isEmpty();
    }

    @Test
    @DisplayName("名前が長い（漢字 32 字）と field_terminals の札は 64 バイトに収め、登録簿の名前は縮めない")
    void longNameIsClippedOnlyOnTheLabel() {
        String name = "外".repeat(32);
        String key = register(name);
        openShift("LIVE", "111111");
        Map<String, Object> r = inTx(() -> entry.enterWithKey(key));
        String label = (String) join(r).get("terminalLabel");
        assertThat(label.getBytes(StandardCharsets.UTF_8).length).isLessThanOrEqualTo(64);
        assertThat(label).isEqualTo("外".repeat(21));
        assertThat(registry.verifyKey(RegisteredTerminalService.FIELD, key).orElseThrow().name()).isEqualTo(name);
    }

    @Test
    @DisplayName("🔴 外場の班次のコードは開いている登録用のコードと重ねない（同じ 6 桁が 2 つの意味を持たない）")
    @SuppressWarnings("unchecked")
    void shiftCodeAvoidsOpenEnrollCodes() {
        long op = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) VALUES ('架空 太郎','zz-field-reg','ADMIN',true) "
                + "ON CONFLICT (login_code) DO UPDATE SET active = true RETURNING id", Long.class);
        var actor = new CurrentActor(op, "zz-field-reg", "架空 太郎", "ADMIN", Set.of());
        RegisteredTerminalService taken = mock(RegisteredTerminalService.class);
        when(taken.isOpenEnrollCode(anyString())).thenReturn(true);
        ObjectProvider<RegisteredTerminalService> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(taken);
        shifts.setRegistry(provider);
        assertThat(status(() -> inTx(() -> shifts.open("LIVE", actor)))).isEqualTo(503);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_shifts", Integer.class)).isZero();

        when(taken.isOpenEnrollCode(anyString())).thenReturn(false);
        assertThat(inTx(() -> shifts.open("LIVE", actor)).code()).matches("[0-9]{6}");
    }

    /** その外場端末が 1 行を握っている共有作業を作る（作廃で放すのを確かめる） */
    private UUID seedLeasedLine(UUID shift, String terminalId, String deviceKey) {
        UUID work = UUID.randomUUID();
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,"
                + "sequence_claimed,digest_version,digest,outcome,reply_utf8,originating_client_session,created_at_ms) "
                + "VALUES('FIELD_TERMINAL',?,?,'create','sw-wire/1','createWork','create',FALSE,'sw-digest/1',?,'accepted',?,'test',1)",
                terminalId, deviceKey, "c".repeat(64), "{\"outcome\":\"accepted\"}".getBytes(StandardCharsets.UTF_8));
        jdbc.update("INSERT INTO shared_works(id,scope_shift_id,call_date,call_number,epoch,seq,lifecycle,metadata_json_text,"
                + "events_retained_from_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) "
                + "VALUES(?,?,DATE '2026-10-19',1,1,1,'open','{}',0,'FIELD_TERMINAL',?,?,'create',1,1)", work, shift, terminalId, deviceKey);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,version,fence,lease_actor_kind,lease_actor_id_text,lease_device_key,"
                + "lease_holder_ref,lease_expires_at_ms,created_seq,created_actor_kind,created_actor_id_text,created_device_key,"
                + "created_request_id,created_at_ms,updated_at_ms) VALUES(?,'line',1,1,'FIELD_TERMINAL',?,?,'holder',?,1,"
                + "'FIELD_TERMINAL',?,?,'create',1,1)", work, terminalId, deviceKey, System.currentTimeMillis() + 60_000, terminalId, deviceKey);
        return work;
    }
}
