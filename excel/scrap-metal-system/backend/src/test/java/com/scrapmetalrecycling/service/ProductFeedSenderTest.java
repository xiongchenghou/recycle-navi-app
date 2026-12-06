package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;

@DisplayName("ProductFeedSender: 五分钟补偿复用完整快照路径")
class ProductFeedSenderTest {

    @Test
    @DisplayName("tick 不再直接并发同步，而是进入统一 single-flight 调度器")
    void tickUsesSharedSingleFlightDispatcher() {
        PriceCenterService priceCenter = Mockito.mock(PriceCenterService.class);
        new ProductFeedSender(priceCenter).tick();
        verify(priceCenter).requestScheduledSync();
    }

    @Test
    @DisplayName("仍然每五分钟运行，初次延迟 60 秒")
    void scheduleRemainsFiveMinutes() throws Exception {
        Scheduled annotation = ProductFeedSender.class.getMethod("tick").getAnnotation(Scheduled.class);
        assertThat(annotation).isNotNull();
        assertThat(annotation.fixedDelay()).isEqualTo(300_000);
        assertThat(annotation.initialDelay()).isEqualTo(60_000);
    }

    @Test
    @DisplayName("调度器继续使用独立开关")
    void usesIndependentConditionalProperty() {
        ConditionalOnProperty annotation = ProductFeedSender.class.getAnnotation(ConditionalOnProperty.class);
        assertThat(annotation).isNotNull();
        assertThat(annotation.name()).containsExactly("app.product-feed.scheduler.enabled");
        assertThat(annotation.havingValue()).isEqualTo("true");
        assertThat(annotation.matchIfMissing()).isTrue();
    }
}
