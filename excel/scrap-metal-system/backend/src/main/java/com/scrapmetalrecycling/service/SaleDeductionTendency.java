package com.scrapmetalrecycling.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.List;

/**
 * 売鉄記録 G「買主の引き方」（裁定 282〔仮番〕）の数え方。DB を読まない純粋な計算だけ。
 *
 * <ul>
 *   <li>1 回 ＝ 台帳の 1 行（Excel）／伝票の 1 明細（システム）。引き率 ＝ 重量引 ÷（総重量 − 空車）× 100。</li>
 *   <li>総重量 − 空車 が 0 以下の行は率が出ないので数えない（回数にも除外にも入れない）。</li>
 *   <li>率が 0% 未満・{@value #OUTLIER_PERCENT}% を超える行は、連続の計量や書き違いと見て<b>数えず</b>、何行除いたかだけ返す。</li>
 *   <li>「いつも」＝ 残った行の中央値（引かれなかった 0% の回も含む・2 つの真ん中は平均）。「最大」＝ 残った行の最大。</li>
 * </ul>
 */
public final class SaleDeductionTendency {

    /** これを超える率は数えない（草稿 v2: Excel 1,801 行のうち 30 行・1.7%） */
    public static final double OUTLIER_PERCENT = 20.0;

    private SaleDeductionTendency() {}

    /** 1 回分。base ＝ 総重量 − 空車（kg）・deduction ＝ 重量引（kg） */
    public record Sample(double base, double deduction) {}

    /** 数えた結果。count が 0 なら median・max は null */
    public record Stats(int count, Double median, Double max, int excluded) {}

    /** 1 回の率（%）。率が出ない（base ≤ 0）なら null */
    public static Double rateOf(Sample s) {
        if (!(s.base() > 0)) return null;
        return s.deduction() * 100.0 / s.base();
    }

    public static Stats of(List<Sample> samples) {
        List<Double> rates = new ArrayList<>();
        int excluded = 0;
        for (Sample s : samples) {
            Double r = rateOf(s);
            if (r == null) continue;
            if (r < 0 || r > OUTLIER_PERCENT) { excluded++; continue; }
            rates.add(r);
        }
        if (rates.isEmpty()) return new Stats(0, null, null, excluded);
        rates.sort(Double::compare);
        int n = rates.size();
        double median = n % 2 == 1 ? rates.get(n / 2) : (rates.get(n / 2 - 1) + rates.get(n / 2)) / 2.0;
        return new Stats(n, round2(median), round2(rates.get(n - 1)), excluded);
    }

    static double round2(double v) {
        return BigDecimal.valueOf(v).setScale(2, RoundingMode.HALF_UP).doubleValue();
    }
}
