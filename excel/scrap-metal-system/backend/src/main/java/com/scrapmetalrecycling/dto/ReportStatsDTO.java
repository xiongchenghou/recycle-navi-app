package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.util.List;

/**
 * レポート強化用 DTO 群（Part: 報表増強）
 *
 * 統計口径:
 *   - 顧客貢献度 / 銅価連動の仕入側は PURCHASE のみ（COALESCE(slip_type,'PURCHASE')）
 *   - VOID(作廃済み)伝票は常に除外
 */
public class ReportStatsDTO {

    /** 顧客貢献度ランキング1行 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class CustomerContribution {
        /** 元の集約識別子。旧伝票の未設定IDはnull（控え名で集約）。 */
        private Long customerId;
        private String customerName;
        private String plateNo;
        /** 伝票数 */
        private int slipCount;
        /** 仕入金額合計（税込） */
        private BigDecimal totalAmount;
        /** 総重量(kg) */
        private BigDecimal totalWeight;
        /** 平均単価(円/kg) = totalAmount / totalWeight（重量0なら null） */
        private BigDecimal avgUnitPrice;
        /** 期間仕入総額に対する構成比(%) */
        private BigDecimal sharePercent;
        private QuantityBreakdownDTO quantityBreakdown;
        private List<UnitAverage> unitAverages;
        private ExcludedAmounts excludedAmounts;
    }

    /** 品目マージン分析1行（product_name スナップショット結合） */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ProductMargin {
        private String productName;
        /** 仕入側（PURCHASE 伝票） */
        private BigDecimal purchaseWeight;
        private BigDecimal purchaseAmount;
        /** 仕入平均単価（仕入実績なし or 重量0なら null） */
        private BigDecimal purchaseAvgPrice;
        /** 売鉄側（SALE 伝票） */
        private BigDecimal saleWeight;
        private BigDecimal saleAmount;
        /** 売却平均単価（売却実績なし or 重量0なら null） */
        private BigDecimal saleAvgPrice;
        /** マージン = saleAvgPrice - purchaseAvgPrice（片側欠損時は null） */
        private BigDecimal margin;
        private QuantityBreakdownDTO purchaseQuantityBreakdown;
        private QuantityBreakdownDTO saleQuantityBreakdown;
        private List<UnitMargin> unitMargins;
        private ExcludedAmounts purchaseExcludedAmounts;
        private ExcludedAmounts saleExcludedAmounts;
    }

    /** 銅価×仕入量 日次連動ポイント */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class CopperCorrelationPoint {
        /** yyyy-MM-dd */
        private String date;
        /** JX金属建値(円/kg) — その日の相場データなしは null */
        private BigDecimal copperPrice;
        /** 銅類カテゴリ仕入重量(kg) */
        private BigDecimal purchaseWeight;
        /** 銅類カテゴリ仕入金額(円) */
        private BigDecimal purchaseAmount;
        private QuantityBreakdownDTO quantityBreakdown;
        private ExcludedAmounts excludedAmounts;
    }

    /** 既知の同一単位かつ数量のある明細だけによる分析用平均。旧金額の配賦ではない。 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class UnitAverage {
        private String unit;
        private BigDecimal quantity;
        private BigDecimal amountWithQuantity;
        /** 正味合計が0以下ならnull。 */
        private BigDecimal avgUnitPrice;
    }

    /** 平均単価に使わない明細金額。2つの集合は重複しない。伝票税込額との差ではない。 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ExcludedAmounts {
        private BigDecimal zeroQuantityAmount;
        private BigDecimal unknownUnitAmount;
    }

    /** 1品目の下位に置く単位別比較。片側欠落や平均算出不能時はnull。 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class UnitMargin {
        private String unit;
        private BigDecimal purchaseQuantity;
        private BigDecimal purchaseAmountWithQuantity;
        private BigDecimal purchaseAvgPrice;
        private BigDecimal saleQuantity;
        private BigDecimal saleAmountWithQuantity;
        private BigDecimal saleAvgPrice;
        private BigDecimal margin;
    }
}
