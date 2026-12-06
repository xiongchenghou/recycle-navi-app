package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.EmergencyLockService;
import com.scrapmetalrecycling.service.LoginLockService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * 緊急ロック（V219・大王 2026-11-20 問答卡）。特別アカウント（{@link OperatorCapability#EMERGENCY_LOCK}）だけが使える。
 *
 * <ul>
 *   <li>ロック: 確認 1 回で押せる（パスワード不要・速さ優先）。押した本人には新しいトークンを返す
 *       ——世代を上げたので、本人の他の端末（忘れて開けたままの PC を含む）も落ちる</li>
 *   <li>解除: 特別アカウントのパスワードを打ち直す。押した PC に居座った人が解除できないように</li>
 * </ul>
 * <p>ADMIN ロールと capability の<b>両方</b>を見る（PRICE_PUBLISH と同じ口径）。</p>
 */
@RestController
@RequestMapping("/emergency-lock")
@RequiredArgsConstructor
public class EmergencyLockController {

    private static final int EVENT_LIMIT = 10;

    private final EmergencyLockService emergencyLockService;
    private final CurrentActorService currentActorService;
    private final AuthService authService;
    private final LoginLockService loginLockService;

    @GetMapping("/status")
    @RequireRole("ADMIN")
    public ResponseEntity<?> status(HttpServletRequest http) {
        CurrentActor actor = requireEmergencyAccount(http);
        return ResponseEntity.ok(statusBody(actor));
    }

    @PostMapping("/lock")
    @RequireRole("ADMIN")
    public ResponseEntity<?> lock(HttpServletRequest http) {
        CurrentActor actor = requireEmergencyAccount(http);
        long epoch = emergencyLockService.lock(actor, clientIpOf(http));
        Map<String, Object> body = statusBody(actor);
        // 押した端末だけはこのまま使い続ける（前端は保存しているトークンを差し替える）
        body.put("token", authService.issueToken(actor.operatorId(), epoch));
        return ResponseEntity.ok(body);
    }

    @PostMapping("/unlock")
    @RequireRole("ADMIN")
    public ResponseEntity<?> unlock(HttpServletRequest http, @RequestBody(required = false) Map<String, String> request) {
        CurrentActor actor = requireEmergencyAccount(http);
        ResponseEntity<?> denied = checkPassword(actor, request, http);
        if (denied != null) return denied;
        emergencyLockService.unlock(actor, clientIpOf(http));
        return ResponseEntity.ok(statusBody(actor));
    }

    /**
     * 紙の回復コードを発行（大王卡答「另打一张纸质恢复码」）。パスワードを打ち直す。
     * 平文は応答で 1 回だけ返す（再表示できない）。再発行すると前の紙は無効。
     */
    @PostMapping("/recovery-code")
    @RequireRole("ADMIN")
    public ResponseEntity<?> issueRecoveryCode(HttpServletRequest http,
                                               @RequestBody(required = false) Map<String, String> request) {
        CurrentActor actor = requireEmergencyAccount(http);
        ResponseEntity<?> denied = checkPassword(actor, request, http);
        if (denied != null) return denied;
        String code = emergencyLockService.issueRecoveryCode(actor, clientIpOf(http));
        Map<String, Object> body = statusBody(actor);
        body.put("recoveryCode", code);
        return ResponseEntity.ok(body);
    }

    /**
     * 回復コードで特別アカウントのパスワードを付け直す。<b>ログイン不要</b>（PUBLIC_PATHS）・ロック中でも使える。
     * 回数制限はログインと同じ錠（鍵は {@code recover:} を前に付けて別に数える）。
     * どこが違ったか（ID・コード・特別アカウントでない）は言わない。
     */
    @PostMapping("/recover")
    public ResponseEntity<?> recover(HttpServletRequest http, @RequestBody(required = false) Map<String, String> request) {
        String loginCode = request != null ? request.get("loginCode") : null;
        String code = request != null ? request.get("recoveryCode") : null;
        String newPassword = request != null ? request.get("newPassword") : null;
        String normalized = loginCode == null ? "" : com.scrapmetalrecycling.util.LoginCodeNormalizer.normalize(loginCode);
        String key = "recover:" + normalized;
        String device = LoginLockService.deviceKeyOf(request != null ? request.get("deviceId") : null, clientIpOf(http));
        LoginLockService.Gate gate = loginLockService.check(key, device);
        if (gate.blocked()) {
            long minutes = Math.max(1, (gate.retryAfterSeconds() + 59) / 60);
            return ResponseEntity.status(429).body(Map.of(
                    "message", "入力回数を超えました。" + minutes + "分後に再試行してください。"));
        }
        if (newPassword == null || newPassword.length() < EmergencyLockService.MIN_PASSWORD_LENGTH) {
            return ResponseEntity.badRequest().body(Map.of("message", "パスワードは6文字以上必要です"));
        }
        if (!emergencyLockService.recover(normalized, code, newPassword, clientIpOf(http))) {
            loginLockService.recordFailure(key, device);
            return ResponseEntity.badRequest().body(Map.of("message", "ログインIDか回復コードが正しくありません"));
        }
        loginLockService.recordSuccess(key, device);
        // 忘れて打ち間違えた分のログインの錠も外す。残すと新しいパスワードでも 429 のまま入れず、
        // ロック中なら誰も解除できない（PR #1778 査読）。回復コードが当たった＝本人と見なせる
        loginLockService.unlock(normalized);
        return ResponseEntity.ok(Map.of("recovered", true));
    }

    /** パスワードの打ち直し（解除・回復コード発行で共通）。通れば null */
    private ResponseEntity<?> checkPassword(CurrentActor actor, Map<String, String> request, HttpServletRequest http) {
        String device = LoginLockService.deviceKeyOf(null, clientIpOf(http));
        LoginLockService.Gate gate = loginLockService.check(actor.loginCode(), device);
        if (gate.blocked()) {
            long minutes = Math.max(1, (gate.retryAfterSeconds() + 59) / 60);
            return ResponseEntity.status(429).body(Map.of(
                    "message", "パスワードの入力回数を超えました。" + minutes + "分後に再試行してください。"));
        }
        String password = request != null ? request.get("password") : null;
        if (!authService.verifyPassword(actor.operatorId(), password)) {
            loginLockService.recordFailure(actor.loginCode(), device);
            // 401 にしない —— 前端の共通処理がログイン画面へ飛ばしてしまう
            return ResponseEntity.badRequest().body(Map.of("message", "パスワードが正しくありません"));
        }
        loginLockService.recordSuccess(actor.loginCode(), device);
        return null;
    }

    private CurrentActor requireEmergencyAccount(HttpServletRequest http) {
        CurrentActor actor = currentActorService.requireActor(http);
        if (!actor.isAdmin() || !actor.has(OperatorCapability.EMERGENCY_LOCK)) {
            throw new ForbiddenOperationException("緊急ロックは特別アカウントだけが操作できます");
        }
        return actor;
    }

    private Map<String, Object> statusBody(CurrentActor actor) {
        EmergencyLockService.State state = emergencyLockService.state();
        List<Map<String, Object>> events = emergencyLockService.recentEvents(EVENT_LIMIT).stream()
                .map(e -> {
                    Map<String, Object> m = new HashMap<>();
                    m.put("action", e.action());
                    m.put("occurredAt", e.occurredAt());
                    m.put("loginCode", e.loginCode());
                    m.put("clientIp", e.clientIp());
                    return m;
                })
                .toList();
        Map<String, Object> body = new HashMap<>();
        body.put("locked", state.locked());
        body.put("lockedAt", state.lockedAt());
        body.put("lockedBy", state.lockedByLoginCode());
        body.put("events", events);
        // 紙の回復コード: 在るか・いつ刷ったかだけ（平文は二度と出さない）
        Optional<EmergencyLockService.RecoveryCodeInfo> recovery = emergencyLockService.recoveryCodeInfo(actor.loginCode());
        body.put("recoveryCodeIssuedAt", recovery.map(EmergencyLockService.RecoveryCodeInfo::issuedAt).orElse(null));
        return body;
    }

    /** 前段（nginx）の後ろ。AuthController と同じ読み方 */
    private static String clientIpOf(HttpServletRequest request) {
        String real = request.getHeader("X-Real-IP");
        if (real != null && !real.isBlank()) return real.trim();
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) return forwarded.split(",")[0].trim();
        return request.getRemoteAddr();
    }
}
