package com.scrapmetalrecycling.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;

/**
 * 自社価格と<b>県内で一番高い競合価格</b>の差。
 *
 * <p>基準に最高値を採るのは、お客様が一番高く買う店へ行くから。平均だと
 * 実際に受けている競争圧力より小さく見える。</p>
 *
 * <p>渡ってくるのは<b>ゲートを全部通った行だけ</b>（大阪の行や未確認の対照は
 * 呼び出し側で除かれている）。ここは残った行の算術だけを担う。</p>
 */
public final class CompetitorPriceComparison {

    /** しきい値 8%。同県・同品目でこれだけ違えば、お客様が店を変える理由になる */
    private static final BigDecimal THRESHOLD_PERCENT = new BigDecimal("8");

    private CompetitorPriceComparison() {}

    /** 税込換算済みの競合 1 行 */
    public record ComparableRow(String competitorCode, BigDecimal normalizedPrice) {}

    /** ある自社品目の現行単価と、それを指す県内の競合行 */
    public record ProductRows(BigDecimal ourPrice, List<ComparableRow> rows) {}

    public record Gap(Long ourProductId,
                      BigDecimal ourPrice,
                      BigDecimal benchmarkPrice,
                      String benchmarkCompetitorCode,
                      BigDecimal diffPercent,
                      String direction) {}

    public static boolean exceedsThreshold(BigDecimal diffPercent) {
        return diffPercent != null && diffPercent.abs().compareTo(THRESHOLD_PERCENT) >= 0;
    }

    public static List<Gap> gapsOf(Map<Long, ProductRows> byProduct) {
        List<Gap> gaps = new ArrayList<>();

        for (Map.Entry<Long, ProductRows> e : byProduct.entrySet()) {
            ProductRows pr = e.getValue();
            if (pr.rows() == null || pr.rows().isEmpty()) continue;
            // 単価未設定の品目で割ると 0 除算。鳴らさず飛ばす。
            if (pr.ourPrice() == null || pr.ourPrice().signum() == 0) continue;

            ComparableRow best = pr.rows().stream()
                    .filter(r -> r.normalizedPrice() != null)
                    .max(Comparator.comparing(ComparableRow::normalizedPrice))
                    .orElse(null);
            if (best == null) continue;

            // (相手 − 自社) / 自社。正なら相手が高い＝自社が安い＝貨物が流れる向き。
            BigDecimal diff = best.normalizedPrice().subtract(pr.ourPrice())
                    .multiply(new BigDecimal("100"))
                    .divide(pr.ourPrice(), 2, RoundingMode.HALF_UP);

            gaps.add(new Gap(e.getKey(), pr.ourPrice(), best.normalizedPrice(),
                    best.competitorCode(), diff,
                    diff.signum() > 0 ? "WE_ARE_LOWER" : "WE_ARE_HIGHER"));
        }
        return gaps;
    }
}
