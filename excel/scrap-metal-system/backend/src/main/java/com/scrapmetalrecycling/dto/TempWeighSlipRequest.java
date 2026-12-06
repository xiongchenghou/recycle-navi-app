package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

/**
 * 一時計量票の発行リクエスト。<b>型付きで受け、未知の項目は捨てる</b>（任意の JSON をそのまま冻結しない）。
 *
 * <p>客先・車号・証件・支払方法・署名は要らない。必要なのは「品名があり、総重が正の行」が 1 行以上、だけ。
 * 紙に出す正味・金額・税額・合計は<b>サーバーが正式伝票と同じ計算（{@code SlipLineCalculator}）で出す</b>。
 * だから<b>金額・正味・行ごとの税区分はここでは受け取らない</b>（送られても捨てる）。</p>
 *
 * @param clientRequestId  二重押し・再送で 2 枚目を作らないための鍵（クライアントが 1 回の押下ごとに作る）
 * @param slipType         PURCHASE / SALE
 * @param salePriceTaxMode 販売の<b>整単</b>の単価の税区分（EXCL=税抜 / INCL=税込。空は EXCL）。仕入では無視する
 * @param taxRate          販売の税率(%)。空は 10。仕入では無視する（内税 10 固定）
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record TempWeighSlipRequest(
        UUID clientRequestId,
        String slipType,
        String customerName,
        String plateNo,
        String salePriceTaxMode,
        BigDecimal taxRate,
        List<Item> items) {

    /**
     * @param grossWeight     総重（kg）。磅秤の読み
     * @param emptyWeight     皮重（kg）。空は 0
     * @param dustRate        ダスト率（%）。空は 0
     * @param weightDeduction 重量引（kg）。空は 0
     * @param unitPrice       単価（円）。<b>空（null）と 0 は別</b>: 0 は有効な単価（金額 ¥0・合計に入る）、
     *                        空は「まだ決まっていない」で、1 行でも空があれば税額・合計は出さない
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Item(String productName, BigDecimal grossWeight, BigDecimal emptyWeight, BigDecimal dustRate,
                       BigDecimal weightDeduction, BigDecimal unitPrice, String unit) {
    }
}
