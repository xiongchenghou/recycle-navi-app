package com.scrapmetalrecycling.dto;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

/**
 * 取引履歴の期間集計。金額・件数・正味は<b>「金額に数える伝票」</b>（{@code SlipSearchSql.IN_TOTALS}）だけ。
 * 下書き（SAVED）はまだ金が動いていないので仕入の {@code savedCount} に別掲し、作廃は {@code voidCount}。
 */
public record SlipSearchSummaryDTO(
        long total, long voidCount, long testCount,
        Purchase purchase, Sale sale,
        Map<String, Long> status,
        Map<String, Pay> payment,
        /** 仕入（金額に数える伝票）の証件の態。販売は本人確認の対象外なので数えない（7 つの鍵） */
        Map<String, Long> idEvidence,
        long noReception, long copperUnpresented, long firstVisitCount, long missingDetailSlips, long otherUnitRows,
        List<OperatorCount> operators,
        /** 顧客を先に引く問い合わせが上限に達した（顧客 id 経由の伝票が一部数えられていないかもしれない） */
        boolean candidatesTruncated) {

    public record Purchase(long count, BigDecimal amount, long savedCount, BigDecimal savedAmount,
                           BigDecimal netKg, BigDecimal netHon) {}

    public record Sale(long count, BigDecimal amount, long unconfirmedCount, BigDecimal netKg, BigDecimal netHon) {}

    public record Pay(long count, BigDecimal amount) {}

    public record OperatorCount(String name, long count) {}
}
