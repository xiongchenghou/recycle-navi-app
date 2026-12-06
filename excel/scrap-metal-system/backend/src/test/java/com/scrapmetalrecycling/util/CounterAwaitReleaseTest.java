package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 客が明細を確認した後、iPad をいつ待機へ戻すか（Q-17・大王 2026-09-26「明细页面直到 pc 点击了记入出纳账就返回待机」・草稿 E）。
 * 買いは「出納帳へ記入」、売りは「印刷」が合図。兜底は受付の無操作タイムアウト（最後の動作から・動作のたびに数え直す）。
 */
@DisplayName("明細確認の後に iPad を待機へ戻す合図")
class CounterAwaitReleaseTest {

    private static final LocalDateTime T0 = LocalDateTime.of(2026, 9, 26, 20, 0);

    private static CounterAwaitRelease.Input in(String type, String status, LocalDateTime printed,
                                                LocalDateTime ledger, LocalDateTime lastAction, boolean next) {
        return new CounterAwaitRelease.Input(type, status, printed, ledger, lastAction, 3, next);
    }

    @Test
    @DisplayName("🔴 買い: 出納帳へ記入するまで待つ")
    void purchaseWaitsForTheLedger() {
        assertThat(CounterAwaitRelease.decide(in("PURCHASE", "PRINTED", T0, null, T0, false), T0.plusMinutes(1)))
                .isEqualTo(CounterAwaitRelease.Outcome.AWAITING);
        assertThat(CounterAwaitRelease.decide(in("PURCHASE", "LEDGER_CONFIRMED", T0, T0.plusMinutes(1), T0, false), T0.plusMinutes(1)))
                .isEqualTo(CounterAwaitRelease.Outcome.SETTLED);
    }

    @Test
    @DisplayName("🔴 後日払いの買い: 出納帳へは払った日に入るので、印刷が合図（2026-09-27）")
    void payLaterPurchaseIsReleasedByPrinting() {
        assertThat(CounterAwaitRelease.decide(new CounterAwaitRelease.Input(
                "PURCHASE", "SAVED", null, null, T0, 3, false, "PAY_LATER"), T0.plusMinutes(1)))
                .isEqualTo(CounterAwaitRelease.Outcome.AWAITING);
        assertThat(CounterAwaitRelease.decide(new CounterAwaitRelease.Input(
                "PURCHASE", "PRINTED", T0.plusMinutes(1), null, T0, 3, false, "PAY_LATER"), T0.plusMinutes(1)))
                .isEqualTo(CounterAwaitRelease.Outcome.SETTLED);
        // 現金の買いは印刷だけでは戻らない（これまでどおり）
        assertThat(CounterAwaitRelease.decide(new CounterAwaitRelease.Input(
                "PURCHASE", "PRINTED", T0.plusMinutes(1), null, T0, 3, false, "CASH"), T0.plusMinutes(1)))
                .isEqualTo(CounterAwaitRelease.Outcome.AWAITING);
    }

    @Test
    @DisplayName("🔴 売り: 出納帳に入らないので、印刷が合図")
    void saleIsReleasedByPrinting() {
        assertThat(CounterAwaitRelease.decide(in("SALE", "SAVED", null, null, T0, false), T0.plusMinutes(1)))
                .isEqualTo(CounterAwaitRelease.Outcome.AWAITING);
        assertThat(CounterAwaitRelease.decide(in("SALE", "PRINTED", T0.plusMinutes(1), null, T0, false), T0.plusMinutes(1)))
                .isEqualTo(CounterAwaitRelease.Outcome.SETTLED);
    }

    @Test
    @DisplayName("🔴 兜底: 最後の動作から N 分（受付の無操作タイムアウトと同じ値）で戻す")
    void fallsBackToTheIdleTimeout() {
        assertThat(CounterAwaitRelease.decide(in(null, null, null, null, T0, false), T0.plusMinutes(3).minusSeconds(1)))
                .isEqualTo(CounterAwaitRelease.Outcome.AWAITING);
        assertThat(CounterAwaitRelease.decide(in(null, null, null, null, T0, false), T0.plusMinutes(3)))
                .isEqualTo(CounterAwaitRelease.Outcome.TIMED_OUT);
    }

    @Test
    @DisplayName("🔴 印刷も動作 —— 印刷した時刻から数え直す（買いの印刷は合図ではないが時計は進める）")
    void printingRestartsTheClock() {
        LocalDateTime printed = T0.plusMinutes(2);
        assertThat(CounterAwaitRelease.decide(in("PURCHASE", "PRINTED", printed, null, T0, false), T0.plusMinutes(4)))
                .isEqualTo(CounterAwaitRelease.Outcome.AWAITING);
        assertThat(CounterAwaitRelease.decide(in("PURCHASE", "PRINTED", printed, null, T0, false), printed.plusMinutes(3)))
                .isEqualTo(CounterAwaitRelease.Outcome.TIMED_OUT);
    }

    @Test
    @DisplayName("🔴 次のお客様がこの iPad へ送られたら、待たずに譲る")
    void yieldsToTheNextCustomer() {
        assertThat(CounterAwaitRelease.decide(in("PURCHASE", "PRINTED", null, null, T0, true), T0))
                .isEqualTo(CounterAwaitRelease.Outcome.NEXT_CUSTOMER);
    }

    @Test
    @DisplayName("作廃した伝票はもう記入されない —— 待たない")
    void voidedSlipReleases() {
        assertThat(CounterAwaitRelease.decide(in("PURCHASE", "VOID", null, null, T0, false), T0))
                .isEqualTo(CounterAwaitRelease.Outcome.SETTLED);
    }

    @Test
    @DisplayName("最後の動作の時刻が無ければ待たない（古い受付を永久に抱えない）")
    void noClockMeansRelease() {
        assertThat(CounterAwaitRelease.decide(in(null, null, null, null, null, false), T0))
                .isEqualTo(CounterAwaitRelease.Outcome.TIMED_OUT);
    }
}
