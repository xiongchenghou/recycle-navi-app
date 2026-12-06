package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.PriceHistory;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.mapper.ControlledProductMapper;
import com.scrapmetalrecycling.mapper.FavoriteProductMapper;
import com.scrapmetalrecycling.mapper.MarketPriceMapper;
import com.scrapmetalrecycling.mapper.PriceHistoryMapper;
import com.scrapmetalrecycling.mapper.ProductCategoryMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("ProductService: 价格中心复用受控价格版本/历史唯一写入器")
class ProductServicePriceCenterTest {
    private ProductMapper products;
    private PriceHistoryMapper history;
    private PriceWriteGateService priceWriteGate;
    private ProductService service;

    @BeforeEach
    void setUp() {
        products = Mockito.mock(ProductMapper.class);
        history = Mockito.mock(PriceHistoryMapper.class);
        priceWriteGate = Mockito.mock(PriceWriteGateService.class);
        service = new ProductService(products, Mockito.mock(ProductCategoryMapper.class), history,
                Mockito.mock(MarketPriceMapper.class), Mockito.mock(FavoriteProductMapper.class),
                Mockito.mock(ControlledProductMapper.class), priceWriteGate,
                Mockito.mock(org.springframework.jdbc.core.JdbcTemplate.class));
        when(products.selectById(9L)).thenReturn(Product.builder().id(9L).name("鉄")
                .unitPrice(new BigDecimal("100.00")).dustRate(BigDecimal.ZERO).rowVersion(3L).build());
    }

    @Test
    @DisplayName("正整数价格经过正常 Web 门禁，并写 MANUAL 历史与 row_version 更新")
    void validIntegerUsesExistingControlledWriter() {
        service.applyPriceCenterPrice(9L, new BigDecimal("120"), "真实员工", "官网价格中心");

        verify(priceWriteGate).beginNormalWebPriceWrite();
        ArgumentCaptor<PriceHistory> row = ArgumentCaptor.forClass(PriceHistory.class);
        verify(history).insert(row.capture());
        assertThat(row.getValue().getOldPrice()).isEqualByComparingTo("100");
        assertThat(row.getValue().getNewPrice()).isEqualByComparingTo("120");
        assertThat(row.getValue().getChangeType()).isEqualTo("MANUAL");
        assertThat(row.getValue().getOperatorName()).isEqualTo("真实员工");
        verify(products).update(any(), any());
    }

    @Test
    @DisplayName("0、负数、小数均拒绝；不四舍五入、不经过价格写入门")
    void rejectsZeroNegativeAndFractionalWithoutRounding() {
        for (String invalid : new String[]{"0", "-1", "43.5", "100000000", "1e100000"}) {
            assertThatThrownBy(() -> service.applyPriceCenterPrice(
                    9L, new BigDecimal(invalid), "真实员工", "官网价格中心"))
                    .isInstanceOf(IllegalArgumentException.class);
        }
        verify(priceWriteGate, never()).beginNormalWebPriceWrite();
        verify(history, never()).insert(any(PriceHistory.class));
        verify(products, never()).update(any(), any());
    }

    @Test
    @DisplayName("DECIMAL(10,2) 的最大整数价格 99,999,999 可进入既有写入器")
    void acceptsLargestPersistableInteger() {
        service.applyPriceCenterPrice(9L, new BigDecimal("99999999"),
                "真实员工", "官网价格中心");

        verify(priceWriteGate).beginNormalWebPriceWrite();
        ArgumentCaptor<PriceHistory> row = ArgumentCaptor.forClass(PriceHistory.class);
        verify(history).insert(row.capture());
        assertThat(row.getValue().getNewPrice()).isEqualByComparingTo("99999999");
    }
}
