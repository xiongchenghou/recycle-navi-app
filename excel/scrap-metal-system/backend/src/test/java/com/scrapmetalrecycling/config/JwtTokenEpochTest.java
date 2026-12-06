package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * トークン世代（V44）。
 *
 * <h2>塞いだ穴</h2>
 * <p>9/1 リセットは {@code operators} を {@code TRUNCATE ... RESTART IDENTITY} し、
 * その後 {@code DataInitializer} が rika / ryui / makoto を id=1,2,3 で作り直す。
 * JWT の subject は operator_id なので、<b>リセット前に発行された sub=1 のトークンが、
 * リセット後の別人として通ってしまう</b>。リセットは JWT_SECRET を回さず、
 * 失効の仕掛けも無かった（C0 実測）。</p>
 *
 * <p>世代番号を載せ、DB 側の世代と一致しなければ 401 にする。リセット事務で
 * 世代を 1 つ上げれば、発行済みトークンが一斉に死ぬ。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("JWT トークン世代: リセットで旧トークンを一斉に失効させる")
class JwtTokenEpochTest {

    private static final String SECRET = "unit-test-secret-key-0123456789abcdef";
    private final JwtUtil jwtUtil = new JwtUtil(SECRET, 3_600_000L);

    @Mock
    private AuthService authService;

    @Mock
    private AuthTokenEpochService tokenEpochService;

    private JwtAuthFilter filter() {
        when(authService.getJwtUtil()).thenReturn(jwtUtil);
        return new JwtAuthFilter(authService, tokenEpochService, true, "");
    }

    private MockHttpServletRequest requestWith(String token) {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/products");
        req.setContextPath("/api");
        req.addHeader("Authorization", "Bearer " + token);
        return req;
    }

    @Test
    @DisplayName("世代クレームの無い古いトークンは世代 1 とみなす（導入した瞬間に全員ログアウトさせない）")
    void legacyTokenWithoutClaimCountsAsEpochOne() throws Exception {
        String legacy = jwtUtil.generateToken(1L, "四本松 誠", "ADMIN");   // te を載せない旧 API
        assertThat(JwtUtil.tokenEpochOf(jwtUtil.parseToken(legacy)))
                .isEqualTo(JwtUtil.LEGACY_TOKEN_EPOCH);

        when(tokenEpochService.currentFresh()).thenReturn(1L);
        MockHttpServletResponse res = new MockHttpServletResponse();
        assertThat(filter().preHandle(requestWith(legacy), res, new Object())).isTrue();
        assertThat(res.getStatus()).isEqualTo(200);
    }

    @Test
    @DisplayName("世代が一致すれば通る")
    void matchingEpochPasses() throws Exception {
        String token = jwtUtil.generateToken(1L, "四本松 誠", "ADMIN", 3L);
        when(tokenEpochService.currentFresh()).thenReturn(3L);

        MockHttpServletRequest req = requestWith(token);
        MockHttpServletResponse res = new MockHttpServletResponse();

        assertThat(filter().preHandle(req, res, new Object())).isTrue();
        assertThat(req.getAttribute("operatorId")).isEqualTo(1L);
    }

    @Test
    @DisplayName("リセットで世代が上がると、発行済みトークンは 401（sub が別人に当たる事故を止める）")
    void staleEpochIsRejected() throws Exception {
        String beforeReset = jwtUtil.generateToken(1L, "リセット前の人", "ADMIN", 1L);
        when(tokenEpochService.currentFresh()).thenReturn(2L);   // リセット事務で +1 された

        MockHttpServletRequest req = requestWith(beforeReset);
        MockHttpServletResponse res = new MockHttpServletResponse();

        assertThat(filter().preHandle(req, res, new Object())).isFalse();
        assertThat(res.getStatus()).isEqualTo(401);
        assertThat(req.getAttribute("operatorId"))
                .as("弾いた以上、後段に身元を渡してはいけない")
                .isNull();
    }

    @Test
    @DisplayName("世代を偽って未来の値にしても通らない（一致<b>のみ</b>を許す）")
    void futureEpochIsAlsoRejected() throws Exception {
        String forged = jwtUtil.generateToken(1L, "四本松 誠", "ADMIN", 99L);
        when(tokenEpochService.currentFresh()).thenReturn(2L);

        MockHttpServletResponse res = new MockHttpServletResponse();
        assertThat(filter().preHandle(requestWith(forged), res, new Object())).isFalse();
        assertThat(res.getStatus()).isEqualTo(401);
    }

    @Test
    @DisplayName("世代クレームが壊れていても既定 1 として扱う（例外で 500 にしない）")
    void malformedClaimFallsBackToLegacy() {
        io.jsonwebtoken.Claims claims = io.jsonwebtoken.Jwts.claims()
                .add(JwtUtil.TOKEN_EPOCH_CLAIM, "not-a-number").build();
        assertThat(JwtUtil.tokenEpochOf(claims)).isEqualTo(JwtUtil.LEGACY_TOKEN_EPOCH);
    }

    // ══════════ 復審 003 P1-06: URI 列挙をやめ、全経路で fresh を読む ══════════

    @Test
    @DisplayName("【本丸】価格と無関係な URI（/api/slips）でも、リセット後の旧トークンは 401")
    void staleEpochIsRejectedOnAnyPathNotJustPriceRelated() throws Exception {
        // 以前は「/public-prices か /excel-emergency を含むか」で fresh を切り替えていた。
        // /api/slips はどちらの部分文字列も含まないので、旧実装ではキャッシュ経由の
        // current() が呼ばれ、reset 直後 30 秒はこの旧トークンが通ってしまっていた。
        String beforeReset = jwtUtil.generateToken(1L, "リセット前の人", "ADMIN", 1L);
        when(tokenEpochService.currentFresh()).thenReturn(2L);

        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/slips");
        req.setContextPath("/api");
        req.addHeader("Authorization", "Bearer " + beforeReset);
        MockHttpServletResponse res = new MockHttpServletResponse();

        assertThat(filter().preHandle(req, res, new Object())).isFalse();
        assertThat(res.getStatus()).isEqualTo(401);
    }

    @Test
    @DisplayName("【本丸】URI に関わらず、認証は必ず currentFresh() を呼ぶ（current() は一度も呼ばない）")
    void alwaysUsesFreshRegardlessOfPath() throws Exception {
        // URI 列挙という壊れ方そのものを塞いだことの直接証拠:
        // キャッシュ経由の current() へは、もう<b>どの経路からも</b>到達しない。
        String token = jwtUtil.generateToken(1L, "四本松 誠", "ADMIN", 1L);
        when(tokenEpochService.currentFresh()).thenReturn(1L);

        for (String uri : new String[]{"/api/slips", "/api/customers", "/api/public-prices/status",
                "/api/excel-emergency/mode", "/api/anything-else-entirely"}) {
            MockHttpServletRequest req = new MockHttpServletRequest("GET", uri);
            req.setContextPath("/api");
            req.addHeader("Authorization", "Bearer " + token);
            filter().preHandle(req, new MockHttpServletResponse(), new Object());
        }

        org.mockito.Mockito.verify(tokenEpochService, org.mockito.Mockito.never()).current();
    }
}
