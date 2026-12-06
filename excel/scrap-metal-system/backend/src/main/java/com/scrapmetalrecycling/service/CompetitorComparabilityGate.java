package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CompetitorPrice;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/**
 * その 1 行を<b>アラートの根拠にしてよいか</b>の判定。6 つ全部通ったときだけ「よい」。
 *
 * <p>落ちた行も画面には出す（消すと「相手がいくら出しているか」が見えなくなる）が、
 * <b>通知にも平均にも入れない</b>。少なく鳴らす方を選ぶ。</p>
 */
public final class CompetitorComparabilityGate {

    /** 自社の所在県。ここ以外の価格はアラートの根拠にしない */
    private static final String OUR_PREFECTURE = "神奈川県";

    /**
     * 相手の自称更新日がこの日数以内なら新鮮とみなす。
     * サンビームは週 1 回更新なので 7 日では毎週落ちる。10 日ならその周期を飲み込みつつ、
     * 本当に更新が止まった場合は捕まえられる。
     */
    private static final int MAX_SOURCE_AGE_DAYS = 10;

    private CompetitorComparabilityGate() {}

    public record Verdict(boolean comparable, List<String> failedGates) {}

    public static Verdict evaluate(CompetitorPrice price, String confirmationStatus,
                                   String ourUnit, LocalDate today) {
        List<String> failed = new ArrayList<>();

        if (!OUR_PREFECTURE.equals(price.getPrefecture())) failed.add("REGION");

        if (!"CONFIRMED".equals(confirmationStatus)) failed.add("MAPPING");

        // 更新日が不明な行を「新鮮」とみなさない。埋められないものは埋めない。
        LocalDate declared = price.getSourceUpdatedAt();
        if (declared == null || ChronoUnit.DAYS.between(declared, today) > MAX_SOURCE_AGE_DAYS) {
            failed.add("FRESHNESS");
        }

        if (!"EXACT".equals(price.getPriceForm())) failed.add("PRICE_FORM");

        // 税基は換算できるので落とさない。ただし不明なら換算できないので落とす。
        if (price.getTaxBasis() == null) failed.add("TAX_BASIS");

        // 単位違いは換算のしようがない。¥2,500/本 と ¥400/kg を
        // 同じ百分率に入れると、無意味な差が意味ありげに出る。
        if (ourUnit != null && price.getUnit() != null && !ourUnit.equals(price.getUnit())) {
            failed.add("UNIT");
        }

        return new Verdict(failed.isEmpty(), failed);
    }
}
