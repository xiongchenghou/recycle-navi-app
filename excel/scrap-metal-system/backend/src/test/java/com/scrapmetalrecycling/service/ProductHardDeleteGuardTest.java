package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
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

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 公開価格に紐づく商品の物理削除を止める（契約: 映射到公開項的商品禁止硬删除）。
 *
 * <p>消してしまうと、過去の publication が指す身元が失われ、回滚のときの
 * 「18 項の身元・価格が完全に一致するか」の照合も切れる。
 * DB 側にも {@code ON DELETE RESTRICT} の外来キーがあるが、それだけだと画面には
 * 理由の分からない 500 が出るので、アプリ側で先に止めて 403 と理由を返す。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("商品の物理削除: 公開価格の対象は消せない")
class ProductHardDeleteGuardTest {

    @Mock private ProductMapper productMapper;
    @Mock private ProductCategoryMapper categoryMapper;
    @Mock private PriceHistoryMapper priceHistoryMapper;
    @Mock private MarketPriceMapper marketPriceMapper;
    @Mock private FavoriteProductMapper favoriteProductMapper;
    @Mock private ControlledProductMapper controlledProductMapper;
    /** V44: 改価の門。削除の試験では通す側に固定する */
    @Mock private PriceWriteGateService priceWriteGate;
    /** Q-20261006-03: 引用の検査（DB のカタログ）。モックは「引用なし」を返す */
    @Mock private org.springframework.jdbc.core.JdbcTemplate jdbc;

    @InjectMocks private ProductService service;

    private void product(Long id, String name) {
        when(productMapper.selectById(id)).thenReturn(Product.builder()
                .id(id).name(name).unitPrice(new BigDecimal("100")).dustRate(BigDecimal.ZERO).build());
    }

    @Test
    @DisplayName("受控 60 に載っている商品は削除できない（403 + 理由）")
    void controlledProductCannotBeHardDeleted() {
        product(1L, "鉄くず");
        when(controlledProductMapper.countPublicPriceReferences(1L)).thenReturn(1);

        assertThatThrownBy(() -> service.hardDelete(1L))
                .isInstanceOf(ForbiddenOperationException.class)
                .hasMessageContaining("鉄くず")
                .hasMessageContaining("官网公開価格");

        verify(productMapper, never()).deleteById(any(java.io.Serializable.class));
        verify(favoriteProductMapper, never()).delete(any());
    }

    @Test
    @DisplayName("mapping で使われている商品も削除できない（受控 60 に無くても）")
    void mappedProductCannotBeHardDeleted() {
        product(2L, "ピカ銅");
        when(controlledProductMapper.countPublicPriceReferences(2L)).thenReturn(2);

        assertThatThrownBy(() -> service.hardDelete(2L))
                .isInstanceOf(ForbiddenOperationException.class);
        verify(productMapper, never()).deleteById(any(java.io.Serializable.class));
    }

    @Test
    @DisplayName("公開価格と無関係な商品は今までどおり削除できる（不要に締めない）")
    void unrelatedProductCanStillBeDeleted() {
        product(3L, "打ち間違いで生えた品目");
        when(controlledProductMapper.countPublicPriceReferences(3L)).thenReturn(0);

        service.hardDelete(3L);

        verify(favoriteProductMapper).delete(any());
        verify(productMapper).deleteById((java.io.Serializable) 3L);
    }

    @Test
    @DisplayName("mapping が未確認（表が空）の間も、無関係な商品の削除は妨げない")
    void mappingReviewDoesNotBlockUnrelatedDeletes() {
        product(4L, "運賃");
        when(controlledProductMapper.countPublicPriceReferences(4L)).thenReturn(0);
        assertThat(catchThrowable(() -> service.hardDelete(4L))).isNull();
    }

    private static Throwable catchThrowable(Runnable r) {
        try {
            r.run();
            return null;
        } catch (Throwable t) {
            return t;
        }
    }
}
