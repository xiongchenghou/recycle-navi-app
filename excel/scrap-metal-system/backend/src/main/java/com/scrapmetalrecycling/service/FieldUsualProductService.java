package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.SlipTestScope;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 外場の品目選び「この車のいつもの」（大王 2026-10-31 問答卡・裁定 132 の一屏を覆す）: 首頁の上に 6 つの大きい釦、
 * 下に 12 の大分類・検索欄なし。ここはその上の 6 つの材料を返すだけ（読むだけ・移行なし）。
 *
 * <ul>
 *   <li>{@code vehicle}: この車の最近 {@value #RECENT_VISITS} 枚の買取伝票に出た品目。「この車」＝伝票の車号が一致する伝票
 *       ＋主档の車号が一致する客の伝票（統合済み・休眠・テストの客は除く）。</li>
 *   <li>{@code shop}: 全店の直近 {@value #SHOP_DAYS} 日の買取伝票で多い品目。車番が無い／履歴が無いとき外場がこちらを使う。</li>
 * </ul>
 * 数えるのは<b>伝票の枚数</b>（同じ伝票に同じ品目が 2 行あっても 1）。作廃・テスト伝票、品目の無い行（手打ち品名）、
 * 停止した商品、控えの品名が商品の名前と違う行（VBA 経路の偽 id・改名前の行）は数えない —— 外場の catalog に無い／違う品目を返さないため。並びは 枚数の多い順 → 最後に出た新しい順 → id。
 * 返すのは productId と枚数だけ（名前は外場が catalog で引く。客の資料は返さない）。
 *
 * <p><b>{@code v=2}（手套版の 12 格・大王 2026-11-10 問答卡 Q1「本車優先・全店の近 8 週の小秤常用で 12 格まで埋める」）</b>:
 * {@code vehicle} は上と同じ（秤で絞らない・最大 {@value #LIMIT}）。{@code shop} だけ変わる ——
 * 直近 {@value #SHOP_DAYS_V2} 日・<b>小秤の行だけ</b>・最大 {@value #SHOP_LIMIT_V2}（外場が車の分と重なりを除いて 12 格を埋める余り）。
 * 「小秤の行」＝皮重 {@value #SMALL_TARE_KG}kg 未満 かつ 重さ {@value #SMALL_WEIGHT_KG}kg 未満。
 * 🔴 この 3 つの数は<b>実装口径</b>（2.0 2026-11-10 放行）: 上線後の実数（取証では小秤 62.2%／69.0%）と合わなければ変えてよい。
 * {@code v} を付けない聞き方は今までどおり（旧い外場の画面を 1 つも変えない）。知らない {@code v} は 400。
 */
@Service
public class FieldUsualProductService {
    public static final String WIRE = "field-usual-products/1";
    public static final String WIRE_V2 = "field-usual-products/2";
    static final int LIMIT = 6;
    static final int RECENT_VISITS = 5;
    static final int SHOP_DAYS = 90;
    static final int SHOP_DAYS_V2 = 56;
    static final int SHOP_LIMIT_V2 = 24;
    static final int SMALL_TARE_KG = 500;
    static final int SMALL_WEIGHT_KG = 1500;
    // 正味だけ直接入れた行は総重量が 0（CLAUDE.md「重量の集計は net_weight を読む」）—— 総重量と正味の大きいほうで見る
    private static final String SMALL_SCALE_ROW = "AND COALESCE(si.empty_weight, 0) < " + SMALL_TARE_KG
            + " AND GREATEST(COALESCE(si.gross_weight, 0), COALESCE(si.net_weight, 0)) < " + SMALL_WEIGHT_KG + " ";
    private static final Pattern NUMBER = Pattern.compile("[0-9]{1,4}");
    // 明日以降の日付の伝票は数えない（VBA 同期は未来の取引日も受けて保存する）—— 上界は 1 つ目の ?
    private static final String LIVE_SLIP = "s.slip_type = 'PURCHASE' AND COALESCE(s.status,'SAVED') <> 'VOID' AND " + SlipTestScope.NOT_TEST_S
            + " AND s.transaction_date < CAST(? AS timestamp)";
    private static final String COUNT_ITEMS =
            "SELECT si.product_id AS product_id, COUNT(DISTINCT s.id) AS n, MAX(s.transaction_date) AS last_at, MAX(s.id) AS last_id "
            + "FROM slip_items si JOIN products p ON p.id = si.product_id AND p.is_active = TRUE "
            // VBA 経路の行は Excel の品目コードを product_id に入れていて、別の商品の id と偶然重なる（V38 の注記）—— 控えの品名も一致する行だけ数える
            + "AND translate(COALESCE(si.product_name,''),'():','（）：') = translate(p.name,'():','（）：') "
            // ゴミ代は slip_off_charges で品目ではない（裁定 151）—— 万一ゴミという名の商品が在っても上段に出さない
            + "AND p.name NOT LIKE '%%ゴミ%%' "
            // 1 つ目＝行の追加条件（無し／小秤の行だけ）・2 つ目＝数える伝票・3 つ目＝件数
            + "%s"
            + "JOIN (%s) s ON s.id = si.slip_id "
            + "GROUP BY si.product_id ORDER BY n DESC, last_at DESC NULLS LAST, last_id DESC, si.product_id LIMIT %d";
    private final JdbcTemplate jdbc;

    public FieldUsualProductService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional(readOnly = true)
    public Map<String, Object> usual(String number, String v) { return usual(number, v, JstBusinessDate.today()); }

    @Transactional(readOnly = true)
    Map<String, Object> usual(String number, String v, LocalDate today) {
        if (v != null && !"2".equals(v)) throw new FieldProtocolException(400, "INVALID_SCHEMA");
        boolean v2 = v != null;
        boolean blank = number == null || number.isEmpty() || "0".equals(number);
        if (!blank && !NUMBER.matcher(number).matches()) throw new FieldProtocolException(400, "INVALID_SCHEMA");
        String bare = blank ? "" : number.replaceFirst("^0+", "");
        LocalDateTime tomorrow = today.plusDays(1).atStartOfDay();
        List<Object> vehicle = new ArrayList<>();
        if (!bare.isEmpty()) {
            // 保存済みの車号には前ゼロつき（0887）が残っているので 887 と 0887 の両方で引く（FieldPlateCandidateService と同じ）
            List<String> forms = new ArrayList<>();
            for (String f = bare; f.length() <= 4; f = "0" + f) forms.add(f);
            String in = String.join(",", Collections.nCopies(forms.size(), "?"));
            String recent = "SELECT s.id, s.transaction_date FROM slips s WHERE " + LIVE_SLIP + " AND (s.plate_no IN (" + in + ") "
                    + "OR s.customer_id IN (SELECT c.id FROM customers c WHERE c.plate_no IN (" + in + ") "
                    + "AND c.merged_into_customer_id IS NULL AND c.dormant_at IS NULL AND COALESCE(c.is_test, FALSE) = FALSE)) "
                    + "ORDER BY s.transaction_date DESC NULLS LAST, s.id DESC LIMIT " + RECENT_VISITS;
            List<Object> args = new ArrayList<>();
            args.add(tomorrow);
            args.addAll(forms);
            args.addAll(forms);
            vehicle = rows(String.format(COUNT_ITEMS, "", recent, LIMIT), args.toArray());
        }
        String window = "SELECT s.id, s.transaction_date FROM slips s WHERE " + LIVE_SLIP + " AND s.transaction_date >= CAST(? AS timestamp)";
        var reply = new LinkedHashMap<String, Object>();
        reply.put("wireVersion", v2 ? WIRE_V2 : WIRE);
        reply.put("vehicle", vehicle);
        reply.put("shop", rows(String.format(COUNT_ITEMS, v2 ? SMALL_SCALE_ROW : "", window, v2 ? SHOP_LIMIT_V2 : LIMIT),
                tomorrow, today.minusDays((v2 ? SHOP_DAYS_V2 : SHOP_DAYS) - 1).atStartOfDay()));
        return reply;
    }

    /** 1 件。鍵はこの 2 つだけ（外場の解码器が厳密に比べる）。id は catalog と同じく文字列 */
    public static Map<String, Object> item(String productId, int count) {
        var m = new LinkedHashMap<String, Object>();
        m.put("productId", productId); m.put("count", count);
        return m;
    }

    private List<Object> rows(String sql, Object... args) {
        List<Object> out = new ArrayList<>();
        for (var r : jdbc.queryForList(sql, args))
            out.add(item(Long.toString(((Number) r.get("product_id")).longValue()), ((Number) r.get("n")).intValue()));
        return out;
    }
}
