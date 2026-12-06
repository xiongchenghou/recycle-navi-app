package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.time.LocalDate;

/**
 * 1 枚の伝票について「差し引くか・幾ら引くか・帳簿に何と書くか」を決める（扣税の合流点）。
 *
 * <p>{@link DeductionGate}（釦を出すか）と {@link TransitionalDeduction}（幾ら引くか）を
 * 1 つの答えにまとめるだけで、新しい判断はここに置かない。</p>
 *
 * <h2>🔴 機械は決めない。人が押したときだけ引く（裁定 44-2 / 46-2）</h2>
 * <p>差し引きは<b>交渉の材料</b>であって自動執行ではない。仕組みは「幾らになるか」を出して
 * 画面に見せるだけで、引くか引かないかは操作員が客と話して押す。だから
 * {@code operatorApplied} が false なら、条件が揃っていても引かない（記録は「未提供」のまま残る）。</p>
 *
 * <h2>販売には掛からない</h2>
 * <p>差し引きの根拠は<b>仕入税額控除</b>が受けられないこと。売る側の伝票には関係が無い。</p>
 */
public final class SlipDeductionDecision {

    private SlipDeductionDecision() {
    }

    /** 情報提供状況（DB の {@code slips.info_provision_status} と同じ語彙）。 */
    public static final String PROVIDED = "PROVIDED";
    public static final String NOT_PROVIDED = "NOT_PROVIDED";
    public static final String NOT_APPLICABLE = "NOT_APPLICABLE";
    public static final String EXCEL = "EXCEL";

    /**
     * 決めた結果。そのまま伝票の列へ書ける形にしてある。
     *
     * @param infoStatus  情報提供状況
     * @param rate        経過措置の控除割合（%）。引いたときだけ入る
     * @param deduction   差し引いた額（円）。引かなかったときは 0
     * @param totalAmount 伝票に焼く税込合計 ＝ <b>引いた後＝実際に渡す額</b>
     * @param taxAmount   その合計から逆算した消費税
     */
    public record Decision(String infoStatus, Integer rate, BigDecimal deduction,
                           BigDecimal totalAmount, BigDecimal taxAmount) {

        public boolean deducted() {
            return deduction.signum() > 0;
        }
    }

    /**
     * @param slipType          PURCHASE / SALE
     * @param party             相手方（買家か・登録番号を持つか・氏名住所が揃っているか）
     * @param transactionDate   取引日（JST）。割合はこの日で決まる（裁定 65-3）
     * @param totalIncludingTax 差し引く前の税込合計
     * @param taxAmount         その時点の消費税（引かないときはそのまま返す）
     * @param operatorApplied   操作員が「引く」を押したか。🔴 押していなければ引かない
     */
    public static Decision decide(String slipType, DeductionGate.Party party,
                                  LocalDate transactionDate,
                                  BigDecimal totalIncludingTax, BigDecimal taxAmount,
                                  boolean operatorApplied) {

        BigDecimal total = totalIncludingTax == null ? BigDecimal.ZERO : totalIncludingTax;
        BigDecimal tax = taxAmount == null ? BigDecimal.ZERO : taxAmount;

        // 売りは対象外。仕入税額控除の話なので、売る側の伝票には掛からない
        if (SlipTaxCalculator.isSale(slipType)) {
            return new Decision(NOT_APPLICABLE, null, BigDecimal.ZERO, total, tax);
        }

        DeductionGate.Reason reason = DeductionGate.reason(party);
        switch (reason) {
            case SALES_PARTNER, HAS_INVOICE_REGISTRATION ->
                    { return new Decision(NOT_APPLICABLE, null, BigDecimal.ZERO, total, tax); }
            case INFORMATION_PROVIDED ->
                    { return new Decision(PROVIDED, null, BigDecimal.ZERO, total, tax); }
            case INFORMATION_MISSING -> { /* 下へ */ }
        }

        // ここから先は「引ける」状態。🔴 それでも押されていなければ引かない
        if (!operatorApplied) {
            return new Decision(NOT_PROVIDED, null, BigDecimal.ZERO, total, tax);
        }

        TransitionalDeduction.Result r = TransitionalDeduction.compute(total, transactionDate);
        if (r.isNoop()) {
            // 合計が 0 以下などで引く額が出なかった。状況は「未提供」のまま残す
            return new Decision(NOT_PROVIDED, null, BigDecimal.ZERO, total, tax);
        }
        return new Decision(NOT_PROVIDED, r.ratePercent(), r.deduction(),
                r.totalAfter(), r.taxAfter());
    }
}
