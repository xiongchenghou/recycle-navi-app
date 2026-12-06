package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.YardArrivalRules;
import com.scrapmetalrecycling.util.YardArrivalRules.Arrival;
import com.scrapmetalrecycling.util.YardArrivalRules.Sighting;
import com.scrapmetalrecycling.util.YardLocations;
import com.scrapmetalrecycling.util.YardScaleRules;
import com.scrapmetalrecycling.util.YardScaleRules.ScaleNow;
import com.scrapmetalrecycling.util.YardSerialVote;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * 開単へ渡す「まだ伝票になっていない来車」（大王 2026-11-10 問答卡「新开单时自动带出」）。
 *
 * <p>ここは<b>来車を並べるだけ</b>で、客は決めない。車号から客を探すのは、開単が今までどおり
 * {@code /customers/by-plate-exact} へ聞く（ナンバーは身分ではない —— 預選はしても確定はしない）。
 * 「どの車を出すか」の判断は {@link YardArrivalRules} の 1 箇所。</p>
 *
 * <p>読み取りが切（{@code app.yard.read.enabled=false}）、または開単へ出すのが切
 * （{@code app.yard.order-page.enabled=false}・既定）なら並びは常に空。画面は何も出さない。
 * 読むだけ読んで伝票と突き合わせる試行（大王 2026-11-25 問答卡「先写连拍，后台试跑」）は
 * 読み取りだけを入にする。結果は {@link YardPlateTrialReport} が毎晩まとめる。</p>
 */
@Service
public class YardArrivalService {

    /** 1 回に読む読みの上限。連写で 1 台 18 枚ほど × 90 分の来車（1 日 50〜90 伝票）に余裕を足した数。 */
    static final int MAX_SIGHTINGS = 600;

    /**
     * @param token       {@code /yard/arrivals/wait} へ渡す番号
     * @param enabled     読み取りが入っているか。切なら画面は来車の物を一切出さない
     * @param cameraOnline 代理の心跳が生きているか。落ちているのに「来車なし」と見せないため
     * @param now         サーバの今（「◯分前」を PC の時計で数えない）
     */
    public record Snapshot(String token, boolean enabled, boolean cameraOnline, LocalDateTime now,
                           List<Arrival> arrivals) {}

    public record PlateImage(String mime, byte[] bytes) {}

    private final JdbcTemplate jdbc;
    private final YardPlateHistory history;
    private final YardArrivalHub hub;
    private final boolean enabled;
    private final int windowMinutes;
    private final int offlineAfterSeconds;
    private final int residentMinutes;
    private final YardLocations locations;
    private final int scaleWindowSeconds;
    /** 「今」と「今日」の出どころ。本番は JST の実時計。テストは固定時刻を渡す（0 時をまたぐ CI で「今日」がずれないように） */
    private final Clock clock;

    /** 構築子が 2 つあるので、Spring が使う方を明示する（無いと起動で落ちる） */
    @Autowired
    public YardArrivalService(JdbcTemplate jdbc,
                              YardPlateHistory history,
                              YardArrivalHub hub,
                              @Value("#{${app.yard.read.enabled:false} and ${app.yard.order-page.enabled:false}}")
                              boolean enabled,
                              @Value("${app.yard.arrivals.window-minutes:90}") int windowMinutes,
                              @Value("${app.yard.agent.offline-after-seconds:60}") int offlineAfterSeconds,
                              @Value("${app.yard.arrivals.resident-minutes:180}") int residentMinutes,
                              @Value("${app.yard.locations:}") String locations,
                              @Value("${app.yard.scale.window-seconds:600}") int scaleWindowSeconds) {
        this(jdbc, history, hub, enabled, windowMinutes, offlineAfterSeconds, residentMinutes, locations,
                scaleWindowSeconds, Clock.system(JstBusinessDate.ZONE));
    }

    public YardArrivalService(JdbcTemplate jdbc, YardPlateHistory history, YardArrivalHub hub, boolean enabled,
                              int windowMinutes, int offlineAfterSeconds, int residentMinutes, String locations,
                              int scaleWindowSeconds, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.history = history;
        this.hub = hub;
        this.enabled = enabled;
        this.windowMinutes = Math.max(1, windowMinutes);
        this.offlineAfterSeconds = Math.max(1, offlineAfterSeconds);
        // 0 以下は「居座りを見ない」。来場の幅（窓）より短いと、普通の客まで消えるので窓より短くしない
        this.residentMinutes = residentMinutes <= 0 ? 0 : Math.max(this.windowMinutes, residentMinutes);
        this.locations = YardLocations.parse(locations);
        this.scaleWindowSeconds = Math.max(60, scaleWindowSeconds);
    }

