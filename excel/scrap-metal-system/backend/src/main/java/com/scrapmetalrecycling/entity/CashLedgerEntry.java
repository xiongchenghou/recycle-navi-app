package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("cash_ledger_entries")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CashLedgerEntry {

    @TableId(type = IdType.AUTO)
    private Long id;

    private LocalDate entryDate;

    private Long slipId;

    private Integer slipNo;

    private String customerName;

    private String plateNo;

    private BigDecimal amount;

    private String operatorName;

    private LocalDateTime confirmedAt;

    /** 金額修正の楽観ロック（V141）。修正のたびに +1。既存行は 0 */
    private Integer version;

    /** 金額を直した時刻・人（V141）。直していなければ null */
    private LocalDateTime amountEditedAt;

    private String amountEditedBy;

    /** 支払方法スナップショット: CASH/MONTHLY/TRANSFER。日次締めはCASHのみ集計（V7） */
    private String paymentMethod;

    /**
     * その取引日の何件目か。列ではなく表示用の後置充填（CashManagementService）。
     *
     * 出納帳は自前で「記帳された順の通番」を出していたが、取引履歴は伝票番号順で
     * 「当日 N 件目」を出す。記帳の順番と開単の順番は一致しないので、同じ伝票が
     * 二つの画面で違う番号に見えていた。口径を一本化するため、取引履歴と
     * 同じ SQL(SlipMapper.findDaySequences)の結果をここへ載せる。
     */
    /**
     * 摘要 = 品目名を「、」で結合したもの。列ではなく後置充填（daySeq と同じ作法）。
     *
     * <p>大王の実物の出納帳は摘要に「顧客名 + 品目名 + 仕入」を書いており、
     * <b>一行で「誰から何を買ったか」が読める</b>のが要点。この列が無いと、
     * 何を買ったか見るのに行ごとのモーダルを開く必要があり、1日50〜90回になる。</p>
     *
     * <p>顧客名は別列で持っているので、ここには品目だけを入れる（画面側で並べる）。</p>
     */
    @TableField(exist = false)
    private String itemSummary;

    @TableField(exist = false)
    private Integer daySeq;

    /**
     * 情報未提供の差し引き（扣税・V103）。列ではなく後置充填（daySeq・itemSummary と同じ作法）。
     *
     * <p>🔴 <b>金額は既に引いた後</b> —— 出納帳の貸方はそのまま現金箱と突き合う（裁定 49-3）。
     * ここで足すのは「この行はなぜ帳簿価額より少ないのか」を一目で言う小札だけで、
     * <b>列も行も増やさない</b>。</p>
     */
    @TableField(exist = false)
    private String infoProvisionStatus;

    /** 経過措置の控除割合(%)。引いたときだけ入る */
    @TableField(exist = false)
    private Integer transitionalRate;

    /** 差し引いた額（円）。0・null = 引いていない */
    @TableField(exist = false)
    private Long deductionAmount;

    /**
     * その顧客の通算何回目の取引か（1 = 初回 = 新規顧客）。同じく後置充填。
     * SlipMapper.findCustomerSequences — 取引履歴の「新規」判定と同一根拠。
     */
    @TableField(exist = false)
    private Integer customerSeq;

    /** 緑の「初回」を出すか（findCustomerSequences の first_visit・2026-10-20）。取引履歴と同一根拠 */
    @TableField(exist = false)
    private Boolean customerFirstVisit;

    /**
     * その伝票の買掛金の状態。{@code UNPAID / PARTIAL / PAID / CANCELLED}、
     * 買掛金そのものが無ければ null（＝現金取引、または顧客未登録で計上できなかった行）。
     *
     * <p>大王の要望（2026-08-08）:「出納帳には現金だけでなく月結・振込も載る。
     * ただし<b>万一払い終わっていないものがあれば、業務上それが分かるように</b>」。
     * 帳簿の上では三者が同じ顔で並ぶが、現金は渡した瞬間に完了、
     * 月結・振込は後日払う約束なので、そこを画面で見分けられるようにする。</p>
     *
     * <p>null と PAID は<b>意味が違う</b>ので混ぜないこと — null は「そもそも
     * 債務が立っていない」、PAID は「立った債務を払い終えた」。
     * 顧客未登録で買掛金が計上されなかった月結伝票（幽霊債権の経路）は
     * 月結なのに null になり、それ自体が異常の signal になる。</p>
     */
    @TableField(exist = false)
    private String payableStatus;

    /** 買掛金の残額（amount − paidAmount）。買掛金が無ければ null */
    @TableField(exist = false)
    private java.math.BigDecimal payableRemaining;

    /**
     * 相手の登録番号（T+13 桁）。大王 09-27「法人客户一定要带上登録番号」。
     * 出どころは<b>その伝票を最後に刷ったときの控え</b>（紙に載った番号）、控えが無ければ顧客マスタ。
     * 形の正しくない番号・番号の無い客（個人）は null —— 画面は何も出さない
     */
    @TableField(exist = false)
    private String invoiceRegistration;

    /** 後日払い（PAY_LATER）の伝票を支払った日の行なら true。それ以外は null */
    @TableField(exist = false)
    private Boolean payLater;
}
