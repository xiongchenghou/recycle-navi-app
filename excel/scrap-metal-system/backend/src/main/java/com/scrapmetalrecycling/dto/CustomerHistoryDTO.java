package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 伝票録入画面の「この客の全履歴」パネルの応答（{@code GET /customers/{id}/history}）。
 *
 * <p>退避スキーマ（2026-09-01 のリセットで隠した分）と現行の {@code public} を 1 本に束ねて返す。
 * 2 つの表は主キー空間が重なっているので、伝票の同一性は {@link Slip#key}（{@code 'A:123'} /
 * {@code 'P:456'}）で表す —— 生の {@code id} だけでは別の伝票が同じ番号で並ぶ。</p>
 *
 * <p>⚠️ {@code spring.jackson.default-property-inclusion=non_null} なので、
 * <b>null の項目は応答から丸ごと消える</b>。前端の型は全部 optional で受けること。</p>
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CustomerHistoryDTO {

    /** 主档の現在値（伝票側の控えではない） */
    private Customer customer;

    /** 期間指定に左右されない全期間の集計 */
    private Summary summary;

    /** 期間・作廃の絞り込みを適用した後の伝票（新しい順） */
    private List<Slip> slips;

    /** {@code cap} で切り落としたか。true なら {@link #slips} は古い側が欠けている */
    private boolean truncated;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class Customer {
        private Long id;
        private String name;
        private String nameKana;
        private String plateNo;
        private String plateRegion;
        private String plateClass;
        private String plateKana;
        private String region;
    }

    /**
     * 成立伝票（{@code COALESCE(status,'SAVED') NOT IN ('VOID','SAVED')}）だけを数えた全期間の集計。
     * {@code from}/{@code to} を指定しても<b>変わらない</b>。
     */
    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class Summary {
        /** 成立伝票の枚数（退避 + 現行）。{@code customers.total_transactions} と一致するはず */
        private long settledCount;
        /** うち退避スキーマ側（{@code src='A'}）の枚数 */
        private long archivedCount;
        /** 成立伝票の {@code total_amount}（税込）の合計 */
        private BigDecimal amount;
        /** 成立伝票の {@code total_net_weight} の合計 */
        private BigDecimal netWeight;
        /** 成立伝票の最古の取引日時 */
        private LocalDateTime firstAt;
        /** 成立伝票の最新の取引日時 */
        private LocalDateTime lastAt;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class Slip {
        /** {@code 'A:123'} / {@code 'P:456'}。前端の一意キーはこれを使う */
        private String key;
        /** "ARCHIVE" / "PUBLIC" */
        private String source;
        /** 出どころの表の中での id。<b>単独では一意でない</b> */
        private Long id;
        private Integer slipNo;
        private LocalDateTime transactionDate;
        private String slipType;
        private String status;
        private String paymentMethod;
        private BigDecimal totalAmount;
        private BigDecimal taxAmount;
        private BigDecimal totalNetWeight;
        private String operatorName;
        private String remarks;
        /** 取引時点の顧客名の控え（主档の現在値ではない） */
        private String customerName;
        /** 取引時点の車号の控え */
        private String plateNo;
        private List<Item> items;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class Item {
        private Integer lineNo;
        private String productName;
        /** V12 の控え列。退避表に列が無ければ null */
        private String category;
        private BigDecimal netWeight;
        /** V40 の控え列。null = 当時記録していない（表示は kg） */
        private String unit;
        private BigDecimal unitPrice;
        private String priceTaxMode;
        private BigDecimal amount;
    }
}
