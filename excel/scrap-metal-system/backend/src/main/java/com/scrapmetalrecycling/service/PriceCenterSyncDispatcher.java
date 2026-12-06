package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

/** DB commit 後の外部同期を request thread から分離する。 */
@Service
@Slf4j
public class PriceCenterSyncDispatcher {
    private final PriceCenterSyncService sync;
    private final PriceCenterStateRepository state;
    private final Executor executor;
    private final Object monitor = new Object();
    private boolean scheduledOrRunning;
    private boolean rerunRequested;
    private SyncRequest latestRequest;
    private long highestSeenGeneration = Long.MIN_VALUE;

    public PriceCenterSyncDispatcher(PriceCenterSyncService sync, PriceCenterStateRepository state,
                                     @Qualifier("priceCenterSyncExecutor") Executor executor) {
        this.sync = sync;
        this.state = state;
        this.executor = executor;
    }

    public void dispatch(CurrentActor actor, long generation) {
        synchronized (monitor) {
            if (generation <= highestSeenGeneration) return;
            highestSeenGeneration = generation;
            latestRequest = new SyncRequest(actor, generation);
            if (scheduledOrRunning) {
                rerunRequested = true;
                return;
            }
            scheduledOrRunning = true;
        }
        try {
            executor.execute(this::drain);
        } catch (RejectedExecutionException e) {
            SyncRequest rejected;
            synchronized (monitor) {
                rejected = latestRequest;
                latestRequest = null;
                rerunRequested = false;
                scheduledOrRunning = false;
            }
            try {
                if (rejected != null) {
                    state.markRetrying(rejected.actor(), rejected.generation(),
                            PriceCenterService.ErrorCode.ASYNC_DISPATCH_REJECTED.name(),
                            "同步队列暂时繁忙，系统会自动重试");
                }
            } catch (RuntimeException stateFailure) {
                log.error("price-center dispatch rejection state update failed", stateFailure);
            }
            log.warn("price-center sync dispatch rejected; next scheduled tick will retry");
        }
    }

    private void drain() {
        while (true) {
            SyncRequest request;
            synchronized (monitor) {
                request = latestRequest;
                latestRequest = null;
                rerunRequested = false;
            }
            try {
                sync.synchronize(request.actor(), request.generation());
            } catch (RuntimeException e) {
                log.error("price-center single-flight execution failed", e);
                try {
                    state.markRetrying(request.actor(), request.generation(),
                            PriceCenterService.ErrorCode.SYNC_UNEXPECTED.name(),
                            "完整快照同步暂时失败，系统会自动重试");
                } catch (RuntimeException stateFailure) {
                    log.error("price-center unexpected execution state update failed", stateFailure);
                }
            }
            synchronized (monitor) {
                if (rerunRequested) {
                    continue;
                }
                scheduledOrRunning = false;
                return;
            }
        }
    }

    private record SyncRequest(CurrentActor actor, long generation) { }
}
