package com.scrapmetalrecycling.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CreateSlipRequest {

    // VBA sync: explicit slip number. Web create uses the DB sequence when omitted.
    private Integer slipNo;

    // VBA sync: date-only value kept for backward compatibility.
    private String transactionDate;

    // VBA sync v2: full Excel timestamp, e.g. 2026-06-02 09:30:15.
    private String transactionDateTime;

    // VBA sync v2: update the existing slipNo instead of returning it as-is.
    private Boolean updateIfExists;

    // Optional source marker for logging, e.g. excel-vba.
    private String source;

    private Long customerId;
    private String counterNameChoiceVersion;
    /** 本次取引表示だけの住所。採用値はサーバー検証済み choice から取得する。 */
    @Size(max = 300, message = "transactionAddress は 300 文字以内")
    private String transactionAddress;
    private String counterProfileChoiceRev;
    private String counterAccountSelectionVersion;
    private String counterVehicleVersion;
    private String counterPcTabKey;

    // @NotBlank: 空文字も拒否する（以前は @NotNull のため "" が通り、顧客名の無い伝票が作れた）
    @NotBlank(message = "customerName is required")
    private String customerName;

    private String plateNo;
    private String region;
    private String plateRegion;
    private String plateClass;
    private String plateKana;

    @NotBlank(message = "operatorName is required")
    private String operatorName;

    private String remarks;

    // PURCHASE or SALE.
    private String slipType;

    /**
     * 販売(SALE)に適用する消費税率(%)。省略時は 顧客既定 → 会社既定(10%)（V25）。
     * 仕入(PURCHASE)では無視される — 単価が税込で建っているため内税10%固定。
     */
    private BigDecimal taxRate;

    /**
     * SALE の整単の単価税別: EXCL（税抜）/ INCL（税込）。全行この意味で単価を読む（2026-10-05 整単化）。
     * 省略は旧クライアント互換（各行の値が全部同じならそれ、無ければ EXCL）。行と食い違えば 400。
     */
    private String salePriceTaxMode;

    // 支払方法: CASH/MONTHLY/TRANSFER/PAY_LATER。省略時は顧客既定→CASH（V7）。
    private String paymentMethod;

    /**
     * 後日払いのお支払予定日（yyyy-MM-dd・大王 2026-09-27）。PAY_LATER のときだけ見る。
     * 空なら翌日（編集で空なら今の約定日を保つ）。伝票の日より前・30 日より先は 400（{@code PayLaterRule}）
     */
    private String payLaterDueDate;

    // Excel can request ledger entry creation explicitly.
    private Boolean createLedgerEntry;

    // Web ActionPanel can skip the automatic notification and run it later.
    private Boolean skipNotification;

    /** 楽観ロック（V17）: 更新時に画面が把握している版数。null なら競合検査をしない（VBA・旧クライアント互換） */
    private Integer version;

    /** 保存の冪等キー（V21）: タブが初回保存時に発行し成功まで同値で再送。
     *  同じキーの伝票が既にあれば新規作成せずそれを返す。null = 対象外（VBA・旧クライアント互換） */
    @Size(max = 64, message = "clientRequestKey は 64 文字以内")
    private String clientRequestKey;

    /** この伝票の元になったサーバー下書き（V179）。null = 下書きなし（VBA・旧クライアント互換）。
     *  伝票済み・別の PC が取った待ちなら 409 で断り、作れたら下書きに「誰が・いつ・何番」を残す */
    private Long sourceDraftId;

    /** 元の下書きを持っているタブの印（V179 holder_token）。別の PC が取った待ちを見分ける */
    @Size(max = 100, message = "sourceHolderToken は 100 文字以内")
    private String sourceHolderToken;

    /** 続きの伝票として作るときの 1 枚目の id（V124）。null = 普通の伝票・1 枚目。
     *  同じ顧客・同じ種別・作廃でない 1 枚目だけ受ける（{@code SlipContinuationService}） */
    private Long continuationOfSlipId;

    /** 外場の標签から作るときの来場 id（V182〔仮番〕・裁定 145〔仮番〕）。1 枚目だけ来場と結び、交易履歴で作廃したら来場も終わらせる。
     *  null = 外場と関係のない伝票。形が合わない・無い来場は黙って無視する（保存は止めない） */
    private String fieldWorkId;

    /** 拆単の束の鍵（V138）。同じ客・同じ種別の未作廃の伝票と同じ束に入る。null = 普通の伝票。
     *  🔴 顧客が決まっていること（散客は不可）。{@code continuationOfSlipId} とは併用できない */
    private java.util.UUID splitGroupKey;

    /** 「別のお客様として開単」した標签が持つ、元の束の鍵。保存時の顧客が束と同じなら後端が自動で同じ束へ入れる
     *  （別の客で保存したときだけ独立。前端の選び直しだけに頼って 1 万円・印紙の門を回避させない） */
    private java.util.UUID splitOriginKey;

    // ===== 情報未提供の差し引き（扣税）=====
    /** 操作員が「引く」を押したか。🔴 押されていなければ、条件が揃っていても引かない
     *  —— 差し引きは交渉の材料であって自動執行ではない（裁定 44-2 / 46-2） */
    private Boolean applyTransitionalDeduction;
    /** 未提供の理由。CUSTOMER_* / SHOP_* の語彙は DB の CHECK と一致させる（裁定 44-3） */
    @Size(max = 32, message = "notProvidedReason は 32 文字以内")
    private String notProvidedReason;
    @Size(max = 200, message = "notProvidedNote は 200 文字以内")
    private String notProvidedNote;

    /**
     * この伝票を作っている受付（{@code counter_sessions.id}）。G6（BOARD #35・2026-09-26）。
     *
     * <p>🔴 在れば、その受付が<b>証件で一意に確かめた人</b>（identity_resolution が ONE）と
     * {@link #customerId} が違うとき 409 {@code COUNTER_IDENTITY_MISMATCH} で保存を断る ——
     * 判断は {@code CounterSessionService#verifiedOtherPerson}（結び付け・「受け取る」の書き戻しと同じ 1 本）。
     * 無ければ（VBA・受付を使わない開単）これまでどおり。</p>
     */
    private java.util.UUID counterSessionId;

    /**
     * 開単で操作員が<b>自分で選んだ</b>客の種別（大王 2026-10-14・裁定 Q2/Q3）。選んでいなければ送らない（null）。
     *
     * <p>在れば伝票の区分の控え（V42 {@code customer_category}）はこの値。客の档案の種別が<b>空のときだけ</b>
     * この値で埋め、変更履歴へ「開単で記入」として残す（既にある種別は変えない —— Q2「只补空白」）。</p>
     */
    @Pattern(regexp = "CORPORATE|SOLE_PROPRIETOR|INDIVIDUAL", message = "customerKind は CORPORATE/SOLE_PROPRIETOR/INDIVIDUAL のいずれか")
    private String customerKind;

    /**
     * 個人事業主の伝票で紙の宛名に刷る屋号（大王 2026-10-30・D 草稿 v2・V192〔仮番〕）。
     * 空なら本人の名前を刷る。{@link #invoiceNumberSuppressed} が PERSONAL のときは無視する。
     */
    @Size(max = 100, message = "屋号は 100 文字以内")
    private String printedTradeName;

    /** この伝票に登録番号を刷らない理由: PERSONAL（開単で個人名義）/ CUSTOMER_DENIED（客が iPad で番号違い）。 */
    @Pattern(regexp = "PERSONAL|CUSTOMER_DENIED", message = "invoiceNumberSuppressed は PERSONAL/CUSTOMER_DENIED")
    private String invoiceNumberSuppressed;

    /**
     * 署名なしで強制印刷（大王 2026-10-14「绝对强制，别再挡营业」）。true なら受付・署名・表示資料・人違いの門を
     * 一切通さずに保存し、控えに {@code FORCED_PRINT} の印を付ける（台帳は「未確認・要補完」）。受付には結び付けない。
     */
    private Boolean forcePrint;

    /**
     * 別収費用（ゴミ代など・大王 2026-10-26）。null は触れない（VBA 同期・別収費用を知らない経路）、空は全部外す。
     * 伝票の合計・税・紙・出納帳には入らない。続き伝票は 1 枚目だけに付ける（前端が 2 枚目以降から外す）。
     */
    @Valid
    @Size(max = 20, message = "別収費用は 20 行までです")
    private List<com.scrapmetalrecycling.dto.OffSlipChargeLine> offSlipCharges;

    @NotEmpty(message = "at least one item is required")
    @Size(max = 7, message = "items must be 7 or fewer")
    @Valid
    private List<CreateSlipItemRequest> items;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder

    public static class CreateSlipItemRequest {
        /** Existing line in this slip only; absent for a new line/copy. Unit is never accepted from clients. */
        private Long itemId;
        private Long productId;

        @NotNull(message = "productName is required")
        private String productName;

        // 範囲はサービス層 (SlipService.validateItemRanges) と同値。
        // VBA 同期経路は @Valid を通らないため、そちらはサービス層の検査が効く。
        @NotNull(message = "grossWeight is required")
        @DecimalMin(value = "0", message = "総重量は 0〜99999.9 の範囲で指定してください")
        @DecimalMax(value = "99999.9", message = "総重量は 0〜99999.9 の範囲で指定してください")
        private BigDecimal grossWeight;

        @DecimalMin(value = "0", message = "空車重量は 0〜99999.9 の範囲で指定してください")
        @DecimalMax(value = "99999.9", message = "空車重量は 0〜99999.9 の範囲で指定してください")
        private BigDecimal emptyWeight;

        // ダスト率(%)。未指定(null)は 0% として確定する — 品目マスタの既定値へは落とさない。
        // マスタ既定を当てるのは入力画面の役目（品目を選んだ時点で欄へ入り、操作者に見える）。
        // ここを「省略時はマスタ既定」に戻すと、画面の表示額と保存額が再び食い違い、
        // 差額のまま現金が払われる。SlipLineCalculator.compute（旧 SlipService.calculateAndBuildItem）と対で読むこと。
        @DecimalMin(value = "0", message = "ダスト率は 0〜100 の範囲で指定してください")
        @DecimalMax(value = "100", message = "ダスト率は 0〜100 の範囲で指定してください")
        private BigDecimal dustRate;

        @DecimalMin(value = "0", message = "重量引は 0〜99999.9 の範囲で指定してください")
        @DecimalMax(value = "99999.9", message = "重量引は 0〜99999.9 の範囲で指定してください")
        private BigDecimal weightDeduction;

        // 負値は値引き行（運賃・ダスト費の控除）として正当な入力。金額は FLOOR で負になる。
        @NotNull(message = "unitPrice is required")
        @DecimalMin(value = "-9999999", message = "単価は -9,999,999〜9,999,999 の範囲で指定してください")
        @DecimalMax(value = "9999999", message = "単価は -9,999,999〜9,999,999 の範囲で指定してください")
        private BigDecimal unitPrice;
        /** 入力単価の税区分。旧 NULL は EXCL として扱う。 */
        private String priceTaxMode;

        // VBA sync: pre-calculated Excel values. Backend preserves them when present.
        private BigDecimal dustDeduction;
        private BigDecimal netWeight;
        private BigDecimal amount;

        /** 省略時は品目マスタ既定。既定と異なる値は overrideReason 必須。 */
        private String taxMaterialClassification;

        @Size(max = 200, message = "税務材質分類の変更理由は 200 文字以内")
        private String taxMaterialOverrideReason;

        /** 格の大秤の出所（V203・第 3 条〔仮番〕）。怪しい値は SlipItemScaleSource が黙って落とす（保存は止めない） */
        private String grossScaleSource;
        private BigDecimal grossScaleValue;
        private Long grossScaleTakeId;
        private String tareScaleSource;
        private BigDecimal tareScaleValue;
        private Long tareScaleTakeId;
    }
}
