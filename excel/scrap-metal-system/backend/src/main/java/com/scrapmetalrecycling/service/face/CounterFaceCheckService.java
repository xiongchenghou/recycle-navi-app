package com.scrapmetalrecycling.service.face;

import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 受付 iPad 前面カメラの顔照合（V216・大王 2026-11-13 隠形版 v5・D 稿 B8v9eEGsPB6ywo4DZoDmjF）。
 *
 * <p>iPad の画面は何も変えない。結果は PC の「写真を見て・同じ方です」の横に出すだけで、
 * <b>人を自動で替えない</b>（不一致なら同じ車号の候補から一番似ている方を<b>推薦</b>するだけ）。</p>
 *
 * <ul>
 *   <li>今回の写真（probe）は<b>DB に置かない</b>。PC に見せるためメモリに {@link #PROBE_TTL} だけ持つ</li>
 *   <li>保存するのは署名時の顔 1 人 1 枚。最後に見えてから 1 年で消す（{@link #purge}）。
 *       署名の時点で人が決まっていなければ（先签后认）メモリで預かり、PC が決めた時点で保存する</li>
 *   <li>上書きは「まだ顔が無い」か「この受付の照合が一致だった」ときだけ —— 別人の顔で上書きしない</li>
 *   <li>停止の申し出（opt-out）がある方は撮らない・比べない・保存しない</li>
 *   <li>🔴 ログに画像・類似度・顧客 id を書かない</li>
 * </ul>
 */
@Slf4j
@Service
public class CounterFaceCheckService {

    /** これ以上なら「一致」 */
    public static final double MATCH_AT = 90.0;
    /** 不一致のとき、候補をこれ以上で推薦する */
    public static final double SUGGEST_AT = 90.0;
    /** 同じ車号の候補を何人まで比べるか（1 人 ¥0.2） */
    public static final int MAX_CANDIDATES = 6;
    /** 1 枚の上限（iPad は 480px 前後の JPEG を送る） */
    public static final int MAX_BYTES = 600_000;
    static final Duration PROBE_TTL = Duration.ofMinutes(10);

    public static final String MATCH = "MATCH";
    public static final String MISMATCH = "MISMATCH";
    public static final String UNCHECKED = "UNCHECKED";

    /** 同じ車号のお客様 id（並びは開単の候補と同じ） */
    @FunctionalInterface
    public interface CandidateFinder {
        List<Long> byPlate(String plateNo);
    }

    public record Settings(boolean enabled, LocalDateTime noticePostedAt, String updatedBy,
                           LocalDateTime updatedAt, boolean engineReady) {}

    public record CheckRow(UUID sessionId, Long customerId, String result, String reason, Double similarity,
                           Long suggestedCustomerId, Double suggestedSimilarity, LocalDateTime checkedAt) {}

    /** PC が 1.5 秒ごとに読む。写真は {@link #photo} で別に取る（毎回 base64 を運ばない） */
    public record View(boolean enabled, String result, String reason, Double similarity,
                       Long customerId, String customerName, LocalDateTime referenceCapturedAt,
                       Long suggestedCustomerId, String suggestedName, Double suggestedSimilarity,
                       LocalDateTime suggestedCapturedAt, boolean probePhoto, LocalDateTime checkedAt) {
        static View off() {
            return new View(false, null, null, null, null, null, null, null, null, null, null, false, null);
        }
    }

    public record FaceStatus(boolean hasFace, LocalDateTime capturedAt, LocalDateTime lastSeenAt,
                             boolean optedOut, LocalDateTime optedOutAt) {}

    private record Probe(byte[] jpeg, LocalDateTime at) {}

    private final JdbcTemplate jdbc;
    private final FaceMatcher matcher;
    private final CandidateFinder candidates;
    private final Clock clock;
    private final Map<UUID, Probe> probes = new ConcurrentHashMap<>();
    /** 人が決まる前に届いた署名の 1 枚（受付ごと・メモリだけ・{@link #PROBE_TTL}） */
    private final Map<UUID, Probe> pendingReferences = new ConcurrentHashMap<>();
    private final TransactionTemplate tx;

    @Autowired
    public CounterFaceCheckService(JdbcTemplate jdbc, FaceMatcher matcher, CandidateFinder candidates) {
        this(jdbc, matcher, candidates, Clock.system(JstBusinessDate.ZONE));
    }

    CounterFaceCheckService(JdbcTemplate jdbc, FaceMatcher matcher, CandidateFinder candidates, Clock clock) {
        this.jdbc = jdbc;
        this.matcher = matcher;
        this.candidates = candidates;
        this.clock = clock;
        this.tx = new TransactionTemplate(new DataSourceTransactionManager(Objects.requireNonNull(jdbc.getDataSource())));
    }

    private LocalDateTime now() {
        return LocalDateTime.now(clock);
    }

    // ── 開関 ──────────────────────────────────────────────

    public Settings settings() {
        return jdbc.queryForObject(
                "SELECT enabled, notice_posted_at, updated_by, updated_at FROM counter_face_settings WHERE id = 1",
                (rs, i) -> new Settings(rs.getBoolean("enabled"),
                        rs.getObject("notice_posted_at", LocalDateTime.class),
                        rs.getString("updated_by"),
                        rs.getObject("updated_at", LocalDateTime.class),
                        matcher.isConfigured()));
    }

    /** 開関と「告示を貼った」。🔴 告示の日時が無いまま開けようとしたら 400（DB の CHECK も同じことを守る） */
    public Settings updateSettings(boolean enabled, boolean noticePosted, String actorLogin) {
        Settings cur = settings();
        LocalDateTime notice = noticePosted ? (cur.noticePostedAt() != null ? cur.noticePostedAt() : now()) : null;
        if (enabled && notice == null) {
            throw new IllegalArgumentException("カウンターの告示を貼ってから有効にしてください");
        }
        jdbc.update("UPDATE counter_face_settings SET enabled = ?, notice_posted_at = ?, updated_by = ?, updated_at = ? WHERE id = 1",
                enabled, ts(notice), actorLogin, ts(now()));
        return settings();
    }

    /** iPad が撮るかどうか。開関が off・エンジン off なら撮らない（カメラも開けない） */
    public boolean active() {
        return matcher.isConfigured() && settings().enabled();
    }

    // ── iPad から ─────────────────────────────────────────

    /**
     * 客が iPad の前にいる時機（個人＝証明書の頁と確認の頁・法人＝IDENTITY）で撮った 1 枚。PC がまだお客様を選んでいなくても受け取り、
     * 選ばれた時点で {@link #view} が照合する。
     *
     * @return 書いた結果。無効なら empty（何も残さない）
     */
    public Optional<CheckRow> probe(UUID sessionId, Long customerId, String plateNo, boolean testMode, byte[] jpeg) {
        checkSize(jpeg);
        if (!active()) return Optional.empty();
        if (customerId != null && optedOut(customerId)) {
            return Optional.of(save(sessionId, customerId, UNCHECKED, "OPTED_OUT", null, null, null));
        }
        int faces;
        try {
            faces = matcher.countFaces(jpeg);
        } catch (FaceMatcher.FaceEngineException e) {
            return Optional.of(badShot(sessionId, customerId, "ENGINE_ERROR"));
        }
        if (faces == 0) return Optional.of(badShot(sessionId, customerId, "NO_FACE"));
        if (faces >= 2) return Optional.of(badShot(sessionId, customerId, "TWO_PEOPLE"));
        probes.put(sessionId, new Probe(jpeg, now()));
        if (customerId == null) {
            return Optional.of(save(sessionId, null, UNCHECKED, "NO_CUSTOMER", null, null, null));
        }
        return Optional.of(compare(sessionId, customerId, plateNo, testMode, jpeg));
    }

    /**
     * 署名を送った瞬間の 1 枚 ＝ このお客様の「最新の顔」。
     * 保存するのは: 有効・テストでない・お客様が決まっている・停止の申し出が無い・顔がちょうど 1 つ、
     * かつ「まだ顔が無い」か「この受付の照合が一致」のとき。
     */
    public boolean reference(UUID sessionId, Long customerId, boolean testMode, byte[] jpeg) {
        checkSize(jpeg);
        if (!active() || testMode) return false;
        if (customerId == null) {
            // 先に署名・印刷の前に PC が人を決める流れ（先签后认）。捨てずにメモリで預かり、
            // 人が決まった時点で {@link #view} が保存する（Codex 審 #1713 P1・11-19）。顔の数はここで 1 回だけ数える
            if (onlyOneFace(jpeg)) pendingReferences.put(sessionId, new Probe(jpeg, now()));
            return false;
        }
        if (optedOut(customerId) || !mayStore(sessionId, customerId)) return false;
        if (!onlyOneFace(jpeg)) return false;
        return writeReference(sessionId, customerId, jpeg);
    }

    /** 上書きは「まだ顔が無い」か「この受付の照合が一致」のときだけ */
    private boolean mayStore(UUID sessionId, long customerId) {
        boolean hasFace = exists("SELECT count(*) FROM customer_faces WHERE customer_id = ?", customerId);
        return !hasFace || exists("SELECT count(*) FROM counter_face_checks WHERE session_id = ? AND customer_id = ? AND result = 'MATCH'",
                sessionId, customerId);
    }

    private boolean onlyOneFace(byte[] jpeg) {
        try {
            return matcher.countFaces(jpeg) == 1;
        } catch (FaceMatcher.FaceEngineException e) {
            return false;
        }
    }

    /**
     * 顔を書く。🔴 停止の申し出は AWS を待つ前に 1 回見ただけでは足りない（待っている間に申し出が入る・Codex 審 #1713 P2）。
     * 同じお客様の鍵（{@link #lockFaceOf}）を取ってから、同じ取引の中で申し出と上書きの条件をもう一度見る。
     */
    private boolean writeReference(UUID sessionId, long customerId, byte[] jpeg) {
        return Boolean.TRUE.equals(tx.execute(st -> {
            lockFaceOf(customerId);
            if (optedOut(customerId) || !mayStore(sessionId, customerId)) return false;
            LocalDateTime now = now();
            jdbc.update("INSERT INTO customer_faces (customer_id, photo_jpeg, captured_at, last_seen_at, source_session_id) "
                            + "VALUES (?, ?, ?, ?, ?) ON CONFLICT (customer_id) DO UPDATE SET photo_jpeg = EXCLUDED.photo_jpeg, "
                            + "captured_at = EXCLUDED.captured_at, last_seen_at = EXCLUDED.last_seen_at, source_session_id = EXCLUDED.source_session_id",
                    customerId, jpeg, ts(now), ts(now), sessionId);
            return true;
        }));
    }

    /** 顔の保存と停止の申し出を、同じお客様については 1 つずつにする（取引の終わりで外れる） */
    private void lockFaceOf(long customerId) {
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended('customer_face:' || ?, 0))", rs -> null, customerId);
    }

    /** 人が決まる前に預かった署名の 1 枚を、決まったお客様の顔として保存してみる（保存できたら手放す・申し出があれば捨てる） */
    private void storeHeldReference(UUID sessionId, long customerId, boolean testMode) {
        Probe held = pendingReferences.get(sessionId);
        if (held == null) return;
        if (held.at().isBefore(now().minus(PROBE_TTL))) {
            pendingReferences.remove(sessionId, held);
            return;
        }
        if (testMode) return;
        if (optedOut(customerId)) {
            pendingReferences.remove(sessionId, held);
            return;
        }
        if (mayStore(sessionId, customerId) && writeReference(sessionId, customerId, held.jpeg())) {
            pendingReferences.remove(sessionId, held);
        }
    }

    // ── PC から ───────────────────────────────────────────

    /**
     * PC が今のお客様で読む。iPad で撮った後に PC が選び直したら、メモリの 1 枚で照合し直す
     * （選び直しのたびに 1 回だけ。同じお客様のままなら呼ばない）。
     */
    public View view(UUID sessionId, Long currentCustomerId, String plateNo, boolean testMode) {
        if (!active()) return View.off();
        Optional<CheckRow> row = row(sessionId);
        Probe probe = liveProbe(sessionId);
        boolean stale = row.isEmpty() || !java.util.Objects.equals(row.get().customerId(), currentCustomerId);
        if (stale && probe != null && currentCustomerId != null) {
            row = Optional.of(optedOut(currentCustomerId)
                    ? save(sessionId, currentCustomerId, UNCHECKED, "OPTED_OUT", null, null, null)
                    : compare(sessionId, currentCustomerId, plateNo, testMode, probe.jpeg()));
        }
        if (currentCustomerId != null) storeHeldReference(sessionId, currentCustomerId, testMode);
        if (row.isEmpty()) {
            return new View(true, null, null, null, currentCustomerId, null, null, null, null, null, null, false, null);
        }
        CheckRow r = row.get();
        if (!java.util.Objects.equals(r.customerId(), currentCustomerId)) {
            // 撮った 1 枚がもう無い（10 分過ぎ・再起動）のに選び直された —— 古い結果を今の方の結果として出さない
            return new View(true, UNCHECKED, "STALE", null, currentCustomerId, null, null, null, null, null, null, false, r.checkedAt());
        }
        return new View(true, r.result(), r.reason(), r.similarity(),
                r.customerId(), name(r.customerId()), capturedAt(r.customerId()),
                r.suggestedCustomerId(), name(r.suggestedCustomerId()), r.suggestedSimilarity(),
                capturedAt(r.suggestedCustomerId()), probe != null, r.checkedAt());
    }

    /** which = probe（今回・メモリだけ）/ selected（選択中の方の登録顔）/ suggested（推薦の方の登録顔） */
    public Optional<byte[]> photo(UUID sessionId, String which) {
        if (!active()) return Optional.empty();
        if ("probe".equals(which)) {
            Probe p = liveProbe(sessionId);
            return Optional.ofNullable(p == null ? null : p.jpeg());
        }
        Optional<CheckRow> row = row(sessionId);
        if (row.isEmpty()) return Optional.empty();
        Long id = switch (which) {
            case "selected" -> row.get().customerId();
            case "suggested" -> row.get().suggestedCustomerId();
            default -> null;
        };
        return id == null ? Optional.empty() : referencePhoto(id);
    }

    // ── 顧客詳細から（申し出） ────────────────────────────

    public FaceStatus status(long customerId) {
        Map<String, Object> face = jdbc.queryForList(
                "SELECT captured_at, last_seen_at FROM customer_faces WHERE customer_id = ?", customerId)
                .stream().findFirst().orElse(null);
        LocalDateTime optedOutAt = jdbc.query("SELECT opted_out_at FROM customer_face_opt_outs WHERE customer_id = ?",
                (rs, i) -> rs.getObject(1, LocalDateTime.class), customerId).stream().findFirst().orElse(null);
        return new FaceStatus(face != null,
                face == null ? null : toLdt(face.get("captured_at")),
                face == null ? null : toLdt(face.get("last_seen_at")),
                optedOutAt != null, optedOutAt);
    }

    /**
     * 照合の停止＋顔の削除（申し出があればすぐ）。照合の結果からもこの方を消す。
     * 🔴 顔の保存（{@link #writeReference}）と同じお客様の鍵で順番にする —— 保存の途中なら終わるのを待ってから消す。
     */
    public FaceStatus optOut(long customerId, String actorLogin) {
        tx.executeWithoutResult(st -> {
            lockFaceOf(customerId);
            jdbc.update("INSERT INTO customer_face_opt_outs (customer_id, opted_out_at, opted_out_by) VALUES (?, ?, ?) "
                    + "ON CONFLICT (customer_id) DO NOTHING", customerId, ts(now()), actorLogin);
            jdbc.update("DELETE FROM customer_faces WHERE customer_id = ?", customerId);
            jdbc.update("DELETE FROM counter_face_checks WHERE customer_id = ? OR suggested_customer_id = ?", customerId, customerId);
        });
        return status(customerId);
    }

    /** 停止の取り消し（次の署名から顔を取り直す） */
    public FaceStatus optIn(long customerId) {
        jdbc.update("DELETE FROM customer_face_opt_outs WHERE customer_id = ?", customerId);
        return status(customerId);
    }

    /** 顔は最後に見えてから 1 年・照合の結果は 24 時間（メモリの写真は {@link #dropExpiredPhotos}） */
    @Scheduled(cron = "0 35 * * * *", zone = "Asia/Tokyo")
    public void purge() {
        LocalDateTime now = now();
        int faces = jdbc.update("DELETE FROM customer_faces WHERE last_seen_at < ?", ts(now.minusYears(1)));
        int checks = jdbc.update("DELETE FROM counter_face_checks WHERE checked_at < ?", ts(now.minusHours(24)));
        if (faces + checks > 0) log.info("counter face purge: faces={} checks={}", faces, checks);
    }

    /**
     * メモリの写真（照合の 1 枚・人が決まる前の署名の 1 枚）を {@link #PROBE_TTL} で消す。
     * 毎時の {@link #purge} を待つと最長 70 分残っていた（Codex 審 #1713 P3・11-19）。30 秒ごとなので最長 10 分 30 秒。
     */
    @Scheduled(fixedDelay = 30_000, initialDelay = 30_000)
    public void dropExpiredPhotos() {
        LocalDateTime cut = now().minus(PROBE_TTL);
        probes.values().removeIf(p -> p.at().isBefore(cut));
        pendingReferences.values().removeIf(p -> p.at().isBefore(cut));
    }

    /** いまメモリに持っている写真の枚数（試験用・画像は返さない） */
    public int heldPhotoCount() {
        return probes.size() + pendingReferences.size();
    }

    /** テストの回の受付か（テストでは顔を保存しない・最後に見えた日を動かさない） */
    public boolean isTestSession(UUID sessionId) {
        return jdbc.query("SELECT test_mode FROM counter_sessions WHERE id = ?",
                (rs, i) -> rs.getObject(1, Boolean.class), sessionId).stream().findFirst()
                .map(Boolean.TRUE::equals).orElse(false);
    }

    // ── 内部 ──────────────────────────────────────────────

    private CheckRow compare(UUID sessionId, long customerId, String plateNo, boolean testMode, byte[] probe) {
        Optional<byte[]> ref = referencePhoto(customerId);
        if (ref.isEmpty()) return save(sessionId, customerId, UNCHECKED, "NO_REFERENCE", null, null, null);
        try {
            double sim = matcher.similarity(probe, ref.get());
            if (sim >= MATCH_AT) {
                if (!testMode) jdbc.update("UPDATE customer_faces SET last_seen_at = ? WHERE customer_id = ?", ts(now()), customerId);
                return save(sessionId, customerId, MATCH, null, sim, null, null);
            }
            Long bestId = null;
            double best = 0;
            for (Long cand : candidateIds(customerId, plateNo)) {
                Optional<byte[]> candRef = referencePhoto(cand);
                if (candRef.isEmpty()) continue;
                double s = matcher.similarity(probe, candRef.get());
                if (s > best) { best = s; bestId = cand; }
            }
            boolean suggest = bestId != null && best >= SUGGEST_AT;
            return save(sessionId, customerId, MISMATCH, null, sim, suggest ? bestId : null, suggest ? best : null);
        } catch (FaceMatcher.FaceEngineException e) {
            return save(sessionId, customerId, UNCHECKED, "ENGINE_ERROR", null, null, null);
        }
    }

    private List<Long> candidateIds(long selected, String plateNo) {
        if (plateNo == null || plateNo.isBlank()) return List.of();
        List<Long> out = new ArrayList<>();
        for (Long id : new LinkedHashSet<>(candidates.byPlate(plateNo.trim()))) {
            if (id == null || id == selected || optedOut(id)) continue;
            if (!exists("SELECT count(*) FROM customer_faces WHERE customer_id = ?", id)) continue;
            out.add(id);
            if (out.size() >= MAX_CANDIDATES) break;
        }
        return out;
    }

    /**
     * 使えない 1 枚。個人は 1 受付で 2 回撮る（証明書の頁・確認の頁・11-18）ので、
     * 先に良い 1 枚を預かっている／照合が出ているなら、後の悪い 1 枚で消さない。
     */
    private CheckRow badShot(UUID sessionId, Long customerId, String reason) {
        if (liveProbe(sessionId) != null) {
            Optional<CheckRow> kept = row(sessionId);
            if (kept.isPresent()) return kept.get();
        }
        return save(sessionId, customerId, UNCHECKED, reason, null, null, null);
    }

    private CheckRow save(UUID sessionId, Long customerId, String result, String reason, Double similarity,
                          Long suggestedId, Double suggestedSimilarity) {
        LocalDateTime now = now();
        jdbc.update("INSERT INTO counter_face_checks (session_id, customer_id, result, reason, similarity, "
                        + "suggested_customer_id, suggested_similarity, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
                        + "ON CONFLICT (session_id) DO UPDATE SET customer_id = EXCLUDED.customer_id, result = EXCLUDED.result, "
                        + "reason = EXCLUDED.reason, similarity = EXCLUDED.similarity, suggested_customer_id = EXCLUDED.suggested_customer_id, "
                        + "suggested_similarity = EXCLUDED.suggested_similarity, checked_at = EXCLUDED.checked_at",
                sessionId, customerId, result, reason, dec(similarity), suggestedId, dec(suggestedSimilarity), ts(now));
        return new CheckRow(sessionId, customerId, result, reason, round(similarity), suggestedId, round(suggestedSimilarity), now);
    }

    public Optional<CheckRow> row(UUID sessionId) {
        return jdbc.query("SELECT * FROM counter_face_checks WHERE session_id = ?", (rs, i) -> new CheckRow(
                (UUID) rs.getObject("session_id"),
                (Long) rs.getObject("customer_id", Long.class),
                rs.getString("result"), rs.getString("reason"),
                dbl(rs.getBigDecimal("similarity")),
                (Long) rs.getObject("suggested_customer_id", Long.class),
                dbl(rs.getBigDecimal("suggested_similarity")),
                rs.getObject("checked_at", LocalDateTime.class)), sessionId).stream().findFirst();
    }

    /** この受付の 1 枚がサーバーに届いて {@link #PROBE_TTL} 内（PC の「いまどこまで」用。顔そのものは出さない） */
    public boolean hasLiveProbe(UUID sessionId) {
        return liveProbe(sessionId) != null;
    }

    private Probe liveProbe(UUID sessionId) {
        Probe p = probes.get(sessionId);
        if (p == null) return null;
        if (p.at().isBefore(now().minus(PROBE_TTL))) {
            probes.remove(sessionId);
            return null;
        }
        return p;
    }

    private Optional<byte[]> referencePhoto(long customerId) {
        return jdbc.query("SELECT photo_jpeg FROM customer_faces WHERE customer_id = ?",
                (rs, i) -> rs.getBytes(1), customerId).stream().findFirst();
    }

    private LocalDateTime capturedAt(Long customerId) {
        if (customerId == null) return null;
        return jdbc.query("SELECT captured_at FROM customer_faces WHERE customer_id = ?",
                (rs, i) -> rs.getObject(1, LocalDateTime.class), customerId).stream().findFirst().orElse(null);
    }

    private String name(Long customerId) {
        if (customerId == null) return null;
        try {
            return jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, customerId);
        } catch (EmptyResultDataAccessException e) {
            return null;
        }
    }

    private boolean optedOut(long customerId) {
        return exists("SELECT count(*) FROM customer_face_opt_outs WHERE customer_id = ?", customerId);
    }

    private boolean exists(String countSql, Object... args) {
        Integer n = jdbc.queryForObject(countSql, Integer.class, args);
        return n != null && n > 0;
    }

    private static void checkSize(byte[] jpeg) {
        if (jpeg == null || jpeg.length == 0) throw new IllegalArgumentException("写真が空です");
        if (jpeg.length > MAX_BYTES) throw new IllegalArgumentException("写真が大きすぎます");
    }

    private static Timestamp ts(LocalDateTime t) {
        return t == null ? null : Timestamp.valueOf(t);
    }

    private static BigDecimal dec(Double d) {
        return d == null ? null : BigDecimal.valueOf(d).setScale(2, RoundingMode.HALF_UP);
    }

    private static Double round(Double d) {
        return d == null ? null : dec(d).doubleValue();
    }

    private static Double dbl(BigDecimal b) {
        return b == null ? null : b.doubleValue();
    }

    private static LocalDateTime toLdt(Object o) {
        if (o instanceof Timestamp t) return t.toLocalDateTime();
        if (o instanceof LocalDateTime l) return l;
        return null;
    }
}
