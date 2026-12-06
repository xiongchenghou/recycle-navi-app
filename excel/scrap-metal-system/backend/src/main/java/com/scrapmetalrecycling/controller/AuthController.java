package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.PinLockedException;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.AuthDTO.*;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.entity.PinPolicy;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.CompanySettingsService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.EmergencyLockService;
import com.scrapmetalrecycling.service.LoginAttemptService;
import com.scrapmetalrecycling.service.LoginLockService;
import com.scrapmetalrecycling.service.MarketPriceService;
import com.scrapmetalrecycling.service.OperatorLoginEventService;
import com.scrapmetalrecycling.service.PinPolicyService;
import com.scrapmetalrecycling.util.LoginCodeNormalizer;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/auth")
@RequiredArgsConstructor
public class AuthController {

    private final AuthService authService;
    private final LoginAttemptService loginAttemptService;
    private final CompanySettingsService companySettingsService;
    private final MarketPriceService marketPriceService;
    private final PinPolicyService pinPolicyService;
    private final CurrentActorService currentActorService;
    private final LoginLockService loginLockService;

    /**
     * 緊急ロック（V219）。既存のテストが 7 引数で直接組み立てるので構築子には足さない。
     * 本番では Spring が必ず入れる（required）。
     */
    private EmergencyLockService emergencyLockService;

    @org.springframework.beans.factory.annotation.Autowired
    void setEmergencyLockService(EmergencyLockService emergencyLockService) {
        this.emergencyLockService = emergencyLockService;
    }

    /** ログインの記録（V222〔仮番〕）。テストで null のときは記録しない */
    private OperatorLoginEventService loginEventService;

    @org.springframework.beans.factory.annotation.Autowired
    void setLoginEventService(OperatorLoginEventService loginEventService) {
        this.loginEventService = loginEventService;
    }

    /** 認証済み専用: 操作員一覧（ログイン画面での氏名公開は廃止済み） */
    @GetMapping("/operators")
    public ResponseEntity<List<OperatorPublicDTO>> getOperators() {
        return ResponseEntity.ok(authService.getLoginableOperators());
    }

    /**
     * Public: ログイン画面用ブランディング情報のみ返す。
     * 氏名・住所・印章など他の会社設定は含めない。
     */
    @GetMapping("/branding")
    public ResponseEntity<Map<String, String>> getBranding() {
        Map<String, String> body = new HashMap<>();
        try {
            CompanySettings s = companySettingsService.get();
            if (s != null) {
                body.put("companyName", s.getCompanyName());
                body.put("sloganText", s.getSloganText());
                body.put("logoImage", s.getLogoImage());
            }
        } catch (Exception ignored) {
            // ブランディング取得失敗はログイン機能に影響させない（前端が静的ロゴへフォールバック）
        }
        return ResponseEntity.ok(body);
    }

    /**
     * Public: ログイン画面の相場板(設計案B「夜の相場板」大王承認 2026-08-14)。
     * 金属種・円建て価格・日付の3点だけを返す — operatorName/notes/premium 等の
     * 内部情報は出さない。取得失敗や空データはそのまま空配列(前端は標語へ降格)。
     */
    @GetMapping("/market-board")
    public ResponseEntity<List<Map<String, Object>>> getMarketBoard() {
        try {
            List<Map<String, Object>> board = marketPriceService.getLatestAll().stream()
                    .filter(p -> p.getDomesticPrice() != null && p.getPriceDate() != null)
                    .map(p -> {
                        Map<String, Object> row = new HashMap<>();
                        row.put("metalType", p.getMetalType());
                        row.put("price", p.getDomesticPrice());
                        row.put("priceDate", p.getPriceDate().toString());
                        return row;
                    })
                    .toList();
            return ResponseEntity.ok(board);
        } catch (Exception ignored) {
            // 相場が取れなくてもログインは塞がない
            return ResponseEntity.ok(List.of());
        }
    }

