package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.YardPlateCrop;
import com.scrapmetalrecycling.util.YardPlateReading;
import com.scrapmetalrecycling.util.YardSerialVote;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

/**
 * 来場カメラのイベント 1 件から、ナンバーを読んで {@code yard_vehicle_events} へ書き戻す。
 *
 * <h2>約束</h2>
 * <ul>
 *   <li><b>読めなかった物を、読めたことにしない。</b> 形の検査と採否は
 *       {@link YardPlateReading} が 1 箇所で持つ。2 枚の一連番号が割れたら採らない。</li>
 *   <li><b>原図は読み終えたら残さない。残すのはナンバーの小図だけ・7 日</b>
 *       （大王 2026-11-10 問答卡・2026-11-24 裁定 319 で 14 日→7 日）。切り抜けなければ画像は 1 枚も残さない。</li>
 *   <li><b>大図は存さない（裁定 319）。</b> 読まない原図は縮略図に置き換える —— 切なら受け取った直後、
 *       入なら読み損ねて {@value #KEEP_UNREAD_MINUTES} 分経った物。行は消さない（来車の並びの縮略図に使う）。</li>
 *   <li><b>ここから外へ例外を出さない。</b> 読み取りが止まっても、受け取りと開単は止まらない。</li>
 *   <li>ナンバーの文字をログへ書かない（車両番号は客を特定できる）。</li>
 * </ul>
 *
 * <p>既定は<b>切</b>（{@code app.yard.read.enabled=false}）。切のあいだは何も読まない
 * —— イベントは今までどおり {@code PENDING} のまま置かれ、画像は縮略図だけが残る。</p>
 *
 * <p>トランザクション注解は付けない。executor のラムダから入るので Spring のプロキシを通らず、
 * 付けても効かない。書き戻しは {@code read_status='PENDING'} の柵つきの単文なので、
 * 二重に走っても先に終わったほうが勝ち、後のほうは 0 行更新で何も触らない。</p>
 */
@Service
@Slf4j
public class YardVehicleReadService {

    /** 1 イベントで API を呼ぶ回数の上限。3 枚あっても 2 枚まで（費用）。 */
    static final int MAX_READS_PER_EVENT = 2;
    /** これより古い PENDING は読まずに閉じる。10 分前の車を今読んでも開単には間に合わない。 */
    static final int STALE_AFTER_MINUTES = 10;
    /** 受け取ってからこれだけ経っても PENDING なら、取りこぼしとして拾い直す。 */
    static final int RETRY_AFTER_SECONDS = 60;
    static final int SWEEP_BATCH = 5;
    /** ナンバーの小図・縮略図を残す日数（大王 2026-11-10・裁定 319 で 14→7）。 */
    static final int KEEP_PLATE_DAYS = 7;
    /**
     * 読まないまま残った原図（鍵なし・上限・時間切れ）を縮略図へ置き換えるまでの分（裁定 319）。
     * ⚠️ {@link #STALE_AFTER_MINUTES} より長くする —— 読む途中の原図を先に潰さないため。
     */
    static final int KEEP_UNREAD_MINUTES = 15;

    /**
     * 原図の列へ縮略図を写して原図を捨てる。行は残す。{@code image_bytes = thumb_bytes} になった行は
     * 「原図が無い」印（{@link #purge()} と読み取りの選別が同じ印を見る）。
     */
    private static final String DROP_ORIGINAL =
            "UPDATE yard_vehicle_event_frames SET image_bytes = thumb_bytes, mime = thumb_mime, "
                    + "byte_size = thumb_byte_size, sha256 = encode(sha256(thumb_bytes), 'hex'), "
                    + "width = NULL, height = NULL ";

    private static final int READ_ERROR_MAX = 300;
    private static final int READ_MODEL_MAX = 64;

