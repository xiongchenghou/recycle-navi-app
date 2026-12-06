package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.util.CounterIdentityCheck;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * OCR の「熟練モード」＝熟客には案内の声を黙る（大王 2026-10-28 問答卡・草稿 v10・V186）。
 *
 * <p>判定は PC が「OCR へ渡す」瞬間（{@link #stamp}）。そのとき人が決まらなければ書かない＝iPad は今までどおり全部言う。
 * 人は証件で数える: 個人＝顧客（証件の表の写しがある人だけ）・法人の司機＝担当者（customer_contacts）。
 * 熟客＝{@code window_days} 日以内に<b>自分で</b>最後まで済ませた受付が {@code min_visits} 回以上・かつ最後の受付で詰まっていない・
 * かつ最後の来店から {@code idle_days} 日あいていない（草稿 v10「来店が 90 日あいたら通常へ戻す」）。
 * 店員の代輸・係員の放行・iPad 不可の受付は回数に入れない。PC の喇叭（PC）と一覧の一括（BULK）の固定は自動より強い。
 * 🔴 固定の消音（source PC/BULK）は iPad で声も効果音も全部止める・自動の熟練は案内だけ省く（判断は前端 counterVoiceFamiliar.isFamiliarSilent・大王 2026-11-06）。</p>
 *
 * <p>受付の display に書く形（PC が送った同名の鍵は {@link CounterSessionService} が捨てる）:
 * {@code voiceFamiliar: {muted, source: AUTO|PC|BULK, personKind: CUSTOMER|CONTACT, personId, guideSeen: {頁: 版}}}</p>
 */
@Service
public class CounterVoiceFamiliarService {

    public static final String KEY = "voiceFamiliar";
    public static final String CUSTOMER = "CUSTOMER";
    public static final String CONTACT = "CONTACT";
    public static final String ALWAYS_MUTE = "ALWAYS_MUTE";
    public static final String ALWAYS_PLAY = "ALWAYS_PLAY";
    public static final String AUTO = "AUTO";
    /** 証明書で認めない人を PC の喇叭で「今回だけ」黙らせた印（大王 2026-11-08 問答卡）。人に結ばない・その受付の間だけ */
    public static final String ONCE = "ONCE";
    /** PC が交接の display に添える合図（真偽のみ）。サーバが読んで消す —— 受付の display には残らない */
    public static final String ONCE_KEY = "voiceOnceMuted";
    /** 客が iPad の札で選んだ印（今回だけの印に付く）。人が決まったらその人へ移す（大王 2026-11-24 問答卡） */
    public static final String CUSTOMER_CHOICE = "customerChoice";
    /** 客が iPad の札で固定したときの記録者（来源は PC と同じ「刻意の固定」＝声も効果音も全部黙る） */
    public static final String BY_TABLET_CUSTOMER = "IPAD_CUSTOMER";

    static final boolean DEFAULT_ENABLED = true;
    static final int DEFAULT_WINDOW_DAYS = 60;
    /** 2 回自分で済ませた客は 3 回目から黙る（大王 2026-11-06。設定の行が無ければこの値）。 */
    static final int DEFAULT_MIN_VISITS = 2;
    static final int DEFAULT_IDLE_DAYS = 90;
    /** この長さより 1 つの頁に留まった受付は「詰まった」と見る（停留过长）。p17（明細を待つ頁）の長居は客の所為でないので数えない（大王 2026-11-06） */
    static final int STUCK_DWELL_MS = 180_000;
    static final int MAX_BULK = 500;
    static final Pattern PAGE = Pattern.compile("^[A-Za-z0-9_]{1,40}$");
    private static final ObjectMapper JSON = new ObjectMapper();

    private final JdbcTemplate jdbc;

    public CounterVoiceFamiliarService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // ================================================================ 型

    public record Settings(boolean enabled, int windowDays, int minVisits, int idleDays, LocalDateTime updatedAt, String updatedBy) { }

    public record SettingsIn(Boolean enabled, Integer windowDays, Integer minVisits, Integer idleDays) { }

    public record Person(String kind, long id) { }

    /** 1 回の受付を判定に使う形に畳んだもの */
    record Visit(LocalDateTime at, boolean completed, boolean selfServed, boolean stuck) { }

    /** 回数と最後の受付の詰まり */
    public record Tally(int visits, boolean lastStuck, LocalDateTime lastVisitAt) { }

    public record Decision(boolean muted, String source) { }

    public record PersonOut(boolean recognized, boolean muted, String mode, String source, Integer visits, Boolean lastStuck,
                            String personKind, Long personId) { }

    public record PersonIn(Long customerId, Long contactId, Boolean muted) { }

    public record PeopleItem(String personKind, long personId, String name, String companyName, int visits,
                             LocalDateTime lastVisitAt, boolean lastStuck, String mode, boolean muted, String source,
                             LocalDateTime updatedAt, String updatedBy, List<String> plates) { }

    public record PeopleOut(int total, List<PeopleItem> items) { }

    public record BulkIn(List<PersonRef> people, String mode) { }

    public record PersonRef(String personKind, Long personId) { }

    public record PageSeenIn(UUID sessionId, String page, Integer guideVersion) { }

    public record SessionOnceIn(UUID sessionId, Boolean muted) { }

    public record SessionOnceOut(boolean muted) { }

    public record CustomerToggleIn(UUID sessionId, Boolean muted) { }

    /** remembered＝その人に記録した（次の来店も同じ）／false＝今回の受付だけ */
    public record CustomerToggleOut(boolean muted, boolean remembered) { }

    record Override(String mode, String source, LocalDateTime updatedAt, String updatedBy) { }

    // ================================================================ 純粋な判定（DB なしで試験する）

    /** 熟客か。固定があれば固定・無ければ回数と最後の詰まりと、最後の来店からあいた日数 */
    static Decision decide(Settings settings, Override override, Tally tally, LocalDateTime now) {
        if (override != null) return new Decision(ALWAYS_MUTE.equals(override.mode()), override.source());
        boolean recent = tally.lastVisitAt() != null && tally.lastVisitAt().isAfter(now.minusDays(settings.idleDays()));
        boolean familiar = recent && tally.visits() >= settings.minVisits() && !tally.lastStuck();
        return new Decision(familiar, AUTO);
    }

    /** 期間内の受付を新しい順に受け取り、自分で済ませた回数と最後の受付の詰まりを出す */
    static Tally tally(List<Visit> newestFirst) {
        int visits = 0;
        Boolean lastStuck = null;
        LocalDateTime lastAt = null;
        for (Visit v : newestFirst) {
            if (lastStuck == null) {
                lastStuck = v.stuck();
                lastAt = v.at();
            }
            if (v.completed() && v.selfServed()) visits++;
        }
        return new Tally(visits, Boolean.TRUE.equals(lastStuck), lastAt);
    }

    /**
     * 受付 1 回を畳む。null を返したら数えない（PC が普通に取り消した受付など・客の詰まりとは限らない）。
     * 自分で済ませた＝店員の代輸（OPERATOR_INPUT）・係員の放行（contactWaiver）・iPad 不可（ipadBypass）のどれも無い。
     * 詰まった＝その 3 つ・係員を呼んだ・入力の拦截・長すぎる停留・期限切れ・強制終了。
     */
    static Visit visit(String status, String cancelReason, String displayJson, LocalDateTime at,
                       boolean helpRequested, boolean uxStuck) {
        boolean completed = "COMPLETED".equals(status);
        JsonNode d = parse(displayJson);
        // PC の「iPad が使えない」は印（誰が・いつ・理由のオブジェクト）を押してから IPAD_UNAVAILABLE で取り消す。
        // ふつうの取消と違い客がこの回を通れなかった＝最後の回なら詰まり（回数には足さない）
        boolean ipadBypass = d.hasNonNull(CounterSessionService.IPAD_BYPASS)
                || ("CANCELLED".equals(status) && "IPAD_UNAVAILABLE".equals(cancelReason));
        boolean failed = "EXPIRED".equals(status) || ("CANCELLED".equals(status) && ipadBypass)
                || ("CANCELLED".equals(status) && cancelReason != null && cancelReason.startsWith("FORCE_RELEASE"));
        if (!completed && !failed) return null;
        boolean assisted = "OPERATOR_INPUT".equals(d.path("idExitRoute").asText(""))
                || (d.has(CounterIdentityCheck.WAIVER) && !d.get(CounterIdentityCheck.WAIVER).isNull())
                || ipadBypass;
        return new Visit(at, completed, !assisted, failed || assisted || helpRequested || uxStuck);
    }

    private static JsonNode parse(String json) {
        if (json == null || json.isBlank()) return JSON.createObjectNode();
        try {
            JsonNode n = JSON.readTree(json);
            return n == null || !n.isObject() ? JSON.createObjectNode() : n;
        } catch (Exception e) {
            return JSON.createObjectNode();
        }
    }

    // ================================================================ 交接（CounterSessionService.requestNew から）

    /**
     * 受付の display に voiceFamiliar を書く。人が決まらない・機能が切ってある・読めないときは書かない（＝全部言う）。
     * 🔴 失敗で受付を止めない（宁可错也不能挡营业）——数え損ねたら黙らずに言う側へ倒す。
     */
    static void stamp(JdbcTemplate jdbc, ObjectNode display, Long customerId) {
        stamp(jdbc, display, customerId, false);
    }

    /** PC の合図（{@link #ONCE_KEY}）を取り出して消す。真偽の true だけを合図と認める */
    public static boolean takeOnce(ObjectNode display) {
        JsonNode v = display.remove(ONCE_KEY);
        return v != null && v.isBoolean() && v.booleanValue();
    }

    /** 今回だけ黙る印（声も効果音も全部黙る・人に結ばない） */
    static ObjectNode onceNode() {
        ObjectNode node = JSON.createObjectNode();
        node.put("muted", true);
        node.put("source", ONCE);
        return node;
    }

    /**
     * once＝PC が認めない人を今回だけ黙らせた（大王 2026-11-08）。証明書で人が決まればその人の判定が勝ち、once は使わない。
     * 人が決まらない（客なし・写しなし・法人で担当者なし）ときだけ ONCE の印を書く。熟練モードの開関とは別（操作員が自分で押した）。
     */
    static void stamp(JdbcTemplate jdbc, ObjectNode display, Long customerId, boolean once) {
        display.remove(KEY);
        display.remove(ONCE_KEY);
        if (customerId == null) {
            if (once) display.set(KEY, onceNode());
            return;
        }
        // 🔴 交接の取引の中で走る。SQL が 1 本でも落ちると PostgreSQL は取引ごと使えなくなるので、
        //    保存点で囲み、落ちたらここだけ巻き戻して「言う側」で受付を続ける
        jdbc.execute((org.springframework.jdbc.core.ConnectionCallback<Void>) con -> {
            java.sql.Savepoint sp = con.getAutoCommit() ? null : con.setSavepoint();
            try {
                CounterVoiceFamiliarService self = new CounterVoiceFamiliarService(jdbc);
                Settings settings = self.settings();
                Person person = self.personOf(customerId, contactIdOf(display)).orElse(null);
                if (person != null) {
                    if (settings.enabled()) display.set(KEY, self.stateNode(settings, person));
                } else if (once) {
                    display.set(KEY, onceNode());
                }
                if (sp != null) con.releaseSavepoint(sp);
            } catch (RuntimeException e) {
                display.remove(KEY);
                if (sp != null) con.rollback(sp);
                // 数え損ねても、操作員が今回だけ黙らせた指示は守る（人の判定が読めなかっただけ）
                if (once) display.set(KEY, onceNode());
            }
            return null;
        });
    }

    /**
     * 印がいま受付に挂かっている人のものか。交接の後に iPad で人が替わる（証件で別人と分かる・選び直し・取り消し・
     * 担当者の付け替え）と、列 customer_id か display の contact が変わる。そのとき古い印のまま黙ると、
     * 新しい客が前の人の設定で黙らされ、聞いた頁の控えも前の人の名で残る（Codex #1209 指摘）。
     */
    static boolean stampMatches(JsonNode display, Long customerId) {
        JsonNode state = display.path(KEY);
        if (!state.isObject()) return false;
        String kind = state.path("personKind").asText("");
        long id = state.path("personId").asLong(0);
        if (id <= 0 || customerId == null) return false;
        Long contact = contactIdOf(display);
        if (CUSTOMER.equals(kind)) return contact == null && customerId == id;
        if (CONTACT.equals(kind)) return contact != null && contact == id;
        return false;
    }

    /** iPad へ渡す display: 人が替わっていたら印を外す（無い＝全部言う）。それ以外は一字も変えない */
    public static String forCurrentPerson(String displayJson, Long customerId) {
        if (displayJson == null || !displayJson.contains("\"" + KEY + "\"")) return displayJson;
        JsonNode parsed = parse(displayJson);
        if (!(parsed instanceof ObjectNode display) || !display.has(KEY) || stampMatches(display, customerId)) return displayJson;
        if (ONCE.equals(display.path(KEY).path("source").asText(""))) return displayJson; // 今回だけ：人に結ばないので受付の間は外さない
        display.remove(KEY);
        return display.toString();
    }

    /**
     * iPad へ渡す display（DB を引く版）。{@link #forCurrentPerson(String, Long)} に加え、「今回だけ」の印のまま
     * 渡した後に証明書で人が決まった（iPad で証件が読めた・PC で客を選んだ）ら、その人の判定へ差し替える ——
     * 開単の札はその人の状態を出すので、ONCE のまま黙ると画面と iPad がずれる（#1469 A 意見②・裁定 245「認めた人は人の設定のまま」）。
     * 引けなかったら ONCE のまま（操作員が黙らせた指示は守る）。
     */
    public static String forCurrentPerson(JdbcTemplate jdbc, String displayJson, Long customerId) {
        String out = forCurrentPerson(displayJson, customerId);
        if (out == null || customerId == null || !out.contains("\"" + ONCE + "\"")) return out;
        JsonNode parsed = parse(out);
        if (!(parsed instanceof ObjectNode display) || !ONCE.equals(display.path(KEY).path("source").asText(""))) return out;
        // 客が iPad で選んだ印は {@link #adoptCustomerChoice} が人へ移す。移せなかった間も客の選んだ向きを守る
        if (display.path(KEY).path(CUSTOMER_CHOICE).asBoolean(false)) return out;
        return jdbc.execute((org.springframework.jdbc.core.ConnectionCallback<String>) con -> {
            java.sql.Savepoint sp = con.getAutoCommit() ? null : con.setSavepoint();
            try {
                CounterVoiceFamiliarService self = new CounterVoiceFamiliarService(jdbc);
                Person person = self.personOf(customerId, contactIdOf(display)).orElse(null);
                String result = out;
                if (person != null) {
                    display.remove(KEY);
                    Settings settings = self.settings();
                    if (settings.enabled()) display.set(KEY, self.stateNode(settings, person));
                    result = display.toString();
                }
                if (sp != null) con.releaseSavepoint(sp);
                return result;
            } catch (RuntimeException e) {
                if (sp != null) con.rollback(sp);
                return out;
            }
        });
    }

    static Long contactIdOf(JsonNode display) {
        JsonNode contact = display.path("contact");
        long id = contact.isObject() ? contact.path("id").asLong(0) : 0;
        return id > 0 ? id : null;
    }

    private ObjectNode stateNode(Settings settings, Person person) {
        Decision decision = decide(settings, override(person), tallyOf(person, settings), LocalDateTime.now(JstBusinessDate.ZONE));
        ObjectNode node = JSON.createObjectNode();
        node.put("muted", decision.muted());
        node.put("source", decision.source());
        node.put("personKind", person.kind());
        node.put("personId", person.id());
        ObjectNode seen = node.putObject("guideSeen");
        jdbc.query("SELECT page, guide_version FROM counter_voice_page_seen WHERE person_kind = ? AND person_id = ? ORDER BY page",
                rs -> { seen.put(rs.getString("page"), rs.getInt("guide_version")); }, person.kind(), person.id());
        return node;
    }

    // ================================================================ 人を決める

    /** 担当者が載っていれば担当者（その会社のもの）。無ければ証件の表の写しがある個人だけ */
    Optional<Person> personOf(Long customerId, Long contactId) {
        if (customerId == null) return Optional.empty();
        if (contactId != null) {
            Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM customer_contacts WHERE id = ? AND customer_id = ?",
                    Integer.class, contactId, customerId);
            return n != null && n == 1 ? Optional.of(new Person(CONTACT, contactId)) : Optional.empty();
        }
        Integer n = jdbc.queryForObject("""
                SELECT COUNT(*) FROM customers c
                WHERE c.id = ? AND COALESCE(c.customer_kind, '') <> 'CORPORATE'
                  AND EXISTS (SELECT 1 FROM customer_id_documents d
                              WHERE d.customer_id = c.id AND d.side = 'FRONT' AND NOT d.is_test)
                """, Integer.class, customerId);
        return n != null && n == 1 ? Optional.of(new Person(CUSTOMER, customerId)) : Optional.empty();
    }

    // ================================================================ 数える

    private static final String VISIT_COLUMNS = """
            SELECT s.customer_id, s.plate_no, s.status, s.cancel_reason, s.display_json, s.created_at,
                   s.help_requested_at IS NOT NULL AS help,
                   EXISTS (SELECT 1 FROM counter_ux_events e WHERE e.session_id = s.id
                           AND (e.event_type IN ('CALL_STAFF', 'VALIDATION_BLOCK')
                                OR (e.event_type = 'PAGE_LEAVE' AND e.dwell_ms > ? AND e.page <> 'p17'))) AS ux_stuck
            FROM counter_sessions s
            WHERE NOT s.test_mode AND s.created_at >= ? AND s.status IN ('COMPLETED', 'CANCELLED', 'EXPIRED')
            """;

    Tally tallyOf(Person person, Settings settings) {
        LocalDateTime from = LocalDateTime.now(JstBusinessDate.ZONE).minusDays(settings.windowDays());
        Long companyId = CONTACT.equals(person.kind())
                ? jdbc.queryForObject("SELECT customer_id FROM customer_contacts WHERE id = ?", Long.class, person.id())
                : person.id();
        List<Visit> visits = new ArrayList<>();
        jdbc.query(VISIT_COLUMNS + " AND s.customer_id = ? ORDER BY s.created_at DESC, s.id DESC", rs -> {
            String display = rs.getString("display_json");
            Long contact = contactIdOf(parse(display));
            boolean mine = CONTACT.equals(person.kind()) ? Long.valueOf(person.id()).equals(contact) : contact == null;
            if (!mine) return;
            Visit v = visit(rs.getString("status"), rs.getString("cancel_reason"), display,
                    rs.getTimestamp("created_at").toLocalDateTime(), rs.getBoolean("help"), rs.getBoolean("ux_stuck"));
            if (v != null) visits.add(v);
        }, STUCK_DWELL_MS, Timestamp.valueOf(from), companyId);
        return tally(visits);
    }

    // ================================================================ 設定

    public Settings settings() {
        List<Settings> rows = jdbc.query(
                "SELECT enabled, window_days, min_visits, idle_days, updated_at, updated_by FROM counter_voice_familiar_settings WHERE id = 1",
                (rs, n) -> new Settings(rs.getBoolean("enabled"), rs.getInt("window_days"), rs.getInt("min_visits"), rs.getInt("idle_days"),
                        rs.getTimestamp("updated_at") == null ? null : rs.getTimestamp("updated_at").toLocalDateTime(),
                        rs.getString("updated_by")));
        return rows.isEmpty() ? new Settings(DEFAULT_ENABLED, DEFAULT_WINDOW_DAYS, DEFAULT_MIN_VISITS, DEFAULT_IDLE_DAYS, null, null) : rows.getFirst();
    }

    @Transactional
    public Settings changeSettings(SettingsIn in, String by) {
        if (in == null) throw bad("設定がありません");
        Settings now = settings();
        boolean enabled = in.enabled() == null ? now.enabled() : in.enabled();
        int windowDays = in.windowDays() == null ? now.windowDays() : in.windowDays();
        int minVisits = in.minVisits() == null ? now.minVisits() : in.minVisits();
        int idleDays = in.idleDays() == null ? now.idleDays() : in.idleDays();
        if (windowDays < 1 || windowDays > 365) throw bad("期間は 1〜365 日です");
        if (minVisits < 1 || minVisits > 100) throw bad("回数は 1〜100 回です");
        if (idleDays < 1 || idleDays > 365) throw bad("あいた日数は 1〜365 日です");
        jdbc.update("""
                INSERT INTO counter_voice_familiar_settings (id, enabled, window_days, min_visits, idle_days, updated_at, updated_by)
                VALUES (1, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, window_days = EXCLUDED.window_days,
                    min_visits = EXCLUDED.min_visits, idle_days = EXCLUDED.idle_days,
                    updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
                """, enabled, windowDays, minVisits, idleDays, LocalDateTime.now(JstBusinessDate.ZONE), by);
        return settings();
    }

    // ================================================================ PC の喇叭

    public PersonOut person(Long customerId, Long contactId) {
        Settings settings = settings();
        Person person = personOf(customerId, contactId).orElse(null);
        if (person == null) return new PersonOut(false, false, AUTO, null, null, null, null, null);
        Override o = override(person);
        Tally t = tallyOf(person, settings);
        Decision d = settings.enabled() ? decide(settings, o, t, LocalDateTime.now(JstBusinessDate.ZONE)) : new Decision(false, o == null ? AUTO : o.source());
        return new PersonOut(true, d.muted(), o == null ? AUTO : o.mode(), d.source(), t.visits(), t.lastStuck(),
                person.kind(), person.id());
    }

    /** 喇叭を押した: その人を固定（来源 PC）し、進行中の受付の display も書き換える（iPad は次の取得で効く） */
    @Transactional
    public PersonOut setPerson(PersonIn in, String by) {
        if (in == null || in.muted() == null) throw bad("指定がありません");
        Person person = personOf(in.customerId(), in.contactId())
                .orElseThrow(() -> bad("このお客様は証明書で特定できないため切り替えられません"));
        writeOverride(person, in.muted() ? ALWAYS_MUTE : ALWAYS_PLAY, "PC", by);
        refreshLiveSessions(person);
        return person(in.customerId(), in.contactId());
    }

    /**
     * 渡した後の受付で、認めない人を今回だけ黙らせる／戻す（大王 2026-11-08）。生きた受付だけ。
     * 🔴 人の印（AUTO/PC/BULK）が付いた受付はこの口で書き換えない —— その人は喇叭（{@link #setPerson}）で切り替える。
     */
    @Transactional
    public SessionOnceOut setSessionOnce(SessionOnceIn in) {
        if (in == null || in.sessionId() == null || in.muted() == null) throw bad("指定がありません");
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT display_json, customer_id FROM counter_sessions WHERE id = ? AND status IN ('PENDING','IN_PROGRESS','SUSPENDED') FOR UPDATE",
                in.sessionId());
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "受付が見つかりません（もう終わっています）");
        JsonNode parsed = parse((String) rows.getFirst().get("display_json"));
        if (!(parsed instanceof ObjectNode display)) throw bad("受付の中身が読めません");
        JsonNode state = display.path(KEY);
        Object cid = rows.getFirst().get("customer_id");
        Long customerId = cid instanceof Number n ? n.longValue() : null;
        // 熟練モード OFF だと認める人にも人の印が付かない。印の有無ではなく「人が決まるか」で止める（#1469 A 意見③）
        boolean personKnown = personOf(customerId, contactIdOf(display)).isPresent();
        if (personKnown || (state.isObject() && !ONCE.equals(state.path("source").asText("")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "このお客様は証明書で特定できます。喇叭を読み直してから切り替えてください");
        }
        if (in.muted()) display.set(KEY, onceNode());
        else display.remove(KEY);
        // updated_at は触らない（無操作の期限は客の操作だけで延びる・裁定 59）
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?", display.toString(), in.sessionId());
        return new SessionOnceOut(in.muted());
    }

    // ================================================================ iPad の札（客が自分で押す・大王 2026-11-24）

    /** 今回の受付だけの印（客が選んだ向き）。customerChoice なら人が決まった時にその人へ移す */
    static ObjectNode customerOnceNode(boolean muted, boolean customerChoice) {
        ObjectNode node = JSON.createObjectNode();
        node.put("muted", muted);
        node.put("source", ONCE);
        if (customerChoice) node.put(CUSTOMER_CHOICE, true);
        return node;
    }

    /**
     * 客がまだ iPad の前に居る受付＝進行中、または買取の明細を確認して PC を待っている（status は COMPLETED だが確認が常駐中）。
     * 🔴 確認待ちを外すと、確認画面で牌を押しても 404 になり、画面だけ黙って後端は鳴らす（Codex #1867 指摘 2）。本当に終わった受付は外す。
     */
    static final String CUSTOMER_FACING = "(status IN ('PENDING','IN_PROGRESS','SUSPENDED') OR (status = 'COMPLETED' AND "
            + CounterDetailConfirmations.activeExists("counter_sessions.id") + "))";

    /**
     * 客が iPad の札を押した（大王 2026-11-24 問答卡 2 回・D 稿 CuVCq8GW3CpZSKxrPxdgu3）。自分の端末の生きた受付だけ。
     * 人が決まる客＝その人を固定（PC の喇叭と同じ表・来源 PC＝刻意の固定・記録者 {@link #BY_TABLET_CUSTOMER}）し、PC の札も同じ向きになる。
     * 人が決まらない客＝今回の受付だけ。証明書で人が決まったら {@link #adoptCustomerChoice} がその人へ移す。
     * 🔴 テストの受付は人へ書かない（店員の試しで本物の客の設定を変えない）。熟練モードを切ってあっても、押した受付は押した向きで鳴る。
     */
    @Transactional
    public CustomerToggleOut customerToggle(UUID deviceId, CustomerToggleIn in) {
        if (in == null || in.sessionId() == null || in.muted() == null) throw bad("指定がありません");
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT display_json, customer_id, test_mode FROM counter_sessions WHERE id = ? AND device_id = ? "
                        + "AND " + CUSTOMER_FACING + " FOR UPDATE",
                in.sessionId(), deviceId);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "受付が見つかりません");
        Map<String, Object> row = rows.getFirst();
        JsonNode parsed = parse((String) row.get("display_json"));
        if (!(parsed instanceof ObjectNode display)) throw bad("受付の中身が読めません");
        Object cid = row.get("customer_id");
        Long customerId = cid instanceof Number n ? n.longValue() : null;
        boolean test = Boolean.TRUE.equals(row.get("test_mode"));
        boolean muted = in.muted();
        Person person = test ? null : personOf(customerId, contactIdOf(display)).orElse(null);
        if (person != null) {
            writeOverride(person, muted ? ALWAYS_MUTE : ALWAYS_PLAY, "PC", BY_TABLET_CUSTOMER);
            refreshLiveSessions(person);
            if (!settings().enabled()) {
                // 熟練モードを切ってあると人の印は書かれない。押した受付だけは押した向きで（人へは上で記録済み）
                String now = jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, in.sessionId());
                if (parse(now) instanceof ObjectNode d2) {
                    d2.set(KEY, customerOnceNode(muted, false));
                    jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?", d2.toString(), in.sessionId());
                }
            }
            return new CustomerToggleOut(muted, true);
        }
        display.set(KEY, customerOnceNode(muted, !test));
        // updated_at は触らない（無操作の期限は客の操作だけで延びる・裁定 59 —— 札は案内の声の好みで、受付を進める操作ではない）
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?", display.toString(), in.sessionId());
        return new CustomerToggleOut(muted, false);
    }

    /**
     * 扫描頁など人が決まる前に客が札を押し、その後で証明書（または PC の選び直し）で人が決まった —— 客の選んだ向きをその人へ移す
     * （大王 2026-11-24 問答卡「记到这个人」）。iPad が受付を読みに来るたびに呼ぶ。印が無ければ何もしない。
     * 🔴 失敗しても受付は止めない（保存点で巻き戻す・客の向きは今回の印のまま守られる）。
     */
    public static void adoptCustomerChoice(JdbcTemplate jdbc, UUID deviceId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, display_json, customer_id FROM counter_sessions WHERE device_id = ? AND status = 'IN_PROGRESS' "
                        + "AND NOT test_mode AND customer_id IS NOT NULL AND display_json LIKE ?",
                deviceId, "%\"" + CUSTOMER_CHOICE + "\"%");
        for (Map<String, Object> row : rows) {
            jdbc.execute((org.springframework.jdbc.core.ConnectionCallback<Void>) con -> {
                java.sql.Savepoint sp = con.getAutoCommit() ? null : con.setSavepoint();
                try {
                    new CounterVoiceFamiliarService(jdbc).adoptOne((UUID) row.get("id"));
                    if (sp != null) con.releaseSavepoint(sp);
                } catch (RuntimeException e) {
                    if (sp != null) con.rollback(sp);
                }
                return null;
            });
        }
    }

    /** 1 件を移す（行を錠してから読み直す —— 並んだ取得で 2 回移さない） */
    void adoptOne(UUID sessionId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT display_json, customer_id FROM counter_sessions WHERE id = ? AND status = 'IN_PROGRESS' FOR UPDATE", sessionId);
        if (rows.isEmpty()) return;
        JsonNode parsed = parse((String) rows.getFirst().get("display_json"));
        if (!(parsed instanceof ObjectNode display)) return;
        JsonNode state = display.path(KEY);
        if (!ONCE.equals(state.path("source").asText("")) || !state.path(CUSTOMER_CHOICE).asBoolean(false)) return;
        Object cid = rows.getFirst().get("customer_id");
        Long customerId = cid instanceof Number n ? n.longValue() : null;
        Person person = personOf(customerId, contactIdOf(display)).orElse(null);
        if (person == null) return;
        boolean muted = state.path("muted").asBoolean(false);
        writeOverride(person, muted ? ALWAYS_MUTE : ALWAYS_PLAY, "PC", BY_TABLET_CUSTOMER);
        refreshLiveSessions(person);
        // 熟練モードを切ってあると refresh は印を消す。客が選んだ向きは今回の印（人へは記録済みなので移す印は外す）で残す
        String now = jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, sessionId);
        if (parse(now) instanceof ObjectNode d2 && !d2.path(KEY).isObject()) {
            d2.set(KEY, customerOnceNode(muted, false));
            jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?", d2.toString(), sessionId);
        }
    }

    // ================================================================ 熟客一覧

    /** 期間内に受付があった人と、固定のある人。filter: ALL / MUTED / PLAYING / AUTO / ALWAYS_MUTE / ALWAYS_PLAY */
    public PeopleOut people(String filter, String q, int page, int size) {
        Settings settings = settings();
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        LocalDateTime from = now.minusDays(settings.windowDays());
        Map<Person, List<Visit>> byPerson = new LinkedHashMap<>();
        Map<Person, java.util.Set<String>> plates = new HashMap<>();
        jdbc.query(VISIT_COLUMNS + " AND s.customer_id IS NOT NULL ORDER BY s.created_at DESC, s.id DESC", rs -> {
            String display = rs.getString("display_json");
            Long contact = contactIdOf(parse(display));
            Person p = contact != null ? new Person(CONTACT, contact) : new Person(CUSTOMER, rs.getLong("customer_id"));
            Visit v = visit(rs.getString("status"), rs.getString("cancel_reason"), display,
                    rs.getTimestamp("created_at").toLocalDateTime(), rs.getBoolean("help"), rs.getBoolean("ux_stuck"));
            if (v != null) byPerson.computeIfAbsent(p, k -> new ArrayList<>()).add(v);
            String plate = rs.getString("plate_no");
            if (plate != null && !plate.isBlank()) plates.computeIfAbsent(p, k -> new java.util.LinkedHashSet<>()).add(plate.strip());
        }, STUCK_DWELL_MS, Timestamp.valueOf(from));
        Map<Person, Override> overrides = new HashMap<>();
        jdbc.query("SELECT person_kind, person_id, mode, source, updated_at, updated_by FROM counter_voice_familiar_overrides", rs -> {
            Person p = new Person(rs.getString("person_kind"), rs.getLong("person_id"));
            overrides.put(p, new Override(rs.getString("mode"), rs.getString("source"),
                    rs.getTimestamp("updated_at").toLocalDateTime(), rs.getString("updated_by")));
            byPerson.computeIfAbsent(p, k -> new ArrayList<>());
        });
        Map<Person, String[]> names = names(byPerson.keySet());
        String needle = q == null ? "" : q.strip().toLowerCase(Locale.ROOT);
        String f = filter == null || filter.isBlank() ? "ALL" : filter.toUpperCase(Locale.ROOT);
        List<PeopleItem> items = new ArrayList<>();
        byPerson.forEach((p, visits) -> {
            String[] nm = names.get(p);
            if (nm == null) return; // 消えた人・個人の写しが無い人は出さない
            Tally t = tally(visits);
            Override o = overrides.get(p);
            Decision d = decide(settings, o, t, now);
            String mode = o == null ? AUTO : o.mode();
            boolean keep = switch (f) {
                case "MUTED" -> d.muted();
                case "PLAYING" -> !d.muted();
                case AUTO, ALWAYS_MUTE, ALWAYS_PLAY -> f.equals(mode);
                default -> true;
            };
            if (!keep) return;
            List<String> carPlates = List.copyOf(plates.getOrDefault(p, java.util.Set.of()));
            if (!matches(needle, nm, carPlates)) return;
            items.add(new PeopleItem(p.kind(), p.id(), nm[0], nm[1], t.visits(), t.lastVisitAt(), t.lastStuck(), mode,
                    d.muted(), d.source(), o == null ? null : o.updatedAt(), o == null ? null : o.updatedBy(), carPlates));
        });
        items.sort(Comparator.comparingInt(PeopleItem::visits).reversed()
                .thenComparing(PeopleItem::lastVisitAt, Comparator.nullsLast(Comparator.reverseOrder())));
        int safeSize = Math.max(1, Math.min(size, 200));
        int fromIdx = Math.max(0, page) * safeSize;
        List<PeopleItem> slice = fromIdx >= items.size() ? List.of() : items.subList(fromIdx, Math.min(items.size(), fromIdx + safeSize));
        return new PeopleOut(items.size(), List.copyOf(slice));
    }

    /** 一覧の検索: 氏名・会社名の部分一致、または期間内の受付で使った車号（全角数字も半角に直して前方一致） */
    static boolean matches(String needle, String[] name, List<String> plates) {
        if (needle == null || needle.isEmpty()) return true;
        if ((name[0] + " " + (name[1] == null ? "" : name[1])).toLowerCase(Locale.ROOT).contains(needle)) return true;
        String digits = halfWidthDigits(needle);
        if (!digits.matches("\\d{1,4}")) return false;
        return plates.stream().anyMatch(pl -> pl.startsWith(digits));
    }

    private static String halfWidthDigits(String s) {
        StringBuilder b = new StringBuilder(s.length());
        for (char c : s.toCharArray()) b.append(c >= '０' && c <= '９' ? (char) (c - '０' + '0') : c);
        return b.toString();
    }

    /** 個人は証件の写しがある人だけ・担当者は会社名も。返らなかった人は一覧に出さない */
    private Map<Person, String[]> names(java.util.Set<Person> people) {
        Map<Person, String[]> out = new HashMap<>();
        List<Long> customers = people.stream().filter(p -> CUSTOMER.equals(p.kind())).map(Person::id).toList();
        List<Long> contacts = people.stream().filter(p -> CONTACT.equals(p.kind())).map(Person::id).toList();
        if (!customers.isEmpty()) {
            jdbc.query("""
                    SELECT c.id, c.name FROM customers c
                    WHERE c.id = ANY (?) AND COALESCE(c.customer_kind, '') <> 'CORPORATE'
                      AND EXISTS (SELECT 1 FROM customer_id_documents d
                                  WHERE d.customer_id = c.id AND d.side = 'FRONT' AND NOT d.is_test)
                    """, rs -> { out.put(new Person(CUSTOMER, rs.getLong("id")), new String[]{rs.getString("name"), null}); },
                    (Object) customers.toArray(Long[]::new));
        }
        if (!contacts.isEmpty()) {
            jdbc.query("SELECT k.id, k.name, c.name AS company FROM customer_contacts k JOIN customers c ON c.id = k.customer_id WHERE k.id = ANY (?)",
                    rs -> { out.put(new Person(CONTACT, rs.getLong("id")), new String[]{rs.getString("name"), rs.getString("company")}); },
                    (Object) contacts.toArray(Long[]::new));
        }
        return out;
    }

    /** 一括（管理者だけ・来源 BULK）。AUTO は固定を外す */
    @Transactional
    public int bulk(BulkIn in, String by) {
        if (in == null || in.people() == null || in.people().isEmpty()) throw bad("対象の人がいません");
        if (in.people().size() > MAX_BULK) throw bad("一度に変えられるのは " + MAX_BULK + " 人までです");
        String mode = in.mode() == null ? "" : in.mode();
        if (!List.of(AUTO, ALWAYS_MUTE, ALWAYS_PLAY).contains(mode)) throw bad("指定が不正です");
        int changed = 0;
        for (PersonRef ref : in.people()) {
            if (ref == null || ref.personId() == null || ref.personId() <= 0
                    || !List.of(CUSTOMER, CONTACT).contains(ref.personKind())) throw bad("人の指定が不正です");
            Person p = new Person(ref.personKind(), ref.personId());
            if (AUTO.equals(mode)) {
                changed += jdbc.update("DELETE FROM counter_voice_familiar_overrides WHERE person_kind = ? AND person_id = ?", p.kind(), p.id());
            } else {
                writeOverride(p, mode, "BULK", by);
                changed++;
            }
            refreshLiveSessions(p);
        }
        return changed;
    }

    // ================================================================ iPad: 改版の保護

    /** iPad がその頁の案内を聞き終えた。人は受付の display から取る（端末が送る人を信じない）・自分の受付だけ */
    @Transactional
    public void pageSeen(UUID deviceId, PageSeenIn in) {
        if (in == null || in.sessionId() == null || in.page() == null || !PAGE.matcher(in.page()).matches()
                || in.guideVersion() == null || in.guideVersion() < 1 || in.guideVersion() > 10000) throw bad("指定が不正です");
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT display_json, customer_id FROM counter_sessions WHERE id = ? AND device_id = ?",
                in.sessionId(), deviceId);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "受付が見つかりません");
        Object cid = rows.getFirst().get("customer_id");
        Long customerId = cid == null ? null : ((Number) cid).longValue();
        // iPad へ渡したのと同じ判定で読む —— 今回だけの後に人が決まった受付は DB が ONCE のままなので、
        // 生の display だと人が無く、聞いた頁が控えから落ちる（Codex #1470 P2）
        JsonNode display = parse(forCurrentPerson(jdbc, (String) rows.getFirst().get("display_json"), customerId));
        if (!stampMatches(display, customerId)) return; // 人が替わった受付は前の人の名で控えない
        JsonNode state = display.path(KEY);
        String kind = state.path("personKind").asText("");
        long id = state.path("personId").asLong(0);
        if (!List.of(CUSTOMER, CONTACT).contains(kind) || id <= 0) return; // 人の決まらない受付は控えない
        jdbc.update("""
                INSERT INTO counter_voice_page_seen (person_kind, person_id, page, guide_version, seen_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (person_kind, person_id, page) DO UPDATE
                    SET guide_version = GREATEST(counter_voice_page_seen.guide_version, EXCLUDED.guide_version),
                        seen_at = EXCLUDED.seen_at
                """, kind, id, in.page(), in.guideVersion(), LocalDateTime.now(JstBusinessDate.ZONE));
    }

    // ================================================================ 内部

    private Override override(Person p) {
        List<Override> rows = jdbc.query(
                "SELECT mode, source, updated_at, updated_by FROM counter_voice_familiar_overrides WHERE person_kind = ? AND person_id = ?",
                (rs, n) -> new Override(rs.getString("mode"), rs.getString("source"),
                        rs.getTimestamp("updated_at").toLocalDateTime(), rs.getString("updated_by")), p.kind(), p.id());
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private void writeOverride(Person p, String mode, String source, String by) {
        jdbc.update("""
                INSERT INTO counter_voice_familiar_overrides (person_kind, person_id, mode, source, updated_at, updated_by)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (person_kind, person_id) DO UPDATE SET mode = EXCLUDED.mode, source = EXCLUDED.source,
                    updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
                """, p.kind(), p.id(), mode, source, LocalDateTime.now(JstBusinessDate.ZONE), by);
    }

    /** 進行中の受付のうちこの人のものの voiceFamiliar を今の判定で書き直す（機能を切ってあれば消す） */
    private void refreshLiveSessions(Person p) {
        Long companyId = CONTACT.equals(p.kind())
                ? jdbc.queryForList("SELECT customer_id FROM customer_contacts WHERE id = ?", Long.class, p.id()).stream().findFirst().orElse(null)
                : p.id();
        if (companyId == null) return;
        Settings settings = settings();
        List<Map<String, Object>> live = jdbc.queryForList(
                "SELECT id, display_json FROM counter_sessions WHERE customer_id = ? AND " + CUSTOMER_FACING + " FOR UPDATE",
                companyId);
        for (Map<String, Object> row : live) {
            JsonNode parsed = parse((String) row.get("display_json"));
            if (!(parsed instanceof ObjectNode display)) continue;
            Long contact = contactIdOf(display);
            boolean mine = CONTACT.equals(p.kind()) ? Long.valueOf(p.id()).equals(contact) : contact == null;
            if (!mine) continue;
            if (settings.enabled()) display.set(KEY, stateNode(settings, p));
            else display.remove(KEY);
            // updated_at は触らない（無操作の期限は客の操作だけで延びる・裁定 59）
            jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?", display.toString(), row.get("id"));
        }
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
