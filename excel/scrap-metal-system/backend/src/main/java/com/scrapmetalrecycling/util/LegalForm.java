package com.scrapmetalrecycling.util;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * 会社・法人の種類（株式会社・有限会社・合同会社 …）と、それが名前の<b>前か後ろか</b>を読む表
 * （大王 2026-10-15「前株・後株だけでなく前有限・後有限・前合同・後合同…全部」・草稿 v3 承認）。
 *
 * <p>登録番号しらべの画面はこの表を<b>応答に載せて</b>使う（前端に同じ表を二重に持たない）。
 * 入力の読み取りと、国税庁から返った各行の読み取りの両方をここ 1 か所で行う —— 両者が別の規則だと
 * 「完全に同じ」と「種類が違う」の判定が食い違う。</p>
 *
 * <p>略記は NFKC で寄せてから照合する（（株）・(株)・㈱ は NFKC で同じ「(株)」になる）。
 * 長い書き方から先に当てる（「医療法人社団」を「医療法人」より先、「事業協同組合」を「協同組合」より先）。</p>
 */
public final class LegalForm {

    private LegalForm() {}

    public enum Position { PRE, POST }

    /**
     * @param key        画面と後端で共通の符号
     * @param full       正式な書き方（並べ替え後の名前を作るときに使う）
     * @param abbrevs    略記（NFKC 前の形で書いてよい）
     * @param category   画面の見出し（会社 / 法人 / 組合 / 公的）
     */
    public record Type(String key, String full, List<String> abbrevs, String category) {}

    /** 画面の対照表の並び順そのまま */
    public static final List<Type> TYPES = List.of(
            new Type("KK", "株式会社", List.of("(株)", "㈱"), "COMPANY"),
            new Type("YK", "有限会社", List.of("(有)", "㈲"), "COMPANY"),
            new Type("GD", "合同会社", List.of("(同)"), "COMPANY"),
            new Type("GS", "合資会社", List.of("(資)", "㈾"), "COMPANY"),
            new Type("GM", "合名会社", List.of("(名)", "㈴"), "COMPANY"),
            new Type("ISHA", "一般社団法人", List.of("(一社)", "(一般社)"), "CORPORATION"),
            new Type("IZAI", "一般財団法人", List.of("(一財)", "(一般財)"), "CORPORATION"),
            new Type("KOSHA", "公益社団法人", List.of("(公社)"), "CORPORATION"),
            new Type("KOZAI", "公益財団法人", List.of("(公財)"), "CORPORATION"),
            new Type("NPO", "特定非営利活動法人", List.of("NPO法人", "(特非)", "(NPO)"), "CORPORATION"),
            new Type("IRYO_SHA", "医療法人社団", List.of(), "CORPORATION"),
            new Type("IRYO_ZAI", "医療法人財団", List.of(), "CORPORATION"),
            new Type("IRYO", "医療法人", List.of("(医)"), "CORPORATION"),
            new Type("FUKU", "社会福祉法人", List.of("(福)"), "CORPORATION"),
            new Type("GAKU", "学校法人", List.of("(学)"), "CORPORATION"),
            new Type("SHU", "宗教法人", List.of("(宗)"), "CORPORATION"),
            new Type("JIGYO_KYO", "事業協同組合", List.of(), "UNION"),
            new Type("KYOGYO", "協業組合", List.of(), "UNION"),
            new Type("KIGYO", "企業組合", List.of("(企)"), "UNION"),
            new Type("KYODO", "協同組合", List.of("(協)"), "UNION"),
            new Type("DOKUHO", "独立行政法人", List.of("(独)"), "PUBLIC"),
            new Type("KOKUDAI", "国立大学法人", List.of(), "PUBLIC"));

    /** 名前を読んだ結果。種類が書いていなければ type=null・position=null・core=名前 */
    public record Parsed(String type, Position position, String core) {
        public boolean hasType() {
            return type != null;
        }
    }

    private record Token(String text, String key) {}

    /** NFKC 済みの書き方 → 種類。長い順 */
    private static final List<Token> TOKENS = buildTokens();

    private static List<Token> buildTokens() {
        List<Token> out = new ArrayList<>();
        for (Type t : TYPES) {
            out.add(new Token(nfkc(t.full()), t.key()));
            for (String a : t.abbrevs()) out.add(new Token(nfkc(a), t.key()));
        }
        out.sort(Comparator.comparingInt((Token tk) -> tk.text().length()).reversed());
        return List.copyOf(out);
    }

    public static Type typeOf(String key) {
        for (Type t : TYPES) if (t.key().equals(key)) return t;
        return null;
    }

    /**
     * 名前から種類・位置・核を読む。前を先に見る（「株式会社〇〇協同組合」のような二重は前を採る）。
     * 種類の書き方だけで核が空になる名前（「株式会社」だけ）は種類なしとして扱う。
     */
    public static Parsed parse(String name) {
        String s = nfkc(name == null ? "" : name).trim().replaceAll("\\s+", "");
        for (Token t : TOKENS) {
            if (s.startsWith(t.text()) && s.length() > t.text().length()) {
                return new Parsed(t.key(), Position.PRE, s.substring(t.text().length()));
            }
        }
        for (Token t : TOKENS) {
            if (s.endsWith(t.text()) && s.length() > t.text().length()) {
                return new Parsed(t.key(), Position.POST, s.substring(0, s.length() - t.text().length()));
            }
        }
        return new Parsed(null, null, s);
    }

    /** 種類・位置・核から正式な書き方の名前を組む（画面で「〇〇株式会社にして探す」を押したとき） */
    public static String compose(String key, Position position, String core) {
        Type t = typeOf(key);
        if (t == null || position == null) return core;
        return position == Position.PRE ? t.full() + core : core + t.full();
    }

    /** 核どうしを比べる形: NFKC・大文字・ひらがな→カタカナ・空白と記号を捨てる */
    public static String compareKey(String core) {
        if (core == null) return "";
        String s = nfkc(core).toUpperCase(java.util.Locale.ROOT);
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= 'ぁ' && c <= 'ゖ') c = (char) (c + 0x60);
            if (Character.isWhitespace(c) || "・･.,、。()「」『』\"'&/-‐_".indexOf(c) >= 0) continue;
            sb.append(c);
        }
        return sb.toString();
    }

    private static String nfkc(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFKC);
    }
}
// CI 実測用（PR は閉じる・合流しない）
