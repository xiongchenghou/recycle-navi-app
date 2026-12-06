package com.scrapmetalrecycling.util;

/**
 * {@code queryForMap} / {@code queryForList} が返す生の値を安全に受け取る小道具。
 *
 * <p><b>なぜ要るのか</b>: PostgreSQL の JDBC ドライバは {@code uuid} 列を
 * {@link java.util.UUID} で返す。{@code (String) map.get("id")} と書くと
 * 実行時に {@code ClassCastException} になる —— コンパイルは通るので、
 * 実 DB を通すテストが無ければ本番で初めて分かる類の穴。
 * {@code RowMapper} の {@code rs.getString()} は文字列化してくれるので差が出ないが、
 * Map 経由だけこうなる。混在させると読み手が油断するので、Map 経由は必ずここを通す。</p>
 */
public final class SqlValues {

    private SqlValues() {
    }

    /** uuid / text / numeric などを文字列で受ける。null は null のまま */
    public static String str(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    /** integer / bigint / numeric を long で受ける */
    public static Long lng(Object value) {
        return value == null ? null : ((Number) value).longValue();
    }

    /** 必須の long（無ければ設計上の異常なので落とす） */
    public static long requiredLong(Object value, String field) {
        Long v = lng(value);
        if (v == null) throw new IllegalStateException("必須の数値列が NULL: " + field);
        return v;
    }

    public static Integer intOrNull(Object value) {
        return value == null ? null : ((Number) value).intValue();
    }

    /**
     * {@code TIMESTAMPTZ} を {@link java.time.OffsetDateTime} で受ける。
     *
     * <p>UUID と同じ罠: {@code RowMapper} の {@code rs.getObject(col, OffsetDateTime.class)} は
     * 変換してくれるが、<b>{@code queryForMap} 経由だと {@code java.sql.Timestamp} で来る</b>。
     * 直接キャストするとコンパイルは通り、実行時に {@code ClassCastException} になる。
     * 1 度目は uuid 列で踏み、2 度目がこれ。だから Map 経由の型変換は全部ここに集める。</p>
     */
    public static java.time.OffsetDateTime ts(Object value) {
        if (value == null) return null;
        if (value instanceof java.time.OffsetDateTime o) return o;
        if (value instanceof java.sql.Timestamp t) {
            return t.toInstant().atZone(CatalogTimeZone.ZONE).toOffsetDateTime();
        }
        throw new IllegalStateException("時刻列を解釈できない型: " + value.getClass());
    }

    /** {@link JstBusinessDate} を参照すると循環するので、ゾーンだけここに持つ */
    private static final class CatalogTimeZone {
        static final java.time.ZoneId ZONE = java.time.ZoneId.of("Asia/Tokyo");
    }
}
