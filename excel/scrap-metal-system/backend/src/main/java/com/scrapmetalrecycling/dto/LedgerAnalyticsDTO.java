package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 出納帳の統計区（第二批 Step7）の REST DTO 群。
 * フロントエンドはこの契約に対して並行開発されているため、フィールド名・形は変更しないこと（BINDING）。
 */
public final class LedgerAnalyticsDTO {

    private LedgerAnalyticsDTO() {
    }

    /**
     * 品目別集計1行。{@code unit} が {@code "kg"} 以外（タイヤ=本 等）のときは
     * {@code avgUnitPrice} は必ず {@code null} — 本数を分母にした「円/kg」は意味を持たない。
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ProductSummaryRow {
        private String productName;
        private String unit;
        private int count;
        private BigDecimal totalWeight;
        private BigDecimal totalAmount;
        /** null = 単価を出せない（重量0 または unit が kg でない） */
        private BigDecimal avgUnitPrice;
        private List<Long> slipIds;
        /** この従来行（品名＋旧単位）の中で確認できた記録時単位だけを使う。 */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> unitAverages;
        private ReportStatsDTO.ExcludedAmounts excludedAmounts;
    }

    /** 記帳された仕入明細の数量分析。現金支出/伝票金額とは独立した読み取り値。 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class QuantitySummary {
        private QuantityBreakdownDTO quantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> unitAverages;
        private ReportStatsDTO.ExcludedAmounts excludedAmounts;
    }

    /** 日別合計1行。補充（refill）は cash_ledger_entries に無いので含まない — 前端が deposits API と合成する */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class DailyTotalRow {
        private LocalDate date;
        private int count;
        private BigDecimal cashOut;
        private BigDecimal nonCashOut;
    }

    /**
     * 「出納帳に居てはいけない/居るのが怪しい」1行（2026-08-22）。
     *
     * <p>出納帳の一覧・集計は仕入だけを返すようになったので、外れた行は<b>誰の目にも触れなくなる</b>。
     * この DTO はその外れた行を人へ戻すためのもの。{@code reason} で直し方が変わる:</p>
     * <ul>
     *   <li>{@code SALE_IN_LEDGER} — 伝票は既に売り。<b>この行はそもそも存在してはいけない</b>。
     *       出納帳から外すだけでよい</li>
     *   <li>{@code SALES_PARTNER_AS_PURCHASE} — 伝票は仕入だが相手は既知の買主。
     *       <b>自動で直さない</b> — V19 が「立て過ぎ → 仕入が黙って売り扱いになり金額の2倍ずれる」と
     *       警告しており、いつも売る相手から一回買うこともある。人が見て決める</li>
     * </ul>
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class MisfiledRow {
        private Long entryId;
        private LocalDate entryDate;
        private Long slipId;
        private Integer slipNo;
        private String customerName;
        private BigDecimal amount;
        private String paymentMethod;
        /** 伝票側の現在の区分（PURCHASE / SALE）。NULL の旧行は PURCHASE に均してある */
        private String slipType;
        /**
         * 伝票の楽観ロック版数（V17）。<b>訂正の要求にそのまま載せる。</b>
         *
         * <p>これを送らないと後端は版数照合を省くので、一覧を開いたあとに VBA の再同期が
         * 金額や取引先を書き換えていても、画面が古い値を見せたまま<b>新しい記録を
         * 不可逆に訂正してしまう</b>。V17 以前の行は null（照合を省く）。</p>
         */
        private Integer slipVersion;
        /** 顧客マスタの売り先フラグ（V19/V20） */
        private boolean customerSalesPartner;
        /** SALE_IN_LEDGER / SALES_PARTNER_AS_PURCHASE */
        private String reason;
    }

    /**
     * まだ出納帳に届いていない・届いたら {@link MisfiledRow}（{@code SALES_PARTNER_AS_PURCHASE}）と
     * 同じ形の事故になる伝票1行（2026-08-22）。
     *
     * <p>{@link MisfiledRow} とは形が違うので共有しない —— こちらに出納帳の行（{@code entryId} /
     * {@code entryDate}）は無く、代わりに印刷日時 {@code printedAt} を持つ。直し方も違う:
     * 出納帳から外す手順は無く、{@code PATCH /slips/{id}/slip-type} で区分を訂正するだけでよい
     * （まだ何も記帳されていないので、外す対象自体が存在しない）。</p>
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class UnconfirmedSalesPartnerRow {
        private Long slipId;
        private Integer slipNo;
        private String customerName;
        private BigDecimal amount;
        private String paymentMethod;
        @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
        private LocalDateTime printedAt;
        /** 伝票の楽観ロック版数（V17）。{@link MisfiledRow#slipVersion} と同じ理由で訂正の要求にそのまま載せる */
        private Integer slipVersion;
    }

    /**
     * 印刷済み・出納帳未記入の伝票1行（未記入帯の母数）。
     *
     * <p>前端 {@code useLedgerStats.ts} の {@code selectPendingSlips} が
     * {@code /slips/search} の SlipDTO 切片から拾っていた形をそのまま踏襲する
     * （フィールド名は SlipDTO と同名・{@code printedAt} の書式も同じ）。
     * floor は後端の {@code app.cash.pending-floor-date} が決める。</p>
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class PendingPrintedRow {
        private Long id;
        private Integer slipNo;
        private String customerName;
        private String plateNo;
        private BigDecimal totalAmount;
        private String paymentMethod;
        private String status;
        /** NULL の旧行は PURCHASE に均してある */
        private String slipType;
        @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
        private LocalDateTime printedAt;
        /** 伝票の楽観ロック版数（V17） */
        private Integer version;
        /** Excel(VBA) 同期で作られた伝票か。false＝Web で開いた伝票（一覧の「Excel／Web」札） */
        private Boolean fromExcel;
        /** 取引日。「出納帳へ記入」はこの日の分として入る（今日ではない）ので、記入の前に見せる */
        @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
        private LocalDateTime transactionDate;
    }
}
