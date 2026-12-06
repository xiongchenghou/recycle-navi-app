package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Locale;
import java.util.Set;

/**
 * 待機エリア（門外を含む）の広角 1 枚を受け取る（V80）。
 *
 * <p>作業位のイベントと形は同じだが、<b>頻度と費用の性質が違う</b>。あちらは
 * 「車が 1 台停まった」＝ 1 日数十件だが、こちらは<b>景色が変わるたび</b>で、
 * 雲の影・風で揺れる草・自社のフォークリフトでも動く。だから
 * <b>日次の上限</b>を後端が持ち、超えたら断る。</p>
 *
 * <h2>なぜ上限を後端に置くか</h2>
 * <p>エージェント側にも上限はあるが、あれは<b>設定ファイルで書き換えられる</b>し、
 * 実例が 2 つ走れば 2 倍になる。費用が出るのは後端が視覚モデルを呼ぶときなので、
 * <b>金が出る側で止める</b>。断り方は 429 —— 内容は正しいので、
 * エージェントは spool から捨てずに「今日はもう送らない」と解釈する。</p>
 *
 * <h2>残す期限（裁定 319「只留小图 7 天，大图不存」）</h2>
 * <p>作業位の写真（{@link YardVehicleReadService#purge()}）と同じ約束: 原図は
 * {@link YardVehicleReadService#KEEP_UNREAD_MINUTES} 分で縮略図へ置き換え、行は
 * {@link YardVehicleReadService#KEEP_PLATE_DAYS} 日で消す。数字はあちらの 1 か所から取る
 * （片方だけ延びる事故を避ける）。2026-11-24 時点で本番の行は 0（この端点へ送る代理が無い）が、
 * 送り始めた日に原図が無期限に溜まらないように先に置く。</p>
 */
@Service
@Slf4j
public class YardWaitingSnapshotService {

    static final int SNAPSHOT_KEY_MAX = 36;
    static final int CAMERA_ID_MAX = 32;
    static final int WAITING_RECT_MAX = 40;

    private static final Set<String> ZONES = Set.of("WAITING", "GATE");
    private static final Set<String> TRIGGERS = Set.of("ENTER", "CHANGE", "ROLLCALL", "MANUAL");

    private final JdbcTemplate jdbc;
    private final YardAgentHeartbeatService heartbeats;
    private final int dailyCap;
    private final int gateDailyCap;

    public YardWaitingSnapshotService(
            JdbcTemplate jdbc,
            YardAgentHeartbeatService heartbeats,
            @Value("${app.yard.list.daily-cap:150}") int dailyCap,
            @Value("${app.yard.list.daily-cap.gate:60}") int gateDailyCap) {
        this.jdbc = jdbc;
        this.heartbeats = heartbeats;
        this.dailyCap = dailyCap;
        this.gateDailyCap = gateDailyCap;
    }

    /**
     * @param capReached この受け取りで上限に達したか。心跳の応答にも載せて、
     *                   エージェントが<b>次の 1 枚を撮る前に</b>止まれるようにする
     */
    public record Ingested(long snapshotId, boolean duplicate, boolean capReached) {}

    @Transactional
    public Ingested ingest(String snapshotKey, String agentId, String cameraId, String zone,
                           LocalDateTime capturedAt, String triggerKind, String waitingRect,
                           Integer changedBlocks, boolean motionBlur,
                           YardImagePayload image, YardImagePayload thumb,
                           Integer width, Integer height) {
        String key = requireKey(snapshotKey);
        String normalizedZone = requireZone(zone);
        String camera = YardAgentHeartbeatService.clip(cameraId, CAMERA_ID_MAX);
        LocalDateTime now = LocalDateTime.now();

        int cap = "GATE".equals(normalizedZone) ? gateDailyCap : dailyCap;
        int today = countToday(camera, now.toLocalDate());
        if (today >= cap) {
            // 🔴 ここは 400 ではない。エージェントが spool から捨ててよい類ではなく、
            //    「今日はもう受け取らない」＝ 明日また撮ればよい。
            throw new YardAgentException(HttpStatus.TOO_MANY_REQUESTS, "WAITING_DAILY_CAP",
                    "待機スナップは 1 日 " + cap + " 枚までです（今日 " + today + " 枚）");
        }

        Long id = jdbc.query(
                "INSERT INTO yard_waiting_snapshots "
                        + "(snapshot_key, agent_id, camera_id, zone, captured_at, received_at, "
                        + " trigger_kind, waiting_rect, changed_blocks, motion_blur, read_status, "
                        + " mime, byte_size, sha256, image_bytes, "
                        + " thumb_mime, thumb_byte_size, thumb_bytes, width, height, created_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                        + "ON CONFLICT (snapshot_key) DO NOTHING "
                        + "RETURNING id",
                rs -> rs.next() ? rs.getLong(1) : null,
                key,
                YardAgentHeartbeatService.clip(agentId, YardAgentHeartbeatService.AGENT_ID_MAX),
                camera,
                normalizedZone,
                capturedAt,
                now,
                requireTrigger(triggerKind),
                YardAgentHeartbeatService.clip(waitingRect, WAITING_RECT_MAX),
                changedBlocks,
                motionBlur,
                image.mime(), image.bytes().length, image.sha256(), image.bytes(),
                thumb.mime(), thumb.bytes().length, thumb.bytes(),
                width, height, now);

        if (id == null) {
            Long existing = jdbc.query(
                    "SELECT id FROM yard_waiting_snapshots WHERE snapshot_key = ?",
                    rs -> rs.next() ? rs.getLong(1) : null, key);
            if (existing == null) {
                throw new YardAgentException(HttpStatus.CONFLICT, "SNAPSHOT_KEY_RACE",
                        "同じ snapshot_key の処理が進行中です。少し待って送り直してください");
            }
            // 再送は上限を消費しない（同じ 1 枚をもう一度受け取っただけ）
            return new Ingested(existing, true, today + 1 >= cap);
        }

        heartbeats.noteEvent(agentId, now);
        return new Ingested(id, false, today + 1 >= cap);
    }