    private final JdbcTemplate jdbc;
    private final YardPlateReader reader;
    private final Executor executor;
    private final YardArrivalHub arrivals;
    private final boolean enabled;
    private final int dailyCap;
    /** API を呼ばずに閉じるカメラ（費用の歯止め・役に立たない向きのカメラ）。既定は空＝全部読む。 */
    private final Set<String> skipCameras;

    /** いま列に載っている／走っているイベント。掃除が二重に投げないための場。再起動で空になる。 */
    private final Set<Long> inFlight = ConcurrentHashMap.newKeySet();

    public YardVehicleReadService(JdbcTemplate jdbc,
                                  YardPlateReader reader,
                                  @Qualifier("yardPlateReadExecutor") Executor executor,
                                  YardArrivalHub arrivals,
                                  @Value("${app.yard.read.enabled:false}") boolean enabled,
                                  @Value("${app.yard.read.daily-cap:1500}") int dailyCap,
                                  @Value("${app.yard.read.skip-cameras:}") String skipCameras) {
        this.jdbc = jdbc;
        this.reader = reader;
        this.executor = executor;
        this.arrivals = arrivals;
        this.enabled = enabled;
        this.dailyCap = dailyCap;
        this.skipCameras = parseCameras(skipCameras);
    }

    static Set<String> parseCameras(String csv) {
        if (csv == null || csv.isBlank()) return Set.of();
        return java.util.Arrays.stream(csv.split(","))
                .map(String::trim).filter(c -> !c.isEmpty())
                .collect(java.util.stream.Collectors.toUnmodifiableSet());
    }

    public boolean isEnabled() {
        return enabled;
    }

    /**
     * 受け取りが<b>コミットした後</b>に呼ぶ（コミット前だと、まだ見えない行を読みに行く）。
     * 列へ載せるだけで、すぐ戻る。
     */
    public void submit(long eventId) {
        if (!enabled) {
            dropOriginals(eventId);
            return;
        }
        // ⚠️ 場へ載せるのは execute の前（IdDocumentOcrService と同じ理由）
        if (!inFlight.add(eventId)) return;
        try {
            executor.execute(() -> {
                try {
                    run(eventId);
                } finally {
                    inFlight.remove(eventId);
                }
            });
        } catch (RejectedExecutionException e) {
            inFlight.remove(eventId);
            // PENDING のまま残す。掃除が拾い直し、間に合わなければ読まずに閉じる
            log.warn("yard plate read queue is full eventId={}", eventId);
        }
    }

    /** 切のあいだ受け取った原図は、読まないので残さない（裁定 319）。外へ例外を出さない。 */
    private void dropOriginals(long eventId) {
        try {
            jdbc.update(DROP_ORIGINAL + "WHERE event_id = ? AND image_bytes <> thumb_bytes", eventId);
        } catch (RuntimeException e) {
            // 残っても purge が KEEP_UNREAD_MINUTES 後に置き換える
            log.warn("yard original image drop failed eventId={} type={}", eventId, e.getClass().getSimpleName());
        }
    }

    /** 1 イベントぶん読む。外へ例外を出さない。 */
    void run(long eventId) {
        try {
            readOne(eventId);
        } catch (RuntimeException e) {
            // 例外の本文は残さない（SQL の引数や応答の断片にナンバーが混ざりうる）
            log.error("yard plate read crashed eventId={} type={}", eventId, e.getClass().getSimpleName());
            try {
                close(eventId, "FAILED", "読み取りの途中で失敗しました");
            } catch (RuntimeException ignored) {
                // DB ごと落ちている。PENDING のまま残り、掃除が閉じる
            }
        }
    }

