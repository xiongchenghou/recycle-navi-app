package com.scrapmetalrecycling.dto;

import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/** 別収費用の集計の 1 行（伝票の取引日・客・支払方法・担当を添える） */
@Data
public class OffSlipChargeStatRow {
    private Long id;
    private Long slipId;
    private Integer slipNo;
    private LocalDateTime transactionDate;
    private String customerName;
    private String paymentMethod;
    private String operatorName;
    /** 伝票が作廃（合計に入れない・画面は灰色で残す） */
    private Boolean voided;
    private String name;
    private String unitKind;
    private String unitLabel;
    private BigDecimal quantity;
    private Integer unitPrice;
    private Integer defaultPrice;
    private Integer amount;
    private String createdBy;
    /** 行を書いた時刻（画面の「時刻」列・応用側で JST を明示して書く） */
    private LocalDateTime createdAt;
}
