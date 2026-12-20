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
public class SlipPrintDTO {

    private Integer slipNo;

    /**
     * PURCHASE / SALE。印刷の顔を分けるために持つ（売鉄は標題が「売上伝票」になり、
     * 収入印紙枠と印紙代脚注が消える — 印紙税は「金銭の受取書」に課されるもので、
     * 開単時に現金を受け取らない売り側の紙は受取書ではないため）。
     * 旧スナップショットには無い項目 — null は SlipPrintService が伝票から補完する。
     */
    private String slipType;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime transactionDate;

    private String customerName;
    /** この伝票の取引住所。初印の快照に入り、再印でも同じ値を刷る。 */
    private String transactionAddress;

    /**
     * 顧客のインボイス登録番号（{@code T}+半角13桁）。仕入伝票の宛名にだけ、
     * 顧客名と同じ行に括弧書きで添える（大王裁定 2026-09-03、適格請求書で相手の登録番号が
     * 要るのは買手が作る仕入側だけ）。販売伝票では常に {@code null}。
     * 保存可能な形でなければ {@code null}（税務書類に検証前の文字列を刷らないため）。
     * 旧スナップショットには無い項目 — null なら番号なしで描く。
     */
    private String customerInvoiceRegistration;

    /**
     * 紙に余裕が無くても登録番号を省かず、先に客名を縮める組版（裁定 74・大王 2026-11-05 問答卡
     * 「番号も刷る・先に客名を 9pt まで縮める・印刷済みの伝票は変えない」）。
     * {@code SlipService.getPrintData} が番号付きの紙にだけ {@code true} を立てる。
     * 🔴 控えが持つのは PDF ではなくこの DTO で、再印刷は今の {@code PdfService} が組み直す。だから
     * 旧スナップショットには無いこの項目（null）が「裁定前に刷った紙＝番号を省く旧い組版のまま」の唯一の印。
     * 番号の無い紙では null のまま（控えの JSON が 1 文字も変わらず、無意味に版が増えない）。
     */
    private Boolean keepRegistrationByShrinkingName;

    /**
     * 後日払い（大王 2026-09-27）のお支払予定日。後日払いでなければ null（紙に何も刷らない）。
     * 旧スナップショットには無い項目。
     */
    @JsonFormat(pattern = "yyyy-MM-dd")
    private java.time.LocalDate payLaterDueDate;

    /**
     * 後日払いを払った時刻。<b>スナップショットには保存時点の値が入るが、描画のときに今の値へ差し替える</b>
     * （{@code SlipPrintService.renderFromSnapshot}）—— 払った後の補印を「支払済 M/D」にするため（大王 11:1x）。
     */
    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime payLaterPaidAt;

    private String plateNo;
    private String region;
    private String operatorName;
    private String remarks;

    /**
     * 客が iPad に書いた署名（V94・裁定 11「署名は最上段だけ」）。
     *
     * <p>🔴 <b>PdfService は描画だけ</b>。DB から引くのは上流（{@code SlipService.getPrintData}）。
     * ここへ入れておけば、印刷スナップショット（再印刷）にも自然に載る。</p>
     *
     * <p>無ければ null —— <b>紙は署名が無くても出る</b>（客が居ない自主発行・新裁定 13）。</p>
     *
     * <p>⚠️ <b>{@code @Builder.Default} の直下へ足さないこと</b> —— 注解が次の項目へ
     * 付き替わり、初期値を持たない項目に {@code $default$...} を要求して壊れる
     * （2026-09-15 に実際に踏んだ）。</p>
     */
    private byte[] signaturePng;

    /**
     * 続き伝票（V124・BOARD #34）: 束の何枚目か／全部で何枚か。1 枚だけの伝票は両方 null（紙に何も出ない）。
     * 大王 2026-09-26 14:2x（問答卡・方案 B）: 伝票No. の欄に「100046 2/2 続き No.100045」、三連とも。
     * 🔴 印刷スナップショットに載るので、<b>印刷した時点の枚数</b>が再印刷でもそのまま出る（印刷済みは動かさない）。
     */
    private Integer sheetNo;
    private Integer sheetCount;
    /** 続きの枚（2 枚目以降）なら 1 枚目の伝票番号。1 枚目・普通の伝票は null */
    private Integer continuationOfSlipNo;
    /**
     * 続き伝票の<b>最後の 1 枚</b>だけ: 束の税込合計（後端の各枚の額の和）。他の枚・1 枚だけの伝票は null。
     * 大王 2026-09-26 15:3x（問答卡）: 【備考】の行の右に「2 枚合計 ¥…」。各枚の金額はそのまま、帳簿も 1 枚 1 行のまま。
     */
    private java.math.BigDecimal groupTotalAmount;
    /**
     * 本票（第2区画・客へ渡す紙）に印紙代の注記（会社設定の備考1）を刷るか。裁定〔仮番・印紙注記〕（大王 2026-12-20 問答卡「只在满5万的单上印」）。
     * 仕入・現金・束の税込合計が印紙の要る額のときだけ TRUE、他は null（控えの JSON を変えない・古い控えは刷らないまま）。
     * 判定は {@code CashSpentService.stampDeduction} と同じ口径（現金・束合計）。
     */
    private Boolean stampNoticeOnCustomerCopy;
    /**
     * 法人の便: 実際に取引に来た担当者の氏名（{@code CounterSessionService.contactForSlip}＝本人確認書の「法人来店者」と同じ出所）。
     * 大王 2026-09-26 15:3x: 社名の後ろ・同じ行に小字「担当：○○ 様」。個人・受付を使わなかった便は null。
     */
    private String contactName;

    @Builder.Default
    private List<SlipItemPrintDTO> items = new ArrayList<>();

    private BigDecimal totalNetWeight;
    private BigDecimal totalAmountBeforeTax;

    /**
     * 消費税率(%)。**紙に「消費税N%」として刷るために持つ。**
     *
     * <p>⚠️ これが無かったため `PdfService` は「内消費税10%」を<b>リテラルで</b>刷っており、
     * 8% の伝票でも「10%」と印字されていた（金額は 8% で計算された額）＝税務書類の誤記。
     * 大王「8% の取引は実在する」（2026-08-17）。</p>
     *
     * <p>旧スナップショットには無い項目 — null は
     * {@code SlipTaxCalculator.DEFAULT_TAX_RATE}（10）として扱う。</p>
     */
    private BigDecimal taxRate;
    private BigDecimal taxAmount;
    private BigDecimal totalAmount;

    /**
     * 情報未提供の差し引き（扣税・V103）。0・null = 引いていない＝紙に 1 文字も出さない。
     *
     * <p>🔴 {@code totalAmount} は<b>既に引いた後</b>（＝実際に渡した額）。
     * 引く前へ戻すには {@code totalAmount + deductionAmount}（裁定 68-1）。</p>
     */
    private BigDecimal deductionAmount;

    /** 経過措置の控除割合(%)。紙には「消費税 NN の MM%」の MM＝100−これ を刷る（裁定 64-0） */
    private Integer transitionalRate;

    /**
     * テストの回の伝票（V123・BOARD #66）。true なら紙に「テスト」の透かし（大王 2026-09-27 草稿 H の A）。
     * 古い印刷控え（この項目が無い）は null ＝ 本物として刷る
     */
    private Boolean isTest;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class SlipItemPrintDTO {
        /** Frozen line unit. Old print snapshots omit this field and retain the kg fallback. */
        private String unit;
        private Integer lineNo;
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
    }
}