    private void readOne(long eventId) {
        String[] row = jdbc.query(
                "SELECT read_status, camera_id FROM yard_vehicle_events WHERE id = ?",
                rs -> rs.next() ? new String[]{rs.getString(1), rs.getString(2)} : null, eventId);
        if (row == null || !"PENDING".equals(row[0])) return;

        if (row[1] != null && skipCameras.contains(row[1])) {
            close(eventId, "SKIPPED", "このカメラは読み取りの対象外です");
            // 外へ送らない原図は 24 時間の掃除を待たず、ここで捨てる
            jdbc.update("DELETE FROM yard_vehicle_event_frames WHERE event_id = ?", eventId);
            return;
        }

        if (!reader.isConfigured()) {
            close(eventId, "SKIPPED", "読み取りの鍵が未設定です");
            return;
        }
        if (readsToday() >= dailyCap) {
            log.warn("yard plate read daily cap reached cap={}", dailyCap);
            close(eventId, "SKIPPED", "本日の読み取り上限に達しました");
            return;
        }

        // ⚠️ SELECT * を書かない（V80）。読むのは原図だけ・鮮明な順に 2 枚まで。
        // 縮略図に置き換えた行（image_bytes = thumb_bytes）は送らない —— 小さすぎて読みが当てにならない
        List<Frame> frames = jdbc.query(
                "SELECT id, mime, image_bytes FROM yard_vehicle_event_frames "
                        + "WHERE event_id = ? AND image_bytes <> thumb_bytes "
                        + "ORDER BY sharpness DESC NULLS LAST, position LIMIT ?",
                (rs, i) -> new Frame(rs.getLong(1), rs.getString(2), rs.getBytes(3)),
                eventId, MAX_READS_PER_EVENT);
        if (frames.isEmpty()) {
            Integer any = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM yard_vehicle_event_frames WHERE event_id = ?", Integer.class, eventId);
            if (any != null && any > 0) {
                close(eventId, "SKIPPED", "原図が残っていません");
            } else {
                close(eventId, "FAILED", "画像がありません");
            }
            return;
        }

        YardPlateReading merged = null;
        Frame cropFrame = null;
        YardPlateReader.RawPlate cropRaw = null;
        boolean answered = false;
        boolean plateSeen = false;
        boolean conflict = false;
        String vehicleType = null;
        String partial = null;
        // モデルは事象の頭で 1 回だけ取る。2 枚目も同じモデルで読み、read_model にもそれを書く（Codex P2・#1926）
        String model = reader.modelId();
        for (Frame frame : frames) {
            Optional<YardPlateReader.RawPlate> answer = reader.read(frame.bytes(), frame.mime(), model);
            if (answer.isEmpty()) continue;   // この 1 枚は応答なし。次の 1 枚を試す
            answered = true;
            YardPlateReader.RawPlate raw = answer.get();
            vehicleType = pickVehicleType(vehicleType, raw.vehicleType());
            boolean saysNone = "none".equals(raw.plateVisibility());
            if (!saysNone) plateSeen = true;
            YardPlateReading reading = YardPlateReading.of(
                    raw.region(), raw.classNo(), raw.kana(), raw.serial());
            if (partial == null) partial = YardSerialVote.partial(raw.serial());
            boolean hadSerial = merged != null && merged.level() != YardPlateReading.Level.NONE;
            boolean hasSerial = reading.level() != YardPlateReading.Level.NONE;
            if (hasSerial && cropFrame == null) {
                cropFrame = frame;
                cropRaw = raw;
            }
            merged = YardPlateReading.merge(merged, reading);
            if (hadSerial && hasSerial && merged.level() == YardPlateReading.Level.NONE) {
                conflict = true;   // 2 枚で一連番号が割れた。どちらも採らない
                break;
            }
            if (merged.level() == YardPlateReading.Level.FULL) break;
            if (saysNone) break;   // ナンバーが写っていない。同じ車の次の 1 枚を読んでも同じ
        }
        if (!answered) {
            close(eventId, "FAILED", "読み取りの応答がありませんでした");
            // 外へ送った原図は、応答が無くても残さない（FAILED は読み直さない＝置いておく理由が無い）
            jdbc.update("DELETE FROM yard_vehicle_event_frames WHERE event_id = ?", eventId);
            return;
        }

        String visibility = switch (merged.level()) {
            case FULL -> "clear";
            case SERIAL_ONLY -> "partial";
            case NONE -> plateSeen ? "partial" : "none";
        };
        // 欠けた読み（?379）は番号にはしないが、同じ車の別の写りの裏づけになる。読めた番号が在れば要らない
        String observation = merged.serial() == null && !conflict ? YardSerialVote.toObservation(partial) : null;
        int updated = jdbc.update(
                "UPDATE yard_vehicle_events SET read_status = 'DONE', observation_json = ?, "
                        + "plate_no_guess = ?, plate_region_guess = ?, plate_class_guess = ?, "
                        + "plate_kana_guess = ?, plate_visibility = ?, read_error = ?, "
                        + "read_at = ?, read_model = ?, vehicle_type = ? "
                        + "WHERE id = ? AND read_status = 'PENDING'",
                observation, merged.serial(), merged.region(), merged.classNo(), merged.kana(), visibility,
                conflict ? "2 枚の読みが食い違ったため採用しませんでした" : null,
                JstBusinessDate.now(), clip(model, READ_MODEL_MAX), vehicleType, eventId);
        if (updated == 0) return;   // 別の実行が先に書いた。画像もそちらが片付ける

        keepOnlyPlateCrop(eventId, merged, cropFrame, cropRaw);
        // 開単の画面へ「来車が増えた」を知らせる。小図まで書き終えてから（先に起こすと小図の無い並びを持ち帰る）
        if (merged.serial() != null) arrivals.bump();
        log.info("yard plate read done eventId={} level={} frames={}",
                eventId, merged.level(), frames.size());
    }

