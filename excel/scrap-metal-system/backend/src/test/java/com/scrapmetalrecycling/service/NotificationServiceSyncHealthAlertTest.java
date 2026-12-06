package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SyncHealthDTO;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.Mockito.*;

/**
 * 同期健全性アラート通知テスト（F5/B2）。
 *
 * <p>V13 の時点では非OK判定は {@code log.warn} にしか出ていなかった —
 * すなわち<b>誰も読まない場所にしか出ていなかった</b>。Excel 側で伝票が黙って落ちても
 * （{@code SyncToWeb.bas} は検証NG・HTTP失敗のいずれでも無言終了する）
 * 現場にも管理者にも合図が届かず、F5 の検出が実質的に無力だった。</p>
 *
 * <p>旧 {@code notifyPriceAlert}（2026-10-31 撤去・金属周报へ）と同じ形（メール + LINE、チャネルの有効判定は
 * 送信側、失敗は log.warn のみ）であることを固定する。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("NotificationService 同期健全性アラートテスト（F5/B2）")
class NotificationServiceSyncHealthAlertTest {

    @Mock private JavaMailSender defaultMailSender;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private NotificationSettingsService notificationSettingsService;

    @InjectMocks private NotificationService notificationService;

    private SyncHealthDTO.DayReport report() {
        return SyncHealthDTO.DayReport.builder()
                .businessDate(LocalDate.of(2026, 7, 30))
                .status("ALERT")
                .gapCount(3)
                .gaps(List.of(
                        SyncHealthDTO.Gap.builder().slipNo(40004).kind("MISSING").build(),
                        SyncHealthDTO.Gap.builder().slipNo(40005).kind("MISSING").build(),
                        SyncHealthDTO.Gap.builder().slipNo(40006).kind("MISSING").build()))
                .vbaErrorCount(1)
                .syncLagMinutes(75)
                .build();
    }

    @Test
    @DisplayName("本文に業務日・欠番件数と番号・エラー件数・同期ラグが載る（次の行動が分かる粒度）")
    void messageCarriesTheActionableFacts() {
        String message = notificationService.buildSyncHealthAlertMessage(report());

        assertThat(message).contains("【同期健全性 ALERT】");
        assertThat(message).contains("2026-07-30");
        assertThat(message).contains("欠番 3 件");
        assertThat(message).contains("40004, 40005, 40006");
        assertThat(message).contains("VBA同期エラー 1 件");
        assertThat(message).contains("同期ラグ 75 分");
        // 受け取った人が何をすればよいかを書く（数字だけ投げない）
        assertThat(message).contains("Excel");
    }

    @Test
    @DisplayName("🔴 環境名（[Web-Prod] 等）を本文に出さない（大王 10-18「绝对不要再标」）")
    void noEnvLabel() {
        org.springframework.test.util.ReflectionTestUtils.setField(notificationService, "envLabel", "Web-Prod");
        assertThat(notificationService.buildSyncHealthAlertMessage(report())).doesNotContainIgnoringCase("web-prod");
    }

    @Test
    @DisplayName("欠番が0件なら欠番行を出さない（無関係な0を並べて読み飛ばされないようにする）")
    void zeroGapsAreOmitted() {
        SyncHealthDTO.DayReport warnOnly = SyncHealthDTO.DayReport.builder()
                .businessDate(LocalDate.of(2026, 7, 30))
                .status("WARN")
                .gapCount(0)
                .vbaErrorCount(2)
                .build();

        String message = notificationService.buildSyncHealthAlertMessage(warnOnly);

        assertThat(message).doesNotContain("欠番");
        assertThat(message).contains("VBA同期エラー 2 件");
        assertThat(message).contains("【同期健全性 WARN】");
    }

    @Test
    @DisplayName("欠番明細が多い場合は先頭20件で打ち切り「他」を付ける（LINEを壁にしない）")
    void manyGapsAreTruncated() {
        List<SyncHealthDTO.Gap> gaps = new java.util.ArrayList<>();
        for (int i = 0; i < 30; i++) {
            gaps.add(SyncHealthDTO.Gap.builder().slipNo(40000 + i).kind("MISSING").build());
        }
        SyncHealthDTO.DayReport many = SyncHealthDTO.DayReport.builder()
                .businessDate(LocalDate.of(2026, 7, 30)).status("ALERT")
                .gapCount(30).gaps(gaps).build();

        String message = notificationService.buildSyncHealthAlertMessage(many);

        assertThat(message).contains("欠番 30 件");
        assertThat(message).contains("40019");           // 20件目までは出る
        assertThat(message).doesNotContain("40020");     // 21件目は出ない
        assertThat(message).contains("他");
    }

    @Test
    @DisplayName("走査を省略した日はその旨を明示する（gapCount=0 を「問題なし」と読ませない）")
    void scanSkippedIsStated() {
        SyncHealthDTO.DayReport skipped = SyncHealthDTO.DayReport.builder()
                .businessDate(LocalDate.of(2026, 7, 30)).status("WARN")
                .gapCount(0).scanSkipped(true).build();

        assertThat(notificationService.buildSyncHealthAlertMessage(skipped))
                .contains("欠番検査を実行できていません");
    }

    @Test
    @DisplayName("伝票0件の日は「0件」と、突き合わせではなく PC を見に行く指示を書く")
    void zeroSlipBusinessDayTellsWhereToLook() {
        SyncHealthDTO.DayReport zeroSlip = SyncHealthDTO.DayReport.builder()
                .businessDate(LocalDate.of(2026, 7, 28)).status("WARN")
                .gapCount(0).zeroSlipBusinessDay(true).build();

        String message = notificationService.buildSyncHealthAlertMessage(zeroSlip);

        assertThat(message).contains("1件も");
        assertThat(message).contains("0件");
        // 番号が1つも無い日に「伝票番号と突き合わせて」は実行不可能な指示
        assertThat(message).doesNotContain("伝票番号と突き合わせて");
        assertThat(message).contains("PC");
    }

    @Test
    @DisplayName("通知チャネル無効時は何も送信しない（enabledフラグの判定は送信側に任せる）")
    void disabledChannelsSendNothing() {
        when(notificationSettingsService.get()).thenReturn(new NotificationSettings());

        notificationService.notifySyncHealthAlert(report());

        verify(defaultMailSender, never()).send(any(SimpleMailMessage.class));
    }

    @Test
    @DisplayName("設定取得が落ちても例外を外に漏らさない（スケジュールジョブを殺さない）")
    void failureIsSwallowed() {
        when(notificationSettingsService.get()).thenThrow(new RuntimeException("DB接続エラー"));

        assertThatCode(() -> notificationService.notifySyncHealthAlert(report()))
                .doesNotThrowAnyException();
    }

@Test
    @DisplayName("連携廃止後の本文は Excel を探させない — 既定(未設定)は従来文面のまま")
    void retiredChannelMessageNeverSendsAnyoneLookingForExcel() {
        SyncHealthDTO.DayReport retired = SyncHealthDTO.DayReport.builder()
                .businessDate(LocalDate.of(2026, 10, 1))
                .status("ALERT")
                .gapCount(1)
                .gaps(List.of(SyncHealthDTO.Gap.builder().slipNo(120).kind("MISSING").build()))
                .vbaChannelRetired(true)
                .build();

        String msg = notificationService.buildSyncHealthAlertMessage(retired);
        assertThat(msg).doesNotContain("Excel");
        assertThat(msg).contains("伝票番号が飛んでいます");

        // vbaChannelRetired を設定しない builder（＝既存の呼び出し）は現状維持
        assertThat(notificationService.buildSyncHealthAlertMessage(report()))
                .contains("Excel 側の伝票番号と突き合わせてください");
    }

}
