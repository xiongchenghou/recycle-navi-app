package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.AuthDTO;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.OperatorDeletionAssessment;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.entity.OperatorProfile;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.LoginLockService;
import com.scrapmetalrecycling.service.OperatorAccountWriteService;
import com.scrapmetalrecycling.service.OperatorChangeEventService;
import com.scrapmetalrecycling.service.OperatorDeletionService;
import com.scrapmetalrecycling.service.OperatorLoginEventService;
import com.scrapmetalrecycling.service.OperatorProfileService;
import com.scrapmetalrecycling.service.OperatorRecordsQueryService;
import com.scrapmetalrecycling.service.OperatorSessionService;
import com.scrapmetalrecycling.util.LoginCodeNormalizer;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 操作員管理（F6 で管理機能を追加）。
 *
 * <p>F6 以前は「作成 API はあるが login_code を書かないため、作った操作員が
 * ログインできない」という壊れた状態で、ロール変更・無効化に至っては
 * RDS に直接 SQL を打つしかなかった。前台/後台分離はロールの割当てが
 * 業主自身の手でできて初めて機能するので、ここで管理一式を揃える。
 *
 * <p>停止・ロール変更・パスワード再設定・強制ログアウトは<b>数秒で効く</b>（V222〔仮番〕・裁定 305〔仮番〕）:
 * その人のトークン世代（{@link OperatorSessionService}）を上げ、{@code JwtAuthFilter} が毎リクエスト突き合わせる。
 * それ以前は JWT のロールが発行時のスナップショットのまま、次の朝 4:00 まで旧い権限で通っていた。</p>
 *
 * <p>管理者が人を変えた操作は<b>同じ取引で</b>変更の記録（{@link OperatorChangeEventService}）へ書く。
 * 記録が書けなければ操作ごと巻き戻る（「誰が誰を変えたか」に答えられない変更を残さない）。</p>
 */
@RestController
@RequestMapping("/operators")
@RequiredArgsConstructor
public class OperatorController {

    private final OperatorMapper operatorMapper;
    private final AuthService authService;
    private final OperatorDeletionService deletionService;
    private final OperatorProfileService profileService;
    private final OperatorCapabilityMapper capabilityMapper;
    private final CurrentActorService currentActorService;
    private final OperatorChangeEventService changeEvents;
    private final OperatorSessionService sessionService;
    private final OperatorLoginEventService loginEvents;
    private final OperatorRecordsQueryService records;
    private final OperatorAccountWriteService accountWrites;
    private final LoginLockService loginLockService;

