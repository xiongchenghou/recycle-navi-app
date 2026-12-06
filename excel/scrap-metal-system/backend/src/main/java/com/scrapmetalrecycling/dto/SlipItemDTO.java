package com.scrapmetalrecycling.dto;

import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class SlipItemDTO {

    private Long id;
    private Integer lineNo;
    private Long productId;
    private String productName;
    private BigDecimal grossWeight;
    private BigDecimal emptyWeight;
    private BigDecimal dustRate;
    private BigDecimal dustDeduction;
    private BigDecimal weightDeduction;
    private BigDecimal netWeight;
    private BigDecimal unitPrice;
    /** 入力単価の税区分。旧 NULL は EXCL として扱う。 */
    private String priceTaxMode;
    private BigDecimal amount;
    /** 記録時の単位スナップショット（V40）。null = 不明 → 表示は kg */
    private String unit;
    private String taxMaterialClassification;
    private String taxMaterialClassificationSource;
    private String taxMaterialOriginalClassification;
    private String taxMaterialOverrideReason;
    private String taxMaterialOverriddenBy;
    private LocalDateTime taxMaterialOverriddenAt;

    /**
     * 格の大秤の出所（V203・大秤データ活用 第 3 条〔仮番〕）。source＝TRUCK（秤から）／COPY（上の皮重と同じ）／null（手打ち・旧い行）。
     * value＝秤の数（手で直した後も直す前の読み値）。take_id＝scale_takes.id（取り入れた直後のまま保存した時だけ）。
     * 🔴 紙・PDF・客の iPad には載せない（印刷 DTO は逐字段で組むので自然に載らない）
     */
    private String grossScaleSource;
    private BigDecimal grossScaleValue;
    private Long grossScaleTakeId;
    private String tareScaleSource;
    private BigDecimal tareScaleValue;
    private Long tareScaleTakeId;
    /**
     * 取り入れ方（V209 {@code scale_takes.take_mode}・大秤データ活用 第 1・2 条〔仮番〕）。take_id から引く読むだけの列。
     * JUST_LEFT＝車が降りた後に取り入れ（札「秤・直前」）／UNSTABLE＝揺れ中に取り入れ（札「秤・ゆれ中」）。
     * 安定の取り入れ（今までの全部）・take_id の無い格・引けなかった時は null（札は今までどおり「秤」）。🔴 紙・PDF・iPad には載せない
     */
    private String grossScaleTakeMode;
    private String tareScaleTakeMode;
}
