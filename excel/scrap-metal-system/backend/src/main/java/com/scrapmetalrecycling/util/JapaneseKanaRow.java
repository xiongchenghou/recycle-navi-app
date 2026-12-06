package com.scrapmetalrecycling.util;

import java.util.List;
import java.util.Map;

/**
 * 半角カナの読みを五十音の行（あ行・か行…）へ落とす（便4）。
 *
 * <h2>なぜ要るか</h2>
 *
 * 住所を「選ばせる」には絞りが要る。実測（2026-09-20・日本郵便の全国データ）:
 *
 * <ul>
 *   <li>市区町村が最多の県は<b>北海道 188 件</b>（東京 62・大阪 72・神奈川 58）</li>
 *   <li>町名が最多の市区町村は<b>富山県富山市 1,122 件</b>（中央値 34・平均 62.2）</li>
 * </ul>
 *
 * 1,122 件を素で並べても客は選べない。電話帳と同じく「あ・か・さ…」で絞る（裁定 G-8）。
 *
 * <h2>絞りは読みで掛ける。漢字では掛からない</h2>
 *
 * 「麻溝台」は<b>あ</b>さみぞだい。漢字の見た目からは行が決まらないので、
 * 日本郵便データが全行に持っている半角カナの読みを使う。
 *
 * <h2>濁音は「坑」ではなく、むしろ味方だった（実測で分かったこと）</h2>
 *
 * 計画段階では「濁音・半濁音の扱いが真の坑」と書いていたが、実際に測ると逆だった。
 * 半角カナの濁点は<b>独立した 2 文字目</b>として入っている:
 *
 * <pre>
 *   'ｶﾞ' は 2 文字（U+FF76 'ｶ' ＋ U+FF9E 'ﾞ'）
 *   'ﾎﾟ' は 2 文字（U+FF8E 'ﾎ' ＋ U+FF9F 'ﾟ'）
 * </pre>
 *
 * つまり<b>先頭 1 文字を見るだけで「が」は自動的に「か行」へ落ちる</b>。
 * 全国データに 2 文字目が濁点/半濁点の読みは 3,452 件あり、全部これで正しく並ぶ。
 * 合成済みの全角カナ（'ガ' 1 文字）を渡されたときのために、そちらも席を用意してある。
 *
 * <h2>小書きは大書きへ寄せる</h2>
 *
 * 「ｷｬ」で始まる町名を「や行」へ入れると誰も見つけられない。
 * ｧｨｩｪｫｬｭｮｯ は対応する大書きの行へ寄せる。
 */
public final class JapaneseKanaRow {

    private JapaneseKanaRow() {
    }

    /** 五十音の行。この順で画面に並ぶ。「他」は最後に置く（数字・記号・読み不明） */
    public static final List<String> ROWS =
            List.of("あ", "か", "さ", "た", "な", "は", "ま", "や", "ら", "わ", "他");

    /** 行に席が無かったときの落とし先。空文字にしない —— 列が NOT NULL なので */
    public static final String OTHER = "他";

    private static final Map<Character, String> ROW_OF = buildRowIndex();

    /** 小書き → 大書き。「ｷｬ」を「や行」へ落とさないため */
    private static final Map<Character, Character> SMALL_TO_LARGE = Map.ofEntries(
            Map.entry('ｧ', 'ｱ'), Map.entry('ｨ', 'ｲ'), Map.entry('ｩ', 'ｳ'),
            Map.entry('ｪ', 'ｴ'), Map.entry('ｫ', 'ｵ'), Map.entry('ｬ', 'ﾔ'),
            Map.entry('ｭ', 'ﾕ'), Map.entry('ｮ', 'ﾖ'), Map.entry('ｯ', 'ﾂ'),
            Map.entry('ァ', 'ア'), Map.entry('ィ', 'イ'), Map.entry('ゥ', 'ウ'),
            Map.entry('ェ', 'エ'), Map.entry('ォ', 'オ'), Map.entry('ャ', 'ヤ'),
            Map.entry('ュ', 'ユ'), Map.entry('ョ', 'ヨ'), Map.entry('ッ', 'ツ'),
            Map.entry('ぁ', 'あ'), Map.entry('ぃ', 'い'), Map.entry('ぅ', 'う'),
            Map.entry('ぇ', 'え'), Map.entry('ぉ', 'お'), Map.entry('ゃ', 'や'),
            Map.entry('ゅ', 'ゆ'), Map.entry('ょ', 'よ'), Map.entry('っ', 'つ'));

    private static Map<Character, String> buildRowIndex() {
        // 半角カナ / 全角カナ / ひらがな の 3 通りを同じ行へ。
        // 濁音の合成済み字（ガ・が…）もここに席を作る —— 半角なら 2 文字目に逃げるが、
        // 全角で渡ってきたときは 1 文字目そのものが濁音なので、席が無いと「他」へ落ちる。
        String[][] table = {
                {"あ", "ｱｲｳｴｵ", "アイウエオ", "あいうえお"},
                {"か", "ｶｷｸｹｺ", "カキクケコガギグゲゴ", "かきくけこがぎぐげご"},
                {"さ", "ｻｼｽｾｿ", "サシスセソザジズゼゾ", "さしすせそざじずぜぞ"},
                {"た", "ﾀﾁﾂﾃﾄ", "タチツテトダヂヅデド", "たちつてとだぢづでど"},
                {"な", "ﾅﾆﾇﾈﾉ", "ナニヌネノ", "なにぬねの"},
                {"は", "ﾊﾋﾌﾍﾎ", "ハヒフヘホバビブベボパピプペポ", "はひふへほばびぶべぼぱぴぷぺぽ"},
                {"ま", "ﾏﾐﾑﾒﾓ", "マミムメモ", "まみむめも"},
                {"や", "ﾔﾕﾖ", "ヤユヨ", "やゆよ"},
                {"ら", "ﾗﾘﾙﾚﾛ", "ラリルレロ", "らりるれろ"},
                {"わ", "ﾜｦﾝ", "ワヲンヴ", "わをんゔ"},
        };
        var map = new java.util.HashMap<Character, String>();
        for (String[] entry : table) {
            String row = entry[0];
            for (int i = 1; i < entry.length; i++) {
                for (char c : entry[i].toCharArray()) {
                    map.put(c, row);
                }
            }
        }
        return Map.copyOf(map);
    }

    /**
     * 読みの先頭 1 文字から五十音の行を決める。
     *
     * @param kana 半角カナ（日本郵便データの読み）でも全角カナ・ひらがなでもよい
     * @return ROWS のいずれか。読めないもの・空・null は {@link #OTHER}
     */
    public static String of(String kana) {
        if (kana == null || kana.isEmpty()) {
            return OTHER;
        }
        char head = kana.charAt(0);
        head = SMALL_TO_LARGE.getOrDefault(head, head);
        return ROW_OF.getOrDefault(head, OTHER);
    }
}
