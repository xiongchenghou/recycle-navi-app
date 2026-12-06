package com.scrapmetalrecycling.util;

/**
 * 台帳の「電話」欄に刷る文字（本人確認記録・法定台帳の PDF・CSV/Excel の<b>唯一の出どころ</b>）。
 *
 * <p>大王 2026-11-27 問答卡「两个都印」: 法人は来た担当者の電話と会社の電話を両方とも出す。
 * 個人の行は会社電話を持たない（V232 の列は NULL）ので、今までどおり本人の電話だけ。</p>
 *
 * <ul>
 *   <li>両方在る → {@code 担当 090-… ／ 会社 046-…}</li>
 *   <li>会社だけ → {@code 会社 046-…}（担当者の電話を会社の番号で埋めたと読まれないよう必ず名乗る）</li>
 *   <li>本人だけ → その番号（個人と同じ形）</li>
 *   <li>どちらも無い → null（呼ぶ側が「未取得」や空欄にする）</li>
 * </ul>
 */
public final class LedgerPhoneText {

    public static final String PERSON_PREFIX = "担当 ";
    public static final String COMPANY_PREFIX = "会社 ";
    public static final String SEPARATOR = " ／ ";

    private LedgerPhoneText() {}

    public static String of(Object phone, Object companyPhone) {
        String own = clean(phone);
        String company = clean(companyPhone);
        if (company == null) return own;
        if (own == null) return COMPANY_PREFIX + company;
        return PERSON_PREFIX + own + SEPARATOR + COMPANY_PREFIX + company;
    }

    private static String clean(Object v) {
        if (v == null) return null;
        String s = v.toString().trim();
        return s.isEmpty() ? null : s;
    }
}