    public Snapshot snapshot() {
        // ⚠️ 番号を先に取る。読んだ後に取ると、その隙に進んだ分を「もう見た」ことにして取りこぼす
        String token = hub.token();
        LocalDateTime now = LocalDateTime.now(clock);
        if (!enabled) return new Snapshot(token, false, false, now, List.of());

        LocalDateTime windowStart = now.minusMinutes(windowMinutes);
        List<Sighting> sightings = jdbc.query(
                "SELECT e.id, e.plate_no_guess, e.plate_region_guess, e.plate_class_guess, e.plate_kana_guess, "
                        + "e.received_at, e.camera_id, EXISTS (SELECT 1 FROM yard_vehicle_event_frames f "
                        + "WHERE f.event_id = e.id AND f.image_bytes = f.thumb_bytes) AS has_image "
                        + "FROM yard_vehicle_events e "
                        + "WHERE e.read_status = 'DONE' AND e.plate_no_guess IS NOT NULL "
                        // 同じカメラに次の車が写ると前の行は SUPERSEDED になる。まだ伝票の無い車なので落とさない
                        + "AND e.resolution IN ('OPEN', 'SUPERSEDED') AND e.received_at >= ? "
                        + "ORDER BY e.received_at DESC, e.id DESC LIMIT " + MAX_SIGHTINGS,
                (rs, i) -> new Sighting(rs.getLong("id"), rs.getString("plate_no_guess"),
                        rs.getString("plate_region_guess"), rs.getString("plate_class_guess"),
                        rs.getString("plate_kana_guess"),
                        rs.getTimestamp("received_at").toLocalDateTime(), rs.getBoolean("has_image"),
                        rs.getString("camera_id")),
                Timestamp.valueOf(windowStart));

        // 居座り（店の車・朝から停めている車）は今日の最初の写りで見る。伝票も今日の頭から探す
        LocalDateTime dayStart = now.toLocalDate().atStartOfDay();
        LocalDateTime slipSince = dayStart.isBefore(windowStart) ? dayStart : windowStart;
        List<Arrival> arrivals = sightings.isEmpty()
                ? List.of()
                : YardArrivalRules.waiting(sightings, dismissedSince(windowStart),
                        lastSlipAt(sightings, slipSince),
                        residentMinutes > 0 ? firstSeenSince(sightings, dayStart) : Map.of(),
                        residentMinutes > 0 ? now.minusMinutes(residentMinutes) : null, locations);
        return new Snapshot(token, true, cameraOnline(now), now, arrivals);
    }

    /**
     * いま大秤の上に居る車（開単の F8／F9 が聞く・大王 2026-11-24 問答卡）。判断は {@link YardScaleRules}。
     *
     * <p>読み取りが切・大秤のカメラが設定に無いなら常に NONE（画面は車号に何もしない）。
     * 「この車は不要」にした一連番号は居なかったことにする。</p>
     *
     * <p>大秤の記録に今の乗り降り（{@code trip_started_at}）があれば、秤に乗っている間の写りだけを見る
     * （前の車・後の車を借りない・{@link YardScaleRules.Trip}・{@link #scaleAt} と同じ窓）。
     * 記録が無い・読めないときは従来どおり束だけで見る。</p>
     *
     * @param tripId 聞き直しのとき、初めの答えが返した {@link ScaleNow#trip()}。待っている間に次の車が乗っても
     *               押したときの車を聞き続ける。null・見つからない・窓より前なら直近の乗り降り
     */
    public ScaleNow scaleNow(Long tripId) {
        return scaleNow(tripId, false);
    }

