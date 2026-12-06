package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.AuthDTO.LoginRequest;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.util.JwtUtil;
import io.jsonwebtoken.Claims;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.when;

/**
 * ログイン中に管理者が降格・停止を commit しても、旧い権限に新しい世代を付けたトークンを出さない
 * （裁定 305〔仮番〕・PR #1800 Codex P1）。
 * 世代を先に読み、役割・有効は後で読み直す。ここでは「世代を読んだ瞬間に降格が commit された」を模す。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ログイン: 世代を先に読み、役割は後で読む（旧い役割＋新しい世代を出さない）")
class AuthLoginEpochOrderTest {

    private static final String SECRET = "unit-test-secret-key-0123456789abcdef";

    @Mock
    private OperatorMapper operatorMapper;
    @Mock
    private AuthTokenEpochService tokenEpochService;
    @Mock
    private OperatorSessionService sessionService;

    private AuthService authService;
    private final AtomicBoolean changed = new AtomicBoolean(false);

    private Operator op(String role, boolean active) {
        return Operator.builder().id(7L).name("試験 花子").loginCode("test-hanako")
                .passwordHash(new BCryptPasswordEncoder().encode("pw-for-unit-test"))
                .role(role).active(active).mustChangePassword(false).build();
    }

    @BeforeEach
    void setUp() {
        authService = new AuthService(operatorMapper, tokenEpochService, new LoginAttemptService(), SECRET, 3600000L, true);
        authService.setOperatorSessionService(sessionService);
        when(tokenEpochService.currentFresh()).thenReturn(1L);
        when(operatorMapper.updateById(any(Operator.class))).thenReturn(1);
        // 最初の検索では ADMIN。世代を読んだ瞬間に「降格＋世代上げ」が commit された、とする
        when(operatorMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(op("ADMIN", true));
        when(sessionService.epochOf(anyLong())).thenAnswer(inv -> { changed.set(true); return 2L; });
    }

    private LoginRequest req() {
        LoginRequest r = new LoginRequest();
        r.setLoginCode("test-hanako");
        r.setPassword("pw-for-unit-test");
        return r;
    }

    @Test
    @DisplayName("降格が世代の読みと同時に commit → トークンは新しい役割（OPERATOR）と新しい世代")
    void demotedDuringLogin() {
        when(operatorMapper.selectById(7L)).thenAnswer(inv -> changed.get() ? op("OPERATOR", true) : op("ADMIN", true));
        String token = authService.login(req()).getToken();
        Claims c = authService.getJwtUtil().parseToken(token);
        assertThat(JwtUtil.operatorEpochOf(c)).isEqualTo(2L);
        assertThat(c.get("role", String.class)).as("旧い ADMIN に新しい世代を付けない").isEqualTo("OPERATOR");
    }

    @Test
    @DisplayName("停止が世代の読みと同時に commit → ログインは失敗（新しい世代のトークンを出さない）")
    void deactivatedDuringLogin() {
        when(operatorMapper.selectById(7L)).thenAnswer(inv -> changed.get() ? op("ADMIN", false) : op("ADMIN", true));
        assertThatThrownBy(() -> authService.login(req()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage(AuthService.LOGIN_FAILED_MESSAGE);
    }
}
