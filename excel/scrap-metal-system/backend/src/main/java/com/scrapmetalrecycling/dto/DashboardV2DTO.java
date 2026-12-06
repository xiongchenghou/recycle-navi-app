package com.scrapmetalrecycling.dto;

import lombok.*;
import java.math.BigDecimal;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class DashboardV2DTO {

    private TodaySummary todaySummary;
    private List<DailyTrend> weeklyTrend;
    private List<CategoryBreakdown> categoryBreakdown;
    private List<TopCustomer> topCustomers;
    private List<HourlyActivity> hourlyActivity;
    private StatusSummary statusSummary;
    private CashFlowSummary cashFlow;
    private List<TopProduct> topProducts;

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class TodaySummary {
        /** 以下 4 つは仕入(PURCHASE)限定 — 集計 SQL が slip_type で絞っている(Fix7 口径分離) */
        private int slipCount;
        private BigDecimal totalAmount;
        private BigDecimal totalWeight;
        private BigDecimal avgAmountPerSlip;
        private int yesterdaySlipCount;
        private BigDecimal yesterdayTotalAmount;
        private BigDecimal yesterdayTotalWeight;
        private QuantityBreakdownDTO quantityBreakdown;
        private QuantityBreakdownDTO yesterdayQuantityBreakdown;

        /**
         * 販売(SALE)伝票の合計金額。**仕入とは別掲**（F8-E）。
         *
         * <p>totalAmount が仕入限定であることは画面から見えず、売鉄が月 30-40 枚
         * 走るようになった今は「合計金額」に売上が入っていないと気付けない。
         * 同じ行に並べて初めて口径が読める。</p>
         */
        private BigDecimal saleAmount;
        private BigDecimal yesterdaySaleAmount;
        /**
         * 販売(SALE)伝票の件数。金額だけ別掲しても「何枚の売上なのか」が分からず、
         * 隣の「仕入 N件」と並べたときに片方だけ件数が無い状態になっていた。
         */
        private int saleCount;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class DailyTrend {
        private String date;
        private int slipCount;
        private BigDecimal totalAmount;
        private BigDecimal totalWeight;
        private QuantityBreakdownDTO quantityBreakdown;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class CategoryBreakdown {
        private String categoryName;
        private String color;
        private BigDecimal totalAmount;
        private BigDecimal totalWeight;
        private int itemCount;
        private QuantityBreakdownDTO quantityBreakdown;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class TopCustomer {
        private String customerName;
        private String plateNo;
        private BigDecimal totalAmount;
        private int slipCount;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class HourlyActivity {
        private int hour;
        private int slipCount;
        private BigDecimal totalAmount;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class StatusSummary {
        private int savedCount;
        private int printedCount;
        private int ledgerConfirmedCount;
        /** 印刷済み・未記入の買取（後日払いを除く）。首页「未処理」= savedCount + これ。旧サーバーは返さない */
        private Integer unrecordedPurchaseCount;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class CashFlowSummary {
        private BigDecimal totalDeposits;
        private BigDecimal totalPayments;
        private BigDecimal totalExpenses;
        /** 買掛金の現金支払（P2-17）。balance の控除項に含まれるため、画面の明細行として露出しないと
         *  「三行の差 ≠ 純増減」に見える（差額の出所が画面上に無い） */
        private BigDecimal totalPayablePayments;
        private BigDecimal balance;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class TopProduct {
        private String productName;
        private String category;
        private BigDecimal totalWeight;
        private BigDecimal totalAmount;
        private int transactionCount;
        private QuantityBreakdownDTO quantityBreakdown;
    }
}
