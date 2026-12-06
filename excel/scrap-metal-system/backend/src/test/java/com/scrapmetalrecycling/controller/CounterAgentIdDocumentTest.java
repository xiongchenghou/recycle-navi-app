package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;

import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * iPad が読ませた証件を預かる口（{@code POST /counter-agent/id-document}・便6）。
 *
 * <p>ここで釘を打つのは<b>順序と持ち主</b>。画像そのものの検査（MIME・base64・大きさ）は
 * {@code CustomerIdDocumentIntakeService} 側の試験が持っている。</p>
 */
@DisplayName("カウンター: iPad から預かる証明書の口（便6）")
class CounterAgentIdDocumentTest {

    private CounterDeviceService devices;
    private CounterSessionService sessions;
    private CustomerIdDocumentIntakeService intake;
    private CounterAgentController controller;

    private final UUID deviceId = UUID.randomUUID();
    private final UUID sessionId = UUID.randomUUID();
    private HttpServletRequest http;

    @BeforeEach
    void setup() {
        devices = mock(CounterDeviceService.class);
        sessions = mock(CounterSessionService.class);
        intake = mock(CustomerIdDocumentIntakeService.class);
        controller = new CounterAgentController(devices, sessions,
                mock(CounterSignatureService.class), intake, mock(com.scrapmetalrecycling.service.CounterShiftService.class),
                mock(com.scrapmetalrecycling.service.CounterTestScanService.class), 25_000L, () -> 0L);

        http = mock(HttpServletRequest.class);
        when(http.getHeader("X-Counter-Key")).thenReturn("受付①の資格");
        when(devices.verify("受付①の資格")).thenReturn(
                Optional.of(new CounterDeviceService.VerifiedDevice(deviceId, "受付①", "PRIMARY")));
        when(sessions.liveContext(sessionId, deviceId)).thenReturn(
                new CounterSessionService.LiveContext("8888", 7L, "架空 操作員"));
        when(intake.save(anyString(), anyString(), anyString(), anyString(),
                any(), anyString(), any(), any())).thenReturn(4242L);
    }

    private CounterAgentController.IdDocumentRequest request() {
        return new CounterAgentController.IdDocumentRequest(
                sessionId, "FRONT", "image/jpeg", "AAEC", "DRIVERS_LICENSE");
    }


    private CounterSessionService.ClaimedSession receiptWithDomain(Boolean testMode) {
        return new CounterSessionService.ClaimedSession(sessionId, "SIGNATURE", "{}", "v1",
                java.time.LocalDateTime.of(2030, 1, 1, 12, 0), "STANDARD", null, testMode);
    }

    private CounterAgentController.CurrentResponse currentReceipt(String knownVersion) {
        Object result = controller.current(http,
                new CounterAgentController.SessionRefRequest(sessionId, knownVersion)).getResult();
        assertThat(result).isInstanceOf(ResponseEntity.class);
        return (CounterAgentController.CurrentResponse) ((ResponseEntity<?>) result).getBody();
    }

    @Test
    @DisplayName("実応答の領域 null・営業・テストは別の版、同じ領域は同じ版")
    void receiptDomainAloneChangesActualResponseVersion() {
        when(sessions.readingFor(sessionId, deviceId)).thenReturn(new CounterSessionService.IntakeReading("NONE", null, null));
        java.util.Set<String> versions = new java.util.HashSet<>();
        for (Boolean domain : new Boolean[]{null, false, true}) {
            when(sessions.currentForDevice(deviceId)).thenReturn(Optional.of(receiptWithDomain(domain)));
            var first = currentReceipt(null);
            assertThat(first.session().testMode()).isEqualTo(domain);
            assertThat(currentReceipt(null).version()).isEqualTo(first.version());
            assertThat(versions.add(first.version())).as("領域 %s が変わっても版が同じ", domain).isTrue();
        }
    }

