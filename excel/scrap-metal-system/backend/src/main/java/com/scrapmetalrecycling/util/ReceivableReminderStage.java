package com.scrapmetalrecycling.util;

import java.util.Map;

/**
 * 売掛金の期日段階を一か所で決める。
 *
 * <p>画面の4状態（本日期日 / 1〜7日超過 / 8〜30日超過 / 31日以上）と、
 * 自動通知だけが使う期日前の {@link #UPCOMING} を同じ境界にする。</p>
 */
public enum ReceivableReminderStage {
    UPCOMING,
    DUE_TODAY,
    WARN,
    ALERT,
    SEVERE;

    private static final Map<ReceivableReminderStage, Integer> RANK = Map.of(
            UPCOMING, 1,
            DUE_TODAY, 2,
            WARN, 3,
            ALERT, 4,
            SEVERE, 5);

    /**
     * @param daysUntil 期日 − 今日。負数は超過日数。
     * @param daysBefore UPCOMING として通知を始める日数。
     * @return 窓の外なら null。
     */
    public static ReceivableReminderStage fromDaysUntil(long daysUntil, int daysBefore) {
        if (daysUntil > daysBefore) return null;
        if (daysUntil > 0) return UPCOMING;
        if (daysUntil == 0) return DUE_TODAY;
        if (daysUntil >= -7) return WARN;
        if (daysUntil >= -30) return ALERT;
        return SEVERE;
    }

    /** 未知値は未通知扱いにして、次の有効段階を黙って落とさない。 */
    public static int rankOf(String value) {
        if (value == null) return 0;
        try {
            return RANK.get(ReceivableReminderStage.valueOf(value));
        } catch (IllegalArgumentException ignored) {
            return 0;
        }
    }
}
