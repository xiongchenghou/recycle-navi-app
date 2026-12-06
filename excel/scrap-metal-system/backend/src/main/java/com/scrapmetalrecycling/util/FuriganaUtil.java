package com.scrapmetalrecycling.util;

import com.atilika.kuromoji.ipadic.Token;
import com.atilika.kuromoji.ipadic.Tokenizer;

import java.util.List;
import java.util.regex.Pattern;

/**
 * 日本語テキスト → ふりがな（ひらがな）変換ユーティリティ。
 * Kuromoji (IPAdic辞書) を使用した形態素解析ベース。
 *
 * 用途: 顧客名のふりがな自動生成（操作員が正しい読み方を確認するため）
 */
public class FuriganaUtil {

    private static final Tokenizer tokenizer = new Tokenizer();

    /** 括弧内の英数字・記号のみの部分を除去（登録番号等） */
    private static final Pattern BRACKET_ALPHANUM = Pattern.compile(
            "[（(][A-Za-z0-9\\-\\s]+[）)]");

    /**
     * テキスト全体のひらがな読みを返す。
     * 例: "(株式会社)仁和商事ABC" → "かぶしきがいしゃにんわしょうじ"
     *     "西田金属（T1234567890123）" → "にしだきんぞく"
     *
     * - 漢字 → Kuromoji の reading をひらがなに変換
     * - カタカナ → そのままひらがなに変換
     * - ひらがな → そのまま
     * - 記号・英数字 → スキップ（読みに含めない）
     * - 括弧内の登録番号（英数字のみ）→ 事前除去
     */
    public static String toHiragana(String text) {
        return analyze(text).kana();
    }

    /**
     * 解析の結果。
     *
     * @param kana        生成された読み
     * @param droppedKanji 読めない<b>漢字</b>を捨てたか。捨てていれば読みは不完全
     */
    public record Reading(String kana, boolean droppedKanji) {}

    /**
     * 名前の読みを、<b>取りこぼしが無かった場合だけ</b>返す。取りこぼしていれば null。
     *
     * <p><b>なぜ要るのか。</b> {@link #toHiragana} は読めない字を黙って捨てて、
     * 残りで読みを組み立てる。中国語入力で打たれた名前がまさにこれに当たり、
     * <b>空ではなく「間違った読み」</b>が出来上がる:</p>
     * <pre>
     *   渡边 → わたり   (正しくは わたなべ。「边」を捨てて「渡」だけ読んだ)
     *   泽田 → た       (「泽」を捨てて「田」だけ)
     * </pre>
     * <p>呼び出し側は空文字でないことしか見ていないので、この誤読はそのまま
     * DB へ入り、画面にもふりがなとして出て、<code>name_kana LIKE</code> の
     * 検索索引にも乗る。<b>しかも誰も気づけない。</b></p>
     *
     * <p><b>空欄のほうが誤読より安全</b>という判断でこの口を足した。
     * 空欄は「まだ読みが無い」と正直に見えるが、誤読は正しい読みのふりをする。</p>
     *
     * <p>記号・英数字を捨てるのは正常（`㈲` や登録番号は読みを持たない）なので、
     * <b>捨てたのが漢字のときだけ</b>不完全とみなす。</p>
     */
    public static String toReliableHiragana(String text) {
        Reading r = analyze(text);
        if (r.droppedKanji() || r.kana().isBlank()) return null;
        return r.kana();
    }

    /** 読みを組み立てつつ、読めない漢字を捨てたかどうかも持ち帰る */
    public static Reading analyze(String text) {
        if (text == null || text.isBlank()) return new Reading("", false);

        // 前処理: 括弧内の英数字のみの部分を除去
        String cleaned = BRACKET_ALPHANUM.matcher(text).replaceAll("");

        List<Token> tokens = tokenizer.tokenize(cleaned);
        StringBuilder sb = new StringBuilder();
        boolean dropped = false;

        for (Token token : tokens) {
            String surface = token.getSurface();
            String reading = token.getReading();

            if (reading != null && !reading.equals("*")) {
                // Kuromoji returns reading in katakana — convert to hiragana
                sb.append(katakanaToHiragana(reading));
            } else if (isAllHiragana(surface)) {
                sb.append(surface);
            } else if (isAllKatakana(surface)) {
                sb.append(katakanaToHiragana(surface));
            } else if (containsKanji(surface)) {
                // 読めない漢字を捨てた — 出来上がる読みは不完全
                dropped = true;
            }
            // else: symbols, numbers, alphabets — skip（読みを持たないので正常）
        }

        return new Reading(sb.toString().trim(), dropped);
    }

    /** CJK統合漢字（拡張Aを含む）を含むか */
    private static boolean containsKanji(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if ((c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF)) return true;
        }
        return false;
    }

    /**
     * カタカナ文字列をひらがなに変換。
     * Unicode: カタカナ(0x30A0-0x30FF) → ひらがな(0x3040-0x309F)、差分 = 0x60
     */
    public static String katakanaToHiragana(String katakana) {
        if (katakana == null) return "";
        StringBuilder sb = new StringBuilder(katakana.length());
        for (int i = 0; i < katakana.length(); i++) {
            char c = katakana.charAt(i);
            if (c >= 0x30A1 && c <= 0x30F6) {
                // 標準カタカナ → ひらがな
                sb.append((char) (c - 0x60));
            } else if (c == 0x30F7) { // ヷ
                sb.append('わ');
            } else if (c == 0x30F8) { // ヸ
                sb.append('ゐ');
            } else if (c == 0x30F9) { // ヹ
                sb.append('ゑ');
            } else if (c == 0x30FA) { // ヺ
                sb.append('を');
            } else if (c == 0x30FC) { // ー（長音符）
                sb.append('ー');
            } else {
                sb.append(c);
            }
        }
        return sb.toString();
    }

    private static boolean isAllHiragana(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x3040 || c > 0x309F) return false;
        }
        return !s.isEmpty();
    }

    private static boolean isAllKatakana(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if ((c < 0x30A0 || c > 0x30FF) && c != 0x30FC) return false;
        }
        return !s.isEmpty();
    }
}
