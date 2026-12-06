package com.scrapmetalrecycling.util;

import java.text.Normalizer;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 社名の揺れを吸収する純関数（BOARD #55/#61・大王 09-26「很多已存的公司名…查不到任何公司相关信息」）。
 *
 * <p>国税庁の名称検索へ<b>何を送るか</b>（検索の段）と、返ってきた候補が<b>どれだけ似ているか</b>（並べる順）の
 * 両方の材料。国税庁のあいまい検索が自分で吸収する揺れ（ひらがな→カタカナ・英小文字→大文字・中点と全角空白）は
 * 送る側では直さない —— ここで直すのは国税庁が吸収しない揺れだけ:</p>
 * <ul>
 *   <li>会社の種類の書き方（株式会社／(株)／㈱ …・前か後ろか）→ {@link #stripLegalForm}</li>
 *   <li>簡体字の混入（宫/查/舖 —— 2026-09-11 の全件照会で実際に出た）→ {@link #simplifiedToJapanese}</li>
 *   <li>英字の社名（英語表記で登記していれば英語名検索で当たる）→ {@link #latinPart}</li>
 * </ul>
 * <p>半角→全角は {@link HoujinNameQuery} が送信の直前に必ずかける（二重に持たない）。</p>
 */
public final class CompanyNameVariants {

    private CompanyNameVariants() {}

    /** 会社の種類。長いものから順に外す（「株式会社」を「会社」より先に） */
    private static final String[] LEGAL_FORMS = {
            "特定非営利活動法人", "一般社団法人", "一般財団法人", "公益社団法人", "公益財団法人",
            "社会福祉法人", "医療法人社団", "医療法人財団", "医療法人", "NPO法人",
            "株式会社", "有限会社", "合同会社", "合資会社", "合名会社",
            "(株)", "（株）", "㈱", "(有)", "（有）", "㈲", "(同)", "（同）", "(資)", "（資）", "(名)", "（名）",
    };

    /** 簡体字 → 日本の字（社名に出てくる、対応が一意に決まるものだけ。推測で増やさない） */
    private static final Map<Character, Character> SIMPLIFIED = Map.ofEntries(
            Map.entry('宫', '宮'), Map.entry('查', '査'), Map.entry('舖', '舗'), Map.entry('铺', '舗'),
            Map.entry('东', '東'), Map.entry('业', '業'), Map.entry('华', '華'), Map.entry('广', '広'),
            Map.entry('丰', '豊'), Map.entry('兴', '興'), Map.entry('发', '発'), Map.entry('产', '産'),
            Map.entry('电', '電'), Map.entry('机', '機'), Map.entry('贸', '貿'), Map.entry('铁', '鉄'),
            Map.entry('钢', '鋼'), Map.entry('铜', '銅'), Map.entry('环', '環'), Map.entry('运', '運'),
            Map.entry('输', '輸'), Map.entry('车', '車'), Map.entry('辆', '両'), Map.entry('轮', '輪'),
            Map.entry('资', '資'), Map.entry('实', '実'), Map.entry('边', '辺'), Map.entry('泽', '沢'),
            Map.entry('岛', '島'), Map.entry('冈', '岡'), Map.entry('桥', '橋'), Map.entry('滨', '浜'),
            Map.entry('荣', '栄'), Map.entry('长', '長'), Map.entry('门', '門'), Map.entry('间', '間'),
            Map.entry('关', '関'), Map.entry('张', '張'), Map.entry('陈', '陳'), Map.entry('叶', '葉'),
            Map.entry('马', '馬'));

    private static final Pattern LATIN_RUN = Pattern.compile("[A-Za-z0-9&.'\\- ]*[A-Za-z][A-Za-z0-9&.'\\- ]*");
    /** 比べるときに捨てる空白と記号（長音「ー」は意味があるので残す） */
    private static final Pattern NOISE = Pattern.compile("[\\s\\u3000・･.,，、。()（）「」『』\"'&＆/／\\-‐－_]");

    public static String stripLegalForm(String name) {
        if (name == null) return "";
        String s = name.trim();
        boolean changed = true;
        while (changed) {
            changed = false;
            for (String f : LEGAL_FORMS) {
                if (s.startsWith(f)) { s = s.substring(f.length()).trim(); changed = true; }
                if (s.endsWith(f)) { s = s.substring(0, s.length() - f.length()).trim(); changed = true; }
            }
        }
        return s;
    }

    /**
     * 会社の名前だと言える＝法人格の表記がある。AI へ送ってよいかの関所
     * （草稿の問 1「只发公司名」—— 個人の氏名かもしれない名前は送らない）。
     * 判定は法人判定の唯一の出どころ {@link CustomerCategoryResolver} に任せる（規則を 2 つ持たない）。
     * 登録番号は見ない —— 個人事業主も番号を持つので、番号だけでは個人の氏名を外へ送りうる。
     */
    public static boolean looksLikeCompany(String name) {
        if (name == null || name.isBlank()) return false;
        return CustomerCategoryResolver.resolve(name, null).category() == CustomerCategoryResolver.Category.CORPORATE;
    }

    public static boolean hasSimplified(String name) {
        if (name == null) return false;
        for (int i = 0; i < name.length(); i++) {
            Character j = SIMPLIFIED.get(name.charAt(i));
            if (j != null && j != name.charAt(i)) return true;
        }
        return false;
    }

    public static String simplifiedToJapanese(String name) {
        if (name == null) return "";
        StringBuilder sb = new StringBuilder(name.length());
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            sb.append(SIMPLIFIED.getOrDefault(c, c));
        }
        return sb.toString();
    }

    public static boolean hasLatin(String name) {
        return !latinPart(name).isEmpty();
    }

    /** 英字の部分（全角英字も半角へ寄せる）。英語表記での検索（target=3）はこの形で送る */
    public static String latinPart(String name) {
        if (name == null) return "";
        String n = Normalizer.normalize(name, Normalizer.Form.NFKC);
        Matcher m = LATIN_RUN.matcher(n);
        StringBuilder sb = new StringBuilder();
        while (m.find()) {
            if (sb.length() > 0) sb.append(' ');
            sb.append(m.group().trim());
        }
        return sb.toString().replaceAll("\\s+", " ").trim();
    }

    /** 比べるための形（送る形ではない） */
    public static String normalizeForCompare(String name) {
        if (name == null) return "";
        String s = Normalizer.normalize(name, Normalizer.Form.NFKC).toUpperCase(java.util.Locale.ROOT);
        StringBuilder kata = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            kata.append(c >= 'ぁ' && c <= 'ゖ' ? (char) (c + 0x60) : c);
        }
        s = simplifiedToJapanese(kata.toString());
        s = stripLegalForm(s);
        return NOISE.matcher(s).replaceAll("");
    }

    /**
     * 似ている度合い 0〜1。同じ = 1.0、片方が片方を含む = 0.6〜0.9（長さが近いほど高い）、
     * それ以外は 2 文字の並びの一致（Dice）× 0.6。候補を並べる順だけに使い、合否の線には使わない。
     */
    public static double similarity(String a, String b) {
        String x = normalizeForCompare(a);
        String y = normalizeForCompare(b);
        if (x.isEmpty() || y.isEmpty()) return 0.0;
        if (x.equals(y)) return 1.0;
        if (x.contains(y) || y.contains(x)) {
            double shortLen = Math.min(x.length(), y.length());
            double longLen = Math.max(x.length(), y.length());
            return 0.6 + 0.3 * (shortLen / longLen);
        }
        return 0.6 * dice(x, y);
    }

    private static double dice(String x, String y) {
        if (x.length() < 2 || y.length() < 2) return 0.0;
        Set<String> a = bigrams(x);
        Set<String> b = bigrams(y);
        int common = 0;
        for (String g : a) if (b.contains(g)) common++;
        return 2.0 * common / (a.size() + b.size());
    }

    private static Set<String> bigrams(String s) {
        Set<String> out = new HashSet<>();
        for (int i = 0; i + 1 < s.length(); i++) out.add(s.substring(i, i + 2));
        return out;
    }
}
