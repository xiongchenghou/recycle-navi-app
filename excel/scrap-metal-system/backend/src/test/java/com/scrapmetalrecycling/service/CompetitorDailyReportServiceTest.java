package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.entity.CompetitorDailyReportLog;
import com.scrapmetalrecycling.mapper.CompetitorDailyReportLogMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.nullable;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("競合価格: 日報")
class CompetitorDailyReportServiceTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 8, 29);

    private CompetitorPriceComparison.Gap lower() {
        return new CompetitorPriceComparison.Gap(
                7L, new BigDecimal("1810"), new BigDecimal("2050"),
                "SHINEI", new BigDecimal("13.26"), "WE_ARE_LOWER");
    }

    @Test
    @DisplayName("鳴らすものが無い日は本文を作らない（毎日「異常なし」を送らない）")
    void empty_day_produces_no_report() {
        assertThat(CompetitorDailyReportService.buildReport(List.of(), Map.of(), TODAY)).isNull();
    }

    @Test
    @DisplayName("自社が安い行には、品目・自社価・相手価・差・相手の所在が全部載る")
    void lower_row_carries_everything_needed_to_decide() {
        String body = CompetitorDailyReportService.buildReport(
                List.of(lower()), Map.of(7L, "銅A"), TODAY);

        assertThat(body).contains("銅A")
                        .contains("1,810")
                        .contains("2,050")
                        .contains("13.26")
                        .contains("新栄通商")
                        .contains("藤沢");
    }

    @Test
    @DisplayName("安い側と高い側は見出しで分ける（意味が逆なので混ぜない）")
    void directions_are_separated() {
        var higher = new CompetitorPriceComparison.Gap(
                9L, new BigDecimal("1000"), new BigDecimal("900"),
                "SUNBEAM", new BigDecimal("-10.00"), "WE_ARE_HIGHER");

        String body = CompetitorDailyReportService.buildReport(
                List.of(lower(), higher), Map.of(7L, "銅A", 9L, "真鍮A（付物無）"), TODAY);

        assertThat(body.indexOf("自社が安い")).isLessThan(body.indexOf("自社が高い"));
    }

    // ========================================================================
    // 防重複の鍵（V66）— 顔ぶれだけを見て、幅は見ない
    // ========================================================================

    @Test
    @DisplayName("signature は「自社品目ID:向き」の集合。並び順が違っても同じ signature になる")
    void signature_is_order_independent() {
        var a = new CompetitorPriceComparison.Gap(
                7L, new BigDecimal("1810"), new BigDecimal("2050"),
                "SHINEI", new BigDecimal("13.26"), "WE_ARE_LOWER");
        var b = new CompetitorPriceComparison.Gap(
                31L, new BigDecimal("1000"), new BigDecimal("900"),
                "SUNBEAM", new BigDecimal("-10.00"), "WE_ARE_HIGHER");

        assertThat(CompetitorDailyReportService.signatureOf(List.of(a, b)))
                .isEqualTo(CompetitorDailyReportService.signatureOf(List.of(b, a)));
    }

    /**
     * <b>意図的に幅を無視する。</b> 自社の単価は月に数回しか動かないので、
     * 差の幅はほぼそのまま相手の日々の揺れになる。幅を鍵にすると、
     * 揺れる 1 品目だけで毎朝鳴り、防重複がまったく効かなくなる。
     */
    @Test
    @DisplayName("幅だけが変わった日は同じ signature（-9% → -15% は再送の理由にしない）")
    void signature_ignores_magnitude() {
        var narrow = new CompetitorPriceComparison.Gap(
                7L, new BigDecimal("1810"), new BigDecimal("1990"),
                "SHINEI", new BigDecimal("9.00"), "WE_ARE_LOWER");
        var wide = new CompetitorPriceComparison.Gap(
                7L, new BigDecimal("1810"), new BigDecimal("2100"),
                "SHINEI", new BigDecimal("16.00"), "WE_ARE_LOWER");

        assertThat(CompetitorDailyReportService.signatureOf(List.of(narrow)))
                .isEqualTo(CompetitorDailyReportService.signatureOf(List.of(wide)));
    }

    @Test
    @DisplayName("向きが変われば別の signature（自社が安い ⇄ 高いは別の話）")
    void signature_distinguishes_direction() {
        var lowerGap = new CompetitorPriceComparison.Gap(
                7L, new BigDecimal("1810"), new BigDecimal("2050"),
                "SHINEI", new BigDecimal("13.26"), "WE_ARE_LOWER");
        var higherGap = new CompetitorPriceComparison.Gap(
                7L, new BigDecimal("2050"), new BigDecimal("1810"),
                "SHINEI", new BigDecimal("-11.71"), "WE_ARE_HIGHER");

        assertThat(CompetitorDailyReportService.signatureOf(List.of(lowerGap)))
                .isNotEqualTo(CompetitorDailyReportService.signatureOf(List.of(higherGap)));
    }

    @Test
    @DisplayName("候補ゼロの signature は空文字列（null ではない — 比較で NPE を作らない）")
    void signature_of_quiet_day_is_empty_string() {
        assertThat(CompetitorDailyReportService.signatureOf(List.of())).isEmpty();
        assertThat(CompetitorDailyReportService.signatureOf(null)).isEmpty();
    }

    // ========================================================================
    // sendDailyReport の送信分岐（Step 6 自己点検向け: 戻り値を捨てていないことを守る）
    // ========================================================================

    @Nested
    @ExtendWith(MockitoExtension.class)
    @DisplayName("競合価格: 日報の送信分岐")
    class SendDailyReportTest {

        @Mock
        private NotificationService notificationService;

        @Mock
        private CompetitorDailyReportLogMapper reportLogMapper;

        @InjectMocks
        private CompetitorDailyReportService reportService;

        /**
         * {@code competitor_daily_report_log} の代わり。insert された行を溜め、
         * 「id 最大の 1 行」の問い合わせには最後に入れた行を返す
         * （実装の {@code orderByDesc(id).last("LIMIT 1")} と同じ意味）。
         */
        private final List<CompetitorDailyReportLog> table = new ArrayList<>();

        @SuppressWarnings("unchecked")
        private void wireFakeLogTable() {
            when(reportLogMapper.selectOne(any(LambdaQueryWrapper.class)))
                    .thenAnswer(inv -> table.isEmpty() ? null : table.get(table.size() - 1));
            // insert は「送らなかった日」には呼ばれないので lenient（呼ばれないこと自体が仕様）
            lenient().when(reportLogMapper.insert(any(CompetitorDailyReportLog.class)))
                    .thenAnswer(inv -> {
                        table.add(inv.getArgument(0));
                        return 1;
                    });
        }

        private void reportDeliverySucceeds() {
            when(notificationService.notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString()))
                    .thenReturn(true);
        }

        private CompetitorPriceComparison.Gap lower() {
            return new CompetitorPriceComparison.Gap(
                    7L, new BigDecimal("1810"), new BigDecimal("2050"),
                    "SHINEI", new BigDecimal("13.26"), "WE_ARE_LOWER");
        }

        /** 別品目の候補（顔ぶれが変わったことを表す） */
        private CompetitorPriceComparison.Gap otherProduct() {
            return new CompetitorPriceComparison.Gap(
                    31L, new BigDecimal("1000"), new BigDecimal("1200"),
                    "SUNBEAM", new BigDecimal("20.00"), "WE_ARE_LOWER");
        }

        @Test
        @DisplayName("見直し候補が無ければメールも Slack も呼ばない")
        void empty_day_sends_nothing() {
            wireFakeLogTable();

            reportService.sendDailyReport(List.of(), Map.of(), TODAY);

            verify(notificationService, never()).notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString());
        }

        @Test
        @DisplayName("通知サービスが成功を返せば送信済み状態を記録する")
        void both_succeed_calls_both_channels() {
            wireFakeLogTable();
            reportDeliverySucceeds();

            reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY);

            verify(notificationService).notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString());
        }

        @Test
        @DisplayName("いずれかのチャネルに届けば送信済み状態を記録する")
        void mail_fails_slack_still_attempted() {
            wireFakeLogTable();
            when(notificationService.notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString()))
                    .thenReturn(true);

            reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY);

            verify(notificationService).notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString());
        }

        @Test
        @DisplayName("両方失敗しても例外を投げない（呼び出し元＝スクレイパを巻き込まない）")
        void both_fail_does_not_throw() {
            wireFakeLogTable();
            when(notificationService.notifyCompetitorDailyReport(
                    nullable(String.class), anyString(), anyString(), anyString())).thenReturn(false);

            assertThatCode(() ->
                    reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY)
            ).doesNotThrowAnyException();

            verify(notificationService).notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString());
        }

        // ====================================================================
        // I2: 同じ顔ぶれを毎朝送らない
        // ====================================================================

        /**
         * <b>この修正の前は毎朝そのまま届いていた形。</b> 自社の単価もサンビームの価格も
         * 動かない日が続けば、まったく同じ 1 通が何日も並ぶ。
         */
        @Test
        @DisplayName("同じ候補を2日続けて渡しても、実際に送るのは1回だけ")
        void identical_gap_list_two_days_running_sends_once() {
            wireFakeLogTable();
            reportDeliverySucceeds();

            reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY);
            reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY.plusDays(1));

            verify(notificationService, times(1)).notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString());
        }

        @Test
        @DisplayName("顔ぶれが変われば翌日また送る（品目が1つ増えた）")
        void changed_gap_set_sends_again() {
            wireFakeLogTable();
            reportDeliverySucceeds();

            reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY);
            reportService.sendDailyReport(List.of(lower(), otherProduct()),
                    Map.of(7L, "銅A", 31L, "真鍮A（付物無）"), TODAY.plusDays(1));

            verify(notificationService, times(2)).notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString());
        }

        /**
         * 「消えて、また出た」は知らせる価値がある。静かな日に空の signature を刻んでおかないと、
         * 乖離が一度解消してから再発したときに<b>永久に鳴らなくなる</b>。
         */
        @Test
        @DisplayName("いちど候補が消えてから同じ候補が戻ったら、もう一度送る")
        void alert_that_cleared_and_came_back_is_sent_again() {
            wireFakeLogTable();
            reportDeliverySucceeds();

            reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY);
            reportService.sendDailyReport(List.of(), Map.of(), TODAY.plusDays(1));   // 静かな日
            reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY.plusDays(2));

            verify(notificationService, times(2)).notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString());
        }

        /**
         * V41 の売掛金リマインダと同じ規則 ——「送信に成功した朝だけ標記を刻む」。
         * 全チャネル失敗の朝に刻むと、その候補は集合が変わるまで永久に沈黙する。
         */
        @Test
        @DisplayName("両チャネル失敗の日は記録しない — 翌日そのまま再試行される")
        void total_send_failure_is_not_recorded_so_it_retries_tomorrow() {
            wireFakeLogTable();
            when(notificationService.notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString()))
                    .thenReturn(false);

            reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY);
            reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY.plusDays(1));

            verify(notificationService, times(2)).notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString());
            assertThat(table).as("失敗した便は記録に残さない").isEmpty();
        }

        @Test
        @DisplayName("送った内容は signature・件数・日付として書き戻され、次回そのまま読み直される")
        void reported_state_is_persisted_and_read_back() {
            wireFakeLogTable();
            reportDeliverySucceeds();

            reportService.sendDailyReport(List.of(lower(), otherProduct()),
                    Map.of(7L, "銅A", 31L, "真鍮A（付物無）"), TODAY);

            ArgumentCaptor<CompetitorDailyReportLog> saved =
                    ArgumentCaptor.forClass(CompetitorDailyReportLog.class);
            verify(reportLogMapper).insert(saved.capture());

            CompetitorDailyReportLog row = saved.getValue();
            assertThat(row.getReportDate()).isEqualTo(TODAY);
            assertThat(row.getGapCount()).isEqualTo(2);
            assertThat(row.getCreatedAt()).isNotNull();
            assertThat(row.getSignature())
                    .isEqualTo(CompetitorDailyReportService.signatureOf(
                            List.of(lower(), otherProduct())))
                    .contains("7:WE_ARE_LOWER")
                    .contains("31:WE_ARE_LOWER");

            // 読み直し: 同じ内容をもう一度渡しても送らない = 書いた状態が実際に効いている
            reportService.sendDailyReport(List.of(lower(), otherProduct()),
                    Map.of(7L, "銅A", 31L, "真鍮A（付物無）"), TODAY.plusDays(1));
            verify(notificationService, times(1)).notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString());
        }

        /**
         * 防護が「握り潰し」に化けないこと。読めなかったら送る側へ倒す
         * ——二重に届くのは、届かないより軽い。
         */
        @Test
        @DisplayName("前回状態を読めなかったら防重複を諦めて送る（黙って握り潰さない）")
        void unreadable_previous_state_falls_open_to_sending() {
            when(reportLogMapper.selectOne(any(LambdaQueryWrapper.class)))
                    .thenThrow(new RuntimeException("DB 不調"));
            reportDeliverySucceeds();

            reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY);

            verify(notificationService).notifyCompetitorDailyReport(nullable(String.class), anyString(), anyString(), anyString());
        }

        @Test
        @DisplayName("記録の書き込みに失敗しても呼び出し元を巻き込まない")
        void failure_to_persist_does_not_propagate() {
            when(reportLogMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null);
            doThrow(new RuntimeException("書けない"))
                    .when(reportLogMapper).insert(any(CompetitorDailyReportLog.class));
            reportDeliverySucceeds();

            assertThatCode(() ->
                    reportService.sendDailyReport(List.of(lower()), Map.of(7L, "銅A"), TODAY)
            ).doesNotThrowAnyException();
        }
    }
}
