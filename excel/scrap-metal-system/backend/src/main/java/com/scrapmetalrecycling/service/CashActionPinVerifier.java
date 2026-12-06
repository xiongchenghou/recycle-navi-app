package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** Verifies a current actor's own action PIN using the existing shared rate-limit key. */
@Service
public class CashActionPinVerifier {

    private final AuthService authService;
    private final LoginAttemptService loginAttemptService;

    public CashActionPinVerifier(AuthService authService, LoginAttemptService loginAttemptService) {
        this.authService = authService;
        this.loginAttemptService = loginAttemptService;
    }

    public void verify(CurrentActor actor, String pin) {
        if (actor == null || actor.operatorId() == null) {
            throw new CashControlException(HttpStatus.UNAUTHORIZED, "CASH_AUTH_REQUIRED",
                    "有効な操作員の認証が必要です");
        }
        String key = "pin:" + actor.operatorId();
        if (loginAttemptService.isBlocked(key)) {
            long minutes = loginAttemptService.getRemainingLockMinutes(key);
            throw new CashControlException(HttpStatus.TOO_MANY_REQUESTS, "CASH_PIN_LOCKED",
                    "PIN の入力を" + minutes + "分間停止しています");
        }
        if (!authService.verifyPin(actor.operatorId(), pin)) {
            loginAttemptService.recordFailure(key);
            throw new CashControlException(HttpStatus.UNAUTHORIZED, "CASH_PIN_INVALID",
                    "PIN が正しくありません");
        }
        loginAttemptService.recordSuccess(key);
    }
}