    /**
     * @param moving 秤が止まる前に押した（予約・揺れの値・A 審 #1880 RETURN）。大秤の記録は安定して初めて行を書くので、
     *               今の車の行はまだ無い。直近の乗り降りが<b>もう終わっている</b>なら、それは前の車 ——
     *               その終わり（＋余白）より後の写りだけを見て、乗り降りは返さない（行が出来てから聞き直しで固定する）。
     *               直近の乗り降りが続いているなら、それが今の車（止まった後にまた揺れた）。
     *               「直前」（降りた後 60 秒以内の取り入れ）は止まった値なので moving ではない＝前の乗り降りのまま
     */
    public ScaleNow scaleNow(Long tripId, boolean moving) {
        Set<String> cameras = locations.scaleCameras();
        if (!enabled || cameras.isEmpty()) return YardScaleRules.decide(List.of(), Set.of(), null);
        return evaluate(LocalDateTime.now(clock), tripId, moving, null, null);
    }

    /**
     * 過去の {@code at} に聞いたら何と答えたか（試行の突き合わせ用・{@link YardPlateTrialReport}）。
     * その時刻までに受け取り、読み終えていた写りだけを使う。開単の開関は見ない。
     *
     * @param pressedAt     F8／F9 を押した時刻
     * @param excludeSlipId 正解の伝票（過去の伝票で補うときに答えを見ないため）
     */
    ScaleNow replay(LocalDateTime pressedAt, LocalDateTime at, Long excludeSlipId) {
        if (locations.scaleCameras().isEmpty()) return YardScaleRules.decide(List.of(), Set.of(), null);
        return evaluate(at, null, false, pressedAt, excludeSlipId);
    }

    /** @param pressedAt null＝いまの答え。在れば過去の {@code now} の答え */
    private ScaleNow evaluate(LocalDateTime now, Long tripId, boolean moving, LocalDateTime pressedAt, Long excludeSlipId) {
        Set<String> cameras = locations.scaleCameras();
        boolean past = pressedAt != null;
        List<Object> args = new ArrayList<>(cameras);
        args.add(Timestamp.valueOf(now.minusSeconds(scaleWindowSeconds)));
        args.add(Timestamp.valueOf(past ? now : now.plusMinutes(1)));
        LocalDateTime lastStart = truckTripStart(past ? pressedAt : now, tripId);
        YardScaleRules.Trip lastTrip = lastStart == null ? null : truckTrip(lastStart, now);
        boolean rowless = moving && tripId == null && lastTrip != null && !lastTrip.open();
        LocalDateTime tripStart = rowless ? null : lastStart;
        // rowless: 前の車が降りた後に乗った、まだ行の無い車。前の車の最後（終わりが分からなければ上秤）＋余白より後だけ。
        // Trip.from() は上秤−余白なので、上秤を gone＋余白に置けば from() がちょうど gone。続いている扱い＝今まで
        YardScaleRules.Trip trip = !rowless ? lastTrip : new YardScaleRules.Trip(
                (lastTrip.end() != null ? lastTrip.end() : lastTrip.start())
                        .plusSeconds(2L * YardScaleRules.TRIP_MARGIN_SECONDS), null, true, null);
        List<YardScaleRules.Shot> shots = new ArrayList<>();
        jdbc.query(
                "SELECT e.id, e.camera_id, e.read_status, e.plate_no_guess, e.plate_region_guess, "
                        + "e.plate_class_guess, e.plate_kana_guess, e.observation_json, e.captured_at, e.received_at, "
                        + "e.read_at, EXISTS (SELECT 1 FROM "
                        + "yard_vehicle_event_frames f WHERE f.event_id = e.id AND f.image_bytes = f.thumb_bytes) AS has_image "
                        + "FROM yard_vehicle_events e "
                        + "WHERE e.camera_id IN (" + String.join(", ", Collections.nCopies(cameras.size(), "?")) + ") "
                        + "AND e.received_at >= ? AND e.received_at <= ? "
                        + "ORDER BY e.received_at DESC, e.id DESC LIMIT " + MAX_SIGHTINGS,
                (RowCallbackHandler) rs -> {
                    Timestamp cap = rs.getTimestamp("captured_at");
                    LocalDateTime received = rs.getTimestamp("received_at").toLocalDateTime();
                    // 前の車（上秤より前）・後の車（降りた後）の写りは見ない。比べるのは写った時刻（受け取りは数秒遅い）
                    LocalDateTime at = shotTime(cap == null ? null : cap.toLocalDateTime(), received);
                    if (trip != null && !trip.covers(at, trip.end() == null ? now : trip.end())) return;
                    LocalDateTime readAt = local(rs.getTimestamp("read_at"));
                    if (past && readAt != null && readAt.isAfter(now)) {
                        shots.add(new YardScaleRules.Shot(rs.getLong("id"), rs.getString("camera_id"),
                                "PENDING", null, null, null, null, received, false, at));
                        return;
                    }
                    shots.add(new YardScaleRules.Shot(rs.getLong("id"), rs.getString("camera_id"),
                            rs.getString("read_status"), rs.getString("plate_no_guess"),
                            rs.getString("plate_region_guess"), rs.getString("plate_class_guess"),
                            rs.getString("plate_kana_guess"), received, rs.getBoolean("has_image"), at,
                            YardSerialVote.fromObservation(rs.getString("observation_json"))));
                },
                args.toArray());
        LocalDateTime dismissSince = now.minusMinutes(windowMinutes);
        YardScaleRules.Voted voted = YardScaleRules.decideVoted(shots,
                past ? dismissedBetween(dismissSince, now) : dismissedSince(dismissSince), now, tripStart);
        return YardScaleRules.withHistory(voted, voted.agreed() ? history.details(voted.answer().plateNo(), past ? pressedAt : now, excludeSlipId) : List.of())
                .withTrip(tripStart == null ? null : truckTripId(tripStart));
    }

