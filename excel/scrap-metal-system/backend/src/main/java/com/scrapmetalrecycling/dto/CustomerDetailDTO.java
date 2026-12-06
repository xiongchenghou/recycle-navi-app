package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CustomerDetailDTO {

    // 基本情報
    private Long id;
    private String region;
    private String plateNo;
    private String plateRegion;
    private String plateClass;
    private String plateKana;
    private String name;
    private String nameKana;
    private String invoiceRegistration;
    private String invoiceRegistrationStatus;
    private LocalDateTime invoiceRegistrationVerifiedAt;
    private String invoiceRegistrationVerificationSource;
    /** 登録番号を最後に登録・変更した時刻と人（V192〔仮番〕・読むだけ） */
    private LocalDateTime invoiceRegistrationEnteredAt;
    private String invoiceRegistrationEnteredBy;
    /** 屋号（個人事業主だけ・伝票の宛名の既定）。更新で null は触らない・空文字は外す */
    private String tradeName;
    private String features;
    private LocalDateTime createdAt;
    private LocalDateTime lastTransactionAt;
    private String[] tags;
    private String photo;

    // 身分証写しの追跡（V74）。いずれも読み取り専用 — 詳細パネルの表示用
    /** 写しを取った時刻（JST）。NULL = まだ取っていない */
    private LocalDateTime idDocumentCopiedAt;
    /** {@code idDocumentCopiedAt != null} の派生値 */
    private Boolean idDocumentCopied;
    private String address;
    private java.time.LocalDate birthDate;
    /** 証件番号（全号）。大王裁定 2026-09-03 により伏せない */
    private String idDocumentNo;
    /** 郵便番号（V111・便6）。税理士 CSV が読む。編集画面が 5 項目まとめて送るため<b>返す必要がある</b> */
    private String postalCode;
    /** 電話（V111・便6）。顧客主档の番号 —— 担当者の番号（`customer_contacts.phone`）とは別物 */
    private String phone;

    /** V77: 人が明示した顧客区分。NULL = 未指定（画面側は推定を出す） */
    private String customerKind;

    // 集計統計（V79 以降、回数・金額・重量・初回/最終は履歴退避の基線を含む通算）
    private int totalTransactions;
    /** V79: totalTransactions のうち履歴退避分。既存の履歴一覧・月別・品目集計は public のみ。 */
    private int archivedTransactions;
    private BigDecimal totalAmount;
    private BigDecimal totalWeight;
    /** Recorded detail units only; the legacy scalar above is never reinterpreted as kg. */
    private QuantityBreakdownDTO quantityBreakdown;
    private ArchivedQuantityCoverage archivedQuantityCoverage;
    private LocalDateTime firstTransactionDate;
    private LocalDateTime lastTransactionDate;

    // 品目別TOP
    private List<ProductStatItem> topProducts;

    // 月別推移
    private List<MonthlyStatItem> monthlyTrend;

    // 品目構成
    private List<ProductStatItem> productComposition;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class ProductStatItem {
        private String productName;
        private int txCount;
        private BigDecimal totalWeight;
        private BigDecimal totalAmount;
        private QuantityBreakdownDTO quantityBreakdown;
        private List<SalesRecordDTO.TaxBasisGroup> taxBasisGroups;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class MonthlyStatItem {
        private String month;
        private int txCount;
        private BigDecimal totalAmount;
        private BigDecimal totalWeight;
        private QuantityBreakdownDTO quantityBreakdown;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class ArchivedQuantityCoverage {
        private long baselineTransactions;
        private long matchedTransactions;
        /** Original archived_net_weight scalar, unclassified; never part of quantities. */
        private BigDecimal legacyTotalQuantity;
        /** Header coverage only. Unknown recorded units and absent details remain in QB. */
        private boolean complete;
    }
}
