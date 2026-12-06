package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.mapper.RetentionVisitMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * 価格のお知らせ（SMS）の同意（裁定 306〔仮番〕第③便・D 稿 G7KHP25dkcCgZVZS3tAokd・大王 11-23「照这版做」）。
 *
 * <p>受付の iPad で、明細を確定して係員を待つ間に、銅・真鍮をよく売る常連へ 1 枚だけ聞く。
 * 客が<b>自分で ON にしたときだけ</b>同意。店員は PC で「止める」「次回 iPad でもう一度聞く」だけで、
 * 代わりに ON にはできない。この便は送らない —— 同意を残すだけ。</p>
 *
 * <h2>誰に聞くか（判断は {@link #decide} の 1 か所）</h2>
 * <ul>
 *   <li>個人・個人事業主（法人・拆単の受付には出さない）・買取（販売・テストの受付には出さない）</li>
 *   <li>2026-09-01 から銅・真鍮・砲金を売った日が {@value #MIN_KEY_VISIT_DAYS} 日以上</li>
 *   <li>その受付で iPad で確かめた電話が携帯（送り先＝その番号・Q4 は本窓の判断）</li>
 *   <li>まだ答えていない（ON でも OFF でもない）・前に聞いてから {@code 30} 日経った</li>
 *   <li>断った人（iPad で OFF・PC で止めた）には二度と自動で聞かない。店員の「もう一度聞く」があれば次の 1 回だけ</li>
 * </ul>
 *
 * <h2>🔴 「聞いた」と数えるのは iPad が 5 秒出しきったと言った時だけ</h2>
 * <p>{@value #ASK} を渡しただけでは数えない（係員がすぐ放行した・特典の層が上に在った受付は数えない）。</p>
 *
 * <p>読めなかったら null —— お知らせで営業を止めない（iPad は何も出さない）。</p>
 */
@Slf4j
@Service
public class PriceNotifyConsentService {

    /** カードを出す（明細の表の席・裁定 280 の口コミより先） */
    public static final String ASK = "ASK";
    /** 既に受け取っている客: 見出しの行の右端に小さい札だけ */
    public static final String CHIP = "CHIP";

    public static final String NONE = "NONE";
    public static final String ON = "ON";
    public static final String OFF = "OFF";
    public static final String REASK = "REASK";

    /** 画面の文言の版。iPad と同じ文字列（前端 {@code PRICE_NOTIFY_TEXT_VERSION}） */
    public static final String TEXT_VERSION = "price-notify-v1";
    static final Set<String> KNOWN_TEXT_VERSIONS = Set.of(TEXT_VERSION);

    public static final int MIN_KEY_VISIT_DAYS = 3;
    public static final Duration ASK_GAP = Duration.ofDays(30);
    /** 常連を数え始める日（取証 FINDINGS 11-21 と同じ・大王 11-22 卡答「9-01 起 ≥3 次」） */
    public static final LocalDate VISITS_SINCE = LocalDate.of(2026, 9, 1);

    /** PC の「止める」の理由（任意）。画面の 3 択と同じ文字列だけ受ける */
    public static final List<String> STOP_REASONS = List.of("お客様が不要と言った", "番号が本人のものではない", "その他");

    private static final ObjectMapper JSON = new ObjectMapper();

    private final JdbcTemplate jdbc;
    private final Supplier<LocalDateTime> now;

    @org.springframework.beans.factory.annotation.Autowired
    public PriceNotifyConsentService(JdbcTemplate jdbc) {
        this(jdbc, JstBusinessDate::now);
    }

    PriceNotifyConsentService(JdbcTemplate jdbc, Supplier<LocalDateTime> now) {
        this.jdbc = jdbc;
        this.now = now;
    }

    /** iPad へ渡す 1 塊。mode=ASK|CHIP、state=今の同意（NONE/ON/OFF/REASK）、phoneMasked=送り先（伏せ字） */
    public record View(String mode, String state, String phoneMasked) {}

    /** 受付の材料（DB から読んだ形をそのまま）。判断は {@link #decide} */
    record Facts(boolean sale, boolean testMode, Long customerId, boolean askedThisSession, String status,
                 boolean corporate, boolean split, String declaredPhone, LocalDateTime lastAskedAt, String storedPhone) {}

    /** この受付に何を出すか。出さない・読めない＝null。 */
    public View viewFor(UUID sessionId) {
        if (sessionId == null) return null;
        try {
            Facts f = facts(sessionId);
            if (f == null) return null;
            // 安い判断を先に。来場の数え（重い）は最後の 1 つが残ったときだけ
            String pre = decide(f.sale(), f.testMode(), f.customerId(), f.askedThisSession(), f.status(),
                    f.corporate(), f.split(), isMobile(f.declaredPhone()), f.lastAskedAt(), Integer.MAX_VALUE, now.get());
            if (pre == null) return null;
            String mode = pre;
            if (ASK.equals(pre) && !f.askedThisSession() && !REASK.equals(f.status())) {
                mode = decide(f.sale(), f.testMode(), f.customerId(), false, f.status(), f.corporate(), f.split(),
                        isMobile(f.declaredPhone()), f.lastAskedAt(), keyVisitDays(f.customerId()), now.get());
                if (mode == null) return null;
            }
            String state = f.status() == null ? NONE : f.status();
            String phone = CHIP.equals(mode) ? f.storedPhone() : f.declaredPhone();
            return new View(mode, state, maskPhone(phone));
        } catch (RuntimeException e) {
            log.warn("price notify unreadable session={}: {}", sessionId, e.toString());
            return null;
        }
    }

    /**
     * 判断の本体（純関数・試験で全部の枝を踏む）。
     *
     * @param askedThisSession この受付で既に「聞いた」（5 秒出しきった）—— 受付の間はカードを出し続ける（裁定 111）
     * @param status           今の同意（null＝まだ行が無い＝NONE）
     * @param keyVisitDays     9-01 から銅・真鍮・砲金を売った日数
     */
    static String decide(boolean sale, boolean testMode, Long customerId, boolean askedThisSession, String status,
                         boolean corporate, boolean split, boolean mobile, LocalDateTime lastAskedAt,
                         int keyVisitDays, LocalDateTime now) {
        if (customerId == null || sale || testMode) return null;
        if (askedThisSession) return ASK;
        if (ON.equals(status)) return CHIP;
        if (corporate || split || !mobile) return null;
        if (OFF.equals(status)) return null;          // 断った人には二度と自動で聞かない
        if (REASK.equals(status)) return ASK;         // 店員の「次回もう一度聞く」: 常連・30 日の条件は問わない
        if (lastAskedAt != null && lastAskedAt.plus(ASK_GAP).isAfter(now)) return null;
        if (keyVisitDays < MIN_KEY_VISIT_DAYS) return null;
        return ASK;
    }

    /** 携帯の番号か（070/080/090/060 の 11 桁）。区切り・全角は落として見る */
    static boolean isMobile(String phone) {
        String d = digits(phone);
        return d != null && d.matches("0[6789]0\\d{8}");
    }

    /** 送り先の伏せ字: 090-****-0123（頭 3 桁と末尾 4 桁だけ）。携帯でなければ null */
    static String maskPhone(String phone) {
        if (!isMobile(phone)) return null;
        String d = digits(phone);
        return d.substring(0, 3) + "-****-" + d.substring(7);
    }

    private static String digits(String phone) {
        if (phone == null) return null;
        String n = java.text.Normalizer.normalize(phone, java.text.Normalizer.Form.NFKC).replaceAll("[^0-9]", "");
        return n.isEmpty() ? null : n;
    }

    private Facts facts(UUID sessionId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT s.display_json, s.submitted_json, s.customer_id, COALESCE(s.test_mode, FALSE) AS test_mode, "
                        + "c.customer_kind, p.status, p.last_asked_at, p.phone, "
                        + "EXISTS (SELECT 1 FROM price_notify_consent_events e WHERE e.session_id = s.id AND e.kind = 'ASKED') AS asked "
                        + "FROM counter_sessions s LEFT JOIN customers c ON c.id = s.customer_id "
                        + "LEFT JOIN price_notify_consents p ON p.customer_id = s.customer_id WHERE s.id = ?",
                sessionId);
        if (rows.isEmpty()) return null;
        Map<String, Object> r = rows.getFirst();
        JsonNode display = parse((String) r.get("display_json"));
        JsonNode declared = parse((String) r.get("submitted_json")).path("declared");
        boolean corporate = "CORPORATE".equals(r.get("customer_kind"))
                || "CORPORATE".equals(declared.path("party").asText())
                || "CORPORATE".equals(display.path("partyKind").asText());
        boolean split = display.hasNonNull("splitTurn") || display.hasNonNull(CounterSplitRelayService.RESIGN_KEY);
        Long customerId = r.get("customer_id") == null ? null : ((Number) r.get("customer_id")).longValue();
        String phone = declared.path("phone").isTextual() ? declared.path("phone").asText() : null;
        return new Facts(CounterSessionService.saleDisplay((String) r.get("display_json")),
                Boolean.TRUE.equals(r.get("test_mode")), customerId, Boolean.TRUE.equals(r.get("asked")),
                (String) r.get("status"), corporate, split, phone, toLocal(r.get("last_asked_at")), (String) r.get("phone"));
    }

    /** 9-01 から重点品目（銅・真鍮・砲金）を売った日数。口径は {@link RetentionVisitMapper} と同じ */
    int keyVisitDays(Long customerId) {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(DISTINCT CAST(s.transaction_date AS date)) FROM slips s JOIN slip_items si ON si.slip_id = s.id "
                        + "WHERE s.customer_id = ? AND s.transaction_date >= ? "
                        + "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND COALESCE(s.status,'SAVED') <> 'VOID' "
                        + "AND COALESCE(s.is_test, FALSE) = FALSE AND si.category IN " + RetentionVisitMapper.KEY_CATEGORIES,
                Integer.class, customerId, VISITS_SINCE.atStartOfDay());
        return n == null ? 0 : n;
    }

    // ---------------------------------------------------------------- iPad（客本人）

    /**
     * iPad がカードを 5 秒出しきった。受付ごとに 1 回だけ「聞いた」を残し、30 日の起点を刻む。
     * 店員の「もう一度聞く」はこれで使い切り（断っていた人は OFF に戻る＝また自動では聞かない）。
     *
     * @return 数えたら true（再送・別端末・カードを出す受付でない＝false）
     */
    @Transactional
    public boolean markAsked(UUID sessionId, UUID deviceId) {
        if (sessionId == null || deviceId == null || !ownedBy(sessionId, deviceId)) return false;
        View v = viewFor(sessionId);
        if (v == null || !ASK.equals(v.mode())) return false;
        Long customerId = customerOf(sessionId);
        LocalDateTime at = now.get();
        // 🔴 錠の順は setFromIpad と同じ「客の行錠 → ASKED」。逆にすると 5 秒の直前直後に客がスイッチを押したとき
        //    互いに待ち合い（ASKED の一意キー ⇄ 行錠）、PG が片方を巻き戻す＝客の同意が残らないことがある
        lockRow(customerId, at);
        int inserted = jdbc.update(
                "INSERT INTO price_notify_consent_events (customer_id, kind, source, session_id, device_id, text_version, created_at) "
                        + "VALUES (?, 'ASKED', 'IPAD', ?, ?, ?, ?) ON CONFLICT (session_id) WHERE kind = 'ASKED' DO NOTHING",
                customerId, sessionId, deviceId, TEXT_VERSION, at);
        if (inserted != 1) return false;
        jdbc.update("UPDATE price_notify_consents SET last_asked_at = ?, updated_at = ?, "
                        + "status = CASE WHEN status = 'REASK' THEN CASE WHEN stopped_at IS NOT NULL THEN 'OFF' ELSE 'NONE' END ELSE status END "
                        + "WHERE customer_id = ?",
                at, at, customerId);
        return true;
    }

    /**
     * 客が iPad のスイッチを押した（カード・札の小窓のどちらからも）。同じ状態への再送は何もしない（冪等）。
     * ON は携帯の番号がその受付で確かめてある個人だけ。送り先はその番号。
     */
    @Transactional
    public View setFromIpad(UUID sessionId, UUID deviceId, boolean on, String textVersion) {
        if (sessionId == null || deviceId == null || !ownedBy(sessionId, deviceId))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "SESSION_NOT_FOUND");
        if (on && !KNOWN_TEXT_VERSIONS.contains(textVersion))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "TEXT_VERSION_UNKNOWN");
        Facts f = facts(sessionId);
        if (f == null || f.customerId() == null || f.sale() || f.testMode())
            throw new ResponseStatusException(HttpStatus.CONFLICT, "NOT_ELIGIBLE");
        // ON にできない受付は行を作る前に断る（何も書かない）
        if (on && (f.corporate() || !isMobile(f.declaredPhone())))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "NOT_ELIGIBLE");
        LocalDateTime at = now.get();
        String status = lockRow(f.customerId(), at);
        if (on) {
            if (ON.equals(status)) return current(f.customerId());
            String phone = f.declaredPhone().trim();
            jdbc.update("UPDATE price_notify_consents SET status = 'ON', phone = ?, text_version = ?, consented_at = ?, "
                            + "consent_session_id = ?, consent_device_id = ?, stopped_at = NULL, stopped_source = NULL, "
                            + "stopped_by = NULL, stop_reason = NULL, reask_by = NULL, reask_at = NULL, updated_at = ? "
                            + "WHERE customer_id = ?",
                    phone, textVersion, at, sessionId, deviceId, at, f.customerId());
            event(f.customerId(), ON, "IPAD", sessionId, deviceId, phone, textVersion, null, null, at);
            // 5 秒より前に ON にした客も「聞いた」に数える（+7 日の「出た回数」から漏らさない・受付ごとに 1 回）
            if (jdbc.update("INSERT INTO price_notify_consent_events (customer_id, kind, source, session_id, device_id, text_version, created_at) "
                    + "VALUES (?, 'ASKED', 'IPAD', ?, ?, ?, ?) ON CONFLICT (session_id) WHERE kind = 'ASKED' DO NOTHING",
                    f.customerId(), sessionId, deviceId, textVersion, at) == 1)
                jdbc.update("UPDATE price_notify_consents SET last_asked_at = ? WHERE customer_id = ?", at, f.customerId());
        } else {
            if (!ON.equals(status)) return current(f.customerId());
            jdbc.update("UPDATE price_notify_consents SET status = 'OFF', stopped_at = ?, stopped_source = 'IPAD', "
                            + "stopped_by = NULL, stop_reason = NULL, updated_at = ? WHERE customer_id = ?",
                    at, at, f.customerId());
            event(f.customerId(), OFF, "IPAD", sessionId, deviceId, null, null, null, null, at);
        }
        return current(f.customerId());
    }

    /** 結果が分からなかった iPad が 1 回読み直す。受付が別端末・客なし＝404 */
    public View stateForSession(UUID sessionId, UUID deviceId) {
        if (sessionId == null || deviceId == null || !ownedBy(sessionId, deviceId))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "SESSION_NOT_FOUND");
        Long customerId = customerOf(sessionId);
        if (customerId == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "SESSION_NOT_FOUND");
        return current(customerId);
    }

    // ---------------------------------------------------------------- PC（店員）

    /** 客の詳細の 1 行と変更履歴 */
    public record CustomerConsent(Long customerId, String status, String phoneMasked, String textVersion,
                                  LocalDateTime consentedAt, LocalDateTime stoppedAt, String stoppedSource,
                                  String stoppedBy, String stopReason, String reaskBy, LocalDateTime reaskAt,
                                  LocalDateTime lastAskedAt, List<Event> events) {}

    public record Event(String kind, String source, String actor, String reason, String phoneMasked,
                        LocalDateTime createdAt) {}

    public CustomerConsent forCustomer(Long customerId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT * FROM price_notify_consents WHERE customer_id = ?", customerId);
        List<Event> events = jdbc.query(
                "SELECT kind, source, actor, reason, phone, created_at FROM price_notify_consent_events "
                        + "WHERE customer_id = ? AND kind <> 'ASKED' ORDER BY created_at DESC, id DESC LIMIT 20",
                (rs, n) -> new Event(rs.getString("kind"), rs.getString("source"), rs.getString("actor"),
                        rs.getString("reason"), maskPhone(rs.getString("phone")),
                        toLocal(rs.getTimestamp("created_at"))),
                customerId);
        if (rows.isEmpty()) return new CustomerConsent(customerId, NONE, null, null, null, null, null, null, null,
                null, null, null, events);
        Map<String, Object> r = rows.getFirst();
        return new CustomerConsent(customerId, (String) r.get("status"), maskPhone((String) r.get("phone")),
                (String) r.get("text_version"), toLocal(r.get("consented_at")), toLocal(r.get("stopped_at")),
                (String) r.get("stopped_source"), (String) r.get("stopped_by"), (String) r.get("stop_reason"),
                (String) r.get("reask_by"), toLocal(r.get("reask_at")), toLocal(r.get("last_asked_at")), events);
    }

    /** 店員の「止める」。受け取っている客だけ（それ以外は 409・何も書かない）。理由は任意（3 択） */
    @Transactional
    public CustomerConsent stop(Long customerId, String actor, String reason) {
        String why = reason == null || reason.isBlank() ? null : reason.trim();
        if (why != null && !STOP_REASONS.contains(why))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "REASON_UNKNOWN");
        LocalDateTime at = now.get();
        String status = lockRow(requireCustomer(customerId), at);
        if (!ON.equals(status)) throw new ResponseStatusException(HttpStatus.CONFLICT, "NOT_RECEIVING");
        jdbc.update("UPDATE price_notify_consents SET status = 'OFF', stopped_at = ?, stopped_source = 'PC', "
                        + "stopped_by = ?, stop_reason = ?, updated_at = ? WHERE customer_id = ?",
                at, actor, why, at, customerId);
        event(customerId, OFF, "PC", null, null, null, null, actor, why, at);
        return forCustomer(customerId);
    }

    /** 店員の「次回 iPad でもう一度聞く」。止まっている客だけ。同意ではない（本人が ON にするまで送らない） */
    @Transactional
    public CustomerConsent reask(Long customerId, String actor) {
        LocalDateTime at = now.get();
        String status = lockRow(requireCustomer(customerId), at);
        if (!OFF.equals(status)) throw new ResponseStatusException(HttpStatus.CONFLICT, "NOT_STOPPED");
        jdbc.update("UPDATE price_notify_consents SET status = 'REASK', reask_by = ?, reask_at = ?, updated_at = ? "
                + "WHERE customer_id = ?", actor, at, at, customerId);
        event(customerId, REASK, "PC", null, null, null, null, actor, null, at);
        return forCustomer(customerId);
    }

    /** 「もう一度聞く」の取り消し。止めていた客は止めたままへ戻す */
    @Transactional
    public CustomerConsent cancelReask(Long customerId, String actor) {
        LocalDateTime at = now.get();
        String status = lockRow(requireCustomer(customerId), at);
        if (!REASK.equals(status)) throw new ResponseStatusException(HttpStatus.CONFLICT, "NOT_REASK");
        jdbc.update("UPDATE price_notify_consents SET status = CASE WHEN stopped_at IS NOT NULL THEN 'OFF' ELSE 'NONE' END, "
                + "reask_by = NULL, reask_at = NULL, updated_at = ? WHERE customer_id = ?", at, customerId);
        event(customerId, "REASK_CANCEL", "PC", null, null, null, null, actor, null, at);
        return forCustomer(customerId);
    }

    // ---------------------------------------------------------------- 内側

    /** 行を作ってから行錠を取り、今の状態を返す（同じ客への同時の押下を 1 列に並べる＝冪等の土台） */
    private String lockRow(Long customerId, LocalDateTime at) {
        jdbc.update("INSERT INTO price_notify_consents (customer_id, status, updated_at) VALUES (?, 'NONE', ?) "
                + "ON CONFLICT (customer_id) DO NOTHING", customerId, at);
        return jdbc.queryForObject("SELECT status FROM price_notify_consents WHERE customer_id = ? FOR UPDATE",
                String.class, customerId);
    }

    private View current(Long customerId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT status, phone FROM price_notify_consents WHERE customer_id = ?", customerId);
        if (rows.isEmpty()) return new View(null, NONE, null);
        return new View(null, (String) rows.getFirst().get("status"), maskPhone((String) rows.getFirst().get("phone")));
    }

    private void event(Long customerId, String kind, String source, UUID sessionId, UUID deviceId, String phone,
                       String textVersion, String actor, String reason, LocalDateTime at) {
        jdbc.update("INSERT INTO price_notify_consent_events (customer_id, kind, source, session_id, device_id, phone, "
                        + "text_version, actor, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                customerId, kind, source, sessionId, deviceId, phone, textVersion, actor, reason, at);
    }

    private boolean ownedBy(UUID sessionId, UUID deviceId) {
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM counter_sessions WHERE id = ? AND device_id = ?",
                Integer.class, sessionId, deviceId);
        return n != null && n > 0;
    }

    private Long customerOf(UUID sessionId) {
        List<Long> ids = jdbc.queryForList("SELECT customer_id FROM counter_sessions WHERE id = ?", Long.class, sessionId);
        return ids.isEmpty() ? null : ids.getFirst();
    }

    private Long requireCustomer(Long customerId) {
        Integer n = customerId == null ? Integer.valueOf(0)
                : jdbc.queryForObject("SELECT COUNT(*) FROM customers WHERE id = ?", Integer.class, customerId);
        if (n == null || n == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "CUSTOMER_NOT_FOUND");
        return customerId;
    }

    private static JsonNode parse(String json) {
        if (json == null || json.isBlank()) return JSON.createObjectNode();
        try {
            return JSON.readTree(json);
        } catch (Exception e) {
            return JSON.createObjectNode();
        }
    }

    private static LocalDateTime toLocal(Object v) {
        if (v == null) return null;
        if (v instanceof LocalDateTime l) return l;
        if (v instanceof java.sql.Timestamp t) return t.toLocalDateTime();
        return null;
    }
}
