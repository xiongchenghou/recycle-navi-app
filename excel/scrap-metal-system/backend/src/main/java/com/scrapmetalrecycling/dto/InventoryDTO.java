package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.util.List;

/**
 * 在庫管理関連DTO
 */
public class InventoryDTO {

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class StockLevelResponse {
        private Long productId;
        private String productName;
        private String category;
        private BigDecimal inboundWeight;
        private BigDecimal outboundWeight;
        private BigDecimal adjustmentWeight;
        private BigDecimal currentStock;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class OutboundShipmentRequest {
        private String shipmentDate;
        private String buyerName;
        private String operatorName;
        private String notes;
        private List<OutboundItemRequest> items;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class OutboundItemRequest {
        private Long productId;
        private String productName;
        private BigDecimal weight;
        private BigDecimal unitPrice;
        private BigDecimal amount;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class StocktakingRequest {
        private String periodStart;
        private String periodEnd;
        private String operatorName;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class StocktakingConfirmRequest {
        private List<StocktakingItemInput> items;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class StocktakingItemInput {
        private Long productId;
        private BigDecimal actualWeight;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class PagedResult<T> {
        private long total;
        private int page;
        private int size;
        private int totalPages;
        private List<T> list;
    }
}
