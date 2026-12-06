package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.MarketPrice;
import com.scrapmetalrecycling.entity.PriceAlert;
import com.scrapmetalrecycling.entity.PriceAlertConfig;
import com.scrapmetalrecycling.mapper.MarketPriceMapper;
import com.scrapmetalrecycling.mapper.PriceAlertConfigMapper;
import com.scrapmetalrecycling.mapper.PriceAlertMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 銅価スクレイパーの価格変動アラート（記録）テスト
 *
 * 対象: しきい値を超えた値動きを PriceAlert に記録すること。
 * 通知はしない —— 「【価格変動アラート】」の毎日のメールは大王 2026-10-31 に
 * 周报＋大変動の快报（MetalMarketReportService）へ置き換えた。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("CopperPriceScraperService 価格変動アラート（記録だけ・通知は金属周报／快报へ）")
class CopperPriceScraperServiceTest {

    @Mock
    private MarketPriceMapper marketPriceMapper;

    @Mock
    private MarketPriceService marketPriceService;

    @Mock
    private PriceAlertConfigMapper alertConfigMapper;

    @Mock
    private PriceAlertMapper alertMapper;

    @InjectMocks
    private CopperPriceScraperService scraperService;

    @BeforeEach
    void assignGeneratedAlertId() {
        lenient().when(alertMapper.insert(any(PriceAlert.class))).thenAnswer(invocation -> {
            invocation.<PriceAlert>getArgument(0).setId(91L);
            return 1;
        });
    }

    /** 同じ出どころ（JX金属）の前回値。アラートの比較相手はこれ */
    private void stubLatestPrice(String price) {
        when(marketPriceMapper.findLatestByTypeAndSource("COPPER", "JX金属")).thenReturn(
                MarketPrice.builder().metalType("COPPER").source("JX金属")
                        .domesticPrice(new BigDecimal(price)).build());
    }

    private void stubConfig(String thresholdType, String thresholdValue) {
        when(alertConfigMapper.selectOne(any())).thenReturn(
                PriceAlertConfig.builder()
                        .metalType("COPPER")
                        .thresholdType(thresholdType)
                        .thresholdValue(new BigDecimal(thresholdValue))
                        .isEnabled(true)
                        .build());
    }

    @Nested
    @DisplayName("アラートは記録だけ（通知しない）")
    class RecordOnlyTests {

        @Test
        @DisplayName("閾値超えの変動: PriceAlert を保存する")
        void testAlertInsert() {
            stubLatestPrice("1400");
            stubConfig("PERCENT", "5"); // 1400→1500 = +7.14% >= 5%

            scraperService.checkPriceChangeAlert("COPPER", "JX金属", new BigDecimal("1500"));

            ArgumentCaptor<PriceAlert> alertCaptor = ArgumentCaptor.forClass(PriceAlert.class);
            verify(alertMapper, times(1)).insert(alertCaptor.capture());
            assertThat(alertCaptor.getValue().getOldPrice()).isEqualByComparingTo("1400");
            assertThat(alertCaptor.getValue().getNewPrice()).isEqualByComparingTo("1500");
            assertThat(alertCaptor.getValue().getChangePercent()).isEqualByComparingTo("7.14");
        }

        @Test
        @DisplayName("通知の口を持たない（¥10 動くたびの毎日のメールを戻さない・大王 2026-10-31）")
        void testHasNoNotificationDependency() {
            for (java.lang.reflect.Field f : CopperPriceScraperService.class.getDeclaredFields()) {
                assertThat(f.getType()).as("フィールド %s", f.getName()).isNotEqualTo(NotificationService.class);
            }
        }

        @Test
        @DisplayName("閾値未満の変動: アラートを記録しない")
        void testBelowThresholdNoAlert() {
            stubLatestPrice("1400");
            stubConfig("PERCENT", "5"); // 1400→1410 = +0.71% < 5%

            scraperService.checkPriceChangeAlert("COPPER", "JX金属", new BigDecimal("1410"));

            verify(alertMapper, never()).insert(any(PriceAlert.class));
        }

        @Test
        @DisplayName("アラート設定が無効/未設定なら何もしない")
        void testNoConfigNoAlert() {
            stubLatestPrice("1400");
            when(alertConfigMapper.selectOne(any())).thenReturn(null);

            scraperService.checkPriceChangeAlert("COPPER", "JX金属", new BigDecimal("1500"));

            verify(alertMapper, never()).insert(any(PriceAlert.class));
        }
    }