    /**
     * 大秤（{@code truck}）の乗り降りの始まり（秤の記録 {@code scale_history_events}）。{@code tripId} が在ればその乗り降り、
     * 無ければ直近。F8／F9 は秤が止まってから押すので、押した時点で今の車の STABLE 行が在る。
     * 窓より前・記録が無い・読めないときは null（錨なしで見る。記録の不調で F8 を止めない）。
     */
    LocalDateTime truckTripStart(LocalDateTime now, Long tripId) {
        try {
            if (tripId != null) {
                LocalDateTime asked = jdbc.query(
                        "SELECT trip_started_at FROM scale_history_events WHERE id = ? AND source = 'truck' "
                                + "AND started_at >= ?",
                        (rs, i) -> rs.getTimestamp(1).toLocalDateTime(),
                        tripId, Timestamp.valueOf(now.minusSeconds(scaleWindowSeconds))).stream().findFirst().orElse(null);
                if (asked != null) return asked;
            }
            Timestamp t = jdbc.queryForObject(
                    "SELECT MAX(trip_started_at) FROM scale_history_events "
                            + "WHERE source = 'truck' AND started_at >= ? AND trip_started_at <= ?",
                    Timestamp.class,
                    Timestamp.valueOf(now.minusSeconds(scaleWindowSeconds)), Timestamp.valueOf(now));
            return t == null ? null : t.toLocalDateTime();
        } catch (DataAccessException e) {
            return null;
        }
    }

    /** その乗り降りの最後の行（画面が聞き直しに使う。窓の中に居る間いちばん長く残る行）。読めなければ null。 */
    private Long truckTripId(LocalDateTime tripStart) {
        try {
            return jdbc.queryForObject(
                    "SELECT MAX(id) FROM scale_history_events WHERE source = 'truck' AND trip_started_at = ?",
                    Long.class, Timestamp.valueOf(tripStart));
        } catch (DataAccessException e) {
            return null;
        }
    }

    /**
     * 乗り降りの終わりと次の始まり。終わり（{@code ended_at}）の無い行が残っていて、次の車も来ておらず、
     * 窓（{@code app.yard.scale.window-seconds}）の内なら、まだ秤の上に居る。
     * 古い行・後端の再起動で終わりが分からなくなった行は「居る」と見ない（最後に止まった時刻までしか見ない）。
     */
    YardScaleRules.Trip truckTrip(LocalDateTime tripStart, LocalDateTime now) {
        try {
            return jdbc.queryForObject(
                    "SELECT MAX(COALESCE(ended_at, started_at)) AS trip_end, "
                            + "MAX(started_at) FILTER (WHERE ended_at IS NULL) AS open_since, "
                            + "(SELECT MIN(n.trip_started_at) FROM scale_history_events n "
                            + " WHERE n.source = 'truck' AND n.trip_started_at > ?) AS next_start "
                            + "FROM scale_history_events WHERE source = 'truck' AND trip_started_at = ?",
                    (rs, i) -> {
                        LocalDateTime openSince = local(rs.getTimestamp("open_since"));
                        LocalDateTime next = local(rs.getTimestamp("next_start"));
                        boolean open = openSince != null && next == null
                                && !openSince.isBefore(now.minusSeconds(scaleWindowSeconds));
                        return new YardScaleRules.Trip(tripStart, local(rs.getTimestamp("trip_end")), open, next);
                    },
                    Timestamp.valueOf(tripStart), Timestamp.valueOf(tripStart));
        } catch (DataAccessException e) {
            return YardScaleRules.Trip.startingAt(tripStart);
        }
    }

