package com.scrapmetalrecycling.dto;

import lombok.*;

import java.math.BigDecimal;
import java.util.List;

/**
 * 現金日結の「月／四半期／年」まとめ（大王 2026-10-25 問答卡・D 草稿 81QaHsgRBDSgEtiSK6jo2v「照这版做」）。
 *
 * <p>口径: 仕入（PURCHASE）だけ・作廃／テスト／未印刷（SAVED）は外す（ダッシュボードの集計と同じ述語）。
 * 金額は伝票の税込合計（total_amount）で、印紙代は引かない。日付は伝票日付（transaction_date）。
 * 日付はすべて ISO の文字列（yyyy-MM-dd）。</p>
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PurchasePeriodSummaryDTO {

    /** MONTH / QUARTER / YEAR */
    private String unit;
    /** 期間の初日 */
    private String from;
    /** 集計の最終日（今日を含む期間なら今日、過ぎた期間なら期末） */
    private String to;
    /** 期末（月末・四半期末・年末）。to より後の日・月は「これから」 */
    private String periodEnd;

    private BigDecimal totalAmount;
    private int slipCount;
    private BigDecimal avgAmountPerSlip;
    /** 単位が kg の明細の正味の合計（本などは入れない） */
    private BigDecimal kgWeight;

    /** 支払方法ごと。順は 現金 → 月結 → 振込 → 後払い → その他。足すと totalAmount になる */
    private List<PaymentPart> payments;

    private int customerCount;
    /** この客の最初の仕入伝票がこの期間に入っている人数 */
    private int newCustomerCount;
    private int existingCustomerCount;

    /** 前の期間の同じ長さ（10/1〜10/25 なら 9/1〜9/25） */
    private Comparison comparison;

    /** 月は日ごと（期末まで・これからの日は future）、四半期・年は月ごと */
    private List<Bucket> buckets;

    /** 品目の上位 10（金額順） */
    private List<ProductRow> topProducts;
    /** 上位 10 以外の品目（品名の無い調整行を含む） */
    private ProductRow otherProducts;
    /** 品目の数（品名のある物） */
    private int productCount;
    /** 明細金額の合計（品目の占比の分母） */
    private BigDecimal productsTotal;

    /** お客様の上位 10（金額順） */
    private List<CustomerRow> topCustomers;

    /**
     * 合計に入っていない「未印刷のまま残った仕入伝票」（今日の分は外す・大王 2026-11-02 問答卡「标出来＋给清单」）。
     * 口径は変えない: 数字の横に「含まない」と言うためだけの材料。
     */
    private int unprintedSlipCount;
    private BigDecimal unprintedAmount;
    /** 古い順・最大 {@code UNPRINTED_LIMIT} 枚（枚数と金額は全部） */
    private List<UnprintedSlip> unprintedSlips;

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class PaymentPart {
        /** CASH / MONTHLY / TRANSFER / PAY_LATER / それ以外はそのまま */
        private String method;
        private int slipCount;
        private BigDecimal amount;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class Comparison {
        private String from;
        private String to;
        private BigDecimal totalAmount;
        private int slipCount;
        private BigDecimal avgAmountPerSlip;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class Bucket {
        /** 日（月の表示）または月の初日（四半期・年の表示） */
        private String start;
        private int slipCount;
        private BigDecimal amount;
        private BigDecimal cashAmount;
        /** 集計の最終日より後（まだ来ていない日・月） */
        private boolean future;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class ProductRow {
        private String name;
        private BigDecimal amount;
        private BigDecimal kgWeight;
        /** kg 以外の数量（本など）。無ければ 0 */
        private BigDecimal otherQuantity;
        /** kg 以外の単位（本など）。無ければ null */
        private String otherUnit;
        /** otherProducts のときだけ: 含まれる品目の数 */
        private Integer count;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class CustomerRow {
        private Long customerId;
        private String name;
        private int slipCount;
        private BigDecimal amount;
        private boolean newCustomer;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class UnprintedSlip {
        private Long id;
        private Integer slipNo;
        /** 取引日（yyyy-MM-dd） */
        private String date;
        private BigDecimal amount;
        private String plateNo;
        private String paymentMethod;
    }
}
