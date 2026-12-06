package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CashSpentRaw;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 変異検証で漏れていた境目（2026-11-18・金額・印紙の核）。DB 無しで {@link CashSpentService} の判定だけを固定する。
 * 「疑似同一取引」の印は表示だけだが、付く・付かないを取り違えると操作員に無用な確認を出すか、要る確認を出さない。
 */
class CashSpentServiceMutationGapsTest {

    private static final LocalDate DAY = LocalDate.of(2026, 11, 18);

    private static CashSpentRaw raw(long id, long slipId, Long continuationOf, Long customerId, int amount, int bundleTotal) {
        CashSpentRaw r = new CashSpentRaw();
        r.setId(id);
        r.setSlipId(slipId);
        r.setSlipNo((int) slipId);
        r.setEntryDate(DAY);
        r.setAmount(BigDecimal.valueOf(amount));
        r.setContinuationOfSlipId(continuationOf);
        r.setBundleTotal(BigDecimal.valueOf(bundleTotal));
        r.setBundleSize(1);
        r.setCustomerId(customerId);
        r.setPaymentMethod("CASH");
        return r;
    }

    private static CashSpentService serviceWith(CashSpentRaw... rows) {
        CashLedgerEntryMapper mapper = mock(CashLedgerEntryMapper.class);
        when(mapper.findCashSpentRaw(any(), any())).thenReturn(List.of(rows));
        return new CashSpentService(mapper);
    }

    @Test
    void oneBundleOnlyIsNeverSuspectedEvenWhenItsHeadIsNotYetInTheLedger() {
        // 束の 1 枚目がまだ出納帳に無い日: 続きだけが 1 行・束合計 6 万・印紙はまだ 0 回。束が 1 つなら同一取引の疑いは無い
        List<CashSpentService.Row> rows = serviceWith(raw(1, 11, 10L, 7L, 20000, 60000)).rows(DAY, DAY);
        assertThat(rows).singleElement().satisfies(r -> {
            assertThat(r.stampDeduction()).isEqualByComparingTo("0");
            assertThat(r.suspectedSameTransaction()).isFalse();
        });
    }

    @Test
    void slipsWithoutCustomerAreNotGroupedIntoOneSuspectedTransaction() {
        // 顧客の無い 2 枚（各 3 万・計 6 万・印紙 0 回）は「同じ客」と言えないので印を付けない
        List<CashSpentService.Row> rows = serviceWith(
                raw(1, 21, null, null, 30000, 30000),
                raw(2, 22, null, null, 30000, 30000)).rows(DAY, DAY);
        assertThat(rows).hasSize(2).allSatisfy(r -> assertThat(r.suspectedSameTransaction()).isFalse());
    }

    @Test
    void sameShapeWithACustomerIsSuspected() {
        // 陽性対照: 上と同じ形で顧客が在れば印が付く（上の 2 つが「判定自体が死んでいる」で緑にならないため）
        List<CashSpentService.Row> rows = serviceWith(
                raw(1, 21, null, 7L, 30000, 30000),
                raw(2, 22, null, 7L, 30000, 30000)).rows(DAY, DAY);
        assertThat(rows).hasSize(2).allSatisfy(r -> {
            assertThat(r.suspectedSameTransaction()).isTrue();
            assertThat(r.sameCustomerDayBundles()).isEqualTo(2);
            assertThat(r.sameCustomerDayTotal()).isEqualByComparingTo("60000");
        });
    }

    @Test
    void stampSummaryCountsOnlyBundlesThatActuallyPaidTheStamp() {
        // 日結 STEP 1「n 件 × ¥200」: 印紙の付かない行（5 万未満・続き）を件数に混ぜない
        CashSpentService.StampSummary s = serviceWith(
                raw(1, 31, null, 7L, 60000, 60000),   // 印紙 ¥200
                raw(2, 32, null, 8L, 10000, 10000),   // 5 万未満 → 0
                raw(3, 34, 33L, 9L, 30000, 80000))    // 続き → 0（1 枚目の行に載る）
                .stampSummary(DAY, DAY);
        assertThat(s.count()).isEqualTo(1);
        assertThat(s.total()).isEqualByComparingTo("200");
    }

    @Test
    void continuationsOfOneBundleStayOneBundle() {
        // 1 枚目が未記入で続きが 2 枚（同じ束・束合計 6 万）: 束は 1 つ。続きを別の束に数えると 2 束・計 12 万で印が付いてしまう
        List<CashSpentService.Row> rows = serviceWith(
                raw(1, 11, 10L, 7L, 20000, 60000),
                raw(2, 12, 10L, 7L, 20000, 60000)).rows(DAY, DAY);
        assertThat(rows).hasSize(2).allSatisfy(r -> {
            assertThat(r.headSlipId()).isEqualTo(10L);
            assertThat(r.suspectedSameTransaction()).isFalse();
        });
    }

    @Test
    void ledgerBundleOfAContinuationPointsAtItsHead() {
        CashLedgerEntryMapper mapper = mock(CashLedgerEntryMapper.class);
        when(mapper.findLedgerBundleRaw(any(), any())).thenReturn(List.of(
                raw(1, 10, null, 7L, 40000, 60000), raw(2, 11, 10L, 7L, 20000, 60000)));
        List<CashSpentService.LedgerBundle> b = new CashSpentService(mapper).ledgerBundles(DAY, DAY);
        assertThat(b).extracting(CashSpentService.LedgerBundle::headSlipId).containsExactly(10L, 10L);
        assertThat(b).extracting(CashSpentService.LedgerBundle::stampDeduction)
                .usingElementComparator(BigDecimal::compareTo).containsExactly(new BigDecimal("200"), BigDecimal.ZERO);
    }
}