    @Test
    @DisplayName("実長ポーリングは領域だけの補完でも待ち手を起こす")
    void receiptDomainRefreshCompletesTheActualKnownVersionPoll() {
        var live = new java.util.concurrent.atomic.AtomicReference<>(receiptWithDomain(null));
        var waiter = new java.util.concurrent.atomic.AtomicReference<Runnable>();
        when(sessions.currentForDevice(deviceId)).thenAnswer(invocation -> Optional.of(live.get()));
        when(sessions.readingFor(sessionId, deviceId)).thenReturn(new CounterSessionService.IntakeReading("NONE", null, null));
        doAnswer(invocation -> { waiter.set(invocation.getArgument(0)); return null; }).when(sessions).addWaiter(any());
        for (boolean domain : new boolean[]{false, true}) {
            var old = currentReceipt(null);
            var pending = controller.current(http, new CounterAgentController.SessionRefRequest(sessionId, old.version()));
            assertThat(pending.hasResult()).isFalse();
            live.set(receiptWithDomain(domain));
            waiter.get().run();
            assertThat(pending.hasResult()).as("領域だけが変わった応答も返す").isTrue();
            var fresh = (CounterAgentController.CurrentResponse) ((ResponseEntity<?>) pending.getResult()).getBody();
            assertThat(fresh.session().testMode()).isEqualTo(domain);
            assertThat(fresh.version()).isNotEqualTo(old.version());
        }
    }

    @Test
    @DisplayName("🔴 預けた写しは、テストの回かどうかを受付に問い合わせて印を付ける（V123）")
    void intakeIsMarkedWhenTheSessionIsATest() {
        controller.idDocument(http, request());
        verify(sessions).markIntakeIfTest(sessionId, 4242L);
    }

    @Test
    @DisplayName("🔴 持ち主を確かめてから保存する（逆だと持ち主不明の写しが 1 枚残る）")
    void theOwnerIsCheckedBeforeAnythingIsStored() {
        controller.idDocument(http, request());

        InOrder order = inOrder(sessions, intake);
        order.verify(sessions).liveContext(sessionId, deviceId);
        order.verify(intake).save(anyString(), anyString(), anyString(), anyString(),
                any(), anyString(), any(), any());
        order.verify(sessions).attachIntake(sessionId, deviceId, 4242L);
    }

    @Test
    @DisplayName("🔴 別の端末の受付には 1 バイトも預けられない")
    void anotherDevicesSessionStoresNothing() {
        when(sessions.liveContext(sessionId, deviceId))
                .thenThrow(new ResourceNotFoundException("接客中の受付が見つかりません"));

        assertThatThrownBy(() -> controller.idDocument(http, request()))
                .isInstanceOf(ResourceNotFoundException.class);

        verify(intake, never()).save(any(), any(), any(), any(), any(), any(), any(), any());
        verify(sessions, never()).attachIntake(any(), any(), anyLong());
    }

    @Test
    @DisplayName("🔴 資格が無ければ 401。受付にも預かりにも触らない")
    void anUnknownDeviceIsTurnedAwayAtTheDoor() {
        when(devices.verify(anyString())).thenReturn(Optional.empty());

        assertThatThrownBy(() -> controller.idDocument(http, request()))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException) e).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);

        verifyNoInteractions(sessions);
        verifyNoInteractions(intake);
    }

    @Test
    @DisplayName("預かりは車号だけを手掛かりに、COUNTER 由来として入る（顧客はまだ決まっていない）")
    void theCopyIsFiledUnderThePlateAsCounterOrigin() {
        controller.idDocument(http, request());

        ArgumentCaptor<String> plate = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> source = ArgumentCaptor.forClass(String.class);
        verify(intake).save(plate.capture(), eq("FRONT"), eq("image/jpeg"), eq("AAEC"),
                eq("DRIVERS_LICENSE"), source.capture(), any(), eq(null));

        assertThat(plate.getValue()).isEqualTo("8888");
        assertThat(source.getValue()).isEqualTo(CustomerIdDocumentService.SOURCE_COUNTER);
    }

    @Test
    @DisplayName("🔴 責任者は受付を送った操作員（iPad 自身は誰でもない）")
    void theOperatorNotTheTabletIsRecordedAsTheActor() {
        controller.idDocument(http, request());

        ArgumentCaptor<CurrentActor> actor = ArgumentCaptor.forClass(CurrentActor.class);
        verify(intake).save(anyString(), anyString(), anyString(), anyString(),
                any(), anyString(), actor.capture(), any());

        assertThat(actor.getValue().operatorId()).isEqualTo(7L);
        assertThat(actor.getValue().name()).isEqualTo("架空 操作員");
    }

    @Test
    @DisplayName("iPad へ返すのは預かり番号と PENDING（読み取りはこの後 非同期）")
    void thePadIsToldToWaitForTheReading() {
        ResponseEntity<CounterAgentController.IdDocumentResponse> res =
                controller.idDocument(http, request());

        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(res.getBody().intakeId()).isEqualTo(4242L);
        assertThat(res.getBody().status()).isEqualTo("PENDING");
    }
}
