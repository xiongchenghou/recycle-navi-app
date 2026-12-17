package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.NameSearchKey;
import com.scrapmetalrecycling.util.SlipTestScope;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 本人確認書を「探して選ぶ」（大王 2026-11-21 問答卡・D 稿 MgrHVjdQsfAcT9xKsnFztZ）。
 *
 * <p>期間でまとめて落とす口（{@link HonninKakuninBulkService}）とは別に、伝票番号・番号の範囲・電話・生年月日・
 * 証件の番号・氏名で探し、1 件ずつ選んで落とす。<b>探す相手は取引の時に残した記録</b>（台帳の写し {@code slip_legal_ledger}・
 * その取引で預かった証件の氏名・受付で客が確かめた氏名）—— 顧客の主档は後から書き換わるので使わない（画面にもそう書く）。</p>
 *
 * <p>🔴 氏名は<b>来店者でも当たる</b>: 会社の名義で売った伝票は台帳の名前が会社名なので、名義だけで探すと
 * 「その人が持ち込んだ取引」が抜ける。どの名前で当たったか分かるよう、名義と違う来店者は {@link Row#visitor} に添える。</p>
 *
 * <ul>
 *   <li><b>出せるかの判定は {@link HonninKakuninBulkService#TARGET_S} と同じ式</b>（印刷済の買取）。当たったが出せない行も
 *       理由つきで返す（作廃・売却・未印刷・伝票削除済・テスト）—— 黙って減らさない。</li>
 *   <li><b>同じ人</b>（大王 卡「按证件认，没证件按客户档案」）: 生年月日が一致し、かつ証件の番号（免許証は前 11 桁）か
 *       氏名が一致する行をつなぐ。生年月日の無い行は顧客档案でまとめ、その档案の証件つきの行が 1 人に決まるときだけ
 *       その人へ寄せる（家族が同じ档案に居る場合に混ぜない）。</li>
 *   <li>生年月日・証件の番号を読むのは本人確認書のためだけ（{@code LedgerIdFreezeColumnScopeTest} の許可リスト）。
 *       <b>証件の番号は応答に出さない</b>（探す条件として受け取るだけ）。</li>
 * </ul>
 */
@Service
public class HonninKakuninSearchService {

    /** 一度に返す行の上限。番号の範囲 10000〜15000 でも全部返せる大きさ（1 行 300 バイトほど） */
    public static final int ROW_LIMIT = 5000;

    /** 人の札（「田中 一郎 37 件」）を作るのは当たった行がこの数以下のときだけ。範囲で探したときは作らない */
    public static final int PEOPLE_ROW_LIMIT = 500;

    /** 人の上限。縦の一覧なので当たった人は全部出す（途中で黙って切ると、切られた人を選べない） */
    public static final int PEOPLE_LIMIT = PEOPLE_ROW_LIMIT;
    /** 同じ人を広げる回数の上限（档案→証件→別の档案…の連なりを辿る） */
    static final int EXPAND_ROUNDS = 4;

    /** 選んだ伝票の id で探すときの上限（人の札を押したとき） */
    public static final int IDS_LIMIT = ROW_LIMIT;

    /** 出せない理由（画面は灰色にして勾選させない） */
    public enum Reason { TEST, DELETED, VOID, SALE, UNPRINTED }

    public enum Party { INDIVIDUAL, CORPORATE }

    public enum Printed { NEVER, DONE }

    /**
     * 探す条件。どれも空なら探さない（台帳ぜんぶを返さない）。
     *
     * @param name     氏名・会社名（空白・全角半角・カナかなを気にしない）。名義か来店者のどちらかが当たればよい
     * @param phone    電話（10〜11 桁・記号は無視）
     * @param docNo    証明書の番号（免許証は前 11 桁で比べる）
     * @param docKind  証明書の種類（台帳の {@code id_doc_type} と完全一致）
     * @param noImage  証件の画像が無い行だけ
     * @param slipIds  伝票の id（人の札を押したとき）
     * @param plateNo     車番（0〜9999・先頭の 0 と記号は無視して数で比べる）
     * @param plateRegion 地名（例: 相模）
     * @param plateClass  分類番号（例: 502）
     * @param plateKana   かな（カタカナで打ってもひらがなで比べる）
     */
    public record Criteria(LocalDate from, LocalDate to, Integer noFrom, Integer noTo, String name, String phone,
                           LocalDate birth, String docNo, String docKind, Party party, Printed printed,
                           Boolean noImage, Long customerId, List<Long> slipIds,
                           String plateNo, String plateRegion, String plateClass, String plateKana) {}

    /**
     * 1 行。{@code reason} が null なら出せる。{@code personKey} は同じ人の行で同じ値（人の札が無いときは null）。
     * {@code rowId} は台帳の行の id（常に在る）。{@code slipId} は伝票を完全に消した行では null（台帳は ON DELETE SET NULL で残る）。
     * {@code lastPrintedAt/By} は本人確認書を最後に落とした（刷った）記録。
     * {@code visitor} は来店者（預かった証件・受付で確かめた氏名）。名義（{@code name}）と同じ人なら null。
     */
    public record Row(long rowId, Long slipId, int slipNo, LocalDate transactedOn, LocalDateTime transactedAt, String name,
                      String kind, String phone, LocalDate birth, String docType, boolean hasImage,
                      long amount, String items, Reason reason, LocalDateTime lastPrintedAt, String lastPrintedBy,
                      String personKey, String plate, String visitor) {}

    /**
     * 同じ人とみなした束。{@code count}/{@code slipIds} はこの検索に当たらなかった分も含めた、その人の出せる本人確認書ぜんぶ。
     * {@code matched} はこの検索で当たった行の数。
     * 同じ苗字の人を見分けるための {@code plate}（いちばん新しい車牌）・{@code otherPlates}（それ以外の車牌の数）・
     * {@code lastOn}（最後の取引日）・{@code corporate}（会社の札か）を添える（大王 2026-12-16 問答卡 A）。
     */
    public record Person(String key, String name, LocalDate birth, String phone, int count, int matched,
                         List<Long> slipIds, String plate, int otherPlates, LocalDate lastOn, boolean corporate) {}

    /** 出せなかった行の内訳（{@link Reason} ごと） */
    public record Excluded(int test, int deleted, int voided, int sale, int unprinted) {}

    /**
     * @param total       当たった行の数（上限で切る前）
     * @param eligible    そのうち出せる数
     * @param truncated   {@link #ROW_LIMIT} で切ったか
     * @param fields      使った条件の種類（監査へ書くのと同じ。値は持たない）
     * @param peopleOmitted 当たりが多くて人の札を作らなかったか
     */
    public record Result(List<Row> rows, int total, int eligible, Excluded excluded, boolean truncated,
                         List<Person> people, boolean peopleOmitted, List<String> fields) {}

    /** 出せない理由（出せるなら NULL）。合計（{@link HonninTotalsService}）も同じ判定で数える */
    static final String REASON_SQL = "CASE WHEN NOT (" + SlipTestScope.NOT_TEST_S + ") THEN 'TEST'"
            + " WHEN s.id IS NULL THEN 'DELETED'"
            + " WHEN s.status = 'VOID' THEN 'VOID'"
            + " WHEN COALESCE(s.slip_type, 'PURCHASE') <> 'PURCHASE' THEN 'SALE'"
            + " WHEN COALESCE(s.status, 'SAVED') = 'SAVED' THEN 'UNPRINTED'"
            + " END";

    /** 台帳の電話を数字だけにした式（{@link SlipSearchConditions} の電話と同じ口径） */
    private static final String PHONE_DIGITS_SQL = "regexp_replace(translate(COALESCE(l.counterparty_phone, ''),"
            + " '０１２３４５６７８９', '0123456789'), '[^0-9]', '', 'g')";

    /** 証件の番号を英数字だけにした式（{@code CounterDocumentMatch} と同じ: NFKC・大文字・英数字以外を落とす） */
    private static final String DOC_NO_SQL = "regexp_replace(upper(normalize(COALESCE(l.frozen_id_doc_no, ''), NFKC)),"
            + " '[^0-9A-Z]', '', 'g')";

    private static final String FROM = " FROM slip_legal_ledger l LEFT JOIN slips s ON s.id = l.slip_id"
            + " LEFT JOIN LATERAL (SELECT a.created_at, a.operator_name FROM slip_audit_log a"
            + "   WHERE a.slip_id = l.slip_id AND a.action = 'HONNIN_PRINT' ORDER BY a.created_at DESC LIMIT 1) p ON TRUE"
            // 来店者: その取引で預かった証件と、送信済みの受付（どちらも伝票 1 枚に高々 1 行なので件数は増えない）
            + " LEFT JOIN customer_id_document_intake vi ON vi.id = l.id_front_intake_id"
            + " LEFT JOIN counter_session_slips vx ON vx.slip_id = l.slip_id"
            + " LEFT JOIN counter_sessions vs ON vs.id = vx.session_id AND vs.status = 'COMPLETED'";

    /** 受付で客が確かめた氏名（会社の便は来店者・個人の便は本人）。控えが JSON でない・途中で切れている・\\u0000 を含む（jsonb にできない）行は無いものとして扱う */
    private static final String COUNTER_NAME_SQL = "CASE WHEN vs.submitted_json LIKE '{%}'"
            + " AND position('\\u0000' in vs.submitted_json) = 0 THEN COALESCE("
            + "NULLIF(btrim(vs.submitted_json::jsonb #>> '{declared,contact,name}'), ''),"
            + " NULLIF(btrim(vs.submitted_json::jsonb #>> '{declared,name}'), '')) END";

    /** 氏名で探す相手: 台帳の名義・預かった証件の氏名・受付で確かめた氏名 */
    private static final List<String> NAME_SOURCES = List.of("l.counterparty_name", "vi.id_name", COUNTER_NAME_SQL);

    private static final String COLUMNS = "SELECT l.id AS ledger_id, l.slip_id, l.slip_no, l.transacted_on, l.transacted_at,"
            + " l.counterparty_name, l.counterparty_kind, l.counterparty_phone, l.frozen_birth_date, l.id_doc_type,"
            + " l.frozen_id_doc_no, l.customer_id, (l.id_front_intake_id IS NOT NULL) AS has_image,"
            + " l.total_amount, l.item_summary, l.plate_region, l.plate_class, l.plate_kana, l.plate_no,"
            + " vi.id_name AS visitor_id_name, " + COUNTER_NAME_SQL + " AS visitor_counter_name,"
            + " " + REASON_SQL + " AS reason,"
            + " p.created_at AS printed_at, p.operator_name AS printed_by";

    private static final String ORDER = " ORDER BY l.transacted_at NULLS LAST, l.slip_no, l.id";

    private final JdbcTemplate jdbc;

    public HonninKakuninSearchService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** 条件の種類（監査に書く・画面の確認にも使う）。値は返さない */
    public static List<String> fields(Criteria c) {
        List<String> f = new ArrayList<>();
        if (c.from() != null || c.to() != null) f.add("DATE");
        if (c.noFrom() != null || c.noTo() != null) f.add("SLIP_NO");
        if (notBlank(c.name())) f.add("NAME");
        if (notBlank(c.phone())) f.add("PHONE");
        if (c.birth() != null) f.add("BIRTH");
        if (notBlank(c.docNo())) f.add("DOC_NO");
        if (hasPlate(c)) f.add("PLATE");
        if (notBlank(c.docKind())) f.add("DOC_KIND");
        if (c.party() != null) f.add("PARTY");
        if (c.printed() != null) f.add("PRINTED");
        if (Boolean.TRUE.equals(c.noImage())) f.add("NO_IMAGE");
        if (c.customerId() != null) f.add("CUSTOMER");
        if (c.slipIds() != null && !c.slipIds().isEmpty()) f.add("PERSON");
        return f;
    }

    @Transactional(readOnly = true)
    public Result search(Criteria c) {
        if (c == null) throw new IllegalArgumentException("条件を 1 つ以上入れてください");
        List<String> fields = fields(c);
        // 絞り込みだけ（印刷済か・画像なし・種別・個人法人）では探さない —— 台帳ぜんぶになる
        if (fields.stream().allMatch(f -> Set.of("PRINTED", "NO_IMAGE", "DOC_KIND", "PARTY").contains(f))) {
            throw new IllegalArgumentException("伝票番号・期間・車番・氏名・電話・生年月日・証明書の番号のどれかを入れてください");
        }
        List<Object> args = new ArrayList<>();
        String where = where(c, args);

        List<Map<String, Object>> raw = jdbc.queryForList(COLUMNS + FROM + where + ORDER + " LIMIT " + (ROW_LIMIT + 1),
                args.toArray());
        boolean truncated = raw.size() > ROW_LIMIT;
        if (truncated) raw = raw.subList(0, ROW_LIMIT);

        Map<String, Integer> reasons = new HashMap<>();
        int total = 0;
        for (Map<String, Object> r : jdbc.queryForList(
                "SELECT " + REASON_SQL + " AS reason, count(*) AS n" + FROM + where + " GROUP BY 1", args.toArray())) {
            int n = ((Number) r.get("n")).intValue();
            total += n;
            reasons.merge(String.valueOf(r.get("reason")), n, Integer::sum);
        }
        Excluded excluded = new Excluded(reasons.getOrDefault("TEST", 0), reasons.getOrDefault("DELETED", 0),
                reasons.getOrDefault("VOID", 0), reasons.getOrDefault("SALE", 0), reasons.getOrDefault("UNPRINTED", 0));
        int eligible = reasons.getOrDefault("null", 0);   // 出せる行は理由が NULL

        boolean peopleOmitted = raw.size() > PEOPLE_ROW_LIMIT;
        Map<Long, String> personOf = new HashMap<>();
        List<Person> people = peopleOmitted || raw.isEmpty() ? List.of() : people(raw, personOf, c);

        List<Row> rows = raw.stream().map(r -> row(r, personOf.get(rowId(r)))).toList();
        return new Result(rows, total, eligible, excluded, truncated, people, peopleOmitted, fields);
    }

    // ───────── 条件 ─────────

    private static String where(Criteria c, List<Object> args) {
        StringBuilder w = new StringBuilder(" WHERE " + HonninKakuninScope.IN_SCOPE_L);
        if (c.from() != null) { w.append(" AND l.transacted_on >= ?"); args.add(c.from()); }
        if (c.to() != null) { w.append(" AND l.transacted_on <= ?"); args.add(c.to()); }
        if (c.from() != null && c.to() != null && c.to().isBefore(c.from())) {
            throw new IllegalArgumentException("取引日の終わりが始まりより前です");
        }
        if (c.noFrom() != null && c.noTo() != null && c.noTo() < c.noFrom()) {
            throw new IllegalArgumentException("伝票番号の終わりが始まりより小さいです");
        }
        if (c.noFrom() != null) { w.append(" AND l.slip_no >= ?"); args.add(c.noFrom()); }
        if (c.noTo() != null) { w.append(" AND l.slip_no <= ?"); args.add(c.noTo()); }
        if (notBlank(c.name())) {
            List<String> patterns = NameSearchKey.likePatterns(c.name());
            if (patterns.isEmpty()) throw new IllegalArgumentException("氏名・会社名を入れてください");
            // どれか 1 つの名前が、打った語を全部含むこと（別々の名前に語が散らばって当たるのは別人なので当てない）
            List<String> any = new ArrayList<>();
            for (String source : NAME_SOURCES) {
                String key = NameSearchKey.SQL_KEY_HEAD + "COALESCE(" + source + ", '')" + NameSearchKey.SQL_KEY_TAIL;
                any.add("(" + String.join(" AND ", java.util.Collections.nCopies(patterns.size(), key + " LIKE ?")) + ")");
                args.addAll(patterns);
            }
            w.append(" AND (").append(String.join(" OR ", any)).append(")");
        }
        if (notBlank(c.phone())) {
            String digits = SlipSearchConditions.normalizePhone(c.phone());
            if (digits == null) throw new IllegalArgumentException("電話番号を入れてください");
            w.append(" AND ").append(PHONE_DIGITS_SQL).append(" = ?");
            args.add(digits);
        }
        if (c.birth() != null) { w.append(" AND l.frozen_birth_date = ?"); args.add(c.birth()); }
        if (notBlank(c.docNo())) {
            String n = docNoKey(c.docNo());
            if (n.length() < 4) throw new IllegalArgumentException("証明書の番号は 4 文字以上入れてください");
            if (n.matches("\\d{11,12}")) {
                // 免許証: 12 桁目は再交付の回数なので前 11 桁で比べる（CounterDocumentMatch と同じ）
                w.append(" AND left(").append(DOC_NO_SQL).append(", 11) = ? AND ").append(DOC_NO_SQL).append(" ~ '^[0-9]{12}$'");
                args.add(n.substring(0, 11));
            } else {
                w.append(" AND ").append(DOC_NO_SQL).append(" = ?");
                args.add(n);
            }
        }
        if (notBlank(c.plateNo())) {
            String digits = plateNoKey(c.plateNo());
            if (digits == null) throw new IllegalArgumentException("車番は 1〜4 桁の数字で入れてください");
            w.append(" AND ").append(PLATE_NO_SQL).append(" = ?");
            args.add(Integer.parseInt(digits));
        }
        if (notBlank(c.plateRegion())) {
            // 袖ヶ浦は大きい「ケ」でも記録・入力される（plateValidation の注記）。両側を「ヶ」へ寄せて比べる
            w.append(" AND translate(normalize(btrim(COALESCE(l.plate_region, '')), NFKC), 'ケ', 'ヶ') = ?");
            args.add(nfkc(c.plateRegion()).replace('ケ', 'ヶ'));
        }
        if (notBlank(c.plateClass())) {
            w.append(" AND regexp_replace(upper(normalize(COALESCE(l.plate_class, ''), NFKC)), '[^0-9A-Z]', '', 'g') = ?");
            args.add(docNoKey(c.plateClass()));
        }
        if (notBlank(c.plateKana())) {
            w.append(" AND normalize(btrim(COALESCE(l.plate_kana, '')), NFKC) = ?");
            args.add(hiragana(nfkc(c.plateKana())));
        }
        if (notBlank(c.docKind())) { w.append(" AND l.id_doc_type = ?"); args.add(c.docKind().trim()); }
        if (c.party() != null) { w.append(" AND l.counterparty_kind = ?"); args.add(c.party().name()); }
        if (c.printed() == Printed.NEVER) w.append(" AND p.created_at IS NULL");
        if (c.printed() == Printed.DONE) w.append(" AND p.created_at IS NOT NULL");
        if (Boolean.TRUE.equals(c.noImage())) w.append(" AND l.id_front_intake_id IS NULL");
        if (c.customerId() != null) { w.append(" AND l.customer_id = ?"); args.add(c.customerId()); }
        if (c.slipIds() != null && !c.slipIds().isEmpty()) {
            if (c.slipIds().size() > IDS_LIMIT) throw new IllegalArgumentException("一度に探せる伝票は " + IDS_LIMIT + " 件までです");
            w.append(" AND l.slip_id = ANY(?::bigint[])");
            args.add(pgArray(c.slipIds().stream().filter(java.util.Objects::nonNull).map(String::valueOf).toList()));
        }
        return w.toString();
    }

    /** 台帳の車番を数にした式（全角・記号・先頭の 0 を気にしない。数字が無ければ NULL で当たらない） */
    private static final String PLATE_NO_SQL = "NULLIF(regexp_replace(translate(COALESCE(l.plate_no, ''),"
            + " '０１２３４５６７８９', '0123456789'), '[^0-9]', '', 'g'), '')::bigint";

    private static boolean hasPlate(Criteria c) {
        return notBlank(c.plateNo()) || notBlank(c.plateRegion()) || notBlank(c.plateClass()) || notBlank(c.plateKana());
    }

    /** 車番を数字だけにする。1〜4 桁でなければ null */
    static String plateNoKey(String raw) {
        String d = Normalizer.normalize(raw, Normalizer.Form.NFKC).replaceAll("[^0-9]", "");
        return d.matches("\\d{1,4}") ? d : null;
    }

    private static String nfkc(String raw) {
        return Normalizer.normalize(raw.trim(), Normalizer.Form.NFKC);
    }

    /** カタカナをひらがなへ（車牌のかなはひらがなで記録している） */
    static String hiragana(String s) {
        StringBuilder b = new StringBuilder(s.length());
        for (char ch : s.toCharArray()) b.append(ch >= 'ァ' && ch <= 'ヶ' ? (char) (ch - 0x60) : ch);
        return b.toString();
    }

    /** 一覧に出す車牌「相模 502 さ 4753」。何も無ければ null */
    static String plateText(Object region, Object cls, Object kana, Object no) {
        String t = java.util.stream.Stream.of(region, cls, kana, no)
                .map(o -> o == null ? "" : o.toString().trim()).filter(x -> !x.isEmpty())
                .collect(java.util.stream.Collectors.joining(" "));
        return t.isEmpty() ? null : t;
    }

    /** 証件の番号の比べる形（NFKC・大文字・英数字だけ）。SQL の {@link #DOC_NO_SQL} と同じ */
    static String docNoKey(String raw) {
        return Normalizer.normalize(raw, Normalizer.Form.NFKC).toUpperCase(Locale.ROOT).replaceAll("[^0-9A-Z]", "");
    }

    // ───────── 同じ人 ─────────

    /**
     * 当たった行の人を、その人の他の行まで広げて束ねる。広げる範囲は「同じ生年月日」か「同じ顧客档案」の行だけ
     * （同じ人の行は必ずどちらかを共有する）。数えるのは出せる行だけ —— 札の「37 件」は落とせる本人確認書の数。
     * 1 回広げただけでは「生年月日の無い行 → 档案 → その档案の証件 → 別の档案」の先が欠け、入口によって件数が変わるので、
     * 当たった人の束から新しい生年月日・档案が出なくなるまで（最大 {@value #EXPAND_ROUNDS} 回）広げる。
     * 同じ生年月日で拾っただけの別人の束からは広げない。行の鍵は台帳の行 id（伝票を消した行は slip_id が無い）。
     */
    private List<Person> people(List<Map<String, Object>> matched, Map<Long, String> personOf, Criteria c) {
        Set<Long> matchedIds = new HashSet<>();
        Map<Long, Map<String, Object>> all = new LinkedHashMap<>();
        for (Map<String, Object> r : matched) {
            matchedIds.add(rowId(r));
            all.put(rowId(r), r);
        }
        Set<LocalDate> births = new HashSet<>();
        Set<Long> customers = new HashSet<>();
        Collection<Map<String, Object>> seeds = matched;
        Map<String, List<Map<String, Object>>> groups;
        for (int round = 1; ; round++) {
            Set<LocalDate> newBirths = new HashSet<>();
            Set<Long> newCustomers = new HashSet<>();
            for (Map<String, Object> r : seeds) {
                LocalDate b = date(r.get("frozen_birth_date"));
                if (b != null && births.add(b)) newBirths.add(b);
                if (r.get("customer_id") != null && customers.add(((Number) r.get("customer_id")).longValue())) {
                    newCustomers.add(((Number) r.get("customer_id")).longValue());
                }
            }
            boolean grew = !newBirths.isEmpty() || !newCustomers.isEmpty();
            if (grew) {
                for (Map<String, Object> r : jdbc.queryForList(COLUMNS + FROM
                                + " WHERE " + HonninKakuninScope.IN_SCOPE_L
                                + " AND (l.frozen_birth_date = ANY(?::date[]) OR l.customer_id = ANY(?::bigint[]))" + ORDER,
                        pgArray(newBirths.stream().map(LocalDate::toString).toList()),
                        pgArray(newCustomers.stream().map(String::valueOf).toList()))) {
                    all.putIfAbsent(rowId(r), r);
                }
            }
            groups = group(all);
            if (!grew || round >= EXPAND_ROUNDS) break;
            List<Map<String, Object>> next = new ArrayList<>();
            for (List<Map<String, Object>> g : groups.values()) {
                if (g.stream().anyMatch(r -> matchedIds.contains(rowId(r)))) next.addAll(g);
            }
            seeds = next;
        }

        List<Person> out = new ArrayList<>();
        for (List<Map<String, Object>> found : groups.values()) {
            // 当たった行・広げた行の順で入っているので、「いちばん新しい」を取る前に取引日の順へ並べ直す
            List<Map<String, Object>> g = found.stream().sorted(Comparator
                    .comparing((Map<String, Object> r) -> date(r.get("transacted_on")), Comparator.nullsFirst(Comparator.naturalOrder()))
                    .thenComparing(r -> ((Number) r.get("slip_no")).intValue())).toList();
            List<Map<String, Object>> hits = g.stream().filter(r -> matchedIds.contains(rowId(r))).toList();
            int hit = hits.size();
            if (hit == 0) continue;   // 広げた先で拾っただけの別人
            String key = "P" + g.stream().mapToLong(HonninKakuninSearchService::rowId).min().orElseThrow();
            g.forEach(r -> personOf.put(rowId(r), key));
            List<Long> eligibleIds = g.stream().filter(r -> r.get("reason") == null && r.get("slip_id") != null)
                    .map(r -> ((Number) r.get("slip_id")).longValue()).toList();
            // 札の名前は当たった行の、当たった名前から取る: 会社の用で来た人を個人名で探して、札に会社名が出ないように
            String name = mostFrequent(hits, r -> matchedName(r, c));
            List<String> plates = platesNewestFirst(g);
            out.add(new Person(key, name != null ? name : mostFrequent(g, HonninKakuninSearchService::ledgerName), firstBirth(g), latestPhone(g),
                    eligibleIds.size(), hit, eligibleIds, plates.isEmpty() ? null : plates.get(0),
                    Math.max(0, plates.size() - 1), date(g.get(g.size() - 1).get("transacted_on")),
                    hits.stream().allMatch(r -> corporate(r) && java.util.Objects.equals(matchedName(r, c), ledgerName(r)))));
        }
        out.sort(Comparator.comparingInt(Person::matched).reversed().thenComparing(Comparator.comparingInt(Person::count).reversed()));
        return out.size() > PEOPLE_LIMIT ? out.subList(0, PEOPLE_LIMIT) : out;
    }

    /** 行を同じ人ごとに束ねる（証件・生年月日＋氏名でつなぎ、生年月日の無い行は同じ档案の同じ名前の人へ寄せる） */
    private static Map<String, List<Map<String, Object>>> group(Map<Long, Map<String, Object>> all) {
        UnionFind uf = new UnionFind();
        for (Map.Entry<Long, Map<String, Object>> e : all.entrySet()) {
            Map<String, Object> r = e.getValue();
            String self = "S" + e.getKey();
            uf.add(self);
            LocalDate b = date(r.get("frozen_birth_date"));
            if (b != null) {
                String doc = docKey((String) r.get("frozen_id_doc_no"));
                if (doc != null) uf.union(self, "B" + b + "|D" + doc);
                String nameKey = NameSearchKey.key(ledgerName(r));
                if (!nameKey.isEmpty()) uf.union(self, "B" + b + "|N" + nameKey);
                for (String visitor : samePersonNames(r)) uf.union(self, "B" + b + "|N" + NameSearchKey.key(visitor));
            }
        }
        // 生年月日の無い行は档案の中で名前ごとにまとめ、同じ名前の証件つきの人が 1 人に決まるときだけその人へ寄せる。
        // 🔴 档案が同じというだけで寄せない: 個人の档案に会社名の伝票が混ざると、その人の札を押して無関係な会社が並んだ（大王 2026-12-16）
        Map<Long, Set<String>> namesByCustomer = new HashMap<>();
        Map<String, Set<String>> personsByFileName = new HashMap<>();
        for (Map.Entry<Long, Map<String, Object>> e : all.entrySet()) {
            Map<String, Object> r = e.getValue();
            if (r.get("customer_id") == null) continue;
            long customer = ((Number) r.get("customer_id")).longValue();
            if (corporate(r)) {   // 会社の档案の中の来店者（証件つき）
                if (date(r.get("frozen_birth_date")) == null) continue;
                for (String visitor : visitorNames(r)) {
                    personsByFileName.computeIfAbsent(customer + "|V" + NameSearchKey.key(visitor), k -> new HashSet<>())
                            .add(uf.find("S" + e.getKey()));
                }
                continue;
            }
            String name = fileNameKey(r);
            namesByCustomer.computeIfAbsent(customer, k -> new HashSet<>()).add(name);
            if (date(r.get("frozen_birth_date")) != null) {
                personsByFileName.computeIfAbsent(customer + "|" + name, k -> new HashSet<>()).add(uf.find("S" + e.getKey()));
            }
        }
        for (Map.Entry<Long, Map<String, Object>> e : all.entrySet()) {
            Map<String, Object> r = e.getValue();
            if (r.get("customer_id") == null || date(r.get("frozen_birth_date")) != null) continue;
            long customer = ((Number) r.get("customer_id")).longValue();
            String self = "S" + e.getKey();
            if (corporate(r)) {
                // 証件の無い会社の伝票は会社の档案でまとめる。来店者が分かる行だけ、同じ会社の同じ来店者へ寄せる
                List<String> visitors = visitorNames(r);
                if (visitors.isEmpty()) {
                    uf.union(self, "C" + customer + "|CORPORATE");
                    continue;
                }
                String visitor = "V" + NameSearchKey.key(visitors.get(0));
                uf.union(self, "C" + customer + "|" + visitor);
                Set<String> persons = personsByFileName.get(customer + "|" + visitor);
                if (persons != null && persons.size() == 1) uf.union(self, persons.iterator().next());
                continue;
            }
            String name = fullName(fileNameKey(r), namesByCustomer.get(customer));
            uf.union(self, "C" + customer + "|N" + name);
            Set<String> persons = personsByFileName.get(customer + "|" + name);
            if (persons != null && persons.size() == 1) uf.union(self, persons.iterator().next());
        }
        Map<String, List<Map<String, Object>>> groups = new LinkedHashMap<>();
        for (Map.Entry<Long, Map<String, Object>> e : all.entrySet()) {
            groups.computeIfAbsent(uf.find("S" + e.getKey()), k -> new ArrayList<>()).add(e.getValue());
        }
        return groups;
    }

    /** 会社の伝票か。区分が「個人」のままの古い行でも、名前に法人格の表記が在れば会社と見る */
    private static boolean corporate(Map<String, Object> r) {
        return "CORPORATE".equals(r.get("counterparty_kind"))
                || CustomerCategoryResolver.isCorporate(null, (String) r.get("counterparty_name"), null);
    }

    /** 苗字だけ（または空）の名前を、同じ档案でそれに続く名前が 1 つに決まるときだけその名前と読む。決まらなければそのまま */
    private static String fullName(String name, Set<String> namesInFile) {
        List<String> longer = namesInFile.stream().filter(n -> n.startsWith(name))
                .filter(n -> namesInFile.stream().noneMatch(m -> m.length() > n.length() && m.startsWith(n))).toList();
        return longer.size() == 1 ? longer.get(0) : name;
    }

    /** 台帳の行 id（伝票を消しても残る・slip_id は null になり得る） */
    private static long rowId(Map<String, Object> r) {
        return ((Number) r.get("ledger_id")).longValue();
    }

    /** 同じ人をつなぐ証件の鍵（免許証は前 11 桁・形の合わない番号は使わない） */
    private static String docKey(String docNo) {
        if (docNo == null) return null;
        String n = docNoKey(docNo);
        if (n.matches("\\d{12}")) return "L" + n.substring(0, 11);
        return n.length() >= 6 ? "X" + n : null;
    }

    private static String ledgerName(Map<String, Object> r) {
        String n = (String) r.get("counterparty_name");
        return notBlank(n) ? n.trim() : null;
    }

    /** 来店者の名前（受付で確かめた氏名 → 証件の氏名）。名義と同じ名前・重なる名前は入れない */
    private static List<String> visitorNames(Map<String, Object> r) {
        Set<String> seen = new HashSet<>();
        seen.add("");
        seen.add(NameSearchKey.key(ledgerName(r)));   // 名義が空なら "" と重なる（Set.of は重複で落ちる）
        List<String> out = new ArrayList<>();
        for (String column : List.of("visitor_counter_name", "visitor_id_name")) {
            String n = (String) r.get(column);
            if (notBlank(n) && seen.add(NameSearchKey.key(n))) out.add(n.trim());
        }
        return out;
    }

    /**
     * この行の本人の名前として使ってよい来店者の名前。会社の行は来店者ぜんぶ。個人の行は名義の続き（苗字だけの台帳など）のときだけ ——
     * 名義と別人の名前まで使うと、顧客を選び間違えた伝票 1 枚が橋になって、別の 2 人が 1 枚の札にまとまる。
     */
    private static List<String> samePersonNames(Map<String, Object> r) {
        if (corporate(r)) return visitorNames(r);
        String key = NameSearchKey.key(ledgerName(r));
        return visitorNames(r).stream().filter(v -> NameSearchKey.key(v).startsWith(key)).toList();
    }

    /** 個人の行の名前の鍵。台帳が苗字だけで、来店者の名前がその続きまで持っていればそちらを使う */
    private static String fileNameKey(Map<String, Object> r) {
        String key = NameSearchKey.key(ledgerName(r));
        return visitorNames(r).stream().map(NameSearchKey::key).filter(v -> !key.isEmpty() && v.startsWith(key))
                .findFirst().orElse(key);
    }

    /**
     * 札に書く、この行の人の名前。氏名で探したなら当たった方（名義が先・個人の行の証件が別人の名前なら名義のまま）、来店者本人の物（生年月日・証件の番号）で探したなら来店者。
     */
    private static String matchedName(Map<String, Object> r, Criteria c) {
        String ledger = ledgerName(r);
        List<String> visitors = samePersonNames(r);
        if (visitors.isEmpty()) return ledger;
        if (notBlank(c.name())) {
            return NameSearchKey.matches(ledger, c.name()) ? ledger
                    : visitors.stream().filter(v -> NameSearchKey.matches(v, c.name())).findFirst().orElse(ledger);
        }
        return (c.birth() != null || notBlank(c.docNo())) && corporate(r) ? visitors.get(0) : ledger;
    }

    private static String mostFrequent(List<Map<String, Object>> g, java.util.function.Function<Map<String, Object>, String> nameOf) {
        Map<String, Integer> freq = new LinkedHashMap<>();
        for (int i = g.size() - 1; i >= 0; i--) {   // 同数なら新しい方
            String n = nameOf.apply(g.get(i));
            if (n != null) freq.merge(n, 1, Integer::sum);
        }
        return freq.entrySet().stream().max(Map.Entry.comparingByValue()).map(Map.Entry::getKey).orElse(null);
    }

    private static LocalDate firstBirth(List<Map<String, Object>> g) {
        for (int i = g.size() - 1; i >= 0; i--) {
            LocalDate b = date(g.get(i).get("frozen_birth_date"));
            if (b != null) return b;
        }
        return null;
    }

    private static String latestPhone(List<Map<String, Object>> g) {
        for (int i = g.size() - 1; i >= 0; i--) {
            String p = (String) g.get(i).get("counterparty_phone");
            if (notBlank(p)) return p.trim();
        }
        return null;
    }

    /** 使った車牌を新しい順に（重複なし） */
    private static List<String> platesNewestFirst(List<Map<String, Object>> g) {
        Set<String> plates = new java.util.LinkedHashSet<>();
        for (int i = g.size() - 1; i >= 0; i--) {
            Map<String, Object> r = g.get(i);
            String p = plateText(r.get("plate_region"), r.get("plate_class"), r.get("plate_kana"), r.get("plate_no"));
            if (p != null) plates.add(p);
        }
        return new ArrayList<>(plates);
    }

    private static Row row(Map<String, Object> r, String personKey) {
        Object reason = r.get("reason");
        Object at = r.get("transacted_at");
        Object printedAt = r.get("printed_at");
        return new Row(rowId(r), r.get("slip_id") == null ? null : ((Number) r.get("slip_id")).longValue(),
                ((Number) r.get("slip_no")).intValue(),
                date(r.get("transacted_on")),
                at instanceof Timestamp t ? t.toLocalDateTime() : null,
                (String) r.get("counterparty_name"), (String) r.get("counterparty_kind"),
                (String) r.get("counterparty_phone"), date(r.get("frozen_birth_date")),
                (String) r.get("id_doc_type"), Boolean.TRUE.equals(r.get("has_image")),
                r.get("total_amount") == null ? 0 : ((Number) r.get("total_amount")).longValue(),
                (String) r.get("item_summary"),
                reason == null ? null : Reason.valueOf(reason.toString()),
                printedAt instanceof Timestamp t ? t.toLocalDateTime() : null,
                (String) r.get("printed_by"), personKey,
                plateText(r.get("plate_region"), r.get("plate_class"), r.get("plate_kana"), r.get("plate_no")),
                visitorNames(r).isEmpty() ? null : String.join("／", visitorNames(r)));
    }

    private static LocalDate date(Object o) {
        if (o == null) return null;
        if (o instanceof java.sql.Date d) return d.toLocalDate();
        if (o instanceof LocalDate d) return d;
        return LocalDate.parse(o.toString());
    }

    /** 配列の文字表現（{@code SlipAgentPrintJobService} と同じ作り）。中身は数字と ISO の日付だけ */
    private static String pgArray(List<String> values) {
        return "{" + String.join(",", values) + "}";
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
    }

    /** 文字列の節点を束ねる素朴な union-find（行数は {@link #PEOPLE_ROW_LIMIT} 由来で小さい） */
    private static final class UnionFind {
        private final Map<String, String> parent = new HashMap<>();

        void add(String a) { parent.putIfAbsent(a, a); }

        String find(String a) {
            add(a);
            String root = a;
            while (!root.equals(parent.get(root))) root = parent.get(root);
            while (!a.equals(root)) {
                String next = parent.get(a);
                parent.put(a, root);
                a = next;
            }
            return root;
        }

        void union(String a, String b) {
            String ra = find(a), rb = find(b);
            if (!ra.equals(rb)) parent.put(ra.compareTo(rb) < 0 ? rb : ra, ra.compareTo(rb) < 0 ? ra : rb);
        }
    }
}