    /**
     * Public: login with loginCode + password。
     *
     * <p>締め出しは {@link LoginLockService}（端末ごと 5 回・ID 全体 20 回・各 15 分・管理者が解除できる）。
     * 429 の本文の {@code lockScope} で「この端末だけ」か「ID ごと」かを前端が言い分ける。
     * 401 の {@code remainingAttempts} は<b>この端末で</b>あと何回まちがえられるか —— 打った ID が
     * 実在するかどうかに関係なく同じように数えるので、ID の有無は漏れない。</p>
     */
    @PostMapping("/login")
    public ResponseEntity<?> login(@RequestBody LoginRequest request, HttpServletRequest httpRequest) {
        String identity = request.getLoginCode() != null && !request.getLoginCode().isBlank()
                ? LoginCodeNormalizer.normalize(request.getLoginCode())
                : "id:" + request.getOperatorId();
        String device = LoginLockService.deviceKeyOf(request.getDeviceId(), clientIpOf(httpRequest));

        LoginLockService.Gate gate = loginLockService.check(identity, device);
        if (gate.blocked()) {
            recordAttempt(request, httpRequest, null, OperatorLoginEventService.LOCKED, null);
            return locked(gate.scope(), gate.retryAfterSeconds());
        }

        try {
            LoginResponse response = authService.login(request);
            loginLockService.recordSuccess(identity, device);
            // 緊急ロック中（V219）は特別アカウント以外へトークンを渡さない。
            // パスワードを確かめた後に判定する —— 先に判定すると「どの ID が特別アカウントか」が
            // パスワード無しで分かってしまう
            if (emergencyLockService != null && emergencyLockService.isLocked()
                    && !emergencyLockService.holdsEmergencyLock(response.getOperatorId())) {
                recordAttempt(request, httpRequest, response, OperatorLoginEventService.LOCKDOWN, null);
                return ResponseEntity.status(423).body(Map.of(
                        "error", EmergencyLockService.LOCKED_MESSAGE,
                        "lockdown", true));
            }
            recordAttempt(request, httpRequest, response, OperatorLoginEventService.SUCCESS, null);
            return ResponseEntity.ok(response);
        } catch (IllegalArgumentException e) {
            LoginLockService.Failure failure = loginLockService.recordFailure(identity, device);
            if (failure.lockedNow()) {
                recordAttempt(request, httpRequest, null, OperatorLoginEventService.LOCKED, null);
                return locked(failure.scope(), failure.retryAfterSeconds());
            }
            recordAttempt(request, httpRequest, null, null,
                    LoginLockService.DEVICE_MAX_ATTEMPTS - failure.remainingOnDevice());
            Map<String, Object> body = new HashMap<>();
            body.put("error", e.getMessage());
            body.put("remainingAttempts", failure.remainingOnDevice());
            return ResponseEntity.status(401).body(body);
        }
    }

    /**
     * ログインの記録を 1 行（V222〔仮番〕）。result が null の失敗は ID が在るか・停止中かで分ける。
     * 応答の文言は変えない（ID が在るかどうかを外へ漏らさない）。記録が書けなくてもログインは止めない。
     */
    private void recordAttempt(LoginRequest request, HttpServletRequest http, LoginResponse ok,
                               String result, Integer attemptNo) {
        if (loginEventService == null) return;
        try {
            Long operatorId = ok != null ? ok.getOperatorId() : null;
            String name = ok != null ? ok.getOperatorName() : null;
            String role = ok != null ? ok.getRole() : null;
            String outcome = result;
            if (ok == null) {
                com.scrapmetalrecycling.entity.Operator target = authService.resolveLoginTarget(request);
                if (target != null) {
                    operatorId = target.getId();
                    name = target.getName();
                    role = target.getRole();
                }
                if (outcome == null) {
                    if (target == null) outcome = OperatorLoginEventService.UNKNOWN_ID;
                    else if (Boolean.FALSE.equals(target.getActive())) outcome = OperatorLoginEventService.INACTIVE;
                    else outcome = OperatorLoginEventService.BAD_PASSWORD;
                }
            }
            String code = request.getLoginCode() != null && !request.getLoginCode().isBlank()
                    ? LoginCodeNormalizer.normalize(request.getLoginCode()) : null;
            loginEventService.record(new OperatorLoginEventService.Attempt(
                    operatorId, name, role, code, outcome,
                    OperatorLoginEventService.BAD_PASSWORD.equals(outcome) ? attemptNo : null,
                    request.getDeviceId(), clientIpOf(http), http.getHeader("User-Agent")));
        } catch (RuntimeException e) {
            org.slf4j.LoggerFactory.getLogger(AuthController.class)
                    .warn("ログインの記録を作れなかった（ログインは止めない）: {}", e.toString());
        }
    }

