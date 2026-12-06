package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.PriceHistory;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.mapper.FavoriteProductMapper;
import com.scrapmetalrecycling.mapper.MarketPriceMapper;
import com.scrapmetalrecycling.mapper.PriceHistoryMapper;
import com.scrapmetalrecycling.mapper.ProductCategoryMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 「選択肢から外す／戻す」が誰の手か残る（裁定 201〔仮番〕第 2 期 ⑥ change-log）。
 * 以前は is_active を書き換えるだけで、price_history に何も残らなかった。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ProductService 選択肢から外す・戻すの監査")
class ProductServiceActivationAuditTest {

    @Mock private ProductMapper productMapper;
    @Mock private ProductCategoryMapper categoryMapper;
    @Mock private PriceHistoryMapper priceHistoryMapper;
    @Mock private MarketPriceMapper marketPriceMapper;
    @Mock private FavoriteProductMapper favoriteProductMapper;
    @Mock private com.scrapmetalrecycling.mapper.ControlledProductMapper controlledProductMapper;
    @Mock private PriceWriteGateService priceWriteGate;
    @Mock private org.springframework.jdbc.core.JdbcTemplate jdbc;

    @InjectMocks private ProductService service;

    private Product product(Boolean active) {
        return Product.builder().id(7L).name("処分品").unitPrice(new BigDecimal("12.5"))
                .dustRate(new BigDecimal("5")).category("雑品").isActive(active).build();
    }

    private PriceHistory captured() {
        ArgumentCaptor<PriceHistory> c = ArgumentCaptor.forClass(PriceHistory.class);
        verify(priceHistoryMapper).insert(c.capture());
        return c.getValue();
    }

    @Test
    @DisplayName("外すと DEACTIVATE の行が 1 本・誰が・単価は動かない形で残る")
    void deactivateWritesAudit() {
        when(productMapper.selectById(7L)).thenReturn(product(true));
        service.deactivate(7L, "共用-1");
        PriceHistory h = captured();
        assertThat(h.getChangeType()).isEqualTo("DEACTIVATE");
        assertThat(h.getChangeReason()).isEqualTo("選択肢から外す");
        assertThat(h.getOperatorName()).isEqualTo("共用-1");
        assertThat(h.getProductId()).isEqualTo(7L);
        assertThat(h.getProductName()).isEqualTo("処分品");
        assertThat(h.getOldPrice()).isEqualByComparingTo("12.5").isEqualByComparingTo(h.getNewPrice());
        assertThat(h.getOldDustRate()).isEqualByComparingTo(h.getNewDustRate());
        assertThat(h.getCreatedAt()).isNotNull();
    }

    @Test
    @DisplayName("戻すと ACTIVATE の行が残る（is_active が null の旧い行は有効として読むので、null→true は何も書かない）")
    void activateWritesAudit() {
        when(productMapper.selectById(7L)).thenReturn(product(false));
        service.activate(7L, "田中");
        PriceHistory h = captured();
        assertThat(h.getChangeType()).isEqualTo("ACTIVATE");
        assertThat(h.getChangeReason()).isEqualTo("選択肢へ戻す");
        assertThat(h.getOperatorName()).isEqualTo("田中");

        org.mockito.Mockito.clearInvocations(priceHistoryMapper);
        when(productMapper.selectById(7L)).thenReturn(product(null));
        service.activate(7L, "田中");
        verify(priceHistoryMapper, never()).insert(any(PriceHistory.class));
    }

    @Test
    @DisplayName("状態が変わらない押し直し（外した物をもう一度外す）は記録を増やさない・書き込みはする")
    void noChangeWritesNothing() {
        when(productMapper.selectById(7L)).thenReturn(product(false));
        service.deactivate(7L, "共用-1");
        verify(priceHistoryMapper, never()).insert(any(PriceHistory.class));
        verify(productMapper).updateById(any(Product.class));
    }

    @Test
    @DisplayName("無い品目は 404 のまま・記録も書かない")
    void missingProduct() {
        when(productMapper.selectById(7L)).thenReturn(null);
        assertThatThrownBy(() -> service.deactivate(7L, "共用-1")).isInstanceOf(ResourceNotFoundException.class);
        verify(priceHistoryMapper, never()).insert(any(PriceHistory.class));
    }
}
