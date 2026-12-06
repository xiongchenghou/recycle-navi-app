package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.mockito.Mockito;

import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("PriceCenterSyncDispatcher: single-flight 与队列拒绝边界")
class PriceCenterSyncDispatcherTest {

    @Test
    @DisplayName("executor 拒绝 afterCommit 任务时不向 PATCH 抛异常，并落 RETRYING 安全码")
    void rejectedDispatchIsConvertedToRetryingWithoutEscaping() {
        PriceCenterSyncService sync = Mockito.mock(PriceCenterSyncService.class);
        PriceCenterStateRepository state = Mockito.mock(PriceCenterStateRepository.class);
        Executor rejecting = task -> { throw new RejectedExecutionException("queue contains secret"); };
        CurrentActor actor = actor(7L);
        PriceCenterSyncDispatcher dispatcher = new PriceCenterSyncDispatcher(sync, state, rejecting);

        assertThatCode(() -> dispatcher.dispatch(actor, 12L)).doesNotThrowAnyException();

        verify(state).markRetrying(actor, 12L, "ASYNC_DISPATCH_REJECTED",
                "同步队列暂时繁忙，系统会自动重试");
        verify(sync, never()).synchronize((CurrentActor) Mockito.any(), Mockito.anyLong());
    }

    @Test
    @DisplayName("运行中到达的多个触发只合并为一次补跑，且旧结果先于新结果完成")
    void concurrentTriggersAreCoalescedIntoOneSerializedRerun() {
        PriceCenterSyncService sync = Mockito.mock(PriceCenterSyncService.class);
        PriceCenterStateRepository state = Mockito.mock(PriceCenterStateRepository.class);
        AtomicReference<PriceCenterSyncDispatcher> holder = new AtomicReference<>();
        CurrentActor older = actor(7L);
        CurrentActor newer = actor(8L);
        CurrentActor newest = actor(9L);
        PriceCenterSyncDispatcher dispatcher = new PriceCenterSyncDispatcher(sync, state, Runnable::run);
        holder.set(dispatcher);
        when(sync.synchronize(older, 10L)).thenAnswer(invocation -> {
            holder.get().dispatch(newer, 11L);
            holder.get().dispatch(newest, 12L);
            return new PriceCenterSyncService.SyncResult(
                    PriceCenterService.SyncStatus.RETRYING,
                    PriceCenterService.ErrorCode.TRANSPORT_ERROR);
        });
        when(sync.synchronize(newest, 12L)).thenReturn(new PriceCenterSyncService.SyncResult(
                PriceCenterService.SyncStatus.CONFIRMED, null));

        dispatcher.dispatch(older, 10L);

        InOrder order = Mockito.inOrder(sync);
        order.verify(sync).synchronize(older, 10L);
        order.verify(sync).synchronize(newest, 12L);
        verify(sync, never()).synchronize(newer, 11L);
    }

    @Test
    @DisplayName("即时同步运行中到达的五分钟 tick 也只成为同一 dispatcher 的串行补跑")
    void scheduledTickJoinsTheSameSingleFlight() {
        PriceCenterSyncService sync = Mockito.mock(PriceCenterSyncService.class);
        PriceCenterStateRepository state = Mockito.mock(PriceCenterStateRepository.class);
        AtomicReference<PriceCenterSyncDispatcher> holder = new AtomicReference<>();
        CurrentActor actor = actor(7L);
        PriceCenterSyncDispatcher dispatcher = new PriceCenterSyncDispatcher(sync, state, Runnable::run);
        holder.set(dispatcher);
        when(sync.synchronize(actor, 20L)).thenAnswer(invocation -> {
            holder.get().dispatch(null, 21L);
            return new PriceCenterSyncService.SyncResult(
                    PriceCenterService.SyncStatus.RETRYING,
                    PriceCenterService.ErrorCode.TRANSPORT_ERROR);
        });
        when(sync.synchronize((CurrentActor) null, 21L)).thenReturn(new PriceCenterSyncService.SyncResult(
                PriceCenterService.SyncStatus.CONFIRMED, null));

        dispatcher.dispatch(actor, 20L);

        InOrder order = Mockito.inOrder(sync);
        order.verify(sync).synchronize(actor, 20L);
        order.verify(sync).synchronize((CurrentActor) null, 21L);
    }

