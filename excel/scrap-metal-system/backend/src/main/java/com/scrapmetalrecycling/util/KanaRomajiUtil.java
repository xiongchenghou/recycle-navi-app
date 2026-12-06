package com.scrapmetalrecycling.util;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * ひらがな → ローマ字（ヘボン式簡易版）。
 *
 * <p>拼音検索(PinyinUtil)が変換できない漢字（国字など、中国語の拼音辞書に
 * 存在しない字）が混じった顧客名を、それでも検索可能にするための補助手段。
 * 完璧な音韻変換を目指すものではない — <b>検索キーとして安定して同じ文字列を
 * 返すこと</b>が目的なので、長音「ー」は素通しにする等、単純化している。</p>
 */
public final class KanaRomajiUtil {

    private KanaRomajiUtil() {
    }

    /** 3文字（拗音）を先に見る必要があるため、長い順に並べる */
    private static final Map<String, String> KANA_TO_ROMAJI = buildTable();

    private static Map<String, String> buildTable() {
        Map<String, String> m = new LinkedHashMap<>();
        // 拗音（きゃ等）— 2文字キーを先に登録する必要はない。検索は常に3文字→1文字の順で行う
        String[][] youon = {
            {"きゃ", "kya"}, {"きゅ", "kyu"}, {"きょ", "kyo"},
            {"しゃ", "sha"}, {"しゅ", "shu"}, {"しょ", "sho"},
            {"ちゃ", "cha"}, {"ちゅ", "chu"}, {"ちょ", "cho"},
            {"にゃ", "nya"}, {"にゅ", "nyu"}, {"にょ", "nyo"},
            {"ひゃ", "hya"}, {"ひゅ", "hyu"}, {"ひょ", "hyo"},
            {"みゃ", "mya"}, {"みゅ", "myu"}, {"みょ", "myo"},
            {"りゃ", "rya"}, {"りゅ", "ryu"}, {"りょ", "ryo"},
            {"ぎゃ", "gya"}, {"ぎゅ", "gyu"}, {"ぎょ", "gyo"},
            {"じゃ", "ja"}, {"じゅ", "ju"}, {"じょ", "jo"},
            {"びゃ", "bya"}, {"びゅ", "byu"}, {"びょ", "byo"},
            {"ぴゃ", "pya"}, {"ぴゅ", "pyu"}, {"ぴょ", "pyo"},
        };
        for (String[] p : youon) m.put(p[0], p[1]);

        String[][] basic = {
            {"あ", "a"}, {"い", "i"}, {"う", "u"}, {"え", "e"}, {"お", "o"},
            {"か", "ka"}, {"き", "ki"}, {"く", "ku"}, {"け", "ke"}, {"こ", "ko"},
            {"さ", "sa"}, {"し", "shi"}, {"す", "su"}, {"せ", "se"}, {"そ", "so"},
            {"た", "ta"}, {"ち", "chi"}, {"つ", "tsu"}, {"て", "te"}, {"と", "to"},
            {"な", "na"}, {"に", "ni"}, {"ぬ", "nu"}, {"ね", "ne"}, {"の", "no"},
            {"は", "ha"}, {"ひ", "hi"}, {"ふ", "fu"}, {"へ", "he"}, {"ほ", "ho"},
            {"ま", "ma"}, {"み", "mi"}, {"む", "mu"}, {"め", "me"}, {"も", "mo"},
            {"や", "ya"}, {"ゆ", "yu"}, {"よ", "yo"},
            {"ら", "ra"}, {"り", "ri"}, {"る", "ru"}, {"れ", "re"}, {"ろ", "ro"},
            {"わ", "wa"}, {"ゐ", "wi"}, {"ゑ", "we"}, {"を", "wo"}, {"ん", "n"},
            {"が", "ga"}, {"ぎ", "gi"}, {"ぐ", "gu"}, {"げ", "ge"}, {"ご", "go"},
            {"ざ", "za"}, {"じ", "ji"}, {"ず", "zu"}, {"ぜ", "ze"}, {"ぞ", "zo"},
            {"だ", "da"}, {"ぢ", "ji"}, {"づ", "zu"}, {"で", "de"}, {"ど", "do"},
            {"ば", "ba"}, {"び", "bi"}, {"ぶ", "bu"}, {"べ", "be"}, {"ぼ", "bo"},
            {"ぱ", "pa"}, {"ぴ", "pi"}, {"ぷ", "pu"}, {"ぺ", "pe"}, {"ぽ", "po"},
            // 小書き（外来語表記等）は同じ音として扱う — 検索キーの安定性が目的なので厳密でなくてよい
            {"ぁ", "a"}, {"ぃ", "i"}, {"ぅ", "u"}, {"ぇ", "e"}, {"ぉ", "o"},
        };
        for (String[] p : basic) m.put(p[0], p[1]);
        return m;
    }

    /**
     * ひらがな文字列をローマ字へ（ヘボン式簡易版・小文字・区切りなし）。
     * 変換できない文字（かな以外）はそのまま素通しする。
     */
    public static String toRomaji(String hiragana) {
        if (hiragana == null || hiragana.isBlank()) return "";
        StringBuilder sb = new StringBuilder();
        int i = 0;
        int len = hiragana.length();
        while (i < len) {
            char c = hiragana.charAt(i);

            // 促音「っ」— 次の仮名の子音を重ねる（例: きって → kitte）
            if (c == 'っ' && i + 1 < len) {
                String next = resolveToken(hiragana, i + 1);
                if (next != null && !next.isEmpty() && Character.isLetter(next.charAt(0))
                        && "aiueon".indexOf(next.charAt(0)) < 0) {
                    sb.append(next.charAt(0));
                }
                i++;
                continue;
            }

            // 長音記号「ー」は素通し（検索キーとしての安定性優先、音韻の厳密さは求めない）
            if (c == 'ー') {
                i++;
                continue;
            }

            // 拗音（2文字）を先に試す
            if (i + 1 < len) {
                String twoChar = hiragana.substring(i, i + 2);
                String romaji = KANA_TO_ROMAJI.get(twoChar);
                if (romaji != null) {
                    sb.append(romaji);
                    i += 2;
                    continue;
                }
            }

            // 1文字
            String romaji = KANA_TO_ROMAJI.get(String.valueOf(c));
            if (romaji != null) {
                sb.append(romaji);
            } else if (Character.isLetterOrDigit(c) && c < 128) {
                // 既にローマ字・数字が混じっている場合はそのまま
                sb.append(Character.toLowerCase(c));
            }
            // それ以外（かな・ローマ字のどちらでもない文字）は捨てる
            i++;
        }
        return sb.toString();
    }

    /** i の位置から始まる1〜2文字の仮名トークンをローマ字へ解決する（促音の子音判定用） */
    private static String resolveToken(String s, int i) {
        if (i + 1 < s.length()) {
            String two = KANA_TO_ROMAJI.get(s.substring(i, i + 2));
            if (two != null) return two;
        }
        return KANA_TO_ROMAJI.get(String.valueOf(s.charAt(i)));
    }
}
