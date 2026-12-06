package com.scrapmetalrecycling.dto;

import java.math.BigDecimal;

/**
 * 売掛金リマインダの買主 1 社ぶんの集約（V41）。
 * ReceivableReminderService が組み立て、NotificationService が本文へ描画する。
 *
 * @param customerName   買主名（統合先の現役名）
 * @param amount         未収残高の合計
 * @param shipmentCount  対象の出荷枚数
 * @param maxOverdueDays 最長超過日数。超過なしは 0
 * @param minDaysUntil   期日までの最短日数（超過ありのときは表示に使わない）
 */
public record ReceivableReminderTarget(
        String customerName,
        BigDecimal amount,
        int shipmentCount,
        int maxOverdueDays,
        int minDaysUntil) {
}
