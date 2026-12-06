package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.MarketPriceDTO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@DisplayName("手入力建値の変動判定と保存")
class MarketPriceWriteServiceTest {

    @Mock private MarketPriceService marketPriceService;
    @Mock private CopperPriceScraperService priceAlertService;

    private MarketPriceWriteService service;

    @BeforeEach
    void setUp() {
        service = new MarketPriceWriteService(marketPriceService, priceAlertService);
    }

    private MarketPriceDTO price(String metalType, String source, String amount) {
        return MarketPriceDTO.builder()
                .priceDate(LocalDate.of(2026, 9, 7))
                .metalType(metalType)
                .source(source)
                .domesticPrice(amount == null ? null : new BigDecimal(amount))
                .build();
    }

    @Test
    @DisplayName("単件保存も同系列の変動判定を先に通す")
    void singleChecksBeforeSave() {
        MarketPriceDTO input = price("COPPER", "JX金属", "2300");
        when(marketPriceService.save(input)).thenReturn(input);

        assertThat(service.save(input)).isSameAs(input);

        InOrder order = inOrder(priceAlertService, marketPriceService);
        order.verify(priceAlertService).checkPriceChangeAlert(
                "COPPER", "JX金属", new BigDecimal("2300"));
        order.verify(marketPriceService).save(input);
    }

    @Test
    @DisplayName("一括保存は各行を変動判定してから順に保存する")
    void batchChecksEveryRowImmediatelyBeforeSave() {
        MarketPriceDTO copper = price("COPPER", "手動入力", "2250");
        MarketPriceDTO aluminum = price("ALUMINUM", "手動入力", "410");
        when(marketPriceService.save(copper)).thenReturn(copper);
        when(marketPriceService.save(aluminum)).thenReturn(aluminum);

        assertThat(service.saveBatch(List.of(copper, aluminum))).containsExactly(copper, aluminum);

        InOrder order = inOrder(priceAlertService, marketPriceService);
        order.verify(priceAlertService).checkPriceChangeAlert(
                "COPPER", "手動入力", new BigDecimal("2250"));
        order.verify(marketPriceService).save(copper);
        order.verify(priceAlertService).checkPriceChangeAlert(
                "ALUMINUM", "手動入力", new BigDecimal("410"));
        order.verify(marketPriceService).save(aluminum);
    }

    @Test
    @DisplayName("建値が無い補助値だけの行は変動判定しない")
    void nullDomesticPriceSkipsAlert() {
        MarketPriceDTO input = price("COPPER", "JX金属", null);
        when(marketPriceService.save(input)).thenReturn(input);

        service.save(input);

        verify(priceAlertService, never()).checkPriceChangeAlert(
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any());
        verify(marketPriceService).save(input);
    }
}
