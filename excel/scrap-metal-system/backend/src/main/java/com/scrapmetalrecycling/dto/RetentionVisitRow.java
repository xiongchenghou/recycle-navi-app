package com.scrapmetalrecycling.dto;

import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDate;

/** 客ごと・日ごとの来場 1 行（{@code RetentionVisitMapper.visitsSince}）。 */
@Data
public class RetentionVisitRow {
    private Long customerId;
    private LocalDate visitDay;
    private Boolean keyItem;
    private BigDecimal keyAmount;
    /** その日の買取の明細の合計（「直近 90 日の売上」の並び用） */
    private BigDecimal totalAmount;
}
