package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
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

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyShort;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

/**
 * PIN を実時間の関所にした V51 の守衛（大王裁定 2026-08-22 夜）。
 *
 * <p>守るのは 4 つ:
 * ①方針が読めないときに<b>保護が消えない</b>（fail-closed）
 * ②パスの正規化（前端の突き合わせは小文字・前置スラッシュ前提）
 * ③PIN の寿命（既定 10 日）の判定と、起点不明を期限切れにしない扱い
 * ④他人の PIN を消せるのは PIN_RESET を持つ者だけ／消すだけで新しい PIN を決めない</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("PIN 実時間関所（V51）")
class PinRealtimePolicyTest {

    @Mock private PinPolicyMapper pinPolicyMapper;
    @Mock private OperatorMapper operatorMapper;
    @Mock private AuthTokenEpochService tokenEpochService;

    private PinPolicyService policyService;
    private AuthService authService;

    /**
     * 前後端の通信が失敗したときに使う既定値は、片側だけ直すと画面とAPIで保護範囲が割れる。
     * 実行時に片方をもう片方へ依存させず、ビルド時の対照守衛で差分を止める。
     */
    @Test
    @DisplayName("前後端のPIN既定パス・施錠秒数・有効日数が完全一致する")
    void frontendAndBackendFallbacksStayIdentical() throws IOException {
        Path frontendPolicy = Path.of("..", "frontend", "src", "pinProtectedRoutes.ts").normalize();
        String source = Files.readString(frontendPolicy, StandardCharsets.UTF_8);

        Matcher pathBlock = Pattern.compile(
                "export const DEFAULT_PIN_PROTECTED_PATHS\\s*=\\s*\\[(.*?)]\\s*as const",
                Pattern.DOTALL).matcher(source);
        assertThat(pathBlock.find()).as("frontend PIN path fallback exists").isTrue();

        List<String> frontendPaths = new ArrayList<>();
        Matcher quotedPath = Pattern.compile("['\\\"]([^'\\\"]+)['\\\"]").matcher(pathBlock.group(1));
        while (quotedPath.find()) frontendPaths.add(quotedPath.group(1));

        assertThat(frontendPaths).containsExactlyElementsOf(PinPolicyService.DEFAULT_PROTECTED_PATHS);
        assertThat(readFrontendInt(source, "DEFAULT_IDLE_LOCK_SECONDS"))
                .isEqualTo(PinPolicyService.DEFAULT_IDLE_LOCK_SECONDS);
        assertThat(readFrontendInt(source, "DEFAULT_PIN_MAX_AGE_DAYS"))
                .isEqualTo(PinPolicyService.DEFAULT_PIN_MAX_AGE_DAYS);
    }

    private static int readFrontendInt(String source, String constant) {
        Matcher matcher = Pattern.compile(
                "export const " + Pattern.quote(constant) + "\\s*=\\s*(\\d+)").matcher(source);
        assertThat(matcher.find()).as("frontend constant %s exists", constant).isTrue();
        return Integer.parseInt(matcher.group(1));
    }

    @BeforeEach
    void setUp() {
        policyService = new PinPolicyService(pinPolicyMapper);
        authService = new AuthService(operatorMapper, tokenEpochService,
                new LoginAttemptService(), "unit-test-secret-key-0123456789abcdef", 3600000L, true);
    }

    // ------------------------------------------------------------------
    @Nested
    @DisplayName("① 方針が読めなくても保護は消えない（fail-closed）")
    class FailClosed {

        @Test
        @DisplayName("行が無いときは既定の11本で守る（空リストを返さない）")
        void missingRowFallsBackToDefaults() {
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenReturn(null);

            PinPolicy p = policyService.get();

            assertThat(PinPolicyService.asList(p))
                    .containsExactlyElementsOf(PinPolicyService.DEFAULT_PROTECTED_PATHS)
                    .contains("/cash", "/ledger", "/customers");
            assertThat(p.getIdleLockSeconds()).isEqualTo(180);
            assertThat(p.getPinMaxAgeDays()).isEqualTo(10);
        }

        @Test
        @DisplayName("DB が例外を投げても既定の11本で守る（保護ゼロで開かない）")
        void databaseFailureStillProtects() {
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenThrow(new RuntimeException("接続できません"));

            PinPolicy p = policyService.get();

            assertThat(PinPolicyService.asList(p)).hasSize(11).contains("/cash");
        }

        @Test
        @DisplayName("行はあるが列がNULLでも、その列だけ既定へ倒す")
        void nullColumnsFallBackIndividually() {
            when(pinPolicyMapper.selectPolicyRow(anyShort()))
                    .thenReturn(PinPolicy.builder().id((short) 1).build());

            PinPolicy p = policyService.get();

            assertThat(PinPolicyService.asList(p)).hasSize(11);
            assertThat(p.getIdleLockSeconds()).isEqualTo(180);
            assertThat(p.getPinMaxAgeDays()).isEqualTo(10);
        }

        @Test
        @DisplayName("⚠️ 大王が空にしたときは空を返す（既定で埋め戻さない＝設定を無視しない）")
        void deliberatelyEmptyListIsHonoured() {
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenReturn(PinPolicy.builder()
                    .id((short) 1).protectedPaths(new String[0])
                    .idleLockSeconds(180).pinMaxAgeDays(10).build());

            assertThat(PinPolicyService.asList(policyService.get())).isEmpty();
        }
    }

    // ------------------------------------------------------------------
    @Nested
    @DisplayName("② パスの正規化（前端の突き合わせと噛み合わせる）")
    class Normalization {

        @Test
        @DisplayName("大文字・前置スラッシュ無し・末尾スラッシュ・空白を揃える")
        void normalizesShape() {
            String[] out = PinPolicyService.normalize(List.of("  /Cash ", "ledger", "/Petty-Cash/", "/CUSTOMERS"));
            assertThat(out).containsExactly("/cash", "/ledger", "/petty-cash", "/customers");
        }

        @Test
        @DisplayName("重複・空文字・nullを落とす")
        void dropsJunk() {
            String[] out = PinPolicyService.normalize(java.util.Arrays.asList("/cash", "/CASH", "", "   ", null, "/cash/"));
            assertThat(out).containsExactly("/cash");
        }

        @Test
        @DisplayName("⚠️ ルート「/」は落とす（全画面がPINになる事故を止める）")
        void rootIsRejected() {
            assertThat(PinPolicyService.normalize(List.of("/", "/cash"))).containsExactly("/cash");
        }

        @Test
        @DisplayName("nullリストは空配列（NPEにしない）")
        void nullListIsEmpty() {
            assertThat(PinPolicyService.normalize(null)).isEmpty();
        }
    }

    // ------------------------------------------------------------------
    @Nested
    @DisplayName("③ PIN の寿命（既定10日で強制変更）")
    class Expiry {

        private Operator withPinSetAt(LocalDateTime t) {
            return Operator.builder().id(1L).loginCode("tanaka").name("田中")
                    .pinHash("$2a$10$dummyhashdummyhashdummyhashdummyhashdum").pinSetAt(t).build();
        }

        @Test
        @DisplayName("10日と1分前に設定したPINは期限切れ")
        void olderThanMaxAgeIsExpired() {
            when(operatorMapper.selectById(anyLong()))
                    .thenReturn(withPinSetAt(LocalDateTime.now().minusDays(10).minusMinutes(1)));
            assertThat(authService.isPinExpired(1L, 10)).isTrue();
        }

        @Test
        @DisplayName("9日前に設定したPINはまだ有効")
        void withinMaxAgeIsNotExpired() {
            when(operatorMapper.selectById(anyLong()))
                    .thenReturn(withPinSetAt(LocalDateTime.now().minusDays(9)));
            assertThat(authService.isPinExpired(1L, 10)).isFalse();
        }

        @Test
        @DisplayName("PIN未設定は「期限切れ」ではない（初回設定の導線へ送るため）")
        void noPinIsNotExpired() {
            when(operatorMapper.selectById(anyLong()))
                    .thenReturn(Operator.builder().id(1L).pinHash(null).build());
            assertThat(authService.isPinExpired(1L, 10)).isFalse();
        }

        @Test
        @DisplayName("⚠️ 起点不明（pin_set_at が NULL なのに PIN は在る）は期限切れにしない")
        void unknownStartIsNotExpired() {
            when(operatorMapper.selectById(anyLong())).thenReturn(withPinSetAt(null));
            assertThat(authService.isPinExpired(1L, 10)).isFalse();
        }

        @Test
        @DisplayName("日数は引数で効く（10日固定に焼き付いていない）")
        void maxAgeDaysActuallyMatters() {
            when(operatorMapper.selectById(anyLong()))
                    .thenReturn(withPinSetAt(LocalDateTime.now().minusDays(20)));
            assertThat(authService.isPinExpired(1L, 10)).isTrue();
            assertThat(authService.isPinExpired(1L, 30)).isFalse();
        }

        @Test
        @DisplayName("PINを設定すると寿命の起点が今に更新される")
        void settingPinStampsTheClock() {
            BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder();
            Operator op = Operator.builder().id(1L).loginCode("tanaka")
                    .passwordHash(bcrypt.encode("pw")).pinHash(null)
                    .pinSetAt(LocalDateTime.now().minusDays(99)).build();
            when(operatorMapper.selectById(anyLong())).thenReturn(op);
            when(operatorMapper.updateById(any(Operator.class))).thenReturn(1);

            authService.setOrChangePin(1L, "pw", null, "1234");

            assertThat(op.getPinSetAt()).isAfter(LocalDateTime.now().minusMinutes(1));
        }
    }

    // ------------------------------------------------------------------
    @Nested
    @DisplayName("④ 他人の PIN を消せるのは PIN_RESET を持つ者だけ")
    class ResetOthers {

        @Test
        @DisplayName("capability が無ければ 403（ADMIN であることでは足りない）")
        void withoutCapabilityIsForbidden() {
            assertThatThrownBy(() -> authService.clearPinFor(2L, false, "rika"))
                    .isInstanceOf(ForbiddenOperationException.class)
                    .hasMessageContaining("PIN_RESET");
            verify(operatorMapper, never()).update(any(), any());
        }

        @Test
        @DisplayName("capability があれば pin_hash と pin_set_at を NULL で書く")
        void withCapabilityClearsBothColumns() {
            when(operatorMapper.selectById(anyLong()))
                    .thenReturn(Operator.builder().id(2L).pinHash("$2a$10$x").build());

            authService.clearPinFor(2L, true, "makoto");

            // ⚠️ updateById ではなく UpdateWrapper であること。MyBatis Plus の updateById は
            // null 列を SET 句から落とすので、「消す」意図が黙って無視される（既知の罠）。
            verify(operatorMapper, never()).updateById(any(Operator.class));
            verify(operatorMapper).update(isNull(), any());
        }

        @Test
        @DisplayName("存在しない操作員は例外（黙って成功しない）")
        void unknownOperatorThrows() {
            when(operatorMapper.selectById(anyLong())).thenReturn(null);
            assertThatThrownBy(() -> authService.clearPinFor(999L, true, "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    // ------------------------------------------------------------------
    @Nested
    @DisplayName("方針の保存（範囲検査）")
    class Save {

        @Test
        @DisplayName("施錠秒数と有効日数は範囲外を弾く（DBのCHECKに当てて500にしない）")
        void rangeIsChecked() {
            assertThatThrownBy(() -> policyService.save(List.of("/cash"), 29, 10, "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> policyService.save(List.of("/cash"), 3601, 10, "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> policyService.save(List.of("/cash"), 180, 0, "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> policyService.save(List.of("/cash"), 180, 366, "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("保存時にも正規化を通す（画面から大文字が来ても素通りさせない）")
        void savesNormalized() {
            when(pinPolicyMapper.selectPolicyRow(anyShort())).thenReturn(null);
            PinPolicy saved = policyService.save(List.of("/Cash", "LEDGER/"), 300, 7, "makoto");
            assertThat(PinPolicyService.asList(saved)).containsExactly("/cash", "/ledger");
            assertThat(saved.getIdleLockSeconds()).isEqualTo(300);
            assertThat(saved.getPinMaxAgeDays()).isEqualTo(7);
        }
    }
}
