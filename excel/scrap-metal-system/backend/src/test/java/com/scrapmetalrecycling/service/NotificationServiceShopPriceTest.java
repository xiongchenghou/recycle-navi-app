package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import com.scrapmetalrecycling.entity.PriceHistory;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PriceHistoryMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

/** Slack 伝票カードの店頭価格（裁定 366 ⑦）: 買取＝買値・販売＝売値・伝票の後で変えた品目は伝票の時点の価格。 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class NotificationServiceShopPriceTest {
    @Mock SlipMapper slipMapper;
    @Mock CustomerMapper customerMapper;
    @Mock ProductMapper productMapper;
    @Mock PriceHistoryMapper priceHistoryMapper;
    @InjectMocks NotificationService service;

    static final LocalDateTime TX = LocalDateTime.of(2026, 10, 20, 10, 15);

    private static SlipDTO slip(String type) {
        SlipDTO s = new SlipDTO();
        s.setId(42L);
        s.setSlipNo(101523);
        s.setSlipType(type);
        s.setTransactionDate(TX);
        s.setPrintedAt(TX.plusMinutes(3));
        SlipItemDTO a = new SlipItemDTO();
        a.setProductId(11L);
        a.setProductName("上銅");
        SlipItemDTO b = new SlipItemDTO();
        b.setProductId(12L);
        b.setProductName("込銅");
        SlipItemDTO c = new SlipItemDTO();
        c.setProductName("運賃");
        s.setItems(List.of(a, b, c));
        return s;
    }

    private static Product product(long id, String buy, String sell) {
        Product p = new Product();
        p.setId(id);
        p.setUnitPrice(buy == null ? null : new BigDecimal(buy));
        p.setSalePrice(sell == null ? null : new BigDecimal(sell));
        return p;
    }

    @Test
    @DisplayName("買取は商品の買値・販売は売値・品目 id の無い行と価格の無い品目は載せない")
    void buyAndSellPrice() {
        when(productMapper.selectById(11L)).thenReturn(product(11, "1100", "1300"));
        when(productMapper.selectById(12L)).thenReturn(product(12, "1000", null));
        assertThat(service.slipCardContext(slip("PURCHASE")).shopPrices())
                .containsEntry(11L, new BigDecimal("1100")).containsEntry(12L, new BigDecimal("1000")).hasSize(2);
        assertThat(service.slipCardContext(slip("SALE")).shopPrices())
                .containsEntry(11L, new BigDecimal("1300")).hasSize(1);
    }

    @Test
    @DisplayName("伝票の後で価格を変えた品目は、その変更の旧い値（＝伝票の時点の店頭価格）")
    void priceAsOfSlipTime() {
        when(productMapper.selectById(11L)).thenReturn(product(11, "1200", "1400"));
        when(productMapper.selectById(12L)).thenReturn(product(12, "1000", "1150"));
        PriceHistory buy = new PriceHistory();
        buy.setOldPrice(new BigDecimal("1100"));
        buy.setNewPrice(new BigDecimal("1200"));
        when(priceHistoryMapper.findFirstBuyPriceChangeAfter(eq(11L), eq(TX))).thenReturn(buy);
        PriceHistory sell = new PriceHistory();
        sell.setOldSalePrice(null);   // 伝票の時点では売値未設定
        sell.setNewSalePrice(new BigDecimal("1150"));
        when(priceHistoryMapper.findFirstSalePriceChangeAfter(eq(12L), eq(TX))).thenReturn(sell);
        assertThat(service.slipCardContext(slip("PURCHASE")).shopPrices())
                .containsEntry(11L, new BigDecimal("1100")).containsEntry(12L, new BigDecimal("1000"));
        assertThat(service.slipCardContext(slip("SALE")).shopPrices())
                .containsEntry(11L, new BigDecimal("1400")).doesNotContainKey(12L);
    }

    @Test
    @DisplayName("価格が取れなくても通知は止めない（店頭の印が無いだけ）")
    void failureDoesNotStopCard() {
        when(productMapper.selectById(any())).thenThrow(new RuntimeException("db down"));
        assertThat(service.slipCardContext(slip("PURCHASE")).shopPrices()).isEmpty();
    }
}
