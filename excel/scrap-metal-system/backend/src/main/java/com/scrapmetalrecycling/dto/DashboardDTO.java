package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class DashboardDTO {

    private Integer totalSlipsToday;
    /** 本日の仕入合計（PURCHASE伝票のみ。SALE=売鉄は saleAmount に別掲） */
    private BigDecimal totalAmountToday;
    /** 本日の売上合計（SALE=売鉄伝票のみ） */
    private BigDecimal saleAmount;
    @Builder.Default
    private List<TopProductDTO> topProducts = new ArrayList<>();

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class TopProductDTO {
        private String productName;
        private BigDecimal totalWeight;
        private BigDecimal totalAmount;
    }

}
