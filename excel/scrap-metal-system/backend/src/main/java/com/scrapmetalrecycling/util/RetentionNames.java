package com.scrapmetalrecycling.util;

/**
 * 朝の Slack に載せる客の呼び方（大王 2026-11-21 問答卡「只写姓＋様，不写电话」・裁定 306〔仮番〕）。
 *
 * <p>Slack の文面は手機の通知と外の服務器に残るので、<b>全名を載せない</b>:</p>
 * <ul>
 *   <li>法人（判定は {@link CompanyNameVariants#looksLikeCompany} ＝唯一の出どころ）→ 法人格を外した社名＋様（例: 北山工業 様）。
 *       社名は個人の氏名ではないので全部書く（長すぎれば 12 字で切る）</li>
 *   <li>個人で名前に空白がある → 最初の語（姓）＋様（例: 山本 一郎 → 山本 様）</li>
 *   <li>個人で空白が無い → 姓が切れないので<b>頭の 2 字＋…</b>（例: 山本一郎 → 山本… 様）。2 字以下はそのまま</li>
 * </ul>
 */
public final class RetentionNames {

    private RetentionNames() {}

    static final int MAX_COMPANY_CHARS = 12;

    public static String salutation(String name) {
        if (name == null || name.isBlank()) return "お客様";
        if (CompanyNameVariants.looksLikeCompany(name)) {
            String s = CompanyNameVariants.stripLegalForm(name).strip();
            if (s.isEmpty()) return "お客様";
            return (s.codePointCount(0, s.length()) > MAX_COMPANY_CHARS ? head(s, MAX_COMPANY_CHARS) + "…" : s) + " 様";
        }
        String t = name.strip();
        String[] words = t.split("[\\s\\u3000]+");
        if (words.length >= 2 && !words[0].isEmpty()) return words[0] + " 様";
        return (t.codePointCount(0, t.length()) > 2 ? head(t, 2) + "…" : t) + " 様";
    }

    private static String head(String s, int codePoints) {
        return s.substring(0, s.offsetByCodePoints(0, codePoints));
    }
}
