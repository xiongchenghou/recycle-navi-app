package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.AuthDTO.LoginRequest;
import com.scrapmetalrecycling.dto.AuthDTO.LoginResponse;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.mapper.OperatorMapper;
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

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * ログインID(login_code)方式のログインと、失敗メッセージ統一の検証。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class AuthServiceTest {

    private static final String SECRET = "unit-test-secret-key-0123456789abcdef";

    @Mock
    private OperatorMapper operatorMapper;

    /** V44: 発行時にトークン世代を載せる。既定 1（クレーム無しの旧トークンと同じ世代） */
    @Mock
    private AuthTokenEpochService tokenEpochService;

    private AuthService authService;

    private Operator activeOperator;

    @BeforeEach
    void setUp() {
        authService = new AuthService(operatorMapper, tokenEpochService, new LoginAttemptService(), SECRET, 3600000L, true);
        activeOperator = Operator.builder()
                .id(1L)
                .name("田中 太郎")
                .loginCode("tanaka")
                .passwordHash(new BCryptPasswordEncoder().encode("password123"))
                .role("OPERATOR")
                .active(true)
                .mustChangePassword(false)
                .build();
    }

    @Nested
    @DisplayName("login_code ログイン")
    class LoginCodeTests {

        @Test
        @DisplayName("正しい loginCode + パスワードでログイン成功")
        void loginWithCode() {
            when(operatorMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(activeOperator);
            when(operatorMapper.updateById(any(Operator.class))).thenReturn(1);

            LoginResponse res = authService.login(new LoginRequest("tanaka", null, "password123"));

            assertThat(res.getToken()).isNotBlank();
            assertThat(res.getOperatorId()).isEqualTo(1L);
            assertThat(res.getOperatorName()).isEqualTo("田中 太郎");
        }

        @Test
        @DisplayName("loginCode は trim + 小文字化される")
        void loginCodeNormalized() {
            when(operatorMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(activeOperator);
            when(operatorMapper.updateById(any(Operator.class))).thenReturn(1);

            LoginResponse res = authService.login(new LoginRequest("  TANAKA ", null, "password123"));
            assertThat(res.getOperatorId()).isEqualTo(1L);
        }

        @Test
        @DisplayName("【復審 003 P1-06】ログインは currentFresh() を使う（current() は呼ばない）")
        void loginUsesFreshEpochNotCache() {
            // reset 直後 30 秒の窓でこのインスタンスがまだ古い世代をキャッシュしていると、
            // 今まさに発行する新しいトークンに古い（もう無効の）世代を刻んでしまう——
            // 「ログインした瞬間に無効なトークンが発行される」という壊れ方を防ぐ。
            when(operatorMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(activeOperator);
            when(operatorMapper.updateById(any(Operator.class))).thenReturn(1);
            when(tokenEpochService.currentFresh()).thenReturn(5L);

            authService.login(new LoginRequest("tanaka", null, "password123"));

            org.mockito.Mockito.verify(tokenEpochService).currentFresh();
            org.mockito.Mockito.verify(tokenEpochService, org.mockito.Mockito.never()).current();
        }

        @Test
        @DisplayName("旧クライアント互換: operatorId でもログイン可能")
        void legacyOperatorIdStillWorks() {
            when(operatorMapper.selectById(1L)).thenReturn(activeOperator);
            when(operatorMapper.updateById(any(Operator.class))).thenReturn(1);

            LoginResponse res = authService.login(new LoginRequest(null, 1L, "password123"));
            assertThat(res.getOperatorId()).isEqualTo(1L);
        }
    }

    @Nested
    @DisplayName("失敗メッセージの統一（ユーザー列挙対策）")
    class UnifiedFailureMessageTests {

        @Test
        @DisplayName("存在しない loginCode → 統一メッセージ")
        void unknownCode() {
            when(operatorMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null);
            assertThatThrownBy(() -> authService.login(new LoginRequest("ghost", null, "x")))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessage(AuthService.LOGIN_FAILED_MESSAGE);
        }

        @Test
        @DisplayName("無効化アカウント → 統一メッセージ（無効と悟らせない）")
        void inactiveAccount() {
            activeOperator.setActive(false);
            when(operatorMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(activeOperator);
            assertThatThrownBy(() -> authService.login(new LoginRequest("tanaka", null, "password123")))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessage(AuthService.LOGIN_FAILED_MESSAGE);
        }

        @Test
        @DisplayName("パスワード不一致 → 統一メッセージ")
        void wrongPassword() {
            when(operatorMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(activeOperator);
            assertThatThrownBy(() -> authService.login(new LoginRequest("tanaka", null, "wrong")))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessage(AuthService.LOGIN_FAILED_MESSAGE);
        }

        @Test
        @DisplayName("loginCode も operatorId も無し → 統一メッセージ")
        void emptyRequest() {
            assertThatThrownBy(() -> authService.login(new LoginRequest(null, null, "x")))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessage(AuthService.LOGIN_FAILED_MESSAGE);
        }
    }
}
