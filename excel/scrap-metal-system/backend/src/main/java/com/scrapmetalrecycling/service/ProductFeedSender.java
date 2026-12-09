package com.scrapmetalrecycling.service;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * 5 分ごとの補償 trigger。PATCH/手動同期と同じ single-flight dispatcher に入り、
 * {@link PriceCenterSyncService} の完全商品快照 + 固定 18 項制御を再実行する。
 */
/*
 * テストでは既定で起動しない（{@link PriceOutboxScheduler} / 旧 ExcelEmergencyReminderScheduler〈2026-10-23 撤去〉
 * と同じ理由、Codex 復審 P2-8 系）。この 2 つはかつて同じ property 名を共有しており、
 * テストが片方を止めるつもりで false にしたら、もう片方の Bean まで一緒に消えたことがある。
 * 3 つ目のスケジューラであるこのクラスは、独立した 3 つ目のキー
 * （{@code app.product-feed.scheduler.enabled}）を持つ —— 3 つのスケジューラに 3 つの独立キー。
 */
@ConditionalOnProperty(name = "app.product-feed.scheduler.enabled", havingValue = "true",
        matchIfMissing = true)
@Service
public class ProductFeedSender {

    private final PriceCenterService priceCenter;

    public ProductFeedSender(PriceCenterService priceCenter) {
        this.priceCenter = priceCenter;
    }

    @Scheduled(fixedDelay = 300_000, initialDelay = 60_000)
    public void tick() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("商品フィード送り")) return;
        priceCenter.requestScheduledSync();
    }
}
