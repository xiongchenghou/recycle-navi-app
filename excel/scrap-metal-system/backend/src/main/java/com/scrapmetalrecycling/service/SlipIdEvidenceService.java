package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerIdThumbDTO;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipIdThumbDTO;
import com.scrapmetalrecycling.mapper.SlipIdEvidenceMapper;
import com.scrapmetalrecycling.util.IdImageThumbnailer;
import com.scrapmetalrecycling.util.SlipIdEvidenceSql;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * 取引履歴の「証件」列（大王 2026-10-10「要命」・v8 草稿・規格 §3.5 / §3.7）。
 *
 * <h2>2 つの仕事</h2>
 * <ul>
 *   <li>{@link #enrich} … 一覧の 1 頁に態と表示用の事実を後置充填する（SQL 1 本）。画像は運ばない</li>
 *   <li>{@link #thumbs} … 頁の伝票の小図を一括で返す（R2: 1 頁につき監査 1 行）</li>
 *   <li>{@link #customerThumbs} … 顧客管理の一覧の 1 頁の顧客の証明書の小図（大王 2026-10-25・同じく 1 頁 1 行・同じ控え）</li>
 * </ul>
 *
 * <h2>小図は 2 段（長い取引の中で画像を展開しない）</h2>
 * <ol>
 *   <li><b>A 段（短い取引）</b>: 態を<b>後端で計算し直し</b>（クライアントの言う態は信じない）、出せる 1 枚を選び、
 *       出せる物が 1 枚でも在れば監査を 1 行書いて<b>確定させる</b>。1 枚も無ければ監査も書かない。
 *       監査が書けなければ例外で全体が失敗し、バイトは 1 つも読まない（{@link CustomerIdDocumentAuditService} の極性）</li>
 *   <li><b>B 段（取引の外）</b>: 小図の控えに無い物だけ、1 枚ずつ {@code id + sha256} でバイトを引き、縮めて控え、原図は捨てる。
 *       100 枚の原図を同時にヒープへ置かない・接続を 1 本の問い合わせの間しか持たない（接続池は 20）。
 *       sha256 が合わない（向きの修理で書き換わった等）1 枚は飛ばす</li>
 * </ol>
 * <p>A が確定してから B に入るので「画像は出たのに記録が無い」は起きない。</p>
 *
 * <p>⚠️ このクラスに {@code @Transactional} を付けないこと。付けると B 段が A 段の取引に入り、
 * 画像の展開の間ずっと接続を握る。A 段は {@link TransactionTemplate} で明示的に囲む
 * （同じクラスの中から注釈付きメソッドを呼んでも代理を通らず取引が掛からないため、注釈では書かない）。</p>
 */
@Slf4j
@Service
public class SlipIdEvidenceService {

    /** 1 回で受ける伝票の上限（{@code CustomerPhotoThumbService} / {@code SlipPhotoService} と同値） */
    public static final int MAX_LOOKUP_IDS = 100;

    static final String TOO_MANY = "証明書の小図の一括取得は " + MAX_LOOKUP_IDS + " 件までです";

    /** 番号法 20 条: 個人番号の載った裏は出さない（{@link IdDocumentOcrClient#MY_NUMBER_DOC_TYPE}） */
    private static final String MY_NUMBER = IdDocumentOcrClient.MY_NUMBER_DOC_TYPE;

    /** 縮められなかった結果の控え（毎頁同じ壊れた絵を展開し直さない） */
    private static final IdImageThumbnailer.Thumb FAILED = new IdImageThumbnailer.Thumb("", 0, 0);

    private final SlipIdEvidenceMapper mapper;
    private final CustomerIdDocumentAuditService audit;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate segmentA;
    private final boolean enabled;
    private final long maxDecodedPixels;
    private final Map<String, IdImageThumbnailer.Thumb> cache;

    public SlipIdEvidenceService(SlipIdEvidenceMapper mapper,
                                 CustomerIdDocumentAuditService audit,
                                 JdbcTemplate jdbc,
                                 PlatformTransactionManager transactionManager,
                                 @Value("${app.id-document.thumb.enabled:true}") boolean enabled,
                                 @Value("${app.id-document.thumb.cache-size:2000}") int cacheSize,
                                 @Value("${app.id-document.ocr.max-decoded-pixels:20000000}") long maxDecodedPixels) {
        this.mapper = mapper;
        this.audit = audit;
        this.jdbc = jdbc;
        // 既定の伝播（REQUIRED）・readOnly にしない（監査を書く）
        this.segmentA = new TransactionTemplate(transactionManager);
        this.enabled = enabled;
        this.maxDecodedPixels = maxDecodedPixels;
        int limit = Math.max(1, cacheSize);
        // 鍵は「元画像の sha256 ＋ 長辺」。既往の複製は元と同じ sha256 なので 1 枚で済む。
        // 撮り直し・向きの修理で sha256 が変われば鍵が変わり、古い絵は自然に外れる
        this.cache = Collections.synchronizedMap(new LinkedHashMap<>(256, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, IdImageThumbnailer.Thumb> eldest) {
                return size() > limit;
            }
        });
    }

    // ───────────────────────── 一覧の後置充填 ─────────────────────────

    /**
     * 一覧の 1 頁に証件の態を載せる（規格 §3.5）。{@code enrichCustomerFacts} の<b>後</b>に呼ぶ ——
     * 「個人の客か」に顧客区分（{@code customerKind} / {@code customerCategory}）を使うため。
     *
     * <p>例外は呼び手へ投げる（呼び手が savepoint で包んで握り、一覧は態なしで返す）。</p>
     */
    public void enrich(List<SlipDTO> dtos) {
        if (dtos == null || dtos.isEmpty()) return;
        List<Long> ids = dtos.stream().map(SlipDTO::getId).filter(Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return;
        Map<Long, Map<String, Object>> byId = new HashMap<>();
        for (Map<String, Object> row : mapper.findForSlips(ids)) {
            Long id = asLong(row.get("slip_id"));
            if (id != null) byId.put(id, row);
        }
        for (SlipDTO dto : dtos) {
            Map<String, Object> row = dto.getId() == null ? null : byId.get(dto.getId());
            if (row != null) apply(dto, row);
        }
    }

    /** 1 行ぶん。態ごとに意味の在る項目だけを埋める（他は null ＝ 応答から消える） */
    static void apply(SlipDTO dto, Map<String, Object> row) {
        String state = asString(row.get("state"));
        if (state == null) return;
        dto.setIdEvidence(state);
        dto.setIdCheckMethod(asString(row.get("antique_check_method")));
        LocalDateTime transactedAt = asDateTime(row.get("transaction_date"));
        String frontDocType = null;
        switch (state) {
            case SlipIdEvidenceSql.THIS_SLIP, SlipIdEvidenceSql.REUSED -> {
                // 既往の複製は元の ocr_extracted_at を引き継ぐ ＝「いつ読んだ写しか」。作成時刻は複製した日（＝今回）
                dto.setIdEvidenceAt(asDateTime(row.get(SlipIdEvidenceSql.REUSED.equals(state)
                        ? "intake_ocr_extracted_at" : "intake_created_at")));
                // 🔴 表だけを渡す（小図の端点の chooseAndAudit と同じ条件）。台帳のもう 1 本の書き込み経路
                // （別来訪者の控え）は表裏を確かめておらず、預かりの画像端点は裏でも返す ——
                // ここで裏の id を渡すと、拡大がそれで原図を取りに行き小図の端点の防ぎを迂回する
                if ("FRONT".equals(asString(row.get("intake_side")))) {
                    dto.setIdFrontIntakeId(asLong(row.get("id_front_intake_id")));
                }
                if (dto.getIdFrontIntakeId() != null) {
                    LocalDate expires = asDate(row.get("intake_expires_on"));
                    dto.setIdExpired(expires != null && transactedAt != null
                            && expires.isBefore(transactedAt.toLocalDate()));
                    frontDocType = asString(row.get("intake_doc_type"));
                }
            }
            case SlipIdEvidenceSql.ON_FILE -> {
                LocalDateTime since = asDateTime(row.get("on_file_since"));
                dto.setIdEvidenceAt(since);
                dto.setIdOnFileAfterTxn(since != null && transactedAt != null && since.isAfter(transactedAt));
                frontDocType = asString(row.get("file_front_doc_type"));
            }
            case SlipIdEvidenceSql.NONE -> dto.setIdBackOnly(Boolean.TRUE.equals(row.get("has_back")));
            default -> { /* 法人・販売・Excel・不明は態だけ */ }
        }
        if (SlipIdEvidenceSql.WITH_IMAGE.contains(state)) {
            dto.setIdBackViewable(backViewable(dto, frontDocType, asString(row.get("personal_back_doc_type"))));
        }
    }

    /**
     * 拡大で裏を出してよいか（規格 §2.9・§3.5）。
     *
     * @param backDocType 顧客の控えの<b>個人の枠</b>（{@code contact_id IS NULL}）の・テストでない裏の書類種別。
     *                    裏が無い／種別が分からないときは {@code null}。拡大が取りに行くのもこの 1 枚
     *                    （顧客の画像端点を担当者なしで呼ぶ ＝ 個人の枠）
     *
     * <p>🔴 番号法: マイナンバーカードの裏には個人番号が載る。だから表か裏のどちらかが
     * マイナンバーカードなら出さない。<b>裏自身の種別が分からない</b>ときも出さない ——
     * 表から推さない。控えは顧客×面×枠ごとに別々に上書きされる（{@code CustomerIdDocumentIntakeService} の upsert）ので、
     * 「マイナンバーカードを表裏で登録した後、免許証で表だけ撮り直した客」は表が免許証・裏がマイナンバーカードのままになる。
     * この取引で読んだ表（預かり）と控えの裏は、そもそも別の時に撮った物。
     * 表の種別が分からないときも出さない（安全側）。
     * 出さないときは前端が「裏面は『この客の証件をすべて見る』から」と案内する。</p>
     */
    static boolean backViewable(SlipDTO dto, String frontDocType, String backDocType) {
        if (backDocType == null || frontDocType == null) return false;
        if (MY_NUMBER.equals(frontDocType) || MY_NUMBER.equals(backDocType)) return false;
        String kind = dto.getCustomerKind() != null && !dto.getCustomerKind().isBlank()
                ? dto.getCustomerKind() : dto.getCustomerCategory();
        return !"CORPORATE".equalsIgnoreCase(kind);
    }

    // ───────────────────────── 小図 ─────────────────────────

    /** A 段で選んだ 1 枚。バイトはまだ読んでいない */
    record Target(long slipId, String evidence, String source, Long intakeId, Long documentId,
                  Long customerId, Long contactId, String docType, LocalDateTime capturedAt, String sha256) {}

    /**
     * 頁の伝票の小図（規格 §3.7）。出せる物が在る伝票だけ返る。
     *
     * @throws IllegalArgumentException 伝票が {@value #MAX_LOOKUP_IDS} 件を超える（400）
     */
    public List<SlipIdThumbDTO> thumbs(List<Long> slipIds, CurrentActor actor) {
        if (slipIds == null || slipIds.isEmpty()) return List.of();
        if (slipIds.size() > MAX_LOOKUP_IDS) throw new IllegalArgumentException(TOO_MANY);
        // 総開関を切った日は態だけで描く（前端の退路）。監査も書かない —— 何も見せていない
        if (!enabled) return List.of();
        List<Long> ids = new ArrayList<>(new LinkedHashSet<>(slipIds.stream().filter(Objects::nonNull).toList()));
        if (ids.isEmpty()) return List.of();

        // ── A 段: 短い取引。選ぶ → 監査を書く → 確定 ──
        List<Target> targets = segmentA.execute(status -> chooseAndAudit(ids, actor));
        if (targets == null || targets.isEmpty()) return List.of();

        // ── B 段: 取引の外。1 枚ずつ読んで縮めて捨てる ──
        List<SlipIdThumbDTO> out = new ArrayList<>(targets.size());
        for (Target t : targets) {
            IdImageThumbnailer.Thumb thumb = thumbOf(t);
            if (thumb == null || thumb == FAILED) continue;
            out.add(new SlipIdThumbDTO(t.slipId(), t.evidence(), t.source(), t.intakeId(), t.documentId(),
                    t.customerId(), t.contactId(), t.docType(), t.capturedAt(), t.sha256(),
                    IdImageThumbnailer.MIME, thumb.base64(), thumb.width(), thumb.height()));
        }
        return out;
    }

    /** A 段の中身。出せる 1 枚が無い伝票は落とす。1 枚も無ければ監査を書かずに空を返す */
    List<Target> chooseAndAudit(List<Long> ids, CurrentActor actor) {
        Map<Long, Map<String, Object>> byId = new HashMap<>();
        for (Map<String, Object> row : mapper.findForSlips(ids)) {
            Long id = asLong(row.get("slip_id"));
            if (id != null) byId.put(id, row);
        }
        Map<Long, Target> chosen = new LinkedHashMap<>();
        List<Long> onFileCustomers = new ArrayList<>();
        for (Long id : ids) {
            Map<String, Object> row = byId.get(id);
            if (row == null) continue;
            String state = asString(row.get("state"));
            if (SlipIdEvidenceSql.THIS_SLIP.equals(state) || SlipIdEvidenceSql.REUSED.equals(state)) {
                Long intakeId = asLong(row.get("id_front_intake_id"));
                String sha = trimmed(row.get("intake_sha256"));
                // 🔴 表だけ。台帳のもう 1 本の書き込み経路（別来訪者の控え）は表裏を確かめていない
                if (intakeId == null || sha == null || !"FRONT".equals(asString(row.get("intake_side")))) continue;
                LocalDateTime captured = asDateTime(row.get(SlipIdEvidenceSql.REUSED.equals(state)
                        ? "intake_ocr_extracted_at" : "intake_created_at"));
                chosen.put(id, new Target(id, state, SlipIdThumbDTO.SOURCE_INTAKE, intakeId, null,
                        asLong(row.get("customer_id")), null, asString(row.get("intake_doc_type")), captured, sha));
            } else if (SlipIdEvidenceSql.ON_FILE.equals(state)) {
                Long customerId = asLong(row.get("customer_id"));
                if (customerId != null && !onFileCustomers.contains(customerId)) onFileCustomers.add(customerId);
            }
        }
        if (!onFileCustomers.isEmpty()) {
            Map<Long, Map<String, Object>> fronts = new HashMap<>();
            for (Map<String, Object> doc : mapper.findFileFronts(onFileCustomers)) {
                Long cid = asLong(doc.get("customer_id"));
                if (cid != null) fronts.put(cid, doc);
            }
            for (Long id : ids) {
                Map<String, Object> row = byId.get(id);
                if (row == null || !SlipIdEvidenceSql.ON_FILE.equals(asString(row.get("state")))) continue;
                Long customerId = asLong(row.get("customer_id"));
                Map<String, Object> doc = customerId == null ? null : fronts.get(customerId);
                String sha = doc == null ? null : trimmed(doc.get("sha256"));
                Long documentId = doc == null ? null : asLong(doc.get("document_id"));
                if (sha == null || documentId == null) continue;
                chosen.put(id, new Target(id, SlipIdEvidenceSql.ON_FILE, SlipIdThumbDTO.SOURCE_DOCUMENT, null,
                        documentId, customerId, asLong(doc.get("contact_id")), asString(doc.get("doc_type")),
                        asDateTime(doc.get("created_at")), sha));
            }
        }
        // 頼まれた順に並べ直す（ON_FILE を後から足したため）。
        // 前に縮められなかった絵（壊れた・画素の予算超え。sha256 が同じなら同じ絵）は B 段で必ず飛ばすので、
        // ここで外して監査に載せない ——「出していない伝票を見た」と記録しない（規格 §5 BE-10「slip_ids ＝ 実際に出した伝票」）。
        // sha256 が B 段までの間に書き換わる競合だけは A 段で予知できず、監査に残る（出す側へは倒れない）
        List<Target> ordered = new ArrayList<>(chosen.size());
        for (Long id : ids) {
            Target t = chosen.get(id);
            if (t != null && cache.get(cacheKey(t)) != FAILED) ordered.add(t);
        }
        if (ordered.isEmpty()) return List.of();
        audit.recordThumbView(ordered.stream().map(Target::slipId).toList(), ordered.size(), ids.size(), actor);
        return ordered;
    }

    // ───────────────────────── 顧客一覧の小図 ─────────────────────────

    /**
     * 顧客管理の一覧の 1 頁の、顧客ごとの証明書の表の小図（大王 2026-10-25 問答卡②・草稿 MZ4YWvvcz6ZBP1NsjRMAeu）。
     * 証明書を持つ顧客だけ返る。「持つ」の口径は状態条（{@code CustomerDataStatusSql.ID_IMAGE_HAS}：表・非テスト）と同じで、
     * 1 人に複数あれば {@code findFileFronts} の順（個人の枠を先・新しい物）の 1 枚。
     * 段の分け方・監査の極性・控えは {@link #thumbs} と同じ（監査は CUSTOMER_THUMB_VIEW・対象は customer_ids）。
     *
     * @throws IllegalArgumentException 顧客が {@value #MAX_LOOKUP_IDS} 件を超える（400）
     */
    public List<CustomerIdThumbDTO> customerThumbs(List<Long> customerIds, CurrentActor actor) {
        if (customerIds == null || customerIds.isEmpty()) return List.of();
        if (customerIds.size() > MAX_LOOKUP_IDS) throw new IllegalArgumentException(TOO_MANY);
        if (!enabled) return List.of();
        List<Long> ids = new ArrayList<>(new LinkedHashSet<>(customerIds.stream().filter(Objects::nonNull).toList()));
        if (ids.isEmpty()) return List.of();

        // ── A 段: 短い取引。選ぶ → 監査を書く → 確定 ──
        List<Target> targets = segmentA.execute(status -> chooseCustomersAndAudit(ids, actor));
        if (targets == null || targets.isEmpty()) return List.of();

        // ── B 段: 取引の外。1 枚ずつ読んで縮めて捨てる ──
        List<CustomerIdThumbDTO> out = new ArrayList<>(targets.size());
        for (Target t : targets) {
            IdImageThumbnailer.Thumb thumb = thumbOf(t);
            if (thumb == null || thumb == FAILED) continue;
            out.add(new CustomerIdThumbDTO(t.customerId(), t.documentId(), t.contactId(), t.docType(),
                    t.capturedAt(), t.sha256(), IdImageThumbnailer.MIME, thumb.base64(), thumb.width(), thumb.height()));
        }
        return out;
    }

    /** A 段の中身。控えの無い顧客は落とす。1 人も無ければ監査を書かずに空を返す */
    List<Target> chooseCustomersAndAudit(List<Long> ids, CurrentActor actor) {
        Map<Long, Map<String, Object>> fronts = new HashMap<>();
        for (Map<String, Object> doc : mapper.findFileFronts(ids)) {
            Long cid = asLong(doc.get("customer_id"));
            if (cid != null) fronts.put(cid, doc);
        }
        List<Target> ordered = new ArrayList<>();
        for (Long id : ids) {
            Map<String, Object> doc = fronts.get(id);
            String sha = doc == null ? null : trimmed(doc.get("sha256"));
            Long documentId = doc == null ? null : asLong(doc.get("document_id"));
            if (sha == null || documentId == null) continue;
            // slipId は使わない（0）。source は DOCUMENT 固定 ＝ loadBytes は控えの表・非テストだけを読む
            Target t = new Target(0L, SlipIdEvidenceSql.ON_FILE, SlipIdThumbDTO.SOURCE_DOCUMENT, null, documentId,
                    id, asLong(doc.get("contact_id")), asString(doc.get("doc_type")), asDateTime(doc.get("created_at")), sha);
            // 前に縮められなかった絵は B 段で必ず飛ばすので監査に載せない（出していない顧客を「見た」と書かない）
            if (cache.get(cacheKey(t)) != FAILED) ordered.add(t);
        }
        if (ordered.isEmpty()) return List.of();
        audit.recordCustomerThumbView(ordered.stream().map(Target::customerId).toList(), ordered.size(), ids.size(), actor);
        return ordered;
    }

    /** 小図の控えの鍵: 元画像の sha256 ＋ 長辺 */
    private static String cacheKey(Target t) {
        return t.sha256() + ":" + IdImageThumbnailer.EDGE_PIXELS;
    }

    /** 控えに在ればそれ、無ければ 1 枚読んで縮める。sha256 が合わない（書き換わった）物は {@code null} */
    private IdImageThumbnailer.Thumb thumbOf(Target t) {
        String key = cacheKey(t);
        IdImageThumbnailer.Thumb cached = cache.get(key);
        if (cached != null) return cached;
        byte[] bytes = loadBytes(t);
        if (bytes == null) return null;
        IdImageThumbnailer.Thumb made = IdImageThumbnailer.make(bytes, maxDecodedPixels);
        if (made == null) log.debug("証明書の小図を作れなかった: source={} sha={}", t.source(), t.sha256());
        IdImageThumbnailer.Thumb value = made == null ? FAILED : made;
        cache.put(key, value);
        return value;
    }

    /** 1 枚だけ。自動確定の 1 本の問い合わせ（接続はその間だけ） */
    private byte[] loadBytes(Target t) {
        String sql = SlipIdThumbDTO.SOURCE_INTAKE.equals(t.source())
                ? "SELECT image_bytes FROM customer_id_document_intake WHERE id = ? AND side = 'FRONT' AND sha256 = ?"
                : "SELECT image_bytes FROM customer_id_documents WHERE id = ? AND side = 'FRONT' AND NOT is_test AND sha256 = ?";
        Long id = SlipIdThumbDTO.SOURCE_INTAKE.equals(t.source()) ? t.intakeId() : t.documentId();
        List<byte[]> rows = jdbc.query(sql, (rs, n) -> rs.getBytes(1), id, t.sha256());
        return rows.isEmpty() ? null : rows.get(0);
    }

    // ───────────────────────── 型の吸収 ─────────────────────────

    private static String asString(Object v) {
        if (v == null) return null;
        String s = String.valueOf(v);
        return s.isBlank() ? null : s;
    }

    /** sha256 は CHAR(64)。補白の空白を落として比べる */
    private static String trimmed(Object v) {
        String s = asString(v);
        return s == null ? null : s.trim();
    }

    private static Long asLong(Object v) {
        return v instanceof Number n ? n.longValue() : null;
    }

    private static LocalDateTime asDateTime(Object v) {
        if (v instanceof java.sql.Timestamp ts) return ts.toLocalDateTime();
        if (v instanceof LocalDateTime ldt) return ldt;
        if (v instanceof java.time.OffsetDateTime odt) return odt.toLocalDateTime();
        return null;
    }

    private static LocalDate asDate(Object v) {
        if (v instanceof java.sql.Date d) return d.toLocalDate();
        if (v instanceof LocalDate ld) return ld;
        if (v instanceof java.sql.Timestamp ts) return ts.toLocalDateTime().toLocalDate();
        return null;
    }
}
