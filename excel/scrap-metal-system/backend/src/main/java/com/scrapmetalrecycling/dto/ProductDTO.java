package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ProductDTO {

    private Long id;
    private String name;
    /** 外場の多言語品名（品目の多言語名の迁移）。更新時は null＝変更なし、空文字＝消す */
    private String nameEn;
    private String nameVi;
    private String nameZh;
    private BigDecimal unitPrice;
    /** 売値（税抜・V171）。null＝未設定。更新では null は「変更なし」—— 消すときは {@link #clearSalePrice} */
    private BigDecimal salePrice;
    /** 更新専用: true なら売値を未設定（NULL）へ戻す。updateById は null を SET に出さないので別の旗で渡す */
    private Boolean clearSalePrice;
    private String category;
    private Long categoryId;
    private BigDecimal dustRate;
    /** 固定控除 kg（V129）。開単で行の重量控除の初期値になる */
    private BigDecimal defaultWeightDeduction;
    /** 売りの控除 %（V177）。販売伝票の重量控除の初期値の率。0＝控除なし。更新では null＝変更なし */
    private BigDecimal saleDeductionRate;
    private String priceDirection;
    /**
     * 最後に単価が実際に動いた時刻（{@code price_history} の old≠new の最新）。改定履歴が無ければ null。
     * 商品選択の ▲▼ を 7 日以内の改定だけに出す材料（大王 2026-09-26）。{@code priceDirection} は一度立つと消えないため
     */
    private LocalDateTime priceChangedAt;
    private Boolean isActive;
    private String unit;
    private Integer sortOrder;

    // market reference fields
    private String marketMetalType;
    private BigDecimal recoveryRate;
    private BigDecimal processingFee;
    private LocalDateTime updatedAt;

    /** 作成日時（V12/F4）。V12 以前からある品目は null（作成時刻の記録が無い） */
    private LocalDateTime createdAt;

    /** 伝票入力からの自動登録品目（レビュー待ち。V11/F4） */
    private Boolean autoCreated;

    /** 自動登録の出所となった伝票番号 */
    private Integer createdFromSlipNo;

    /** UNCLASSIFIED / COPPER_BASED / OTHER_METAL / NOT_APPLICABLE */
    private String taxMaterialClassification;
    /** 税務材質既定を変更するときだけ必須。価格変更理由とは分離する。 */
    private String taxMaterialChangeReason;

    // computed at runtime (not stored in DB)
    private BigDecimal referencePrice;
    private BigDecimal suggestedPrice;
    /**
     * 参考価格の出どころ（{@code JX金属} / {@code metals-api(LME)} など）。
     *
     * <p>銅は自社建値、アルミ・亜鉛・ニッケルは自社建値が存在しないので市場参考 —
     * <b>同じ列に口径の違う数が並ぶ</b>。国際相場と国内建値は ~10%（国内プレミアム）
     * ずれるので、どちらの上に乗った提案なのかを画面が言えるようにする。</p>
     */
    private String referenceSource;

    /**
     * 改価の理由。更新時に受け取り、価格履歴の {@code MANUAL} 行へそのまま残す。
     *
     * <p>一括調整には元から理由欄が在ったのに、単品の改価には無く、
     * 履歴に数字だけが並んで<b>なぜ動かしたのかが後から分からなかった</b>。
     * 競合価格の画面から追随して直すときは「大畑 真鍮/黄銅 ¥1,450 追随」のように
     * 根拠を残せる。読み取り時は返さない（画面が必要としない）。</p>
     */
    private String changeReason;

    /**
     * どこで直したか（V218〔仮番〕・調価履歴の「方式」）。BOARD / SELECTOR / GRID / UNDO / COMPETITOR。
     * 知らない値は保存を止めずに捨てる（null で記録・WARN）。読み取り時は返さない。
     */
    private String changeSource;
}
