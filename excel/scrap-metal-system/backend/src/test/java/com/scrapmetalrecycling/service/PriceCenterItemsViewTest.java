package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

@DisplayName("GET /price-center/items: 固定 18 项安全视图")
class PriceCenterItemsViewTest {
    @Test
    @DisplayName("只返回固定 18 项，并合并缓存的官网图片与深链接")
    void returnsOnlyFixedItemsWithWebsiteImageAndDeepLink() {
        PriceCenterMappingService mappings = Mockito.mock(PriceCenterMappingService.class);
        PriceCenterStateRepository state = Mockito.mock(PriceCenterStateRepository.class);
        List<PriceCenterMappingService.MappingRow> rows = new ArrayList<>();
        long id = 1;
        for (PriceCenterCatalog.Item item : PriceCenterCatalog.items()) {
            rows.add(new PriceCenterMappingService.MappingRow("confirmed-v9", item.publicItemId(),
                    "SINGLE", id++, true, "prod-" + id, "商品", true, BigDecimal.valueOf(100)));
        }
        when(mappings.loadLatestConfirmed()).thenReturn(
                PriceCenterMappingService.validate("confirmed-v9", rows));
        when(state.current()).thenReturn(new PriceCenterStateRepository.State(
                PriceCenterService.SyncStatus.CONFIRMED, LocalDateTime.now(), LocalDateTime.now(), null, null));
        String firstId = PriceCenterCatalog.items().get(0).publicItemId();
        when(state.remoteItems()).thenReturn(Map.of(firstId, new PriceCenterStateRepository.RemoteItem(
                firstId, "101", BigDecimal.valueOf(100), BigDecimal.valueOf(100), true, true,
                "active", "/images/iron.webp", "ready", "/admin?tab=public&item=101",
                LocalDateTime.now())));
        PriceCenterService service = new PriceCenterService(Mockito.mock(JdbcTemplate.class),
                Mockito.mock(ProductService.class), mappings, state,
                Mockito.mock(PriceCenterSyncDispatcher.class));

        PriceCenterService.CenterView view = service.items();

        assertThat(view.items()).hasSize(18);
        assertThat(view.items()).extracting(PriceCenterService.ItemView::publicItemId)
                .containsExactlyElementsOf(PriceCenterCatalog.items().stream()
                        .map(PriceCenterCatalog.Item::publicItemId).toList());
        assertThat(view.mappingReady()).isTrue();
        assertThat(view.mappingVersion()).isEqualTo("confirmed-v9");
        assertThat(view.items().get(0).website().image()).isEqualTo("/images/iron.webp");
        assertThat(view.items().get(0).website().adminUrl())
                .isEqualTo("/admin?tab=public&item=101");
    }
}
