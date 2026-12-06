package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.SlipTestScope;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 車牌の「よく使う」を<b>真のデータ</b>から出す（BOARD #45・大王 2026-09-26「按真实数据智能推荐」）。
 *
 * <p>以前は画面に 8 つの分類番号が書き込まれ（しかも 2 つの部品に同じ物が 2 つ）、「最近使った地域」は
 * その端末の localStorage だった —— 店の実際とも、目の前の客とも関係が無かった。</p>
 *
 * <p>順番: <b>その客自身の値</b>（主档の現在値 → その客の伝票で使った回数の多い順）→ <b>店全体の「最近よく使う」順</b>
 * → 足りなければ顧客の主档の多い順で穴埋め。</p>
 *
 * <p><b>店全体は伝票の使用回数を時間で薄めて数える</b>（大王 2026-10-11「经常用的放前面，不经常用的慢慢的被经常用的淘汰」・
 * 580 が常用に出ない件）。{@value #HALF_LIFE_DAYS} 日前の 1 回は今日の 1 回の半分の重さ。以前は「主档＋伝票の全期間の回数」で、
 * 昔の登録が永久に効き、今よく使う 580 が 14 位で落ちていた（本番 2026-10-11 実測: 主档込み 401 と 580 が同数 19、
 * 伝票だけなら 580 は 12 位）。作廃・テストの伝票（{@link SlipTestScope}）・空欄は数えない。</p>
 *
 * <p>⚠️ <b>統計の口径はここ 1 か所だけ</b>。足りないときの穴埋め（静的な既定の並び）は画面の側が持つ
 * （地域は裁定 44-1 の 16 件がそこに在る）。ここは実データだけを返す。</p>
 */
@Service
@RequiredArgsConstructor
public class PlateSuggestionService {

    /** 返す最大数。画面ごとに出す数はこれ以下で前端が決める（開単の車牌詳細は 18／20、他は従来の 12／16） */
    static final int CLASS_LIMIT = 18;
    static final int REGION_LIMIT = 20;
    /** 半減期（日）。この日数前の 1 回は今日の 1 回の半分に数える */
    static final int HALF_LIFE_DAYS = 30;
    /** これより古い伝票は読まない（重さ 2^-12 ≒ 0.0002 で順位にほぼ効かない・走査量の上限） */
    static final int LOOKBACK_DAYS = 365;

    /** 車番ごとの「以前登記した整套」を返す最大数（車牌詳細の窓の 1 行・50px に並ぶ数） */
    static final int COMBO_LIMIT = 4;
    /** 地域ごとの「その地域でよく使う分類番号」の最大数（分類番号の札に青い点を付ける数） */
    static final int REGION_CLASS_LIMIT = 6;

    private final JdbcTemplate jdbc;

    public record PlateSuggestions(List<String> classes, List<String> regions) {}

    /**
     * 同じ車番で以前に使われた車牌詳細の整套（地域＋分類番号＋かな）。
     *
     * @param uses     その整套で切った伝票の枚数（作廃・テストを除く）。主档だけに在れば 0
     * @param lastUsed その整套の最後の伝票の取引日。主档だけなら null
     */
    public record PlateCombo(String region, String plateClass, String kana, int uses, LocalDate lastUsed) {}

    /** 列は<b>この enum の定数だけ</b>を連結する（外から来た文字列を SQL に入れない） */
    enum Part {
        CLASS("plate_class"), REGION("plate_region");
        final String column;
        Part(String column) { this.column = column; }
    }

    @Transactional(readOnly = true)
    public PlateSuggestions suggest(Long customerId) {
        return new PlateSuggestions(rank(Part.CLASS, customerId, CLASS_LIMIT),
                rank(Part.REGION, customerId, REGION_LIMIT));
    }

    private List<String> rank(Part part, Long customerId, int limit) {
        Set<String> out = new LinkedHashSet<>();
        if (customerId != null) {
            out.addAll(own(part, customerId, limit));
        }
        if (out.size() < limit) out.addAll(recent(part, limit + out.size()));
        if (out.size() < limit) out.addAll(registered(part, limit + out.size()));
        List<String> list = new ArrayList<>(out);
        return list.size() > limit ? list.subList(0, limit) : list;
    }

    /** その客の主档の現在値を先頭に、その客の伝票で使った回数の多い順（同数なら最近） */
    private List<String> own(Part part, long customerId, int limit) {
        String c = part.column;
        return jdbc.queryForList(
                "SELECT v FROM ("
                        + " SELECT trim(" + c + ") AS v, 2147483647 AS n, now() AS last FROM customers "
                        + "  WHERE id = ? AND coalesce(trim(" + c + "), '') <> ''"
                        + " UNION ALL"
                        + " SELECT trim(" + c + "), count(*), max(transaction_date) FROM slips "
                        + "  WHERE customer_id = ? AND status <> 'VOID' AND " + SlipTestScope.NOT_TEST
                        + "  AND coalesce(trim(" + c + "), '') <> ''"
                        + "  GROUP BY trim(" + c + ")"
                        + ") x GROUP BY v ORDER BY max(n) DESC, max(last) DESC LIMIT ?",
                String.class, customerId, customerId, limit);
    }

    /**
     * 店全体の「最近よく使う」順: 伝票 1 枚の重さ ＝ 0.5^(経過日数 ÷ 半減期)。同点なら最近使った方、さらに値の順。
     *
     * <p>{@code transaction_date} は JST の壁時計（時区なし）、生産 RDS の {@code now()} は UTC なので、
     * 経過は {@code now() AT TIME ZONE 'Asia/Tokyo'} から測る（9 時間のずれで順位は変わらないが、未来日付の伝票で
     * 重さが 1 を超えないよう経過は 0 で下止めする）。</p>
     */
    private List<String> recent(Part part, int limit) {
        String c = part.column;
        return jdbc.queryForList(
                "SELECT trim(" + c + ") AS v FROM slips"
                        + " WHERE status <> 'VOID' AND " + SlipTestScope.NOT_TEST
                        + "   AND coalesce(trim(" + c + "), '') <> ''"
                        + "   AND transaction_date >= (now() AT TIME ZONE 'Asia/Tokyo') - make_interval(days => ?)"
                        + " GROUP BY trim(" + c + ")"
                        + " ORDER BY sum(power(0.5::float8, greatest(extract(epoch FROM"
                        + "            (now() AT TIME ZONE 'Asia/Tokyo') - transaction_date)::float8, 0) / (86400.0::float8 * ?))) DESC,"
                        + "          max(transaction_date) DESC, trim(" + c + ")"
                        + " LIMIT ?",
                String.class, LOOKBACK_DAYS, HALF_LIFE_DAYS, limit);
    }

    /** 穴埋め: 顧客の主档に登録された値の多い順（統合済み・テストの顧客は数えない）。伝票がまだ少ない値の受け皿 */
    private List<String> registered(Part part, int limit) {
        String c = part.column;
        return jdbc.queryForList(
                "SELECT trim(" + c + ") AS v FROM customers"
                        + " WHERE merged_into_customer_id IS NULL AND dormant_at IS NULL AND " + SlipTestScope.NOT_TEST
                        + "   AND coalesce(trim(" + c + "), '') <> ''"
                        + " GROUP BY trim(" + c + ") ORDER BY count(*) DESC, trim(" + c + ") LIMIT ?",
                String.class, limit);
    }

    /**
     * 車牌詳細の窓の「この車番は以前こう登記した」（裁定 297・大王 2026-11-19 問答卡「B 一键整套」）。
     *
     * <p>同じ車番の伝票（作廃・テスト除く）と顧客主档（統合済み・テスト除く）から、<b>3 つとも埋まった</b>整套だけを
     * 使った枚数の多い順 → 最近の順で返す。人の名前は返さない（車牌の部品だけ・認人には使わない）。
     * 店員が札を押して初めて欄に入る（自動では入れない）。</p>
     */
    @Transactional(readOnly = true)
    public List<PlateCombo> combosForPlate(String plateNo) {
        String no = plateNo == null ? "" : plateNo.trim();
        if (!no.matches("[0-9]{1,4}")) return List.of();
        String filled = " AND coalesce(trim(plate_region), '') <> '' AND coalesce(trim(plate_class), '') <> ''"
                + " AND coalesce(trim(plate_kana), '') <> ''";
        return jdbc.query(
                "SELECT r, c, k, sum(n) AS n, max(last) AS last FROM ("
                        + " SELECT trim(plate_region) AS r, trim(plate_class) AS c, trim(plate_kana) AS k,"
                        + "        count(*) AS n, max(transaction_date) AS last FROM slips"
                        + "  WHERE plate_no = ? AND status <> 'VOID' AND " + SlipTestScope.NOT_TEST + filled
                        + "  GROUP BY 1, 2, 3"
                        + " UNION ALL"
                        + " SELECT trim(plate_region), trim(plate_class), trim(plate_kana), 0, NULL FROM customers"
                        + "  WHERE plate_no = ? AND merged_into_customer_id IS NULL AND " + SlipTestScope.NOT_TEST + filled
                        + ") x GROUP BY r, c, k ORDER BY sum(n) DESC, max(last) DESC NULLS LAST, r, c, k LIMIT ?",
                (rs, i) -> {
                    java.sql.Timestamp last = rs.getTimestamp("last");
                    return new PlateCombo(rs.getString("r"), rs.getString("c"), rs.getString("k"), rs.getInt("n"),
                            last == null ? null : last.toLocalDateTime().toLocalDate());
                },
                no, no, COMBO_LIMIT);
    }

    /**
     * その地域で店全体がよく使う分類番号（{@link #recent} と同じ「時間で薄めた回数」）。車牌詳細の分類番号の札に
     * 青い点を付けるだけ —— 札の並びは変えない（裁定 111）。
     */
    @Transactional(readOnly = true)
    public List<String> classesForRegion(String region) {
        String r = region == null ? "" : region.trim();
        if (r.isEmpty() || r.length() > 10) return List.of();
        return jdbc.queryForList(
                "SELECT trim(plate_class) AS v FROM slips"
                        + " WHERE trim(plate_region) = ? AND status <> 'VOID' AND " + SlipTestScope.NOT_TEST
                        + "   AND coalesce(trim(plate_class), '') <> ''"
                        + "   AND transaction_date >= (now() AT TIME ZONE 'Asia/Tokyo') - make_interval(days => ?)"
                        + " GROUP BY trim(plate_class)"
                        + " ORDER BY sum(power(0.5::float8, greatest(extract(epoch FROM"
                        + "            (now() AT TIME ZONE 'Asia/Tokyo') - transaction_date)::float8, 0) / (86400.0::float8 * ?))) DESC,"
                        + "          max(transaction_date) DESC, trim(plate_class)"
                        + " LIMIT ?",
                String.class, r, LOOKBACK_DAYS, HALF_LIFE_DAYS, REGION_CLASS_LIMIT);
    }
}
