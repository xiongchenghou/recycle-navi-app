package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.RetentionAlertLog;
import com.scrapmetalrecycling.mapper.RetentionAlertLogMapper;
import com.scrapmetalrecycling.service.RetentionService.AbsentCustomer;
import com.scrapmetalrecycling.service.RetentionService.Overview;
import com.scrapmetalrecycling.service.RetentionService.ProductGap;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 朝の価格差の知らせ（裁定 306〔仮番〕卡答 5・D 稿 ⑤）: 1 日 1 通・閾値未満は送らない・送れなければ記録しない・
 * 新栄が取れない日は 11 時まで待ってから「取れませんでした」・客は姓＋様だけで電話を載せない。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("価格差の知らせ（#経営日報・1 日 1 通）")
class RetentionAlertServiceTest {

    @Mock RetentionService retention;
    @Mock RetentionAlertLogMapper alertLogMapper;
    @Mock NotificationService notificationService;
    @InjectMocks RetentionAlertService alerts;

    /** 2026-11-21 は土曜 */
    private static final LocalDate TODAY = LocalDate.of(2026, 11, 21);
    private static final LocalTime MORNING = LocalTime.of(9, 40);
    private static final LocalTime LAST_RUN = LocalTime.of(11, 40);
    private static final String URL = "https://app.recycle-navi.co.jp/customer-follow";

    private static ProductGap gap(long id, String name, int ours, int theirs, String source, LocalDate day) {
        return new ProductGap(id, name, BigDecimal.valueOf(ours), BigDecimal.valueOf(theirs), source, day,
                BigDecimal.valueOf(theirs - ours), theirs - ours >= 20);
    }

    private static ProductGap gap(long id, int ours, int theirs) {
        return gap(id, "品目" + id, ours, theirs, "OFFICIAL", TODAY);
    }

    private static AbsentCustomer absent(long id, String name, boolean watched) {
        return new AbsentCustomer(id, name, "090-1234-" + String.format("%04d", id), watched, false,
                TODAY.minusDays(17), 8.0, 17, 2.1, 6, 5, BigDecimal.valueOf(100_000), BigDecimal.valueOf(700_000),
                List.of("ピカ銅"), List.of(), null, null);
    }

    private static Overview overview(boolean fetched, List<ProductGap> gaps, List<String> noPrice,
                                     List<AbsentCustomer> absent, int candidates) {
        return new Overview(TODAY, TODAY.minusDays(90), "SHINEI", BigDecimal.valueOf(20), fetched, gaps, noPrice,
                absent, List.of(), candidates, (int) absent.stream().filter(AbsentCustomer::watched).count());
    }

    @Test
    @DisplayName("閾値以上の品目が無い日は送らない・記録もしない")
    void belowThresholdDoesNotSend() {
        assertThat(alerts.sendIfNeeded(overview(true, List.of(gap(1, 1000, 1010)), List.of(), List.of(), 3), MORNING)).isFalse();
        verify(notificationService, never()).sendSlackReportOnly(anyString());
        verify(alertLogMapper, never()).insert(any(RetentionAlertLog.class));
    }

    @Test
    @DisplayName("今日もう送った日は送らない")
    void alreadySentToday() {
        when(alertLogMapper.selectById(TODAY)).thenReturn(RetentionAlertLog.builder().alertDate(TODAY).build());
        assertThat(alerts.sendIfNeeded(overview(true, List.of(gap(1, 1000, 1050)), List.of(), List.of(), 0), MORNING)).isFalse();
        verify(notificationService, never()).sendSlackReportOnly(anyString());
    }

    @Test
    @DisplayName("送れなかった（Webhook 未設定など）日は記録せず、次の回にもう一度見る")
    void failedSendIsNotLogged() {
        when(notificationService.sendSlackReportOnly(anyString())).thenReturn(false);
        assertThat(alerts.sendIfNeeded(overview(true, List.of(gap(1, 1000, 1050)), List.of(), List.of(), 0), MORNING)).isFalse();
        verify(alertLogMapper, never()).insert(any(RetentionAlertLog.class));
    }

    @Test
    @DisplayName("送れたら今日の行を書く")
    void sentIsLogged() {
        when(notificationService.sendSlackReportOnly(anyString())).thenReturn(true);
        assertThat(alerts.sendIfNeeded(overview(true, List.of(gap(7, 1000, 1050)), List.of(), List.of(), 0), MORNING)).isTrue();
        verify(alertLogMapper).insert(org.mockito.ArgumentMatchers.<RetentionAlertLog>argThat(l ->
                TODAY.equals(l.getAlertDate()) && "7:50".equals(l.getSummary()) && l.getSentAt() != null));
    }

    @Test
    @DisplayName("新栄が取れていない: 11 時前は待つ（送らない・記録しない）")
    void fetchMissingBeforeGiveUpWaits() {
        assertThat(alerts.sendIfNeeded(overview(false, List.of(), List.of("ピカ銅"), List.of(), 0), LocalTime.of(10, 40))).isFalse();
        verify(notificationService, never()).sendSlackReportOnly(anyString());
        verify(alertLogMapper, never()).insert(any(RetentionAlertLog.class));
    }

