package com.scrapmetalrecycling.util;

import net.sourceforge.pinyin4j.PinyinHelper;
import net.sourceforge.pinyin4j.format.HanyuPinyinCaseType;
import net.sourceforge.pinyin4j.format.HanyuPinyinOutputFormat;
import net.sourceforge.pinyin4j.format.HanyuPinyinToneType;
import net.sourceforge.pinyin4j.format.exception.BadHanyuPinyinOutputFormatCombination;

/**
 * 拼音转换工具类 — 将中文/汉字转换为拼音，用于顾客搜索。
 * 日文汉字（如 田中→tianzhong）也可被转换为中文读法的拼音，
 * 作为补充搜索手段。
 *
 * <h2>国字（中国語の拼音辞書に存在しない字）の扱い（大王の裁定 2026-08-21）</h2>
 * <p>峠・榊・辻・椛・凪・麿・込・匂・桝・笹 等は日本でしか使われない字（国字）や
 * 中国語では別字扱いの異体字で、pinyin4j の Unihan 由来辞書には読みが無い。
 * <b>以前はここで「読みが無い」を「文字として扱ってよい」と取り違え、生の漢字を
 * そのまま拼音欄へ追記していた</b> — 井下・四本松のような一見普通の姓は無事でも、
 * 峠田・榊原のような国字混じりの姓は「峠tian」のような、検索しても絶対に
 * ヒットしない壊れた拼音が保存されていた。</p>
 *
 * <p>直し方: pinyin4j が読めなかった文字は拼音欄に<b>混入させない</b>（読めた文字
 * だけで拼音を組む）。そのうえで、1文字でも読めなかった字があれば、Kuromoji
 * （{@link FuriganaUtil}、ふりがな生成で既に使っている辞書）による実際の日本語読みを
 * ローマ字化（{@link KanaRomajiUtil}）して拼音の末尾に足す。中国語拼音の習慣とは
 * 別の体系だが、pinyin/pinyin_initial は「検索に引っかかりさえすればよい」自由文字列
 * なので、2つの体系が混在しても実害はない。30万ある日本の姓すべてを解決するもの
 * ではないが、「検索しても絶対に出てこない」という一番悪い状態は無くなる。</p>
 */
public final class PinyinUtil {

    private static final HanyuPinyinOutputFormat FORMAT = new HanyuPinyinOutputFormat();

    static {
        FORMAT.setCaseType(HanyuPinyinCaseType.LOWERCASE);
        FORMAT.setToneType(HanyuPinyinToneType.WITHOUT_TONE);
    }

    private PinyinUtil() {}

    /** CJK統合漢字（拡張Aを含む）か。FuriganaUtil.containsKanji と同じ範囲 */
    private static boolean isCjkIdeograph(char c) {
        return (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF);
    }

    /** 1文字の拼音（読めなければ null）。BadHanyuPinyinOutputFormatCombination も null 扱い */
    private static String pinyinOf(char c) {
        try {
            String[] arr = PinyinHelper.toHanyuPinyinStringArray(c, FORMAT);
            return (arr != null && arr.length > 0) ? arr[0] : null;
        } catch (BadHanyuPinyinOutputFormatCombination e) {
            return null;
        }
    }

    /**
     * 将字符串转换为完整拼音（无声调、小写、无空格）。
     * 非汉字字符保持原样。国字等で読めない字が混じっていれば、末尾に日本語読みの
     * ローマ字を補って検索キーを保つ（上のクラス javadoc 参照）。
     * 例: "张三" → "zhangsan", "田中太郎" → "tianzhongtailang", "峠田" → "tiantougeta"
     */
    public static String toPinyin(String input) {
        if (input == null || input.isBlank()) return "";
        StringBuilder sb = new StringBuilder();
        boolean anyUnconverted = false;
        for (char c : input.toCharArray()) {
            if (Character.isWhitespace(c)) continue;
            if (isCjkIdeograph(c)) {
                String py = pinyinOf(c);
                if (py != null) {
                    sb.append(py); // 使用第一个读音（最常见）
                } else {
                    anyUnconverted = true; // 生の漢字は入れない — 検索できない文字列になる
                }
            } else if (Character.isLetterOrDigit(c)) {
                sb.append(Character.toLowerCase(c));
            }
        }
        if (anyUnconverted) {
            String romaji = KanaRomajiUtil.toRomaji(FuriganaUtil.toHiragana(input));
            if (!romaji.isBlank()) sb.append(romaji);
        }
        return sb.toString();
    }

    /**
     * 提取拼音首字母。
     * 例: "张三" → "zs", "田中太郎" → "tztl", "ABC" → "abc"
     * 国字混じりで日本語読みを補ったときは、その読み全体の先頭1文字だけを足す
     * （他の頭文字と同じ「1文字=1音」の粒度に合わせるため）。
     */
    public static String toPinyinInitial(String input) {
        if (input == null || input.isBlank()) return "";
        StringBuilder sb = new StringBuilder();
        boolean anyUnconverted = false;
        for (char c : input.toCharArray()) {
            if (Character.isWhitespace(c)) continue;
            if (isCjkIdeograph(c)) {
                String py = pinyinOf(c);
                if (py != null) {
                    sb.append(py.charAt(0));
                } else {
                    anyUnconverted = true;
                }
            } else if (Character.isLetterOrDigit(c)) {
                sb.append(Character.toLowerCase(c));
            }
        }
        if (anyUnconverted) {
            String romaji = KanaRomajiUtil.toRomaji(FuriganaUtil.toHiragana(input));
            if (!romaji.isBlank()) sb.append(romaji.charAt(0));
        }
        return sb.toString();
    }
}
