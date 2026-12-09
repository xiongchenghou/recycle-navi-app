package com.scrapmetalrecycling.service.face;

import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 顔庫の中身を「今あるべき状態」に合わせる（C・V217〔仮番〕・大王 2026-11-18）。
 *
 * <p>あるべき顔は 1 人 1 つ（法人の担当者は担当者ごと）:
 * 署名時の顔（A の {@code customer_faces}）が在ればそれ、無ければ証明書の写し（表）の顔
 * （大王 11-18「第一张标准脸用已存证件影像上的照片」＝初日から探せる）。</p>
 *
 * <ul>
 *   <li>消す: 顧客が消えた・統合された・テスト・停止の申し出・元の顔が替わった・最後に見えて 1 年（伝票・照合の一致）</li>
 *   <li>足す: 1 年以内に見えた方だけ。1 回に {@link #BATCH} 人まで（初回の一括は数時間かけて少しずつ）</li>
 *   <li>AWS が失敗したら、その回はそこで止める（次の回にまた試す）。受付には何も影響しない</li>
 *   <li>🔴 ログに画像・顧客 id を書かない（件数だけ）</li>
 * </ul>
 */
@Slf4j
@Service
public class CounterFaceIndexService {

    /** 1 回に預ける人数（2 分ごと → 1 時間に 900 人） */
    public static final int BATCH = 30;

    /**
     * 顧客ごとの「今あるべき顔」。版が変われば AWS の face を消して預け直す。
     * 証明書の版は id だけでなく sha256 も持つ —— 撮り直しは ON CONFLICT DO UPDATE で<b>同じ id のまま</b>画像が替わるので、
     * id だけだと古い顔が残り続け、切り出しも古い枠で新しい画像を切ってしまう（varchar(64) に収まるよう先頭 32 字）
     */
    static final String DESIRED = """
            WITH desired AS (
              SELECT c.id AS customer_id, CAST(NULL AS BIGINT) AS contact_id,
                     CASE WHEN f.customer_id IS NOT NULL THEN 'COUNTER' ELSE 'ID_DOCUMENT' END AS source,
                     CASE WHEN f.customer_id IS NOT NULL THEN 'face:' || to_char(f.captured_at, 'YYYYMMDDHH24MISSUS')
                          ELSE 'doc:' || d.id || ':' || left(coalesce(d.sha256, ''), 32) END AS source_version,
                     CASE WHEN f.customer_id IS NOT NULL THEN CAST(NULL AS BIGINT) ELSE d.id END AS document_id,
                     GREATEST(f.last_seen_at, CASE WHEN f.customer_id IS NULL THEN d.created_at END) AS seen
              FROM customers c
              LEFT JOIN customer_faces f ON f.customer_id = c.id
              LEFT JOIN customer_id_documents d ON d.customer_id = c.id AND d.contact_id IS NULL
                   AND d.side = 'FRONT' AND NOT d.is_test
              WHERE c.merged_into_customer_id IS NULL AND NOT c.is_test
                AND (f.customer_id IS NOT NULL OR d.id IS NOT NULL)
                AND NOT EXISTS (SELECT 1 FROM customer_face_opt_outs o WHERE o.customer_id = c.id)
              UNION ALL
              SELECT d.customer_id, d.contact_id, 'ID_DOCUMENT', 'doc:' || d.id || ':' || left(coalesce(d.sha256, ''), 32), d.id, d.created_at
              FROM customer_id_documents d
              JOIN customers c ON c.id = d.customer_id
              JOIN customer_contacts k ON k.id = d.contact_id AND k.customer_id = d.customer_id
                   AND k.merged_into_contact_id IS NULL
              WHERE d.contact_id IS NOT NULL AND d.side = 'FRONT' AND NOT d.is_test
                AND c.merged_into_customer_id IS NULL AND NOT c.is_test
                AND NOT EXISTS (SELECT 1 FROM customer_face_opt_outs o WHERE o.customer_id = c.id)
            )
            """;

    /** その方の最後の来店（作廃を除く伝票） */
    static final String LAST_SLIP = "(SELECT max(s.transaction_date) FROM slips s WHERE s.customer_id = %s AND s.status <> 'VOID')";

    public record SyncResult(int removed, int added, int noFace, boolean engineFailed) {}

    private final JdbcTemplate jdbc;
    private final FaceCollection collection;
    private final CounterFaceSearchSettings settings;
    private final CustomerIdDocumentAuditService audit;
    private final Clock clock;
    private final AtomicBoolean running = new AtomicBoolean();

    @Autowired
    public CounterFaceIndexService(JdbcTemplate jdbc, FaceCollection collection, CounterFaceSearchSettings settings,
                                   CustomerIdDocumentAuditService audit) {
        this(jdbc, collection, settings, audit, Clock.system(JstBusinessDate.ZONE));
    }

    CounterFaceIndexService(JdbcTemplate jdbc, FaceCollection collection, CounterFaceSearchSettings settings,
                            CustomerIdDocumentAuditService audit, Clock clock) {
        this.jdbc = jdbc;
        this.collection = collection;
        this.settings = settings;
        this.audit = audit;
        this.clock = clock;
    }

    /**
     * 足すのは C が開いている間だけ。<b>消す方は閉じていても続ける</b> —— 設定画面と店内の告示が「最後の来店から 1 年・申し出で消す」と
     * 約束している（大王 2026-11-25 問答卡）。消す物が無ければ AWS には触れず、残る方の顔はそのまま＝開き直せばすぐ探せる。
     */
    @Scheduled(fixedDelayString = "${app.face.index-interval-ms:120000}", initialDelayString = "${app.face.index-initial-delay-ms:90000}")
    public void scheduledSync() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("顔の索引（AWS）")) return;
        CounterFaceSearchSettings.Value s = settings.read();
        if (!collection.isConfigured()) return; // A の開関は見ない（11-23: 顔で探す頁は C だけで動く）
        try {
            SyncResult r = sync(s.searchEnabled());
            if (r.removed() + r.added() + r.noFace() > 0 || r.engineFailed()) {
                log.info("counter face index sync: removed={} added={} noFace={} engineFailed={}",
                        r.removed(), r.added(), r.noFace(), r.engineFailed());
            }
        } catch (RuntimeException e) {
            log.warn("counter face index sync failed: {}", e.getClass().getSimpleName());
        }
    }

    /** 1 回ぶん合わせる。消す方を先にやる（申し出のあった方の顔を、足す前に必ず消す） */
    public SyncResult sync() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("顔の索引（AWS・手動）")) return new SyncResult(0, 0, 0, false);
        return sync(true);
    }

    /** @param addMissing false＝消すだけ（C が閉じている間） */
    private SyncResult sync(boolean addMissing) {
        if (!running.compareAndSet(false, true)) return new SyncResult(0, 0, 0, false);
        try {
            int removed;
            try {
                removed = removeInvalid() + removeOld();
            } catch (FaceMatcher.FaceEngineException e) {
                return new SyncResult(0, 0, 0, true);
            }
            if (!addMissing) return new SyncResult(removed, 0, 0, false);
            int added = 0, noFace = 0;
            for (Map<String, Object> want : missing()) {
                try {
                    if (add(want)) added++; else noFace++;
                } catch (FaceMatcher.FaceEngineException e) {
                    return new SyncResult(removed, added, noFace, true);
                }
            }
            return new SyncResult(removed, added, noFace, false);
        } finally {
            running.set(false);
        }
    }

    /** この方の顔を顔庫から今すぐ消す（停止の申し出）。AWS が落ちていても行は残り、次の回の {@link #sync} が消す */
    public void forget(long customerId) {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("顔の索引から消す（AWS）")) return;
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, face_id FROM customer_face_index WHERE customer_id = ?", customerId);
        if (rows.isEmpty()) return;
        try {
            dropRows(rows);
        } catch (FaceMatcher.FaceEngineException e) {
            log.warn("counter face forget deferred to next sync");
        }
    }

    // ── 内部 ──────────────────────────────────────────────

    private LocalDateTime cutoff() {
        return LocalDateTime.now(clock).minusYears(1);
    }

    private int removeInvalid() {
        List<Map<String, Object>> rows = jdbc.queryForList(DESIRED
                + "SELECT i.id, i.face_id FROM customer_face_index i "
                + "LEFT JOIN desired x ON x.customer_id = i.customer_id AND x.contact_id IS NOT DISTINCT FROM i.contact_id "
                + "AND x.source_version = i.source_version WHERE x.customer_id IS NULL");
        return dropRows(rows);
    }

    private int removeOld() {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT i.id, i.face_id FROM customer_face_index i "
                        + "WHERE GREATEST(i.last_seen_at, " + LAST_SLIP.formatted("i.customer_id")
                        + ", (SELECT f.last_seen_at FROM customer_faces f WHERE f.customer_id = i.customer_id)) < ?", ts(cutoff()));
        return dropRows(rows);
    }

    private List<Map<String, Object>> missing() {
        return jdbc.queryForList(DESIRED
                + "SELECT x.customer_id, x.contact_id, x.source, x.source_version, x.document_id, x.seen FROM ("
                + "  SELECT x.*, GREATEST(x.seen, " + LAST_SLIP.formatted("x.customer_id") + ") AS last_seen FROM desired x"
                + "  WHERE NOT EXISTS (SELECT 1 FROM customer_face_index i WHERE i.customer_id = x.customer_id "
                + "    AND i.contact_id IS NOT DISTINCT FROM x.contact_id)"
                + ") x WHERE x.last_seen >= ? ORDER BY x.last_seen DESC LIMIT " + BATCH, ts(cutoff()));
    }

    /** @return 顔を預けた＝true／顔が見つからなかった＝false（その印の行を残し、元の顔が替わるまで試し直さない） */
    private boolean add(Map<String, Object> want) {
        long customerId = ((Number) want.get("customer_id")).longValue();
        Long contactId = want.get("contact_id") == null ? null : ((Number) want.get("contact_id")).longValue();
        String source = (String) want.get("source");
        Long documentId = want.get("document_id") == null ? null : ((Number) want.get("document_id")).longValue();
        Optional<byte[]> image = "COUNTER".equals(source)
                ? jdbc.query("SELECT photo_jpeg FROM customer_faces WHERE customer_id = ?", (rs, i) -> rs.getBytes(1), customerId).stream().findFirst()
                : jdbc.query("SELECT image_bytes FROM customer_id_documents WHERE id = ?", (rs, i) -> rs.getBytes(1), documentId).stream().findFirst();
        LocalDateTime now = LocalDateTime.now(clock);
        Optional<FaceCollection.Indexed> face = image.isEmpty() ? Optional.empty()
                : collection.index(image.get(), externalId(customerId, contactId));
        if (image.isPresent() && "ID_DOCUMENT".equals(source)) {
            audit.record(customerId, documentId, "FRONT", "FACE_INDEX", null,
                    face.isPresent() ? "顔庫へ預けた（受付で顔から探す・C）" : "顔庫へ預けようとしたが顔が見つからない");
        }
        LocalDateTime seen = want.get("seen") instanceof Timestamp t ? t.toLocalDateTime() : now;
        Object lastSlip = jdbc.queryForObject("SELECT " + LAST_SLIP.formatted("?"), Object.class, customerId);
        if (lastSlip instanceof Timestamp t && t.toLocalDateTime().isAfter(seen)) seen = t.toLocalDateTime();
        jdbc.update("INSERT INTO customer_face_index (customer_id, contact_id, face_id, source, source_version, document_id, "
                        + "box_left, box_top, box_width, box_height, indexed_at, last_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                customerId, contactId, face.map(FaceCollection.Indexed::faceId).orElse(null), source, want.get("source_version"),
                documentId, face.map(FaceCollection.Indexed::left).orElse(null), face.map(FaceCollection.Indexed::top).orElse(null),
                face.map(FaceCollection.Indexed::width).orElse(null), face.map(FaceCollection.Indexed::height).orElse(null),
                ts(now), ts(seen));
        return face.isPresent();
    }

    /** AWS を先に消してから行を消す（行だけ消えて AWS に顔が残る形を作らない） */
    private int dropRows(List<Map<String, Object>> rows) {
        if (rows.isEmpty()) return 0;
        collection.delete(rows.stream().map(r -> (String) r.get("face_id")).filter(Objects::nonNull).toList());
        for (Map<String, Object> r : rows) {
            jdbc.update("DELETE FROM customer_face_index WHERE id = ?", ((Number) r.get("id")).longValue());
        }
        return rows.size();
    }

    static String externalId(long customerId, Long contactId) {
        return contactId == null ? "c" + customerId : "c" + customerId + "-k" + contactId;
    }

    private static Timestamp ts(LocalDateTime t) {
        return t == null ? null : Timestamp.valueOf(t);
    }
}
