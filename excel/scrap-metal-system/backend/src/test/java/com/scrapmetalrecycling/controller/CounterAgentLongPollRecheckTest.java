package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CounterTestScanService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 🔴 起こし忘れの保険（大王 2026-10-10「PC で操作して OCR の iPad に出るまで 25 秒」）。
 *
 * <p>{@code counter_sessions} を書く道は 12 のサービスに散っていて、{@code wakeWaitersAfterCommit} を
 * 呼んでいるのは一部だけ（本番 10-10: 会社の指定 15:09:54 → iPad が動いたのは長ポーリングの期限 15:09:58、
 * 受け取り＋申告の転記 15:46:23 → 15:46:49）。呼び忘れた道で中身が変わると、iPad は期限（25 秒）まで
 * 古い画面のまま待つ。</p>
 *
 * <p>ここでは<b>待ち手を一度も起こさずに</b>受付の中身を変える（＝呼び忘れた道）。
 * それでも長ポーリングが短い間隔の見直しで自分から気づいて返すこと。</p>
 */
@DisplayName("カウンター: 長ポーリングは起こされなくても中身の変化に自分で気づく")
class CounterAgentLongPollRecheckTest {

    private final UUID deviceId = UUID.randomUUID();
    private final UUID sessionId = UUID.randomUUID();
    private CounterSessionService sessions;
    private CounterAgentController controller;
    private HttpServletRequest http;
    private final AtomicReference<String> display = new AtomicReference<>("{\"plateNo\":\"1847\"}");

    @BeforeEach
    void setup() {
        CounterDeviceService devices = mock(CounterDeviceService.class);
        sessions = mock(CounterSessionService.class);
        controller = new CounterAgentController(devices, sessions, mock(CounterSignatureService.class),
                mock(CustomerIdDocumentIntakeService.class), mock(CounterShiftService.class),
                mock(CounterTestScanService.class), 25_000L, System::currentTimeMillis);
        controller.recheckEvery(50L);
        http = mock(HttpServletRequest.class);
        when(http.getHeader("X-Counter-Key")).thenReturn("受付①の資格");
        when(devices.verify("受付①の資格")).thenReturn(
                Optional.of(new CounterDeviceService.VerifiedDevice(deviceId, "受付①", "PRIMARY")));
        when(sessions.maxLongPollMillis()).thenReturn(25_000L);
        when(sessions.readingFor(sessionId, deviceId)).thenReturn(new CounterSessionService.IntakeReading("NONE", null, null));
        when(sessions.currentForDevice(deviceId)).thenAnswer(inv -> Optional.of(new CounterSessionService.ClaimedSession(
                sessionId, "PROFILE", display.get(), "v1", LocalDateTime.of(2030, 1, 1, 12, 0), "STANDARD", null, false)));
    }

    private CounterAgentController.CurrentResponse body(Object result) {
        return (CounterAgentController.CurrentResponse) ((ResponseEntity<?>) result).getBody();
    }

    @Test
    @DisplayName("待ち手を起こさない書き込みでも、期限（25 秒）を待たずに新しい中身を返す")
    void noticesChangeWithoutBeingWoken() throws InterruptedException {
        var first = body(controller.current(http, new CounterAgentController.SessionRefRequest(sessionId, null)).getResult());
        var pending = controller.current(http, new CounterAgentController.SessionRefRequest(sessionId, first.version()));
        assertThat(pending.hasResult()).as("中身が同じ間は待つ").isFalse();

        display.set("{\"plateNo\":\"1847\",\"partyKind\":\"CORPORATE\",\"company\":{\"name\":\"架空運送株式会社\"}}");   // 起こさない
        long deadline = System.currentTimeMillis() + 2_000;
        while (!pending.hasResult() && System.currentTimeMillis() < deadline) Thread.sleep(10);

        assertThat(pending.hasResult()).as("見直しで気づいて返す（25 秒待たない）").isTrue();
        assertThat(body(pending.getResult()).session().displayJson()).contains("架空運送株式会社");
        assertThat(body(pending.getResult()).version()).isNotEqualTo(first.version());
    }

    @Test
    @DisplayName("中身が変わらない間は見直しても返さない（空振りで iPad を叩かせない）")
    void staysPendingWhileNothingChanges() throws InterruptedException {
        var first = body(controller.current(http, new CounterAgentController.SessionRefRequest(sessionId, null)).getResult());
        var pending = controller.current(http, new CounterAgentController.SessionRefRequest(sessionId, first.version()));
        Thread.sleep(300);   // 見直し 6 回ぶん
        assertThat(pending.hasResult()).isFalse();
    }
}
