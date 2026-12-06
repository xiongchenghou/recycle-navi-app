package com.scrapmetalrecycling.dto;

import java.math.BigDecimal;

/**
 * 外場から届いたタブの黄帯「この車番は今日 HH:MM に No.xxxxx を印刷済みです」の 1 枚（{@code GET /slips/printed-today}・
 * D 草稿 2uR4VHGvUvLBU6CFikhTyU・大王 2026-10-20）。
 *
 * @param slipId       伝票 id（「No.xxxxx を開く」「同じ荷 → 閉じる」に使う）
 * @param slipNo       伝票番号
 * @param printedTime  初回印刷の時刻 {@code HH:mm}（JST の壁時計。前端で時区を換算しない）
 * @param productName  最初の品目の品名（無ければ null）
 * @param itemCount    品目の数（2 以上なら前端が「ほか」を付ける）
 * @param netWeight    正味の合計 kg
 * @param totalAmount  税込合計
 * @param slipType     PURCHASE / SALE
 */
public record SamePlateSlipDTO(
        Long slipId,
        Integer slipNo,
        String printedTime,
        String productName,
        int itemCount,
        BigDecimal netWeight,
        BigDecimal totalAmount,
        String slipType) {
}