    @Test
    @DisplayName("新栄が取れていない: 11:40 には「取れませんでした」を送る（差が無い日と見分けるため）")
    void fetchMissingAtLastRunSendsNotice() {
        when(notificationService.sendSlackReportOnly(anyString())).thenReturn(true);
        assertThat(alerts.sendIfNeeded(overview(false, List.of(), List.of("ピカ銅", "砲金"), List.of(), 0), LAST_RUN)).isTrue();
        verify(notificationService).sendSlackReportOnly(org.mockito.ArgumentMatchers.argThat(t ->
                t.contains("今日は新栄の価格が取れませんでした") && !t.contains("離れそう")));
        verify(alertLogMapper).insert(org.mockito.ArgumentMatchers.<RetentionAlertLog>argThat(l ->
                l.getSummary().startsWith("FETCH_FAILED")));
    }

    @Test
    @DisplayName("本文: 日付と曜日・差の行・他の品目の一行・姓＋様だけ（電話・全名なし）・10 人まで・候補・画面の link")
    void messageBody() {
        List<AbsentCustomer> absent = new ArrayList<>();
        absent.add(absent(1, "株式会社北山工業", true));
        absent.add(absent(2, "山本 一郎", true));
        absent.add(absent(3, "中川由美", true));
        for (long i = 4; i <= 12; i++) absent.add(absent(i, "客" + i + " 太郎", true));
        absent.add(absent(99, "札なし 次郎", false));
        Overview o = overview(true, List.of(
                        gap(1, "ピカ銅", 2090, 2120, "OFFICIAL", TODAY),
                        gap(2, "真鍮A", 1420, 1460, "REPORTED", TODAY.minusDays(1)),
                        gap(3, "銅A", 2050, 2050, "OFFICIAL", TODAY),
                        gap(4, "銅B", 2000, 1990, "OFFICIAL", TODAY),
                        gap(5, "真鍮B", 1000, 1010, "OFFICIAL", TODAY)),
                List.of("砲金"), absent, 6);
        String text = RetentionAlertService.buildMessage(o, o.gaps().stream().filter(ProductGap::overThreshold).toList(), URL);

        assertThat(text).startsWith("11月21日（土）新栄より安い品目\n");
        assertThat(text).contains("・ピカ銅 −¥30（新栄 2,120 / 当社 2,090）\n");
        assertThat(text).contains("・真鍮A −¥40（新栄 1,460 / 当社 1,420）・客の話 11/20\n");
        assertThat(text).contains("銅A・銅B は同額以上。真鍮B は差 ¥20 未満。砲金 は新栄に価格なし。");
        assertThat(text).contains("離れそうな「価格に敏感」なお客様 12 人\n");
        assertThat(text).contains("・北山工業 様　ふだん 8日おき・17日来ていない\n", "・山本 様　", "・中川… 様　");
        assertThat(text).contains("・客10 様", "ほか 2 人");
        assertThat(text).doesNotContain("・客11 様", "札なし", "一郎", "由美", "株式会社", "090-", "*");
        assertThat(text).contains("確認待ちの候補がほかに 6 人います。");
        assertThat(text).endsWith("お客様フォローを開く " + URL);
    }

    @Test
    @DisplayName("本文: 札の付いた客が来ていなければ「いません」と書く")
    void messageBodyNoWatched() {
        Overview o = overview(true, List.of(gap(1, "ピカ銅", 2090, 2120, "OFFICIAL", TODAY)), List.of(),
                List.of(absent(99, "札なし 次郎", false)), 0);
        String text = RetentionAlertService.buildMessage(o, o.gaps(), URL);
        assertThat(text).contains("離れそうな「価格に敏感」なお客様はいません");
        assertThat(text).doesNotContain("確認待ち", "札なし");
    }

    @Test
    @DisplayName("1 円未満の差（0.4 円）は画面と同じく「同額以上」・0.5 円からは「差 ¥20 未満」（PR #1823 A 審）")
    void subYenGapCountsAsSame() {
        ProductGap tiny = new ProductGap(1L, "銅A", new BigDecimal("2050.00"), new BigDecimal("2050.40"), "OFFICIAL", TODAY,
                new BigDecimal("0.40"), false);
        ProductGap half = new ProductGap(2L, "銅B", new BigDecimal("2050.00"), new BigDecimal("2050.50"), "OFFICIAL", TODAY,
                new BigDecimal("0.50"), false);
        assertThat(RetentionAlertService.otherProducts(overview(true, List.of(tiny, half), List.of(), List.of(), 0), "新栄"))
                .isEqualTo("銅A は同額以上。銅B は差 ¥20 未満。");
    }

    @Test
    @DisplayName("前回の来店からの最大差（候補の理由）にも 1 円未満の差は数えない")
    void maxGapsSinceLastIgnoresSubYen() {
        var book = new RetentionService.PriceBook(List.of(),
                Map.of(TODAY, Map.of("銅A", new BigDecimal("0.40"), "銅B", new BigDecimal("30"))), List.of(), Set.of("銅A", "銅B"), true);
        assertThat(book.maxGapsBetween(Set.of("銅A", "銅B"), TODAY.minusDays(1), TODAY))
                .extracting(RetentionService.ProductMaxGap::productName).containsExactly("銅B");
    }
}
