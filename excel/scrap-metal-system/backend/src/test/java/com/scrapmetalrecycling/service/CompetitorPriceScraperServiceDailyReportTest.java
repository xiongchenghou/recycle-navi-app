package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CompetitorPrice;
import com.scrapmetalrecycling.entity.CompetitorProductMapping;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.mapper.CompetitorPriceMapper;
import com.scrapmetalrecycling.mapper.CompetitorProductMappingMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * 日報向けの Gap 組み立て（Task 7 Step 5 の配線）。
 *
 * <p>{@link CompetitorComparabilityGate}（Task 4）と {@link CompetitorPriceComparison}（Task 5）は
 * それぞれ既に単体で守られている。ここで守るのは<b>その2つをどう繋いだか</b> ——
 * 対照の確認状態（{@code competitor_product_mappings.confirmation_status}）を
 * {@code competitor_prices} の行と突き合わせてゲートへ渡し、通った行だけを
 * 基準（県内最高値）比較に回し、さらに ±8% を超えた行だけを残す配線
 * （{@link CompetitorPriceScraperService#collectDailyReportGaps()}）。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("競合価格: 日報向け Gap の組み立て")
class CompetitorPriceScraperServiceDailyReportTest {

    @Mock
    private CompetitorPriceMapper competitorPriceMapper;
    @Mock
    private ProductMapper productMapper;
    @Mock
    private CompetitorProductMappingMapper competitorProductMappingMapper;

    private CompetitorPriceScraperService newService() {
        // alertMapper と competitorDailyReportService は collectDailyReportGaps() が
        // 一切触らないので null のままでよい（CompetitorScrapeExtractionTest と同じ流儀）。
        return new CompetitorPriceScraperService(
                competitorPriceMapper, productMapper, null,
                competitorProductMappingMapper, null, CompetitorSettingTestSupport.allOn());
    }

    private Product product(long id, String name, String unitPrice, String unit) {
        return Product.builder().id(id).name(name)
                .unitPrice(new BigDecimal(unitPrice)).unit(unit).build();
    }

    private CompetitorPrice price(String code, String rawName, String normalizedPrice, String unit) {
        return CompetitorPrice.builder()
                .competitorCode(code)
                .productName(rawName)
                .price(new BigDecimal(normalizedPrice))
                .normalizedPrice(new BigDecimal(normalizedPrice))
                .prefecture("神奈川県")
                .taxBasis("INCLUSIVE")
                .priceForm("EXACT")
                .sourceUpdatedAt(LocalDate.now())
                .unit(unit)
                .build();
    }

    private CompetitorProductMapping mapping(String code, String rawName, Long ourProductId, String status) {
        return CompetitorProductMapping.builder()
                .competitorCode(code)
                .competitorProductName(rawName)
                .ourProductId(ourProductId)
                .confirmationStatus(status)
                .build();
    }

    @Test
    @DisplayName("確認済み対照・全ゲート通過・8%超なら見直し候補に載る")
    void confirmed_and_exceeding_threshold_becomes_a_gap() {
        CompetitorPriceScraperService service = newService();
        when(productMapper.selectList(null)).thenReturn(
                List.of(product(7L, "銅A", "1810", "kg")));
        when(competitorProductMappingMapper.selectList(null)).thenReturn(
                List.of(mapping("SHINEI", "1号銅", 7L, "CONFIRMED")));
        when(competitorPriceMapper.findLatestAll()).thenReturn(
                List.of(price("SHINEI", "1号銅", "2050", "kg")));

        List<CompetitorPriceComparison.Gap> gaps = service.collectDailyReportGaps();

        assertThat(gaps).hasSize(1);
        assertThat(gaps.get(0).ourProductId()).isEqualTo(7L);
        assertThat(gaps.get(0).direction()).isEqualTo("WE_ARE_LOWER");
    }

    @Test
    @DisplayName("「比較しない」社の行は、確認済み・8%超でも日報の候補に載らない（大王 2026-12-03）")
    void disabled_competitor_is_excluded_from_daily_report() {
        CompetitorPriceScraperService service = new CompetitorPriceScraperService(
                competitorPriceMapper, productMapper, null,
                competitorProductMappingMapper, null, CompetitorSettingTestSupport.only("SHINEI"));
        when(productMapper.selectList(null)).thenReturn(
                List.of(product(7L, "銅A", "1810", "kg")));
        when(competitorProductMappingMapper.selectList(null)).thenReturn(
                List.of(mapping("SUNBEAM", "1号銅", 7L, "CONFIRMED")));
        when(competitorPriceMapper.findLatestAll()).thenReturn(
                List.of(price("SUNBEAM", "1号銅", "2050", "kg")));

        assertThat(service.collectDailyReportGaps()).isEmpty();
    }

    @Test
    @DisplayName("未確認の対照はゲートの MAPPING で落ち、候補に載らない")
    void unconfirmed_mapping_is_excluded() {
        CompetitorPriceScraperService service = newService();
        when(productMapper.selectList(null)).thenReturn(
                List.of(product(7L, "銅A", "1810", "kg")));
        when(competitorProductMappingMapper.selectList(null)).thenReturn(
                List.of(mapping("SHINEI", "1号銅", 7L, "UNCONFIRMED")));
        when(competitorPriceMapper.findLatestAll()).thenReturn(
                List.of(price("SHINEI", "1号銅", "2050", "kg")));

        assertThat(service.collectDailyReportGaps()).isEmpty();
    }

    @Test
    @DisplayName("ゲートは通っても差が8%以内なら候補に載らない（しきい値フィルタ）")
    void within_threshold_is_excluded() {
        CompetitorPriceScraperService service = newService();
        when(productMapper.selectList(null)).thenReturn(
                List.of(product(7L, "銅A", "2000", "kg")));
        when(competitorProductMappingMapper.selectList(null)).thenReturn(
                List.of(mapping("SHINEI", "1号銅", 7L, "CONFIRMED")));
        when(competitorPriceMapper.findLatestAll()).thenReturn(
                List.of(price("SHINEI", "1号銅", "2080", "kg"))); // 差 4%

        assertThat(service.collectDailyReportGaps()).isEmpty();
    }

    @Test
    @DisplayName("対照表に無い競合行は自社品目へ紐付けようがないので無視する")
    void unmapped_price_row_is_ignored() {
        CompetitorPriceScraperService service = newService();
        when(productMapper.selectList(null)).thenReturn(List.of());
        when(competitorProductMappingMapper.selectList(null)).thenReturn(List.of());
        when(competitorPriceMapper.findLatestAll()).thenReturn(
                List.of(price("SHINEI", "謎の品目", "2050", "kg")));

        assertThat(service.collectDailyReportGaps()).isEmpty();
    }
}
