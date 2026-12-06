package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.SlipTestScope;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 外場の車番候補（大王 2026-10-26・草稿 TgFsvkK2GsAzGiNu3hQWVG）: 車番を打ったら、その車番で登録済みの車牌の
 * 地名・分類番号・かなを並べ、押せば 3 つが入る。🔴 <b>返すのは車牌だけ</b> —— 客の名前・住所・電話・id は返さない
 * （外場の平板は客の資料を見せない。大王「只给车牌不给客户」）。読むだけ。
 *
 * <p>出どころは PC の開単候補と同じ 2 つ: 顧客档案の車牌（統合済み・休眠を除く）と、その車番で切った伝票の車牌
 * （作廃・テストを除く）。同じ（地名・分類番号・かな）は 1 つに畳み、最後に見た順・最大 {@value #LIMIT} 件。
 * 3 つとも空の行は押しても何も入らないので出さない。0（ナンバーなし）と空は候補を引かない。</p>
 */
@Service
public class FieldPlateCandidateService {
    public static final String WIRE = "field-plate-candidates/1";
    static final int LIMIT = 8;
    private static final Pattern NUMBER = Pattern.compile("[0-9]{1,4}");
    private final JdbcTemplate jdbc;

    public FieldPlateCandidateService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    /** 1 件の候補。鍵はこの 4 つだけ（外場の解码器が厳密に比べる） */
    public static Map<String, Object> item(String number, String region, String klass, String kana) {
        var m = new LinkedHashMap<String, Object>();
        m.put("number", number); m.put("region", region); m.put("class", klass); m.put("kana", kana);
        return m;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> candidates(String number) {
        boolean blank = number == null || number.isEmpty() || "0".equals(number);
        if (!blank && !NUMBER.matcher(number).matches()) throw new FieldProtocolException(400, "INVALID_SCHEMA");
        List<Object> items = new ArrayList<>();
        // 保存済みの車号には前ゼロつき（0887）が残っているので、887 と 0887 の両方で引く（索引が効く等値のまま）
        String bare = blank ? "" : number.replaceFirst("^0+", "");
        if (bare.isEmpty()) blank = true;
        if (!blank) {
            List<String> forms = new ArrayList<>();
            for (String f = bare; f.length() <= 4; f = "0" + f) forms.add(f);
            String in = String.join(",", java.util.Collections.nCopies(forms.size(), "?"));
            List<Object> args = new ArrayList<>(forms);
            args.addAll(forms);
            for (var row : jdbc.queryForList(
                    "SELECT region, klass, kana FROM ("
                    + "SELECT TRIM(COALESCE(s.plate_region,'')) AS region, TRIM(COALESCE(s.plate_class,'')) AS klass, "
                    + "TRIM(COALESCE(s.plate_kana,'')) AS kana, s.transaction_date AS seen_at, s.id AS seen_id FROM slips s "
                    + "WHERE s.plate_no IN (" + in + ") AND COALESCE(s.status,'SAVED') <> 'VOID' AND " + SlipTestScope.NOT_TEST_S
                    + " UNION ALL "
                    + "SELECT TRIM(COALESCE(c.plate_region,'')), TRIM(COALESCE(c.plate_class,'')), TRIM(COALESCE(c.plate_kana,'')), "
                    + "COALESCE(c.last_transaction_at, c.updated_at, c.created_at), 0 FROM customers c "
                    + "WHERE c.plate_no IN (" + in + ") AND c.merged_into_customer_id IS NULL AND c.dormant_at IS NULL AND COALESCE(c.is_test, FALSE) = FALSE"
                    + ") t WHERE region <> '' OR klass <> '' OR kana <> '' "
                    + "GROUP BY region, klass, kana ORDER BY MAX(seen_at) DESC NULLS LAST, MAX(seen_id) DESC, region, klass, kana LIMIT " + LIMIT,
                    args.toArray())) {
                items.add(item(number, (String) row.get("region"), (String) row.get("klass"), (String) row.get("kana")));
            }
        }
        var reply = new LinkedHashMap<String, Object>();
        reply.put("wireVersion", WIRE);
        reply.put("items", items);
        return reply;
    }

    /**
     * この車番の下に、この車牌（地名・分類番号・かな）が既に在るか —— PC の開単頁の「外場新建」橙標（大王 11-08 卡答・D 稿 QRctRcYn）。
     * 出どころと除外は {@link #candidates} と同じ（顧客档案の車牌＝統合済み・休眠・テストを除く／その車番で切った伝票＝作廃・テストを除く）。
     * 比べるのは前後の空白を落とした 3 つの完全一致。件数の上限は付けない（候補の 8 件の外に在っても「在る」）。
     * 車番が空・0、または 3 つとも空なら印を付ける物が無いので true（「新しくない」側へ倒す）。
     */
    @Transactional(readOnly = true)
    public boolean known(String number, String region, String klass, String kana) {
        boolean blank = number == null || number.isEmpty() || "0".equals(number);
        if (!blank && !NUMBER.matcher(number).matches()) throw new FieldProtocolException(400, "INVALID_SCHEMA");
        String r = region == null ? "" : region.trim(), k = klass == null ? "" : klass.trim(), a = kana == null ? "" : kana.trim();
        String bare = blank ? "" : number.replaceFirst("^0+", "");
        if (bare.isEmpty() || (r.isEmpty() && k.isEmpty() && a.isEmpty())) return true;
        List<String> forms = new ArrayList<>();
        for (String f = bare; f.length() <= 4; f = "0" + f) forms.add(f);
        String in = String.join(",", java.util.Collections.nCopies(forms.size(), "?"));
        List<Object> args = new ArrayList<>(forms);
        args.add(r); args.add(k); args.add(a);
        args.addAll(forms);
        args.add(r); args.add(k); args.add(a);
        Boolean hit = jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM slips s WHERE s.plate_no IN (" + in + ") AND COALESCE(s.status,'SAVED') <> 'VOID' AND " + SlipTestScope.NOT_TEST_S
                + " AND TRIM(COALESCE(s.plate_region,'')) = ? AND TRIM(COALESCE(s.plate_class,'')) = ? AND TRIM(COALESCE(s.plate_kana,'')) = ?)"
                + " OR EXISTS (SELECT 1 FROM customers c WHERE c.plate_no IN (" + in + ") AND c.merged_into_customer_id IS NULL AND c.dormant_at IS NULL"
                + " AND COALESCE(c.is_test, FALSE) = FALSE"
                + " AND TRIM(COALESCE(c.plate_region,'')) = ? AND TRIM(COALESCE(c.plate_class,'')) = ? AND TRIM(COALESCE(c.plate_kana,'')) = ?)",
                Boolean.class, args.toArray());
        return Boolean.TRUE.equals(hit);
    }
}
