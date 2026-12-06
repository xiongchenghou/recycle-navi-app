package com.scrapmetalrecycling.util;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;

/**
 * 後日払い（大王 2026-09-27 11:0x〜11:1x 問答卡）の規則の<b>唯一の出どころ</b>（後端）。
 *
 * <p>後日払い＝仕入で、今日は現金を渡さず、お客様が伝票を持って来た日に現金で払う第 4 の支払方法。
 * 待ちの間は買掛金（purchase_payables）の行で持ち、約定日は {@code due_date}。</p>
 * <ul>
 *   <li>約定日の既定は伝票の日の翌日（草稿①「默认明天」）</li>
 *   <li>伝票の日より前にはできない・最長 {@value #MAX_DAYS} 日（総指揮 0 の判断 2026-09-27）</li>
 *   <li>一度に全額（分割しない・大王）</li>
 * </ul>
 */
public final class PayLaterRule {

    private PayLaterRule() {}

    public static final String METHOD = "PAY_LATER";
    public static final int MAX_DAYS = 30;

    public static boolean isPayLater(String paymentMethod) {
        return METHOD.equals(paymentMethod);
    }

    /**
     * 約定日を決める。空なら翌日、書式違い・伝票の日より前・{@value #MAX_DAYS} 日より先は 400。
     *
     * @param slipDate 伝票の日（取引日）
     * @param raw      画面から来た yyyy-MM-dd（null・空は既定）
     */
    public static LocalDate resolveDueDate(LocalDate slipDate, String raw) {
        if (raw == null || raw.isBlank()) return slipDate.plusDays(1);
        LocalDate d;
        try {
            d = LocalDate.parse(raw.trim());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("お支払予定日は yyyy-MM-dd で指定してください: " + raw);
        }
        if (d.isBefore(slipDate)) {
            throw new IllegalArgumentException("お支払予定日は伝票の日（" + slipDate + "）より前にはできません");
        }
        if (d.isAfter(slipDate.plusDays(MAX_DAYS))) {
            throw new IllegalArgumentException("お支払予定日は伝票の日から " + MAX_DAYS + " 日以内にしてください");
        }
        return d;
    }

    private static final String[] WEEKDAY = {"月", "火", "水", "木", "金", "土", "日"};

    /**
     * 伝票の紙に刷る後日払いの印（大王 2026-09-27: 未払は「未払 お支払予定日 M/D（曜）」、
     * 払った後の補印は「支払済 M/D」）。後日払いでなければ null（何も刷らない）。
     */
    public static String paperMark(LocalDate dueDate, java.time.LocalDateTime paidAt) {
        if (paidAt != null) {
            return "支払済 " + paidAt.getMonthValue() + "/" + paidAt.getDayOfMonth();
        }
        if (dueDate == null) return null;
        return "未払 お支払予定日 " + dueDate.getMonthValue() + "/" + dueDate.getDayOfMonth()
                + "（" + WEEKDAY[dueDate.getDayOfWeek().getValue() - 1] + "）";
    }
}

