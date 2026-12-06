package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.CounterShiftService.EntryStatus;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CounterTestScanService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Choice;
import com.scrapmetalrecycling.service.RegisteredTerminalService.CodeKind;
import com.scrapmetalrecycling.util.CounterJoinAttemptLimiter;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.*;

/**
 * 固定端末の登録（V166）で平板が使う 3 つの口（{@code /enter}・{@code /code}・{@code /enroll}）。
 * どれも資格なしで入れるので、<b>総当たりの数え方</b>と<b>応答の形</b>をここで釘付けする。
 */
@DisplayName("カウンター: 固定端末の入口（鍵・6 桁・登録）")
class CounterAgentTerminalEntryTest {

    private CounterShiftService shifts;
    private RegisteredTerminalService registry;
    private CounterJoinAttemptLimiter limiter;
    private CounterAgentController controller;
    private HttpServletRequest http;
    private final AtomicLong now = new AtomicLong(0);

    @BeforeEach
    void setup() {
        shifts = mock(CounterShiftService.class);
        registry = mock(RegisteredTerminalService.class);
        limiter = new CounterJoinAttemptLimiter();
        controller = controllerWith(limiter);
        http = mock(HttpServletRequest.class);
        when(http.getRemoteAddr()).thenReturn("10.0.0.1");
        when(registry.peekCode(anyString(), any())).thenReturn(Optional.empty());
        when(shifts.join(any())).thenReturn(Optional.empty());
    }

    private CounterAgentController controllerWith(CounterJoinAttemptLimiter l) {
        return new CounterAgentController(mock(CounterDeviceService.class), mock(CounterSessionService.class),
                mock(CounterSignatureService.class), mock(CustomerIdDocumentIntakeService.class), shifts,
                mock(CounterTestScanService.class), registry, l, 25_000L, now::get);
    }

    private static CounterShiftService.Joined joined(String name, String mode) {
        var row = new CounterDeviceService.DeviceRow(UUID.randomUUID(), name, "PRIMARY", "ACTIVE",
                LocalDateTime.now(), "登録端末", null, null, null, null, null);
        return new CounterShiftService.Joined(new CounterDeviceService.IssuedDevice(row, "資格の平文"), mode);
    }

    private static HttpStatus status(Throwable t) {
        return HttpStatus.valueOf(((ResponseStatusException) t).getStatusCode().value());
    }

