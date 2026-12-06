package com.scrapmetalrecycling.service.face;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.PlateHistoryEntry;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.util.AddressMunicipality;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import javax.imageio.ImageIO;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * 受付「顔で客を探す」C（V217〔仮番〕・大王 2026-11-18 問答卡・D 稿 4hhmm9yfcdUdSypmGeSXWK）。
 *
 * <p>PC が客を選ばずに受付を始めたとき、iPad が A のために撮った 1 枚（{@link CounterFaceCheckService#probe}）で顔庫を探し、
 * 似ている方を {@link #MAX_SHOWN} 人まで PC の右上に並べる。</p>
 *
 * <ul>
 *   <li>🔴 <b>自動で客を入れない</b>。店員が押した時だけ（押す処理は前端）</li>
 *   <li>🔴 iPad には何も出さない（ここは iPad へ何も返さない）</li>
 *   <li>🔴 見つからない・失敗したら何も出さない（店員はいつも通り車番を聞く）</li>
 *   <li>候補カードに電話番号・完全な住所は出さない（住所は市区町村まで・証件は種類と番号の下 4 桁・マイナンバーは番号を出さない）</li>
 *   <li>🔴 ログに画像・類似度・顧客を書かない</li>
 * </ul>
 */
@Slf4j
@Service
public class CounterFaceSearchService {

    /** AWS に渡す下限（ここより下は返ってこない） */
    public static final double SEARCH_AT = 80.0;
    /** 画面に出す下限 */
    public static final double SHOW_AT = 85.0;
    public static final int MAX_SHOWN = 3;
    /** 1 受付で探す回数の上限（iPad は証明書の頁・確認の頁などで数回撮る） */
    public static final int MAX_ATTEMPTS = 3;

    public static final String FOUND = "FOUND";
    public static final String NONE = "NONE";
    public static final String ERROR = "ERROR";

    /** counter_face_searches.candidates の 1 件（氏名・住所は持たない） */
    public record Hit(long customerId, Long contactId, double similarity, String source) {}

    public record Card(long customerId, Long contactId, boolean corporate, String name, String nameKana,
                       String contactName, String contactKana, String idType, String idLast4, String area,
                       int visits, String lastVisit, List<PlateHistoryEntry> cars, double similarity, String source) {}

    /** 候補の方が来た車（来た回数の多い順）。本番は {@link CustomerService#platesByUseCount} */
    @FunctionalInterface
    public interface CarFinder {
        List<PlateHistoryEntry> cars(long customerId);
    }

    /** status: OFF（C が閉じている）/ WAITING（まだ撮っていない）/ FOUND / NONE / ERROR。FOUND 以外は画面に何も出さない */
    public record View(String status, List<Card> candidates, LocalDateTime searchedAt) {}

    private final JdbcTemplate jdbc;
    private final FaceCollection collection;
    private final CounterFaceCheckService faces;
    private final CounterFaceSearchSettings settings;
    private final CarFinder carFinder;
    private final CustomerIdDocumentAuditService audit;
    private final ObjectMapper json;
    private final Clock clock;

    @Autowired
    public CounterFaceSearchService(JdbcTemplate jdbc, FaceCollection collection, CounterFaceCheckService faces,
                                    CounterFaceSearchSettings settings, CustomerService customers,
                                    CustomerIdDocumentAuditService audit, ObjectMapper json) {
        this(jdbc, collection, faces, settings, customers::platesByUseCount, audit, json, Clock.system(JstBusinessDate.ZONE));
    }

    CounterFaceSearchService(JdbcTemplate jdbc, FaceCollection collection, CounterFaceCheckService faces,
                             CounterFaceSearchSettings settings, CarFinder carFinder,
                             CustomerIdDocumentAuditService audit, ObjectMapper json, Clock clock) {
        this.jdbc = jdbc;
        this.collection = collection;
        this.faces = faces;
        this.settings = settings;
        this.carFinder = carFinder;
        this.audit = audit;
        this.json = json;
        this.clock = clock;
    }

    /** A が開いている（＝iPad が撮る）・C が開いている・顔庫が使える */
    public boolean active() {
        if (!collection.isConfigured() || !faces.active()) return false;
        CounterFaceSearchSettings.Value s = settings.read();
        return s.searchEnabled() && s.checkEnabled();
    }

    // ── 顔で探す頁（大王 2026-11-23: 操作員が PC で始め、iPad の専用頁でお客様が撮る）から ──────────

    /**
     * 顔で探す頁が使えるか。A（こっそり撮る照合）の開関とは切り離してある —— A は 11-23 に収めた（iPad はもう受付中に撮らない）。
     * 要るのは C の開関（＝C 用の告示を貼った）と顔庫だけ
     */
    public boolean lookupActive() {
        return collection.isConfigured() && settings.read().searchEnabled();
    }

    /** 関所を通った 1 枚で顔庫を探す。似ている順に {@link #MAX_SHOWN} 人まで。失敗は {@link FaceMatcher.FaceEngineException} */
    public List<Hit> find(byte[] jpeg) {
        return candidates(collection.search(jpeg, 10, SEARCH_AT));
    }

    /** 候補カード（探した後に統合・削除された方は落ちる） */
    public List<Card> cards(List<Hit> hits) {
        List<Card> cards = new ArrayList<>();
        for (Hit h : hits) {
            card(h).ifPresent(cards::add);
        }
        return cards;
    }

    // ── iPad の 1 枚から（A の頃の道。11-23 から iPad は送ってこない） ──────────────────

    /**
     * 客が決まっていない受付で A が受け取った 1 枚（顔がちょうど 1 つと A が確かめた物）。
     * 見つかった受付・{@link #MAX_ATTEMPTS} 回探した受付はもう探さない。失敗は ERROR を残すだけ（受付は止めない）。
     */
    public void onProbe(UUID sessionId, byte[] jpeg) {
        if (sessionId == null || jpeg == null || !active()) return;
        Map<String, Object> prev = jdbc.queryForList(
                "SELECT status, attempts FROM counter_face_searches WHERE session_id = ?", sessionId).stream().findFirst().orElse(null);
        int attempts = prev == null ? 0 : ((Number) prev.get("attempts")).intValue();
        if (prev != null && (FOUND.equals(prev.get("status")) || attempts >= MAX_ATTEMPTS)) return;
        String status;
        List<Hit> hits = List.of();
        try {
            hits = candidates(collection.search(jpeg, 10, SEARCH_AT));
            status = hits.isEmpty() ? NONE : FOUND;
        } catch (FaceMatcher.FaceEngineException e) {
            status = ERROR;
        }
        save(sessionId, status, hits, attempts + 1);
    }

    /** face → 人。統合・テスト・申し出の方は外す。同じ人は一番似ている 1 件。似ている順に {@link #MAX_SHOWN} 人 */
    private List<Hit> candidates(List<FaceCollection.Hit> raw) {
        List<FaceCollection.Hit> shown = raw.stream().filter(h -> h.similarity() >= SHOW_AT).toList();
        if (shown.isEmpty()) return List.of();
        Map<String, Double> sim = shown.stream()
                .collect(Collectors.toMap(FaceCollection.Hit::faceId, FaceCollection.Hit::similarity, Math::max));
        String marks = String.join(",", java.util.Collections.nCopies(sim.size(), "?"));
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT i.face_id, i.customer_id, i.contact_id, i.source FROM customer_face_index i "
                        + "JOIN customers c ON c.id = i.customer_id "
                        + "LEFT JOIN customer_contacts k ON k.id = i.contact_id "
                        + "WHERE i.face_id IN (" + marks + ") AND c.merged_into_customer_id IS NULL AND NOT c.is_test "
                        + "AND (i.contact_id IS NULL OR (k.id IS NOT NULL AND k.merged_into_contact_id IS NULL)) "
                        + "AND NOT EXISTS (SELECT 1 FROM customer_face_opt_outs o WHERE o.customer_id = i.customer_id)",
                sim.keySet().toArray());
        Map<String, Hit> best = new LinkedHashMap<>();
        for (Map<String, Object> r : rows) {
            long customerId = ((Number) r.get("customer_id")).longValue();
            Long contactId = r.get("contact_id") == null ? null : ((Number) r.get("contact_id")).longValue();
            Hit h = new Hit(customerId, contactId, sim.get((String) r.get("face_id")), (String) r.get("source"));
            best.merge(customerId + "/" + contactId, h, (a, b) -> a.similarity() >= b.similarity() ? a : b);
        }
        return best.values().stream().sorted(Comparator.comparingDouble(Hit::similarity).reversed()).limit(MAX_SHOWN).toList();
    }

    private void save(UUID sessionId, String status, List<Hit> hits, int attempts) {
        String body;
        try {
            body = json.writeValueAsString(hits);
        } catch (IOException e) {
            body = "[]";
        }
        Timestamp now = Timestamp.valueOf(LocalDateTime.now(clock));
        int n = jdbc.update("UPDATE counter_face_searches SET status = ?, candidates = ?, attempts = ?, searched_at = ? WHERE session_id = ?",
                status, body, attempts, now, sessionId);
        if (n == 0) {
            jdbc.update("INSERT INTO counter_face_searches (session_id, status, candidates, attempts, searched_at) VALUES (?,?,?,?,?)",
                    sessionId, status, body, attempts, now);
        }
    }

    // ── PC へ ─────────────────────────────────────────────

    /** PC の「いまどこまで」用の覗き見。候補の名前・顔は組み立てない（数だけ） */
    public record Peek(String status, int count) {}

    public Peek peek(UUID sessionId, Long currentCustomerId) {
        if (!active()) return new Peek("OFF", 0);
        if (currentCustomerId != null) return new Peek(NONE, 0);
        Map<String, Object> row = jdbc.queryForList(
                "SELECT status, candidates FROM counter_face_searches WHERE session_id = ?", sessionId)
                .stream().findFirst().orElse(null);
        if (row == null) return new Peek("WAITING", 0);
        String status = (String) row.get("status");
        if (!FOUND.equals(status)) return new Peek(status, 0);
        int n = hits((String) row.get("candidates")).size();
        return new Peek(n == 0 ? NONE : FOUND, n);
    }

    /** 客がもう選ばれている受付には何も出さない（選んだ後に候補が残ると、押し間違いで人が替わる） */
    public View view(UUID sessionId, Long currentCustomerId) {
        if (!active()) return new View("OFF", List.of(), null);
        if (currentCustomerId != null) return new View(NONE, List.of(), null);
        Map<String, Object> row = jdbc.queryForList(
                "SELECT status, candidates, searched_at FROM counter_face_searches WHERE session_id = ?", sessionId)
                .stream().findFirst().orElse(null);
        if (row == null) return new View("WAITING", List.of(), null);
        LocalDateTime at = ((Timestamp) row.get("searched_at")).toLocalDateTime();
        String status = (String) row.get("status");
        if (!FOUND.equals(status)) return new View(status, List.of(), at);
        List<Card> cards = cards(hits((String) row.get("candidates")));
        return new View(cards.isEmpty() ? NONE : FOUND, cards, at);
    }

    /**
     * 候補の顔（この受付の候補に限る）。署名時の顔はそのまま、証明書から来た顔は<b>顔の部分だけ</b>切り出して返し、監査に残す
     * （大王 11-18 問答卡「能看，只裁脸＋记审计」＝原図は今まで通り ADMIN だけ）。
     */
    public Optional<byte[]> candidatePhoto(UUID sessionId, long customerId, Long contactId, CurrentActor actor) {
        if (!active()) return Optional.empty();
        Optional<Hit> hit = jdbc.queryForList(
                        "SELECT candidates FROM counter_face_searches WHERE session_id = ? AND status = 'FOUND'", String.class, sessionId)
                .stream().findFirst().map(this::hits).orElse(List.of()).stream()
                .filter(h -> h.customerId() == customerId && Objects.equals(h.contactId(), contactId)).findFirst();
        if (hit.isEmpty()) return Optional.empty();
        return photoOf(hit.get(), actor);
    }

    /** 候補 1 人の顔。呼ぶ側が「この探索の候補だ」と確かめてから渡す */
    public Optional<byte[]> photoOf(Hit hit, CurrentActor actor) {
        long customerId = hit.customerId();
        Long contactId = hit.contactId();
        Map<String, Object> idx = jdbc.queryForList(
                "SELECT source, document_id, box_left, box_top, box_width, box_height FROM customer_face_index "
                        + "WHERE customer_id = ? AND contact_id IS NOT DISTINCT FROM ? AND face_id IS NOT NULL",
                customerId, contactId).stream().findFirst().orElse(null);
        if (idx == null) return Optional.empty();
        if ("COUNTER".equals(idx.get("source"))) {
            return jdbc.query("SELECT photo_jpeg FROM customer_faces WHERE customer_id = ?", (rs, i) -> rs.getBytes(1), customerId)
                    .stream().findFirst();
        }
        Long documentId = idx.get("document_id") == null ? null : ((Number) idx.get("document_id")).longValue();
        if (documentId == null) return Optional.empty();
        byte[] image = jdbc.query("SELECT image_bytes FROM customer_id_documents WHERE id = ? AND customer_id = ?",
                (rs, i) -> rs.getBytes(1), documentId, customerId).stream().findFirst().orElse(null);
        if (image == null) return Optional.empty();
        Optional<byte[]> face = cropFace(image, d(idx.get("box_left")), d(idx.get("box_top")),
                d(idx.get("box_width")), d(idx.get("box_height")));
        if (face.isPresent()) {
            audit.record(customerId, documentId, "FRONT", "FACE_VIEW", actor, "顔で探した候補として顔の部分だけ出した（C）");
        }
        return face;
    }

    /** 毎時。探した結果は 24 時間で消す（A の照合の結果と同じ） */
    @Scheduled(cron = "0 36 * * * *", zone = "Asia/Tokyo")
    public void purge() {
        jdbc.update("DELETE FROM counter_face_searches WHERE searched_at < ?",
                Timestamp.valueOf(LocalDateTime.now(clock).minusHours(24)));
    }

    // ── 内部 ──────────────────────────────────────────────

    private List<Hit> hits(String body) {
        if (body == null || body.isBlank()) return List.of();
        try {
            return json.readValue(body, new TypeReference<List<Hit>>() {});
        } catch (IOException e) {
            return List.of();
        }
    }

    private Optional<Card> card(Hit h) {
        Map<String, Object> c = jdbc.queryForList(
                "SELECT c.name, c.name_kana, c.customer_kind, c.address, c.id_document_type, c.id_document_no "
                        + "FROM customers c WHERE c.id = ? AND c.merged_into_customer_id IS NULL AND NOT c.is_test",
                h.customerId()).stream().findFirst().orElse(null);
        if (c == null) return Optional.empty(); // 探した後に統合・削除された
        Map<String, Object> k = h.contactId() == null ? null : jdbc.queryForList(
                "SELECT name, furigana FROM customer_contacts WHERE id = ? AND customer_id = ? AND merged_into_contact_id IS NULL",
                h.contactId(), h.customerId()).stream().findFirst().orElse(null);
        if (h.contactId() != null && k == null) return Optional.empty();
        Map<String, Object> doc = jdbc.queryForList(
                "SELECT doc_type, doc_no FROM customer_id_documents WHERE customer_id = ? AND contact_id IS NOT DISTINCT FROM ? "
                        + "AND side = 'FRONT' AND NOT is_test ORDER BY id DESC LIMIT 1",
                h.customerId(), h.contactId()).stream().findFirst().orElse(null);
        String idType = first(doc == null ? null : (String) doc.get("doc_type"), h.contactId() == null ? (String) c.get("id_document_type") : null);
        String idNo = first(doc == null ? null : (String) doc.get("doc_no"), h.contactId() == null ? (String) c.get("id_document_no") : null);
        Map<String, Object> visits = h.contactId() == null
                ? jdbc.queryForMap("SELECT count(*) AS n, max(transaction_date) AS last FROM slips WHERE customer_id = ? AND status <> 'VOID'", h.customerId())
                : jdbc.queryForMap("SELECT count(*) AS n, max(transaction_date) AS last FROM slips WHERE customer_id = ? AND visitor_contact_id = ? AND status <> 'VOID'",
                        h.customerId(), h.contactId());
        Object last = visits.get("last");
        List<PlateHistoryEntry> cars;
        try {
            cars = carFinder.cars(h.customerId());
        } catch (RuntimeException e) {
            cars = List.of(); // 車が読めなくても候補は出す
        }
        return Optional.of(new Card(h.customerId(), h.contactId(), "CORPORATE".equals(c.get("customer_kind")),
                (String) c.get("name"), (String) c.get("name_kana"),
                k == null ? null : (String) k.get("name"), k == null ? null : (String) k.get("furigana"),
                idType, last4(idType, idNo), AddressMunicipality.of((String) c.get("address")),
                ((Number) visits.get("n")).intValue(),
                last instanceof Timestamp t ? t.toLocalDateTime().toLocalDate().toString() : null,
                cars, Math.round(h.similarity() * 10) / 10.0, h.source()));
    }

    /** 証件番号の下 4 桁。🔴 マイナンバーは番号を一字も出さない */
    static String last4(String idType, String idNo) {
        if (idNo == null) return null;
        if (idType != null && idType.contains("マイナンバー")) return null;
        String digits = idNo.replaceAll("[^0-9A-Za-z０-９]", "");
        return digits.length() < 4 ? null : digits.substring(digits.length() - 4);
    }

    /** 証明書の写しから顔の部分だけ（周りを少し足して）切り出し、長辺 320px の JPEG にする */
    static Optional<byte[]> cropFace(byte[] image, double left, double top, double width, double height) {
        if (width <= 0 || height <= 0) return Optional.empty();
        try {
            BufferedImage src = ImageIO.read(new ByteArrayInputStream(image));
            if (src == null) return Optional.empty();
            int w = src.getWidth(), hgt = src.getHeight();
            double mx = width * 0.35, my = height * 0.35;
            int x0 = clamp((int) Math.floor((left - mx) * w), 0, w - 1);
            int y0 = clamp((int) Math.floor((top - my) * hgt), 0, hgt - 1);
            int x1 = clamp((int) Math.ceil((left + width + mx) * w), x0 + 1, w);
            int y1 = clamp((int) Math.ceil((top + height + my) * hgt), y0 + 1, hgt);
            int cw = x1 - x0, ch = y1 - y0;
            double scale = Math.min(1.0, 320.0 / Math.max(cw, ch));
            int ow = Math.max(1, (int) Math.round(cw * scale)), oh = Math.max(1, (int) Math.round(ch * scale));
            BufferedImage out = new BufferedImage(ow, oh, BufferedImage.TYPE_INT_RGB);
            Graphics2D g = out.createGraphics();
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g.drawImage(src, 0, 0, ow, oh, x0, y0, x1, y1, null);
            g.dispose();
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            if (!ImageIO.write(out, "jpg", bytes)) return Optional.empty();
            return Optional.of(bytes.toByteArray());
        } catch (IOException | RuntimeException e) {
            return Optional.empty();
        }
    }

    private static int clamp(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private static double d(Object v) {
        return v == null ? 0 : ((Number) v).doubleValue();
    }

    private static String first(String a, String b) {
        return a != null && !a.isBlank() ? a : b;
    }
}
