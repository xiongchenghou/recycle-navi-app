package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * 伝票の税額と税込合計の唯一の計算元。
 *
 * <p>仕入(PURCHASE)の内税計算と旧 VBA の口径は変更しない。
 * 現行販売(SALE)は行ごとの入力区分を保存し、税抜行合計へ外税を加え、
 * 税込行合計から内税を抽出する。それぞれの組で HALF_UP を一度だけ行う。
 * {@link #mixedSale} はこの二組の確定合計を返す。</p>
 *
 * <p>{@code slip.totalAmount} は常に税込の授受額、税抜額は
 * {@code totalAmount - taxAmount}。税理士 CSV は行の原単価と区分を読んで
 * 二重課税を避け、混在出荷の税抜行へ組の外税を最大余数法で配分する。
 * 純税抜と旧内税の CSV は既存口径を保つ。</p>
 */
public final class SlipTaxCalculator {

    private SlipTaxCalculator() {
    }

    /** 会社既定の消費税率(%)。顧客・伝票で上書きされなければこれを使う */
    public static final BigDecimal DEFAULT_TAX_RATE = new BigDecimal("10.00");

    private static final BigDecimal HUNDRED = new BigDecimal("100");
    private static final BigDecimal HUNDRED_TEN = new BigDecimal("110");
    private static final BigDecimal FIVE = new BigDecimal("5");

    /**
     * 5円の倍数へ向下（-∞方向）取整する。買い(PURCHASE)専用（大王の裁定 2026-08-21）。
     *
     * <p>「不能亏」＝会社が損をしない方向は取引の向きで変わる（買いは払う側なので
     * 少なく払う＝向下、売りなら向上のはず）。今回確定したのは<b>買いだけ</b>で、
     * 売りには一切適用しない — 呼び出し側で slipType を見て分岐すること。</p>
     */
    public static BigDecimal roundDownToFive(BigDecimal amount) {
        if (amount == null) {
            return BigDecimal.ZERO;
        }
        return amount.divide(FIVE, 0, RoundingMode.FLOOR).multiply(FIVE);
    }

    /**
     * 仕入(内税)の消費税額 = round(税込合計 × 10 / 110)。
     *
     * <p>税率は 10 固定。ここを税率可変にしてはならない — 過去の全伝票と
     * VBA 黄金サンプルがこの式で固定されており、変えると帳簿が遡って動く。</p>
     */
    public static BigDecimal internalTax(BigDecimal totalIncludingTax) {
        if (totalIncludingTax == null) {
            return BigDecimal.ZERO;
        }
        return totalIncludingTax.multiply(BigDecimal.TEN)
                .divide(HUNDRED_TEN, 0, RoundingMode.HALF_UP);
    }

    /**
     * 販売(外税)の消費税額 = round(税抜合計 × 税率 / 100)。伝票につき 1 回だけ丸める。
     *
     * @param totalExcludingTax 税抜合計（明細の floor 済み金額の単純和）
     * @param taxRatePercent    税率(%)。null なら {@link #DEFAULT_TAX_RATE}
     */
    public static BigDecimal externalTax(BigDecimal totalExcludingTax, BigDecimal taxRatePercent) {
        if (totalExcludingTax == null) {
            return BigDecimal.ZERO;
        }
        BigDecimal rate = normalizeRate(taxRatePercent);
        return totalExcludingTax.multiply(rate)
                .divide(HUNDRED, 0, RoundingMode.HALF_UP);
    }

    /**
     * 伝票の合計と税額をまとめて出す。呼び出し側は slipType を渡すだけでよい。
     * 5円取整はしない（後方互換のための既定）。
     *
     * @param slipType       PURCHASE / SALE
     * @param itemAmountSum  明細金額の単純和。仕入では税込合計、販売では税抜合計になる
     *                       （単価の建て方が違うため。明細側の floor は共通）
     * @param taxRatePercent 販売時に使う税率(%)。仕入では無視される
     */
    public static Totals compute(String slipType, BigDecimal itemAmountSum, BigDecimal taxRatePercent) {
        return compute(slipType, itemAmountSum, taxRatePercent, false);
    }

    /**
     * @param applyFiveYenRounding 買い(PURCHASE)の合計を5円の倍数へ向下取整するか（大王の裁定
     *                             2026-08-21）。先に合計を取整してから税額をその値で逆算する —
     *                             {@code totalAmount - taxAmount = 税抜金額} という下流(PdfService/
     *                             TaxReportService/CashManagementService/InvoicePdfService)が
     *                             多用する恒等式を崩さないための順序（internalTax の式自体は
     *                             一文字も変えない。前段で入力値を丸めるだけ）。
     *                             売り(SALE)は常に対象外。Web 経路(create/update)は true、
     *                             VBA 経路は false を渡すこと（Excel 側に規則が無いため）
     */
    public static Totals compute(String slipType, BigDecimal itemAmountSum, BigDecimal taxRatePercent,
                                  boolean applyFiveYenRounding) {
        BigDecimal sum = itemAmountSum == null ? BigDecimal.ZERO : itemAmountSum;
        if (isSale(slipType)) {
            BigDecimal tax = externalTax(sum, taxRatePercent);
            // 税抜合計 + 消費税 = 実際に受け取る額
            return new Totals(sum.add(tax), tax);
        }
        // 仕入: 明細金額の和がそのまま税込合計。税はそこから逆算
        BigDecimal roundedSum = applyFiveYenRounding ? roundDownToFive(sum) : sum;
        return new Totals(roundedSum, internalTax(roundedSum));
    }

    /** 明細の税抜入力と税込入力をそれぞれ集計した販売の確定合計。 */
    public static Totals mixedSale(BigDecimal exclSum, BigDecimal inclSum, BigDecimal ratePercent) {
        BigDecimal rate = normalizeRate(ratePercent);
        BigDecimal excl = exclSum == null ? BigDecimal.ZERO : exclSum;
        BigDecimal incl = inclSum == null ? BigDecimal.ZERO : inclSum;
        BigDecimal addedTax = externalTax(excl, rate);
        BigDecimal includedTax = incl.multiply(rate).divide(HUNDRED.add(rate), 0, RoundingMode.HALF_UP);
        return new Totals(excl.add(addedTax).add(incl), addedTax.add(includedTax));
    }

    /** 税抜行へ組全体の税額を最大余数法で配る。税込行の原額は変えない。 */
    public static java.util.List<BigDecimal> allocatedSaleAmounts(java.util.List<SaleLine> lines, BigDecimal ratePercent) {
        BigDecimal rate = normalizeRate(ratePercent);
        BigDecimal exclSum = BigDecimal.ZERO;
        BigDecimal floorTaxSum = BigDecimal.ZERO;
        java.util.List<BigDecimal> result = new java.util.ArrayList<>();
        java.util.List<TaxRemainder> remainders = new java.util.ArrayList<>();
        for (int i = 0; i < lines.size(); i++) {
            SaleLine line = lines.get(i);
            BigDecimal amount = line.amount() == null ? BigDecimal.ZERO : line.amount();
            if (PriceTaxMode.inclusive(line.priceTaxMode())) { result.add(amount); continue; }
            exclSum = exclSum.add(amount);
            BigDecimal exact = amount.multiply(rate).divide(HUNDRED);
            BigDecimal floor = exact.setScale(0, RoundingMode.FLOOR);
            floorTaxSum = floorTaxSum.add(floor);
            result.add(amount.add(floor));
            remainders.add(new TaxRemainder(i, exact.subtract(floor), line.lineNo(), line.id()));
        }
        int extra = externalTax(exclSum, rate).subtract(floorTaxSum).intValueExact();
        remainders.sort(java.util.Comparator.comparing(TaxRemainder::remainder).reversed()
                .thenComparing(TaxRemainder::lineNo, java.util.Comparator.nullsLast(java.util.Comparator.naturalOrder()))
                .thenComparing(TaxRemainder::id, java.util.Comparator.nullsLast(java.util.Comparator.naturalOrder())));
        for (int i = 0; i < extra; i++) {
            int index = remainders.get(i).index();
            result.set(index, result.get(index).add(BigDecimal.ONE));
        }
        return result;
    }
    public record SaleLine(Integer lineNo, Long id, BigDecimal amount, String priceTaxMode) {}
    private record TaxRemainder(int index, BigDecimal remainder, Integer lineNo, Long id) {}

    /** 税率の正規化 — null は会社既定。負値や 100 超は既定に落とす（DB の CHECK と同じ域） */
    public static BigDecimal normalizeRate(BigDecimal taxRatePercent) {
        if (taxRatePercent == null
                || taxRatePercent.compareTo(BigDecimal.ZERO) < 0
                || taxRatePercent.compareTo(HUNDRED) > 0) {
            return DEFAULT_TAX_RATE;
        }
        return taxRatePercent;
    }

    public static boolean isSale(String slipType) {
        return "SALE".equals(slipType);
    }

    /**
     * その伝票に記録すべき税率(%)を決める。優先順は 伝票指定 &gt; 顧客既定 &gt; 会社既定。
     *
     * <p>仕入は内税 10% 固定なので、記録するのも常に既定値。
     * （列に何が入っていても計算は internalTax を通る — 表示の一貫性のために入れておく）</p>
     */
    public static BigDecimal resolveRate(String slipType, BigDecimal requested, BigDecimal customerDefault) {
        if (!isSale(slipType)) {
            return DEFAULT_TAX_RATE;
        }
        if (requested != null) {
            return normalizeRate(requested);
        }
        if (customerDefault != null) {
            return normalizeRate(customerDefault);
        }
        return DEFAULT_TAX_RATE;
    }

    /**
     * 保存済み伝票の税率をどう読むか。
     *
     * <p>NULL は「V25 より前に記録された伝票」= 内税 10% で確定済みという意味。
     * 既定値で補完して再計算してはならない — 過去の請求額が遡って動く。
     * 読み取り専用の表示・帳票はこの値をそのまま使う。</p>
     */
    public static BigDecimal displayRate(BigDecimal storedRate) {
        return storedRate == null ? DEFAULT_TAX_RATE : storedRate;
    }

    /** 合計と税額の組 */
    public record Totals(BigDecimal totalAmount, BigDecimal taxAmount) {
    }
}