    private void wrongCode() {
        assertThatThrownBy(() -> controller.code(new CounterAgentController.CodeRequest("000000"), http))
                .satisfies(t -> assertThat(status(t)).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    @DisplayName("🔴 鍵で入る: 開いていれば資格と名前、まだなら WAITING。知らない鍵は 401（平板は鍵を消す）")
    void enterWithKey() {
        UUID id = UUID.randomUUID();
        var en = new RegisteredTerminalService.Enrolled(null, id, "受付1", null);
        when(shifts.enterWithKey("term1.ok")).thenReturn(
                new CounterShiftService.Entry(EntryStatus.OPEN, joined("受付1", "LIVE"), en));
        var res = controller.enter(new CounterAgentController.EnterRequest("term1.ok"));
        assertThat(res.status()).isEqualTo("OPEN");
        assertThat(res.credential()).isEqualTo("資格の平文");
        assertThat(res.deviceName()).isEqualTo("受付1");
        assertThat(res.todayOnly()).isFalse();
        assertThat(res.terminalKey()).isNull();

        when(shifts.enterWithKey("term1.wait")).thenReturn(new CounterShiftService.Entry(EntryStatus.WAITING, null, en));
        assertThat(controller.enter(new CounterAgentController.EnterRequest("term1.wait")).status()).isEqualTo("WAITING");

        when(shifts.enterWithKey("term1.bad")).thenReturn(new CounterShiftService.Entry(EntryStatus.NOT_REGISTERED, null, null));
        assertThatThrownBy(() -> controller.enter(new CounterAgentController.EnterRequest("term1.bad")))
                .satisfies(t -> {
                    assertThat(status(t)).isEqualTo(HttpStatus.UNAUTHORIZED);
                    assertThat(((ResponseStatusException) t).getReason()).isEqualTo("NOT_REGISTERED");
                });
    }

    @Test
    @DisplayName("🔴 鍵の外れは総当たりの数に入らない（同じ店の平板どうしで 6 桁を締め出さない）")
    void wrongKeysDoNotCountAsFailures() {
        when(shifts.enterWithKey(anyString())).thenReturn(new CounterShiftService.Entry(EntryStatus.NOT_REGISTERED, null, null));
        for (int i = 0; i < 10; i++) {
            assertThatThrownBy(() -> controller.enter(new CounterAgentController.EnterRequest("term1.bad")));
        }
        assertThat(limiter.allowed("10.0.0.1", now.get())).isTrue();
    }

    @Test
    @DisplayName("🔴 登録のコード・今日だけのコードは CHOOSE（まだ使わない・失敗に数えない）")
    void registerCodeAsksToChoose() {
        when(registry.peekCode("OCR", "111111")).thenReturn(Optional.of(CodeKind.REGISTER));
        when(registry.peekCode("OCR", "222222")).thenReturn(Optional.of(CodeKind.TODAY));

        var reg = controller.code(new CounterAgentController.CodeRequest("111111"), http);
        assertThat(reg.status()).isEqualTo("CHOOSE");
        assertThat(reg.codeKind()).isEqualTo("REGISTER");
        assertThat(reg.credential()).isNull();
        assertThat(controller.code(new CounterAgentController.CodeRequest("222222"), http).codeKind()).isEqualTo("TODAY");

        verify(shifts, never()).enroll(any(), any(), any());
        verify(shifts, never()).join(any());
        // 選ばせる応答は外れではない —— 何度出しても締め出さない
        for (int i = 0; i < 6; i++) controller.code(new CounterAgentController.CodeRequest("111111"), http);
        assertThat(limiter.allowed("10.0.0.1", now.get())).isTrue();
    }

    @Test
    @DisplayName("鍵の作り直しのコードはその場で鍵を替えて入る（選ばせない）")
    void rekeyCodeEntersAtOnce() {
        when(registry.peekCode("OCR", "333333")).thenReturn(Optional.of(CodeKind.REKEY));
        var en = new RegisteredTerminalService.Enrolled(CodeKind.REKEY, UUID.randomUUID(), "受付1", "term1.new");
        when(shifts.enroll(eq("333333"), any(), isNull()))
                .thenReturn(new CounterShiftService.Entry(EntryStatus.OPEN, joined("受付1", "LIVE"), en));
        var res = controller.code(new CounterAgentController.CodeRequest("333333"), http);
        assertThat(res.status()).isEqualTo("OPEN");
        assertThat(res.terminalKey()).isEqualTo("term1.new");
        assertThat(res.terminalName()).isEqualTo("受付1");
    }

    @Test
    @DisplayName("テストの回のコードは今までどおり入る（今日だけの扱い）")
    void testShiftCodeStillJoins() {
        when(shifts.join("444444")).thenReturn(Optional.of(joined("1 台目", "TEST")));
        var res = controller.code(new CounterAgentController.CodeRequest("444444"), http);
        assertThat(res.status()).isEqualTo("OPEN");
        assertThat(res.mode()).isEqualTo("TEST");
        assertThat(res.todayOnly()).isTrue();
    }

    @Test
    @DisplayName("🔴 違うコードは 404 で数える。5 回で 429、制限中は正しいコードでも照合しない")
    void wrongCodesAreRateLimited() {
        for (int i = 0; i < 5; i++) wrongCode();
        when(registry.peekCode("OCR", "111111")).thenReturn(Optional.of(CodeKind.REGISTER));
        assertThatThrownBy(() -> controller.code(new CounterAgentController.CodeRequest("111111"), http))
                .satisfies(t -> assertThat(status(t)).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
        assertThatThrownBy(() -> controller.enroll(new CounterAgentController.EnrollRequest("111111", "REGISTER", "受付1"), http))
                .satisfies(t -> assertThat(status(t)).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
        verify(registry, times(5)).peekCode(anyString(), any());
        verify(shifts, never()).enroll(any(), any(), any());
    }

    @Test
    @DisplayName("🔴 総当たりの入れ物は旧来の /join と共有（口を替えれば 5 回ずつ試せる、にしない）")
    void limiterIsSharedWithJoin() {
        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> controller.join(new CounterAgentController.JoinRequest("000000"), http));
        }
        wrongCode();
        wrongCode();
        assertThatThrownBy(() -> controller.code(new CounterAgentController.CodeRequest("000000"), http))
                .satisfies(t -> assertThat(status(t)).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
    }

    @Test
    @DisplayName("🔴 登録: REGISTER を選べば登録、それ以外は今日だけ。使えないコードは 404 で数える・同名は 409・今日だけのコードで登録は 403")
    void enrollMapsChoiceAndErrors() {
        var en = new RegisteredTerminalService.Enrolled(CodeKind.REGISTER, UUID.randomUUID(), "受付1", "term1.key");
        when(shifts.enroll("111111", Choice.REGISTER, "受付1"))
                .thenReturn(new CounterShiftService.Entry(EntryStatus.WAITING, null, en));
        var res = controller.enroll(new CounterAgentController.EnrollRequest("111111", "REGISTER", "受付1"), http);
        assertThat(res.status()).isEqualTo("WAITING");
        assertThat(res.terminalKey()).isEqualTo("term1.key");
        assertThat(res.terminalName()).isEqualTo("受付1");

        when(shifts.enroll("222222", Choice.TODAY, "臨時")).thenThrow(new RegisteredTerminalService.NoSuchCodeException());
        assertThatThrownBy(() -> controller.enroll(new CounterAgentController.EnrollRequest("222222", "anything", "臨時"), http))
                .satisfies(t -> assertThat(status(t)).isEqualTo(HttpStatus.NOT_FOUND));

        when(shifts.enroll("333333", Choice.REGISTER, "受付1")).thenThrow(new RegisteredTerminalService.DuplicateNameException("受付1"));
        assertThatThrownBy(() -> controller.enroll(new CounterAgentController.EnrollRequest("333333", "REGISTER", "受付1"), http))
                .satisfies(t -> assertThat(status(t)).isEqualTo(HttpStatus.CONFLICT));

        when(shifts.enroll("444444", Choice.REGISTER, "受付1")).thenThrow(new RegisteredTerminalService.NotAllowedException("x"));
        assertThatThrownBy(() -> controller.enroll(new CounterAgentController.EnrollRequest("444444", "REGISTER", "受付1"), http))
                .satisfies(t -> assertThat(status(t)).isEqualTo(HttpStatus.FORBIDDEN));

        // 404 だけが数えられている（409・403 は打ったコード自体は正しい）
        for (int i = 0; i < 4; i++) wrongCode();
        assertThatThrownBy(() -> controller.code(new CounterAgentController.CodeRequest("000000"), http))
                .satisfies(t -> assertThat(status(t)).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
    }

    @Test
    @DisplayName("今日だけで入れば todayOnly=true・鍵は返さない")
    void todayEnrollReturnsNoKey() {
        var en = new RegisteredTerminalService.Enrolled(CodeKind.TODAY, null, null, null);
        when(shifts.enroll("222222", Choice.TODAY, "臨時：受付"))
                .thenReturn(new CounterShiftService.Entry(EntryStatus.OPEN, joined("臨時：受付", "LIVE"), en));
        var res = controller.enroll(new CounterAgentController.EnrollRequest("222222", "TODAY", "臨時：受付"), http);
        assertThat(res.todayOnly()).isTrue();
        assertThat(res.terminalKey()).isNull();
        assertThat(res.deviceName()).isEqualTo("臨時：受付");
        assertThat(res.terminalName()).isNull();
    }

    @Test
    @DisplayName("🔴 回が満員なら 6 桁（/code）でも今日だけ（/enroll）でも 429 と「事務所に声をかけて」（A #981）")
    void fullShiftIs429OnBothCodePaths() {
        when(shifts.join("333333")).thenThrow(new CounterShiftService.ShiftFullException());
        assertThatThrownBy(() -> controller.code(new CounterAgentController.CodeRequest("333333"), http))
                .satisfies(t -> {
                    assertThat(status(t)).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                    assertThat(((ResponseStatusException) t).getReason()).contains("事務所");
                });
        when(shifts.enroll(eq("444444"), any(), any())).thenThrow(new CounterShiftService.ShiftFullException());
        assertThatThrownBy(() -> controller.enroll(new CounterAgentController.EnrollRequest("444444", "TODAY", "臨時：受付"), http))
                .satisfies(t -> assertThat(status(t)).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
    }
}
