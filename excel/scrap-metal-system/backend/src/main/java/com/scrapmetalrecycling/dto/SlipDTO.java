package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class SlipDTO {

    private Long id;
    private Integer slipNo;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime transactionDate;

    private Long customerId;
    private String customerName;
    private String transactionAddress;
    private com.fasterxml.jackson.databind.node.ObjectNode transactionProfileChoice;
    private String plateNo;
    private String region;
    private String plateRegion;
    private String plateClass;
    private String plateKana;
    /** 取引履歴の検索で、控え（顧客名・車号）は検索語と違うのに顧客 id 経由で当たった行（Q6）。画面は小字「現：○○」を出す。当たり方が普通なら null（non_null で消える） */
    private Boolean matchedViaCustomer;
    private String operatorName;
    private String remarks;
    private BigDecimal totalNetWeight;
    private BigDecimal totalAmount;
    private BigDecimal taxAmount;
    /** 記帳時点の消費税率(%)。NULL=旧伝票(内税10%)。前端の合計欄の「消費税(N%)」表示に使う */
    private BigDecimal taxRate;

    // 伝票類型
    private String slipType;                  // PURCHASE, SALE

    /** 記録済み明細から導く整単の税別。SALE の EXCL / INCL。仕入・旧混在は null。 */
    private String salePriceTaxMode;
    /** 旧画面の「行ごと抜/込」で作られた混在伝票。明細は原額のまま、直すには整単の税別を選ぶ必要がある。 */
    private Boolean legacyMixedSalePriceTaxMode;

    // ステータス管理
    private String status;
    private String paymentType;               // CASH, TRANSFER（旧UI互換）

    /** 支払方法: CASH/MONTHLY/TRANSFER（記帳分流の権威フィールド、V7） */
    private String paymentMethod;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime printedAt;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime ledgerConfirmedAt;

    /**
     * 売り伝票を売鉄記録・売掛金へ計上した日時（V48）。NULL = 未計上。
     *
     * <p>画面はこれで「印刷済・未計上」と「計上済」を描き分ける。
     * ⚠️ status では描き分けられない — 売りの status は印刷しただけで PRINTED になり、
     * かつ支払方法が常に CASH（後端が固定）なので、状態バッジが
     * <b>入金していない売りを緑の「現金済」として出してしまう</b>。</p>
     */
    private LocalDateTime saleConfirmedAt;

    // 作廃情報
    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime cancelledAt;
    private String cancelledBy;
    private String cancelReason;

    // 新規顧客フラグ（この伝票がその車番の初回取引かどうか）
    private Boolean isNewCustomer;

    /** その取引日の何件目か（VOID は採番外 → null。取引履歴の表示用、検索ページングでのみ充填） */
    private Integer daySeq;

    /** その顧客の通算何回目の取引か（1 = 初回。customer_id 無し/VOID は null） */
    private Integer customerSeq;

    /** 緑の「初回」を出すか（seq==1 かつ NewCustomerSql の老客の印なし・2026-10-20）。customerSeq と同じく後置充填 */
    private Boolean customerFirstVisit;

    /**
     * 顧客区分: CORPORATE / SOLE_PROPRIETOR / INDIVIDUAL。
     *
     * <p>出どころは2通りあり、{@link #customerCategoryFromSnapshot} で区別する:</p>
     * <ul>
     *   <li><b>控え</b>（V42 以降の伝票）— 取引した時点で焼いた値。<b>当時の事実</b></li>
     *   <li><b>推定</b>（控えが無い伝票）— 現在のマスタの社名と登録番号からの導出。
     *       顧客が会社になっていれば、個人と取引した当時の伝票も法人と出る</li>
     * </ul>
     * <p>一覧でのみ充填。顧客が紐付いておらず控えも無ければ null。</p>
     */
    private String customerCategory;

    /** 判定の根拠（画面のツールチップ用）。控えか推定かもこの文言で分かる */
    private String customerCategoryBasis;

    /** 推定が positive に決まったか。false = 消去法の「個人」 */
    private Boolean customerCategoryCertain;

    /**
     * true = 取引時点の控え（当時の事実）。false = 現在のマスタからの推定。
     * <b>画面はこれを見て「当時の記録」と「今からの推定」を描き分ける。</b>
     */
    private Boolean customerCategoryFromSnapshot;

    // ── 一覧の行で「この人は誰か」を見分けるための材料（検索ページングでのみ充填） ──
    //
    // 大王の要件 2026-09-16:「通过图片、包括还可以设置它的特征，辨别这个客户是谁」。
    // 本番の実測（CustomerService の HARD_TO_TELL_SQL と V80 移行の頭注）では、
    // 活きている顧客 9,254 人の 67% が「同じ車号に他人も居る」側に居り、
    // 一年 20,501 枚の伝票の 57% がその車号に落ち、うち 21% は<b>その番号の常連ではない客</b>に
    // 切られていた。車号と名前だけでは足りない、というのがこの 5 項目の根拠。
    //
    // ⚠️ <b>写真そのものはここに載せない。</b> customers.photo は 800px の JPEG を
    // base64 で持っており 1 枚 120〜200KB ある。1 ページ最大 100 行なので、
    // DTO に混ぜると応答が MB 級になる。サムネは別口の
    // GET /customers/photo-thumbs?ids= が疎らに返す（V73 の /slips/photo-thumbs と同じ作法）。
    // ここに持つのは「写真が在るか」の真偽だけ ＝ どの id を問い合わせるかを前端が決める材料。

    /** 顧客マスタの特徴メモ（原文）。前端が splitFeatures で分ける。紐付いていなければ null */
    private String customerFeatures;

    /**
     * 人が明示的に選んだ顧客区分（V77 customers.customer_kind）。
     * <b>{@link #customerCategory} の推定とは別物</b> — あちらは社名と登録番号からの導出で、
     * こちらは人の申告。両方ある時は人の申告が勝つ（判断は前端の customerIdentityFace）。
     */
    private String customerKind;

    /**
     * 身分証の写しを取った時刻（V74 customers.id_document_copied_at）。
     * <b>null には 2 つの意味がある</b> — 「まだ取っていない」と「顧客が紐付いていない」。
     * 見分けるのは customerId の有無。前端は「取っていない」と確定した時だけ赤い札を出す。
     */
    private java.time.LocalDateTime customerIdDocumentCopiedAt;

    /** 身分証の種類（運転免許証など、V74）。写しが在っても空のことがある */
    private String customerIdDocumentType;

    /**
     * 顧客マスタに写真が 1 枚でも在るか。<b>写真の中身は運ばない</b>（上の注記）。
     * 顧客が紐付いていなければ null（false ではない — 「無い」と「分からない」は別）。
     */
    private Boolean customerHasPhoto;

    // ===== 証件の列（取引履歴改版 2026-10-10・規格 §3.5）=====
    // 一覧の 1 頁につき SQL 1 本で後置充填する（SlipIdEvidenceService#enrich）。🔴 <b>画像はここに載せない</b> ——
    // 小図は GET /slips/id-thumbs が疎らに返す。充填に失敗した便は全部 null のまま（Jackson non_null で項目ごと消える）
    // ＝前端は「取れなかった」と分かり、「証件なし」と言わない。

    /** 8 態の 1 つ（{@code SlipIdEvidenceSql}）: THIS_SLIP / REUSED / ON_FILE / NONE / CORP_QUICK / SALE / EXCEL / UNKNOWN */
    private String idEvidence;

    /** 台帳が凍結した受付の預かり（表）の id。THIS_SLIP / REUSED の拡大はこれで原図を引く */
    private Long idFrontIntakeId;

    /**
     * 態の日付。THIS_SLIP = 預かりを作った時刻／REUSED = 複製元を読んだ時刻（複製は ocr_extracted_at を引き継ぐ）／
     * ON_FILE = 顧客の控え（表）を初めて登録した時刻
     */
    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime idEvidenceAt;

    /** THIS_SLIP / REUSED で、預かりの証件の有効期限が取引日より前 */
    private Boolean idExpired;

    /** 台帳の古物の確認方法（{@code antique_check_method} の原値・V138 の 5 値か null）。前端が小字へ写す */
    private String idCheckMethod;

    /** ON_FILE で、顧客の控えの初回登録が取引より後（「控え（取引後）」） */
    private Boolean idOnFileAfterTxn;

    /** NONE で、顧客の控えに裏だけが在る（「裏面のみ登録」） */
    private Boolean idBackOnly;

    /**
     * 拡大で裏を出してよいか: 個人の客で、個人の枠に裏が在り、表（THIS/REUSED は預かり・ON_FILE は控え）も裏も
     * マイナンバーカードではない。番号法により個人番号を持つ裏は出さない
     */
    private Boolean idBackViewable;

    /** 楽観ロック（V17）: 画面はこれを保持し、更新リクエストで送り返す */
    private Integer version;

    /** 続きの伝票なら 1 枚目の id（V124）。束の中身は {@code GET /slips/{id}/continuation-group} */
    private Long continuationOfSlipId;

    /** 拆単の束の鍵（V138）。束の中身は {@code GET /slips/{id}/split-bundle} */
    private java.util.UUID splitGroupKey;

    /** 紙の宛名に刷る屋号の写し（V192〔仮番〕・null なら customerName を刷る） */
    private String printedTradeName;

    /** この伝票に登録番号を刷らない理由: PERSONAL（個人名義）/ CUSTOMER_DENIED（客が番号違いと言った） */
    private String invoiceNumberSuppressed;

    /** Excel の仮番（断網中に開いた伝票に付けた番号・例 仮-K7Q2M9-001・正式番号は来網後にサーバーが振る）。無ければ null */
    private String excelProvisionalNo;

    /** 同じ仮番の伝票が他にも在る＝要確認 */
    private Boolean excelProvisionalConflict;

    /** 建単の応答だけ: 「別のお客様」の標签が、同じ客で保存されたため元の束へ自動で入った */
    private Boolean joinedSplitGroup;

    /** 伝票は保存済みだが在庫出荷（OUTBOUND）の作成だけが失敗した — 画面に一行出す（成功時は null） */
    private String outboundWarning;

    /** 後日払い（PAY_LATER）のお支払予定日。単票の応答だけに載る（一覧では null） */
    @com.fasterxml.jackson.annotation.JsonFormat(pattern = "yyyy-MM-dd")
    private java.time.LocalDate payLaterDueDate;

    /** 後日払いを支払った時刻（JST）。未払い・後日払いでない伝票は null */
    @com.fasterxml.jackson.annotation.JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private java.time.LocalDateTime payLaterPaidAt;

    // ===== 情報未提供の差し引き（扣税・V103）=====
    // 画面の小札はこの 4 つだけで描ける。🔴 とくに deductionLockedAt が無いと
    // 「印刷済みで固まっている」を画面が描けず、押せない釦を押せるように見せてしまう。

    /** PROVIDED / NOT_PROVIDED / NOT_APPLICABLE / EXCEL。NULL = 補完機能より前の伝票（未記録） */
    private String infoProvisionStatus;

    /** テストの回の伝票（V123・BOARD #66）。一覧に「テスト」の徽章を出す */
    private Boolean isTest;

    /** 未提供の理由。CUSTOMER_* = 客の側（既定で差し引く）／ SHOP_* = 当店の都合（既定で差し引かない） */
    private String notProvidedReason;

    /** 理由のひとこと（任意・200字） */
    private String notProvidedNote;

    /** 経過措置の控除割合（%）。差し引いたときだけ入る */
    private Integer transitionalRate;

    /**
     * 差し引いた額（円）。🔴 {@code totalAmount} は<b>既に引いた後</b>なので、
     * 引く前へ戻すには {@code totalAmount + deductionAmount}（裁定 68-1）。
     */
    private Long deductionAmount;

    /**
     * 決定を固めた時刻（初回印刷）。NULL = まだ動かせる。
     * 🔴 <b>印刷取消では降りない</b> —— {@code printedAt} とは別物なので、画面は必ずこちらを見る。
     */
    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime deductionLockedAt;

    /** 伝票の列から分かる範囲で印刷したことがあるか（物理削除の釦を出すか。正本は後端の検査・{@code SlipDeletionRule}） */
    private Boolean everPrinted;

    /** Task 3 physical cash facts; projected from immutable cash_events, never persisted on slips. */
    private Long cashPayoutEventId;
    private Long cashReturnEventId;
    private Boolean cashFactImmutable;

    /**
     * 戻し中に強制印刷した外場の来場を、この印刷済みの要求で外場へ伝えた結果（{@code mark-printed?fieldWorkId=} のときだけ）。
     * MARKED＝伝えた / FINAL＝外場はもう終わっている（もう試さない）/ FAILED＝伝えられなかった（PC が後で取り直す）。保存しない
     */
    private String fieldPrintMark;

    /** 別収費用（伝票の取得・保存の返事だけで載せる。一覧では載せない＝null で消える） */
    private List<OffSlipChargeLine> offSlipCharges;

    @Builder.Default
    private List<SlipItemDTO> items = new ArrayList<>();
}
