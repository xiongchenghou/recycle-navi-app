package com.scrapmetalrecycling.dto;

import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 顧客統合ウィザード（F4 Part3）の REST DTO 群。
 * フロントエンドはこの契約に対して並行開発されているため、
 * フィールド名・形は変更しないこと（BINDING）。
 */
public final class CustomerMergeDTO {

    private CustomerMergeDTO() {
    }

    /** 統合プレビューに出す顧客1件のスナップショット */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class MergeSideDTO {
        private Long id;
        private String name;
        private String plateNo;
        private String region;
        private String features;

        /** 取引件数（PURCHASE・VOID除外） */
        private int slipCount;
        private LocalDateTime lastTransactionAt;
        private BigDecimal totalAmount;

        /** 未払い（UNPAID/PARTIAL）の買掛金<strong>件数</strong>。UI は「N件」と表示する */
        private int openPayables;
        private BigDecimal prepaidBalance;

        private String defaultPaymentMethod;
        private Integer closingDay;
        private Integer paymentDay;
    }

    /** GET /customers/{targetId}/merge-preview?sourceId= */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class MergePreviewDTO {
        private MergeSideDTO source;
        private MergeSideDTO target;
        /** 突き合わせて食い違っている点（支払条件など）。UI が警告として並べる */
        private List<String> conflicts;
    }

    /** POST /customers/{targetId}/merge */
    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class MergeRequest {
        private Long sourceCustomerId;
        /**
         * 必須 — 理由の無い統合は後から検証できない。
         * 上限はDB列幅（V11: reason VARCHAR(200)）と揃える（超過は500ではなく400）。
         */
        @Size(max = 200, message = "統合理由は200文字以内で入力してください")
        private String reason;
    }

    /** POST /customers/{targetId}/merge のレスポンス */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class MergeResultDTO {
        private Long mergeId;
        private Long sourceCustomerId;
        private Long targetCustomerId;
        /** テーブル別の付け替え件数 */
        private Map<String, Integer> movedCounts;
        /** 統合元から統合先へ繰り越した前払残高 */
        private BigDecimal mergedPrepaidBalance;
        /** 統合先に引き継がれた旧名・旧車号（「旧: ○○」の検索対象） */
        private List<String> formerIdentities;
    }
}