    /**
     * 読み終えた原図を捨て、ナンバーの小図だけを残す。
     *
     * <p>小図は<b>元の行の原図列とサムネ列の両方</b>へ置く（V80 は原図列が NOT NULL。
     * 移行を足さずに「原図は残っていない」を満たす）。切り抜けなければ行ごと消す。</p>
     */
    private void keepOnlyPlateCrop(long eventId, YardPlateReading merged, Frame cropFrame,
                                   YardPlateReader.RawPlate cropRaw) {
        Optional<byte[]> crop = Optional.empty();
        if (merged.level() != YardPlateReading.Level.NONE && cropFrame != null && cropRaw != null) {
            crop = YardPlateCrop.crop(cropFrame.bytes(), cropRaw.boxLeft(), cropRaw.boxTop(),
                    cropRaw.boxRight(), cropRaw.boxBottom());
        }
        if (crop.isEmpty()) {
            jdbc.update("DELETE FROM yard_vehicle_event_frames WHERE event_id = ?", eventId);
            return;
        }
        byte[] bytes = crop.get();
        jdbc.update(
                "UPDATE yard_vehicle_event_frames SET mime = 'image/jpeg', byte_size = ?, sha256 = ?, "
                        + "image_bytes = ?, thumb_mime = 'image/jpeg', thumb_byte_size = ?, thumb_bytes = ?, "
                        + "width = NULL, height = NULL, sharpness = NULL WHERE id = ?",
                bytes.length, YardImagePayload.sha256Hex(bytes), bytes, bytes.length, bytes,
                cropFrame.id());
        jdbc.update("DELETE FROM yard_vehicle_event_frames WHERE event_id = ? AND id <> ?",
                eventId, cropFrame.id());
    }

