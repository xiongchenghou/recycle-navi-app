package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 大秤の読数に「その時に秤の上にいた車のナンバー」を後から書き足す（大王 2026-11-24 問答卡「三处一起做」・草稿 78dawSjLxcew6WnnajdEfM）。
 *
 * <ul>
 *   <li>対象は大秤の STABLE で 700kg 以上だけ。700kg 未満は人が秤の上を歩いた読みなので車に結ばない（大王 11-24「杂音」）</li>
 *   <li>読数が止まってから {@link #SETTLE_SECONDS} 秒待つ —— カメラの抓拍は秤の安定から 30 秒ほど後まで数え、上传に 5〜7 秒かかる</li>
 *   <li>UNREAD（まだ読んでいない・開関が閉じている）は待読。間を空けながら {@link #LOOK_BACK_DAYS} 日まで聞き直す。
 *       それ以外の答えは確定で、上書きしない</li>
 *   <li>判定は {@link ScalePlateLookup}（車牌の窓の scaleAt）だけが持つ。Bean が無ければ何もしない</li>
 * </ul>
 * 失敗しても営業は止めない —— この仕事は記録を足すだけで、秤の読数そのものは別に残っている。
 */
@Service
public class ScalePlateSnapshotService {
    private static final Logger log = LoggerFactory.getLogger(ScalePlateSnapshotService.class);

    /** 人の歩き（50〜80kg）を車に結ばない線。{@link ScaleHistoryQueryService} の HEAVY_KG と同じ値 */
    static final int HEAVY_KG = 700;
    static final int SETTLE_SECONDS = 60;
    static final int LOOK_BACK_DAYS = 7;
    /** 待読の聞き直しは 1 回ごとに 1 分ずつ間を延ばし、最長 1 時間 */
    static final int MAX_BACKOFF_MINUTES = 60;
    static final int BATCH = 50;

    private final JdbcTemplate jdbc;
    private final ScaleReadingHub hub;
    private final ObjectProvider<ScalePlateLookup> lookups;

    public ScalePlateSnapshotService(JdbcTemplate jdbc, ScaleReadingHub hub, ObjectProvider<ScalePlateLookup> lookups) {
        this.jdbc = jdbc;
        this.hub = hub;
        this.lookups = lookups;
    }

    /** 看车牌・F8 の答えを同じ計量の後の読数へ写す先（無ければ写さない・試験では渡さないこともある） */
    private ScalePlateLookBinder lookBinder;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void lookBinder(ScalePlateLookBinder b) {
        this.lookBinder = b;
    }

    @Scheduled(fixedDelayString = "${app.scale.plate.poll-ms:20000}",
            initialDelayString = "${app.scale.plate.initial-delay-ms:60000}")
    public void tick() {
        try {
            int n = sweep();
            if (n > 0) log.debug("大秤のナンバー: {} 件", n);
        } catch (RuntimeException e) {
            log.warn("大秤のナンバーの記録が 1 回失敗 type={}", e.getClass().getSimpleName());
        }
    }

    record Candidate(long eventId, LocalDateTime startedAt, LocalDateTime tripStartedAt) {}

    /** 1 回ぶん。書いた件数を返す */
    int sweep() {
        ScalePlateLookup lookup = lookups.getIfAvailable();
        if (lookup == null) return 0;
        LocalDateTime now = LocalDateTime.ofInstant(hub.now(), JstBusinessDate.ZONE);
        int written = 0;
        for (Candidate c : candidates(now)) {
            // 同じ計量の先の読数に看车牌・F8 の答えがあれば、それを写す（人が見て読ませた答えを、後の止まり直しにも残す）
            if (copiedFromLook(c.eventId(), now)) {
                written++;
                continue;
            }
            ScalePlate p;
            try {
                p = lookup.at(c.startedAt(), c.tripStartedAt());
            } catch (RuntimeException e) {
                // 1 件の失敗で残りを止めない。この行は待読のまま、次の回にもう一度聞く
                log.warn("大秤のナンバーの照会が失敗 event={} type={}", c.eventId(), e.getClass().getSimpleName());
                p = null;
            }
            try {
                write(c.eventId(), p == null || p.state() == null ? ScalePlate.unread() : p, now);
                written++;
            } catch (RuntimeException e) {
                // 書き込みも 1 件ずつ（読数が同時に消された・列が長すぎた等）。残りの読数は今回のうちに書く（A #1856 指摘）
                log.warn("大秤のナンバーの書き込みが失敗 event={} type={}", c.eventId(), e.getClass().getSimpleName());
            }
        }
        return written;
    }

    private boolean copiedFromLook(long eventId, LocalDateTime now) {
        if (lookBinder == null) return false;
        try {
            return lookBinder.copyFromSibling(eventId, now);
        } catch (RuntimeException e) {
            log.warn("大秤のナンバー: 看车牌の答えを写せなかった event={} type={}", eventId, e.getClass().getSimpleName());
            return false;
        }
    }

    List<Candidate> candidates(LocalDateTime now) {
        return jdbc.query("""
                SELECT e.id, e.started_at, e.trip_started_at
                  FROM scale_history_events e
                  LEFT JOIN scale_history_plates p ON p.event_id = e.id
                 WHERE e.source = 'truck' AND e.kind = 'STABLE' AND e.value >= ?
                   AND e.started_at >= ? AND e.started_at <= ?
                   AND (p.event_id IS NULL
                        OR (p.state = 'UNREAD'
                            AND p.checked_at + LEAST(p.attempts, ?) * INTERVAL '1 minute' <= ?))
                 -- まだ行の無い読数（いま秤に乗った車）を先に。待読の聞き直しを古い順に先にすると、
                 -- 待読が多い日（開関が閉じている間・2026-11-29 配布直後に 542 件）に新しい読数が後ろへ回る
                 ORDER BY (p.event_id IS NULL) DESC, e.started_at
                 LIMIT ?
                """,
                (rs, i) -> {
                    Timestamp trip = rs.getTimestamp("trip_started_at");
                    return new Candidate(rs.getLong("id"), rs.getTimestamp("started_at").toLocalDateTime(),
                            trip == null ? null : trip.toLocalDateTime());
                },
                HEAVY_KG,
                Timestamp.valueOf(now.minusDays(LOOK_BACK_DAYS)),
                Timestamp.valueOf(now.minusSeconds(SETTLE_SECONDS)),
                MAX_BACKOFF_MINUTES,
                Timestamp.valueOf(now),
                BATCH);
    }

    /** 確定した答えは上書きしない（WHERE state = 'UNREAD'）。待読へ戻すこともない */
    void write(long eventId, ScalePlate p, LocalDateTime now) {
        jdbc.update("""
                INSERT INTO scale_history_plates (event_id, state, plate_no, plate_region, plate_class, plate_kana,
                                                  full_read, cameras, vehicle_type, yard_event_id, checked_at, attempts)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                ON CONFLICT (event_id) DO UPDATE SET
                    state = EXCLUDED.state, plate_no = EXCLUDED.plate_no, plate_region = EXCLUDED.plate_region,
                    plate_class = EXCLUDED.plate_class, plate_kana = EXCLUDED.plate_kana,
                    full_read = EXCLUDED.full_read, cameras = EXCLUDED.cameras,
                    vehicle_type = EXCLUDED.vehicle_type, yard_event_id = EXCLUDED.yard_event_id,
                    checked_at = EXCLUDED.checked_at, attempts = scale_history_plates.attempts + 1
                WHERE scale_history_plates.state = 'UNREAD'
                """,
                eventId, p.state().name(),
                plateNo(p.plateNo()), clip(p.region(), 20), clip(p.classNo(), 4), clip(p.kana(), 2),
                p.full(), p.cameras() == null ? null : p.cameras().shortValue(),
                clip(p.vehicleType(), 20), p.yardEventId(), Timestamp.valueOf(now));
    }

    /** 4 桁を超える番号は切らずに捨てる（切ると別の車の番号になる） */
    static String plateNo(String s) {
        String t = clip(s, 99);
        return t == null || t.length() > 4 ? null : t;
    }

    /** 列より長い答えで INSERT が落ちると、その行は永久に待読のまま聞き直され続ける。切って書く */
    static String clip(String s, int max) {
        if (s == null) return null;
        String t = s.strip();
        if (t.isEmpty()) return null;
        return t.length() <= max ? t : t.substring(0, max);
    }
}
