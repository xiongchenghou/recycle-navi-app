package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.MetalTrendMapper;
import com.scrapmetalrecycling.util.MetalTrend;
import com.scrapmetalrecycling.util.MetalTrend.Payload;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * お客様に見せる「相場のうごき」頁の材料集め。
 * ログインなしの口の後ろに居るので、守るのは「どの系統を読むか」と「連打されても DB へ行かないこと」。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("MetalTrendService 客向けの相場頁の材料")
class MetalTrendServiceTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 11, 19);
    private static final String JX = "JX金属";
    private static final String LME = "metals-api(LME)";

    @Mock
    private MetalTrendMapper mapper;

    private MetalTrendService service;

    private static Map<String, Object> point(String date, String price) {
        Map<String, Object> m = new HashMap<>();
        m.put("price_date", LocalDate.parse(date));
        m.put("domestic_price", new BigDecimal(price));
        return m;
    }

    private static Map<String, Object> product(long id, String name, String category, String price) {
        Map<String, Object> m = new HashMap<>();
        m.put("id", id);
        m.put("name", name);
        m.put("category", category);
        m.put("unit", "kg");
        m.put("unit_price", new BigDecimal(price));
        m.put("website_display_mode", "reference");
        return m;
    }

    @BeforeEach
    void setUp() {
        service = new MetalTrendService(mapper);
        when(mapper.series(eq("COPPER"), eq(JX), any(), any()))
                .thenReturn(List.of(point("2026-11-17", "2010"), point("2026-11-18", "2020")));
        when(mapper.series(eq("COPPER"), eq(LME), any(), any()))
                .thenReturn(List.of(point("2026-11-18", "1800"), point("2026-11-19", "1810")));
        when(mapper.series(eq("ALUMINUM"), eq(LME), any(), any()))
                .thenReturn(List.of(point("2026-11-18", "400"), point("2026-11-19", "410")));
        when(mapper.series(eq("NICKEL"), eq(LME), any(), any()))
                .thenReturn(List.of(point("2026-11-19", "2400")));
        when(mapper.publicProducts()).thenReturn(List.of(product(1, "ピカ線", "銅類", "1700")));
        Map<String, Object> change = new HashMap<>();
        change.put("product_id", 1L);
        change.put("old_price", new BigDecimal("1760"));
        change.put("new_price", new BigDecimal("1700"));
        change.put("created_at", LocalDateTime.of(2026, 11, 17, 9, 30));
        when(mapper.priceChanges(any())).thenReturn(List.of(change));
    }

    @Test
    @DisplayName("🔴 銅は自社建値（JX 金属）・アルミとニッケルは LME 換算で、系統を混ぜない")
    void readsEachMetalFromItsOwnSource() {
        Payload p = service.current(0L, TODAY);

        assertThat(p.metals().keySet()).containsExactly("COPPER", "ALUMINUM", "NICKEL");
        // 建値は改定日（11-17・11-18）にしか行が無い。最後の値が今日まで続く点が 1 つ足される
        assertThat(p.metals().get("COPPER")).extracting(MetalTrend.Point::d)
                .containsExactly("2026-11-17", "2026-11-18", "2026-11-19");
        assertThat(p.metals().get("COPPER").get(2).v()).isEqualByComparingTo("2020");
        assertThat(p.metals().get("ALUMINUM").get(1).v()).isEqualByComparingTo("410");
        assertThat(p.metals().get("NICKEL")).hasSize(1);
        assertThat(p.asOf()).isEqualTo("2026-11-19");
    }

    @Test
    @DisplayName("🔴 更新日は実際に取れた行の日付（建値を今日まで延ばした点では決めない）")
    void asOfIgnoresHeldPoints() {
        when(mapper.series(eq("ALUMINUM"), eq(LME), any(), any())).thenReturn(List.of(point("2026-11-16", "400")));
        when(mapper.series(eq("NICKEL"), eq(LME), any(), any())).thenReturn(List.of());

        Payload p = service.current(0L, TODAY);

        assertThat(p.metals().get("COPPER")).extracting(MetalTrend.Point::d).last().isEqualTo("2026-11-19");
        assertThat(p.asOf()).isEqualTo("2026-11-18");
    }

    @Test
    @DisplayName("🔴 建値を延ばすのは、どれかの相場が実際に取れた最後の日まで（取得が止まっているのに「今日」と言わない）")
    void quoteIsHeldOnlyWhileFeedsAreAlive() {
        // 建値の最後の改定は 11-10。毎日の相場（LME 換算）は 11-16 を最後に取れていない
        when(mapper.series(eq("COPPER"), eq(JX), any(), any()))
                .thenReturn(List.of(point("2026-11-05", "2000"), point("2026-11-10", "2010")));
        when(mapper.series(eq("COPPER"), eq(LME), any(), any())).thenReturn(List.of(point("2026-11-16", "1800")));
        when(mapper.series(eq("ALUMINUM"), eq(LME), any(), any())).thenReturn(List.of(point("2026-11-16", "400")));
        when(mapper.series(eq("NICKEL"), eq(LME), any(), any())).thenReturn(List.of(point("2026-11-15", "2400")));

        Payload p = service.current(0L, TODAY);

        // 11-16 までは「建値は変わっていない」と言える。11-17 以降は系統が何も取れていないので言わない
        assertThat(p.metals().get("COPPER")).extracting(MetalTrend.Point::d)
                .containsExactly("2026-11-05", "2026-11-09", "2026-11-10", "2026-11-16");
        assertThat(p.asOf()).isEqualTo("2026-11-16");
    }

    @Test
    @DisplayName("自社建値が足りず LME 換算で代えたときは、今日まで延ばさない（毎日の値なので）")
    void fallbackSeriesIsNotHeld() {
        when(mapper.series(eq("COPPER"), eq(JX), any(), any())).thenReturn(List.of(point("2026-11-10", "2010")));
        when(mapper.series(eq("COPPER"), eq(LME), any(), any()))
                .thenReturn(List.of(point("2026-11-14", "1800"), point("2026-11-17", "1810")));

        Payload p = service.current(0L, TODAY);

        assertThat(p.metals().get("COPPER")).extracting(MetalTrend.Point::d)
                .containsExactly("2026-11-14", "2026-11-17");
    }

    @Test
    @DisplayName("線は今日から 400 日ぶん・改定の履歴は 30 日前の 0 時から読む")
    void readsTheRightWindow() {
        service.current(0L, TODAY);

        verify(mapper).series("COPPER", JX, TODAY.minusDays(400), TODAY);
        verify(mapper).priceChanges(LocalDate.of(2026, 10, 20).atStartOfDay());
    }

    @Test
    @DisplayName("品目は組へ入り、前回よりの差額が載る")
    void buildsGroups() {
        Payload p = service.current(0L, TODAY);

        MetalTrend.Item pika = p.groups().get(0).products().get(0);
        assertThat(pika.name()).isEqualTo("ピカ線");
        assertThat(pika.price()).isEqualByComparingTo("1700");
        assertThat(pika.changeDiff()).isEqualByComparingTo("-60");
        assertThat(pika.changeDate()).isEqualTo("2026-11-17");
    }

    @Test
    @DisplayName("🔴 5 分のあいだは何回呼ばれても DB へ行くのは 1 回（匿名の連打で DB を叩かせない）")
    void cachesForFiveMinutes() {
        Payload first = service.current(0L, TODAY);
        Payload again = service.current(MetalTrendService.TTL_MILLIS - 1, TODAY);

        assertThat(again).isSameAs(first);
        verify(mapper, times(1)).publicProducts();
    }

    @Test
    @DisplayName("5 分を過ぎたら読み直す")
    void reloadsAfterTtl() {
        service.current(0L, TODAY);
        service.current(MetalTrendService.TTL_MILLIS, TODAY);

        verify(mapper, times(2)).publicProducts();
    }

    @Test
    @DisplayName("読めなかったら前の応答を返し、失敗も 5 分覚える（落ちた DB を叩き続けない）")
    void keepsLastGoodOnFailure() {
        Payload first = service.current(0L, TODAY);
        when(mapper.publicProducts()).thenThrow(new IllegalStateException("db down"));

        Payload afterFailure = service.current(MetalTrendService.TTL_MILLIS, TODAY);
        service.current(MetalTrendService.TTL_MILLIS + 1, TODAY);

        assertThat(afterFailure).isSameAs(first);
        verify(mapper, times(2)).publicProducts();
    }

    @Test
    @DisplayName("最初から読めなければ空の応答（客の前で 500 を出さない）")
    void emptyWhenNothingWasEverLoaded() {
        when(mapper.series(any(), any(), any(), any())).thenThrow(new IllegalStateException("db down"));

        Payload p = service.current(0L, TODAY);

        assertThat(p.asOf()).isNull();
        assertThat(p.metals()).isEmpty();
        assertThat(p.groups()).isEmpty();
    }
}
