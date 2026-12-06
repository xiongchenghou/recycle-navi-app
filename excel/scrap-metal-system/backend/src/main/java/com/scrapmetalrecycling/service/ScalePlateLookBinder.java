package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.LocalDateTime;

/**
 * 「看车牌」・F8 で読んだナンバーを、撮った時刻に大秤の上にいた 1 回の計量へ結ぶ
 * （大王 2026-12-05 問答卡「读出就自动绑（推荐）」・原話「读出多少算多少，都在那条大秤记录上一起绑定上就行」）。
 *
 * <ul>
 *   <li>結ぶ先＝撮った時刻を含む trip（撮る前に始まった一番新しい trip。種類は問わない＝新しい車がまだ安定していなくても前の車へ戻らない）（{@code trip_started_at} が同じ大秤の読数）の STABLE ≥{@value ScalePlateSnapshotService#HEAVY_KG}kg 全部。
 *       trip の最後の安定が撮った時刻より {@link #GRACE_SECONDS} 秒以上前に終わっていれば、もう降りた車なので結ばない</li>
 *   <li>書くのはカメラが実際に読んだ要素だけ（過去の伝票で補った地名・かなは書かない）。1 組でも読めれば書く</li>
 *   <li>上書きの決まり: 来場の自動読み（YARD）は SOLID だけ残し、それ以外は看车牌で上書き。
 *       看车牌どうしは要素の多いほう、同数なら後に撮ったほう</li>
 * </ul>
 * 失敗しても営業も読み取りも止めない（呼ぶ側が例外を飲む）。番号・地名はログに書かない。
 */
@Service
public class ScalePlateLookBinder {

    /** trip の最後の安定が終わってから、まだ同じ車と見なす秒数 */
    static final int GRACE_SECONDS = 30;
    /** trip を探す範囲（索引を効かせるため。1 回の計量はこれより短い） */
    static final int LOOK_BACK_HOURS = 6;

    /** 結ぶナンバー。state は SOLID／WEAK／AMBIGUOUS、source は F8／PREFETCH */
    public record Plate(String state, String plateNo, String region, String classNo, String kana, boolean full,
                        Integer cameras, String source, LocalDateTime takenAt) {
        public boolean empty() {
            return plateNo == null && region == null && classNo == null && kana == null;
        }
    }

    private static final String COUNT_NEW = "((EXCLUDED.plate_no IS NOT NULL)::int + (EXCLUDED.plate_region IS NOT NULL)::int"
            + " + (EXCLUDED.plate_class IS NOT NULL)::int + (EXCLUDED.plate_kana IS NOT NULL)::int)";
    private static final String COUNT_OLD = "((scale_history_plates.plate_no IS NOT NULL)::int + (scale_history_plates.plate_region IS NOT NULL)::int"
            + " + (scale_history_plates.plate_class IS NOT NULL)::int + (scale_history_plates.plate_kana IS NOT NULL)::int)";

    private static final String SET_ALL = """
            state = EXCLUDED.state, plate_no = EXCLUDED.plate_no, plate_region = EXCLUDED.plate_region,
            plate_class = EXCLUDED.plate_class, plate_kana = EXCLUDED.plate_kana, full_read = EXCLUDED.full_read,
            cameras = EXCLUDED.cameras, vehicle_type = NULL, yard_event_id = NULL, checked_at = EXCLUDED.checked_at,
            source = EXCLUDED.source, look_taken_at = EXCLUDED.look_taken_at
            """;

    private final JdbcTemplate jdbc;

