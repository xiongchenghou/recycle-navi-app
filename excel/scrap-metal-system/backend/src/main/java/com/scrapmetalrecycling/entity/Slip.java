package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.annotation.Version;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

@TableName(value = "slips", autoResultMap = true)
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Slip {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Integer slipNo;

    private LocalDateTime transactionDate;

    // 冗余客户信息（伝票记录不随客户修改而变化）
    private Long customerId;

    private String customerName;

    /** 取引表示の住所（V132仮番号）。主档や法定本人資料から再構成しない。 */
    private String transactionAddress;

    /** サーバーで検証した取引表示 choice の JSON 控え。伝票ごとに凍結する。 */
    private String transactionProfileChoice;

    /**
     * 取引した時点の顧客区分の控え（V42）: CORPORATE / SOLE_PROPRIETOR / INDIVIDUAL。
     *
     * <p>{@link #customerName} と同じ「当時の控え」。マスタを直しても動かさない。
     * 区分だけがマスタ追随だったため、顧客が会社になった瞬間に過去の伝票まで
     * 法人に化けていた（2026-08-12 大王の指摘）。名前と同じ扱いに揃えた。</p>
     *
     * <p><b>NULL = 当時記録していない。</b> V42 より前の伝票は全部これ。
     * 読み出し側は現在のマスタから推定した上で「推定である」と画面に明示する。
     * <b>推定で埋め戻してはならない</b> — 埋めると「当時の記録」と区別できなくなる。</p>
     */
    private String customerCategory;

    private String plateNo;

    private String region;

    // 車牌詳細スナップショット（取引時点の値を保存）
    private String plateRegion;
    private String plateClass;
    private String plateKana;

    private String operatorName;

    private String remarks;

    private BigDecimal totalNetWeight;

    private BigDecimal totalAmount;

    private BigDecimal taxAmount;

    /**
     * 記帳時点の消費税率(%)スナップショット（V25）。
     *
     * <p>NULL = V25 より前の伝票 = 内税10%で確定済み。<b>NULL を既定値で補完して
     * 再計算してはならない</b> — 過去の請求額が遡って動く。
     * （slip_items.category を記録時スナップショットにしたのと同じ考え方）</p>
     */
    private BigDecimal taxRate;

    // 伝票類型: PURCHASE(仕入), SALE(販売/出荷)
    private String slipType;

    // ステータス管理
    private String status;                    // SAVED, PRINTED, LEDGER_CONFIRMED, VOID
    private String paymentType;               // CASH, TRANSFER (印刷済み後の支払区分・旧UI互換)

    /** 支払方法: CASH(現金)/MONTHLY(月結)/TRANSFER(振込)。記帳分流の権威フィールド（V7） */
    private String paymentMethod;
    private LocalDateTime printedAt;
    private LocalDateTime ledgerConfirmedAt;

    /**
     * 売り伝票を売鉄記録・売掛金へ計上した日時（V48）。<b>NULL = 未計上</b>。
     *
     * <p>買い側の {@link #ledgerConfirmedAt} と対。売りには出納帳のような実体表が無く、
     * 「真帳に入ったか」が status に埋まっていたため、印刷と計上を別々に選べなかった。
     * この列がその受け皿。<b>status は一切使わない</b>（理由は V48 の移行コメント）。</p>
     */
    private LocalDateTime saleConfirmedAt;

    // 作廃（VOID）管理
    private LocalDateTime cancelledAt;
    private String cancelledBy;
    private String cancelReason;
    /** 作廃前のステータス（復元時に戻す先。V3で追加） */
    private String previousStatus;

    // ===== 情報未提供の差し引き（V103・扣税）=====
    /** 氏名と住所が揃っていたか。PROVIDED / NOT_PROVIDED / NOT_APPLICABLE / EXCEL。
     *  NULL = 未記録（補完機能より前の伝票）— 税理士 CSV 側が書き分ける（裁定 33-2） */
    private String infoProvisionStatus;
    /** 🔴 客の側（CUSTOMER_*）と当店の都合（SHOP_*）を混ぜない（裁定 44-3）。
     *  当店都合は既定で引かない＝会社が負担する。その件数を単独で数えられることが判断材料になる */
    private String notProvidedReason;
    private String notProvidedNote;

    /**
     * テストの回の受付に結ばれた伝票（V123・BOARD #66）。出納帳・税理士 CSV・統計から除く（{@code SlipTestScope}）。
     * 🔴 書くのは {@code CounterSessionService.markTestSlip} だけ。新規作成時は null＝DB の既定 FALSE
     */
    private Boolean isTest;
    /** 経過措置の控除割合(%)。🔴 取引日で決まる（裁定 65-3） */
    private Integer transitionalRate;
    /** 差し引いた額（円）。totalAmount は既に<b>引いた後</b>なので、引く前は両者の和 */
    private Long deductionAmount;
    /** 決定を固めた時刻（初回印刷）。🔴 一度立てたら二度と降ろさない —— printedAt は
     *  印刷取消で null に戻るので代わりにならない（裁定 61-2） */
    private java.time.LocalDateTime deductionLockedAt;

    /** 行作成時刻（V9で追加。既存行はライフサイクル時刻/取引日で近似バックフィル。
     *  挿入時は未設定のままDB DEFAULT CURRENT_TIMESTAMPに任せる） */
    private LocalDateTime createdAt;

    /** 楽観ロック用バージョン（V17）。updateById が version を条件に含め、自動で +1 する。
     *  null のまま更新した場合は条件が付かない＝従来どおりの後勝ち（VBA同期や旧クライアント用の前方互換）。 */
    @Version
    private Integer version;

    /** 保存の冪等キー（V21）。前端タブが初回保存時に発行し、成功するまで同じ値で再送する。
     *  瞬断・再起動の再送で二重発行しないための引き当てキー。NULL = VBA/旧クライアント（対象外）。 */
    private String clientRequestKey;

    /** 続きの伝票（V124・7 行を超えた取引）なら 1 枚目の id。1 枚目自身と普通の伝票は NULL。
     *  🔴 常に<b>1 枚目</b>を指す（2 枚目の続きも 1 枚目）—— 束を 1 本の WHERE で引くため。
     *  束の読み書きは {@code SlipContinuationService} だけ */
    private Long continuationOfSlipId;

    /** 拆単（V138）の束の鍵。同じ鍵の未作廃の伝票＝1 回の取引。NULL = 普通の伝票・7 行続単。束の読み書きは
     *  {@code SlipContinuationService} だけ。一度付いたら変えない（顧客・種別の変更は 409） */
    @TableField(typeHandler = com.scrapmetalrecycling.handler.UuidTypeHandler.class)
    private java.util.UUID splitGroupKey;

    /** 紙の宛名に刷る屋号の写し（V192〔仮番〕）。NULL なら customerName（本人の名前）を刷る。
     *  customerName は屋号の伝票でも本人の名前のまま（古物台帳・本人確認記録は来た人を載せる） */
    private String printedTradeName;

    /** この伝票に登録番号を刷らない理由（V192〔仮番〕）: NULL / PERSONAL（開単で個人名義）/ CUSTOMER_DENIED（客が iPad で「番号が違います」）。
     *  判定は {@link com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer#printableForSlip} だけ */
    private String invoiceNumberSuppressed;

    /** Excel が断線中に付けた仮番（V215〔仮番〕・大文字・trim 済み）。書くのは {@code ExcelSyncService.createSlip} だけ */
    private String excelProvisionalNo;

    /** 同じ仮番で clientId の違う伝票が他に在る＝要確認（V215〔仮番〕）。撞いた全部に立つ */
    private Boolean excelProvisionalConflict;


    /** 在庫出荷（OUTBOUND）の作成だけが失敗したときの一行（DB列ではない・応答で画面へ出す） */
    @TableField(exist = false)
    private String outboundWarning;

    /** 明細一覧（DB列ではない、Service層で手動ロード） */
    @TableField(exist = false)
    @Builder.Default
    private List<SlipItem> items = new ArrayList<>();
}