    @Test
    @DisplayName("generation 12 运行时迟到的 11 被直接忽略，不触发补跑")
    void olderGenerationArrivingDuringNewerRunIsIgnored() {
        PriceCenterSyncService sync = Mockito.mock(PriceCenterSyncService.class);
        PriceCenterStateRepository state = Mockito.mock(PriceCenterStateRepository.class);
        AtomicReference<PriceCenterSyncDispatcher> holder = new AtomicReference<>();
        CurrentActor newest = actor(12L);
        CurrentActor lateOlder = actor(11L);
        PriceCenterSyncDispatcher dispatcher = new PriceCenterSyncDispatcher(sync, state, Runnable::run);
        holder.set(dispatcher);
        when(sync.synchronize(newest, 12L)).thenAnswer(invocation -> {
            holder.get().dispatch(lateOlder, 11L);
            return new PriceCenterSyncService.SyncResult(
                    PriceCenterService.SyncStatus.CONFIRMED, null);
        });

        dispatcher.dispatch(newest, 12L);

        verify(sync).synchronize(newest, 12L);
        verify(sync, never()).synchronize(lateOlder, 11L);
    }

    @Test
    @DisplayName("generation 12 运行时重复 12 被直接忽略，不产生第二次 POST 路径")
    void duplicateGenerationArrivingDuringRunIsIgnored() {
        PriceCenterSyncService sync = Mockito.mock(PriceCenterSyncService.class);
        PriceCenterStateRepository state = Mockito.mock(PriceCenterStateRepository.class);
        AtomicReference<PriceCenterSyncDispatcher> holder = new AtomicReference<>();
        CurrentActor actor = actor(12L);
        PriceCenterSyncDispatcher dispatcher = new PriceCenterSyncDispatcher(sync, state, Runnable::run);
        holder.set(dispatcher);
        when(sync.synchronize(actor, 12L)).thenAnswer(invocation -> {
            holder.get().dispatch(actor, 12L);
            return new PriceCenterSyncService.SyncResult(
                    PriceCenterService.SyncStatus.CONFIRMED, null);
        });

        dispatcher.dispatch(actor, 12L);

        verify(sync, times(1)).synchronize(actor, 12L);
    }

    @Test
    @DisplayName("executor 拒绝后重复 generation 不重试，只等待下一更大 token")
    void rejectionWaitsForStrictlyNewerGeneration() {
        PriceCenterSyncService sync = Mockito.mock(PriceCenterSyncService.class);
        PriceCenterStateRepository state = Mockito.mock(PriceCenterStateRepository.class);
        java.util.concurrent.atomic.AtomicBoolean rejectFirst =
                new java.util.concurrent.atomic.AtomicBoolean(true);
        Executor executor = task -> {
            if (rejectFirst.getAndSet(false)) {
                throw new RejectedExecutionException("busy");
            }
            task.run();
        };
        CurrentActor actor = actor(12L);
        PriceCenterSyncDispatcher dispatcher = new PriceCenterSyncDispatcher(sync, state, executor);

        dispatcher.dispatch(actor, 12L);
        dispatcher.dispatch(actor, 12L);
        dispatcher.dispatch(actor, 13L);

        verify(state).markRetrying(actor, 12L, "ASYNC_DISPATCH_REJECTED",
                "同步队列暂时繁忙，系统会自动重试");
        verify(sync, never()).synchronize(actor, 12L);
        verify(sync).synchronize(actor, 13L);
    }

    private static CurrentActor actor(long id) {
        return new CurrentActor(id, "operator-" + id, "员工" + id, "OPERATOR", Set.of());
    }
}
