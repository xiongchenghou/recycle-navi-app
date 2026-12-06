package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.PinLockedException;
import com.scrapmetalrecycling.controller.AuthController;
import com.scrapmetalrecycling.dto.AuthDTO;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.entity.PinPolicy;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.mapper.PinPolicyMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * PIN の設定・変更（Task 2）。
 * 初回設定はログインパスワード必須／変更時は現PINかパスワードのどちらかで本人確認／
 * PIN は半角4桁数字のみ／平文は保存しない。
 * ⚠️ 免除時間（graceHours）は V51 で<b>機能ごと廃止</b>した — 大王の本意は実時間の保護だった。
 *
 * ⚠️ Mockito 版: operatorMapper.selectById() は毎回「同じ Operator インスタンス」を返す
 * よう stub してあるので、setOrChangePin() 内で op.setPinHash(...) した変更はそのまま
 * 次回の selectById() 呼び出しにも見える（実 DB の read-back と同じ挙動になる）。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class AuthPinServiceTest {

    private static final String SECRET = "unit-test-secret-key-0123456789abcdef";
    private static final Long OP_ID = 1L;

    @Mock
    private OperatorMapper operatorMapper;

    @Mock
    private AuthTokenEpochService tokenEpochService;

    @Mock
    private PinPolicyMapper pinPolicyMapper;

    @Mock
    private CurrentActorService currentActorService;

    /** ログインの締め出しは 2026-11-16 から LoginLockService（端末ごと・ID ごと）。PIN は従来の LoginAttemptService のまま */
    @Mock
    private LoginLockService loginLockService;

    private PinPolicyService pinPolicyService;

    /**
     * ⚠️ Fix 2(最終査読): 意図的にモック化しない。「現PIN」の総当たり防止は
     * 本物のカウンタ状態遷移(count/lockUntil)を見ないと証明にならない
     * （このファイル下部の verifyPin 向けロック回帰テストと同じ流儀）。
     */
    private LoginAttemptService loginAttemptService;

    private AuthService authService;

    private Operator operator;

    @BeforeEach
    void setUp() {
        loginAttemptService = new LoginAttemptService();
        authService = new AuthService(operatorMapper, tokenEpochService, loginAttemptService, SECRET, 3600000L, true);
        pinPolicyService = new PinPolicyService(pinPolicyMapper);
        BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder();

        // pin_hash が NULL = PIN 未設定の操作員から始める
        operator = Operator.builder()
                .id(OP_ID)
                .name("田中 太郎")
                .loginCode("tanaka")
                .passwordHash(bcrypt.encode("correct-pw"))
                .role("OPERATOR")
                .active(true)
                .mustChangePassword(false)
                .pinHash(null)
                .pinGraceHours(24)   // 休眠列。読み書きしない
                .build();

        when(operatorMapper.selectById(anyLong())).thenReturn(operator);
        when(operatorMapper.updateById(any(Operator.class))).thenReturn(1);
    }

    @Test
    void 初回設定はログインパスワードが要る() {
        // pin_hash が NULL の操作員に、パスワード無しで設定しようとしたら弾く
        assertThatThrownBy(() -> authService.setOrChangePin(OP_ID, null, null, "1234"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("パスワード");
    }

    @Test
    void PINは半角4桁の数字だけ() {
        for (String bad : new String[]{"123", "12345", "abcd", "１２３４", "", null}) {
            assertThatThrownBy(() -> authService.setOrChangePin(OP_ID, "correct-pw", null, bad))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void 平文のPINは保存されない() {
        authService.setOrChangePin(OP_ID, "correct-pw", null, "1234");

        ArgumentCaptor<Operator> captor = ArgumentCaptor.forClass(Operator.class);
        verify(operatorMapper).updateById(captor.capture());
        String stored = captor.getValue().getPinHash();

        assertThat(stored).isNotNull().doesNotContain("1234");
        assertThat(stored).startsWith("$2");   // BCrypt の印
    }

    @Test
    void 変更時は現PINかパスワードのどちらかで本人確認する() {
        // まず初回設定（パスワードで通す）
        authService.setOrChangePin(OP_ID, "correct-pw", null, "1234");

        // 現PINでの本人確認で通る
        authService.setOrChangePin(OP_ID, null, "1234", "5678");

        // パスワードでの本人確認でも通る（PIN を忘れてもパスワードで直せる）
        authService.setOrChangePin(OP_ID, "correct-pw", null, "9999");

        // どちらも間違っていたら弾く
        assertThatThrownBy(() -> authService.setOrChangePin(OP_ID, "wrong-pw", "0000", "1111"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("PIN");
    }

    // ==== ここから Task 3: PIN 検証と総当たり防止 ====

    @Test
    void 正しいPINなら通り_間違いなら通らない() {
        authService.setOrChangePin(OP_ID, "correct-pw", null, "1234");
        assertThat(authService.verifyPin(OP_ID, "1234")).isTrue();
        assertThat(authService.verifyPin(OP_ID, "9999")).isFalse();
    }

    @Test
    void PIN未設定なら常にfalse_例外にしない() {
        // setUp() の operator は pinHash が null のまま(PIN未設定)
        assertThat(authService.verifyPin(OP_ID, "1234")).isFalse();
        assertThat(authService.verifyPin(OP_ID, null)).isFalse();
    }

    @Test
    void 存在しない操作員は例外にせずfalseを返す() {
        when(operatorMapper.selectById(999L)).thenReturn(null);
        assertThat(authService.verifyPin(999L, "1234")).isFalse();
    }

    @Test
    void hasPinは操作員が存在しなければfalse() {
        when(operatorMapper.selectById(999L)).thenReturn(null);
        assertThat(authService.hasPin(999L)).isFalse();
    }

    @Test
    void hasPinはpinHashがnullならfalse() {
        // setUp() の operator はデフォルトで pinHash=null(PIN未設定)
        assertThat(operator.getPinHash()).isNull();
        assertThat(authService.hasPin(OP_ID)).isFalse();
    }

    @Test
    void hasPinはpinHashが空文字ならfalse() {
        operator.setPinHash("");
        assertThat(authService.hasPin(OP_ID)).isFalse();
    }

    @Test
    void hasPinはpinHashが設定済みならtrue() {
        authService.setOrChangePin(OP_ID, "correct-pw", null, "1234");
        assertThat(operator.getPinHash()).isNotNull().isNotEmpty();
        assertThat(authService.hasPin(OP_ID)).isTrue();
    }

    /**
     * ⚠️ key の設計: ログインは "ip:identity"、PIN は "pin:<operatorId>"。
     * ここでは AuthController.verifyPin を実際に5回叩いて、本物の
     * LoginAttemptService(Mockitoでモック化しない・純粋なインメモリ実装)が
     * 本当にロックへ遷移すること・6回目が429を返すことを確認する。
     * loginAttemptService.recordFailure を握り潰したり成功枝に書き間違えたりすると、
     * このテストは(コンパイルは通ったまま)アサーションで落ちる — 「実装が存在しない」
     * だけでは説明できない赤になる。
     */
    @Test
    void 五回間違えると六回目はロックされ429を返す() {
        authService.setOrChangePin(OP_ID, "correct-pw", null, "1234");
        LoginAttemptService realAttempts = new LoginAttemptService();
        AuthController controller = new AuthController(authService, realAttempts, null, null, pinPolicyService, currentActorService, loginLockService);
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute("operatorId", OP_ID);

        AuthDTO.VerifyPinRequest wrong = new AuthDTO.VerifyPinRequest();
        wrong.setPin("0000");

        for (int i = 0; i < 5; i++) {
            ResponseEntity<?> res = controller.verifyPin(req, wrong);
            assertThat(res.getStatusCode().value()).isEqualTo(401);
        }

        ResponseEntity<?> blocked = controller.verifyPin(req, wrong);
        assertThat(blocked.getStatusCode().value()).isEqualTo(429);
        assertThat(((Map<?, ?>) blocked.getBody()).get("error").toString()).contains("分");

        // key = "pin:" + operatorId であることの裏付け(実装が別形式のキーを使っていたら、
        // この特定キーは isBlocked にならず↓が赤になる)
        assertThat(realAttempts.isBlocked("pin:" + OP_ID)).isTrue();
    }

    /**
     * ⚠️ 修正版(控制者査読 Important 1 対応)。
     * 旧版は「成功直後に isBlocked が false」を断言するだけだったが、4回失敗の時点で
     * count=4・lockUntil=null であり、LoginAttemptService.isBlocked は lockUntil の
     * 有無しか見ない(count が何であれ false)。つまり recordSuccess を呼ぼうが呼ぶまいが
     * 断言は必ず通る恒真テストだった(実装から `recordSuccess(key)` を丸ごと消しても緑)。
     *
     * 直したのは「成功の直後にもう1回わざと外す」こと。カウンタが本当にリセットされて
     * いなければ 4+1=5 に達してロックされる。ロックされない、という結果だけが
     * 「recordSuccess が実際に呼ばれてカウンタが0に戻った」ことの証拠になる。
     */
    @Test
    void 正しいPINで通ると失敗回数はリセットされる() {
        authService.setOrChangePin(OP_ID, "correct-pw", null, "1234");
        LoginAttemptService realAttempts = new LoginAttemptService();
        AuthController controller = new AuthController(authService, realAttempts, null, null, pinPolicyService, currentActorService, loginLockService);
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute("operatorId", OP_ID);

        AuthDTO.VerifyPinRequest wrong = new AuthDTO.VerifyPinRequest();
        wrong.setPin("0000");
        for (int i = 0; i < 4; i++) controller.verifyPin(req, wrong);   // まだロックされない(閾値は5)

        AuthDTO.VerifyPinRequest correct = new AuthDTO.VerifyPinRequest();
        correct.setPin("1234");
        ResponseEntity<?> ok = controller.verifyPin(req, correct);

        assertThat(ok.getStatusCode().value()).isEqualTo(200);
        assertThat(((Map<?, ?>) ok.getBody()).get("verified")).isEqualTo(true);

        // 決め手: リセットされていなければ、この1回の失敗で 4+1=5 に達してロックされる。
        ResponseEntity<?> afterOneMoreWrong = controller.verifyPin(req, wrong);
        assertThat(afterOneMoreWrong.getStatusCode().value()).isEqualTo(401);
        assertThat(realAttempts.isBlocked("pin:" + OP_ID)).isFalse();
    }

    /**
     * ⚠️ 修正版(控制者査読 Important 2 対応)・2026-11-16 改（登録頁改版②）。
     * ログインの失敗は LoginLockService（端末ごと 5 回・ID ごと 20 回）が数え、
     * PIN の失敗は従来どおり LoginAttemptService の "pin:<operatorId>" が数える。
     * 双方向を確認する:
     * ① PIN を 5 回外して PIN 側を錠にしても、ログインの門は通常どおり呼ばれ、
     *    ログインの失敗は LoginLockService へ「照合形の ID・接続元 IP の端末鍵」で記録される
     * ② ログインを 5 回失敗させても、LoginAttemptService（PIN 側）には何も足されない
     *    —— PIN の錠はそのまま、ログインの鍵は LoginAttemptService に一つも生えない
     */
    @Test
    void PINの失敗とログイン失敗は互いに影響しない() {
        authService.setOrChangePin(OP_ID, "correct-pw", null, "1234");
        when(operatorMapper.selectOne(any())).thenReturn(null);
        when(loginLockService.check(any(), any())).thenReturn(new LoginLockService.Gate(null, 0));
        when(loginLockService.recordFailure(any(), any()))
                .thenReturn(new LoginLockService.Failure(false, null, 0, 4));

        LoginAttemptService realAttempts = new LoginAttemptService();
        AuthController controller = new AuthController(authService, realAttempts, null, null, pinPolicyService, currentActorService, loginLockService);

        MockHttpServletRequest pinReq = new MockHttpServletRequest();
        pinReq.setAttribute("operatorId", OP_ID);
        AuthDTO.VerifyPinRequest wrongPin = new AuthDTO.VerifyPinRequest();
        wrongPin.setPin("0000");

        MockHttpServletRequest loginReq = new MockHttpServletRequest();
        loginReq.setRemoteAddr("127.0.0.1");
        AuthDTO.LoginRequest wrongLogin = new AuthDTO.LoginRequest();
        wrongLogin.setLoginCode("ＴＡＮＡＫＡ");
        wrongLogin.setPassword("wrong-pw");

        String pinKey = "pin:" + OP_ID;

        // ① PIN を5回外す → ロックは PIN 側だけ
        for (int i = 0; i < 5; i++) controller.verifyPin(pinReq, wrongPin);
        assertThat(realAttempts.isBlocked(pinKey)).isTrue();

        // ② ログインを5回失敗 → 数えるのは LoginLockService（全角 ID も照合形 "tanaka" で・端末は IP）
        for (int i = 0; i < 5; i++) {
            ResponseEntity<?> res = controller.login(wrongLogin, loginReq);
            assertThat(res.getStatusCode().value()).isEqualTo(401);
            assertThat(((Map<?, ?>) res.getBody()).get("remainingAttempts")).isEqualTo(4);
        }
        verify(loginLockService, org.mockito.Mockito.times(5)).recordFailure("tanaka", "ip:127.0.0.1");
        // 旧い鍵の形はもう生えない（ログインが PIN の帳簿を汚していない）
        assertThat(realAttempts.isBlocked("127.0.0.1:tanaka")).isFalse();
        assertThat(realAttempts.isBlocked(pinKey)).isTrue();
    }

    // ==== ここから最終査読 Fix 2: POST /auth/pin(設定・変更)の「現PIN」本人確認にも
    // 総当たり防止を効かせる。setUp() の loginAttemptService は authService と同じ
    // インスタンスを共有しているので、ここで作る AuthController にもそのまま渡す
    // （authService 内部のロック判定と、この場で isBlocked() を確認する側が同じ状態を見る）。

    private AuthDTO.SetPinRequest setPinReq(String currentPassword, String currentPin, String newPin) {
        AuthDTO.SetPinRequest req = new AuthDTO.SetPinRequest();
        req.setCurrentPassword(currentPassword);
        req.setCurrentPin(currentPin);
        req.setNewPin(newPin);
        return req;
    }

    @Test
    void 現PINを5回外すと6回目は正しいPINでもロックされ429を返す() {
        authService.setOrChangePin(OP_ID, "correct-pw", null, "1234");
        AuthController controller = new AuthController(authService, loginAttemptService, null, null, pinPolicyService, currentActorService, loginLockService);
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute("operatorId", OP_ID);

        for (int i = 0; i < 5; i++) {
            ResponseEntity<?> res = controller.setPin(req, setPinReq(null, "0000", "5678"));
            assertThat(res.getStatusCode().value()).isEqualTo(400);
        }

        // 6回目は正しい現PIN("1234")でもロックが先に効いて弾かれる
        ResponseEntity<?> blocked = controller.setPin(req, setPinReq(null, "1234", "5678"));
        assertThat(blocked.getStatusCode().value()).isEqualTo(429);
        assertThat(((Map<?, ?>) blocked.getBody()).get("error").toString()).contains("分");

        // key = "pin:" + operatorId であることの裏付け(verifyPin と同じ鍵を共有する契約)
        assertThat(loginAttemptService.isBlocked("pin:" + OP_ID)).isTrue();
        // PIN はまだ書き換わっていない("1234"のまま) — ロックが本当に変更を止めたことの裏付け
        assertThat(authService.verifyPin(OP_ID, "1234")).isTrue();
    }

    @Test
    void currentPasswordによる本人確認は現PINの失敗履歴に影響されない() {
        authService.setOrChangePin(OP_ID, "correct-pw", null, "1234");
        AuthController controller = new AuthController(authService, loginAttemptService, null, null, pinPolicyService, currentActorService, loginLockService);
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute("operatorId", OP_ID);

        // 現PINを5回外してロックへ追い込む(パスワードは一切使わない)
        for (int i = 0; i < 5; i++) controller.setPin(req, setPinReq(null, "0000", "5678"));
        assertThat(loginAttemptService.isBlocked("pin:" + OP_ID)).isTrue();

        // パスワードでの本人確認は、直前の現PIN失敗5連続の影響を受けず成功する
        ResponseEntity<?> byPassword = controller.setPin(req, setPinReq("correct-pw", null, "8888"));
        assertThat(byPassword.getStatusCode().value()).isEqualTo(200);
        assertThat(authService.verifyPin(OP_ID, "8888")).isTrue();
    }

    /**
     * ⚠️ verifyPin 側の「正しいPINで通ると失敗回数はリセットされる」と同じ流儀の決め手。
     * isBlocked は lockUntil の有無しか見ないので、「成功直後に isBlocked が false」だけでは
     * recordSuccess が呼ばれたことの証拠にならない(4回失敗の時点でも lockUntil は未設定で
     * 恒真に false)。成功の直後にもう1回わざと外し、4+1=5 でロックされないことまで見る。
     */
    @Test
    void 現PINで成功すると失敗回数はリセットされる() {
        authService.setOrChangePin(OP_ID, "correct-pw", null, "1234");
        AuthController controller = new AuthController(authService, loginAttemptService, null, null, pinPolicyService, currentActorService, loginLockService);
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute("operatorId", OP_ID);

        for (int i = 0; i < 4; i++) controller.setPin(req, setPinReq(null, "0000", "5678"));  // まだロックされない(閾値5)

        ResponseEntity<?> ok = controller.setPin(req, setPinReq(null, "1234", "5678"));
        assertThat(ok.getStatusCode().value()).isEqualTo(200);

        // 決め手: リセットされていなければ、この1回の失敗で 4+1=5 に達してロックされる。
        // PIN はすでに "5678" に変わっているので、ここでの誤りは "0000" のまま(実物と不一致)。
        ResponseEntity<?> afterOneMoreWrong = controller.setPin(req, setPinReq(null, "0000", "9999"));
        assertThat(afterOneMoreWrong.getStatusCode().value()).isEqualTo(400);
        assertThat(loginAttemptService.isBlocked("pin:" + OP_ID)).isFalse();
    }
}
