package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("財務 action PIN verifier")
class CashActionPinVerifierTest {

    private static final CurrentActor ACTOR =
            new CurrentActor(41L, "cash-op", "現金担当", "OPERATOR", Set.of());

    @Test
    @DisplayName("既に lock 中なら PIN を照合せず 429 にする")
    void lockedActorFailsBeforePinComparison() {
        AuthService auth = mock(AuthService.class);
        LoginAttemptService attempts = mock(LoginAttemptService.class);
        when(attempts.isBlocked("pin:41")).thenReturn(true);
        when(attempts.getRemainingLockMinutes("pin:41")).thenReturn(12L);

        CashActionPinVerifier verifier = new CashActionPinVerifier(auth, attempts);

        assertThatThrownBy(() -> verifier.verify(ACTOR, "1234"))
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code())
                .isEqualTo("CASH_PIN_LOCKED");
        verify(auth, never()).verifyPin(41L, "1234");
    }

    @Test
    @DisplayName("誤 PIN は既存 counter に一回記録して 401 にする")
    void wrongPinRecordsFailureAndReturnsUnauthorized() {
        AuthService auth = mock(AuthService.class);
        LoginAttemptService attempts = mock(LoginAttemptService.class);
        when(auth.verifyPin(41L, "9999")).thenReturn(false);

        CashActionPinVerifier verifier = new CashActionPinVerifier(auth, attempts);

        assertThatThrownBy(() -> verifier.verify(ACTOR, "9999"))
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code())
                .isEqualTo("CASH_PIN_INVALID");
        verify(attempts).recordFailure("pin:41");
    }

    @Test
    @DisplayName("正 PIN は既存 counter を reset する")
    void correctPinResetsCounter() {
        AuthService auth = mock(AuthService.class);
        LoginAttemptService attempts = mock(LoginAttemptService.class);
        when(auth.verifyPin(41L, "1234")).thenReturn(true);

        new CashActionPinVerifier(auth, attempts).verify(ACTOR, "1234");

        verify(attempts).recordSuccess("pin:41");
    }
}