    /** 作成と同じ形（AuthDTO.CreateOperatorRequest） */
    private static final Pattern LOGIN_CODE_FORMAT = Pattern.compile("[a-zA-Z0-9_-]{2,32}");
    private static final int NAME_MAX = 100;
    private static final ObjectMapper PROFILE_JSON = new ObjectMapper()
            .registerModule(new JavaTimeModule())
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);

    /**
     * この API から付与・撤回できる capability の白名单。
     *
     * <p>意図して CASH_FUND_MANAGE だけ。PRICE_PUBLISH / PIN_RESET は大王裁定の
     * 個別指定（移行 V51 等）で入れており、画面から気軽に配れるようにすると
     * 「誤配は権限にしない」（契約 PPS-DEC-010）の前提が崩れる。
     * 増やすときは 1 件ずつ、裁定を添えてここへ足す。</p>
     */
    private static final Set<String> GRANTABLE_CAPABILITIES =
            Set.of(OperatorCapability.CASH_FUND_MANAGE);

    /** 入力者ドロップダウン用の公開一覧（有効な操作員の id/name のみ） */
    @GetMapping
    public ResponseEntity<List<AuthDTO.OperatorPublicDTO>> getAll() {
        return ResponseEntity.ok(
            operatorMapper.selectList(null).stream()
                .filter(op -> op.getActive() != null && op.getActive())
                .map(op -> AuthDTO.OperatorPublicDTO.builder()
                    .id(op.getId()).name(op.getName()).build())
                .toList()
        );
    }

    /** 管理用一覧（無効化済みも含む全操作員 + ロール/ログインID） */
    @RequireRole("ADMIN")
    @GetMapping("/manage")
    public ResponseEntity<List<Map<String, Object>>> listForManagement() {
        Map<Long, OperatorRecordsQueryService.ListExtras> extras = records.listExtras();
        return ResponseEntity.ok(
            operatorMapper.selectList(null).stream()
                .map(op -> {
                    Map<String, Object> m = new java.util.LinkedHashMap<>();
                    m.put("id", op.getId());
                    m.put("name", op.getName());
                    m.put("loginCode", op.getLoginCode());
                    m.put("role", op.getRole());
                    m.put("active", op.getActive() != null && op.getActive());
                    m.put("lastLoginAt", op.getLastLoginAt());
                    // 緊急ロックの特別アカウント（V219）: 画面は鍵の札を出し、変更の口を理由 1 行に替える
                    m.put("emergencyLock", isEmergencyAccount(op));
                    m.put("mustChangePassword", Boolean.TRUE.equals(op.getMustChangePassword()));
                    m.put("createdAt", op.getCreatedAt());   // NULL = V50 より前（作成日不明）
                    OperatorRecordsQueryService.ListExtras x = extras == null ? null : extras.get(op.getId());
                    m.put("testAccount", x != null && x.testAccount());
                    m.put("lastLoginDevice", x == null ? null : x.lastLoginDevice());
                    m.put("todayDevices", x == null ? 0 : x.todayDevices());
                    m.put("slips30d", profileService.slipsLast30Days(op.getId(), op.getName()));
                    return m;
                })
                .toList()
        );
    }

    @PostMapping
    @RequireRole("ADMIN")
    @Transactional
    public ResponseEntity<?> createOperator(@Valid @RequestBody AuthDTO.CreateOperatorRequest request,
                                            HttpServletRequest http) {
        String role = request.getRole() == null ? "OPERATOR" : request.getRole();
        // 照合と同じ形で保存する（全角で登録すると、照合側の半角化と食い違って本人が入れない）
        String loginCode = LoginCodeNormalizer.normalize(request.getLoginCode());

        // login_code はログインの照合キー — 重複すると先に居た人が事実上締め出されるため一意を強制
        boolean exists = operatorMapper.selectList(null).stream()
                .anyMatch(op -> loginCode.equalsIgnoreCase(op.getLoginCode()));
        if (exists) {
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "ログインID「" + loginCode + "」は既に使われています"));
        }
        // 誰も使っていなくても、前の人の権限の記録が残っている ID では作らない（権限を黙って引き継がせない）
        ResponseEntity<?> leftover = rejectIfLeftoverRows(loginCode);
        if (leftover != null) return leftover;

        Operator op = Operator.builder()
                .name(request.getName())
                .loginCode(loginCode)
                .passwordHash(authService.hashPassword(request.getPassword()))
                .role(role)
                .active(true)
                .mustChangePassword(true)  // 初回ログインで本人がパスワードを付け直す
                // ⚠️ 作成時刻はアプリ側で入れる。DB の DEFAULT CURRENT_TIMESTAMP に任せると
                // RDS の時区(UTC)で書かれ、アプリが書く last_login_at(JVM = Asia/Tokyo)と
                // 9 時間ずれる。列は TIMESTAMP（時区を持たない）なので、ずれたまま同居する。
                // 本番実測: qaadmin の created_at 10:49(UTC) / last_login_at 19:50(JST) —— 実際は 1 分差。
                .createdAt(java.time.LocalDateTime.now())
                .build();
        operatorMapper.insert(op);
        changeEvents.record(actor(http), op, OperatorChangeEventService.CREATE, null,
                values("name", op.getName(), "loginCode", op.getLoginCode(), "role", op.getRole()));

        return ResponseEntity.ok(Map.of(
                "id", op.getId(),
                "name", op.getName(),
                "loginCode", op.getLoginCode(),
                "role", op.getRole()
        ));
    }

    /** ロール変更（自分自身の降格は不可 — 最後の ADMIN を失う事故防止） */
    @RequireRole("ADMIN")
    @PatchMapping("/{id}/role")
    @Transactional
    public ResponseEntity<?> changeRole(@PathVariable Long id,
                                        @Valid @RequestBody AuthDTO.ChangeRoleRequest request,
                                        HttpServletRequest http) {
        Operator op = requireOperator(id);
        ResponseEntity<?> protectedAccount = rejectIfOthersEmergencyAccount(op, http);
        if (protectedAccount != null) return protectedAccount;
        Long callerId = (Long) http.getAttribute("operatorId");
        if (op.getId().equals(callerId) && !"ADMIN".equals(request.getRole())) {
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "自分自身を降格することはできません（別の ADMIN から操作してください）"));
        }
        String before = op.getRole() == null ? "OPERATOR" : op.getRole();
        if (before.equals(request.getRole())) {
            // 同じ役割を押し直しただけ: 世代も記録も動かさない（落とされる理由が無い）
            return ResponseEntity.ok(Map.of("id", op.getId(), "role", before, "changed", false));
        }
        changeEvents.record(actor(http), op, OperatorChangeEventService.ROLE,
                values("role", before), values("role", request.getRole()));
        op.setRole(request.getRole());
        operatorMapper.updateById(op);
        sessionService.revoke(op.getId(), OperatorSessionService.ROLE_CHANGED, before + "→" + request.getRole());
        return ResponseEntity.ok(Map.of("id", op.getId(), "role", op.getRole(), "changed", true));
    }

    /** 有効/無効の切替（自分自身の無効化は不可） */
    @RequireRole("ADMIN")
    @PatchMapping("/{id}/active")
    @Transactional
    public ResponseEntity<?> changeActive(@PathVariable Long id,
                                          @RequestBody Map<String, Boolean> body,
                                          HttpServletRequest http) {
        Boolean active = body.get("active");
        if (active == null) {
            return ResponseEntity.badRequest().body(Map.of("message", "active は必須です"));
        }
        Operator op = requireOperator(id);
        ResponseEntity<?> protectedAccount = rejectIfOthersEmergencyAccount(op, http);
        if (protectedAccount != null) return protectedAccount;
        Long callerId = (Long) http.getAttribute("operatorId");
        if (op.getId().equals(callerId) && !active) {
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "自分自身を無効化することはできません"));
        }
        boolean wasActive = op.getActive() == null || op.getActive();
        if (wasActive == active) {
            return ResponseEntity.ok(Map.of("id", op.getId(), "active", active, "changed", false));
        }
        changeEvents.record(actor(http), op,
                active ? OperatorChangeEventService.REACTIVATE : OperatorChangeEventService.DEACTIVATE,
                values("active", wasActive), values("active", active));
        op.setActive(active);
        operatorMapper.updateById(op);
        if (!active) {
            // 開いている端末を数秒で落とす（再開しても旧いトークンは戻らない: 世代は下げない）
            sessionService.revoke(op.getId(), OperatorSessionService.DEACTIVATED, null);
        }
        return ResponseEntity.ok(Map.of("id", op.getId(), "active", op.getActive(), "changed", true));
    }

    /** パスワードリセット（本人は次回ログインで変更を強制される） */
    @RequireRole("ADMIN")
    @PostMapping("/{id}/reset-password")
    @Transactional
    public ResponseEntity<?> resetPassword(@PathVariable Long id,
                                           @Valid @RequestBody AuthDTO.ResetPasswordRequest request,
                                           HttpServletRequest http) {
        Operator op = requireOperator(id);
        ResponseEntity<?> protectedAccount = rejectIfOthersEmergencyAccount(op, http);
        if (protectedAccount != null) return protectedAccount;
        if (isEmergencyAccount(op)) {
            // 本人でもここでは変えさせない: 今のパスワードを問わない口なので、ロックを押した後に
            // 開いたままの特別アカウントの端末に居座った人が付け替えて解除できてしまう（PR #1778 査読）。
            // 本人は「パスワード変更」（今のパスワードが要る）か紙の回復コードで変える
            return ResponseEntity.status(403).body(Map.of(
                    "message", "特別アカウントのパスワードは「パスワード変更」（今のパスワードが要ります）か紙の回復コードで変えてください"));
        }
        Long callerId = (Long) http.getAttribute("operatorId");
        if (op.getId().equals(callerId)) {
            // 自分に仮のパスワードを付けると、今の端末ごと自分を締め出す（D 稿: 自分の行は「パスワードを変える ›」）
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "自分のパスワードは「パスワード変更」で変えてください"));
        }
        // 値は記録しない。「再設定した」事実だけ
        changeEvents.record(actor(http), op, OperatorChangeEventService.PASSWORD_RESET, null, null);
        op.setPasswordHash(authService.hashPassword(request.getPassword()));
        op.setMustChangePassword(true);
        operatorMapper.updateById(op);
        sessionService.revoke(op.getId(), OperatorSessionService.PASSWORD_RESET, null);
        return ResponseEntity.ok(Map.of("id", op.getId(), "reset", true));
    }

    /**
     * 物理削除。<b>業務の痕跡が 1 つも無いときだけ</b>消す。
     *
     * <p>誤って作った空アカウントは掃除できるべきだが、伝票や監査記録の付いた人を
     * 消すと「誰が入力したのか」を辿る手がかりが名前だけになる（このシステムは
     * operators への外部キーを持たない）。痕跡のある人は無効化に留める。</p>
     *
     * <p>止めるときは <b>409 と理由（件数つき）</b>を返す。理由が無いと業主は
     * 無効化との使い分けを判断できず、結局 RDS を直接触ることになる。</p>
     */
    @RequireRole("ADMIN")
    @DeleteMapping("/{id}")
    @Transactional
    public ResponseEntity<?> deleteOperator(@PathVariable Long id, HttpServletRequest http) {
        Operator op = requireOperator(id);
        ResponseEntity<?> protectedAccount = rejectIfOthersEmergencyAccount(op, http);
        if (protectedAccount != null) return protectedAccount;
        Long callerId = (Long) http.getAttribute("operatorId");
        if (op.getId().equals(callerId)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "自分自身を削除することはできません（別の ADMIN から操作してください）"));
        }

        OperatorDeletionAssessment assessment = deletionService.assess(op);
        if (!assessment.deletable()) {
            String detail = assessment.blockers().stream()
                    .map(b -> b.label() + " " + b.count() + " 件")
                    .collect(java.util.stream.Collectors.joining("・"));
            return ResponseEntity.status(409).body(Map.of(
                    "message", op.getName() + " には " + detail
                            + " が残っているため削除できません。無効化をご利用ください。",
                    "blockers", assessment.blockers()));
        }

        changeEvents.record(actor(http), op, OperatorChangeEventService.DELETE,
                values("name", op.getName(), "loginCode", op.getLoginCode(), "role", op.getRole()), null);
        deletionService.deleteWithAttachments(op);
        return ResponseEntity.ok(Map.of("id", id, "deleted", true, "name", op.getName()));
    }

    /**
     * capability の付与（現状は CASH_FUND_MANAGE 専用）。
     *
     * <p>鍵は login_code（{@link OperatorCapability} の Javadoc 参照 — 9/1 リセットで
     * operators.id が振り直されるため）。{@code uk_operator_capability} は
     * (login_code, capability) の<b>全体 UNIQUE</b>なので、撤回済み行がある場合の
     * 再付与は INSERT ではなく revoked_at を消す UPDATE（{@code reactivate}）。
     * 有効な行が既にあれば何もしない（冪等 — {@code granted:false} で現状を返す）。</p>
     *
     * <p>時刻はアプリ側で入れる（この表は TIMESTAMPTZ ↔ OffsetDateTime の口径。
     * DB の DEFAULT now() に任せると UTC の壁時計で書かれる）。</p>
     */
    @RequireRole("ADMIN")
    @PostMapping("/{id}/capabilities")
    @Transactional
    public ResponseEntity<?> grantCapability(@PathVariable Long id,
                                             @RequestBody Map<String, String> body,
                                             HttpServletRequest http) {
        String capability = body != null ? body.get("capability") : null;
        ResponseEntity<?> rejected = rejectUnlessGrantable(capability);
        if (rejected != null) return rejected;

        Operator op = requireOperator(id);
        String loginCode = op.getLoginCode();

        OperatorCapability existing = capabilityMapper.findByLoginCodeAndCapability(loginCode, capability);
        if (existing != null && existing.getRevokedAt() == null) {
            // 既に有効 — 二重付与の行は作らない（冪等）
            return ResponseEntity.ok(Map.of(
                    "operatorId", id, "loginCode", loginCode, "capability", capability,
                    "granted", false, "alreadyActive", true));
        }

        Optional<CurrentActor> actor = currentActorService.resolve(http);
        OffsetDateTime now = OffsetDateTime.now();
        if (existing != null) {
            capabilityMapper.reactivate(existing.getId(), now,
                    actor.map(CurrentActor::operatorId).orElse(null),
                    actor.map(CurrentActor::loginCode).orElse(null),
                    op.getId());
        } else {
            capabilityMapper.insert(OperatorCapability.builder()
                    .loginCode(loginCode)
                    .capability(capability)
                    .grantedAt(now)
                    .grantedByOperatorId(actor.map(CurrentActor::operatorId).orElse(null))
                    .grantedByLoginCode(actor.map(CurrentActor::loginCode).orElse(null))
                    .grantedOperatorIdSnapshot(op.getId())
                    .build());
        }
        changeEvents.record(actor.orElse(null), op, OperatorChangeEventService.CAPABILITY_GRANT,
                null, values("capability", capability));
        return ResponseEntity.ok(Map.of(
                "operatorId", id, "loginCode", loginCode, "capability", capability,
                "granted", true));
    }

    /**
     * capability の撤回。行は消さず revoked_at を書く（監査を残す）。
     * 有効な行が無ければ何もせず {@code revoked:false} を返す（冪等）。
     */
    @RequireRole("ADMIN")
    @DeleteMapping("/{id}/capabilities/{capability}")
    @Transactional
    public ResponseEntity<?> revokeCapability(@PathVariable Long id,
                                              @PathVariable String capability,
                                              HttpServletRequest http) {
        ResponseEntity<?> rejected = rejectUnlessGrantable(capability);
        if (rejected != null) return rejected;

        Operator op = requireOperator(id);
        int updated = capabilityMapper.revokeActive(op.getLoginCode(), capability, OffsetDateTime.now());
        if (updated == 0) {
            return ResponseEntity.ok(Map.of(
                    "operatorId", id, "loginCode", op.getLoginCode(), "capability", capability,
                    "revoked", false, "message", "この capability はもともと付与されていません"));
        }
        changeEvents.record(actor(http), op, OperatorChangeEventService.CAPABILITY_REVOKE,
                values("capability", capability), null);
        return ResponseEntity.ok(Map.of(
                "operatorId", id, "loginCode", op.getLoginCode(), "capability", capability,
                "revoked", true));
    }

    /** 白名单チェック。通れば null、弾くなら 400 のレスポンス */
    private ResponseEntity<?> rejectUnlessGrantable(String capability) {
        if (capability == null || !GRANTABLE_CAPABILITIES.contains(capability)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "この API で付与・撤回できる capability は "
                            + String.join("/", GRANTABLE_CAPABILITIES) + " のみです: " + capability));
        }
        return null;
    }

    /**
     * 詳細パネル用。人事档案 + 業務実績 + 「消せるか」の判定を 1 往復で返す。
     *
     * <p>削除可否を一緒に返すのは、<b>押してから断られる</b>のを避けるため。
     * 前端はこれを見て削除ボタンを最初から無効にし、理由をその場に出す。</p>
     */
    @RequireRole("ADMIN")
    @GetMapping("/{id}/detail")
    public ResponseEntity<?> getDetail(@PathVariable Long id, HttpServletRequest http) {
        Operator op = requireOperator(id);
        Long callerId = (Long) http.getAttribute("operatorId");
        OperatorDeletionAssessment assessment = deletionService.assess(op);

        Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("id", op.getId());
        body.put("name", op.getName());
        body.put("loginCode", op.getLoginCode());
        body.put("role", op.getRole());
        body.put("active", op.getActive() != null && op.getActive());
        body.put("lastLoginAt", op.getLastLoginAt());
        body.put("createdAt", op.getCreatedAt());   // NULL = V50 より前に作られた行（時刻不明）
        // 有効な capability 名の一覧（鍵は login_code — 判定と同じ口径）
        body.put("capabilities", capabilityMapper.findActiveCapabilities(op.getLoginCode()));
        body.put("profile", profileService.getOrEmpty(id));
        body.put("stats", profileService.workStats(op.getId(), op.getName()));
        body.put("slips30d", profileService.slipsLast30Days(op.getId(), op.getName()));
        body.put("deletable", assessment.deletable() && !op.getId().equals(callerId));
        body.put("deleteBlockers", assessment.blockers());
        body.put("isSelf", op.getId().equals(callerId));
        body.put("emergencyLock", isEmergencyAccount(op));
        body.put("mustChangePassword", Boolean.TRUE.equals(op.getMustChangePassword()));
        body.put("testAccount", records.isTestAccount(op.getId()));
        body.put("formerNames", records.formerNames(op.getId()));
        body.put("devicesToday", records.devicesToday(op.getId()));
        body.put("recentChanges", records.changeEvents(op.getId(), 20).get("events"));
        body.put("recordsSince", records.recordsSince());
        return ResponseEntity.ok(body);
    }

    /** 人事档案の保存（作成時は空でよく、後からいつでも足せる） */
    @RequireRole("ADMIN")
    @PutMapping("/{id}/profile")
    @Transactional
    public ResponseEntity<?> saveProfile(@PathVariable Long id,
                                         @RequestBody OperatorProfile profile,
                                         HttpServletRequest http) {
        Operator op = requireOperator(id);
        List<String> changed = changedProfileFields(profileService.getOrEmpty(id), profile);
        profileService.save(id, profile);
        if (!changed.isEmpty()) {
            // 住所・電話などの値は記録へ写さない（項目名だけ）
            changeEvents.record(actor(http), op, OperatorChangeEventService.PROFILE, null,
                    values("fields", changed));
        }
        return ResponseEntity.ok(Map.of("id", id, "saved", true));
    }

    /**
     * この人のすべての端末をログアウトさせる（D 稿「すべての端末をログアウト」）。
     *
     * <p>自分に対して押したときは「ほかの端末をログアウト」: 世代を上げたうえで<b>この端末へ新しいトークンを返す</b>
     * （本機は落とさない）。他人なら、その人の次のリクエストで理由つきの 401 になる。</p>
     */
    @RequireRole("ADMIN")
    @PostMapping("/{id}/logout")
    @Transactional
    public ResponseEntity<?> logoutEverywhere(@PathVariable Long id, HttpServletRequest http) {
        Operator op = requireOperator(id);
        ResponseEntity<?> protectedAccount = rejectIfOthersEmergencyAccount(op, http);
        if (protectedAccount != null) return protectedAccount;
        Long callerId = (Long) http.getAttribute("operatorId");
        CurrentActor actor = actor(http);
        changeEvents.record(actor, op, OperatorChangeEventService.LOGOUT, null, null);
        if (op.getId().equals(callerId)) {
            sessionService.revoke(op.getId(), OperatorSessionService.LOGGED_OUT_BY_SELF, null);
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("id", op.getId());
            body.put("loggedOut", true);
            body.put("self", true);
            body.put("token", authService.issueFreshToken(op.getId()));
            return ResponseEntity.ok(body);
        }
        sessionService.revoke(op.getId(), OperatorSessionService.LOGGED_OUT_BY_ADMIN, null);
        loginEvents.recordForcedLogout(op.getId(), op.getName(),
                actor == null ? null : actor.loginCode(), actor == null ? null : actor.name());
        return ResponseEntity.ok(Map.of("id", op.getId(), "loggedOut", true, "self", false));
    }

    /**
     * 名前を変える。旧い名前は残し、30 日の伝票・実績・削除の門は旧い名前の伝票も数える
     * （伝票は担当者を名前の文字列で持つ）。ほかの人の今・旧い名前とは重ねない。
     */
    @RequireRole("ADMIN")
    @PatchMapping("/{id}/name")
    @Transactional
    public ResponseEntity<?> rename(@PathVariable Long id,
                                    @RequestBody Map<String, String> body,
                                    HttpServletRequest http) {
        String name = body == null || body.get("name") == null ? "" : body.get("name").strip();
        if (name.isEmpty() || name.length() > NAME_MAX) {
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "名前は 1〜" + NAME_MAX + " 文字で入力してください"));
        }
        Operator op = requireOperator(id);
        ResponseEntity<?> protectedAccount = rejectIfOthersEmergencyAccount(op, http);
        if (protectedAccount != null) return protectedAccount;
        if (name.equals(op.getName())) {
            return ResponseEntity.ok(Map.of("id", op.getId(), "name", name, "changed", false));
        }
        if (accountWrites.nameTakenByOthers(op.getId(), name)) {
            return ResponseEntity.status(409).body(Map.of(
                    "message", "「" + name + "」はほかの人が使っています（今の名前か、以前の名前）。伝票の担当者が見分けられなくなるため使えません"));
        }
        CurrentActor actor = actor(http);
        changeEvents.record(actor, op, OperatorChangeEventService.RENAME,
                values("name", op.getName()), values("name", name));
        accountWrites.rememberFormerName(op.getId(), op.getName(), actor == null ? null : actor.loginCode());
        op.setName(name);
        operatorMapper.updateById(op);
        return ResponseEntity.ok(Map.of("id", op.getId(), "name", name, "changed", true));
    }

    /**
     * 前の人の権限の記録（できること・紙の回復コード）が残っている ID なら 409 と理由。残っていなければ null。
     * 新規作成・ID の変更の両方で使う —— その ID を名乗った瞬間に、前の人の権限を黙って引き継ぐため
     * （{@code OperatorDeletionService} が削除を止めて防いでいる穴の、作る・変える側）。
     */
    private ResponseEntity<?> rejectIfLeftoverRows(String loginCode) {
        if (accountWrites.countLoginCodeKeyedRows(loginCode) == 0) return null;
        return ResponseEntity.status(409).body(Map.of(
                "message", "ログインID「" + loginCode + "」には以前の人の権限の記録が残っているため使えません。別のログインIDにしてください"));
    }

    /**
     * ログイン ID を変える。ID を鍵にしている「できること」を一緒に移し、旧い ID の締め出しは解く。
     * 特別アカウントは本人でも変えられない（紙の回復コードが ID に結び付いている）。
     */
    @RequireRole("ADMIN")
    @PatchMapping("/{id}/login-code")
    @Transactional
    public ResponseEntity<?> changeLoginCode(@PathVariable Long id,
                                             @RequestBody Map<String, String> body,
                                             HttpServletRequest http) {
        String raw = body == null ? null : body.get("loginCode");
        String loginCode = raw == null ? "" : LoginCodeNormalizer.normalize(raw.strip());
        if (!LOGIN_CODE_FORMAT.matcher(loginCode).matches()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "ログインIDは半角英数字2〜32文字で入力してください"));
        }
        Operator op = requireOperator(id);
        if (isEmergencyAccount(op)) {
            return ResponseEntity.status(403).body(Map.of(
                    "message", "特別アカウントのログインIDは変えられません（紙の回復コードが ID に結び付いています）"));
        }
        String before = op.getLoginCode();
        if (loginCode.equals(before)) {
            return ResponseEntity.ok(Map.of("id", op.getId(), "loginCode", loginCode, "changed", false));
        }
        boolean taken = operatorMapper.selectList(null).stream()
                .anyMatch(o -> !o.getId().equals(op.getId()) && loginCode.equalsIgnoreCase(o.getLoginCode()));
        if (taken) {
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "ログインID「" + loginCode + "」は既に使われています"));
        }
        // 誰も使っていなくても、前の人の権限の記録が残っている ID は渡さない（撞号の 500・権限の引き継ぎを防ぐ）
        ResponseEntity<?> leftover = rejectIfLeftoverRows(loginCode);
        if (leftover != null) return leftover;
        changeEvents.record(actor(http), op, OperatorChangeEventService.LOGIN_CODE,
                values("loginCode", before), values("loginCode", loginCode));
        op.setLoginCode(loginCode);
        operatorMapper.updateById(op);
        if (before != null) {
            accountWrites.moveLoginCodeKeyedRows(before, loginCode);
            loginLockService.unlock(before);
        }
        return ResponseEntity.ok(Map.of("id", op.getId(), "loginCode", loginCode, "changed", true));
    }

    /** 検証用の札（管理者が手で付ける・名前から自動では付けない） */
    @RequireRole("ADMIN")
    @PatchMapping("/{id}/test-account")
    @Transactional
    public ResponseEntity<?> setTestAccount(@PathVariable Long id,
                                            @RequestBody Map<String, Boolean> body,
                                            HttpServletRequest http) {
        Boolean value = body == null ? null : body.get("testAccount");
        if (value == null) {
            return ResponseEntity.badRequest().body(Map.of("message", "testAccount は必須です"));
        }
        Operator op = requireOperator(id);
        ResponseEntity<?> protectedAccount = rejectIfOthersEmergencyAccount(op, http);
        if (protectedAccount != null) return protectedAccount;
        if (accountWrites.setTestAccount(op.getId(), value)) {
            changeEvents.record(actor(http), op, OperatorChangeEventService.TEST_ACCOUNT,
                    values("testAccount", !value), values("testAccount", value));
            return ResponseEntity.ok(Map.of("id", op.getId(), "testAccount", value, "changed", true));
        }
        return ResponseEntity.ok(Map.of("id", op.getId(), "testAccount", value, "changed", false));
    }

    /** ログインの記録（days = 1 / 7 / 30） */
    @RequireRole("ADMIN")
    @GetMapping("/login-events")
    public ResponseEntity<?> listLoginEvents(@RequestParam(defaultValue = "1") int days,
                                             @RequestParam(required = false) Long operatorId,
                                             @RequestParam(defaultValue = "false") boolean failuresOnly) {
        Map<String, Object> body = records.loginEvents(days, operatorId, failuresOnly);
        // 「締め出し中 n 人」: いま締め出されている ID の数（記録ではなく現在の状態）
        long lockedPeople = operatorMapper.selectList(null).stream()
                .map(Operator::getLoginCode)
                .filter(Objects::nonNull)
                .filter(code -> loginLockService.lockedUntil(code).isPresent())
                .count();
        @SuppressWarnings("unchecked")
        Map<String, Object> summary = (Map<String, Object>) body.get("summary");
        if (summary != null) summary.put("lockedPeople", lockedPeople);
        return ResponseEntity.ok(body);
    }

    /** 変更の記録（新しい順） */
    @RequireRole("ADMIN")
    @GetMapping("/change-events")
    public ResponseEntity<?> listChangeEvents(@RequestParam(required = false) Long operatorId,
                                              @RequestParam(defaultValue = "200") int limit) {
        return ResponseEntity.ok(records.changeEvents(operatorId, limit));
    }

    private CurrentActor actor(HttpServletRequest http) {
        return currentActorService.resolve(http).orElse(null);
    }

    /** 変更の記録の前後の値（null を許す Map.of 代わり） */
    private static Map<String, Object> values(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            m.put((String) kv[i], kv[i + 1]);
        }
        return m;
    }

    /** 人事档案のどの項目が変わったか（値は返さない） */
    static List<String> changedProfileFields(OperatorProfile before, OperatorProfile after) {
        Map<String, Object> a = profileMap(before);
        Map<String, Object> b = profileMap(after);
        List<String> changed = new ArrayList<>();
        java.util.Set<String> keys = new java.util.LinkedHashSet<>(a.keySet());
        keys.addAll(b.keySet());
        for (String k : keys) {
            if (Set.of("operatorId", "createdAt", "updatedAt", "id").contains(k)) continue;
            if (!Objects.equals(blankToNull(a.get(k)), blankToNull(b.get(k)))) changed.add(k);
        }
        return changed;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> profileMap(OperatorProfile p) {
        if (p == null) return Map.of();
        return PROFILE_JSON.convertValue(p, Map.class);
    }

    private static Object blankToNull(Object v) {
        return v instanceof String s && s.isBlank() ? null : v;
    }

    /** 緊急ロックの特別アカウントの印を持つか（V219・login_code 鍵） */
    private boolean isEmergencyAccount(Operator op) {
        List<String> caps = capabilityMapper.findActiveCapabilities(op.getLoginCode());
        return caps != null && caps.contains(OperatorCapability.EMERGENCY_LOCK);
    }

    /**
     * 特別アカウント（緊急ロック・V219）は<b>本人以外</b>が パスワード・ロール・有効/無効・削除・
     * 名前・強制ログアウト・検証用の札 を変えられない（ログイン ID は本人も不可）。
     * 他の管理者がパスワードを再設定できると、そのまま特別アカウントを乗っ取ってロックを解除できてしまう。
     * 通れば null、弾くなら 403。
     */
    private ResponseEntity<?> rejectIfOthersEmergencyAccount(Operator op, HttpServletRequest http) {
        Long callerId = (Long) http.getAttribute("operatorId");
        if (op.getId().equals(callerId) || !isEmergencyAccount(op)) {
            return null;
        }
        return ResponseEntity.status(403).body(Map.of(
                "message", "特別アカウント（緊急ロック用）は本人以外が変更できません"));
    }

    private Operator requireOperator(Long id) {
        Operator op = operatorMapper.selectById(id);
        if (op == null) {
            throw new ResourceNotFoundException("操作員が見つかりません: " + id);
        }
        return op;
    }
}
