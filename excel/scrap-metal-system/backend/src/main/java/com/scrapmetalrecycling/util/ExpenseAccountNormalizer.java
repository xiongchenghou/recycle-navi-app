package com.scrapmetalrecycling.util;

import java.text.Normalizer;
import java.util.Locale;

/**
 * 経費の自由記述テキスト → 別名表の照合キー（normalized_alias）を作る正規化器。
 *
 * <p>照合は完全一致のみで行う（あいまい照合はしない — 誤分類の代償を払うのは
 * 税理士であり、ドキュメントもあいまい照合を一切定義していない）。したがって
 * 「同じものを同じキーに落とす」責務はすべてこの正規化器にある。</p>
 *
 * <p>手順（この順序に意味がある）:</p>
 * <ol>
 *   <li>NFKC 正規化 — 半角カナ→全角カナ、全角英数→半角英数、全角空白→半角空白</li>
 *   <li>空白の全除去 — 「手数 料」「ガソリン　代」のような入力揺れを吸収する</li>
 *   <li>長音記号の統一 — ハイフン/ダッシュ/マイナス/罫線を一律 'ー' に寄せる
 *       （「リース」を「リ-ス」と打つ入力が実在する）</li>
 *   <li>ASCII 小文字化 — 「ETC」「etc」を同一視する</li>
 *   <li>末尾の「代」「料」の反復除去 — 「ガソリン代」と「ガソリン」を同一視する。
 *       反復するのは冪等性のため: 1回だけだと「飲料代」→「飲料」に対し
 *       「飲料」→「飲」となり、同じ語が別キーに落ちてしまう</li>
 * </ol>
 *
 * <p>normalize(normalize(x)) == normalize(x) が常に成り立つ（冪等）。</p>
 */
public final class ExpenseAccountNormalizer {

    private ExpenseAccountNormalizer() {
    }

    /** NFKC 後に残りうる長音記号の異体字。すべて 'ー'(U+30FC) へ寄せる */
    private static final String LONG_VOWEL_VARIANTS =
            "-"          // U+002D HYPHEN-MINUS（全角 U+FF0D は NFKC でここへ落ちる）
            + "‐"   // HYPHEN
            + "‑"   // NON-BREAKING HYPHEN
            + "‒"   // FIGURE DASH
            + "–"   // EN DASH
            + "—"   // EM DASH
            + "―"   // HORIZONTAL BAR
            + "−"   // MINUS SIGN
            + "─";  // BOX DRAWINGS LIGHT HORIZONTAL

    private static final char LONG_VOWEL = 'ー';

    /**
     * 照合キーへ正規化する。
     *
     * @param raw 元の自由記述（null 可）
     * @return 正規化キー。null 入力は null、空白のみの入力は空文字
     */
    public static String normalize(String raw) {
        if (raw == null) {
            return null;
        }
        String s = Normalizer.normalize(raw, Normalizer.Form.NFKC);
        s = removeWhitespace(s);
        s = unifyLongVowel(s);
        s = s.toLowerCase(Locale.ROOT);
        s = stripTrailingUnitSuffix(s);
        return s;
    }

    private static String removeWhitespace(String s) {
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            // NFKC で U+3000 は半角空白になるが、NBSP など残る空白も落とす
            if (!Character.isWhitespace(c) && c != ' ') {
                sb.append(c);
            }
        }
        return sb.toString();
    }

    private static String unifyLongVowel(String s) {
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            sb.append(LONG_VOWEL_VARIANTS.indexOf(c) >= 0 ? LONG_VOWEL : c);
        }
        return sb.toString();
    }

    /**
     * 末尾の「代」「料」を反復除去する。
     * 全体が「代」「料」だけの入力は削り切らない（1文字は残す）。
     */
    private static String stripTrailingUnitSuffix(String s) {
        int end = s.length();
        while (end > 1) {
            char c = s.charAt(end - 1);
            if (c != '代' && c != '料') {
                break;
            }
            end--;
        }
        return end == s.length() ? s : s.substring(0, end);
    }
}
