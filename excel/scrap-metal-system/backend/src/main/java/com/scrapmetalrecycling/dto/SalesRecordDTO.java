package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

/** 売鉄記録（F8-B4）の応答型 */
public class SalesRecordDTO {

    /** Line amounts must never be averaged across inclusive and exclusive tax bases. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class TaxBasisGroup {
        private String taxBasis;
        private List<ReportStatsDTO.UnitAverage> unitAverages;
        private ReportStatsDTO.ExcludedAmounts excludedAmounts;
    }

    /** 明細1行 = 1品目。列名は Excel の売鉄記録シートに対応させている */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Row {
        private Long slipId;
        private Integer slipNo;
        private LocalDateTime transactionDate;
        private Long customerId;
        private String customerName;
        private Integer lineNo;
        private String productName;
        private String category;
        private BigDecimal grossWeight;      // 総重量
        private BigDecimal emptyWeight;      // 空車重量(皮重)
        private BigDecimal dustRate;         // ダスト%
        private BigDecimal dustDeduction;    // ダスト引き
        private BigDecimal weightDeduction;  // 重量引き
        /** Unmodified detail-unit snapshot; null is not inferred from the product master. */
        private String recordedUnit;
        private BigDecimal netWeight;        // 正味重量
        private BigDecimal unitPrice;
        /** 入力単価の税区分。旧 NULL は EXCL として扱う。 */
        private String priceTaxMode;        // 単価
        private BigDecimal amount;           // 金額
        /**
         * その伝票の税率(%)。NULL = V25 以前の内税伝票。
         * NULL のとき unitPrice は<b>税込</b>で、税抜への逆算はしない（÷1.1 禁止）。
         */
        private BigDecimal taxRate;
        /** 伝票の区分がそのまま SALE だったか。false = 買い手判定で救済した歴史行 */
        private Boolean explicitSale;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Summary {
        /** Additional analysis; legacy monetary and count fields retain their original scope. */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<TaxBasisGroup> taxBasisGroups;
        private long slipCount;
        private BigDecimal totalInclTax;
        private BigDecimal taxAmount;
        private BigDecimal totalExclTax;
        private BigDecimal netWeight;
        /** うち「買い手判定で救済した」歴史伝票の枚数 */
        private long rescuedCount;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ByCustomer {
        /** Additional analysis; legacy monetary and count fields retain their original scope. */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<TaxBasisGroup> taxBasisGroups;
        private Long customerId;
        private String customerName;
        private long slipCount;
        private BigDecimal totalInclTax;
        private BigDecimal netWeight;
        private LocalDateTime lastDate;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ByProduct {
        /** Additional analysis; legacy monetary and count fields retain their original scope. */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<TaxBasisGroup> taxBasisGroups;
        private String productName;
        private String category;
        private long lineCount;
        private BigDecimal netWeight;
        /** 明細金額の単純和。税区分が混ざりうる（mixedTax を見ること） */
        private BigDecimal lineAmount;
        /** 平均単価 = lineAmount / netWeight。混在期間では意味が薄い */
        private BigDecimal avgUnitPrice;
        /** true = この品目に旧内税(税込単価)と外税(税抜単価)が混ざっている */
        private boolean mixedTax;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class MonthlyPoint {
        /** Additional analysis; legacy monetary and count fields retain their original scope. */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<TaxBasisGroup> taxBasisGroups;
        private int year;
        private int month;
        /** 年度内の位置（0=9月 … 11=8月） */
        private int fiscalIndex;
        private long slipCount;
        private BigDecimal totalInclTax;
        private BigDecimal netWeight;
    }

    /** 取りこぼし警告（税理士レポートの検査12 と同じ思想） */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Warnings {
        /** epoch 以降に「買い手名義なのに仕入で切られた」伝票 */
        private List<MisclassifiedSlip> misclassified;
        private BigDecimal misclassifiedAmount;
        /** 顧客が紐付いていない販売伝票の件数（集計には入れていない） */
        private long unlinkedSaleCount;
        /** 判定の境界。この日以降は伝票の取引区分が権威 */
        private String epoch;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class MisclassifiedSlip {
        private Long slipId;
        private Integer slipNo;
        private LocalDateTime transactionDate;
        private String customerName;
        private BigDecimal totalAmount;
    }
}
