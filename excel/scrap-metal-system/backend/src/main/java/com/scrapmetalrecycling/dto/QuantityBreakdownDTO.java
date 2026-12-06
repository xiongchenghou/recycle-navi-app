package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.util.List;

/** 明細の記録時単位ごとの数量。単位不明の数量を kg として補完しない。 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class QuantityBreakdownDTO {
    @Builder.Default
    private List<Quantity> quantities = List.of();
    /** 単位が空で正味数量がゼロでない明細行数。数量合計には含めない。 */
    private long unknownUnitRows;
    /** 明細が1行もなく、伝票の旧合計数量がゼロでない伝票数。 */
    private long missingDetailSlips;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class Quantity {
        private String unit;
        private BigDecimal quantity;
    }
}