    private static ResponseEntity<Map<String, Object>> locked(LoginLockService.Scope scope, long seconds) {
        long minutes = Math.max(1, (seconds + 59) / 60);
        return ResponseEntity.status(429).body(Map.of(
                "error", "ログイン試行回数超過。" + minutes + "分後に再試行してください。",
                "retryAfterSeconds", seconds,
                "lockScope", scope.name()
        ));
    }

    /** 前段（nginx）の後ろでは getRemoteAddr が常に前段になる。LookupDeviceService と同じ読み方 */
    private static String clientIpOf(HttpServletRequest request) {
        String real = request.getHeader("X-Real-IP");
        if (real != null && !real.isBlank()) return real.trim();
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) return forwarded.split(",")[0].trim();
        return request.getRemoteAddr();
    }

    /** Protected: get current user info */
    @GetMapping("/me")
    public ResponseEntity<?> getCurrentUser(HttpServletRequest request) {
        Long operatorId = (Long) request.getAttribute("operatorId");
        String operatorName = (String) request.getAttribute("operatorName");
        String role = (String) request.getAttribute("role");
        var currentActor = currentActorService.resolveById(operatorId);

        // ⚠️ Map.of(...) は null 値を受け付けず NPE になる。null になり得る値を載せるので
        // HashMap を使う（operatorName / role は request 属性なので理論上 null もあり得る）。
        Map<String, Object> body = new HashMap<>();
        body.put("operatorId", operatorId);
        body.put("operatorName", currentActor.map(a -> a.name()).orElse(operatorName));
        body.put("loginCode", currentActor.map(a -> a.loginCode()).orElse(null));
        body.put("role", currentActor.map(a -> a.role()).orElse(role));
        // ⚠️ hash は絶対に載せない。載せるのは「設定済みか」だけ
        body.put("hasPin", authService.hasPin(operatorId));
        // PIN の寿命（大王裁定: 既定 10 日で強制変更）。期限切れなら前端が変更画面へ送る
        body.put("pinExpired", authService.isPinExpired(operatorId, pinPolicyService.get().getPinMaxAgeDays()));
        // 他人の PIN を再設定できる人か（makoto だけ = PIN_RESET capability）
        body.put("canResetOthersPin", currentActor
                .map(a -> a.has(OperatorCapability.PIN_RESET)).orElse(false));
        // 緊急ロックの特別アカウントか（V219）。前端はこの人には緊急ロックの頁だけを出す
        body.put("emergencyLock", currentActor
                .map(a -> a.has(OperatorCapability.EMERGENCY_LOCK)).orElse(false));
        return ResponseEntity.ok(body);
    }

    /** Protected: change password */
    @PostMapping("/change-password")
    public ResponseEntity<?> changePassword(
            HttpServletRequest request,
            @RequestBody ChangePasswordRequest body) {
        Long operatorId = (Long) request.getAttribute("operatorId");
        try {
            authService.changePassword(operatorId, body.getOldPassword(), body.getNewPassword());
            return ResponseEntity.ok(Map.of("message", "パスワードを変更しました"));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    /**
     * Protected: PIN の設定・変更。
     * ⚠️ 「現在の PIN」による本人確認は総当たり防止つき（key="pin:"+operatorId、
     * verifyPin と同じ鍵）。ロック中は 429 — currentPassword 側の本人確認はこの
     * ロックの影響を受けない（AuthService.setOrChangePin 参照）。
     */
    @PostMapping("/pin")
    public ResponseEntity<?> setPin(HttpServletRequest request, @RequestBody SetPinRequest body) {
        Long operatorId = (Long) request.getAttribute("operatorId");
        try {
            authService.setOrChangePin(operatorId, body.getCurrentPassword(),
                    body.getCurrentPin(), body.getNewPin());
            return ResponseEntity.ok(Map.of("message", "PIN を設定しました"));
        } catch (PinLockedException e) {
            return ResponseEntity.status(429).body(Map.of("error", e.getMessage()));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    /** Protected: PIN 照合。⚠️ 4桁=1万通り。回数制限を外すと鍵ですらなくなる */
    @PostMapping("/pin/verify")
    public ResponseEntity<?> verifyPin(HttpServletRequest request, @RequestBody VerifyPinRequest body) {
        Long operatorId = (Long) request.getAttribute("operatorId");
        String key = "pin:" + operatorId;

        if (loginAttemptService.isBlocked(key)) {
            long min = loginAttemptService.getRemainingLockMinutes(key);
            return ResponseEntity.status(429)
                    .body(Map.of("error", "PIN の入力を" + min + "分間停止しています"));
        }
        if (authService.verifyPin(operatorId, body.getPin())) {
            loginAttemptService.recordSuccess(key);
            // ⚠️ 何も持ち帰らせない。V49 は「免除時間」を返し、前端がそれを
            // localStorage に書いて次回から素通りさせていた — その仕組みごと廃止した。
            return ResponseEntity.ok(Map.of("verified", true));
        }
        // 🔴 PIN の代わりにログインパスワードでも通す（大王裁定 2026-08-22）。
        // ⚠️ <b>この枝を総当たりカウンタに数えない</b> — PIN を何度外されても
        // パスワードでの通過は締め出さない（setOrChangePin と同じ流儀）。
        // 元々「PIN を忘れた場合」→ パスワードで再設定 → 入る、が開いていたので
        // 権限が増えるわけではない。通ったことは AuthService が WARN で残す。
        if (authService.verifyPinByPassword(operatorId, body.getPassword(), body.getPath())) {
            loginAttemptService.recordSuccess(key);
            return ResponseEntity.ok(Map.of("verified", true, "byPassword", true));
        }
        loginAttemptService.recordFailure(key);
        return ResponseEntity.status(401).body(Map.of("error", "PIN またはパスワードが違います"));
    }

    /**
     * Protected: PIN の関所の方針を読む（ログインしていれば誰でも）。
     *
     * <p>全操作員が読める必要がある —— 前端が「この画面は守られているか」を
     * 判定するのに使うため。秘密は含まない（どの画面を守るかは、守られている本人にも見える）。</p>
     */
    @GetMapping("/pin-policy")
    public ResponseEntity<?> getPinPolicy() {
        return ResponseEntity.ok(policyBody(pinPolicyService.get()));
    }

    /** ⚠️ Map.of は null を受け付けない。pausedUntil は普段 null なので HashMap で組む */
    private Map<String, Object> policyBody(PinPolicy p) {
        Map<String, Object> m = new HashMap<>();
        m.put("protectedPaths", PinPolicyService.asList(p));
        m.put("idleLockSeconds", p.getIdleLockSeconds());
        m.put("pinMaxAgeDays", p.getPinMaxAgeDays());
        m.put("pausedUntil", p.getPausedUntil());   // null = 稼働中
        m.put("pausedBy", p.getPausedBy());
        m.put("paused", pinPolicyService.isPaused());
        m.put("pauseMaxHours", PinPolicyService.PAUSE_MAX_HOURS);
        return m;
    }

    /**
     * Protected: 関所を一時停止する（<b>ADMIN のみ</b>）。
     *
     * <p>🔴 この端点へ来るには方針画面を開く必要があり、その画面は
     * `ALWAYS_PIN_PROTECTED` なので<b>一度 PIN を通さないと停止できない</b>。
     * 「座った人が最初にこれを押して関所を無効化する」を成立させないための配置。</p>
     */
    @PostMapping("/pin-policy/pause")
    @RequireRole("ADMIN")
    public ResponseEntity<?> pausePinPolicy(HttpServletRequest request, @RequestBody PinPauseRequest body) {
        String actor = (String) request.getAttribute("operatorName");
        try {
            int hours = body.getHours() == null ? 1 : body.getHours();
            return ResponseEntity.ok(policyBody(pinPolicyService.pause(hours, actor)));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    /** Protected: 停止を解いて即座に稼働へ戻す（ADMIN のみ） */
    @PostMapping("/pin-policy/resume")
    @RequireRole("ADMIN")
    public ResponseEntity<?> resumePinPolicy(HttpServletRequest request) {
        String actor = (String) request.getAttribute("operatorName");
        pinPolicyService.resume(actor);
        return ResponseEntity.ok(policyBody(pinPolicyService.get()));
    }

    /**
     * Protected: 全操作員の PIN 状態（<b>ADMIN のみ</b>）。hash も PIN 本体も載せない。
     * 「誰がまだ設定していないか」「誰が期限切れか」を見て、再設定を判断するための一覧。
     */
    @GetMapping("/pin-status")
    @RequireRole("ADMIN")
    public ResponseEntity<?> pinStatus() {
        int maxAge = pinPolicyService.get().getPinMaxAgeDays();
        return ResponseEntity.ok(authService.listPinStatus(maxAge));
    }

    /**
     * Protected: <b>他人の</b> PIN を再設定対象にする（消すだけ。新しい PIN はこちらで決めない）。
     *
     * <p>大王裁定「只有超级管理员能改，也就是 makoto」 —— ADMIN であることでは足りず、
     * {@code PIN_RESET} capability が要る。capability は login_code 鍵なので
     * 9/01 のリセットで operators.id が振り直されても別人へ移らない。</p>
     */
    @PostMapping("/pin/reset/{targetOperatorId}")
    @RequireRole("ADMIN")
    public ResponseEntity<?> resetOthersPin(HttpServletRequest request, @PathVariable Long targetOperatorId) {
        Long actorId = (Long) request.getAttribute("operatorId");
        String actorName = (String) request.getAttribute("operatorName");
        boolean canReset = currentActorService.resolveById(actorId)
                .map(a -> a.has(OperatorCapability.PIN_RESET)).orElse(false);
        try {
            authService.clearPinFor(targetOperatorId, canReset, actorName);
            return ResponseEntity.ok(Map.of("message", "PIN を消しました。本人が次回、設定し直します"));
        } catch (ForbiddenOperationException e) {
            return ResponseEntity.status(403).body(Map.of("error", e.getMessage()));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    /** Protected: PIN の関所の方針を変える。<b>ADMIN のみ</b>（会社の安全方針だから） */
    @PutMapping("/pin-policy")
    @RequireRole("ADMIN")
    public ResponseEntity<?> savePinPolicy(HttpServletRequest request, @RequestBody PinPolicyRequest body) {
        String actor = (String) request.getAttribute("operatorName");
        try {
            PinPolicy p = pinPolicyService.save(
                    body.getProtectedPaths(), body.getIdleLockSeconds(), body.getPinMaxAgeDays(), actor);
            return ResponseEntity.ok(policyBody(p));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }
}
