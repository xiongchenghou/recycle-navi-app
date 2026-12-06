package com.scrapmetalrecycling.dto;

import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CompetitorPriceDTO {
    private Long id;
    private String competitorCode;
    private String competitorName;
    private String productName;
    private String mappedProductName;
    private BigDecimal price;
    private BigDecimal previousPrice;
    private BigDecimal priceChange;
    private LocalDate priceDate;

    /** 自社の現在価格（フロント比較用） */
    private BigDecimal ourPrice;
    /** 自社との価格差 */
    private BigDecimal priceDiff;
    /**
     * 対応する自社品目の ID。
     *
     * <p>この画面から単価を直せるようにするために足した。名前から引き当てる規則
     * （記号の全角半角を吸収する {@link com.scrapmetalrecycling.util.JapaneseNameNormalizer}）は
     * <b>後端に一本だけ</b>置きたい — 前端でもう一度実装すると、片方だけ直したときに
     * 「価格は出るのに更新先が見つからない」という食い違いが生まれる。</p>
     */
    private Long ourProductId;

    /** 取得元の所在都道府県。画面のバッジに出す */
    private String prefecture;

    /** INCLUSIVE / EXCLUSIVE。画面のバッジに出す */
    private String taxBasis;

    /** EXACT / LOWER_BOUND / RANGE */
    private String priceForm;

    /** <b>相手が自称する更新日</b>。priceDate（こちらの取得日）と混同しない */
    private java.time.LocalDate sourceUpdatedAt;

    /** 税込へ換算後の価格。画面の比較はこれだけを見る */
    private BigDecimal normalizedPrice;

    /**
     * <b>6 つ</b>のゲートを全部通ったか
     * （{@link com.scrapmetalrecycling.service.CompetitorComparabilityGate} と数も並びも揃える）
     */
    private Boolean comparable;

    /**
     * 通らなかったゲート（REGION / MAPPING / FRESHNESS / PRICE_FORM / TAX_BASIS / UNIT）。
     * 画面の C 区で<b>「なぜ比較できないか」を行ごとに書く</b>ために要る。
     */
    private java.util.List<String> failedGates;
}