    private static LocalDateTime local(Timestamp t) {
        return t == null ? null : t.toLocalDateTime();
    }

    /** 写った時刻（captured_at）が受け取った時刻とこれ以上ずれていれば、代理の時計を信じない（秒）。 */
    static final int CAPTURED_SKEW_LIMIT_SECONDS = 120;

    /**
     * 量った時刻 {@code t} に大秤の上に居た車（秤の記録が呼ぶ・2.6 窓との約束 2026-11-24）。判断は
     * {@link YardScaleRules#decideAt}。
     *
     * <p>写った時刻は {@code captured_at}（事務所 PC の代理が JST で書く・受け取りより 5 秒ほど早い）。
     * 空、または {@code received_at} と 120 秒以上ずれていれば代理の時計が狂っていると見て {@code received_at} を使う。</p>
     *
     * <p>読み取りが切でも、すでに読んだ行があれば答える（切った後に開いた過去の記録のため）。
     * 大秤のカメラが設定に無ければ常に NONE。</p>
     *
     * @param t             量った時刻（JST・秤が安定した時刻）
     * @param tripStartedAt 上秤の時刻（JST）。分からなければ null
     */
    public YardScaleRules.ScaleAt scaleAt(LocalDateTime t, LocalDateTime tripStartedAt) {
        Set<String> cameras = locations.scaleCameras();
        YardScaleRules.Trip trip = t == null || cameras.isEmpty() || tripStartedAt == null || tripStartedAt.isAfter(t)
                ? null : truckTrip(tripStartedAt, LocalDateTime.now(clock));
        if (t == null || cameras.isEmpty()) return YardScaleRules.decideAt(List.of(), Set.of(), t, trip);
        // received_at は写りより数秒遅い。ずれの上限ぶん広く取り、時刻の選び直しは YardScaleRules で
        LocalDateTime from = (trip != null ? trip.from() : t.minusSeconds(YardScaleRules.LOOKBACK_SECONDS))
                .minusSeconds(CAPTURED_SKEW_LIMIT_SECONDS);
        LocalDateTime end = trip == null ? t.plusSeconds(YardScaleRules.AFTER_SECONDS)
                : trip.open() ? LocalDateTime.now(clock)
                : (trip.end() != null && trip.end().isAfter(t) ? trip.end() : t).plusSeconds(YardScaleRules.TRIP_MARGIN_SECONDS);
        LocalDateTime to = end.plusSeconds(CAPTURED_SKEW_LIMIT_SECONDS);
        List<Object> args = new ArrayList<>(cameras);
        args.add(Timestamp.valueOf(from));
        args.add(Timestamp.valueOf(to));
        List<YardScaleRules.AtShot> shots = jdbc.query(
                "SELECT e.id, e.camera_id, e.read_status, e.plate_no_guess, e.plate_region_guess, "
                        + "e.plate_class_guess, e.plate_kana_guess, e.vehicle_type, e.observation_json, "
                        + "e.captured_at, e.received_at, "
                        + "EXISTS (SELECT 1 FROM yard_vehicle_event_frames f WHERE f.event_id = e.id "
                        + "AND f.image_bytes = f.thumb_bytes) AS has_image "
                        + "FROM yard_vehicle_events e "
                        + "WHERE e.camera_id IN (" + String.join(", ", Collections.nCopies(cameras.size(), "?")) + ") "
                        + "AND e.received_at >= ? AND e.received_at <= ? "
                        + "ORDER BY e.received_at DESC, e.id DESC LIMIT " + MAX_SIGHTINGS,
                (rs, i) -> {
                    Timestamp cap = rs.getTimestamp("captured_at");
                    LocalDateTime received = rs.getTimestamp("received_at").toLocalDateTime();
                    return new YardScaleRules.AtShot(rs.getLong("id"), rs.getString("camera_id"),
                            rs.getString("read_status"), rs.getString("plate_no_guess"),
                            rs.getString("plate_region_guess"), rs.getString("plate_class_guess"),
                            rs.getString("plate_kana_guess"), rs.getString("vehicle_type"),
                            shotTime(cap == null ? null : cap.toLocalDateTime(), received),
                            rs.getBoolean("has_image"),
                            YardSerialVote.fromObservation(rs.getString("observation_json")));
                },
                args.toArray());
        // 量った時刻より後の「この車は不要」は数えない（後日に同じ番号を外しても、その時の答えは変えない・
        // 秤の記録は NONE を確定として保存し二度と聞かないので、ここで消えると戻らない）
        return YardScaleRules.decideAt(shots, dismissedBetween(t.minusMinutes(windowMinutes), t), t, trip);
    }

