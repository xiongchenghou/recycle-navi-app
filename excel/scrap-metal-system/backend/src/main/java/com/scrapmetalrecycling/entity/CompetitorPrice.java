package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("competitor_prices")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CompetitorPrice {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 競合他社コード: SHINEI, OHATA */
    private String competitorCode;

    /** 競合他社の品目名（原文そのまま） */
    private String productName;

    /** 自社の品目名（マッピング済み, nullable） */
    private String mappedProductName;

    /** 買取価格 (円/kg) */
    private BigDecimal price;

    /** 前回価格 (円/kg) — 変動検知用 */
    private BigDecimal previousPrice;

    /** 価格取得日 */
    private LocalDate priceDate;

    /** データソースURL */
    private String sourceUrl;

    /** 取得元の所在都道府県。神奈川県以外はアラート対象外 */
    private String prefecture;

    /** INCLUSIVE / EXCLUSIVE。自社 Product.unitPrice は INCLUSIVE */
    private String taxBasis;

    /** EXACT / LOWER_BOUND / RANGE */
    private String priceForm;

    /**
     * 相手サイトが自称する更新日。{@link #priceDate}（こちらの取得日）とは別物。
     * 混同すると週 1 更新のサンビームの 7 日前の価格が今日の価格になる。
     * 解析できなかった場合は null のまま — 埋めると嘘になる。
     */
    private LocalDate sourceUpdatedAt;

    /**
     * 計価単位（{@code kg} / {@code 本}）。自社のタイヤ 2 品目と
     * 大畑のタイヤ付アルミホイールが「本」建て。単位違いは比較しない。
     */
    private String unit;

    /** 税込へ換算後の比較用価格。画面もアラートもこの列だけを見る */
    private BigDecimal normalizedPrice;

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
