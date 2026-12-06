package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.IntSupplier;

/**
 * 🔴 OCR の「明細待ちスロット」（大王 2026-10-28 晚問答卡・D 草稿 v8・規則 wait-slot-rules-20261028）。
 *
 * <ul>
 *   <li>分档＝<b>抽く瞬間の PC 草稿の合計</b>（{@code PUT /counter/sessions/{id}/draft-total}）。一行も無ければ 5 千以下。抽いた後は変えない</li>
 *   <li>率は<b>金額の段</b>（{@code counter_slot_bands}・大王 2026-11-01「对多少钱中奖率可调」）: 合計が入る段の 可乐％（0 円の段だけ 普通％も）。
 *       既定は 0 円〜 普通 7%／可乐 3%・5,000 円〜 可乐 10%。管理者が段を足す・消す・率を変える</li>
 *   <li>{@code tier} は声と文言の区分だけ（5 千以下 {@code UNDER_5K}・〜特典の下限 {@code MID}・以上 {@code OVER_100K}）。率は決めない。
 *       10 万の線は特典の下限 {@code counter_perk_settings.special_min_yen} を読む（同じ線を 2 か所に持たない）</li>
 *   <li>1 来場 1 回（{@code counter_slot_draws.session_id} が一意）・同じ受付の再送は同じ結果を返す</li>
 *   <li>可乐は数えない（日の上限・在庫なし）。PC は当たりだけ札にし「渡した」で消す</li>
 *   <li>⚠️ 単価・税・伝票・保存・印刷には一切触れない（景表法・営業を止めない）</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class CounterSlotService {
    public static final String UNDER_5K = "UNDER_5K";
    public static final String MID = "MID";
    public static final String OVER_100K = "OVER_100K";
    public static final String OFF = "OFF";
    public static final String NONE = "NONE";
    public static final String NORMAL = "NORMAL";
    public static final String COLA = "COLA";
    public static final long LOW_LINE_YEN = 5_000;
    /** 徽章（D 草稿 v8: 10／20／50 回・軽トラ 5／10／30 台） */
    static final int[] VISIT_BADGES = {10, 20, 50};
    static final int[] TRUCK_BADGES = {5, 10, 30};

    /** 段は 20 まで（画面に並べられる数・それ以上は設定の誤り） */
    static final int MAX_BANDS = 20;
    static final List<Band> DEFAULT_BANDS = List.of(new Band(0, 7, 3), new Band(LOW_LINE_YEN, 0, 10));
    static final Settings DEFAULTS = new Settings(true, 350, DEFAULT_BANDS);

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final SecureRandom RANDOM = new SecureRandom();

    private final JdbcTemplate jdbc;
    private final CounterSessionService sessions;

    /** 0〜99 の目。テストだけが差し替える（構築子を 2 つ書かない —— Spring が起きなくなる） */
    private IntSupplier roll = () -> RANDOM.nextInt(100);

    /** テスト専用: 目を固定する（実 DB の試験は integration パッケージに居るので package-private では届かない） */
    public void rollWith(IntSupplier fixed) {
        this.roll = fixed;
    }

    /** 「{@code fromYen} 円から次の段の手前まで」の率。普通は 0 円の段だけ */
    public record Band(long fromYen, int normalRatePct, int colaRatePct) {}

    /** {@code bands} は from の昇順・先頭は必ず 0 円 */
    public record Settings(boolean enabled, int kgPerTruck, List<Band> bands) {}

    /** 送った欄だけ変える。{@code bands} は送れば丸ごと置き換える（足す・消すは一覧を送り直す） */
    public record SettingsIn(Boolean enabled, Integer kgPerTruck, List<Band> bands) {}

    /** 平板へ。{@code drawId}・{@code result} は OFF のとき null。{@code visitRecord} は档案の無い客・法人では null */
    public record DrawOut(Long drawId, String tier, String result, VisitRecord visitRecord) {}

    /** 今年の来店（今日を含む・別の日を数える）と今年の金属の正味（この来場を除く・作廃／テスト除く）。⚠️ 金額は返さない */
    public record VisitRecord(int visitCount, BigDecimal totalNetKg, BigDecimal truckCount, int kgPerTruck,
                              List<String> badges) {}

    /** PC: この受付の抽選（無ければ null） */
    public record SessionDraw(long drawId, String tier, String result, LocalDateTime drawnAt,
                              LocalDateTime handedAt, String handedBy) {}

    /** PC 右上の札: 今日の当たりで、まだ渡していないもの。名前は札に出すためだけ */
    public record PendingCue(long drawId, UUID sessionId, String pcTabKey, String plateNo, String customerName,
                             String tier, String result, boolean testMode, LocalDateTime drawnAt) {}

    // ================================================================ 設定

    /**
     * 開関だけ（PC の「今日の受付」の問いに載せる・10 秒ごと）。段は読まない。
     * 行が無ければ {@link #settings()} と同じ既定。
     */
    @Transactional(readOnly = true)
    public boolean enabled() {
        return jdbc.query("SELECT enabled FROM counter_slot_settings WHERE id = 1", (rs, i) -> rs.getBoolean(1))
                .stream().findFirst().orElse(DEFAULTS.enabled());
    }

    @Transactional(readOnly = true)
    public Settings settings() {
        List<Band> stored = jdbc.query("SELECT from_yen, normal_rate_pct, cola_rate_pct FROM counter_slot_bands ORDER BY from_yen",
                (rs, i) -> new Band(rs.getLong(1), rs.getInt(2), rs.getInt(3)));
        List<Band> bands = stored.isEmpty() ? DEFAULT_BANDS : stored;
        return jdbc.query("SELECT enabled, kg_per_truck FROM counter_slot_settings WHERE id = 1",
                        (rs, i) -> new Settings(rs.getBoolean(1), rs.getInt(2), bands))
                .stream().findFirst().orElse(new Settings(DEFAULTS.enabled(), DEFAULTS.kgPerTruck(), bands));
    }

    /** 送った欄だけ変える。段は 0 円から始め・同じ起点を 2 つ置かない・各段の 普通＋可乐 は 100% まで・普通は 0 円の段だけ */
    @Transactional
    public Settings change(SettingsIn in, String actor) {
        if (in == null) throw new IllegalArgumentException("設定が空です");
        Settings now = settings();
        boolean enabled = in.enabled() != null ? in.enabled() : now.enabled();
        int kg = in.kgPerTruck() != null ? in.kgPerTruck() : now.kgPerTruck();
        if (kg < 1 || kg > 10_000) throw new IllegalArgumentException("軽トラ 1 台の重さは 1〜10,000 kg です");
        List<Band> bands = in.bands() != null ? checkedBands(in.bands()) : now.bands();
        jdbc.update("""
                INSERT INTO counter_slot_settings (id, enabled, kg_per_truck, updated_at, updated_by)
                VALUES (1, ?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, kg_per_truck = EXCLUDED.kg_per_truck,
                    updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
                """, enabled, kg, LocalDateTime.now(JST), actor);
        if (in.bands() != null) {
            jdbc.update("DELETE FROM counter_slot_bands");
            for (Band b : bands)
                jdbc.update("INSERT INTO counter_slot_bands (from_yen, normal_rate_pct, cola_rate_pct) VALUES (?, ?, ?)",
                        b.fromYen(), b.normalRatePct(), b.colaRatePct());
        }
        return new Settings(enabled, kg, bands);
    }

    /** 並べ替えて検める。誤りは 400 の文言で返す（画面がそのまま出す） */
    static List<Band> checkedBands(List<Band> in) {
        if (in.isEmpty()) throw new IllegalArgumentException("段が 1 つもありません（0 円からの段が要ります）");
        if (in.size() > MAX_BANDS) throw new IllegalArgumentException("段は " + MAX_BANDS + " までです");
        List<Band> sorted = in.stream().sorted(java.util.Comparator.comparingLong(Band::fromYen)).toList();
        if (sorted.getFirst().fromYen() != 0) throw new IllegalArgumentException("いちばん下の段は 0 円からにしてください");
        for (int i = 0; i < sorted.size(); i++) {
            Band b = sorted.get(i);
            if (b.fromYen() < 0 || b.fromYen() > 999_999_999_999L) throw new IllegalArgumentException("段の金額が読めません");
            if (i > 0 && b.fromYen() == sorted.get(i - 1).fromYen())
                throw new IllegalArgumentException(String.format("%,d 円からの段が 2 つあります", b.fromYen()));
            pct(b.normalRatePct(), String.format("%,d 円からの普通", b.fromYen()));
            pct(b.colaRatePct(), String.format("%,d 円からのコーラ", b.fromYen()));
            if (b.normalRatePct() + b.colaRatePct() > 100)
                throw new IllegalArgumentException(String.format("%,d 円からの段の普通とコーラの合計は 100%% までです", b.fromYen()));
            if (b.fromYen() != 0 && b.normalRatePct() != 0)
                throw new IllegalArgumentException("普通のお飲み物は 0 円からの段だけに付けられます");
        }
        return sorted;
    }

    private static void pct(int v, String label) {
        if (v < 0 || v > 100) throw new IllegalArgumentException(label + "の確率は 0〜100% です");
    }

    /** 合計が入る段（from 以下で最大）。段は昇順・先頭 0 円 */
    static Band bandOf(long totalYen, List<Band> bands) {
        Band hit = bands.getFirst();
        for (Band b : bands) if (b.fromYen() <= totalYen) hit = b;
        return hit;
    }

    // ================================================================ PC の草稿合計

    /**
     * PC（JWT）から。この受付を開いたタブだけが書ける。抽いた後は黙って受け流す（{@code false}）——
     * PC は 1 秒ごとに送り続けるので、錠を 409 にすると画面が赤くなるだけで何も得ない。
     */
    @Transactional
    public boolean putDraftTotal(UUID sessionId, String pcTabKey, long totalYen, String actor) {
        if (Math.abs(totalYen) > 999_999_999_999L) throw new IllegalArgumentException("合計が読めません");
        // 運賃・ダスト費の控除行で合計が負になるのは正当（SlipServiceCalculationTest）。拒むと前の正の合計が残って
        // 高い段で抽いてしまうので、0 に寄せて「5,000 未満」として受ける
        totalYen = Math.max(0L, totalYen);
        var rows = jdbc.queryForList("SELECT pc_tab_key FROM counter_sessions WHERE id = ? FOR UPDATE", sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        if (pcTabKey == null || !pcTabKey.equals(rows.getFirst().get("pc_tab_key")))
            throw new IllegalStateException("この受付は別のタブのものです");
        Integer drawn = jdbc.queryForObject("SELECT COUNT(*) FROM counter_slot_draws WHERE session_id = ?", Integer.class, sessionId);
        if (drawn != null && drawn > 0) return false;
        jdbc.update("""
                INSERT INTO counter_slot_draft_totals (session_id, total_yen, updated_at, updated_by) VALUES (?, ?, ?, ?)
                ON CONFLICT (session_id) DO UPDATE SET total_yen = EXCLUDED.total_yen,
                    updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
                """, sessionId, totalYen, LocalDateTime.now(JST), actor);
        return true;
    }

    // ================================================================ 平板の抽選

    /** 明細待ち頁を開いた時に平板が聞く「スロットを出すか」。結果も段も返さず、抽かない（段は抽く瞬間の合計で決めるため） */
    public record StatusOut(boolean show, boolean drawn, VisitRecord visitRecord) {}

    /**
     * 🔴 取引を張らない（書かない入口）。来店記録の SQL が落ちたとき、取引の中で握っても commit が
     * 「aborted」で例外になり、機械ごと消える。来店記録は飾りなので、読めなければ機械だけ出す（営業を止めない）。
     */
    public StatusOut status(UUID sessionId, UUID deviceId) {
        var rows = jdbc.queryForList("SELECT status, customer_id, display_json FROM counter_sessions WHERE id = ? AND device_id = ?", sessionId, deviceId);
        if (rows.isEmpty() || !List.of("IN_PROGRESS", "COMPLETED").contains(rows.getFirst().get("status")))
            throw new ResourceNotFoundException("この受付はすでに終了しています");
        try {
            sessions.requirePurchaseSession(sessionId, deviceId);
        } catch (IllegalStateException sale) {
            return new StatusOut(false, false, null);   // 販売の受付は骨架のまま
        }
        Integer drawn = jdbc.queryForObject("SELECT COUNT(*) FROM counter_slot_draws WHERE session_id = ?", Integer.class, sessionId);
        boolean already = drawn != null && drawn > 0;
        // 抽いた後は設定を閉じても同じ結果を見せる（再読込で消さない）
        Settings settings = settings();
        boolean show = already || settings.enabled();
        // 機械と同時に描くので、来店記録があとから届いて機械を押しのけることはない（裁定 111）
        return new StatusOut(show, already, show ? visitRecordOrNull(sessionId, rows.getFirst(), settings.kgPerTruck()) : null);
    }

    private VisitRecord visitRecordOrNull(UUID sessionId, Map<String, Object> session, int kgPerTruck) {
        try {
            return visitRecord(sessionId, customerOf(session), kgPerTruck);
        } catch (RuntimeException unreadable) {
            log.warn("来店記録を読めないので機械だけ出します session={}: {}", sessionId, unreadable.getClass().getSimpleName());
            return null;
        }
    }

    /**
     * 平板（端末）から。自分の端末の買取の受付だけ。同じ受付は 2 回目から前の結果を返す（金額が後で変わっても変えない）。
     * 設定が閉なら記録せず {@code OFF}。
     */
    @Transactional
    public DrawOut draw(UUID sessionId, UUID deviceId) {
        sessions.requirePurchaseSession(sessionId, deviceId);
        var rows = jdbc.queryForList("SELECT status, customer_id, display_json, test_mode FROM counter_sessions "
                + "WHERE id = ? AND device_id = ? FOR UPDATE", sessionId, deviceId);
        if (rows.isEmpty() || !List.of("IN_PROGRESS", "COMPLETED").contains(rows.getFirst().get("status")))
            throw new ResourceNotFoundException("この受付はすでに終了しています");
        Map<String, Object> session = rows.getFirst();
        Settings settings = settings();
        VisitRecord record = visitRecord(sessionId, customerOf(session), settings.kgPerTruck());

        var prior = jdbc.query("SELECT id, tier, result FROM counter_slot_draws WHERE session_id = ?",
                (rs, i) -> new DrawOut(rs.getLong(1), rs.getString(2), rs.getString(3), null), sessionId);
        if (!prior.isEmpty()) return new DrawOut(prior.getFirst().drawId(), prior.getFirst().tier(), prior.getFirst().result(), record);
        if (!settings.enabled()) return new DrawOut(null, OFF, null, record);

        // 草稿が 1 度も届いていない（通信の失敗）客が確定後に引くと 0 円扱いになるので、送った明細の合計で埋める（大王 2026-11-07 確定後の機台）
        long total = jdbc.queryForList("SELECT total_yen FROM counter_slot_draft_totals WHERE session_id = ?", Long.class, sessionId)
                .stream().findFirst().orElseGet(() -> {
                    Long details = detailsTotalOrNull(session.get("display_json"));
                    return details == null ? 0L : details;
                });
        String tier = tierOf(total, specialMinYen());
        Band band = bandOf(total, settings.bands());
        int normalRate = band.normalRatePct();
        int colaRate = band.colaRatePct();
        String result = resultOf(roll.getAsInt(), normalRate, colaRate);
        LocalDateTime now = LocalDateTime.now(JST);
        Long id = jdbc.queryForObject("""
                INSERT INTO counter_slot_draws (session_id, business_date, tier, result, draft_total_yen, band_from_yen,
                                                normal_rate_pct, cola_rate_pct, test_mode, drawn_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
                """, Long.class, sessionId, now.toLocalDate(), tier, result, total, band.fromYen(), normalRate, colaRate,
                Boolean.TRUE.equals(session.get("test_mode")), now);
        return new DrawOut(id, tier, result, record);
    }

    /** 送った明細の合計（display の {@code total}「¥12,345」）。明細が無い・読めないなら null。負（控除）は草稿と同じく 0 に寄せる */
    static Long detailsTotalOrNull(Object displayJson) {
        if (displayJson == null) return null;
        try {
            JsonNode display = JSON.readTree(String.valueOf(displayJson));
            if (display == null || !display.path("items").isArray() || display.path("items").isEmpty()) return null;
            String total = display.path("total").asText("").trim();
            if (!total.matches("¥-?[\\d,]+")) return null;
            return Math.max(0L, Long.parseLong(total.substring(1).replace(",", "")));
        } catch (Exception unreadable) {
            return null;
        }
    }

    /** 声と文言の区分（率は決めない）: 5,000 未満＝UNDER_5K・5,000〜下限未満＝MID・下限以上＝OVER_100K（下限の既定は 10 万） */
    static String tierOf(long totalYen, long specialMinYen) {
        if (totalYen < LOW_LINE_YEN) return UNDER_5K;
        return totalYen < specialMinYen ? MID : OVER_100K;
    }

    /** 目 0〜99: まず可乐、次に普通（普通は 0 円の段だけ・率 0 なら出ない） */
    static String resultOf(int roll, int normalRatePct, int colaRatePct) {
        if (roll < colaRatePct) return COLA;
        if (roll < colaRatePct + normalRatePct) return NORMAL;
        return NONE;
    }

    private long specialMinYen() {
        return jdbc.queryForList("SELECT special_min_yen FROM counter_perk_settings WHERE id = 1", Integer.class)
                .stream().findFirst().map(Integer::longValue).orElse((long) CounterPerkService.SPECIAL_MIN_FALLBACK);
    }

    // ================================================================ 来店記録

    /** 個人だけ（法人の司機・法人・客未決は null）。display に担当者（contact.id）が付いていれば法人の司機 */
    private static Long customerOf(Map<String, Object> session) {
        Object id = session.get("customer_id");
        if (!(id instanceof Number n)) return null;
        try {
            JsonNode display = JSON.readTree(String.valueOf(session.get("display_json")));
            if (display != null && display.path("contact").path("id").asLong(0) > 0) return null;
        } catch (Exception unreadable) { /* 読めない display は個人として扱う */ }
        return n.longValue();
    }

    VisitRecord visitRecord(UUID sessionId, Long customerId, int kgPerTruck) {
        if (customerId == null) return null;
        Integer individual = jdbc.queryForObject("SELECT COUNT(*) FROM customers WHERE id = ? AND COALESCE(customer_kind, '') <> 'CORPORATE'",
                Integer.class, customerId);
        if (individual == null || individual == 0) return null;
        String others = """
                FROM slips sl WHERE sl.customer_id = ? AND NOT sl.is_test AND COALESCE(sl.status, '') <> 'VOID'
                  AND COALESCE(sl.slip_type, 'PURCHASE') = 'PURCHASE'
                  AND sl.id NOT IN (SELECT cs.slip_id FROM counter_session_slips cs WHERE cs.session_id = ?)
                  AND sl.id IS DISTINCT FROM (SELECT s.slip_id FROM counter_sessions s WHERE s.id = ?)
                """;
        // 档案の無い新客（この来場の外に伝票が 1 枚も無い）は出さない
        Integer ever = jdbc.queryForObject("SELECT COUNT(*) " + others, Integer.class, customerId, sessionId, sessionId);
        if (ever == null || ever == 0) return null;
        LocalDate today = LocalDate.now(JST);
        LocalDateTime yearStart = today.withDayOfYear(1).atStartOfDay();
        Integer earlierDays = jdbc.queryForObject("SELECT COUNT(DISTINCT CAST(sl.transaction_date AS DATE)) " + others
                        + " AND sl.transaction_date >= ? AND sl.transaction_date < ?",
                Integer.class, customerId, sessionId, sessionId, yearStart, today.atStartOfDay());
        BigDecimal kg = jdbc.queryForObject("SELECT COALESCE(SUM(si.net_weight), 0) FROM slip_items si WHERE si.slip_id IN (SELECT sl.id "
                        + others + " AND sl.transaction_date >= ?)",
                BigDecimal.class, customerId, sessionId, sessionId, yearStart);
        int visits = (earlierDays == null ? 0 : earlierDays) + 1;
        BigDecimal netKg = (kg == null ? BigDecimal.ZERO : kg).setScale(1, RoundingMode.HALF_UP);
        BigDecimal trucks = netKg.divide(BigDecimal.valueOf(kgPerTruck), 1, RoundingMode.DOWN);
        return new VisitRecord(visits, netKg, trucks, kgPerTruck, badges(visits, trucks));
    }

    static List<String> badges(int visits, BigDecimal trucks) {
        List<String> out = new ArrayList<>();
        for (int v : VISIT_BADGES) if (visits >= v) out.add("VISIT_" + v);
        for (int t : TRUCK_BADGES) if (trucks.compareTo(BigDecimal.valueOf(t)) >= 0) out.add("TRUCK_" + t);
        return out;
    }

    // ================================================================ PC の札

    @Transactional(readOnly = true)
    public SessionDraw sessionDraw(UUID sessionId) {
        return jdbc.query("SELECT id, tier, result, drawn_at, handed_at, handed_by FROM counter_slot_draws WHERE session_id = ?",
                (rs, i) -> new SessionDraw(rs.getLong(1), rs.getString(2), rs.getString(3),
                        rs.getObject(4, LocalDateTime.class), rs.getObject(5, LocalDateTime.class), rs.getString(6)),
                sessionId).stream().findFirst().orElse(null);
    }

    /** 今日（JST）の当たりで、まだ渡していないもの。古い順 */
    @Transactional(readOnly = true)
    public List<PendingCue> pending() {
        return jdbc.query("""
                SELECT d.id, d.session_id, s.pc_tab_key, s.plate_no, c.name, d.tier, d.result, d.test_mode, d.drawn_at
                FROM counter_slot_draws d
                JOIN counter_sessions s ON s.id = d.session_id
                LEFT JOIN customers c ON c.id = s.customer_id
                WHERE d.business_date = ? AND d.handed_at IS NULL AND d.result IN ('NORMAL', 'COLA')
                ORDER BY d.drawn_at, d.id
                """, (rs, i) -> new PendingCue(rs.getLong(1), rs.getObject(2, UUID.class), rs.getString(3), rs.getString(4),
                rs.getString(5), rs.getString(6), rs.getString(7), rs.getBoolean(8), rs.getObject(9, LocalDateTime.class)),
                LocalDate.now(JST));
    }

    /** 「渡した」。誰が押してもよい・2 回押しても最初の記録を残す。外れは渡す物が無いので断る */
    @Transactional
    public SessionDraw handed(long drawId, String actor) {
        var rows = jdbc.queryForList("SELECT session_id, result FROM counter_slot_draws WHERE id = ? FOR UPDATE", drawId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("抽選が見つかりません");
        if (NONE.equals(rows.getFirst().get("result"))) throw new IllegalStateException("外れには渡す物がありません");
        jdbc.update("UPDATE counter_slot_draws SET handed_at = ?, handed_by = ? WHERE id = ? AND handed_at IS NULL",
                LocalDateTime.now(JST), actor, drawId);
        return sessionDraw((UUID) rows.getFirst().get("session_id"));
    }
}
