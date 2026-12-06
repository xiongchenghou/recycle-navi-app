package com.scrapmetalrecycling.util;

import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 住所を「都道府県＋市区町村」までに切る（C の候補カード・大王 2026-11-18「住所到市区町村・不放完整住所」）。
 *
 * <p>政令市は区まで（横浜市中区）・郡は町村まで（印旛郡酒々井町）・東京の特別区は区まで。
 * 「市」「区」「郡」のうち<b>先に現れた方</b>で切る（千代田区市ヶ谷 → 千代田区・四日市市 → 四日市市・郡山市 → 郡山市）。
 * 読めない形は<b>推測で切らず空</b>を返す（丁目・番地を出してしまうより、出さないほうが安全）。</p>
 */
public final class AddressMunicipality {
    private AddressMunicipality() {}

    private static final Pattern PREF = Pattern.compile("^(東京都|北海道|京都府|大阪府|[^都道府県市区町村郡]{2,3}県)");
    private static final Pattern TOWN = Pattern.compile("^(.+?[町村])");
    private static final Pattern WARD = Pattern.compile("^(.+?区)");

    /** 政令指定都市（区まで出す） */
    private static final Set<String> DESIGNATED = Set.of(
            "札幌市", "仙台市", "さいたま市", "千葉市", "川崎市", "横浜市", "相模原市", "新潟市", "静岡市", "浜松市",
            "名古屋市", "京都市", "大阪市", "堺市", "神戸市", "岡山市", "広島市", "北九州市", "福岡市", "熊本市");

    /** 名の中に「市」を持つ市（市川市市川 のような町名と区別するため、名で持つ） */
    private static final Set<String> DOUBLE_SHI = Set.of("四日市市", "廿日市市", "野々市市");

    public static String of(String address) {
        if (address == null) return "";
        String a = address.strip().replaceAll("[\\s　]+", "");
        if (a.isEmpty()) return "";
        Matcher p = PREF.matcher(a);
        String pref = p.find() ? p.group(1) : "";
        String rest = a.substring(pref.length());
        // 名の 1 字目は印にしない（市川市・市原市・郡山市・区は無い）
        int shi = rest.indexOf('市', 1), ku = rest.indexOf('区', 1), gun = rest.indexOf('郡', 1);
        int first = min(shi, ku, gun);
        if (first < 0) {
            Matcher t = TOWN.matcher(rest);
            return t.find() ? pref + t.group(1) : "";
        }
        if (first == gun) {
            String g = rest.substring(0, gun + 1);
            Matcher t = TOWN.matcher(rest.substring(gun + 1));
            return pref + g + (t.find() ? t.group(1) : "");
        }
        if (first == ku) return pref + rest.substring(0, ku + 1);
        String twice = DOUBLE_SHI.stream().filter(rest::startsWith).findFirst().orElse(null);
        int end = twice != null ? twice.length() : shi + 1;
        String city = rest.substring(0, end);
        if (DESIGNATED.contains(city)) {
            Matcher w = WARD.matcher(rest.substring(end));
            if (w.find() && w.group(1).length() <= 5) city += w.group(1);
        }
        return pref + city;
    }

    private static int min(int... xs) {
        int m = -1;
        for (int x : xs) if (x >= 0 && (m < 0 || x < m)) m = x;
        return m;
    }
}