    /** 写った時刻。代理の時計が空・狂っていれば受け取った時刻。 */
    static LocalDateTime shotTime(LocalDateTime capturedAt, LocalDateTime receivedAt) {
        if (capturedAt == null) return receivedAt;
        long skew = Math.abs(java.time.Duration.between(capturedAt, receivedAt).getSeconds());
        return skew > CAPTURED_SKEW_LIMIT_SECONDS ? receivedAt : capturedAt;
    }

    /** ナンバーの小図だけを返す。読む前の全景のサムネは返さない（残っていても見せない）。 */
    public Optional<PlateImage> plateImage(long eventId) {
        return jdbc.query(
                "SELECT f.thumb_mime, f.thumb_bytes FROM yard_vehicle_event_frames f "
                        + "JOIN yard_vehicle_events e ON e.id = f.event_id "
                        + "WHERE e.id = ? AND e.read_status = 'DONE' AND f.image_bytes = f.thumb_bytes "
                        + "ORDER BY f.position LIMIT 1",
                (rs, i) -> new PlateImage(rs.getString("thumb_mime"), rs.getBytes("thumb_bytes")),
                eventId).stream().findFirst();
    }

    /**
     * 「この車は不要」—— その車号を並びから外す。同じ車がもう一度写っても、窓のあいだは戻らない。
     *
     * @return その読みが無い・車号が読めていないなら空
     */
    public Optional<Snapshot> dismiss(long eventId, String actorName) {
        Optional<String> plate = plateOf(eventId);
        if (plate.isEmpty()) return Optional.empty();
        LocalDateTime now = LocalDateTime.now(clock);
        jdbc.update(
                "UPDATE yard_vehicle_events SET resolution = 'IGNORED', resolution_source = 'MANUAL', "
                        + "resolved_by_name = ?, resolved_at = ? "
                        + "WHERE plate_no_guess = ? AND read_status = 'DONE' "
                        + "AND resolution IN ('OPEN', 'SUPERSEDED') AND received_at >= ?",
                clip(actorName, 100), Timestamp.valueOf(now), plate.get(),
                Timestamp.valueOf(now.minusMinutes(windowMinutes)));
        hub.bump();
        return Optional.of(snapshot());
    }

    /**
     * 外したのを戻す（押し間違いの出口）。
     *
     * <p>戻す先は {@code SUPERSEDED}。{@code OPEN} は「そのカメラのいちばん新しい 1 件」の印なので、
     * 何件も一度に {@code OPEN} へ戻さない。並びは {@code OPEN} と {@code SUPERSEDED} を同じに扱う。</p>
     */
    public Optional<Snapshot> restore(long eventId) {
        Optional<String> plate = plateOf(eventId);
        if (plate.isEmpty()) return Optional.empty();
        LocalDateTime now = LocalDateTime.now(clock);
        jdbc.update(
                "UPDATE yard_vehicle_events SET resolution = 'SUPERSEDED', resolution_source = NULL, "
                        + "resolved_by_name = NULL, resolved_at = NULL "
                        + "WHERE plate_no_guess = ? AND resolution = 'IGNORED' AND resolution_source = 'MANUAL' "
                        + "AND received_at >= ?",
                plate.get(), Timestamp.valueOf(now.minusMinutes(windowMinutes)));
        hub.bump();
        return Optional.of(snapshot());
    }

