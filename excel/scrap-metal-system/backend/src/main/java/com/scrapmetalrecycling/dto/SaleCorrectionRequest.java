package com.scrapmetalrecycling.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.math.BigDecimal;
import java.util.List;

/**
 * 売鉄記録の検収訂正（裁定 258〔仮番〕）。買主が量り直した重量・品名・単価で、売り伝票の明細を丸ごと置き換える。
 *
 * <p>金額・正味・税は<b>送らせない</b>（後端が {@code SlipLineCalculator} で計算する・手で金額を入れる道は作らない）。</p>
 */
@Data
public class SaleCorrectionRequest {

    /** 画面が持っている版数（楽観ロック）。必須 —— 自動保存なので、古い画面が新しい数を黙って上書きしないように */
    @NotNull
    private Integer version;

    @NotEmpty
    @Size(max = 7)
    @Valid
    private List<Line> items;

    @Data
    public static class Line {
        /** 既存の行の id（新しい行は null） */
        private Long itemId;
        private Long productId;
        private String productName;
        private BigDecimal grossWeight;
        private BigDecimal emptyWeight;
        /** 既存のダスト率（旧い 5% の伝票など）。「引き」を打ち直した行は 0 を送る */
        private BigDecimal dustRate;
        /** この行自身の引き（kg）。「うち」で抜いた公斤は含めない —— 後端が足して重量引にする */
        private BigDecimal ownDeduction;
        private BigDecimal unitPrice;
        /** EXCL / INCL */
        private String priceTaxMode;
        /** 「うち」の行なら、抜いた元の行の番号（この配列の 1 始まりの位置） */
        private Integer splitOf;
    }
}
