package com.scrapmetalrecycling.util;

import java.util.List;

/**
 * 47 都道府県を「地方」でまとめた並び（便4・裁定 G-6）。
 *
 * <h2>なぜ地方でまとめるか</h2>
 *
 * 大王の指摘（2026-09-19）:
 * 「都道府県得有大分类才好找吧，比如关东，关西等，<b>日本人搜索的习惯</b>、
 *  不然 47 个里一个个去找太浪费时间了」
 *
 * 47 件をフラットに並べるのは日本人の探し方ではない。ただし<b>2 段にはしない</b> ——
 * 地方を押してから県を押す形は手数が 1 つ増える。47 件は 1 画面に収まるので、
 * 地方名は<b>押す物ではなく道標</b>として行頭に置く（大王裁定）。
 *
 * <h2>列数は「中部」に合わせる</h2>
 *
 * 最も多い中部が 9 県。画面は 9 列で組めば全地方が 1 行に収まる。
 */
public final class JapanRegions {

    private JapanRegions() {
    }

    /** 1 つの地方と、そこに属する都道府県（北から南へ） */
    public record Region(String name, List<String> prefectures) {
    }

    /**
     * 地方の並び。国土地理院・気象庁などで使われる 8 区分に沖縄を九州へ寄せた形。
     * 「近畿」は大王の言う「関西」と同じ範囲 —— 行政・郵便の表記に合わせて近畿とする。
     */
    public static final List<Region> REGIONS = List.of(
            new Region("北海道", List.of("北海道")),
            new Region("東北", List.of("青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県")),
            new Region("関東", List.of("茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県")),
            new Region("中部", List.of("新潟県", "富山県", "石川県", "福井県", "山梨県",
                    "長野県", "岐阜県", "静岡県", "愛知県")),
            new Region("近畿", List.of("三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県")),
            new Region("中国", List.of("鳥取県", "島根県", "岡山県", "広島県", "山口県")),
            new Region("四国", List.of("徳島県", "香川県", "愛媛県", "高知県")),
            new Region("九州・沖縄", List.of("福岡県", "佐賀県", "長崎県", "熊本県",
                    "大分県", "宮崎県", "鹿児島県", "沖縄県")));

    /** 全 47 件を地方の順で平らへ。データ側との突き合わせに使う */
    public static List<String> allPrefectures() {
        return REGIONS.stream().flatMap(r -> r.prefectures().stream()).toList();
    }
}
