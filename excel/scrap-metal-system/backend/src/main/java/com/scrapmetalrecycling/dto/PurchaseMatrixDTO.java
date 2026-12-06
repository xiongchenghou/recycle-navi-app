package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 仕入記録の升目（設計 §B）。行=期間・列=品目・升目=重量/金額/件数。
 * 旧集計フィールドは互換用に保持する。追加の単位別分析は各階層に持ち、前期値は品目合計・全体だけに持つ。
 */
public final class PurchaseMatrixDTO {

    private PurchaseMatrixDTO() {
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Cell {
        private BigDecimal weight;
        private BigDecimal amount;
        private int count;
        /**
         * 加重平均単価。<b>null = 単価を出してはいけない</b>
         * （重量0 / 単位が kg でない / その品目に単位が混在している）。
         * 0 と混同しないこと —— 「0円で買った」と「単価が意味を持たない」は別物。
         */
        private BigDecimal avgUnitPrice;
        /** 記録時単位ごとの分析値。旧重量・金額・件数とは別の追加契約。 */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> unitAverages;
        private ReportStatsDTO.ExcludedAmounts excludedAmounts;

    }

    /** 期間1行ぶん（粒度により日/週/月/年のいずれか） */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Row {
        /** 表示用ラベル（日: "2026-08-23" / 週月年もその粒度の代表日） */
        private String bucketLabel;
        /** この行が覆う実際の日付範囲（升目クリック時のドリルダウンにそのまま渡す） */
        private LocalDate bucketStart;
        private LocalDate bucketEnd;
        private Map<String, Cell> cells;
        /** 解決済み分類ごとの升目。平均はその行の有効金額/同じ単位の数量から算出する。 */
        private Map<String, Cell> categoryCells;
        private BigDecimal totalWeight;
        private BigDecimal totalAmount;
        private int totalCount;
        /**
         * この行の加重平均単価。<b>鉄と銅を混ぜた「混合平均」</b>なので、
         * 品目構成が変わっただけで動く —— 価格の指標として読ませないこと（画面の凡例で明示する）。
         * kg 以外の単位の品目は分子・分母の<b>両方から</b>外す。
         */
        private BigDecimal avgUnitPrice;
        /** 記録時単位ごとの分析値。旧重量・金額・件数とは別の追加契約。 */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> unitAverages;
        private ReportStatsDTO.ExcludedAmounts excludedAmounts;

    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ProductTotal {
        private String productName;
        private String unit;
        private BigDecimal totalWeight;
        private BigDecimal totalAmount;
        /** null = 単価を出せない（重量0 または unit が kg でない） */
        private BigDecimal avgUnitPrice;
        /** 直前の同じ長さの期間との比較（%）。前期データが無ければ null */
        private BigDecimal prevPeriodDeltaPct;
        /**
         * <b>単価</b>の前期比（%）。金額の前期比とは別に持つ。
         *
         * <p>🔴 これが無いと、升目を単価表示に切り替えたとき<b>画面が嘘をつく</b> ——
         * 数量が倍・単価据え置きの月は金額が +100% なので、単価が並んでいる表に
         * 「+100%」と出て「単価が倍になった」と読める。</p>
         */
        private BigDecimal prevPeriodUnitPriceDeltaPct;
        /** この品目で単価を出してよいか（kg 単位で、単位の混在が無い） */
        private boolean unitPriceEligible;
        /** 解決後のカテゴリ（1品目 = 1カテゴリ）。V12 スナップショット由来 */
        private String category;
        /** 実分類が2つ以上あった = マスタ確認の合図（解決は金額最大で行っている） */
        private boolean categoryConflict;
        /** 記録時単位ごとの分析値。旧重量・金額・件数とは別の追加契約。 */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> unitAverages;
        private ReportStatsDTO.ExcludedAmounts excludedAmounts;
        /** 直前の同じ日数の期間。単価の比較は同一unitの組だけで行う。 */
        private QuantityBreakdownDTO previousQuantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> previousUnitAverages;
        private ReportStatsDTO.ExcludedAmounts previousExcludedAmounts;

    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class GrandTotal {
        private BigDecimal totalWeight;
        private BigDecimal totalAmount;
        private int totalCount;
        private BigDecimal prevPeriodDeltaPct;
        /** 全体の加重平均単価（kg 品目のみの混合平均）。出せなければ null */
        private BigDecimal avgUnitPrice;
        /** 単価の前期比（%）。{@link ProductTotal#getPrevPeriodUnitPriceDeltaPct} と同じ理由で必要 */
        private BigDecimal prevPeriodUnitPriceDeltaPct;
        /** 記録時単位ごとの分析値。旧重量・金額・件数とは別の追加契約。 */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> unitAverages;
        private ReportStatsDTO.ExcludedAmounts excludedAmounts;
        /** 直前の同じ日数の期間。単価の比較は同一unitの組だけで行う。 */
        private QuantityBreakdownDTO previousQuantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> previousUnitAverages;
        private ReportStatsDTO.ExcludedAmounts previousExcludedAmounts;

    }

    /**
     * カテゴリ（鉄類 / 銅類 / …）1つぶん（第2便 ⑨）。列の折り畳み表示に使う。
     *
     * <p>1品目 = 1カテゴリに解決してあるので
     * {@code Σ categoryTotals.totalAmount == grand.totalAmount} が必ず成り立つ。</p>
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class CategoryTotal {
        private String category;
        /** このカテゴリに属する品目名。金額降順 = 展開したときの列の並び順 */
        private List<String> products;
        private BigDecimal totalWeight;
        private BigDecimal totalAmount;
        private int totalCount;
        /** kg 品目だけの混合平均。出せなければ null */
        private BigDecimal avgUnitPrice;
        /** 実分類が2つ以上あった品目を含む = マスタ確認の合図 */
        private boolean hasCategoryConflict;
        /** 記録時単位ごとの分析値。旧重量・金額・件数とは別の追加契約。 */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> unitAverages;
        private ReportStatsDTO.ExcludedAmounts excludedAmounts;

    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class MatrixResponse {
        /** その期間に取引のあった品目だけ。totalAmount 降順（裁定14） */
        private List<String> products;
        private List<Row> rows;
        private List<ProductTotal> productTotals;
        private GrandTotal grand;
        /** カテゴリ別の合計。金額降順。列の折り畳みに使う（第2便 ⑨） */
        private List<CategoryTotal> categoryTotals;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class PaymentBreakdownRow {
        private String paymentMethod;
        private BigDecimal totalWeight;
        private BigDecimal totalAmount;
        /** 記録時単位ごとの分析値。旧重量・金額・件数とは別の追加契約。 */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> unitAverages;
        private ReportStatsDTO.ExcludedAmounts excludedAmounts;

    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Coverage {
        private int totalDays;
        /** 未記入の残留が無い日数(totalDays - missingDays) */
        private int coveredDays;
        /** 印刷済み・出納帳未記入の伝票が1件以上残っている日数 */
        private int missingDays;
        /** 未記入の伝票件数(日数ではなく件数) */
        private int pendingCount;
        private BigDecimal pendingAmount;
        /** ドリルダウン用: 未記入伝票の明細一覧(printed_at昇順) */
        private List<PendingSlipRow> pendingSlips;
    }

    /**
     * 仕入先別の1行（第2便 ⑧）。「誰にいくら払ったか」。
     *
     * <p>件数を2つ持つのは意図的 —— 升目側の「件」は明細行数なので、伝票枚数だけを
     * 「件」と名乗らせると出納帳の件数と食い違う。</p>
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class SupplierSummaryRow {
        /** null = 顧客マスタ未登録（控え名で束ねた行） */
        private Long customerId;
        /** マスタの現在名。無ければ伝票の控え名 */
        private String customerName;
        /** V19 の売り先フラグ = 「売りを買いとして数えていないか」の目印 */
        private boolean salesPartner;
        /** 伝票枚数 */
        private int slipCount;
        /** 明細行数（升目の「件」と同じ数え方） */
        private int lineCount;
        private BigDecimal totalWeight;
        private BigDecimal totalAmount;
        /** null = kg 明細が無い / kg 重量が 0 */
        private BigDecimal avgUnitPrice;
        /** true = 非kg明細（タイヤ等）を除いて単価を出した */
        private boolean unitPricePartial;
        /**
         * 最終<b>記帳</b>日。取引日ではない —— この画面の窓は {@code entry_date} で切っているので、
         * 取引日を出すと窓の外の日付が並ぶ。
         */
        private LocalDate lastEntryDate;
        /** 記録時単位ごとの分析値。旧重量・金額・件数とは別の追加契約。 */
        private QuantityBreakdownDTO quantityBreakdown;
        private List<ReportStatsDTO.UnitAverage> unitAverages;
        private ReportStatsDTO.ExcludedAmounts excludedAmounts;

    }

    /**
     * 二重計上の疑い（V19 の売り先フラグ由来）。
     *
     * <p><b>2種類を混ぜない。</b> 意味も、この画面の数字との関係も違う:</p>
     * <ul>
     *   <li>{@code included*} = 伝票は仕入だが相手が売り先（SALES_PARTNER_AS_PURCHASE）。
     *       <b>この画面の集計に入っている</b> —— 売りを買いとして数えているかもしれない分</li>
     *   <li>{@code excluded*} = 伝票が既に売り（SALE_IN_LEDGER）。<b>口径で既に外れている</b> ——
     *       出納帳に行だけ残った残骸で、ここの数字には影響しない</li>
     * </ul>
     *
     * <p>⚠️ {@code includedAmount} と {@link GrandTotal#totalAmount} で割り算をしないこと。
     * 前者は伝票合計（{@code cash_ledger_entries.amount}）、後者は品名 NOT NULL の明細合計
     * （{@code Σ slip_items.amount}）で<b>測り方が違う</b>。「仕入の N%」を出したいなら
     * 分子も同じ JOIN で測り直す。</p>
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class MisfiledWarning {
        private int includedCount;
        private BigDecimal includedAmount;
        private int excludedCount;
        private BigDecimal excludedAmount;
        /** 明細（既存 DTO をそのまま再利用 — 訂正は出納帳側の既存経路で行う） */
        private List<LedgerAnalyticsDTO.MisfiledRow> rows;
    }

    /** カバレッジカードのドリルダウン行: 印刷済みだが出納帳へまだ記入されていない伝票1件 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class PendingSlipRow {
        private Long slipId;
        private Integer slipNo;
        private String customerName;
        private String plateNo;
        private BigDecimal totalAmount;
        private String paymentMethod;
        private LocalDateTime printedAt;
        private Integer version;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class CellSlipRow {
        private Long entryId;
        private Long slipId;
        private Integer slipNo;
        private String customerName;
        private LocalDate entryDate;
        private String paymentMethod;
        private BigDecimal netWeight;
        private BigDecimal amount;
        private String unit;
        /** 実際の明細スナップショット。NULL/空白をkgに補完しない。 */
        private String recordedUnit;

    }
}
