package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.AuthDTO;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.LoginAttemptService;
import com.scrapmetalrecycling.service.LoginLockService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * POST /auth/login の締め出しの応答（大王 2026-11-16 問答卡「全按推荐」・登録頁改版②）。
 * 画面は {@code lockScope} で「この端末だけ」「ID ごと」を言い分け、{@code remainingAttempts} で
 * 3 回目から「あと N 回」を出す。この形が崩れると画面は黙って旧い文言へ落ちる。
 */
@DisplayName("ログイン: 429 の lockScope と 401 の remainingAttempts")
class AuthControllerLoginLockTest {

    private AuthService authService;
    private LoginLockService lock;
    private AuthController controller;
    private MockHttpServletRequest http;

    @BeforeEach
    void setUp() {
        authService = mock(AuthService.class);
        lock = mock(LoginLockService.class);
        controller = new AuthController(authService, new LoginAttemptService(), null, null, null, null, lock);
        http = new MockHttpServletRequest();
        http.setRemoteAddr("10.0.0.5");
    }

    private AuthDTO.LoginRequest req(String code, String deviceId) {
        AuthDTO.LoginRequest r = new AuthDTO.LoginRequest();
        r.setLoginCode(code);
        r.setPassword("pw");
        r.setDeviceId(deviceId);
        return r;
    }

    @Test
    @DisplayName("止まっている端末からは照合せず 429・lockScope=DEVICE・分は切り上げ")
    void blockedDeviceGets429WithoutCheckingPassword() {
        when(lock.check("tanaka", "d:counter-pc-01")).thenReturn(new LoginLockService.Gate(LoginLockService.Scope.DEVICE, 61));
        ResponseEntity<?> res = controller.login(req("Tanaka", "counter-pc-01"), http);
        assertThat(res.getStatusCode().value()).isEqualTo(429);
        Map<?, ?> body = (Map<?, ?>) res.getBody();
        assertThat(body.get("lockScope")).isEqualTo("DEVICE");
        assertThat(body.get("retryAfterSeconds")).isEqualTo(61L);
        assertThat(body.get("error").toString()).contains("2分後");
        verify(authService, never()).login(any());
    }

    @Test
    @DisplayName("この失敗で錠が下りたら、401 ではなくその場で 429・lockScope=ACCOUNT")
    void failureThatLocksReturns429() {
        when(lock.check(any(), any())).thenReturn(new LoginLockService.Gate(null, 0));
        when(authService.login(any())).thenThrow(new IllegalArgumentException("ログインIDまたはパスワードが違います"));
        when(lock.recordFailure("tanaka", "ip:10.0.0.5"))
                .thenReturn(new LoginLockService.Failure(true, LoginLockService.Scope.ACCOUNT, 900, 0));
        ResponseEntity<?> res = controller.login(req("tanaka", null), http);
        assertThat(res.getStatusCode().value()).isEqualTo(429);
        assertThat(((Map<?, ?>) res.getBody()).get("lockScope")).isEqualTo("ACCOUNT");
    }

    @Test
    @DisplayName("ふつうの失敗は 401・remainingAttempts つき（ID が在っても無くても同じ形）")
    void ordinaryFailureCarriesRemaining() {
        when(lock.check(any(), any())).thenReturn(new LoginLockService.Gate(null, 0));
        when(authService.login(any())).thenThrow(new IllegalArgumentException("ログインIDまたはパスワードが違います"));
        when(lock.recordFailure(any(), any())).thenReturn(new LoginLockService.Failure(false, null, 0, 2));
        ResponseEntity<?> res = controller.login(req("no-such-id", "counter-pc-01"), http);
        assertThat(res.getStatusCode().value()).isEqualTo(401);
        assertThat(((Map<?, ?>) res.getBody()).get("remainingAttempts")).isEqualTo(2);
    }

    @Test
    @DisplayName("入れたらその端末の回数を消す。端末鍵は前段の X-Real-IP を読む")
    void successClearsDevice() {
        when(lock.check(any(), any())).thenReturn(new LoginLockService.Gate(null, 0));
        when(authService.login(any())).thenReturn(AuthDTO.LoginResponse.builder().token("t").build());
        http.addHeader("X-Real-IP", "203.0.113.7");
        ResponseEntity<?> res = controller.login(req("tanaka", null), http);
        assertThat(res.getStatusCode().value()).isEqualTo(200);
        verify(lock).recordSuccess("tanaka", "ip:203.0.113.7");
    }
}
