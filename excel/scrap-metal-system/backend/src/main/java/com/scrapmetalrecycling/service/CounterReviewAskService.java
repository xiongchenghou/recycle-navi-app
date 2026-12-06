package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * Google マップの口コミのお願い（裁定 280〔仮番〕・iPad 流程改版 ④b・草稿 H9zWrynvYZeQCMwisN5GC6）。
 *
 * <p>受付ごとに iPad へ 1 語だけ渡す。</p>
 * <ul>
 *   <li>{@value #FULL} —— 明細を確定して係員を待つ間、明細の表の席に QR つきのお願いを出す</li>
 *   <li>{@value #SMALL} —— 大きい画面は出さず、完了の画面の角に小さい QR（押せば大きくなる）</li>
 *   <li>{@value #NONE} —— 何も出さない（リンク未設定・販売の受付）</li>
 * </ul>
 *
 * <h2>誰に大きい画面を出すか（大王 2026-11-13 問答卡）</h2>
 * <p>1 人に最多 {@value #MAX_FULL} 回・前回から {@code 30} 日以上空いたときだけ。同じ人は客・車番（4 桁）・証件番号のどれかで見て、前に出した受付も数える。誰か分からない受付は小さい QR だけ（11-14 卡答）。
 * 一度出した受付は最後まで {@value #FULL} のまま —— 待っている間に版が変わって画面が入れ替わらない（裁定 111）。</p>
 *
 * <h2>🔴 数えるのは「出した」と iPad が言った時だけ</h2>
 * <p>{@value #FULL} を渡しただけでは数えない。飲み物の帯が出る受付では iPad は大きい画面を出さないので、
 * 渡した時に数えるとその客は 1 回分を見ずに失う。iPad が 3 秒出した後に {@link #markFullShown} を呼ぶ。</p>
 *
 * <p>評価と飲み物・特典は一切つながない（Google の方針・ステマ規制）。どちらの判断もここは見ない。</p>
 * <p>読めなかったら null —— お願いで営業を止めない（iPad は何も出さない）。</p>
 */
@Slf4j
@Service
public class CounterReviewAskService {

    public static final String FULL = "FULL";
    public static final String SMALL = "SMALL";
    public static final String NONE = "NONE";
    public static final int MAX_FULL = 3;
    public static final Duration GAP = Duration.ofDays(30);

    private final JdbcTemplate jdbc;
    private final Supplier<LocalDateTime> now;

    @org.springframework.beans.factory.annotation.Autowired
    public CounterReviewAskService(JdbcTemplate jdbc) {
        this(jdbc, JstBusinessDate::now);
    }

    CounterReviewAskService(JdbcTemplate jdbc, Supplier<LocalDateTime> now) {
        this.jdbc = jdbc;
        this.now = now;
    }

    /** 会社設定のリンク（空・未設定は null）。 */
    public String reviewUrl() {
        List<String> urls = jdbc.queryForList(
                "SELECT google_review_url FROM company_settings ORDER BY id LIMIT 1", String.class);
        String url = urls.isEmpty() ? null : urls.getFirst();
        return url == null || url.isBlank() ? null : url.trim();
    }

    /** この受付に何を出すか。受付が無い・読めない＝null（iPad は何も出さない）。 */
    public String askFor(UUID sessionId) {
        if (sessionId == null) return null;
        try {
            if (reviewUrl() == null) return NONE;
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT s.display_json, s.customer_id, s.plate_no, s.review_full_shown_at, "
                            + "i.doc_no, i.doc_type, "
                            + "c.google_review_full_count AS cnt, c.google_review_last_full_at AS last_at "
                            + "FROM counter_sessions s LEFT JOIN customers c ON c.id = s.customer_id "
                            + "LEFT JOIN customer_id_document_intake i ON i.id = s.intake_id WHERE s.id = ?",
                    sessionId);
            if (rows.isEmpty()) return null;
            Map<String, Object> r = rows.getFirst();
            // 結果が決まっている便は履歴を引かない（長ポーリングが毎秒ここを通る・Codex #1675 P2）
            boolean sale = CounterSessionService.saleDisplay((String) r.get("display_json"));
            boolean shown = r.get("review_full_shown_at") != null;
            if (sale || shown) return decide(sale, shown, true, 0, null, now.get());
            Long customerId = r.get("customer_id") == null ? null : ((Number) r.get("customer_id")).longValue();
            String plate = plateKey((String) r.get("plate_no"));
            String doc = CounterDocumentMatch.documentKey((String) r.get("doc_no"), (String) r.get("doc_type"));
            int count = r.get("cnt") == null ? 0 : ((Number) r.get("cnt")).intValue();
            LocalDateTime last = toLocal(r.get("last_at"));
            if (customerId != null || plate != null || doc != null) {
                History h = history(sessionId, customerId, plate, doc);
                count = Math.max(count, h.count());
                if (h.last() != null && (last == null || h.last().isAfter(last))) last = h.last();
            }
            return decide(false, false,
                    customerId != null || plate != null || doc != null,
                    count, last, now.get());
        } catch (RuntimeException e) {
            log.warn("review ask unreadable session={}: {}", sessionId, e.toString());
            return null;
        }
    }

    /** 前に大きい画面を出した受付のうち、同じ人（同じ客・同じ車番・同じ証件番号のどれか）のもの */
    record History(int count, LocalDateTime last) {}

    /**
     * 同じ人に前に大きい画面を出した受付を数える（大王 11-14 卡答「按车号和证件查这个人以前有没有被请过」）。
     *
     * <p>🔴 車番は 4 桁の数字だけ（地名・分類・かなは持たない）なので、同じ番号の別人（よくある番号・法人の 1 台を
     * 複数の運転手）も同じ人として数える —— <b>宁可少请</b>（総司令 11-14・大王の出発点は「同じ人に何度も頼まない」）。
     * 車番 0・空は鍵にしない。証件番号はマイナンバーを比べない（番号法）。テスト受付は数えない。</p>
     */
    History history(UUID sessionId, Long customerId, String plate, String doc) {
        // 候補は DB で絞る（同じ客・同じ車番の鍵・証件番号の鍵の前方一致）。最後の判定は下の Java が同じ規則で行う
        //（DB の正規化は plateKey / CounterDocumentMatch.docKey と同じ順: NFKC → 大文字 → 英数字だけ）
        String docPrefix = doc == null ? null : doc.substring(doc.indexOf(':') + 1) + "%";
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT h.customer_id, h.plate_no, h.review_full_shown_at AS at, hi.doc_no, hi.doc_type "
                        + "FROM counter_sessions h LEFT JOIN customer_id_document_intake hi ON hi.id = h.intake_id "
                        + "WHERE h.review_full_shown_at IS NOT NULL AND COALESCE(h.test_mode, FALSE) = FALSE AND h.id <> ? "
                        + "AND ((CAST(? AS BIGINT) IS NOT NULL AND h.customer_id = CAST(? AS BIGINT)) "
                        + "OR (CAST(? AS TEXT) IS NOT NULL AND ltrim(regexp_replace(normalize(h.plate_no, NFKC), '[^0-9]', '', 'g'), '0') = CAST(? AS TEXT)) "
                        + "OR (CAST(? AS TEXT) IS NOT NULL AND regexp_replace(upper(normalize(hi.doc_no, NFKC)), '[^0-9A-Z]', '', 'g') LIKE CAST(? AS TEXT)))",
                sessionId, customerId, customerId, plate, plate, docPrefix, docPrefix);
        int n = 0;
        LocalDateTime last = null;
        for (Map<String, Object> h : rows) {
            boolean same = (customerId != null && h.get("customer_id") != null
                            && customerId == ((Number) h.get("customer_id")).longValue())
                    || (plate != null && plate.equals(plateKey((String) h.get("plate_no"))))
                    || (doc != null && doc.equals(CounterDocumentMatch.documentKey((String) h.get("doc_no"), (String) h.get("doc_type"))));
            if (!same) continue;
            n++;
            LocalDateTime at = toLocal(h.get("at"));
            if (at != null && (last == null || at.isAfter(last))) last = at;
        }
        return new History(n, last);
    }

    /** 車番の鍵: 数字だけ・先頭の 0 を落とす。空・0 は鍵にしない（無車番の受付どうしを同じ人にしない） */
    static String plateKey(String plateNo) {
        if (plateNo == null) return null;
        String digits = plateNo.replaceAll("[^0-9０-９]", "");
        digits = java.text.Normalizer.normalize(digits, java.text.Normalizer.Form.NFKC).replaceFirst("^0+", "");
        return digits.isEmpty() ? null : digits;
    }

    /** 判断の本体（純関数・試験で全部の枝を踏む）。identifiable＝客・車番・証件番号のどれかで人が分かる */
    static String decide(boolean sale, boolean shownInThisSession, boolean identifiable,
                         int fullCount, LocalDateTime lastFullAt, LocalDateTime now) {
        if (sale) return NONE;
        if (shownInThisSession) return FULL;
        // 誰か分からない受付（客も車番も証件番号も無い）は数えようが無いので、大きい画面は出さず角の小さい QR だけ
        //（大王 11-14 卡答「同一个人可能会多次提醒他评价，这就出大问题了」・旧 11-10「初めての扱い＝毎回 FULL」を改める）
        if (!identifiable) return SMALL;
        if (fullCount >= MAX_FULL) return SMALL;
        if (lastFullAt != null && lastFullAt.plus(GAP).isAfter(now)) return SMALL;
        return FULL;
    }

    /**
     * iPad が大きい画面を 3 秒出した。受付に時刻を刻み、初めての刻みのときだけ客の回数を 1 足す
     * （再送・二重押しで二度数えない）。テスト受付は受付にだけ刻み、客の回数は数えない。
     *
     * @return 数えたら true（再送・別端末・テスト・客なしは false）
     */
    @Transactional
    public boolean markFullShown(UUID sessionId, UUID deviceId) {
        if (sessionId == null || deviceId == null) return false;
        LocalDateTime at = now.get();
        int stamped = jdbc.update(
                "UPDATE counter_sessions SET review_full_shown_at = ? "
                        + "WHERE id = ? AND device_id = ? AND review_full_shown_at IS NULL",
                at, sessionId, deviceId);
        if (stamped != 1) return false;
        int counted = jdbc.update(
                "UPDATE customers c SET google_review_full_count = c.google_review_full_count + 1, "
                        + "google_review_last_full_at = ? "
                        + "FROM counter_sessions s WHERE s.id = ? AND s.customer_id = c.id "
                        + "AND COALESCE(s.test_mode, FALSE) = FALSE",
                at, sessionId);
        return counted == 1;
    }

    private static LocalDateTime toLocal(Object v) {
        if (v == null) return null;
        if (v instanceof LocalDateTime l) return l;
        if (v instanceof java.sql.Timestamp t) return t.toLocalDateTime();
        return null;
    }
}
