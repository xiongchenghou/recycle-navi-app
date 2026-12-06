package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CompetitorPriceDTO;
import com.scrapmetalrecycling.mapper.CompetitorPriceMapper;
import com.scrapmetalrecycling.mapper.CompetitorProductMappingMapper;
import com.scrapmetalrecycling.mapper.PriceAlertMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

/**
 * 定時取得の入口（{@code scheduledFetchDaily()}）が日報を呼ぶタイミング（Task 7 Step 5）。
 *
 * <p>brief の指示は「取得成功後にだけ組み立てて送る。失敗時は送らない」——
 * ここを間違えると、3社のどれかが失敗して行データが半端なまま
 * 「今日は差が無い」という<b>誤った安心</b>を届けることになる。
 * {@link CompetitorPriceScraperService#fetchAll()} は実サイトへ HTTP で取りに行くため、
 * 本物は呼ばず {@link Mockito#spy} で差し替えて分岐だけを見る。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("競合価格: 定時取得が日報を呼ぶタイミング")
class CompetitorPriceScraperServiceScheduledFetchTest {

    @Mock
    private CompetitorPriceMapper competitorPriceMapper;
    @Mock
    private ProductMapper productMapper;
    @Mock
    private PriceAlertMapper alertMapper;
    @Mock
    private CompetitorProductMappingMapper competitorProductMappingMapper;
    @Mock
    private CompetitorDailyReportService competitorDailyReportService;

    private CompetitorPriceScraperService spyService() {
        CompetitorPriceScraperService real = new CompetitorPriceScraperService(
                competitorPriceMapper, productMapper, alertMapper,
                competitorProductMappingMapper, competitorDailyReportService, CompetitorSettingTestSupport.allOn());
        return Mockito.spy(real);
    }

    /** 「1 件は取れた」を表す最小の DTO。中身は完全性の判定に使われない */
    private CompetitorPriceDTO row(String code) {
        return CompetitorPriceDTO.builder().competitorCode(code).productName("鉄くず").build();
    }

    /** 3 社すべてが 1 件以上返した取得便 */
    private Map<String, List<CompetitorPriceDTO>> allThreeFetched() {
        Map<String, List<CompetitorPriceDTO>> fetched = new LinkedHashMap<>();
        for (String code : CompetitorPriceScraperService.REQUIRED_COMPETITORS) {
            fetched.put(code, List.of(row(code)));
        }
        return fetched;
    }

    @Test
    @DisplayName("取得が失敗したら日報は呼ばない（半端なデータで「異常なし」と誤読させない）")
    void does_not_send_report_when_fetch_fails() {
        CompetitorPriceScraperService spy = spyService();
        doThrow(new RuntimeException("スクレイプ失敗")).when(spy).fetchAll();

        spy.scheduledFetchDaily();

        verify(competitorDailyReportService, never())
                .sendDailyReport(any(), any(), any());
    }

    @Test
    @DisplayName("3社とも取れたら日報を呼ぶ（候補が0件でも sendDailyReport 側が「送らない」を判断する）")
    void sends_report_when_fetch_succeeds() {
        CompetitorPriceScraperService spy = spyService();
        doReturn(allThreeFetched()).when(spy).fetchAll();
        // collectDailyReportGaps() が触るクエリ。空で返す＝候補0件のケース。
        doReturn(List.of()).when(competitorProductMappingMapper).selectList(null);
        doReturn(List.of()).when(productMapper).selectList(null);
        doReturn(List.of()).when(competitorPriceMapper).findLatestAll();

        spy.scheduledFetchDaily();

        verify(competitorDailyReportService, times(1))
                .sendDailyReport(any(), any(), any());
    }

    // ========================================================================
    // I1: セレクタが外れて 0 件になった社があるまま日報を出さない
    // ========================================================================

    /**
     * <b>この修正の前は素通りしていた形。</b> {@code fetchSunbeam()} はセレクタが外れても
     * {@code warnIfEmpty} で {@code log.warn} するだけで例外を投げないので、
     * {@code fetchAll()} は<b>正常に</b>空リストを返す。すると try/catch は発火せず日報が走り、
     * {@code findLatestAll()} は日付の下限を持たないため<b>先週のサンビームの行</b>が
     * 今日の候補として比較され、確信ありげな報が届く。
     */
    @Test
    @DisplayName("1社が0件なら日報を出さない — 先週の値で「今日の判断」を作らせない")
    void does_not_send_report_when_one_competitor_returns_no_rows() {
        CompetitorPriceScraperService spy = spyService();
        Map<String, List<CompetitorPriceDTO>> fetched = allThreeFetched();
        fetched.put("SUNBEAM", List.of());        // セレクタが外れた社
        doReturn(fetched).when(spy).fetchAll();

        spy.scheduledFetchDaily();

        verify(competitorDailyReportService, never())
                .sendDailyReport(any(), any(), any());
    }

    @Test
    @DisplayName("そもそも鍵が無い社があっても日報を出さない（空リストと同じ扱い）")
    void does_not_send_report_when_a_competitor_key_is_missing() {
        CompetitorPriceScraperService spy = spyService();
        Map<String, List<CompetitorPriceDTO>> fetched = allThreeFetched();
        fetched.remove("OHATA");
        doReturn(fetched).when(spy).fetchAll();

        spy.scheduledFetchDaily();

        verify(competitorDailyReportService, never())
                .sendDailyReport(any(), any(), any());
    }

    @Test
    @DisplayName("完全性の判定そのもの: 0件・鍵なし・null の社を並べて返す")
    void completeness_check_names_every_silent_competitor() {
        assertThat(CompetitorPriceScraperService.competitorsWithoutRows(allThreeFetched()))
                .isEmpty();

        Map<String, List<CompetitorPriceDTO>> partial = new LinkedHashMap<>();
        partial.put("SHINEI", List.of(row("SHINEI")));
        partial.put("SUNBEAM", List.of());
        partial.put("OHATA", null);
        assertThat(CompetitorPriceScraperService.competitorsWithoutRows(partial))
                .containsExactly("SUNBEAM", "OHATA");

        assertThat(CompetitorPriceScraperService.competitorsWithoutRows(Map.of()))
                .containsExactlyElementsOf(CompetitorPriceScraperService.REQUIRED_COMPETITORS);
        assertThat(CompetitorPriceScraperService.competitorsWithoutRows(null))
                .containsExactlyElementsOf(CompetitorPriceScraperService.REQUIRED_COMPETITORS);
    }
}
