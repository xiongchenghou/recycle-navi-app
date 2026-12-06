package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;

/**
 * 来場カメラの常駐エージェントの生存痕跡（V80）。
 *
 * <p>15 秒ごとに 1 行を上書きするだけ。行が増えないので保持期間の話が要らない。
 * V14 の {@code vba_channel_heartbeat} / V74 の {@code scanner_agent_heartbeat} と同じ作法だが、
 * あちらは<b>単一行</b>（{@code CHECK (id = 1)}）なのに対し、こちらは
 * <b>agent_id が主キー</b> —— 場内・門外・（将来）窓口で<b>同じ PC に複数の実例が同時に走る</b>。
 * 単一行にすると 3 つが互いを上書きし、画面には常に最後の 1 つしか出ない。</p>
 *
 * <h2>ここで長さを切る理由</h2>
 * <p>列幅を超えた文字列を PostgreSQL へ渡すと {@code 22001} で <b>500</b> になる。
 * エージェントが送ってくる {@code detail}（カメラの状態文）は機種依存で長さが読めないので、
 * <b>渡す前に切る</b>。心跳が 500 で落ちると画面が「オフライン」と言い出し、
 * 実際には元気なカメラを現場が見に行くことになる
 * （{@code CustomerIdScanJobService} が同じ理由で同じことをしている）。</p>
 */
@Service
@Slf4j
public class YardAgentHeartbeatService {

    /** 移行の VARCHAR と 1 対 1。片方だけ動かさない */
    static final int AGENT_ID_MAX = 64;
    static final int AGENT_VERSION_MAX = 32;
    static final int CAMERA_ID_MAX = 64;
    static final int CAMERA_MODEL_MAX = 64;
    static final int DETAIL_MAX = 200;
    static final int RECT_MAX = 64;

    /** 移行の CHECK と同じ 3 種。知らない値は ERROR へ倒す（*不明*は正常ではない） */
    private static final String STATUS_READY = "READY";
    private static final String STATUS_ERROR = "ERROR";
    private static final String STATUS_OFFLINE = "OFFLINE";

    /** 移行の CHECK と同じ。COUNTER は D-2（窓口の顔認証）で使う */
    private static final java.util.Set<String> ZONES =
            java.util.Set.of("WORK", "GATE", "COUNTER");

    private final JdbcTemplate jdbc;

    public YardAgentHeartbeatService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 心跳を受け取って 1 行を上書きする。
     *
     * @return 直近に記録した到達時刻（応答に載せてエージェントが時計のずれを見られるように）
     */
    public LocalDateTime beat(String agentId, String agentVersion, String cameraId, String zone,
                             String cameraStatus, String cameraModel, String detail,
                             String waitingRect, Double sharpnessRatio) {
        String id = requireAgentId(agentId);
        LocalDateTime now = LocalDateTime.now();

        jdbc.update(
                "INSERT INTO yard_agent_heartbeat "
                        + "(agent_id, agent_version, camera_id, zone, camera_status, camera_model, "
                        + " detail, waiting_rect, sharpness_ratio, last_seen_at, event_count, updated_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?) "
                        + "ON CONFLICT (agent_id) DO UPDATE SET "
                        + "agent_version = EXCLUDED.agent_version, camera_id = EXCLUDED.camera_id, "
                        + "zone = EXCLUDED.zone, camera_status = EXCLUDED.camera_status, "
                        + "camera_model = EXCLUDED.camera_model, detail = EXCLUDED.detail, "
                        + "waiting_rect = EXCLUDED.waiting_rect, "
                        + "sharpness_ratio = EXCLUDED.sharpness_ratio, "
                        + "last_seen_at = EXCLUDED.last_seen_at, updated_at = EXCLUDED.updated_at",
                id,
                clip(agentVersion, AGENT_VERSION_MAX),
                clip(cameraId, CAMERA_ID_MAX),
                normalizeZone(zone),
                normalizeStatus(cameraStatus),
                clip(cameraModel, CAMERA_MODEL_MAX),
                clip(detail, DETAIL_MAX),
                clip(waitingRect, RECT_MAX),
                sharpnessRatio,
                now, now);
        return now;
    }

    /** イベントを 1 件受け取ったときに呼ぶ。画面が「最後に何かを見たのはいつか」を出せる */
    public void noteEvent(String agentId, LocalDateTime at) {
        if (agentId == null || agentId.isBlank()) return;
        jdbc.update("UPDATE yard_agent_heartbeat SET last_event_at = ?, "
                        + "event_count = event_count + 1, updated_at = ? WHERE agent_id = ?",
                at, at, clip(agentId, AGENT_ID_MAX));
    }

    private String requireAgentId(String agentId) {
        if (agentId == null || agentId.isBlank()) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "AGENT_ID_REQUIRED",
                    "agentId は必須です");
        }
        if (agentId.length() > AGENT_ID_MAX) {
            // 切って通すと「別の実例」として新しい行が生え、画面に幽霊のカメラが並ぶ。
            // 名前は設定ファイルに書く固定値なので、長すぎるのは設定の誤りとして返す。
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "AGENT_ID_TOO_LONG",
                    "agentId は " + AGENT_ID_MAX + " 文字以内にしてください");
        }
        return agentId;
    }

    /**
     * 知らない区画は<b>断る</b>（{@code null} で通さない）。
     *
     * <p>{@code zone} は「作業位なのか門外なのか」で、画面の並べ方も保持期間も変わる。
     * 黙って NULL にすると、そのカメラの事件だけが**どの区画にも出ない**まま
     * 7 日後に消える。設定の打ち間違いは起動時に気づけるほうがよい。</p>
     */
    private String normalizeZone(String zone) {
        if (zone == null || zone.isBlank()) return null;
        String upper = zone.trim().toUpperCase(java.util.Locale.ROOT);
        if (!ZONES.contains(upper)) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "UNKNOWN_ZONE",
                    "zone は " + ZONES.stream().sorted().toList() + " のいずれかです: " + zone);
        }
        return upper;
    }

    /**
     * 知らないカメラ状態は {@code ERROR} へ倒す（{@code null} にしない）。
     *
     * <p>🔴 <b>ここは zone と逆に、断らずに倒す。</b> zone は設定の誤りで人が直すもの、
     * こちらは<b>現場のカメラが今どうなっているか</b>で、断ると心跳ごと落ちて
     * 「オフライン」に化ける —— 実際には繋がっているのに。
     * NULL で通すと画面は「状態不明」を正常と同じ灰色で出すので、
     * <b>おかしいときは赤にする</b>ほうが安全側。</p>
     */
    private String normalizeStatus(String cameraStatus) {
        if (cameraStatus == null || cameraStatus.isBlank()) return STATUS_ERROR;
        String upper = cameraStatus.trim().toUpperCase(java.util.Locale.ROOT);
        if (STATUS_READY.equals(upper) || STATUS_ERROR.equals(upper) || STATUS_OFFLINE.equals(upper)) {
            return upper;
        }
        log.warn("来場カメラの心跳に知らない状態が来た（ERROR として記録する）: {}", upper);
        return STATUS_ERROR;
    }

    static String clip(String value, int max) {
        if (value == null) return null;
        String trimmed = value.trim();
        if (trimmed.isEmpty()) return null;
        return trimmed.length() <= max ? trimmed : trimmed.substring(0, max);
    }
}
