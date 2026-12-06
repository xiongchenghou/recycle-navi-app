package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Collection;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * PC のタブの角標（OCR iPad 流程改版 第②便・大王 11-10「照这版做」・草稿 52HLVbtLd7ojozowwZKt12）。
 *
 * <p>平板は「いまどの頁か」「読めなかった 3 回・カメラ不可・電話住所の欠け」「車が違うと押した」を
 * {@code POST /counter-agent/tablet-notice} で知らせ、PC は {@code GET /counter/device-state} の
 * {@code tabBadge} でその客のタブに 8px の角標を出す。<b>角標は知らせるだけ</b> —— 窓を出さない・音を出さない・
 * 保存も印刷も止めない・タブを勝手に切り替えない（裁定 92・大王 09-26）。</p>
 *
 * <h2>なぜ display_json ではなく記憶に置くか</h2>
 * <p>頁が変わるたびに書く物なので、display に書くと受付の版が変わり、平板が毎回 /session を引き直す。
 * PC の明細送り（updateDisplay）で消えない手当ても要る。角標は「今の様子」の合図で、再起動で消えても
 * 次の頁の移りで戻る（失っても業務の記録は何も欠けない）—— だから記憶で足りる。単一の EC2 で動いている。</p>
 *
 * <p>⏱ 時刻は全部<b>後端の時計（JST）</b>で数える（PC・平板の時計のずれに左右されない）。</p>
 */
@Service
public class CounterTabletNoticeService {
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    /** 平板の頁。これ以外は捨てる */
    public static final Set<String> PAGES = Set.of("scan", "profile", "sign", "details", "wait");

    /** 平板が知らせる状態。<b>毎回全部</b>送る（足し算ではなく差し替え） */
    public enum Flag { SCAN_FAIL_3, CAMERA_BLOCKED, CONTACT_MISSING }

    /** 止まりの閾値（draft-spec §PC 角標）。扫証件 45 秒・確認／署名 90 秒・欠け 20 秒・確認後 45 秒 */
    public static final int STALL_SCAN_SECONDS = 45;
    public static final int STALL_PAGE_SECONDS = 90;
    public static final int CONTACT_MISSING_SECONDS = 20;
    public static final int CONFIRMED_STALE_SECONDS = 45;
    /** 記憶の掃除: これより古い知らせは捨てる */
    static final Duration KEEP = Duration.ofHours(3);

    public enum Tone { RED, ORANGE, GREEN }

    public enum Reason {
        OFFLINE, WAIT_STAFF, SCAN_FAIL, CAMERA, CONTACT_MISSING,
        PLATE_NOT_MINE, STALL_SCAN, STALL_PROFILE, STALL_SIGN,
        CONFIRMED_STALE, CONFIRMED
    }

    /** PC に渡す角標。{@code seconds} は止まり・確認からの経過（無ければ null） */
    public record TabBadge(UUID sessionId, String pcTabKey, Tone tone, Reason reason, Integer seconds) {}

    /** 平板の今の様子（記憶の 1 行） */
    record TabletState(UUID deviceId, String page, LocalDateTime pageSince,
                       Map<Flag, LocalDateTime> flagsSince, LocalDateTime plateNotMineAt, LocalDateTime touchedAt) {}

    private final JdbcTemplate jdbc;
    private final Map<UUID, TabletState> states = new ConcurrentHashMap<>();

    public CounterTabletNoticeService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 平板の知らせを受ける。断るのは: 他の端末の受付・終わった受付（買取・販売どちらも受ける）。
     * 頁が変わらなければ止まりの起点は動かさない。状態は差し替え、続いている状態は最初の時刻を残す。
     * 「車が違う」は一度押したら受付の間ずっと残る（取り消しの釦は無い）。
     */
    @Transactional(readOnly = true)
    public void report(UUID sessionId, UUID deviceId, String page, Collection<String> flags, boolean plateNotMine) {
        if (sessionId == null) throw new IllegalArgumentException("sessionId が必要です");
        List<String> status = jdbc.queryForList(
                "SELECT status FROM counter_sessions WHERE id = ? AND device_id = ?", String.class, sessionId, deviceId);
        if (status.isEmpty() || !List.of("PENDING", "IN_PROGRESS").contains(status.getFirst()))
            throw new com.scrapmetalrecycling.config.ResourceNotFoundException("この受付はすでに終了しています");
        LocalDateTime now = LocalDateTime.now(JST);
        sweep(now);
        String safePage = page != null && PAGES.contains(page) ? page : null;
        states.compute(sessionId, (id, prev) -> merge(prev, deviceId, safePage, flags, plateNotMine, now));
    }

    static TabletState merge(TabletState prev, UUID deviceId, String page, Collection<String> flags,
                             boolean plateNotMine, LocalDateTime now) {
        Map<Flag, LocalDateTime> next = new EnumMap<>(Flag.class);
        if (flags != null) for (String raw : flags) {
            Flag flag;
            try { flag = Flag.valueOf(raw); } catch (Exception unknown) { continue; }
            LocalDateTime since = prev == null ? null : prev.flagsSince().get(flag);
            next.put(flag, since == null ? now : since);
        }
        boolean samePage = prev != null && java.util.Objects.equals(prev.page(), page);
        LocalDateTime pageSince = samePage ? prev.pageSince() : now;
        LocalDateTime plateAt = prev != null && prev.plateNotMineAt() != null ? prev.plateNotMineAt() : (plateNotMine ? now : null);
        return new TabletState(deviceId, page, pageSince, next, plateAt, now);
    }

    private void sweep(LocalDateTime now) {
        states.values().removeIf(s -> s.touchedAt().isBefore(now.minus(KEEP)));
    }

