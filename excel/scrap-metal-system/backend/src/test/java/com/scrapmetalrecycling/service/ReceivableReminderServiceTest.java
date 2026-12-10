package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.ReceivableReminderTarget;
import com.scrapmetalrecycling.dto.ReceivableShipmentDTO;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 売掛金リマインダ（V41）。
 *
 * <p>守るもの: ①設定 OFF なら鳴らない ②段階が上がったときだけ再通知（同段階は沈黙）
 * ③標記は送信成功のときだけ刻む（全チャネル失敗の朝に刻むと段階が上がるまで沈黙する）
 * ④休業日に催收を鳴らさない ⑤買主単位に畳んで1通で送る。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ReceivableReminderService: 売掛金リマインダ")
class ReceivableReminderServiceTest {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final LocalDate TODAY = LocalDate.now(JST);

    @Mock private PaymentService paymentService;
    @Mock private NotificationService notificationService;
    @Mock private NotificationSettingsService notificationSettingsService;
    @Mock private SyncHealthService syncHealthService;
    @Mock private ShipmentMapper shipmentMapper;

    private ReceivableReminderService service(boolean enabled, int daysBefore) {
        return new ReceivableReminderService(paymentService, notificationService,
                notificationSettingsService, syncHealthService, shipmentMapper, enabled, daysBefore);
    }

    private void reminderOn() {
        when(notificationSettingsService.get()).thenReturn(
                NotificationSettings.builder().receivableReminderEnabled(true).build());
    }

    private ReceivableShipmentDTO row(long id, Long customerId, String name, String remaining,
                                      LocalDate due, String notifiedSeverity) {
        // 既定: 通知済みなら「その期日について」通知した状態（スナップショット一致）
        return row(id, customerId, name, remaining, due, notifiedSeverity,
                notifiedSeverity != null ? due : null);
    }

    private ReceivableShipmentDTO row(long id, Long customerId, String name, String remaining,
                                      LocalDate due, String notifiedSeverity, LocalDate notifiedDue) {
        return ReceivableShipmentDTO.builder()
                .shipmentId(id).shipmentNo("S-" + id)
                .customerId(customerId).customerName(name)
                .totalInclTax(new BigDecimal(remaining)).paidAmount(BigDecimal.ZERO)
                .remaining(new BigDecimal(remaining))
                .paymentDueDate(due)
                .status("awaiting_payment")
                .reminderNotifiedSeverity(notifiedSeverity)
                .reminderNotifiedDueDate(notifiedDue)
                .build();
    }

    // ========== 段階判定（純関数） ==========

    @Nested
    @DisplayName("段階判定 severityOf")
    class SeverityOf {

        @Test
        @DisplayName("接近窓の外は段階なし、窓内は UPCOMING、当日 DUE_TODAY、超過は 7/30 日で段階が上がる")
        void boundaries() {
            assertThat(ReceivableReminderService.severityOf(4, 3)).isNull();
            assertThat(ReceivableReminderService.severityOf(3, 3)).isEqualTo("UPCOMING");
            assertThat(ReceivableReminderService.severityOf(1, 3)).isEqualTo("UPCOMING");
            assertThat(ReceivableReminderService.severityOf(0, 3)).isEqualTo("DUE_TODAY");
            assertThat(ReceivableReminderService.severityOf(-1, 3)).isEqualTo("WARN");
            assertThat(ReceivableReminderService.severityOf(-7, 3)).isEqualTo("WARN");
            assertThat(ReceivableReminderService.severityOf(-8, 3)).isEqualTo("ALERT");
            assertThat(ReceivableReminderService.severityOf(-30, 3)).isEqualTo("ALERT");
            assertThat(ReceivableReminderService.severityOf(-31, 3)).isEqualTo("SEVERE");
        }

        @Test
        @DisplayName("未通知(null)・未知の段階は 0 扱い = 必ず鳴る側に倒れる")
        void unknownRankIsZero() {
            assertThat(ReceivableReminderService.rank(null)).isZero();
            assertThat(ReceivableReminderService.rank("なにこれ")).isZero();
            assertThat(ReceivableReminderService.rank("UPCOMING")).isLessThan(
                    ReceivableReminderService.rank("SEVERE"));
        }
    }

