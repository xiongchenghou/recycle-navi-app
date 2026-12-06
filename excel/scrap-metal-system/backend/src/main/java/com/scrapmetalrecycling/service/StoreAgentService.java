package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Choice;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Enrolled;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Registered;
import com.scrapmetalrecycling.service.RegisteredTerminalService.TerminalNotFoundException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * 店舗アプリ（店舗端の統一代理）の第 1 期（V212〔仮番〕・大王 2026-11-11 設計草稿 v1・「按推荐走」）。
 *
 * <ul>
 *   <li>配対は固定端末の登録（{@link RegisteredTerminalService}・用途 {@code STORE}）をそのまま使う。
 *       換機は既存の「鍵の作り直し」のコード ＝ 新しい PC が新しい鍵を受け取り、古い鍵は効かなくなり、設定はそのまま</li>
 *   <li>どのモジュールを動かすか・印刷機の名前などは<b>サーバーが持つ</b>（重装しても 6 桁で全部戻る）</li>
 *   <li>暗証番号は暗号文だけ（{@link StoreAgentSecretCipher}）。取り出せるのはその端末の鍵だけで、画面には出さない</li>
 *   <li>🔴 同じモジュールを同時に動かすのは 1 台だけ（裁定 34 をサーバーが止める）。心跳のたびに租約を延ばし、
 *       切れれば次の PC が取る。取れなかった PC は「別の PC で動作中」で待つ</li>
 *   <li>権限は後端で決める: 設定・暗証番号・写す は ADMIN だけ（{@link #requireAdmin}）</li>
 * </ul>
 *
 * <p>第 1 期は通路を作るだけ。今の 4 代理と 4 本の共有鍵には触れない。時刻はアプリが JST で書く。</p>
 */
@Slf4j
@Service
public class StoreAgentService {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final TypeReference<Map<String, ModuleConfig>> MODULES_TYPE = new TypeReference<>() {};
    private static final TypeReference<Map<String, ModuleStatus>> STATUS_TYPE = new TypeReference<>() {};
    static final int VALUE_MAX = 200;
    static final int SECRET_MAX = 200;
    static final int VERSION_MAX = 64;
    static final int MESSAGE_MAX = 200;
    private static final Pattern STATE = Pattern.compile("[A-Z_]{1,16}");
    private static final Pattern CONTROL = Pattern.compile("\\p{Cntrl}");

    private final JdbcTemplate jdbc;
    private final RegisteredTerminalService registry;
    private final StoreAgentSecretCipher cipher;
    private final int leaseSeconds;

    public StoreAgentService(JdbcTemplate jdbc, RegisteredTerminalService registry, StoreAgentSecretCipher cipher,
                             @Value("${app.store-agent.lease-seconds:45}") int leaseSeconds) {
        this.jdbc = jdbc;
        this.registry = registry;
        this.cipher = cipher;
        this.leaseSeconds = leaseSeconds;
    }

    /** 1 モジュールの設定（画面と代理が同じ形で読む）。暗証番号は入らない */
    public record ModuleConfig(Boolean enabled, Map<String, String> settings) {
        boolean on() { return Boolean.TRUE.equals(enabled); }
    }

    /** 代理が心跳で報告する 1 モジュールの様子 */
    public record ModuleStatus(String state, String message) {}

    /** 代理が取る設定。{@code secrets} は平文 —— この応答はその端末の鍵でしか取れない */
    public record AgentModule(boolean enabled, Map<String, String> settings, Map<String, String> secrets) {}

    public record AgentConfig(UUID terminalId, String name, long configRevision, Map<String, AgentModule> modules) {}

    /**
     * 心跳の応答。{@code state}: {@code ACTIVE}＝この PC が動かす／{@code STANDBY}＝別の PC が動かしている（待つ）／
     * {@code OFF}＝このモジュールはこの PC では切ってある。
     */
    public record LeaseView(String module, String state, String heldBy) {}

    public record HeartbeatResult(long configRevision, int heartbeatSeconds, List<LeaseView> modules) {}

    /** 登録の結果。{@code terminalKey} は平文 —— この 1 回しか無い */
    public record EnrollResult(UUID terminalId, String name, String terminalKey, boolean rekeyed) {}

    /** 画面に出す 1 台。暗証番号は「設定済みの名前」だけ */
    public record AdminRow(UUID id, String name, String status, boolean online, LocalDateTime registeredAt,
                           String registeredBy, LocalDateTime rekeyedAt, LocalDateTime lastSeenAt,
                           LocalDateTime revokedAt, String revokedReason, String agentVersion,
                           long configRevision, Map<String, ModuleConfig> modules,
                           Map<String, ModuleStatus> moduleStatus, Map<String, List<String>> secretsSet,
                           List<String> leasedModules, Map<String, List<String>> secretsUnreadable) {}

    public record AdminOverview(boolean secretKeyConfigured, int heartbeatSeconds, List<AdminRow> terminals,
                                List<RegisteredTerminalService.OpenCode> openCodes) {}

    // ================================================================
    // 代理（6 桁・端末の鍵）
    // ================================================================

    /**
     * 6 桁で登録する（または鍵を作り直す＝換機）。設定の行が無ければ空で作る。
     * 鍵の作り直しなら行はそのまま ＝ 前の PC の設定が新しい PC へそのまま戻る。
     */
    @Transactional
    public EnrollResult enroll(String code, String pcName) {
        Enrolled en = registry.consumeCode(RegisteredTerminalService.STORE, code, Choice.REGISTER, pcName);
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("INSERT INTO store_agent_settings (terminal_id, modules, config_revision, updated_at, updated_by) "
                        + "VALUES (?, '{}'::jsonb, 1, ?, '登録') ON CONFLICT (terminal_id) DO NOTHING",
                en.terminalId(), now);
        log.info("store agent enrolled terminal={} kind={}", en.terminalId(), en.kind());
        return new EnrollResult(en.terminalId(), en.name(), en.plainKey(),
                en.kind() == RegisteredTerminalService.CodeKind.REKEY);
    }

    /** 端末の鍵を確かめる（作廃・別の用途・知らない鍵は empty） */
    public Optional<Registered> authenticate(String terminalKey) {
        return registry.verifyKey(RegisteredTerminalService.STORE, terminalKey);
    }

    /** 代理が取る設定。暗証番号は復号して渡し、取り出した時刻を残す */
    @Transactional
    public AgentConfig config(Registered terminal) {
        Settings s = settings(terminal.id()).orElseThrow(TerminalNotFoundException::new);
        Map<String, Map<String, String>> secrets = new TreeMap<>();
        for (SecretRow r : secretRows(terminal.id())) {
            if (!cipher.isConfigured()) break;   // 鍵が無ければ渡さない（代理は「未設定」と扱う）
            String plain;
            try {
                plain = cipher.decrypt(terminal.id(), r.module(), r.name(), r.ciphertext());
            } catch (IllegalStateException e) {
                // 読めない 1 件（鍵を替えた・別の行の暗号文）で設定全体を断ると、暗証番号の要らない印刷まで止まる。
                // その 1 件だけ「未設定」として渡さない（代理は未設定と扱う）。値はログに書かない
                log.warn("store agent secret unreadable terminal={} module={} name={}", terminal.id(), r.module(), r.name());
                continue;
            }
            secrets.computeIfAbsent(r.module(), k -> new TreeMap<>()).put(r.name(), plain);
        }
        if (!secrets.isEmpty()) {
            jdbc.update("UPDATE store_agent_secrets SET last_read_at = ? WHERE terminal_id = ?",
                    LocalDateTime.now(JST), terminal.id());
        }
        Map<String, AgentModule> modules = new TreeMap<>();
        for (StoreAgentModule m : StoreAgentModule.values()) {
            ModuleConfig c = s.modules().get(m.name());
            modules.put(m.name(), new AgentModule(c != null && c.on(),
                    c == null || c.settings() == null ? Map.of() : c.settings(),
                    secrets.getOrDefault(m.name(), Map.of())));
        }
        return new AgentConfig(terminal.id(), terminal.name(), s.revision(), modules);
    }

    /**
     * 心跳。様子を残し、入れてあるモジュールの租約を取る／延ばす。切ってあるモジュールの租約は放す。
     * 🔴 租約は 1 本の SQL で取る（「空いているか見てから書く」だと 2 台が同時に取れる）。
     */
    @Transactional
    public HeartbeatResult heartbeat(Registered terminal, String agentVersion, Map<String, ModuleStatus> statuses) {
        Settings s = settings(terminal.id()).orElseThrow(TerminalNotFoundException::new);
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("UPDATE store_agent_settings SET agent_version = ?, module_status = ?::jsonb, last_heartbeat_at = ? "
                        + "WHERE terminal_id = ?",
                clean(agentVersion, VERSION_MAX), toJson(sanitizeStatuses(statuses)), now, terminal.id());

        LocalDateTime until = now.plusSeconds(leaseSeconds);
        List<LeaseView> views = new ArrayList<>();
        for (StoreAgentModule m : StoreAgentModule.values()) {
            ModuleConfig c = s.modules().get(m.name());
            if (c == null || !c.on()) {
                jdbc.update("DELETE FROM store_agent_module_leases WHERE module = ? AND terminal_id = ?", m.name(), terminal.id());
                views.add(new LeaseView(m.name(), "OFF", null));
                continue;
            }
            List<UUID> got = jdbc.queryForList(
                    "INSERT INTO store_agent_module_leases (module, terminal_id, acquired_at, expires_at) VALUES (?, ?, ?, ?) "
                            + "ON CONFLICT (module) DO UPDATE SET terminal_id = EXCLUDED.terminal_id, "
                            + "acquired_at = CASE WHEN store_agent_module_leases.terminal_id = EXCLUDED.terminal_id "
                            + "THEN store_agent_module_leases.acquired_at ELSE EXCLUDED.acquired_at END, "
                            + "expires_at = EXCLUDED.expires_at "
                            + "WHERE store_agent_module_leases.terminal_id = EXCLUDED.terminal_id "
                            + "OR store_agent_module_leases.expires_at <= ? RETURNING terminal_id",
                    UUID.class, m.name(), terminal.id(), now, until, now);
            if (!got.isEmpty()) {
                views.add(new LeaseView(m.name(), "ACTIVE", terminal.name()));
            } else {
                String holder = jdbc.queryForList("SELECT t.name FROM store_agent_module_leases l "
                        + "JOIN registered_terminals t ON t.id = l.terminal_id WHERE l.module = ?", String.class, m.name())
                        .stream().findFirst().orElse(null);
                views.add(new LeaseView(m.name(), "STANDBY", holder));
            }
        }
        return new HeartbeatResult(s.revision(), heartbeatSeconds(), views);
    }

    /**
     * この鍵の PC が、いまそのモジュールの租約を持っているか（第 2 期・裁定 34）。
     * 店舗アプリが動かすスキャナ代理は {@code X-Store-Agent-Key} で {@code /scanner-agent/*} を叩く ——
     * 租約を持たない PC（待機中・作廃・期限切れ）は通さない。共有鍵の旧代理の通路はこれと別で、今のまま。
     */
    @Transactional
    public boolean holdsModule(String terminalKey, StoreAgentModule module) {
        Optional<Registered> t = authenticate(terminalKey);
        if (t.isEmpty()) return false;
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM store_agent_module_leases WHERE module = ? "
                        + "AND terminal_id = ? AND expires_at > ?",
                Integer.class, module.name(), t.get().id(), LocalDateTime.now(JST));
        return n != null && n > 0;
    }

    /** 代理が心跳を打つ間隔（租約の 1/3。2 回取りこぼしても切れない） */
    public int heartbeatSeconds() {
        return Math.max(5, leaseSeconds / 3);
    }

    // ================================================================
    // 管理（画面・ADMIN）
    // ================================================================

    @Transactional(readOnly = true)
    public AdminOverview overview() {
        Map<UUID, List<String>> leasesOf = new java.util.HashMap<>();
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.query("SELECT module, terminal_id FROM store_agent_module_leases WHERE expires_at > ? ORDER BY module",
                rs -> {
                    UUID t = rs.getObject("terminal_id", UUID.class);
                    leasesOf.computeIfAbsent(t, k -> new ArrayList<>()).add(rs.getString("module"));
                }, now);
        LocalDateTime threshold = now.minusSeconds(leaseSeconds);
        List<AdminRow> rows = new ArrayList<>();
        for (RegisteredTerminalService.TerminalRow t : registry.list(RegisteredTerminalService.STORE)) {
            Optional<Settings> s = settings(t.id());
            Map<String, List<String>> set = new TreeMap<>();
            Map<String, List<String>> unreadable = new TreeMap<>();
            for (SecretRow r : secretRows(t.id())) {
                set.computeIfAbsent(r.module(), k -> new ArrayList<>()).add(r.name());
                if (!readable(t.id(), r)) unreadable.computeIfAbsent(r.module(), k -> new ArrayList<>()).add(r.name());
            }
            LocalDateTime beat = s.map(Settings::lastHeartbeatAt).orElse(null);
            rows.add(new AdminRow(t.id(), t.name(), t.status(),
                    "ACTIVE".equals(t.status()) && beat != null && beat.isAfter(threshold),
                    t.registeredAt(), t.registeredBy(), t.rekeyedAt(), t.lastSeenAt(), t.revokedAt(), t.revokedReason(),
                    s.map(Settings::agentVersion).orElse(null), s.map(Settings::revision).orElse(0L),
                    s.map(Settings::modules).orElse(Map.of()), s.map(Settings::status).orElse(Map.of()), set,
                    leasesOf.getOrDefault(t.id(), List.of()), unreadable));
        }
        return new AdminOverview(cipher.isConfigured(), heartbeatSeconds(), rows,
                registry.openCodes(RegisteredTerminalService.STORE));
    }

    /**
     * 保存してある暗証番号が今の鍵で読めるか（画面の「読めません・入れ直してください」）。
     * 代理へ渡す {@link #config} は読めない 1 件を黙って外すので、画面で言わないと「設定済み」のまま誰も気づかない。
     * 鍵が無いときは読めるかどうか分からない（画面は鍵が無い警告を別に出す）ので、ここでは読めない扱いにしない。値は捨てる
     */
    private boolean readable(UUID terminalId, SecretRow r) {
        if (!cipher.isConfigured()) return true;
        try {
            cipher.decrypt(terminalId, r.module(), r.name(), r.ciphertext());
            return true;
        } catch (IllegalStateException e) {
            return false;
        }
    }

    /** モジュールの入切と設定を丸ごと替える。知らないモジュール・知らない設定名は断る */
    @Transactional
    public void updateModules(UUID terminalId, Map<String, ModuleConfig> modules, String actor, String role) {
        requireAdmin(role);
        lockActiveStore(terminalId);
        Map<String, ModuleConfig> cleanModules = validateModules(modules);
        jdbc.update("UPDATE store_agent_settings SET modules = ?::jsonb, config_revision = config_revision + 1, "
                        + "updated_at = ?, updated_by = ? WHERE terminal_id = ?",
                toJson(cleanModules), LocalDateTime.now(JST), clip(actor, 64), terminalId);
        log.info("store agent modules updated terminal={} by={}", terminalId, actor);
    }

    /** 暗証番号を入れる（空なら消す）。値は返さない・ログにも書かない */
    @Transactional
    public void setSecret(UUID terminalId, String module, String name, String value, String actor, String role) {
        requireAdmin(role);
        StoreAgentModule m = StoreAgentModule.of(module)
                .orElseThrow(() -> new IllegalArgumentException("知らないモジュールです: " + module));
        if (name == null || !m.secrets().contains(name)) {
            throw new IllegalArgumentException("このモジュールにその暗証番号はありません: " + name);
        }
        lockActiveStore(terminalId);
        LocalDateTime now = LocalDateTime.now(JST);
        if (value == null || value.isEmpty()) {
            jdbc.update("DELETE FROM store_agent_secrets WHERE terminal_id = ? AND module = ? AND name = ?",
                    terminalId, m.name(), name);
        } else {
            if (value.length() > SECRET_MAX) throw new IllegalArgumentException("暗証番号は " + SECRET_MAX + " 字までです");
            if (CONTROL.matcher(value).find()) throw new IllegalArgumentException("暗証番号に改行や制御文字は入れられません");
            String ct = cipher.encrypt(terminalId, m.name(), name, value);
            jdbc.update("INSERT INTO store_agent_secrets (terminal_id, module, name, ciphertext, updated_at, updated_by) "
                            + "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (terminal_id, module, name) DO UPDATE SET "
                            + "ciphertext = EXCLUDED.ciphertext, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by",
                    terminalId, m.name(), name, ct, now, clip(actor, 64));
        }
        bumpRevision(terminalId, actor, now);
        log.info("store agent secret {} terminal={} module={} name={} by={}",
                value == null || value.isEmpty() ? "cleared" : "set", terminalId, m.name(), name, actor);
    }

    /**
     * 壊れて「移す」ができなかった PC の設定を、新しく登録した PC へ写す（暗証番号も・暗号はやり直す）。
     * 写し元は作廃済みでもよい（それが普通）。写し先は使える店舗アプリだけ。
     */
    @Transactional
    public void copyFrom(UUID targetId, UUID sourceId, String actor, String role) {
        requireAdmin(role);
        if (targetId.equals(sourceId)) throw new IllegalArgumentException("同じ端末へは写せません");
        lockActiveStore(targetId);
        Integer isStore = jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals WHERE id = ? AND purpose = 'STORE'",
                Integer.class, sourceId);
        if (isStore == null || isStore == 0) throw new TerminalNotFoundException();
        Settings src = settings(sourceId).orElseThrow(TerminalNotFoundException::new);
        LocalDateTime now = LocalDateTime.now(JST);
        List<SecretRow> secrets = secretRows(sourceId);
        if (!secrets.isEmpty() && !cipher.isConfigured()) throw new StoreAgentSecretCipher.NotConfiguredException();
        jdbc.update("UPDATE store_agent_settings SET modules = ?::jsonb, updated_at = ?, updated_by = ? WHERE terminal_id = ?",
                toJson(src.modules()), now, clip(actor, 64), targetId);
        jdbc.update("DELETE FROM store_agent_secrets WHERE terminal_id = ?", targetId);
        for (SecretRow r : secrets) {
            String plain = cipher.decrypt(sourceId, r.module(), r.name(), r.ciphertext());
            jdbc.update("INSERT INTO store_agent_secrets (terminal_id, module, name, ciphertext, updated_at, updated_by) "
                            + "VALUES (?, ?, ?, ?, ?, ?)",
                    targetId, r.module(), r.name(), cipher.encrypt(targetId, r.module(), r.name(), plain), now, clip(actor, 64));
        }
        bumpRevision(targetId, actor, now);
        log.info("store agent settings copied from={} to={} by={}", sourceId, targetId, actor);
    }

    // ================================================================

    private record Settings(Map<String, ModuleConfig> modules, long revision, String agentVersion,
                            Map<String, ModuleStatus> status, LocalDateTime lastHeartbeatAt) {}

    private record SecretRow(String module, String name, String ciphertext) {}

    private Optional<Settings> settings(UUID terminalId) {
        return jdbc.query("SELECT modules::text AS modules, config_revision, agent_version, module_status::text AS status, "
                        + "last_heartbeat_at FROM store_agent_settings WHERE terminal_id = ?",
                (rs, n) -> new Settings(fromJson(rs.getString("modules"), MODULES_TYPE), rs.getLong("config_revision"),
                        rs.getString("agent_version"), fromJson(rs.getString("status"), STATUS_TYPE),
                        rs.getObject("last_heartbeat_at", LocalDateTime.class)),
                terminalId).stream().findFirst();
    }

    private List<SecretRow> secretRows(UUID terminalId) {
        return jdbc.query("SELECT module, name, ciphertext FROM store_agent_secrets WHERE terminal_id = ? ORDER BY module, name",
                (rs, n) -> new SecretRow(rs.getString("module"), rs.getString("name"), rs.getString("ciphertext")),
                terminalId);
    }

    /** 使える店舗アプリの行を押さえる（無い・作廃済み・別の用途は 404） */
    private void lockActiveStore(UUID terminalId) {
        List<UUID> ids = jdbc.queryForList("SELECT t.id FROM registered_terminals t JOIN store_agent_settings s "
                + "ON s.terminal_id = t.id WHERE t.id = ? AND t.purpose = 'STORE' AND t.status = 'ACTIVE' FOR UPDATE",
                UUID.class, terminalId);
        if (ids.isEmpty()) throw new TerminalNotFoundException();
    }

    /** 店舗アプリの行か（名前の変更・作廃をこの画面から OCR・外場の端末へ向けさせない） */
    public void requireStoreTerminal(UUID terminalId) {
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals WHERE id = ? AND purpose = 'STORE'",
                Integer.class, terminalId);
        if (n == null || n == 0) throw new TerminalNotFoundException();
    }

    private void bumpRevision(UUID terminalId, String actor, LocalDateTime now) {
        jdbc.update("UPDATE store_agent_settings SET config_revision = config_revision + 1, updated_at = ?, updated_by = ? "
                + "WHERE terminal_id = ?", now, clip(actor, 64), terminalId);
    }

    static Map<String, ModuleConfig> validateModules(Map<String, ModuleConfig> modules) {
        if (modules == null) throw new IllegalArgumentException("モジュールの設定がありません");
        Map<String, ModuleConfig> out = new TreeMap<>();
        for (Map.Entry<String, ModuleConfig> e : modules.entrySet()) {
            StoreAgentModule m = StoreAgentModule.of(e.getKey())
                    .orElseThrow(() -> new IllegalArgumentException("知らないモジュールです: " + e.getKey()));
            ModuleConfig c = e.getValue() == null ? new ModuleConfig(false, Map.of()) : e.getValue();
            Map<String, String> settings = new TreeMap<>();
            if (c.settings() != null) {
                for (Map.Entry<String, String> s : c.settings().entrySet()) {
                    if (!m.settings().contains(s.getKey())) {
                        throw new IllegalArgumentException(m.name() + " にその設定はありません: " + s.getKey());
                    }
                    String v = s.getValue() == null ? "" : s.getValue().strip();
                    if (v.isEmpty()) continue;   // 空は「入れていない」
                    if (v.length() > VALUE_MAX) throw new IllegalArgumentException(s.getKey() + " は " + VALUE_MAX + " 字までです");
                    if (CONTROL.matcher(v).find()) throw new IllegalArgumentException(s.getKey() + " に改行や制御文字は入れられません");
                    settings.put(s.getKey(), v);
                }
            }
            out.put(m.name(), new ModuleConfig(c.on(), settings));
        }
        return out;
    }

    /** 代理の報告は信じすぎない: 知らないモジュールは捨て、状態は大文字の短い語だけ、文は切る */
    static Map<String, ModuleStatus> sanitizeStatuses(Map<String, ModuleStatus> statuses) {
        Map<String, ModuleStatus> out = new LinkedHashMap<>();
        if (statuses == null) return out;
        for (StoreAgentModule m : StoreAgentModule.values()) {
            ModuleStatus st = statuses.get(m.name());
            if (st == null) continue;
            String state = st.state() != null && STATE.matcher(st.state()).matches() ? st.state() : "UNKNOWN";
            out.put(m.name(), new ModuleStatus(state, clean(st.message(), MESSAGE_MAX)));
        }
        return out;
    }

    private static String clean(String s, int max) {
        if (s == null) return null;
        String t = CONTROL.matcher(s).replaceAll(" ").strip();
        if (t.isEmpty()) return null;
        return t.length() <= max ? t : t.substring(0, max);
    }

    private static void requireAdmin(String role) {
        if (!"ADMIN".equals(role)) throw new RegisteredTerminalService.NotAllowedException("店舗アプリの設定は管理者だけが変えられます");
    }

    private static String toJson(Object o) {
        try {
            return JSON.writeValueAsString(o);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static <T> Map<String, T> fromJson(String json, TypeReference<Map<String, T>> type) {
        if (json == null || json.isBlank()) return Map.of();
        try {
            Map<String, T> m = JSON.readValue(json, type);
            return m == null ? Map.of() : m;
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("店舗アプリの設定を読めませんでした", e);
        }
    }

    private static String clip(String s, int max) {
        if (s == null) return "?";
        String t = s.trim();
        return t.length() <= max ? t : t.substring(0, max);
    }
}
