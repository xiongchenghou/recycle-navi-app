package com.scrapmetalrecycling.util;

/**
 * 数量の単位の Java 側の口径（SQL 側は {@link UnitSql}）。大王 2026-10-09「単位は kg か 本 のみ」。
 *
 * <p>記録された単位があればそれ（前後の空白は刈る）。空・空白だけなら、品名に「タイヤ」を含むとき「本」、それ以外は「kg」。
 * フロントの {@code snapshotUnit()} と同じ判断。「単位不明」という第三の類は作らない。</p>
 */
public final class UnitRule {
    private UnitRule() {}

    /** SQL 側 {@link UnitSql#EFFECTIVE_UNIT} の BTRIM 集合と同じ（半角空白・タブ・改行・CR・FF・VT・全角空白）。ずらさない */
    private static final String TRIM = " \t\n\r\f\u000b\u3000";

    public static String effective(String unit, String productName) {
        String recorded = trim(unit);
        if (!recorded.isEmpty()) return recorded;
        return productName != null && productName.contains("タイヤ") ? "本" : "kg";
    }

    private static String trim(String value) {
        if (value == null) return "";
        int start = 0, end = value.length();
        while (start < end && TRIM.indexOf(value.charAt(start)) >= 0) start++;
        while (end > start && TRIM.indexOf(value.charAt(end - 1)) >= 0) end--;
        return value.substring(start, end);
    }
}
