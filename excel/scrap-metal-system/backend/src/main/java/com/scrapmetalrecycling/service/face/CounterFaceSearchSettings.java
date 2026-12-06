package com.scrapmetalrecycling.service.face;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.Set;

/**
 * C（顔で客を探す・V217〔仮番〕）の開関。A（V216）と同じ単一行に別の列で持つ。
 *
 * <p>🔴 C 用の告示（「証明書の写真も照合に使う」を足した版）を貼った日時が無いと開けない（DB の CHECK も同じ）。
 * A の開関とは無関係（大王 2026-11-23: こっそり撮る A を収め、操作員が PC で始める「顔で探す頁」だけにした。
 * iPad が撮るのは操作員が PC で押した間だけ）。</p>
 */
@Component
public class CounterFaceSearchSettings {

    /** 顔を合わせられないまま止めるまでの秒数（大王 11-23「20 秒・以后可调」）の下限・上限・既定。DB の CHECK と同じ線 */
    public static final int ALIGN_MIN = 10, ALIGN_MAX = 60, ALIGN_DEFAULT = 20;

    /**
     * 受付 iPad の前面カメラがどの縁にあるか（大王 2026-11-24 草稿 Bxwm1jAH「照这版做」）。iPad の顔読み取り頁は取景の輪をこの側へ寄せる。
     * AUTO＝iPad の向きから判じる（判じられなければ真ん中）／LEFT・RIGHT＝その側／TOP＝真ん中。DB の CHECK と同じ 4 つ
     */
    public static final Set<String> CAMERA_SIDES = Set.of("AUTO", "LEFT", "RIGHT", "TOP");
    public static final String CAMERA_DEFAULT = "AUTO";

    /** checkEnabled は A の開関（もう何も撮らないが、古い画面が読むので残す） */
    public record Value(boolean searchEnabled, LocalDateTime searchNoticePostedAt, boolean checkEnabled, int lookupAlignSeconds,
                        String lookupCameraSide) {}

    private final JdbcTemplate jdbc;
    private final Clock clock;

    @Autowired
    public CounterFaceSearchSettings(JdbcTemplate jdbc) {
        this(jdbc, Clock.system(JstBusinessDate.ZONE));
    }

    CounterFaceSearchSettings(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    public Value read() {
        return jdbc.queryForObject(
                "SELECT search_enabled, search_notice_posted_at, enabled, lookup_align_seconds, lookup_camera_side FROM counter_face_settings WHERE id = 1",
                (rs, i) -> new Value(rs.getBoolean(1), rs.getObject(2, LocalDateTime.class), rs.getBoolean(3), rs.getInt(4), rs.getString(5)));
    }

    /** カメラの位置は今のまま（古い画面・古い試験の口） */
    public Value update(boolean enabled, boolean noticePosted, Integer lookupAlignSeconds, String actorLogin) {
        return update(enabled, noticePosted, lookupAlignSeconds, null, actorLogin);
    }

    /**
     * 開関と「C 用の告示を貼った」と、止めるまでの秒数・カメラの位置（どちらも null＝今のまま）。
     * 告示が無いまま開ける・秒数が範囲の外・カメラの位置が 4 つのどれでもない、は 400
     */
    public Value update(boolean enabled, boolean noticePosted, Integer lookupAlignSeconds, String lookupCameraSide, String actorLogin) {
        Value cur = read();
        LocalDateTime notice = noticePosted
                ? (cur.searchNoticePostedAt() != null ? cur.searchNoticePostedAt() : LocalDateTime.now(clock)) : null;
        if (enabled && notice == null) {
            throw new IllegalArgumentException("「顔で探す」用の告示を貼ってから有効にしてください");
        }
        int seconds = lookupAlignSeconds == null ? cur.lookupAlignSeconds() : lookupAlignSeconds;
        if (seconds < ALIGN_MIN || seconds > ALIGN_MAX) {
            throw new IllegalArgumentException("秒数は " + ALIGN_MIN + "〜" + ALIGN_MAX + " の間で指定してください");
        }
        String side = lookupCameraSide == null ? cur.lookupCameraSide() : lookupCameraSide;
        if (!CAMERA_SIDES.contains(side)) {
            throw new IllegalArgumentException("カメラの位置は AUTO・LEFT・RIGHT・TOP のどれかで指定してください");
        }
        jdbc.update("UPDATE counter_face_settings SET search_enabled = ?, search_notice_posted_at = ?, lookup_align_seconds = ?, "
                        + "lookup_camera_side = ?, updated_by = ?, updated_at = ? WHERE id = 1",
                enabled, notice == null ? null : Timestamp.valueOf(notice), seconds, side, actorLogin,
                Timestamp.valueOf(LocalDateTime.now(clock)));
        return read();
    }
}
