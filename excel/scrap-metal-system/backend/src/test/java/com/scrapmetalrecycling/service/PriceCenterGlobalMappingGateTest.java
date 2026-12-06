package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("PriceCenter PATCH: 18/18 全局 mapping 门")
class PriceCenterGlobalMappingGateTest {
    @Test
    @DisplayName("其他项缺失时，已识别商品价格保存，但 website flag 完全不落库")
    void invalidGlobalMappingStillSavesKnownInternalPriceButBlocksFlag() {
        JdbcTemplate jdbc = Mockito.mock(JdbcTemplate.class);
        ProductService products = Mockito.mock(ProductService.class);
        PriceCenterMappingService mappings = Mockito.mock(PriceCenterMappingService.class);
        PriceCenterStateRepository state = Mockito.mock(PriceCenterStateRepository.class);
        PriceCenterSyncDispatcher dispatcher = Mockito.mock(PriceCenterSyncDispatcher.class);
        PriceCenterService service = new PriceCenterService(jdbc, products, mappings, state, dispatcher);
        CurrentActor actor = new CurrentActor(7L, "operator-7", "真实员工", "OPERATOR", Set.of());

        List<PriceCenterMappingService.MappingRow> rows = new ArrayList<>();
        long id = 9;
        for (PriceCenterCatalog.Item item : PriceCenterCatalog.items()) {
            rows.add(new PriceCenterMappingService.MappingRow("v", item.publicItemId(), "SINGLE",
                    id++, true, "prod-" + id, "商品", false, BigDecimal.valueOf(40)));
        }
        rows.remove(17); // 全局 17/18；目标 product=9 本身仍可唯一识别
        PriceCenterMappingService.MappingSnapshot invalid =
                PriceCenterMappingService.validate("v", rows);
        assertThat(invalid.ready()).isFalse();
        when(mappings.loadLatestConfirmed()).thenReturn(invalid);
        Map<String, Object> before = new HashMap<>();
        before.put("unit_price", new BigDecimal("40.00"));
        before.put("is_active", true);
        before.put("website_public_active", false);
        when(jdbc.queryForList(anyString(), eq(9L))).thenReturn(List.of(before));

        PriceCenterService.PatchResult result = service.save(9L,
                new PriceCenterService.PatchRequest(BigDecimal.valueOf(43), true), actor);

        verify(products).applyPriceCenterPrice(9L, BigDecimal.valueOf(43), "真实员工", "官网価格中心");
        verify(jdbc, never()).update(org.mockito.ArgumentMatchers.startsWith(
                "UPDATE products SET website_public_active"), any(), any());
        assertThat(result.internalPriceSaved()).isTrue();
        assertThat(result.websiteFlagApplied()).isFalse();
        assertThat(result.websitePublicActive()).isFalse();
        assertThat(result.blockedReason()).isEqualTo("MAPPING_MISSING");
    }
}