    // ========== runOnce ==========

    @Nested
    @DisplayName("runOnce")
    class RunOnce {

        @Test
        @DisplayName("テスト伝票の売掛はリマインドに入れない（同じ買主の本物だけを数える）")
        void testSlipReceivableIsNotReminded() {
            reminderOn();
            ReceivableShipmentDTO test = row(1, 10L, "買主A", "9000", TODAY, null);
            test.setTestSlip(true);
            ReceivableShipmentDTO real = row(2, 10L, "買主A", "500", TODAY, null);
            when(paymentService.listReceivableShipments()).thenReturn(List.of(test, real));
            when(notificationService.notifyReceivableReminder(any(), any())).thenReturn(true);

            Map<String, Object> r = service(true, 3).runOnce();

            assertThat(r.get("targetShipments")).isEqualTo(1);
        }

        @Test
        @DisplayName("テスト伝票の売掛しか無ければ何も送らない")
        void onlyTestSlipReceivablesSendNothing() {
            reminderOn();
            ReceivableShipmentDTO test = row(1, 10L, "買主A", "9000", TODAY, null);
            test.setTestSlip(true);
            when(paymentService.listReceivableShipments()).thenReturn(List.of(test));

            assertThat(service(true, 3).runOnce().get("sent")).isEqualTo(false);
            verify(notificationService, never()).notifyReceivableReminder(any(), any());
        }

        @Test
        @DisplayName("設定 OFF なら抽出すらしない")
        void disabledInSettings() {
            when(notificationSettingsService.get()).thenReturn(
                    NotificationSettings.builder().receivableReminderEnabled(false).build());

            Map<String, Object> r = service(true, 3).runOnce();

            assertThat(r.get("sent")).isEqualTo(false);
            verify(paymentService, never()).listReceivableShipments();
        }

        @Test
        @DisplayName("対象なし（期日が窓の外）なら送らない")
        void noTargets() {
            reminderOn();
            when(paymentService.listReceivableShipments()).thenReturn(List.of(
                    row(1, 1L, "北村金属", "1000", TODAY.plusDays(30), null)));

            Map<String, Object> r = service(true, 3).runOnce();

            assertThat(r.get("sent")).isEqualTo(false);
            verify(notificationService, never()).notifyReceivableReminder(anyList(), any());
        }

        @Test
        @DisplayName("期日不明の行は判定材料が無いので通知しない")
        void nullDueDateSkipped() {
            reminderOn();
            when(paymentService.listReceivableShipments()).thenReturn(List.of(
                    row(1, 1L, "北村金属", "1000", null, null)));

            assertThat(service(true, 3).runOnce().get("sent")).isEqualTo(false);
        }

        @Test
        @DisplayName("送信成功で shipment ごとに今回の段階を刻む")
        void marksOnSuccess() {
            reminderOn();
            when(paymentService.listReceivableShipments()).thenReturn(List.of(
                    row(1, 1L, "北村金属", "1000", TODAY.minusDays(3), null),    // WARN
                    row(2, 1L, "北村金属", "2000", TODAY, null),                 // DUE_TODAY
                    row(3, 2L, "西田金属", "3000", TODAY.plusDays(2), null)));   // UPCOMING
            when(notificationService.notifyReceivableReminder(anyList(), any())).thenReturn(true);

            Map<String, Object> r = service(true, 3).runOnce();

            assertThat(r.get("sent")).isEqualTo(true);
            assertThat(r.get("targetCustomers")).isEqualTo(2);
            assertThat(r.get("targetShipments")).isEqualTo(3);
            // 標記は「今回の段階」と「その時点の期日スナップショット」を一緒に刻む
            verify(shipmentMapper).markReminderNotified(
                    eq(1L), eq("WARN"), eq(TODAY.minusDays(3)), any(LocalDateTime.class));
            verify(shipmentMapper).markReminderNotified(
                    eq(2L), eq("DUE_TODAY"), eq(TODAY), any(LocalDateTime.class));
            verify(shipmentMapper).markReminderNotified(
                    eq(3L), eq("UPCOMING"), eq(TODAY.plusDays(2)), any(LocalDateTime.class));
        }

