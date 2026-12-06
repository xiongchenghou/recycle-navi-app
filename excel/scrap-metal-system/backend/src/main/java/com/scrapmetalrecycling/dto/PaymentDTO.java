package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PaymentDTO {

    private Long id;
    private Long customerId;

    /**
     * 買主名（表示用）。入金履歴の行は出荷と違い名前のスナップショットを持たないため、
     * 顧客マスタから引いて返す。売り先フラグの無い顧客や精算済みで未収一覧から
     * 消えた顧客でも、履歴が「顧客#ID」にならないようにする。
     */
    private String customerName;

    private BigDecimal amount;

    @JsonFormat(pattern = "yyyy-MM-dd")
    private LocalDate paymentDate;

    /** 支払方法: BANK_TRANSFER, CHECK, CASH, OFFSET */
    private String paymentMethod;

    private String evidenceFile;
    private String notes;
    private String operatorName;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime createdAt;

    /** 消込済み合計 */
    private BigDecimal allocatedTotal;

    /** 未消込残高 */
    private BigDecimal unallocatedAmount;

    /**
     * 記録と同時に FIFO 自動消込するか（F8-C）。null/true = する。
     * false のときだけ「入金だけ先に記録して、後から手で充てる」運用になる。
     */
    private Boolean autoAllocate;

    /** ACTIVE / VOIDED（V26） */
    private String status;
    private LocalDateTime voidedAt;
    private String voidedBy;

    /** 消込明細 */
    @Builder.Default
    private List<AllocationDTO> allocations = new ArrayList<>();

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class AllocationDTO {
        private Long id;
        private Long shipmentId;
        private String shipmentNo;
        private BigDecimal allocatedAmount;

        @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
        private LocalDateTime createdAt;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class AllocationRequest {
        private Long shipmentId;
        private BigDecimal amount;
    }
}