    /**
     * その端末の角標。占めている受付（{@code liveSessionOn} と同じ条件）を先に、無ければ確認したまま
     * PC が閉じていない受付（常駐・裁定 181 ②と同じ条件）を見る。どちらも無ければ null（Jackson non_null で消える）。
     *
     * @param online その端末がいま繋がっているか（{@code DeviceReadiness.READY}）
     */
    @Transactional(readOnly = true)
    public TabBadge badgeOn(UUID deviceId, boolean online) {
        if (deviceId == null) return null;
        LocalDateTime now = LocalDateTime.now(JST);
        var live = jdbc.queryForList(
                "SELECT s.id, s.pc_tab_key, s.display_json FROM counter_sessions s WHERE s.device_id = ? "
                        + "AND s.status IN ('PENDING','IN_PROGRESS') AND s.collected_at IS NULL "
                        + "ORDER BY s.created_at DESC LIMIT 1", deviceId);
        TabBadge liveBadge = null;
        if (!live.isEmpty()) {
            var row = live.getFirst();
            UUID id = (UUID) row.get("id");
            String display = (String) row.get("display_json");
            boolean waitingStaff = CounterSessionService.idExitRequestedAtOf(display) != null
                    && CounterSessionService.idExitRouteOf(display) == null;
            liveBadge = decideLive(id, (String) row.get("pc_tab_key"), !online, states.get(id), waitingStaff, now);
        }
        var resident = jdbc.queryForList(
                "SELECT s.id, s.pc_tab_key, "
                        + "(SELECT MAX(dc.confirmed_at) FROM counter_detail_confirmations dc WHERE dc.session_id = s.id) AS confirmed_at "
                        + "FROM counter_sessions s WHERE s.device_id = ? AND s.status IN ('IN_PROGRESS','COMPLETED') AND "
                        + CounterDetailConfirmations.activeExists("s.id") + " ORDER BY confirmed_at DESC LIMIT 1", deviceId);
        TabBadge residentBadge = resident.isEmpty() ? null
                : decideConfirmed((UUID) resident.getFirst().get("id"), (String) resident.getFirst().get("pc_tab_key"),
                        toLocal(resident.getFirst().get("confirmed_at")), now);
        return pick(liveBadge, residentBadge);
    }

    private static LocalDateTime toLocal(Object v) {
        if (v instanceof LocalDateTime t) return t;
        if (v instanceof java.sql.Timestamp ts) return ts.toLocalDateTime();
        return null;
    }

    /** 2 つ出せるときは強い色を 1 つ。同じ色なら占めている受付 */
    static TabBadge pick(TabBadge live, TabBadge resident) {
        if (live == null) return resident;
        if (resident == null) return live;
        return resident.tone().ordinal() < live.tone().ordinal() ? resident : live;
    }

    /** 占めている受付の角標。赤（要動手）＞橙（停太久）。どれでもなければ null */
    static TabBadge decideLive(UUID sessionId, String pcTabKey, boolean offline, TabletState state,
                               boolean waitingStaff, LocalDateTime now) {
        if (offline) return new TabBadge(sessionId, pcTabKey, Tone.RED, Reason.OFFLINE, null);
        if (waitingStaff || (state != null && "wait".equals(state.page())))
            return new TabBadge(sessionId, pcTabKey, Tone.RED, Reason.WAIT_STAFF, null);
        if (state == null) return null;
        if (state.flagsSince().containsKey(Flag.SCAN_FAIL_3))
            return new TabBadge(sessionId, pcTabKey, Tone.RED, Reason.SCAN_FAIL, null);
        if (state.flagsSince().containsKey(Flag.CAMERA_BLOCKED))
            return new TabBadge(sessionId, pcTabKey, Tone.RED, Reason.CAMERA, null);
        LocalDateTime missing = state.flagsSince().get(Flag.CONTACT_MISSING);
        if (missing != null && secondsBetween(missing, now) >= CONTACT_MISSING_SECONDS)
            return new TabBadge(sessionId, pcTabKey, Tone.RED, Reason.CONTACT_MISSING, secondsBetween(missing, now));
        if (state.plateNotMineAt() != null)
            return new TabBadge(sessionId, pcTabKey, Tone.ORANGE, Reason.PLATE_NOT_MINE, null);
        if (state.page() != null && state.pageSince() != null) {
            int stalled = secondsBetween(state.pageSince(), now);
            Reason reason = switch (state.page()) {
                case "scan" -> stalled >= STALL_SCAN_SECONDS ? Reason.STALL_SCAN : null;
                case "profile" -> stalled >= STALL_PAGE_SECONDS ? Reason.STALL_PROFILE : null;
                case "sign" -> stalled >= STALL_PAGE_SECONDS ? Reason.STALL_SIGN : null;
                default -> null;
            };
            if (reason != null) return new TabBadge(sessionId, pcTabKey, Tone.ORANGE, reason, stalled);
        }
        return null;
    }

    /** 確認した明細が PC に閉じられないまま: 45 秒までは緑、過ぎたら橙 */
    static TabBadge decideConfirmed(UUID sessionId, String pcTabKey, LocalDateTime confirmedAt, LocalDateTime now) {
        if (confirmedAt == null) return null;
        int seconds = secondsBetween(confirmedAt, now);
        return seconds >= CONFIRMED_STALE_SECONDS
                ? new TabBadge(sessionId, pcTabKey, Tone.ORANGE, Reason.CONFIRMED_STALE, seconds)
                : new TabBadge(sessionId, pcTabKey, Tone.GREEN, Reason.CONFIRMED, seconds);
    }

    private static int secondsBetween(LocalDateTime from, LocalDateTime to) {
        return (int) Math.max(0, Duration.between(from, to).getSeconds());
    }

    /** テストだけが呼ぶ */
    void clearForTest() { states.clear(); }
}
