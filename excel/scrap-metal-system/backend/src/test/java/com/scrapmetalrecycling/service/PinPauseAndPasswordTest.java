package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.entity.PinPolicy;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.mapper.PinPolicyMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyShort;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

/**
 * V52: 関所の一時停止と、PIN の代わりのパスワード（どちらも大王裁定 2026-08-22 夜）。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("PIN の一時停止 / パスワード代替（V52）")
class PinPauseAndPasswordTest {

    @Mock private PinPolicyMapper pinPolicyMapper;
    @Mock private OperatorMapper operatorMapper;
    @Mock private AuthTokenEpochService tokenEpochService;

    private PinPolicyService policyService;
    private AuthService authService;
    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder();

    @BeforeEach
    void setUp() {
        policyService = new PinPolicyService(pinPolicyMapper);
        authService = new AuthService(operatorMapper, tokenEpochService,
                new LoginAttemptService(), "unit-test-secret-key-0123456789abcdef", 3600000L, true);
    }

    private PinPolicy row(LocalDateTime pausedUntil) {
        return PinPolicy.builder().id((short) 1)
                .protectedPaths(new String[]{"/cash"})
                .idleLockSeconds(180).pinMaxAgeDays(10)
                .pausedUntil(pausedUntil).build();
    }

    // ------------------------------------------------------------------
    @Nested
    @DisplayName("一時停止は「時刻」で決まる（戻し忘れても自動で復帰する）")
    class Pause {

        @Test
        @DisplayName("停止していなければ稼働中")
        void notPausedByDefault() {
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenReturn(row(null));
            assertThat(policyService.isPaused()).isFalse();
        }

        @Test
        @DisplayName("期限が未来なら停止中")
        void futureMeansPaused() {
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenReturn(row(LocalDateTime.now().plusMinutes(30)));
            assertThat(policyService.isPaused()).isTrue();
        }

        @Test
        @DisplayName("🔴 期限が過ぎていれば、誰も触らなくても稼働へ戻る")
        void expiredMeansRunning() {
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenReturn(row(LocalDateTime.now().minusSeconds(1)));
            assertThat(policyService.isPaused()).isFalse();
        }

        @Test
        @DisplayName("停止すると期限が今から N 時間後に入る")
        void pauseStampsDeadline() {
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenReturn(row(null));
            PinPolicy p = policyService.pause(4, "makoto");
            assertThat(p.getPausedUntil())
                    .isAfter(LocalDateTime.now().plusHours(3).plusMinutes(59))
                    .isBefore(LocalDateTime.now().plusHours(4).plusMinutes(1));
            assertThat(p.getPausedBy()).isEqualTo("makoto");
        }

        @Test
        @DisplayName("🔴 上限を超える停止は受け付けない（実質「保護をやめる」になるため）")
        void refusesTooLong() {
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenReturn(row(null));
            assertThatThrownBy(() -> policyService.pause(PinPolicyService.PAUSE_MAX_HOURS + 1, "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> policyService.pause(0, "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("🔴 解除は UpdateWrapper で NULL を書く（updateById だと黙って無視される）")
        void resumeWritesNullExplicitly() {
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenReturn(row(LocalDateTime.now().plusHours(1)));

            policyService.resume("makoto");

            // MyBatis Plus の updateById は null 列を SET 句から落とす既知の罠。
            // 解除は「NULL を書く」操作なので updateById では成立しない。
            verify(pinPolicyMapper).update(isNull(), any());
        }

        @Test
        @DisplayName("⚠️ 方針の保存は停止の状態を巻き込まない")
        void savingPolicyKeepsPauseState() {
            LocalDateTime until = LocalDateTime.now().plusHours(2);
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenReturn(row(until));

            PinPolicy saved = policyService.save(java.util.List.of("/cash"), 180, 10, "makoto");

            assertThat(saved.getPausedUntil()).isEqualTo(until);
        }
    }

    // ------------------------------------------------------------------
    @Nested
    @DisplayName("PIN の代わりのログインパスワード")
    class PasswordFallback {

        private Operator op(String rawPassword) {
            return Operator.builder().id(1L).loginCode("tanaka").name("田中")
                    .passwordHash(bcrypt.encode(rawPassword))
                    .pinHash(bcrypt.encode("1234")).build();
        }

        @Test
        @DisplayName("正しいパスワードなら通る")
        void correctPasswordPasses() {
            when(operatorMapper.selectById(anyLong())).thenReturn(op("correct-pw"));
            assertThat(authService.verifyPinByPassword(1L, "correct-pw", "/cash")).isTrue();
        }

        @Test
        @DisplayName("違うパスワードは通らない")
        void wrongPasswordFails() {
            when(operatorMapper.selectById(anyLong())).thenReturn(op("correct-pw"));
            assertThat(authService.verifyPinByPassword(1L, "wrong", "/cash")).isFalse();
        }

        @Test
        @DisplayName("🔴 空・null では通らない（未入力が素通りにならない）")
        void emptyNeverPasses() {
            when(operatorMapper.selectById(anyLong())).thenReturn(op("correct-pw"));
            assertThat(authService.verifyPinByPassword(1L, null, "/cash")).isFalse();
            assertThat(authService.verifyPinByPassword(1L, "", "/cash")).isFalse();
        }

        @Test
        @DisplayName("存在しない操作員は false（例外にしない）")
        void unknownOperatorIsFalse() {
            when(operatorMapper.selectById(anyLong())).thenReturn(null);
            assertThat(authService.verifyPinByPassword(999L, "whatever", "/cash")).isFalse();
        }

        @Test
        @DisplayName("⚠️ PIN 未設定でもパスワードは通る（PIN の有無と独立した経路）")
        void worksEvenWithoutPin() {
            Operator noPin = Operator.builder().id(1L).loginCode("tanaka")
                    .passwordHash(bcrypt.encode("pw")).pinHash(null).build();
            when(operatorMapper.selectById(anyLong())).thenReturn(noPin);
            assertThat(authService.verifyPinByPassword(1L, "pw", "/cash")).isTrue();
        }

        @Test
        @DisplayName("🔴 PIN の照合そのものは変わっていない（パスワードで PIN が通るようにはしない）")
        void pinVerificationUnchanged() {
            when(operatorMapper.selectById(anyLong())).thenReturn(op("correct-pw"));
            // パスワードを PIN 欄へ入れても PIN としては通らない
            assertThat(authService.verifyPin(1L, "correct-pw")).isFalse();
            assertThat(authService.verifyPin(1L, "1234")).isTrue();
        }
    }
}
