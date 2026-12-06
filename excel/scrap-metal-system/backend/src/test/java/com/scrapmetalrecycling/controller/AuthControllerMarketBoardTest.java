package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.MarketPriceDTO;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.CompanySettingsService;
import com.scrapmetalrecycling.service.LoginAttemptService;
import com.scrapmetalrecycling.service.MarketPriceService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * ログイン画面の相場板(公開端点 /auth/market-board)。
 * 公開面なので「何を出すか」より「何を出さないか」が本体 —
 * operatorName / notes / premium / lmePriceUsd は絶対に漏らさない。
 */
@ExtendWith(MockitoExtension.class)
class AuthControllerMarketBoardTest {

    @Mock AuthService authService;
    @Mock LoginAttemptService loginAttemptService;
    @Mock CompanySettingsService companySettingsService;
    @Mock MarketPriceService marketPriceService;

    @InjectMocks AuthController controller;

    private MarketPriceDTO dto(String metal, String price, LocalDate date) {
        MarketPriceDTO d = new MarketPriceDTO();
        d.setMetalType(metal);
        d.setDomesticPrice(price == null ? null : new BigDecimal(price));
        d.setPriceDate(date);
        d.setOperatorName("内部の人名");
        d.setNotes("内部メモ");
        return d;
    }

    @Test
    void 金属種と価格と日付だけを返し内部情報は漏らさない() {
        when(marketPriceService.getLatestAll()).thenReturn(List.of(
                dto("COPPER", "1468", LocalDate.of(2026, 8, 14))));

        List<Map<String, Object>> body = controller.getMarketBoard().getBody();

        assertThat(body).hasSize(1);
        assertThat(body.get(0)).containsOnlyKeys("metalType", "price", "priceDate");
        assertThat(body.get(0).get("metalType")).isEqualTo("COPPER");
        assertThat(body.get(0).get("priceDate")).isEqualTo("2026-08-14");
    }

    @Test
    void 価格や日付が欠けた行は落とす() {
        when(marketPriceService.getLatestAll()).thenReturn(List.of(
                dto("COPPER", null, LocalDate.now()),
                dto("ZINC", "611", null),
                dto("ALUMINUM", "518", LocalDate.of(2026, 8, 14))));

        List<Map<String, Object>> body = controller.getMarketBoard().getBody();

        assertThat(body).hasSize(1);
        assertThat(body.get(0).get("metalType")).isEqualTo("ALUMINUM");
    }

    @Test
    void 取得が失敗してもログインを塞がず空配列を返す() {
        when(marketPriceService.getLatestAll()).thenThrow(new RuntimeException("db down"));

        assertThat(controller.getMarketBoard().getBody()).isEmpty();
        assertThat(controller.getMarketBoard().getStatusCode().value()).isEqualTo(200);
    }
}
