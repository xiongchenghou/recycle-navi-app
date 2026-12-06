package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@TableName("slip_items")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class SlipItem {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long slipId;

    private Integer lineNo;

    // 冗余商品信息（交易时快照，不随商品修改而变化）
    private Long productId;

    private String productName;

    /**
     * 取引時点の商品カテゴリ（V12/F4 スナップショット）。
     *
     * <p>集計でカテゴリを引くのに products を名前で結合していたが、
     * product_name は「その時そう記録した」スナップショットなので、
     * 品目を改名した瞬間に現在の products.name と一致しなくなり、
     * その品目の過去実績がカテゴリ別レポートから消えていた。
     * 記録時にカテゴリも一緒に凍らせて、後の改名から独立させる。</p>
     */
    private String category;

    private BigDecimal grossWeight;

    private BigDecimal emptyWeight;

    // 记录交易时使用的ダスト率（来自商品或手动输入）
    private BigDecimal dustRate;

    private BigDecimal dustDeduction;

    private BigDecimal weightDeduction;

    private BigDecimal netWeight;

    private BigDecimal unitPrice;
    /** 入力単価の税区分。旧 NULL は EXCL として扱う。 */
    private String priceTaxMode;

    // 金额为整数（Math.floor截断）
    private BigDecimal amount;

    /**
     * 記録時の単位スナップショット（V40）。タイヤは「本」、それ以外は「kg」。
     * <p>生きた {@code products} に結合しないのは category(V12) と同じ理由 —
     * 品目を改名・統合した瞬間に過去の伝票の表示が変わってしまうため。
     * NULL は「不明」であって kg ではない（表示側が kg へ落とす）。</p>
     */
    private String unit;

    /** 取引時点の税務用材質分類。後の品目マスタ変更では変わらない。 */
    private String taxMaterialClassification;
    /** LEGACY_UNCLASSIFIED / PRODUCT_DEFAULT / MANUAL_OVERRIDE */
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
     * 売鉄記録の「うち」の行（V204・裁定 258〔仮番〕）: 買主が別品名として抜いた分が、同じ伝票のどの行（line_no）から抜いたか。
     * 抜いた公斤は元の行の重量引に入っている。開単の保存経路はこの列を知らないので、そちらで保存し直すと null に戻る（重量引は残る）。
     */
    private Integer splitOfLineNo;
}
