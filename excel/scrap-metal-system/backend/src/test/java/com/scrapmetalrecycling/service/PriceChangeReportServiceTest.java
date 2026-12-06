package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.PriceHistory;
import com.scrapmetalrecycling.mapper.PriceHistoryMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

@DisplayName("改価リスト: 何を「今日直した」とみなすか")
class PriceChangeReportServiceTest {

    private JdbcTemplate jdbc;
    private PriceHistoryMapper priceHistoryMapper;
    private PriceChangeReportService service;

    private static final LocalDate DATE = LocalDate.of(2026, 8, 31);
    private static final LocalDateTime PRINTED = LocalDateTime.of(2026, 8, 31, 14, 5);

    @BeforeEach
    void setUp() {
        jdbc = Mockito.mock(JdbcTemplate.class);
        priceHistoryMapper = Mockito.mock(PriceHistoryMapper.class);
        service = new PriceChangeReportService(jdbc, priceHistoryMapper);
    }

    private static Map<String, Object> product(long id, String name, String unit, String price) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("id", id);
        row.put("name", name);
        row.put("unit", unit);
        row.put("unit_price", new BigDecimal(price));
        return row;
    }

    private static PriceHistory change(long productId, String oldPrice, String newPrice) {
        return PriceHistory.builder().productId(productId)
                .oldPrice(new BigDecimal(oldPrice)).newPrice(new BigDecimal(newPrice)).build();
    }

    @SafeVarargs
    private void givenProducts(Map<String, Object>... rows) {
        when(jdbc.queryForList(anyString(), any(Object[].class))).thenReturn(List.of(rows));
    }

    private void givenChanges(PriceHistory... changes) {
        when(priceHistoryMapper.findChangesBetween(any(), any())).thenReturn(List.of(changes));
    }

    @Test
    @DisplayName("今日直した品目だけが載る（設定は要らない — 直した物がそのまま出る）")
    void listsTodaysChangesWithoutAnyConfiguration() {
        givenChanges(change(1, "43", "48"));
        givenProducts(product(1, "鉄くず", "kg", "48"));

        PriceChangeReportService.Report report = service.collect(DATE, PRINTED);

        assertThat(report.lines()).hasSize(1);
        assertThat(report.lines().getFirst().name()).isEqualTo("鉄くず");
        assertThat(report.lines().getFirst().oldPrice()).isEqualByComparingTo("43");
        assertThat(report.lines().getFirst().newPrice()).isEqualByComparingTo("48");
    }

    @Test
    @DisplayName("「今日」の窓は JST の日界そのまま [当日0:00, 翌日0:00)（書き込み側が JST を明示するため換算しない）")
    void windowIsPlainJstDay() {
        givenChanges();

        service.collect(DATE, PRINTED);

        Mockito.verify(priceHistoryMapper).findChangesBetween(
                LocalDateTime.of(2026, 8, 31, 0, 0), LocalDateTime.of(2026, 9, 1, 0, 0));
    }

    @Test
    @DisplayName("同じ品目を一日に何度直しても1行に畳む（その日最初の値段 → 今の値段。途中の値は看板に書かない）")
    void multipleChangesOfSameProductCollapse() {
        givenChanges(change(1, "43", "48"), change(1, "48", "52"));
        givenProducts(product(1, "鉄くず", "kg", "52"));

        PriceChangeReportService.Report report = service.collect(DATE, PRINTED);

        assertThat(report.lines()).hasSize(1);
        assertThat(report.lines().getFirst().oldPrice()).isEqualByComparingTo("43");
        assertThat(report.lines().getFirst().newPrice()).isEqualByComparingTo("52");
    }

    @Test
    @DisplayName("直して元へ戻した品目は載せない（看板を触る必要が無い）")
    void revertedChangeIsNotListed() {
        givenChanges(change(1, "48", "55"), change(1, "55", "48"));
        givenProducts(product(1, "鉄くず", "kg", "48"));

        assertThat(service.collect(DATE, PRINTED).lines()).isEmpty();
    }

    @Test
    @DisplayName("値段を直していない日は 0 件（画面はこれでボタンを出さない）")
    void noChangesMeansEmpty() {
        givenChanges();

        PriceChangeReportService.Report report = service.collect(DATE, PRINTED);

        assertThat(report.lines()).isEmpty();
        // 変更が無い日は products を引きに行かない（無駄な全件走査をしない）
        Mockito.verify(jdbc, Mockito.never()).queryForList(anyString(), any(Object[].class));
    }

    @Test
    @DisplayName("0 件のときは PDF を作らず 404 で止める（空の紙は故障と区別が付かない）")
    void generateRefusesToPrintAnEmptySheet() {
        givenChanges();

        assertThatThrownBy(() -> service.generate())
                .isInstanceOf(ResourceNotFoundException.class)
                .hasMessageContaining("本日の価格変更はありません");
    }

    @Test
    @DisplayName("単位が空の品目は kg として出す")
    void blankUnitFallsBackToKg() {
        givenChanges(change(1, "43", "48"), change(2, "90", "100"));
        givenProducts(product(1, "鉄くず", null, "48"), product(2, "タイヤ", "本", "100"));

        PriceChangeReportService.Report report = service.collect(DATE, PRINTED);

        assertThat(report.lines().get(0).unit()).isEqualTo("kg");
        assertThat(report.lines().get(1).unit()).isEqualTo("本");
    }

    @Test
    @DisplayName("窓の前提守衛: price_history の書き込み全箇所が createdAt を明示している（DB DEFAULT はサーバ時区依存で割れる）")
    void everyPriceHistoryWriteSetsCreatedAtExplicitly() throws Exception {
        java.nio.file.Path source = java.nio.file.Path.of(
                "src/main/java/com/scrapmetalrecycling/service/ProductService.java");
        String code = java.nio.file.Files.readString(source);
        long builders = code.split("PriceHistory\\.builder\\(\\)", -1).length - 1;
        long createdAt = code.split("\\.createdAt\\(", -1).length - 1;
        assertThat(builders).as("PriceHistory.builder() が1箇所も無いなら守衛の前提が崩れている").isPositive();
        assertThat(createdAt)
                .as("PriceHistory を書く全箇所が .createdAt(LocalDateTime.now()) を持つこと — "
                        + "1箇所でも DB DEFAULT に任せると、その行だけ本番(UTC)とローカル(JST)で "
                        + "9時間ずれ、改価リストの窓から静かに漏れる")
                .isGreaterThanOrEqualTo(builders);
    }

    @Test
    @DisplayName("PDF 冒烟: 正しい PDF バイトが出る")
    void buildPdfSmoke() {
        byte[] pdf = service.buildPdf(new PriceChangeReportService.Report(DATE, PRINTED, List.of(
                new PriceChangeReportService.ChangeLine(1, "鉄くず", "kg",
                        new BigDecimal("43"), new BigDecimal("48")),
                new PriceChangeReportService.ChangeLine(2, "銅", "kg",
                        new BigDecimal("1000"), new BigDecimal("1100")))));

        assertThat(pdf).isNotEmpty();
        assertThat(new String(pdf, 0, 5, java.nio.charset.StandardCharsets.US_ASCII)).isEqualTo("%PDF-");
        // 大王裁定 2026-09-15（64-0）: この会社が出す紙に地色を置かない。
        PdfInkProbe.keep(pdf, "price-change-report.pdf");
        PdfInkProbe.assertNoInkedFill(pdf, "改価リスト");
        // 裁定 68-5: 見出し行と本体の列の境目が揃う（この紙は表が 1 つなのでその 2 群を見る）。
        PdfInkProbe.assertLowerTableAlignsWithUpper(pdf, "改価リスト");
    }
}
