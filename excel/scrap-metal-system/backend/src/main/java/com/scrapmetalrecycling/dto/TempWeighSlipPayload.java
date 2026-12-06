package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.math.BigDecimal;
import java.util.List;

/**
 * 紙に出した内容の冻結（{@code temp_weigh_slips.payload_json}）。検証・計算済みの値だけを持つ。
 * 空欄は {@code null}（空文字にしない）。再印刷は<b>この冻結内容から描く</b>（再計算しない）。
 *
 * <p>{@code totalAmount} / {@code taxAmount} は<b>全行に単価がある（0 を含む）ときだけ</b>入る。
 * 1 行でも単価が空なら両方 {@code null}（紙にも出さない）。</p>
 *
 * @param salePriceTaxMode 販売のみ（EXCL / INCL）。仕入は {@code null}
 * @param taxRate          紙に出す税率(%)。仕入は 10（内税固定）
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record TempWeighSlipPayload(
        String slipType,
        String customerName,
        String plateNo,
        String salePriceTaxMode,
        BigDecimal taxRate,
        BigDecimal totalAmount,
        BigDecimal taxAmount,
        List<Item> items) {

    /** 金額が出るのは単価がある行だけ。{@code unitPrice} が {@code null} の行は {@code amount} も {@code null} */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Item(String productName, BigDecimal grossWeight, BigDecimal emptyWeight, BigDecimal dustRate,
                       BigDecimal dustDeduction, BigDecimal weightDeduction, BigDecimal netWeight,
                       BigDecimal unitPrice, BigDecimal amount, String unit) {
    }

    /** 全行に単価がある（0 を含む）＝税額・合計を出してよい */
    public boolean priceComplete() {
        return totalAmount != null;
    }
}
