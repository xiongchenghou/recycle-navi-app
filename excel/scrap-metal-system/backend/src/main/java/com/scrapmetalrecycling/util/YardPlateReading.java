package com.scrapmetalrecycling.util;

/**
 * 来場カメラの画像から読んだナンバー（四要素）を、開単へ渡せる形に整える。
 *
 * <p><b>読めなかった物を、読めたことにしない。</b> ここを通った値は開単の車号・車牌詳細へ
 * 預填されるので、間違った 4 桁は「空」より悪い（別の客が候補の先頭に来る）。
 * 1 文字でも怪しければその要素は {@code null} にする —— 補わない・詰めない・推測しない。</p>
 *
 * <p>判断はここ 1 箇所。読む側（視覚モデルの呼び出し）と書く側（{@code yard_vehicle_events}
 * の {@code plate_*_guess}）は、この記録だけを見る。</p>
 *
 * @param region  地名（例: 湘南）。読めなければ null
 * @param classNo 分類番号（例: 330・30A）。読めなければ null
 * @param kana    平仮名 1 文字（駐留軍等の英字 1 文字も可）。読めなければ null
 * @param serial  一連番号の数字だけ（1〜4 桁・先頭の「・」は落とす）。読めなければ null
 */
public record YardPlateReading(String region, String classNo, String kana, String serial, Level level) {

    /** どこまで読めたか。開単へ何を預填してよいかはこれで決まる。 */
    public enum Level {
        /** 四要素とも読めた —— 車号と車牌詳細を預填してよい。 */
        FULL,
        /** 一連番号は読めたが、他のどれかが読めなかった —— 車号だけ。 */
        SERIAL_ONLY,
        /** 一連番号が読めなかった —— 何も預填しない。 */
        NONE
    }

    /** 分類番号の 2・3 桁目に使われる英字（国土交通省）。 */
    private static final String CLASS_LETTERS = "ACFHKLMPXY";

    /** 交付されない平仮名。 */
    private static final String UNUSED_KANA = "おしへん";

    public static YardPlateReading of(String region, String classNo, String kana, String serial) {
        String r = normalizeRegion(region);
        String c = normalizeClassNo(classNo);
        String k = normalizeKana(kana);
        String s = normalizeSerial(serial);
        Level level;
        if (s == null) {
            level = Level.NONE;
        } else if (r != null && c != null && k != null) {
            level = Level.FULL;
        } else {
            level = Level.SERIAL_ONLY;
        }
        return new YardPlateReading(r, c, k, s, level);
    }

    /**
     * 同じ車を撮った 2 枚の読みを合わせる。
     *
     * <p><b>一連番号が割れたら、どちらも採らない</b>（どちらが正しいかはここでは決められない。
     * 間違った 4 桁を預填するより、空のほうがよい）。一連番号が同じなら、片方でしか読めなかった
     * 要素は読めたほうを採り、<b>両方読めて食い違った要素は空にする</b>。</p>
     */
    public static YardPlateReading merge(YardPlateReading a, YardPlateReading b) {
        boolean aRead = a != null && a.level != Level.NONE;
        boolean bRead = b != null && b.level != Level.NONE;
        if (!aRead && !bRead) return new YardPlateReading(null, null, null, null, Level.NONE);
        if (!aRead) return b;
        if (!bRead) return a;
        if (!a.serial.equals(b.serial)) return new YardPlateReading(null, null, null, null, Level.NONE);
        String r = agreed(a.region, b.region);
        String c = agreed(a.classNo, b.classNo);
        String k = agreed(a.kana, b.kana);
        Level level = (r != null && c != null && k != null) ? Level.FULL : Level.SERIAL_ONLY;
        return new YardPlateReading(r, c, k, a.serial, level);
    }

    private static String agreed(String x, String y) {
        if (x == null) return y;
        if (y == null) return x;
        return x.equals(y) ? x : null;
    }

    private static String normalizeRegion(String raw) {
        if (raw == null) return null;
        String v = raw.strip();
        int length = v.codePointCount(0, v.length());
        if (length < 1 || length > 4) return null;
        boolean allJapanese = v.codePoints().allMatch(cp -> {
            Character.UnicodeScript script = Character.UnicodeScript.of(cp);
            return script == Character.UnicodeScript.HAN
                    || script == Character.UnicodeScript.HIRAGANA
                    || script == Character.UnicodeScript.KATAKANA;
        });
        return allJapanese ? v : null;
    }

    private static String normalizeClassNo(String raw) {
        if (raw == null) return null;
        String v = toHalfWidth(raw.strip()).toUpperCase(java.util.Locale.ROOT);
        if (v.isEmpty() || v.length() > 3) return null;
        if (!isAsciiDigit(v.charAt(0))) return null;
        for (int i = 1; i < v.length(); i++) {
            char ch = v.charAt(i);
            if (!isAsciiDigit(ch) && CLASS_LETTERS.indexOf(ch) < 0) return null;
        }
        return v;
    }

    private static String normalizeKana(String raw) {
        if (raw == null) return null;
        String v = toHalfWidth(raw.strip());
        if (v.codePointCount(0, v.length()) != 1) return null;
        int cp = v.codePointAt(0);
        if (Character.UnicodeScript.of(cp) == Character.UnicodeScript.HIRAGANA) {
            return UNUSED_KANA.indexOf(cp) >= 0 ? null : v;
        }
        if ((cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z')) {
            return v.toUpperCase(java.util.Locale.ROOT);
        }
        return null;
    }

    /**
     * 一連番号。実物は 4 つの席で、1000 未満は先頭の席が「・」になる（・・・1／・1 23／12-34）。
     * 「・」は<b>先頭に連なっているときだけ</b>落とす。数字の後ろに来たら読み違いなので捨てる。
     */
    private static String normalizeSerial(String raw) {
        if (raw == null) return null;
        String v = toHalfWidth(raw);
        StringBuilder digits = new StringBuilder();
        for (int i = 0; i < v.length(); i++) {
            char ch = v.charAt(i);
            if (isAsciiDigit(ch)) {
                digits.append(ch);
            } else if (ch == '-' || Character.isWhitespace(ch)) {
                // 席の区切り。読み飛ばす
            } else if (ch == '・' || ch == '･' || ch == '·' || ch == '.' || ch == '•') {
                if (digits.length() > 0) return null;
            } else {
                return null;
            }
        }
        if (digits.length() < 1 || digits.length() > 4) return null;
        // 0 で始まる一連番号は実在しない（上の桁が無ければ「・」）。「・」や他の字を 0 と読み違えた読みなので採らない。
        // 開単の車号も 0 埋めせずに持っている（1 → "1"）ので、通すと別の車号として預填される
        if (digits.charAt(0) == '0') return null;
        return digits.toString();
    }

    private static boolean isAsciiDigit(char ch) {
        return ch >= '0' && ch <= '9';
    }

    /** 全角の英数字・ハイフン・空白を半角へ。和字はそのまま。 */
    private static String toHalfWidth(String s) {
        StringBuilder out = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch >= '！' && ch <= '～') {
                out.append((char) (ch - 0xFEE0));
            } else if (ch == '　') {
                out.append(' ');
            } else if (ch == '－' || ch == 'ー' || ch == '‐' || ch == '–' || ch == '—' || ch == '−') {
                out.append('-');
            } else {
                out.append(ch);
            }
        }
        return out.toString();
    }
}