    /**
     * そのカメラが今日すでに何枚送ってきたか。
     *
     * <p>日付は {@code received_at}（後端が受け取った時刻）で数える。
     * {@code captured_at} はエージェントの時計なので、そちらがずれていると
     * <b>上限が翌日ぶんへ滑る</b> —— 費用を守る門は、費用が出る側の時計で数える。</p>
     */
    int countToday(String cameraId, LocalDate day) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM yard_waiting_snapshots "
                        + "WHERE camera_id = ? AND received_at >= ? AND received_at < ?",
                Integer.class, cameraId, day.atStartOfDay(), day.plusDays(1).atStartOfDay());
        return count == null ? 0 : count;
    }

    /** 期限切れの画像を片付ける。読み取りの開関とは無関係に毎回走る。外へ例外を出さない。 */
    @Scheduled(fixedDelay = 600_000, initialDelay = 150_000)
    public void purgeExpired() {
        try {
            purge();
        } catch (RuntimeException e) {
            log.warn("yard waiting snapshot purge failed type={}", e.getClass().getSimpleName());
        }
    }

    void purge() {
        LocalDateTime now = JstBusinessDate.now();
        int old = jdbc.update(
                "DELETE FROM yard_waiting_snapshots WHERE created_at < ?",
                now.minusDays(YardVehicleReadService.KEEP_PLATE_DAYS));
        // image_bytes = thumb_bytes ＝原図はもう無い（作業位の写真と同じ印）
        int dropped = jdbc.update(
                "UPDATE yard_waiting_snapshots SET image_bytes = thumb_bytes, mime = thumb_mime, "
                        + "byte_size = thumb_byte_size, sha256 = encode(sha256(thumb_bytes), 'hex'), "
                        + "width = NULL, height = NULL "
                        + "WHERE created_at < ? AND image_bytes <> thumb_bytes",
                now.minusMinutes(YardVehicleReadService.KEEP_UNREAD_MINUTES));
        if (old + dropped > 0) {
            log.info("yard waiting snapshot purge removed expired={} droppedOriginals={}", old, dropped);
        }
    }

    private String requireKey(String snapshotKey) {
        if (snapshotKey == null || snapshotKey.isBlank()) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "SNAPSHOT_KEY_REQUIRED",
                    "snapshotKey は必須です");
        }
        if (snapshotKey.length() > SNAPSHOT_KEY_MAX) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "SNAPSHOT_KEY_TOO_LONG",
                    "snapshotKey は " + SNAPSHOT_KEY_MAX + " 文字以内（UUID を想定）です");
        }
        return snapshotKey;
    }

    /** 待機スナップの区画は必須（保持期間も上限も区画で変わる） */
    private String requireZone(String zone) {
        String upper = zone == null ? "" : zone.trim().toUpperCase(Locale.ROOT);
        if (!ZONES.contains(upper)) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "UNKNOWN_ZONE",
                    "待機スナップの zone は WAITING か GATE です: " + zone);
        }
        return upper;
    }

    private String requireTrigger(String triggerKind) {
        String upper = triggerKind == null ? "" : triggerKind.trim().toUpperCase(Locale.ROOT);
        if (!TRIGGERS.contains(upper)) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "UNKNOWN_TRIGGER",
                    "triggerKind は " + TRIGGERS.stream().sorted().toList() + " のいずれかです: " + triggerKind);
        }
        return upper;
    }
}
