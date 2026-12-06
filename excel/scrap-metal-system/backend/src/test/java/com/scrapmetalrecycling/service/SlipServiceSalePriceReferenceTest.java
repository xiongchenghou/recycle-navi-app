package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.SlipItemMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * 前回売値の参照（GET /slips/sale-price-references）。
 *
 * <p>口径（SALE 限定・VOID 除外・品目につき1行・最新）は SQL 側で決まり
 * {@code MapperSqlScopeTest.testSalePriceReferencesScope} が固定している。
 * ここで守るのは<b>応答の形</b> — snake_case の行を camelCase
 * （productName / unitPrice / transactionDate）へ写して返すこと。
 * 前端はこの3键をそのまま食べる。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SlipService: 前回売値の参照（形の契約）")
class SlipServiceSalePriceReferenceTest {

    @Mock private SlipItemMapper slipItemMapper;

    @InjectMocks private SlipService slipService;

    @Test
    @DisplayName("snake_case の行を camelCase の3键へ写す")
    void mapsRowsToCamelCase() {
        Map<String, Object> row = new HashMap<>();
        row.put("product_name", "銅線");
        row.put("unit_price", new BigDecimal("1180"));
        row.put("transaction_date", Timestamp.valueOf(LocalDateTime.of(2026, 8, 30, 14, 5)));
        when(slipItemMapper.findSalePriceReferences()).thenReturn(List.of(row));

        List<Map<String, Object>> out = slipService.getSalePriceReferences();

        assertThat(out).hasSize(1);
        assertThat(out.get(0))
                .containsEntry("productName", "銅線")
                .containsEntry("unitPrice", new BigDecimal("1180"))
                .containsKey("transactionDate");
        assertThat(out.get(0))
                .as("snake_case の键をそのまま漏らさない")
                .doesNotContainKeys("product_name", "unit_price", "transaction_date");
    }

    @Test
    @DisplayName("0 件なら空配列（null や 500 にしない）")
    void emptyIsEmptyList() {
        when(slipItemMapper.findSalePriceReferences()).thenReturn(List.of());
        assertThat(slipService.getSalePriceReferences()).isEmpty();
    }

    @Test
    void inclusiveModernPreviousPriceIsReturnedAsExclusiveHint() {
        Map<String,Object> row = new HashMap<>();
        row.put("product_name", "テスト品"); row.put("unit_price", new BigDecimal("550"));
        row.put("price_tax_mode", "INCL"); row.put("tax_rate", new BigDecimal("10"));
        when(slipItemMapper.findSalePriceReferences()).thenReturn(List.of(row));
        assertThat((BigDecimal) slipService.getSalePriceReferences().get(0).get("unitPrice")).isEqualByComparingTo("500");
        row.put("tax_rate", null);
        assertThat((BigDecimal) slipService.getSalePriceReferences().get(0).get("unitPrice")).isEqualByComparingTo("550");
    }

}
