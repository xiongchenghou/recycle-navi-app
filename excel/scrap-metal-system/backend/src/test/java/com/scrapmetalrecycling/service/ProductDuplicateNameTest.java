package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.ProductCategoryDTO;
import com.scrapmetalrecycling.dto.ProductCreateRequest;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.mapper.*;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 同名の商品・分類を新規作成しようとしたときの応答。
 *
 * <p>2026-10-22 本番: 商品管理で「合金」を手で足すと「サーバーエラーが発生しました」だけが出た。
 * 実際は同名の「合金」が停止中で残っていた（既定の「使用中」タブには出ない）。素の
 * {@code RuntimeException} は {@code GlobalExceptionHandler} で 500 + 汎用文言に化けるので、
 * 409（{@code IllegalStateException}）で理由をそのまま返し、停止中で残っているなら再開の出口を言う。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("同名の商品・分類の新規作成は 409 で理由を返す")
class ProductDuplicateNameTest {

    @Mock private ProductMapper productMapper;
    @Mock private ProductCategoryMapper categoryMapper;
    @Mock private PriceHistoryMapper priceHistoryMapper;
    @Mock private MarketPriceMapper marketPriceMapper;
    @Mock private FavoriteProductMapper favoriteProductMapper;
    @Mock private ControlledProductMapper controlledProductMapper;
    @Mock private PriceWriteGateService priceWriteGate;

    @InjectMocks private ProductService service;

    private static ProductCreateRequest request(String name) {
        ProductCreateRequest r = new ProductCreateRequest();
        r.setName(name);
        r.setUnitPrice(new BigDecimal("350"));
        r.setCategory("アルミ");
        return r;
    }

    private void existing(String name, boolean active) {
        when(productMapper.selectList(any())).thenReturn(List.of(Product.builder()
                .id(9L).name(name).isActive(active)
                .unitPrice(BigDecimal.ONE).dustRate(BigDecimal.ZERO).build()));
    }

    @Test
    @DisplayName("停止中で残っている同名商品 → 409 + 「停止中」タブから再開する出口")
    void inactiveDuplicateTellsHowToReactivate() {
        existing("合金", false);

        assertThatThrownBy(() -> service.create(request("合金")))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("合金")
                .hasMessageContaining("「停止中」タブ")
                .hasMessageContaining("「この商品を再開」");
        verify(productMapper, never()).insert(any(Product.class));
    }

    @Test
    @DisplayName("有効な同名商品 → 409 + 同名が在る旨")
    void activeDuplicateIsConflict() {
        existing("合金", true);

        assertThatThrownBy(() -> service.create(request("合金")))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("同名の商品が既に存在します")
                .hasMessageContaining("合金");
        verify(productMapper, never()).insert(any(Product.class));
    }

    @Test
    @DisplayName("同名の分類 → 409（500 に化けない）")
    void duplicateCategoryIsConflict() {
        ProductCategoryService categoryService = new ProductCategoryService(categoryMapper, productMapper);
        when(categoryMapper.selectCount(any())).thenReturn(1L);
        ProductCategoryDTO dto = new ProductCategoryDTO();
        dto.setName("アルミ");

        assertThatThrownBy(() -> categoryService.create(dto))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("アルミ");
    }
}