        @Test
        @DisplayName("全チャネル失敗なら標記を刻まない（翌朝の実行がそのまま再試行になる）")
        void doesNotMarkOnFailure() {
            reminderOn();
            when(paymentService.listReceivableShipments()).thenReturn(List.of(
                    row(1, 1L, "北村金属", "1000", TODAY.minusDays(3), null)));
            when(notificationService.notifyReceivableReminder(anyList(), any())).thenReturn(false);

            Map<String, Object> r = service(true, 3).runOnce();

            assertThat(r.get("sent")).isEqualTo(false);
            verify(shipmentMapper, never()).markReminderNotified(anyLong(), anyString(), any(), any());
        }

        @Test
        @DisplayName("同じ段階で通知済みの行は鳴らさない（毎朝同じ内容で轟炸しない）")
        void sameSeveritySilent() {
            reminderOn();
            when(paymentService.listReceivableShipments()).thenReturn(List.of(
                    row(1, 1L, "北村金属", "1000", TODAY.minusDays(3), "WARN")));

            Map<String, Object> r = service(true, 3).runOnce();

            assertThat(r.get("sent")).isEqualTo(false);
            verify(notificationService, never()).notifyReceivableReminder(anyList(), any());
        }

        @Test
        @DisplayName("段階が上がった行は再通知する（WARN 通知済みが ALERT へ悪化）")
        void escalationRefires() {
            reminderOn();
            when(paymentService.listReceivableShipments()).thenReturn(List.of(
                    row(1, 1L, "北村金属", "1000", TODAY.minusDays(10), "WARN")));  // 今は ALERT
            when(notificationService.notifyReceivableReminder(anyList(), any())).thenReturn(true);

            Map<String, Object> r = service(true, 3).runOnce();

            assertThat(r.get("sent")).isEqualTo(true);
            verify(shipmentMapper).markReminderNotified(
                    eq(1L), eq("ALERT"), eq(TODAY.minusDays(10)), any(LocalDateTime.class));
        }

        @Test
        @DisplayName("再約定で期日が変わった行は標記を無効として再通知する（SEVERE 通知後の延期でも沈黙しない）")
        void reScheduledDueDateRefires() {
            reminderOn();
            // SEVERE まで通知済みだったが、督促の結果 期日を明後日へ再約定した。
            // スナップショット（旧期日）と現期日が食い違う → 未通知扱い → UPCOMING で鳴る
            when(paymentService.listReceivableShipments()).thenReturn(List.of(
                    row(1, 1L, "北村金属", "1000", TODAY.plusDays(2), "SEVERE", TODAY.minusDays(40))));
            when(notificationService.notifyReceivableReminder(anyList(), any())).thenReturn(true);

            Map<String, Object> r = service(true, 3).runOnce();

            assertThat(r.get("sent")).isEqualTo(true);
            verify(shipmentMapper).markReminderNotified(
                    eq(1L), eq("UPCOMING"), eq(TODAY.plusDays(2)), any(LocalDateTime.class));
        }

        @Test
        @DisplayName("実行中はもう一度呼ばれても弾く（定期実行と「今すぐ実行」の同時撃発ガード）")
        void concurrentRunIsRejected() {
            ReceivableReminderService s = service(true, 3);
            s.running.set(true);

            Map<String, Object> r = s.runOnce();

            assertThat(r.get("sent")).isEqualTo(false);
            assertThat(String.valueOf(r.get("reason"))).contains("実行中");
            verify(notificationSettingsService, never()).get();

            s.running.set(false);   // ガードが解ければ通常どおり走る
            reminderOn();
            when(paymentService.listReceivableShipments()).thenReturn(List.of());
            assertThat(s.runOnce().get("reason")).isNotEqualTo("リマインダは実行中です");
        }

