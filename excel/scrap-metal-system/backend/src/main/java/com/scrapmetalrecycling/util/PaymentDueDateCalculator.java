package com.scrapmetalrecycling.util;

import java.time.LocalDate;
import java.time.YearMonth;

/**
 * 買掛金支払期日計算（V7 / F1会計基盤）
 *
 * ルール（決定的・タイムゾーン非依存）:
 *   MONTHLY かつ締日(closingDay)+支払日(paymentDay)が両方設定済み:
 *     1. 締月 = 伝票日の日 <= min(締日, 当月日数) ? 当月 : 翌月
 *     2. 期日 = 締月の翌月の支払日。支払日が月の日数を超える場合
 *        （31=月末扱い等）は月末にクランプ。年跨ぎは自然にロール。
 *   TRANSFER または設定欠落（MONTHLYで締日/支払日いずれか欠落を含む）:
 *     期日 = 伝票日 + 30日
 */
public final class PaymentDueDateCalculator {

    private PaymentDueDateCalculator() {
    }

    public static LocalDate computeDueDate(LocalDate slipDate, String paymentMethod,
                                           Integer closingDay, Integer paymentDay) {
        if ("MONTHLY".equals(paymentMethod) && closingDay != null && paymentDay != null) {
            YearMonth slipMonth = YearMonth.from(slipDate);
            // 締日を当月の日数にクランプ（31=月末扱い）
            int effectiveClosing = Math.min(closingDay, slipMonth.lengthOfMonth());
            // 締月: 締日以内なら当月、超えていれば翌月
            YearMonth closingMonth = slipDate.getDayOfMonth() <= effectiveClosing
                    ? slipMonth
                    : slipMonth.plusMonths(1);
            // 期日 = 締月の翌月の支払日（月末クランプ）
            YearMonth dueMonth = closingMonth.plusMonths(1);
            int dueDay = Math.min(paymentDay, dueMonth.lengthOfMonth());
            return dueMonth.atDay(dueDay);
        }
        // TRANSFER・設定欠落・その他 → 伝票日 + 30日
        return slipDate.plusDays(30);
    }
}
