package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterCodeHasher;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import com.scrapmetalrecycling.service.RegisteredTerminalService.CodeKind;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Registered;
import com.scrapmetalrecycling.service.StoreAgentModule;
import com.scrapmetalrecycling.service.StoreAgentSecretCipher;
import com.scrapmetalrecycling.service.StoreAgentService;
import com.scrapmetalrecycling.service.StoreAgentService.HeartbeatResult;
import com.scrapmetalrecycling.service.StoreAgentService.LeaseView;
import com.scrapmetalrecycling.service.StoreAgentService.ModuleConfig;
import com.scrapmetalrecycling.service.StoreAgentService.ModuleStatus;
import com.scrapmetalrecycling.service.StoreTerminalPurpose;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.fasterxml.jackson.databind.ObjectMapper;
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
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 店舗アプリ 第 1 期（V212〔仮番〕・大王 2026-11-11 設計草稿 v1・「按推荐走」）を実 DB で確かめる。
 *
 * <ul>
 *   <li>6 桁で登録すると鍵が 1 回だけ出る。店舗アプリに「今日だけ」は無い</li>
 *   <li>「別の PC へ移す」＝鍵の作り直し: 設定はそのまま・古い鍵は効かない・古い PC の租約は放れる</li>
 *   <li>🔴 同じモジュールを同時に動かせるのは 1 台だけ（裁定 34）。同時に心跳しても 2 台は取れない</li>
 *   <li>暗証番号は暗号文だけ・画面の一覧に値が出ない・鍵が無ければ保存を断る（裁定①）</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("店舗アプリ 第 1 期（実 DB）")
class StoreAgentIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("store_agent_test").withUsername("test").withPassword("test");

    private static final String SECRET_KEY = "test-store-agent-secret-key-0123456789";
    private static DataSource ds;
    private static JdbcTemplate jdbc;
    private RegisteredTerminalService registry;
    private StoreAgentService service;
    private StoreAgentService serviceWithoutKey;

    @BeforeAll
    static void migrate() {
        ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM store_agent_module_leases");
        jdbc.update("DELETE FROM store_agent_secrets");
        jdbc.update("DELETE FROM store_agent_settings");
        jdbc.update("DELETE FROM terminal_enroll_codes");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM registered_terminals");
        CounterCodeHasher hasher = new CounterCodeHasher("test-pepper-0123456789abcdef");
        registry = new RegisteredTerminalService(jdbc, hasher, List.of(new StoreTerminalPurpose(jdbc, 45)));
        service = new StoreAgentService(jdbc, registry, new StoreAgentSecretCipher(SECRET_KEY), 45);
        serviceWithoutKey = new StoreAgentService(jdbc, registry, new StoreAgentSecretCipher(""), 45);
    }

    private String registerCode() {
        return registry.issueCode(RegisteredTerminalService.STORE, CodeKind.REGISTER, null, "架空 管理者", "ADMIN").code();
    }

    private Registered enrollAs(String pcName) {
        StoreAgentService.EnrollResult r = service.enroll(registerCode(), pcName);
        return service.authenticate(r.terminalKey()).orElseThrow();
    }

    private void enable(Registered t, String... modules) {
        Map<String, ModuleConfig> m = new java.util.HashMap<>();
        for (String name : modules) m.put(name, new ModuleConfig(true, Map.of()));
        service.updateModules(t.id(), m, "架空 管理者", "ADMIN");
    }

    private static String stateOf(HeartbeatResult r, String module) {
        return r.modules().stream().filter(v -> v.module().equals(module)).findFirst().map(LeaseView::state).orElseThrow();
    }

    @Test
    @DisplayName("6 桁で登録すると鍵が 1 回だけ出て、その鍵で入れる。設定は空で始まる")
    void enrollIssuesKeyOnce() {
        StoreAgentService.EnrollResult r = service.enroll(registerCode(), "事務所 PC");
        assertThat(r.terminalKey()).startsWith(RegisteredTerminalService.KEY_PREFIX);
        assertThat(r.rekeyed()).isFalse();
        Registered t = service.authenticate(r.terminalKey()).orElseThrow();
        assertThat(t.name()).isEqualTo("事務所 PC");
        StoreAgentService.AgentConfig c = service.config(t);
        assertThat(c.configRevision()).isEqualTo(1);
        assertThat(c.modules()).containsKeys("PRINT_SCAN", "YARD", "CAMERA", "SCALE");
        assertThat(c.modules().values()).allMatch(m -> !m.enabled());
        // 同じコードは 2 回使えない
        assertThatThrownBy(() -> service.enroll("000000", "別の PC"))
                .isInstanceOf(RegisteredTerminalService.NoSuchCodeException.class);
        // OCR 用の鍵としては通らない（用途が違う）
        assertThat(registry.verifyKey(RegisteredTerminalService.OCR, r.terminalKey())).isEmpty();
    }

    @Test
    @DisplayName("店舗アプリに「今日だけ」は無い（サービスでも DB の CHECK でも止まる）")
    void noTodayOnlyForStore() {
        assertThatThrownBy(() -> registry.issueCode(RegisteredTerminalService.STORE, CodeKind.TODAY, null, "架空", "ADMIN"))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);
        String code = registerCode();
        assertThatThrownBy(() -> registry.consumeCode(RegisteredTerminalService.STORE, code,
                RegisteredTerminalService.Choice.TODAY, null))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO terminal_enroll_codes (id, purpose, kind, code_lookup, issued_at, "
                        + "issued_by, issued_role, expires_at) VALUES (?, 'STORE', 'TODAY', ?, now(), 'x', 'ADMIN', now())",
                UUID.randomUUID(), "f".repeat(64)))
                .hasMessageContaining("ck_enroll_code_store_no_today");
    }

    @Test
    @DisplayName("別の PC へ移す: 設定と暗証番号はそのまま・古い鍵は 401・古い PC の租約は放れる")
    void moveKeepsSettingsAndKillsOldKey() {
        StoreAgentService.EnrollResult first = service.enroll(registerCode(), "旧 PC");
        Registered old = service.authenticate(first.terminalKey()).orElseThrow();
        service.updateModules(old.id(), Map.of("PRINT_SCAN", new ModuleConfig(true, Map.of("windowsPrinterName", "EPSON LP-S180"))),
                "架空 管理者", "ADMIN");
        service.setSecret(old.id(), "CAMERA", "nvrPassword", "nvr-pass-1", "架空 管理者", "ADMIN");
        assertThat(stateOf(service.heartbeat(old, "1.0.0", Map.of()), "PRINT_SCAN")).isEqualTo("ACTIVE");

        String move = registry.issueCode(RegisteredTerminalService.STORE, CodeKind.REKEY, old.id(), "架空 管理者", "ADMIN").code();
        StoreAgentService.EnrollResult moved = service.enroll(move, null);
        assertThat(moved.rekeyed()).isTrue();
        assertThat(moved.terminalId()).isEqualTo(old.id());

        assertThat(service.authenticate(first.terminalKey())).as("古い鍵は効かない").isEmpty();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM store_agent_module_leases", Integer.class))
                .as("古い PC の租約は放れる").isZero();
        Registered fresh = service.authenticate(moved.terminalKey()).orElseThrow();
        StoreAgentService.AgentConfig c = service.config(fresh);
        assertThat(c.modules().get("PRINT_SCAN").enabled()).isTrue();
        assertThat(c.modules().get("PRINT_SCAN").settings()).containsEntry("windowsPrinterName", "EPSON LP-S180");
        assertThat(c.modules().get("CAMERA").secrets()).containsEntry("nvrPassword", "nvr-pass-1");
    }

    @Test
    @DisplayName("🔴 同じモジュールは 1 台だけ: 2 台目は STANDBY で、誰が持っているかを返す")
    void secondPcWaits() {
        Registered a = enrollAs("事務所 PC");
        Registered b = enrollAs("予備 PC");
        enable(a, "PRINT_SCAN");
        enable(b, "PRINT_SCAN", "SCALE");

        assertThat(stateOf(service.heartbeat(a, "1.0.0", Map.of()), "PRINT_SCAN")).isEqualTo("ACTIVE");
        HeartbeatResult rb = service.heartbeat(b, "1.0.0", Map.of());
        LeaseView pb = rb.modules().stream().filter(v -> v.module().equals("PRINT_SCAN")).findFirst().orElseThrow();
        assertThat(pb.state()).isEqualTo("STANDBY");
        assertThat(pb.heldBy()).isEqualTo("事務所 PC");
        assertThat(stateOf(rb, "SCALE")).as("持ち主の居ないモジュールは取れる").isEqualTo("ACTIVE");
        assertThat(stateOf(rb, "CAMERA")).isEqualTo("OFF");
        // 持ち主は延ばし続けられる
        assertThat(stateOf(service.heartbeat(a, "1.0.0", Map.of()), "PRINT_SCAN")).isEqualTo("ACTIVE");
    }

    @Test
    @DisplayName("期限が切れたら次の PC が取る・切ったモジュールの租約は放す・作廃で即座に放す")
    void leaseExpiryDisableAndRevoke() {
        Registered a = enrollAs("事務所 PC");
        Registered b = enrollAs("予備 PC");
        enable(a, "PRINT_SCAN");
        enable(b, "PRINT_SCAN");
        service.heartbeat(a, null, null);

        jdbc.update("UPDATE store_agent_module_leases SET acquired_at = now() - interval '2 minutes', "
                + "expires_at = now() - interval '1 minute'");
        assertThat(stateOf(service.heartbeat(b, null, null), "PRINT_SCAN")).as("切れた後は 2 台目が取る").isEqualTo("ACTIVE");
        assertThat(stateOf(service.heartbeat(a, null, null), "PRINT_SCAN")).isEqualTo("STANDBY");

        service.updateModules(b.id(), Map.of(), "架空 管理者", "ADMIN");
        assertThat(stateOf(service.heartbeat(b, null, null), "PRINT_SCAN")).isEqualTo("OFF");
        assertThat(stateOf(service.heartbeat(a, null, null), "PRINT_SCAN")).as("切った PC は放す").isEqualTo("ACTIVE");

        registry.revoke(a.id(), "テスト", "架空 管理者", "ADMIN");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM store_agent_module_leases WHERE terminal_id = ?",
                Integer.class, a.id())).as("作廃で即座に放す").isZero();
    }

    @Test
    @DisplayName("第 2 期: スキャナ代理の通路は「いま印刷・スキャンの租約を持つ PC の鍵」だけ（待機・期限切れ・作廃・知らない鍵は否）")
    void scannerChannelNeedsTheLease() {
        StoreAgentService.EnrollResult ra = service.enroll(registerCode(), "事務所 PC");
        StoreAgentService.EnrollResult rb = service.enroll(registerCode(), "予備 PC");
        Registered a = service.authenticate(ra.terminalKey()).orElseThrow();
        Registered b = service.authenticate(rb.terminalKey()).orElseThrow();
        enable(a, "PRINT_SCAN");
        enable(b, "PRINT_SCAN");
        assertThat(service.holdsModule(ra.terminalKey(), StoreAgentModule.PRINT_SCAN)).as("心跳の前は持っていない").isFalse();
        service.heartbeat(a, null, null);
        service.heartbeat(b, null, null);
        assertThat(service.holdsModule(ra.terminalKey(), StoreAgentModule.PRINT_SCAN)).isTrue();
        assertThat(service.holdsModule(rb.terminalKey(), StoreAgentModule.PRINT_SCAN)).as("待機中の PC").isFalse();
        assertThat(service.holdsModule(ra.terminalKey(), StoreAgentModule.SCALE)).as("別のモジュール").isFalse();
        assertThat(service.holdsModule("term1.unknown", StoreAgentModule.PRINT_SCAN)).isFalse();

        jdbc.update("UPDATE store_agent_module_leases SET acquired_at = now() - interval '2 minutes', "
                + "expires_at = now() - interval '1 minute'");
        assertThat(service.holdsModule(ra.terminalKey(), StoreAgentModule.PRINT_SCAN)).as("期限切れ").isFalse();

        service.heartbeat(a, null, null);
        registry.revoke(a.id(), "テスト", "架空", "ADMIN");
        assertThat(service.holdsModule(ra.terminalKey(), StoreAgentModule.PRINT_SCAN)).as("作廃").isFalse();
    }

    @Test
    @DisplayName("🔴 同時に心跳しても、同じモジュールを 2 台が取ることは無い（50 回）")
    void concurrentHeartbeatsNeverDoubleLease() throws Exception {
        Registered a = enrollAs("PC-A");
        Registered b = enrollAs("PC-B");
        enable(a, "PRINT_SCAN");
        enable(b, "PRINT_SCAN");
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 50; round++) {
                jdbc.update("DELETE FROM store_agent_module_leases");
                CountDownLatch go = new CountDownLatch(1);
                List<Future<String>> results = new ArrayList<>();
                for (Registered t : List.of(a, b)) {
                    results.add(pool.submit(() -> {
                        go.await();
                        return stateOf(service.heartbeat(t, null, null), "PRINT_SCAN");
                    }));
                }
                go.countDown();
                List<String> states = new ArrayList<>();
                for (Future<String> f : results) states.add(f.get());
                assertThat(states).as("round %d", round).containsExactlyInAnyOrder("ACTIVE", "STANDBY");
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    @DisplayName("暗証番号: DB には暗号文だけ・画面の一覧には名前だけ・端末には平文・空で消す")
    void secretsAreNeverShownToTheScreen() throws Exception {
        Registered t = enrollAs("事務所 PC");
        service.setSecret(t.id(), "CAMERA", "nvrPassword", "nvr-very-secret", "架空 管理者", "ADMIN");

        String stored = jdbc.queryForObject("SELECT ciphertext FROM store_agent_secrets", String.class);
        assertThat(stored).startsWith("v1:").doesNotContain("nvr-very-secret");

        String overviewJson = new ObjectMapper().findAndRegisterModules().writeValueAsString(service.overview());
        assertThat(overviewJson).doesNotContain("nvr-very-secret").doesNotContain(stored).contains("nvrPassword");
        assertThat(service.overview().secretKeyConfigured()).isTrue();

        assertThat(service.config(t).modules().get("CAMERA").secrets()).containsEntry("nvrPassword", "nvr-very-secret");
        assertThat(jdbc.queryForObject("SELECT last_read_at FROM store_agent_secrets", java.time.LocalDateTime.class))
                .as("取り出した時刻を残す").isNotNull();

        service.setSecret(t.id(), "CAMERA", "nvrPassword", "", "架空 管理者", "ADMIN");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM store_agent_secrets", Integer.class)).isZero();
    }

    @Test
    @DisplayName("暗証番号: 鍵が無ければ保存を断る・知らない名前は断る・行を写しても他の端末では読めない")
    void secretsFailClosed() {
        Registered t = enrollAs("事務所 PC");
        Registered other = enrollAs("予備 PC");
        assertThatThrownBy(() -> serviceWithoutKey.setSecret(t.id(), "CAMERA", "nvrPassword", "x", "架空", "ADMIN"))
                .isInstanceOf(StoreAgentSecretCipher.NotConfiguredException.class);
        assertThatThrownBy(() -> service.setSecret(t.id(), "PRINT_SCAN", "nvrPassword", "x", "架空", "ADMIN"))
                .isInstanceOf(IllegalArgumentException.class);
        // 改行・制御文字の入った暗証番号は断る（代理の設定ファイル・ログの行を割らせない）
        assertThatThrownBy(() -> service.setSecret(t.id(), "CAMERA", "nvrPassword", "a\nb", "架空", "ADMIN"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.setSecret(t.id(), "CAMERA", "nvrPassword", "a\u0007b", "架空", "ADMIN"))
                .isInstanceOf(IllegalArgumentException.class);

        service.setSecret(t.id(), "CAMERA", "nvrPassword", "nvr-1", "架空", "ADMIN");
        jdbc.update("INSERT INTO store_agent_secrets (terminal_id, module, name, ciphertext, updated_at, updated_by) "
                + "SELECT ?, module, name, ciphertext, updated_at, updated_by FROM store_agent_secrets WHERE terminal_id = ?",
                other.id(), t.id());
        // 写した暗号文は他の端末では読めない。ただし設定全体は断らず、その 1 件だけ渡さない
        // （鍵を替えた日に暗証番号の要らない印刷まで止まらないように）
        service.updateModules(other.id(), Map.of("PRINT_SCAN", new StoreAgentService.ModuleConfig(true, Map.of())), "架空", "ADMIN");
        StoreAgentService.AgentConfig c = service.config(other);
        assertThat(c.modules().get("CAMERA").secrets()).doesNotContainKey("nvrPassword");
        assertThat(c.modules().get("PRINT_SCAN").enabled()).isTrue();
        assertThat(service.config(t).modules().get("CAMERA").secrets()).containsEntry("nvrPassword", "nvr-1");

        // 画面: 読めない 1 件は「設定済み」のまま黙らせず、その端末のその名前だけ「読めない」と言う
        Map<java.util.UUID, StoreAgentService.AdminRow> rows = new java.util.HashMap<>();
        service.overview().terminals().forEach(r -> rows.put(r.id(), r));
        assertThat(rows.get(other.id()).secretsSet()).containsEntry("CAMERA", java.util.List.of("nvrPassword"));
        assertThat(rows.get(other.id()).secretsUnreadable()).containsEntry("CAMERA", java.util.List.of("nvrPassword"));
        assertThat(rows.get(t.id()).secretsUnreadable()).isEmpty();
        // 鍵が無いサーバーでは読めるか分からない —— 「読めない」とは言わない（鍵が無い警告は別に出る）
        assertThat(serviceWithoutKey.overview().terminals()).allSatisfy(r -> assertThat(r.secretsUnreadable()).isEmpty());
        // 入れ直せば読める
        service.setSecret(other.id(), "CAMERA", "nvrPassword", "nvr-2", "架空", "ADMIN");
        assertThat(service.overview().terminals().stream().filter(r -> r.id().equals(other.id())).findFirst().orElseThrow()
                .secretsUnreadable()).isEmpty();
    }

    @Test
    @DisplayName("壊れた PC（作廃済み）の設定を新しい PC へ写す: 暗号はやり直して読める")
    void copyFromRevokedPc() {
        Registered broken = enrollAs("壊れた PC");
        service.updateModules(broken.id(), Map.of("YARD", new ModuleConfig(true, Map.of("gateChannel", "4"))), "架空", "ADMIN");
        service.setSecret(broken.id(), "YARD", "nvrPassword", "yard-pass", "架空", "ADMIN");
        registry.revoke(broken.id(), "故障", "架空", "ADMIN");

        Registered fresh = enrollAs("新しい PC");
        service.copyFrom(fresh.id(), broken.id(), "架空", "ADMIN");
        StoreAgentService.AgentConfig c = service.config(fresh);
        assertThat(c.modules().get("YARD").enabled()).isTrue();
        assertThat(c.modules().get("YARD").settings()).containsEntry("gateChannel", "4");
        assertThat(c.modules().get("YARD").secrets()).containsEntry("nvrPassword", "yard-pass");
        assertThat(c.configRevision()).isGreaterThan(1);
        // 作廃済みの PC へは写せない
        assertThatThrownBy(() -> service.copyFrom(broken.id(), fresh.id(), "架空", "ADMIN"))
                .isInstanceOf(RegisteredTerminalService.TerminalNotFoundException.class);
    }

    @Test
    @DisplayName("設定: 知らないモジュール・知らない設定名・改行は断る。操作員は変えられない。変えると版が上がる")
    void moduleValidationAndRole() {
        Registered t = enrollAs("事務所 PC");
        assertThatThrownBy(() -> service.updateModules(t.id(), Map.of("FAX", new ModuleConfig(true, Map.of())), "架空", "ADMIN"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.updateModules(t.id(),
                Map.of("PRINT_SCAN", new ModuleConfig(true, Map.of("rm -rf", "x"))), "架空", "ADMIN"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.updateModules(t.id(),
                Map.of("PRINT_SCAN", new ModuleConfig(true, Map.of("windowsPrinterName", "a\nb"))), "架空", "ADMIN"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.updateModules(t.id(), Map.of(), "架空 操作員", "OPERATOR"))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);
        assertThatThrownBy(() -> service.setSecret(t.id(), "CAMERA", "nvrPassword", "x", "架空 操作員", "OPERATOR"))
                .isInstanceOf(RegisteredTerminalService.NotAllowedException.class);

        long before = service.config(t).configRevision();
        service.updateModules(t.id(), Map.of("SCALE", new ModuleConfig(true, Map.of("truckPort", "auto"))), "架空", "ADMIN");
        assertThat(service.config(t).configRevision()).isEqualTo(before + 1);
        assertThat(service.heartbeat(t, null, null).configRevision()).as("心跳が版を返す").isEqualTo(before + 1);
    }

    @Test
    @DisplayName("心跳の報告: 知らないモジュールは捨て・状態は短い大文字だけ・様子が一覧に出る")
    void heartbeatStatusIsSanitized() {
        Registered t = enrollAs("事務所 PC");
        service.heartbeat(t, "1.2.3\n", Map.of(
                "PRINT_SCAN", new ModuleStatus("RUNNING", "印刷機 OK"),
                "SCALE", new ModuleStatus("<script>", "x".repeat(500)),
                "EVIL", new ModuleStatus("RUNNING", "x")));
        StoreAgentService.AdminRow row = service.overview().terminals().getFirst();
        assertThat(row.online()).isTrue();
        assertThat(row.agentVersion()).isEqualTo("1.2.3");
        assertThat(row.moduleStatus()).containsOnlyKeys("PRINT_SCAN", "SCALE");
        assertThat(row.moduleStatus().get("SCALE").state()).isEqualTo("UNKNOWN");
        assertThat(row.moduleStatus().get("SCALE").message()).hasSize(200);
    }
}
