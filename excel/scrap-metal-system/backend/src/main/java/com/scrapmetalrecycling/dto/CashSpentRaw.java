package com.scrapmetalrecycling.dto;

import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** 「今日の仕入で払った現金」の元になる出納帳の現金行 1 件と、その伝票が属する束の集計（SQL の 1 行そのまま） */
@Data
public class CashSpentRaw {
    private Long id;
    private Long slipId;
    private Integer slipNo;
    private String customerName;
    private String operatorName;
    private LocalDateTime confirmedAt;
    private LocalDate entryDate;
    private BigDecimal amount;
    /** 続き伝票なら 1 枚目の id（1 枚目自身・単独の伝票は null） */
    private Long continuationOfSlipId;
    /** この伝票を 1 枚目とする束の、非作廃・印刷済以上の全枚の税込合計 */
    private BigDecimal bundleTotal;
    private Integer bundleSize;
    /** その伝票の顧客（slips.customer_id。無い伝票は null） */
    private Long customerId;
    /** 支払方法（{@code findLedgerBundleRaw} だけが入れる。現金の行だけを読む {@code findCashSpentRaw} では null） */
    private String paymentMethod;
}
