package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@TableName("products")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Product {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String name;
    /** 外場の多言語品名（品目の多言語名の迁移）。空なら外場は日本語名（name）を出す */
    private String nameEn;
    private String nameVi;
    private String nameZh;

    private BigDecimal unitPrice;

    /** 売値（税抜・V171）。null＝未設定（販売伝票は前回の売値を出す）。買値 unit_price とは別の列 */
    private BigDecimal salePrice;

    private String category;

    private Long categoryId;

    /** ダスト率(%)。鉄類=5、その他=0 が一般的 */
    @Builder.Default
    private BigDecimal dustRate = BigDecimal.ZERO;

    /**
     * 固定控除 kg（V129）。開単で商品を選ぶと行の「重量控除」へ初期値として入る。
     * 伝票側は行の weight_deduction がスナップショットなので、ここを変えても既存伝票は動かない。
     */
    @Builder.Default
    private BigDecimal defaultWeightDeduction = BigDecimal.ZERO;

    /**
     * 売りの控除 %（V177・大王 2026-10-24）。販売伝票で商品を選ぶと、(総重量−空車)×率% を 10kg 単位に
     * 四捨五入した値が行の重量控除の初期値になる。0＝控除なし。売りには dustRate を当てない。
     */
    @Builder.Default
    private BigDecimal saleDeductionRate = BigDecimal.ZERO;

    /** 表示順序 */
    @Builder.Default
    private Integer sortOrder = 0;

    /** 価格方向: "up" / "down" / "-" */
    @Builder.Default
    private String priceDirection = "-";

    @Builder.Default
    private Boolean isActive = true;

    /** 官网日常公开开关（V53）。与内部营业用 is_active 完全独立。 */
    @Builder.Default
    private Boolean websitePublicActive = false;

    @Builder.Default
    private String unit = "kg";

    /** 関連する金属タイプ: COPPER, ALUMINUM, NICKEL, ZINC, null */
    private String marketMetalType;

    /** 掛率(%) */
    private BigDecimal recoveryRate;

    /** 加工費 (¥/kg) */
    @Builder.Default
    private BigDecimal processingFee = BigDecimal.ZERO;

    private LocalDateTime updatedAt;

    /**
     * 作成日時（V12/F4）。自動登録品目のレビュー画面が「いつ紛れ込んだか」を
     * 出すために要る。V12 以前からある行は NULL のまま
     * （後付けで NOW() を入れると「今日作られた品目」という嘘になる）。
     */
    private LocalDateTime createdAt;

    /**
     * 伝票入力時に未知の品目名から自動登録された行（V11/F4）。
     * 打ち間違いがそのままマスタ行になるのを止めるのではなく、印を付けて
     * レビュー対象にする（自動登録を止めると現場の伝票入力が止まるため）。
     * ADMIN が確認（POST /products/{id}/confirm）すると false に落ちる。
     */
    @Builder.Default
    private Boolean autoCreated = false;

    /** 自動登録の出所となった伝票番号（どの伝票で混入したかを追える） */
    private Integer createdFromSlipNo;

    /**
     * 官网連携用の<b>不変な身元</b>（V44）。改名しても分類を変えても変わらない。
     * Excel の紧急取込は名前ではなくこの UUID + canonicalCode の組で商品を特定する
     * （名前で照合すると、表記揺れのたびに別商品として入ってしまう）。
     *
     * <p>採番は DB のトリガー（{@code trg_products_assign_integration_identity}）が行う。
     * 商品を作る経路は画面・初期シード・<b>伝票入力の自動作成</b>と 3 本あり、
     * アプリ側で埋めて回ると必ずどれかを書き忘れるため。</p>
     */
    private java.util.UUID integrationId;

    /** 人が読める安定コード。<b>名前からは作らない</b>（名前が変われば身元が変わってしまう） */
    private String canonicalCode;

    /** 税務用の材質既定。税額や価格は変えず、明細保存時のスナップショット元になる。 */
    @Builder.Default
    private String taxMaterialClassification = "UNCLASSIFIED";

    /**
     * 楽観ロック（V44）。Excel 一括取込が「編集していた版」と突き合わせる。
     *
     * <p>{@code update = "%s"} は「entity 経由の update では常に
     * {@code row_version = row_version}（値を書かない）を生成せよ」の意。
     * これが無いと、{@code writeControlledPriceHistory} が SET 句で +1 した直後に
     * 同じ事務の {@code updateById(product)} が<b>読込時の古い値を書き戻して
     * 递增を打ち消す</b>（Codex 審査 #5 の根はこれ）。递增は必ず
     * {@code UpdateWrapper.setSql("row_version = row_version + 1")} で行う。</p>
     */
    @TableField(update = "%s")
    private Long rowVersion;
}
