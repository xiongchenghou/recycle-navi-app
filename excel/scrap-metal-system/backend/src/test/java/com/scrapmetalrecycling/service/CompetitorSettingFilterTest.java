package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CompetitorPriceDTO;
import com.scrapmetalrecycling.entity.CompetitorPrice;
import com.scrapmetalrecycling.entity.CompetitorSetting;
import com.scrapmetalrecycling.mapper.CompetitorPriceMapper;
import com.scrapmetalrecycling.mapper.CompetitorProductMappingMapper;
import com.scrapmetalrecycling.mapper.CompetitorSettingMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 競合先の「比較する／しない」（大王 2026-12-03 問答卡「不抓也不显示」）。
 * オフの社は 取得しない・画面へ返さない・日報の判定に入れない。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("競合先の比較する／しない")
class CompetitorSettingFilterTest {

    @Mock private CompetitorPriceMapper competitorPriceMapper;
    @Mock private ProductMapper productMapper;
    @Mock private CompetitorProductMappingMapper competitorProductMappingMapper;
    @Mock private CompetitorDailyReportService competitorDailyReportService;
    @Mock private CompetitorSettingMapper settingMapper;

    private CompetitorPriceScraperService service(CompetitorSettingService settings) {
        return new CompetitorPriceScraperService(competitorPriceMapper, productMapper, null,
                competitorProductMappingMapper, competitorDailyReportService, settings);
    }

    private CompetitorPrice row(String code) {
        return CompetitorPrice.builder().id((long) code.hashCode()).competitorCode(code)
                .productName("銅").price(new BigDecimal("1000")).priceDate(LocalDate.now())
                .unit("kg").build();
    }

    @Test
    @DisplayName("画面へ返す最新価格からオフの社を外す（過去の行は DB に残ったまま）")
    void latest_excludes_disabled_competitors() {
        when(productMapper.selectList(null)).thenReturn(List.of());
        when(competitorProductMappingMapper.selectList(null)).thenReturn(List.of());
        when(competitorPriceMapper.findLatestAll())
                .thenReturn(List.of(row("SHINEI"), row("SUNBEAM"), row("OHATA")));

        List<CompetitorPriceDTO> rows =
                service(CompetitorSettingTestSupport.only("SHINEI")).getLatestAll();

        assertThat(rows).extracting(CompetitorPriceDTO::getCompetitorCode).containsExactly("SHINEI");
    }

    @Test
    @DisplayName("社別の最新価格も、オフの社は空で返す（DB を引かない）")
    void latest_by_competitor_returns_empty_when_disabled() {
        CompetitorPriceScraperService svc = service(CompetitorSettingTestSupport.only("SHINEI"));

        assertThat(svc.getLatestByCompetitor("SUNBEAM")).isEmpty();
        verify(competitorPriceMapper, never()).findLatestByCompetitor(any());
    }

    @Test
    @DisplayName("一括取得はオンの社だけ取りに行く")
    void fetch_all_skips_disabled() {
        CompetitorPriceScraperService spy = spy(service(CompetitorSettingTestSupport.only("SHINEI")));
        doReturn(List.of()).when(spy).fetchShinei();

        Map<String, List<CompetitorPriceDTO>> result = spy.fetchAll();

        assertThat(result).containsOnlyKeys("SHINEI");
        verify(spy, never()).fetchSunbeam();
        verify(spy, never()).fetchOhata();
    }

    @Test
    @DisplayName("オフの社が取れていなくても、オンの社が揃えば日報を出す")
    void daily_report_needs_only_enabled_competitors() {
        CompetitorPriceScraperService spy = spy(service(CompetitorSettingTestSupport.only("SHINEI")));
        CompetitorPriceDTO one = new CompetitorPriceDTO();
        doReturn(Map.of("SHINEI", List.of(one))).when(spy).fetchAll();

        spy.scheduledFetchDaily();

        verify(competitorDailyReportService).sendDailyReport(any(), any(), any());
    }

    @Test
    @DisplayName("オンの社が 0 社なら取得も日報もしない")
    void nothing_enabled_does_nothing() {
        CompetitorPriceScraperService spy = spy(service(CompetitorSettingTestSupport.only()));

        spy.scheduledFetchDaily();

        verify(spy, never()).fetchAll();
        verify(competitorDailyReportService, never()).sendDailyReport(any(), any(), any());
    }

    @Test
    @DisplayName("setEnabled: 切替・更新者・JST 時刻を書く／無いコードは 404")
    void set_enabled_writes_and_rejects_unknown() {
        CompetitorSettingService settings = new CompetitorSettingService(settingMapper);
        CompetitorSetting s = CompetitorSetting.builder().code("SUNBEAM").name("サンビーム")
                .enabled(true).sortOrder(2).build();
        when(settingMapper.selectById("SUNBEAM")).thenReturn(s);

        settings.setEnabled("SUNBEAM", false, "大王");

        ArgumentCaptor<CompetitorSetting> cap = ArgumentCaptor.forClass(CompetitorSetting.class);
        verify(settingMapper).updateById(cap.capture());
        assertThat(cap.getValue().getEnabled()).isFalse();
        assertThat(cap.getValue().getUpdatedBy()).isEqualTo("大王");
        assertThat(cap.getValue().getUpdatedAt()).isNotNull();

        assertThatThrownBy(() -> settings.setEnabled("NOPE", true, "x"))
                .isInstanceOf(ResponseStatusException.class);
    }
}