    private Optional<String> plateOf(long eventId) {
        return jdbc.queryForList(
                "SELECT plate_no_guess FROM yard_vehicle_events "
                        + "WHERE id = ? AND read_status = 'DONE' AND plate_no_guess IS NOT NULL",
                String.class, eventId).stream().findFirst();
    }

    private Set<String> dismissedSince(LocalDateTime windowStart) {
        return new HashSet<>(jdbc.queryForList(
                "SELECT DISTINCT plate_no_guess FROM yard_vehicle_events "
                        + "WHERE resolution = 'IGNORED' AND resolution_source = 'MANUAL' "
                        + "AND plate_no_guess IS NOT NULL AND resolved_at >= ?",
                String.class, Timestamp.valueOf(windowStart)));
    }

    /** {@link #dismissedSince} の上限つき（過去の時刻を問う scaleAt 用）。{@code until} より後に外した番号は含めない。 */
    private Set<String> dismissedBetween(LocalDateTime windowStart, LocalDateTime until) {
        return new HashSet<>(jdbc.queryForList(
                "SELECT DISTINCT plate_no_guess FROM yard_vehicle_events "
                        + "WHERE resolution = 'IGNORED' AND resolution_source = 'MANUAL' "
                        + "AND plate_no_guess IS NOT NULL AND resolved_at >= ? AND resolved_at <= ?",
                String.class, Timestamp.valueOf(windowStart), Timestamp.valueOf(until)));
    }

    /**
     * 車号 → いちばん新しい（作廃でない）伝票の取引時刻。
     *
     * <p>⚠️ {@code created_at} は読まない。DB の DEFAULT が入る列で、本番の RDS は UTC —— 9 時間ずれて
     * 「さっき切った伝票」が窓の外に見える。{@code transaction_date} はアプリが JST で書く。</p>
     */
    private Map<String, LocalDateTime> lastSlipAt(List<Sighting> sightings, LocalDateTime since) {
        List<String> plates = sightings.stream().map(Sighting::serial).distinct().toList();
        List<Object> args = new ArrayList<>(plates);
        args.add(Timestamp.valueOf(since.minusMinutes(YardArrivalRules.SAME_VISIT_MINUTES)));
        Map<String, LocalDateTime> out = new HashMap<>();
        jdbc.query(
                "SELECT plate_no, MAX(transaction_date) AS last_at FROM slips "
                        + "WHERE plate_no IN (" + String.join(", ", Collections.nCopies(plates.size(), "?")) + ") "
                        + "AND transaction_date >= ? AND (status IS NULL OR status <> 'VOID') "
                        + "GROUP BY plate_no",
                rs -> {
                    out.put(rs.getString("plate_no"), rs.getTimestamp("last_at").toLocalDateTime());
                },
                args.toArray());
        return out;
    }

    /** 一連番号 → その日いちばん最初に写った時刻（窓の外も含む・外した読みも含む）。 */
    private Map<String, LocalDateTime> firstSeenSince(List<Sighting> sightings, LocalDateTime dayStart) {
        List<String> plates = sightings.stream().map(Sighting::serial).distinct().toList();
        List<Object> args = new ArrayList<>(plates);
        args.add(Timestamp.valueOf(dayStart));
        Map<String, LocalDateTime> out = new HashMap<>();
        jdbc.query(
                "SELECT plate_no_guess, MIN(received_at) AS first_at FROM yard_vehicle_events "
                        + "WHERE plate_no_guess IN (" + String.join(", ", Collections.nCopies(plates.size(), "?")) + ") "
                        + "AND read_status = 'DONE' AND received_at >= ? "
                        + "GROUP BY plate_no_guess",
                rs -> {
                    out.put(rs.getString("plate_no_guess"), rs.getTimestamp("first_at").toLocalDateTime());
                },
                args.toArray());
        return out;
    }

    private boolean cameraOnline(LocalDateTime now) {
        Integer alive = jdbc.queryForObject(
                "SELECT COUNT(*) FROM yard_agent_heartbeat WHERE last_seen_at >= ?",
                Integer.class, Timestamp.valueOf(now.minusSeconds(offlineAfterSeconds)));
        return alive != null && alive > 0;
    }

    private static String clip(String value, int max) {
        if (value == null) return null;
        return value.length() <= max ? value : value.substring(0, max);
    }
}
