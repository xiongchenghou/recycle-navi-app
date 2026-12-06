package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.PinPolicy;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.PinPolicyService;
import com.scrapmetalrecycling.service.CompanySettingsService;
import com.scrapmetalrecycling.service.LoginAttemptService;
import com.scrapmetalrecycling.service.MarketPriceService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * GET /auth/me: hasPin / pinGraceHours を返すが pinHash は絶対に漏らさない（PIN 関卡・Task 4）。
 *
 * <p>Controller は standalone MockMvc + 全 mock（旧 ExcelEmergencyControllerHttpTest〈2026-10-23 撤去〉 と
 * 同じ形）。JwtAuthFilter は起動しないので、実際の認証の代わりに
 * {@code requestAttr(...)} でフィルタが設定するはずの request attribute を直接注入する。</p>
 *
 * <p>{@code Map.of(...)} は null 値を受け付けず NPE になる。{@code /me} は request 属性
 * （operatorName / role）をそのまま載せるので、どれかが null の要求で 500 になり得る。
 * HashMap で組んであることをここで固定する。</p>
 */
@DisplayName("GET /auth/me: hasPin を返すが pinHash は絶対に漏らさない（PIN 関卡・Task 4）")
class AuthMePinExposureTest {

    private static final Long OPERATOR_ID = 1L;

    private AuthService authService;
    private CurrentActorService currentActorService;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        authService = Mockito.mock(AuthService.class);
        LoginAttemptService loginAttemptService = Mockito.mock(LoginAttemptService.class);
        CompanySettingsService companySettingsService = Mockito.mock(CompanySettingsService.class);
        MarketPriceService marketPriceService = Mockito.mock(MarketPriceService.class);
        PinPolicyService pinPolicyService = Mockito.mock(PinPolicyService.class);
        currentActorService = Mockito.mock(CurrentActorService.class);
        when(pinPolicyService.get()).thenReturn(PinPolicy.builder().pinMaxAgeDays(10).build());
        when(currentActorService.resolveById(org.mockito.ArgumentMatchers.anyLong()))
                .thenReturn(java.util.Optional.empty());
        mvc = MockMvcBuilders.standaloneSetup(
                        new AuthController(authService, loginAttemptService, companySettingsService,
                                marketPriceService, pinPolicyService, currentActorService,
                                Mockito.mock(com.scrapmetalrecycling.service.LoginLockService.class)))
                .build();
    }

    @Test
    @DisplayName("meはhasPinを返すが_hashは絶対に返さない")
    void meReturnsHasPinButNeverLeaksHash() throws Exception {
        when(authService.hasPin(OPERATOR_ID)).thenReturn(true);
        when(authService.isPinExpired(OPERATOR_ID, 10)).thenReturn(false);

        String body = mvc.perform(get("/auth/me")
                        .requestAttr("operatorId", OPERATOR_ID)
                        .requestAttr("operatorName", "テスト太郎")
                        .requestAttr("role", "OPERATOR"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasPin").value(true))
                .andExpect(jsonPath("$.pinExpired").value(false))
                .andReturn().getResponse().getContentAsString();

        // hash が名前を変えて紛れ込んでいないかを、フィールド名レベルでも値レベルでも見る。
        //
        // ⚠️ 査読 Important 1 対応: 以前は assertThat(body).doesNotContain(X) を4行に分けて
        // 書いていたが、AssertJ は最初に失敗した行で例外を投げて後続の行を実行しない。
        // doesNotContain(vararg) は1回の呼び出しで全候補を突き合わせて見つかった分をまとめて
        // 報告する実装なので、これに統合して「複数のうちどれか1本だけが混入したケース」を
        // 1回のアサーションで拾えるようにした。
        //
        // ⚠️ 査読 Important 2 対応(fix round 2): 元々ここには専用の哨兵値
        // "$2a$10$SENTINEL_PIN_HASH_VALUE_ONLY" の混入検査も入れていたが、その値自体が
        // "$2a$" で始まる ⇒ 下の "$2a$" 前缀検査が守備範囲として完全に包含している
        // (哨兵値が漏れる状況は必ず "$2a$" も漏れる状況の部分集合)。この Controller テストは
        // AuthService を丸ごと mock しているため哨兵値だけを本物の経路で出現させる方法がなく、
        // 削っても検出力に損失が無い以上、独立の断言として残す理由が無いと判断して削除した。
        // 3通りそれぞれを個別に反証済み(Task 4 報告の追記を参照)。
        assertThat(body).doesNotContain("pinHash", "pin_hash", "$2a$");
    }

    @Test
    @DisplayName("request属性がnullでも500にならない")
    void nullRequestAttributesDoNotBlowUp() throws Exception {
        // ⚠️ Map.of(...) は null 値で NPE を投げる。/me は operatorName / role を
        // request 属性からそのまま載せるので、HashMap でないとここで 500 になる。
        when(authService.hasPin(OPERATOR_ID)).thenReturn(false);
        when(authService.isPinExpired(OPERATOR_ID, 10)).thenReturn(false);

        mvc.perform(get("/auth/me")
                        .requestAttr("operatorId", OPERATOR_ID))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasPin").value(false));
    }

    @Test
    @DisplayName("期限切れのPINはpinExpired_trueで前端へ知らせる")
    void expiredPinIsReported() throws Exception {
        when(authService.hasPin(OPERATOR_ID)).thenReturn(true);
        when(authService.isPinExpired(OPERATOR_ID, 10)).thenReturn(true);

        mvc.perform(get("/auth/me")
                        .requestAttr("operatorId", OPERATOR_ID)
                        .requestAttr("operatorName", "テスト太郎")
                        .requestAttr("role", "ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pinExpired").value(true));
    }

    @Test
    @DisplayName("meはPIN設定画面用に今のログインIDとDB上の本人情報を返す")
    void meReturnsCurrentLoginIdentityForPinSetup() throws Exception {
        when(authService.hasPin(OPERATOR_ID)).thenReturn(false);
        when(authService.isPinExpired(OPERATOR_ID, 10)).thenReturn(false);
        when(currentActorService.resolveById(OPERATOR_ID)).thenReturn(java.util.Optional.of(
                new CurrentActor(OPERATOR_ID, "test-taro", "DB上の太郎", "ADMIN",
                        java.util.Set.of(OperatorCapability.PIN_RESET))));

        mvc.perform(get("/auth/me")
                        .requestAttr("operatorId", OPERATOR_ID)
                        .requestAttr("operatorName", "古いトークン名")
                        .requestAttr("role", "OPERATOR"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.operatorName").value("DB上の太郎"))
                .andExpect(jsonPath("$.loginCode").value("test-taro"))
                .andExpect(jsonPath("$.role").value("ADMIN"))
                .andExpect(jsonPath("$.canResetOthersPin").value(true));
    }

}
