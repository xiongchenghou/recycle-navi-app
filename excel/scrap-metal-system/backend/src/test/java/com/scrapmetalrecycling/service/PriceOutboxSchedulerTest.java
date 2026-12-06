package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.scheduling.annotation.Scheduled;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Outbox worker の接続（Codex 審査 #3）。
 *
 * <p>投遞そのものの正しさ（租約・再送・対帳）は実 PostgreSQL の統合テストが固定する。
 * ここで固定するのは worker としての性質: 停止中は何も触らない／
 * 1 tick の上限で止まる／SKIPPED で止まる／例外で死なない／@Scheduled が付いている。</p>
 */
@DisplayName("Outbox worker（スケジューラ）")
class PriceOutboxSchedulerTest {

    private PriceOutboxDispatcher dispatcher;
    private PublicationRevisionService revisions;
    private PriceOutboxScheduler scheduler;

    private static PriceOutboxDispatcher.DispatchOutcome sent() {
        return new PriceOutboxDispatcher.DispatchOutcome(
                "o", "e", 1, 200, "RECEIPT_ACCEPTED", null, null);
    }

    @BeforeEach
    void setUp() {
        dispatcher = Mockito.mock(PriceOutboxDispatcher.class);
        revisions = Mockito.mock(PublicationRevisionService.class);
        scheduler = new PriceOutboxScheduler(dispatcher, revisions, 3, 15);
    }

    @Test
    @DisplayName("停止中は租約回収も投遞も行わない（リセット前提の停止を尊重）")
    void pausedMeansNothingIsTouched() {
        when(dispatcher.isPaused()).thenReturn(true);

        scheduler.tick();

        verify(dispatcher, never()).recoverStaleInflight();
        verify(dispatcher, never()).dispatchOnce();
    }

    @Test
    @DisplayName("tick は租約回収 → 投遞の順。空になったら止まる")
    void tickRecoversThenDrains() {
        when(dispatcher.isPaused()).thenReturn(false);
        when(dispatcher.recoverStaleInflight()).thenReturn(1);
        when(dispatcher.dispatchOnce())
                .thenReturn(Optional.of(sent()))
                .thenReturn(Optional.empty());

        scheduler.tick();

        verify(dispatcher).recoverStaleInflight();
        verify(dispatcher, times(2)).dispatchOnce();
    }

    @Test
    @DisplayName("1 tick の上限で止まる（1 回の撃発が無限に回らない）")
    void tickStopsAtThePerTickLimit() {
        when(dispatcher.isPaused()).thenReturn(false);
        when(dispatcher.recoverStaleInflight()).thenReturn(0);
        when(dispatcher.dispatchOnce()).thenReturn(Optional.of(sent()));

        scheduler.tick();

        verify(dispatcher, times(3)).dispatchOnce();   // maxPerTick = 3
    }

    @Test
    @DisplayName("SKIPPED（publisher 無効）なら即座に止まる —— 既定で 1 通も出ない性質は保たれる")
    void skippedStopsTheTick() {
        when(dispatcher.isPaused()).thenReturn(false);
        when(dispatcher.recoverStaleInflight()).thenReturn(0);
        when(dispatcher.dispatchOnce()).thenReturn(
                Optional.of(PriceOutboxDispatcher.DispatchOutcome.skipped("DISABLED: 既定")));

        scheduler.tick();

        verify(dispatcher, times(1)).dispatchOnce();
    }

    @Test
    @DisplayName("例外は tick を殺さない（次の撃発に賭ける）")
    void exceptionsDoNotKillTheWorker() {
        when(dispatcher.isPaused()).thenReturn(false);
        when(dispatcher.recoverStaleInflight()).thenThrow(new RuntimeException("DB 一時故障"));

        assertThatCode(() -> scheduler.tick()).doesNotThrowAnyException();
    }

    @Test
    @DisplayName("@Scheduled が付いている（「worker を書いたつもり」を許さない）")
    void tickIsActuallyScheduled() throws NoSuchMethodException {
        Scheduled annotation = PriceOutboxScheduler.class
                .getMethod("tick").getAnnotation(Scheduled.class);
        assertThat(annotation).as("外れたら Outbox は誰も送らない").isNotNull();
        assertThat(annotation.fixedDelayString()).isNotEmpty();
    }

    @Test
    @DisplayName("crash reconciler: 停止中は触らず、平常時は時間で切って予約を終結させる")
    void reservationReconcilerRespectsPauseAndDelegates() {
        when(dispatcher.isPaused()).thenReturn(true);
        scheduler.reconcileReservations();
        verify(revisions, never()).reconcileStaleReservations(Mockito.any());

        when(dispatcher.isPaused()).thenReturn(false);
        when(revisions.reconcileStaleReservations(Mockito.any())).thenReturn(2);
        scheduler.reconcileReservations();
        verify(revisions).reconcileStaleReservations(java.time.Duration.ofMinutes(15));
    }

    @Test
    @DisplayName("crash reconciler も @Scheduled が付いていて、例外で死なない")
    void reservationReconcilerIsScheduledAndSafe() throws NoSuchMethodException {
        Scheduled annotation = PriceOutboxScheduler.class
                .getMethod("reconcileReservations").getAnnotation(Scheduled.class);
        assertThat(annotation).as("外れたら取り残された予約が永遠にヘッドを塞ぐ").isNotNull();

        when(dispatcher.isPaused()).thenReturn(false);
        when(revisions.reconcileStaleReservations(Mockito.any()))
                .thenThrow(new RuntimeException("DB 一時故障"));
        assertThatCode(() -> scheduler.reconcileReservations()).doesNotThrowAnyException();
    }
}