    public ScalePlateLookBinder(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** @return 書いた（上書きした）読数の件数 */
    public int bind(Plate p, LocalDateTime now) {
        if (p == null || p.empty() || p.takenAt() == null) return 0;
        Timestamp taken = Timestamp.valueOf(p.takenAt());
        return jdbc.update("""
                WITH latest AS (
                    -- 撮った時刻の計量は、種類を問わず撮る前に始まった一番新しい trip。新しい車がまだ安定していなくても前の車へ戻らない（Codex #1933）
                    SELECT COALESCE(trip_started_at, started_at) AS k
                      FROM scale_history_events
                     WHERE source = 'truck' AND started_at >= ? AND COALESCE(trip_started_at, started_at) <= ?
                     ORDER BY 1 DESC
                     LIMIT 1
                ), t AS (
                    SELECT l.k, MAX(COALESCE(e.ended_at, ?)) AS last_end
                      FROM latest l
                      JOIN scale_history_events e
                        ON e.source = 'truck' AND e.kind = 'STABLE' AND e.value >= ? AND e.started_at >= ?
                       AND COALESCE(e.trip_started_at, e.started_at) = l.k
                     GROUP BY l.k
                )
                INSERT INTO scale_history_plates (event_id, state, plate_no, plate_region, plate_class, plate_kana,
                                                  full_read, cameras, checked_at, attempts, source, look_taken_at)
                SELECT e.id, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?
                  FROM scale_history_events e
                  JOIN t ON COALESCE(e.trip_started_at, e.started_at) = t.k
                 WHERE e.source = 'truck' AND e.kind = 'STABLE' AND e.value >= ? AND e.started_at >= ?
                   AND t.last_end >= ?
                ON CONFLICT (event_id) DO UPDATE SET
                """ + SET_ALL + """
                WHERE (scale_history_plates.source = 'YARD' AND scale_history_plates.state <> 'SOLID')
                   OR (scale_history_plates.source <> 'YARD' AND (""" + COUNT_NEW + " > " + COUNT_OLD
                + " OR (" + COUNT_NEW + " = " + COUNT_OLD
                + " AND EXCLUDED.look_taken_at >= scale_history_plates.look_taken_at)))",
                Timestamp.valueOf(p.takenAt().minusHours(LOOK_BACK_HOURS)), taken,
                Timestamp.valueOf(now), ScalePlateSnapshotService.HEAVY_KG,
                Timestamp.valueOf(p.takenAt().minusHours(LOOK_BACK_HOURS)),
                p.state(), ScalePlateSnapshotService.plateNo(p.plateNo()), ScalePlateSnapshotService.clip(p.region(), 20),
                ScalePlateSnapshotService.clip(p.classNo(), 4), ScalePlateSnapshotService.clip(p.kana(), 2), p.full(),
                p.cameras() == null ? null : p.cameras().shortValue(), Timestamp.valueOf(now), p.source(), taken,
                ScalePlateSnapshotService.HEAVY_KG, Timestamp.valueOf(p.takenAt().minusHours(LOOK_BACK_HOURS)),
                Timestamp.valueOf(p.takenAt().minusSeconds(GRACE_SECONDS)));
    }

    /**
     * 看车牌の後に同じ車がもう一度止まった（同じ trip の新しい STABLE）。兄弟の読数に看车牌の答えがあれば写す。
     * 写すのはこの読数がまだ行を持たないか待読（UNREAD）のときだけ —— {@link ScalePlateSnapshotService#write} と同じ線
     * @return 写したか
     */
    public boolean copyFromSibling(long eventId, LocalDateTime now) {
        return jdbc.update("""
                INSERT INTO scale_history_plates (event_id, state, plate_no, plate_region, plate_class, plate_kana,
                                                  full_read, cameras, checked_at, attempts, source, look_taken_at)
                SELECT me.id, p.state, p.plate_no, p.plate_region, p.plate_class, p.plate_kana,
                       p.full_read, p.cameras, ?, 1, p.source, p.look_taken_at
                  FROM scale_history_events me
                  JOIN scale_history_events sib
                    ON sib.source = me.source AND sib.kind = 'STABLE' AND sib.id <> me.id
                   AND COALESCE(sib.trip_started_at, sib.started_at) = COALESCE(me.trip_started_at, me.started_at)
                  JOIN scale_history_plates p ON p.event_id = sib.id AND p.source <> 'YARD'
                 WHERE me.id = ?
                 ORDER BY ((p.plate_no IS NOT NULL)::int + (p.plate_region IS NOT NULL)::int
                           + (p.plate_class IS NOT NULL)::int + (p.plate_kana IS NOT NULL)::int) DESC,
                          p.look_taken_at DESC
                 LIMIT 1
                ON CONFLICT (event_id) DO UPDATE SET
                """ + SET_ALL + """
                WHERE scale_history_plates.state = 'UNREAD'
                """, Timestamp.valueOf(now), eventId) > 0;
    }
}