    /** きょう（JST）API を呼んだイベントの数（費用の歯止め）。既定時間帯に頼らない（YardVehicleReadServiceTimeZoneTest）。 */
    int readsToday() {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM yard_vehicle_events "
                        + "WHERE read_at >= ? AND read_status IN ('DONE', 'FAILED')",
                Integer.class, JstBusinessDate.today().atStartOfDay());
        return n == null ? 0 : n;
    }

    private void close(long eventId, String status, String reason) {
        jdbc.update(
                "UPDATE yard_vehicle_events SET read_status = ?, read_error = ?, read_at = ? "
                        + "WHERE id = ? AND read_status = 'PENDING'",
                status, clip(reason, READ_ERROR_MAX), JstBusinessDate.now(), eventId);
    }

    // ───────────────────── 掃除 ─────────────────────

    /** 取りこぼした PENDING を拾い直し、間に合わない物は読まずに閉じる。 */
    @Scheduled(fixedDelay = 60_000, initialDelay = 45_000)
    public void sweepStalled() {
        if (!enabled) return;
        try {
            recoverStalled();
        } catch (RuntimeException e) {
            log.warn("yard plate read sweep failed type={}", e.getClass().getSimpleName());
        }
    }

    void recoverStalled() {
        LocalDateTime now = JstBusinessDate.now();
        int closed = jdbc.update(
                "UPDATE yard_vehicle_events SET read_status = 'SKIPPED', "
                        + "read_error = '読み取る前に時間が経ちました', read_at = ? "
                        + "WHERE read_status = 'PENDING' AND received_at < ?",
                now, now.minusMinutes(STALE_AFTER_MINUTES));
        if (closed > 0) log.warn("yard plate read closed {} stale events unread", closed);

        List<Long> ids = jdbc.queryForList(
                "SELECT id FROM yard_vehicle_events WHERE read_status = 'PENDING' "
                        + "AND received_at < ? ORDER BY id DESC LIMIT ?",
                Long.class, now.minusSeconds(RETRY_AFTER_SECONDS), SWEEP_BATCH);
        for (Long id : ids) {
            if (id == null || inFlight.contains(id)) continue;
            log.warn("yard plate read resubmitting a stalled event eventId={}", id);
            submit(id);
        }
    }

    /**
     * 残す期限を過ぎた画像を消す。
     *
     * <p>⚠️ 読み取りの開関（{@code enabled}）で止めない。切った後も、それまでに残した小図は
     * 7 日で消える約束（裁定 255・319）。読む・送るのは切で止まるが、消すのは止めない。</p>
     *
     * <p>読まない原図は 10 分ごとに縮略図へ置き換える（裁定 319「大図不存」）。配布前から残っている原図も
     * 配布後最初の掃除で置き換わる。</p>
     */
    @Scheduled(fixedDelay = 600_000, initialDelay = 120_000)
    public void purgeExpired() {
        try {
            purge();
        } catch (RuntimeException e) {
            log.warn("yard plate image purge failed type={}", e.getClass().getSimpleName());
        }
    }

    void purge() {
        LocalDateTime now = JstBusinessDate.now();
        int old = jdbc.update(
                "DELETE FROM yard_vehicle_event_frames WHERE created_at < ?",
                now.minusDays(KEEP_PLATE_DAYS));
        // 小図・縮略図に差し替えた行は原図列とサムネ列が同じ中身。違う行＝原図がまだ残っている
        int unread = jdbc.update(
                DROP_ORIGINAL + "WHERE created_at < ? AND image_bytes <> thumb_bytes",
                now.minusMinutes(KEEP_UNREAD_MINUTES));
        if (old + unread > 0) {
            log.info("yard plate image purge removed expired={} droppedOriginals={}", old, unread);
        }
    }

    /**
     * 2 枚の答えから車両の種類を 1 つ。知っている語だけを残す（モデルの自由な語を DB へ入れない）。
     * 車両の種類はどれも {@code none} に勝つ —— 1 枚でも車両が写っていれば「何も居ない」ではない。
     */
    static String pickVehicleType(String current, String answered) {
        String t = answered == null ? null : answered.trim().toLowerCase(java.util.Locale.ROOT);
        if (t == null || !(com.scrapmetalrecycling.util.YardScaleRules.VEHICLE_TYPES.contains(t) || "none".equals(t))) {
            return current;
        }
        if (current == null || "none".equals(current)) return t;
        return current;
    }

    private static String clip(String value, int max) {
        if (value == null) return null;
        return value.length() <= max ? value : value.substring(0, max);
    }

    private record Frame(long id, String mime, byte[] bytes) {}
}