    /**
     * market_prices には同じ metal_type に 2 つの口径が同居している —
     * 自社建値（JX金属・手入力）と市場参考価格（metals-api(LME)）。
     *
     * <p>出どころを見ずに「最新1行」を前回値にしていたため、
     * <b>互いを自分の前回値と誤認して取得のたびに対で警報を吐いていた</b>
     * （本番実測: ¥2,280 ⇄ ¥2,068.6 が往復。1 日 2 回走るので毎日 2 対）。
     * 前端は同日往復を畳んで画面に出さないようにしたが、それは止血。
     * ここが守るのは「そもそも出ないこと」。</p>
     */
    @Nested
    @DisplayName("出どころごとの系列")
    class SourceScopedTests {

        @Test
        @DisplayName("比較相手は同じ出どころの前回値だけ（他系列の値と突き合わせない）")
        void testComparesWithinSameSource() {
            stubConfig("PERCENT", "5");
            // 市場参考の前回値だけを用意する（自社建値 2280 は別系列なので触られないはず）
            when(marketPriceMapper.findLatestByTypeAndSource("COPPER", "metals-api(LME)")).thenReturn(
                    MarketPrice.builder().metalType("COPPER").source("metals-api(LME)")
                            .domesticPrice(new BigDecimal("2068.6")).build());

            // 市場参考が 2068.6 → 2070.0 に動いた（+0.07%、しきい値未満）
            scraperService.checkPriceChangeAlert("COPPER", "metals-api(LME)", new BigDecimal("2070.0"));

            // 自社建値 2280 と突き合わせていれば -9.2% で警報が出てしまう
            verify(alertMapper, never()).insert(any(PriceAlert.class));
            // 他系列は覗きにも行かない
            verify(marketPriceMapper, never()).findLatestByTypeAndSource("COPPER", "JX金属");
            verify(marketPriceMapper, never()).findLatestByType(anyString());
        }

        @Test
        @DisplayName("アラートには出どころを記録する（画面がどちらの話か言えるように）")
        void testAlertCarriesSource() {
            stubConfig("PERCENT", "5");
            when(marketPriceMapper.findLatestByTypeAndSource("COPPER", "metals-api(LME)")).thenReturn(
                    MarketPrice.builder().metalType("COPPER").source("metals-api(LME)")
                            .domesticPrice(new BigDecimal("2000")).build());

            scraperService.checkPriceChangeAlert("COPPER", "metals-api(LME)", new BigDecimal("2200"));

            ArgumentCaptor<PriceAlert> captor = ArgumentCaptor.forClass(PriceAlert.class);
            verify(alertMapper).insert(captor.capture());
            assertThat(captor.getValue().getSourceName()).isEqualTo("metals-api(LME)");
            assertThat(captor.getValue().getOldPrice()).isEqualByComparingTo("2000");
        }

        @Test
        @DisplayName("同日・同系列・同値動きの再実行はアラートを重複させない")
        void testExactDuplicateIsSuppressed() {
            stubConfig("AMOUNT", "10");
            when(marketPriceMapper.findLatestByTypeAndSource("COPPER", "JX金属")).thenReturn(
                    MarketPrice.builder().metalType("COPPER").source("JX金属")
                            .domesticPrice(new BigDecimal("2200")).build());
            when(alertMapper.countMatching(any(), eq("COPPER"), eq("JX金属"),
                    isNull(), eq(new BigDecimal("2200")), eq(new BigDecimal("2250"))))
                    .thenReturn(1);

            scraperService.checkPriceChangeAlert("COPPER", "JX金属", new BigDecimal("2250"));

            verify(alertMapper).lockSignature(
                    java.time.LocalDate.now() + "|COPPER|JX金属||2200|2250");
            verify(alertMapper, never()).insert(any(PriceAlert.class));
        }

        @Test
        @DisplayName("その出どころの記録がまだ無ければ警報を出さない（初回を変動にしない）")
        void testNoAlertOnFirstRecordOfSource() {
            when(marketPriceMapper.findLatestByTypeAndSource("COPPER", "metals-api(LME)")).thenReturn(null);

            scraperService.checkPriceChangeAlert("COPPER", "metals-api(LME)", new BigDecimal("2200"));

            verify(alertMapper, never()).insert(any(PriceAlert.class));
        }
    }
}
