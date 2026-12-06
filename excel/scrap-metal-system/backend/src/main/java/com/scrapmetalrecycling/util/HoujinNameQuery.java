package com.scrapmetalrecycling.util;

import java.text.Normalizer;

/**
 * 国税庁 法人番号 Web-API（名称検索）へ送る法人名の形。
 *
 * <p><b>なぜ全角へ寄せるか</b>（Q-20260926-19・大王の実機報告）: 国税庁は登記名を<b>全角</b>で持つ
 * （リソース定義書 項番13「商号又は名称 — 全角文字」）。仕様書 第二編 4.6.2 は「商号又は名称検索対象」
 * 1・2 のとき<b>全角文字</b>を URL エンコードして送れと定め、あいまい検索が行う補正も
 * 「ひらがな→カタカナ・英小文字（ａｂｃ）→英大文字（ＡＢＣ）・中点と全角空白の削除」だけで、
 * <b>半角→全角はしない</b>。だから「株式会社Cools」で引くと、登記の「株式会社ＣＯＯＬＳ」に当たらない。</p>
 *
 * <p>変えるのは 3 つだけ:</p>
 * <ul>
 *   <li>半角の英数・記号（U+0021〜U+007E）→ 全角（U+FF01〜U+FF5E）</li>
 *   <li>半角空白 → 全角空白（あいまい検索がどうせ消すが、半角のままだと消えない）</li>
 *   <li>半角カナ → 全角カナ（濁点・半濁点は 1 文字へ合わせる）</li>
 * </ul>
 * <p>⚠️ 文字列全体へ NFKC を掛けない —— NFKC は逆に<b>全角英数を半角へ</b>戻すうえ、
 * 「㈱」「①」のような文字まで書き換える。半角カナの連なりにだけ使う。</p>
 */
public final class HoujinNameQuery {

    private HoujinNameQuery() {}

    public static String toFullWidth(String name) {
        if (name == null) return null;
        StringBuilder out = new StringBuilder(name.length());
        int i = 0;
        while (i < name.length()) {
            char c = name.charAt(i);
            if (isHalfWidthKana(c)) {
                int end = i;
                while (end < name.length() && isHalfWidthKana(name.charAt(end))) end++;
                out.append(Normalizer.normalize(name.substring(i, end), Normalizer.Form.NFKC));
                i = end;
                continue;
            }
            if (c == ' ') out.append('　');
            else if (c >= 0x21 && c <= 0x7E) out.append((char) (c + 0xFEE0));
            else out.append(c);
            i++;
        }
        return out.toString();
    }

    /** 半角カナ・半角の句読点類と濁点（U+FF61〜U+FF9F） */
    private static boolean isHalfWidthKana(char c) {
        return c >= 0xFF61 && c <= 0xFF9F;
    }
}
