package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * 作業位（秤台・卸し場）に車が停まった 1 件を受け取る（V80）。
 *
 * <p>{@code JdbcTemplate} だけを使うのは V68 / V74 の前例に倣う —— BYTEA と
 * {@code ON CONFLICT} を素直に書けるほうが、この種の表では読みやすい。</p>
 *
 * <h2>この便でやること / やらないこと</h2>
 * <p><b>受け取って仕舞うところまで。</b> 画像を視覚モデルへ送って車種や車号を読むのは次の便。
 * だから受け取った行は {@code read_status='PENDING'} / {@code resolution='OPEN'} で置かれ、
 * 画面には「読み取りなし」として並ぶ。<b>それでも人は客を選べる</b> ——
 * 読み取りが止まっても運用が止まらないのは、この順で作ったから。</p>
 */
@Service
@Slf4j
public class YardVehicleEventService {

    /** 移行の CHECK と同じ。1 イベントにつき最大 3 枚 */
    static final int MAX_FRAMES = 3;
    /** 移行の VARCHAR と 1 対 1 */
    static final int EVENT_KEY_MAX = 36;
    static final int CAMERA_ID_MAX = 32;
    static final int ROI_RECT_MAX = 40;
    static final int MOTION_JSON_MAX = 2_000;

    /** 移行の CHECK と同じ */
    private static final Set<String> SOURCES = Set.of("AGENT", "MANUAL");
    private static final Set<String> ZONES = Set.of("WORK", "GATE");

    private final JdbcTemplate jdbc;
    private final YardAgentHeartbeatService heartbeats;

    public YardVehicleEventService(JdbcTemplate jdbc, YardAgentHeartbeatService heartbeats) {
        this.jdbc = jdbc;
        this.heartbeats = heartbeats;
    }

    /** 受け取った結果。{@code duplicate} なら画像は 1 バイトも書いていない */
    public record Ingested(long eventId, boolean duplicate) {}

    /** 1 枚ぶんの入力（原画とサムネの組） */
    public record FrameInput(int position, YardImagePayload image, YardImagePayload thumb,
                             Integer width, Integer height, Double sharpness) {}

    /**
     * イベントを 1 件仕舞う。
     *
     * <h2>冪等</h2>
     * <p>{@code event_key} はエージェントが作る UUID で、送信に失敗した便は
     * spool から<b>そのまま再送される</b>（電波が切れた・後端が再起動した）。
     * {@code ON CONFLICT DO NOTHING RETURNING id} が空を返したら既に在るということなので、
     * <b>画像を書かずに</b>既存の id を返す。
     *
     * <p>🔴 <b>ここで「上書き」にしてはいけない。</b> 同じ鍵の 2 回目は必ず 1 回目と同じ内容だが、
     * 上書きにすると<b>人が既に「この客」と決めた行が OPEN へ巻き戻る</b> ——
     * 再送は電波の都合で起きるので、事務員から見ると「さっき選んだのに戻っている」になる。</p>
     */
    @Transactional
    public Ingested ingest(String eventKey, String agentId, String cameraId, String zone,
                           LocalDateTime capturedAt, boolean lowLight, String motionJson,
                           String roiRect, String source, List<FrameInput> frames) {
        String key = requireKey(eventKey);
        List<FrameInput> checked = requireFrames(frames);
        // 掃除・期限（YardVehicleReadService）と同じ JST の時計で書く。素の now だと非 JST の JVM で受け取った直後が 9 時間前に見える
        LocalDateTime now = JstBusinessDate.now();

        Long eventId = jdbc.query(
                "INSERT INTO yard_vehicle_events "
                        + "(event_key, source, agent_id, camera_id, zone, captured_at, received_at, "
                        + " low_light, motion_json, roi_rect, read_status, resolution, created_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'OPEN', ?) "
                        + "ON CONFLICT (event_key) DO NOTHING "
                        + "RETURNING id",
                rs -> rs.next() ? rs.getLong(1) : null,
                key,
                normalizeSource(source),
                YardAgentHeartbeatService.clip(agentId, YardAgentHeartbeatService.AGENT_ID_MAX),
                YardAgentHeartbeatService.clip(cameraId, CAMERA_ID_MAX),
                normalizeZone(zone),
                capturedAt,
                now,
                lowLight,
                YardAgentHeartbeatService.clip(motionJson, MOTION_JSON_MAX),
                YardAgentHeartbeatService.clip(roiRect, ROI_RECT_MAX),
                now);

        if (eventId == null) {
            Long existing = jdbc.query(
                    "SELECT id FROM yard_vehicle_events WHERE event_key = ?",
                    rs -> rs.next() ? rs.getLong(1) : null, key);
            if (existing == null) {
                // ここへ来るのは「INSERT は衝突したのに行が引けない」＝ 同時実行の別便が
                // まだ commit していない場合だけ。捨てずにエージェントへ再送させる。
                throw new YardAgentException(HttpStatus.CONFLICT, "EVENT_KEY_RACE",
                        "同じ event_key の処理が進行中です。少し待って送り直してください");
            }
            log.debug("来場イベントの再送を受け取った（画像は書かない）: id={}", existing);
            return new Ingested(existing, true);
        }

        for (FrameInput frame : checked) {
            jdbc.update(
                    "INSERT INTO yard_vehicle_event_frames "
                            + "(event_id, position, mime, byte_size, sha256, image_bytes, "
                            + " thumb_mime, thumb_byte_size, thumb_bytes, width, height, sharpness, created_at) "
                            + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    eventId, frame.position(),
                    frame.image().mime(), frame.image().bytes().length, frame.image().sha256(),
                    frame.image().bytes(),
                    frame.thumb().mime(), frame.thumb().bytes().length, frame.thumb().bytes(),
                    frame.width(), frame.height(), frame.sharpness(), now);
        }

        // 同じカメラの前のイベントがまだ OPEN なら、そちらは「見送られた車」。
        // 置いておくと画面に古い車が居座り、事務員は今来ている車を探すことになる。
        int superseded = jdbc.update(
                "UPDATE yard_vehicle_events SET resolution = 'SUPERSEDED' "
                        + "WHERE camera_id = ? AND id <> ? AND resolution = 'OPEN'",
                YardAgentHeartbeatService.clip(cameraId, CAMERA_ID_MAX), eventId);
        if (superseded > 0) {
            log.debug("同じカメラの未決イベント {} 件を SUPERSEDED にした", superseded);
        }

        heartbeats.noteEvent(agentId, now);
        return new Ingested(eventId, false);
    }