        @Test
        @DisplayName("買主単位に畳む: 残額は合算・並びは超過が深い順")
        void aggregatesByCustomer() {
            reminderOn();
            when(paymentService.listReceivableShipments()).thenReturn(List.of(
                    row(1, 1L, "北村金属", "1000", TODAY.minusDays(2), null),
                    row(2, 1L, "北村金属（旧名）", "2000", TODAY.minusDays(40), null),  // 同一 customerId
                    row(3, 2L, "西田金属", "9000", TODAY, null)));
            when(notificationService.notifyReceivableReminder(anyList(), any())).thenReturn(true);

            service(true, 3).runOnce();

            @SuppressWarnings("unchecked")
            ArgumentCaptor<List<ReceivableReminderTarget>> cap =
                    ArgumentCaptor.forClass((Class) List.class);
            verify(notificationService).notifyReceivableReminder(cap.capture(), eq(TODAY));
            List<ReceivableReminderTarget> targets = cap.getValue();
            assertThat(targets).hasSize(2);
            // 超過 40 日の日高が先頭（残額は 1000+2000 に合算）
            assertThat(targets.get(0).amount()).isEqualByComparingTo("3000");
            assertThat(targets.get(0).shipmentCount()).isEqualTo(2);
            assertThat(targets.get(0).maxOverdueDays()).isEqualTo(40);
            assertThat(targets.get(1).customerName()).isEqualTo("西田金属");
        }

        @Test
        @DisplayName("表示金額は買主の全未収（通知済みで沈黙中の行も含む）— 画面の買主別と同じ数字を言う")
        void displayAmountUsesAllOpenRowsOfCustomer() {
            reminderOn();
            when(paymentService.listReceivableShipments()).thenReturn(List.of(
                    // 900万は ALERT で通知済み（今朝は発火しない）が、金額には含まれるべき
                    row(1, 1L, "北村金属", "9000000", TODAY.minusDays(20), "ALERT"),
                    // 今朝 WARN へ昇格 → この行が発火の引き金
                    row(2, 1L, "北村金属", "500000", TODAY.minusDays(3), null),
                    // 期日が窓の外（2ヶ月先）の行も、買主の未収としては本物
                    row(3, 1L, "北村金属", "300000", TODAY.plusDays(60), null)));
            when(notificationService.notifyReceivableReminder(anyList(), any())).thenReturn(true);

            Map<String, Object> r = service(true, 3).runOnce();

            @SuppressWarnings("unchecked")
            ArgumentCaptor<List<ReceivableReminderTarget>> cap =
                    ArgumentCaptor.forClass((Class) List.class);
            verify(notificationService).notifyReceivableReminder(cap.capture(), eq(TODAY));
            ReceivableReminderTarget t = cap.getValue().get(0);
            assertThat(t.amount()).isEqualByComparingTo("9800000");   // 全未収の合算
            assertThat(t.shipmentCount()).isEqualTo(3);
            assertThat(t.maxOverdueDays()).isEqualTo(20);             // 最深超過は通知済み行から
            // 標記を刻むのは発火行（#2）だけ — 通知済み行と窓外行には刻まない
            assertThat(r.get("targetShipments")).isEqualTo(1);
            verify(shipmentMapper).markReminderNotified(
                    eq(2L), eq("WARN"), eq(TODAY.minusDays(3)), any(LocalDateTime.class));
            verify(shipmentMapper, never()).markReminderNotified(eq(1L), anyString(), any(), any());
            verify(shipmentMapper, never()).markReminderNotified(eq(3L), anyString(), any(), any());
        }
    }

    // ========== 定期実行のゲート ==========

    @Nested
    @DisplayName("morningReminder（毎朝の定期実行）")
    class MorningReminder {

        @Test
        @DisplayName("properties キルスイッチ OFF なら何もしない")
        void killSwitch() {
            service(false, 3).morningReminder();
            verify(syncHealthService, never()).isBusinessDay(any());
            verify(notificationSettingsService, never()).get();
        }

        @Test
        @DisplayName("休業日（盆・正月・日曜）は催收を鳴らさない")
        void skipsNonBusinessDay() {
            when(syncHealthService.isBusinessDay(any(LocalDate.class))).thenReturn(false);

            service(true, 3).morningReminder();

            verify(notificationSettingsService, never()).get();
        }

        @Test
        @DisplayName("営業日は runOnce へ。例外はジョブ外へ出さない")
        void runsAndSwallowsExceptions() {
            when(syncHealthService.isBusinessDay(any(LocalDate.class))).thenReturn(true);
            when(notificationSettingsService.get()).thenThrow(new RuntimeException("DB落ち"));

            // 例外がここへ伝播したらテスト失敗（スケジューラを殺さない契約）
            service(true, 3).morningReminder();
        }
    }
}