    private String requireKey(String eventKey) {
        if (eventKey == null || eventKey.isBlank()) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "EVENT_KEY_REQUIRED",
                    "eventKey は必須です");
        }
        if (eventKey.length() > EVENT_KEY_MAX) {
            // 🔴 切ってはいけない —— 冪等キーを切ると、別のイベントが同じ鍵に化けて
            //    「2 台目の車が 1 台目の再送」として捨てられる。
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "EVENT_KEY_TOO_LONG",
                    "eventKey は " + EVENT_KEY_MAX + " 文字以内（UUID を想定）です");
        }
        return eventKey;
    }

    private List<FrameInput> requireFrames(List<FrameInput> frames) {
        if (frames == null || frames.isEmpty()) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "FRAMES_REQUIRED",
                    "frames は 1 枚以上必要です");
        }
        if (frames.size() > MAX_FRAMES) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "TOO_MANY_FRAMES",
                    "frames は " + MAX_FRAMES + " 枚までです");
        }
        List<Integer> positions = frames.stream().map(FrameInput::position).sorted().toList();
        if (positions.stream().distinct().count() != positions.size()) {
            // UNIQUE(event_id, position) に任せると 500 になる。ここで 400 にして
            // エージェントに「送り方が違う」と伝える（再送しても直らない類）。
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "DUPLICATE_FRAME_POSITION",
                    "frames の position が重複しています: " + positions);
        }
        for (int position : positions) {
            if (position < 1 || position > MAX_FRAMES) {
                throw new YardAgentException(HttpStatus.BAD_REQUEST, "BAD_FRAME_POSITION",
                        "frames の position は 1〜" + MAX_FRAMES + " です: " + position);
            }
        }
        return frames;
    }

    private String normalizeSource(String source) {
        if (source == null || source.isBlank()) return "AGENT";
        String upper = source.trim().toUpperCase(Locale.ROOT);
        if (!SOURCES.contains(upper)) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "UNKNOWN_SOURCE",
                    "source は AGENT か MANUAL です: " + source);
        }
        return upper;
    }

    /**
     * 知らない区画は断る。<b>心跳の zone と同じ判断</b>（設定の誤りは人が直すもの）だが、
     * こちらは COUNTER を含まない —— 窓口カメラは車のイベントを送らない。
     */
    private String normalizeZone(String zone) {
        if (zone == null || zone.isBlank()) return null;
        String upper = zone.trim().toUpperCase(Locale.ROOT);
        if (!ZONES.contains(upper)) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "UNKNOWN_ZONE",
                    "イベントの zone は WORK か GATE です: " + zone);
        }
        return upper;
    }
}
