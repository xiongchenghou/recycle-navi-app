package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Optional;

/**
 * 緊急ロック（V219・大王 2026-11-20 問答卡）。
 *
 * <p>密码泄露や、事務所に関係者以外が入ったときに、専用の特別アカウント
 * （{@link OperatorCapability#EMERGENCY_LOCK}）が 1 回押すと:</p>
 * <ol>
 *   <li>トークンの世代を +1 して、発行済みのログインを全部無効にする（押した本人には新しいトークンを返す）</li>
 *   <li>ロック中は特別アカウント以外ログインできない（{@code AuthController#login}）</li>
 *   <li>受付 iPad・外場・照会端末の通路も止める（{@code JwtAuthFilter}）。
 *       印刷・スキャナ・秤・カメラ・来場の常駐代理は資料を見せないので止めない（大王卡答）</li>
 * </ol>
 * <p>解除は特別アカウントがパスワードを打ち直す（{@code EmergencyLockController}）。
 * 各自のパスワードは変えない（大王卡答「一键解除，大家用原密码登录」）。</p>
 *
 * <p>状態は毎回 DB を読む（主キー 1 行）。キャッシュすると「押したのに 30 秒は入れる」窓ができる。</p>
 */
@Service
@Slf4j
public class EmergencyLockService {

    /** ロック中に止めた要求へ返す本文。前端は {@code lockdown:true} で「ロック中」の画面へ切り替える */
    public static final String LOCKED_MESSAGE = "システムは管理者により一時停止されています。";
    public static final String LOCKED_BODY =
            "{\"error\":\"" + LOCKED_MESSAGE + "\",\"lockdown\":true}";

    public record State(boolean locked, OffsetDateTime lockedAt, String lockedByLoginCode) {
    }

    public record Event(String action, OffsetDateTime occurredAt, String loginCode, String clientIp) {
    }

    /** 紙の回復コードの控え（平文は持たない）。発行日だけ画面に出す */
    public record RecoveryCodeInfo(OffsetDateTime issuedAt) {
    }

    /** 回復コードの字。紛らわしい 0/O・1/I/L を抜いた 31 字 × 20 字 ≒ 99 bit */
    static final String RECOVERY_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    static final int RECOVERY_GROUPS = 4;
    static final int RECOVERY_GROUP_LEN = 5;
    public static final int MIN_PASSWORD_LENGTH = 6;

    private static final DateTimeFormatter SLACK_TIME =
            DateTimeFormatter.ofPattern("yyyy年M月d日 HH:mm").withZone(ZoneId.of("Asia/Tokyo"));

    private final SecureRandom random = new SecureRandom();
    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder();
    private NotificationService notificationService;

    /** Slack（大王卡答「发」）。無ければ送らないだけ（単体試験・通知なしの環境） */
    @Autowired(required = false)
    public void setNotificationService(NotificationService notificationService) {
        this.notificationService = notificationService;
    }

    private final JdbcTemplate jdbcTemplate;
    private final AuthTokenEpochService tokenEpochService;
    private final OperatorMapper operatorMapper;
    private final OperatorCapabilityMapper capabilityMapper;

    public EmergencyLockService(JdbcTemplate jdbcTemplate,
                                AuthTokenEpochService tokenEpochService,
                                OperatorMapper operatorMapper,
                                OperatorCapabilityMapper capabilityMapper) {
        this.jdbcTemplate = jdbcTemplate;
        this.tokenEpochService = tokenEpochService;
        this.operatorMapper = operatorMapper;
        this.capabilityMapper = capabilityMapper;
    }

    public State state() {
        return jdbcTemplate.queryForObject(
                "SELECT locked, locked_at, locked_by_login_code FROM emergency_lockdown WHERE id = 1",
                (rs, i) -> new State(
                        rs.getBoolean("locked"),
                        rs.getObject("locked_at", OffsetDateTime.class),
                        rs.getString("locked_by_login_code")));
    }

    public boolean isLocked() {
        return state().locked();
    }

    /** この操作員が特別アカウントか（無効化された人は false） */
    public boolean holdsEmergencyLock(Long operatorId) {
        if (operatorId == null) return false;
        Operator op = operatorMapper.selectById(operatorId);
        if (op == null || Boolean.FALSE.equals(op.getActive())) return false;
        return holdsEmergencyLock(op.getLoginCode());
    }

    public boolean holdsEmergencyLock(String loginCode) {
        if (loginCode == null || loginCode.isBlank()) return false;
        return capabilityMapper.findActiveCapabilities(loginCode).contains(OperatorCapability.EMERGENCY_LOCK);
    }

    /**
     * ロックする。既にロック中でも押せる（もう一度全員を追い出す）。
     *
     * @return 上げた後のトークン世代（押した本人の新しいトークンに刻む）
     */
    @Transactional
    public long lock(CurrentActor actor, String clientIp) {
        long epoch = tokenEpochService.bump("緊急ロック: " + actor.loginCode());
        OffsetDateTime now = OffsetDateTime.now();
        jdbcTemplate.update(
                "UPDATE emergency_lockdown SET locked = TRUE, locked_at = ?, locked_by_login_code = ?, "
                        + "updated_at = ? WHERE id = 1",
                now, actor.loginCode(), now);
        record("LOCK", now, actor, clientIp, epoch);
        notifyAfterCommit("🔒 緊急ロックが押されました\n"
                + "全員のログインを切り、受付 iPad・外場の画面も止めています。\n"
                + "実行: " + actor.loginCode() + "（" + nullToDash(clientIp) + "）\n"
                + "時刻: " + SLACK_TIME.format(now) + "\n"
                + "心当たりがなければ、特別アカウントの持ち主へすぐ連絡してください。");
        log.error("🔒 緊急ロック: 全員のログインを無効にした（実行 {}・{}・世代 {}）",
                actor.loginCode(), clientIp, epoch);
        return epoch;
    }

    /** 解除する。パスワードの確認は呼び出し側（コントローラ）で済ませてから呼ぶ */
    @Transactional
    public void unlock(CurrentActor actor, String clientIp) {
        OffsetDateTime now = OffsetDateTime.now();
        jdbcTemplate.update(
                "UPDATE emergency_lockdown SET locked = FALSE, updated_at = ? WHERE id = 1", now);
        record("UNLOCK", now, actor, clientIp, tokenEpochService.currentFresh());
        notifyAfterCommit("🔓 緊急ロックが解除されました\n"
                + "各自いつものパスワードでログインできます。\n"
                + "実行: " + actor.loginCode() + "（" + nullToDash(clientIp) + "）\n"
                + "時刻: " + SLACK_TIME.format(now));
        log.warn("🔓 緊急ロック解除（実行 {}・{}）", actor.loginCode(), clientIp);
    }

    /**
     * 紙の回復コードを発行する（大王卡答「另打一张纸质恢复码」）。パスワードの確認は呼び出し側で済ませる。
     * 平文はこの戻り値で 1 回だけ渡し、DB には BCrypt の hash だけ置く。再発行すると前の紙は無効になる。
     *
     * @return 平文の回復コード（例 {@code 7KQ2M-…}）。画面に 1 回出して印刷させる
     */
    @Transactional
    public String issueRecoveryCode(CurrentActor actor, String clientIp) {
        String code = newRecoveryCode();
        OffsetDateTime now = OffsetDateTime.now();
        jdbcTemplate.update(
                "INSERT INTO emergency_recovery_codes (login_code, code_hash, issued_at, issued_by_operator_id) "
                        + "VALUES (?, ?, ?, ?) ON CONFLICT (login_code) DO UPDATE SET code_hash = EXCLUDED.code_hash, "
                        + "issued_at = EXCLUDED.issued_at, issued_by_operator_id = EXCLUDED.issued_by_operator_id",
                actor.loginCode(), bcrypt.encode(canonicalRecoveryCode(code)), now, actor.operatorId());
        record("RECOVERY_ISSUE", now, actor, clientIp, tokenEpochService.currentFresh());
        // 大王卡答「也发」: 新しい紙を刷った＝前の紙は無効。本人以外が刷ったならすぐ分かるように
        notifyAfterCommit("🧾 特別アカウントの紙の回復コードが発行し直されました\n"
                + "前に刷った紙は使えなくなりました。\n"
                + "アカウント: " + actor.loginCode() + "（" + nullToDash(clientIp) + "）\n"
                + "時刻: " + SLACK_TIME.format(now) + "\n"
                + "心当たりがなければ、すぐに緊急ロックを押してください。");
        log.warn("緊急ロック: 回復コードを発行（{}・{}）", actor.loginCode(), clientIp);
        return code;
    }

    public Optional<RecoveryCodeInfo> recoveryCodeInfo(String loginCode) {
        if (loginCode == null) return Optional.empty();
        return jdbcTemplate.query(
                "SELECT issued_at FROM emergency_recovery_codes WHERE login_code = ?",
                (rs, i) -> new RecoveryCodeInfo(rs.getObject("issued_at", OffsetDateTime.class)),
                loginCode).stream().findFirst();
    }

    /**
     * 回復コードで特別アカウントのパスワードを付け直す（ロック中でも使える）。
     * 当たれば新しいパスワードを入れてコードを消す（1 回きり）。ロックの状態は変えない
     * —— 戻した人はそのままログインし、新しいパスワードで解除する。
     * ロック中なら特別アカウントの他の端末のログインも切る（大王卡答「锁着时才踢」）。
     *
     * @return 当たって付け直したら true。ID 違い・コード違い・特別アカウントでない・無効化済みは全部 false
     *         （どれで外れたかは言わない）
     */
    @Transactional
    public boolean recover(String loginCode, String recoveryCode, String newPassword, String clientIp) {
        if (loginCode == null || loginCode.isBlank() || recoveryCode == null || recoveryCode.isBlank()) return false;
        if (!holdsEmergencyLock(loginCode)) return false;
        Operator op = operatorMapper.selectOne(
                new com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper<Operator>()
                        .eq(Operator::getLoginCode, loginCode));
        if (op == null || Boolean.FALSE.equals(op.getActive())) return false;
        String hash = jdbcTemplate.query(
                "SELECT code_hash FROM emergency_recovery_codes WHERE login_code = ? FOR UPDATE",
                (rs, i) -> rs.getString(1), loginCode).stream().findFirst().orElse(null);
        if (hash == null || !bcrypt.matches(canonicalRecoveryCode(recoveryCode), hash)) return false;

        op.setPasswordHash(bcrypt.encode(newPassword));
        op.setMustChangePassword(false);
        operatorMapper.updateById(op);
        jdbcTemplate.update("DELETE FROM emergency_recovery_codes WHERE login_code = ?", loginCode);
        // 大王卡答「锁着时才踢」: ロック中に付け直したら世代を上げて、特別アカウントの他の端末の
        // ログインも切る（ロック中に生きているのは特別アカウントだけなので、他の人には響かない）。
        // ロックしていないときは上げない（全員が落ちる）
        long epoch = isLocked()
                ? tokenEpochService.bump("回復コード（ロック中）: " + loginCode)
                : tokenEpochService.currentFresh();
        OffsetDateTime now = OffsetDateTime.now();
        CurrentActor who = new CurrentActor(op.getId(), loginCode, op.getName(), op.getRole(), java.util.Set.of());
        record("RECOVER", now, who, clientIp, epoch);
        notifyAfterCommit("🔑 特別アカウントのパスワードが紙の回復コードで付け直されました\n"
                + "アカウント: " + loginCode + "（" + nullToDash(clientIp) + "）\n"
                + "時刻: " + SLACK_TIME.format(now) + "\n"
                + "使った回復コードは無効になりました。新しい紙を発行してください。\n"
                + "心当たりがなければ、すぐに緊急ロックを押してください。");
        log.warn("緊急ロック: 回復コードでパスワードを付け直した（{}・{}）", loginCode, clientIp);
        return true;
    }

    /** 打ち間違いを許す形へ揃える: 大文字・ハイフンと空白を落とす */
    static String canonicalRecoveryCode(String code) {
        return code == null ? "" : code.toUpperCase(java.util.Locale.ROOT).replaceAll("[\\s\\-－ー―]", "");
    }

    String newRecoveryCode() {
        StringBuilder sb = new StringBuilder();
        for (int g = 0; g < RECOVERY_GROUPS; g++) {
            if (g > 0) sb.append('-');
            for (int i = 0; i < RECOVERY_GROUP_LEN; i++) {
                sb.append(RECOVERY_ALPHABET.charAt(random.nextInt(RECOVERY_ALPHABET.length())));
            }
        }
        return sb.toString();
    }

    /** 確定した後に送る（巻き戻った操作を Slack に流さない）。失敗はログだけ（ロック・解除を止めない） */
    private void notifyAfterCommit(String text) {
        if (notificationService == null) return;
        Runnable send = () -> {
            try {
                notificationService.sendSecurityAlert(text);
            } catch (RuntimeException e) {
                log.warn("緊急ロックの Slack 通知に失敗: {}", e.toString());
            }
        };
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    send.run();
                }
            });
        } else {
            send.run();
        }
    }

    private static String nullToDash(String s) {
        return s == null || s.isBlank() ? "—" : s;
    }

    public List<Event> recentEvents(int limit) {
        return jdbcTemplate.query(
                "SELECT action, occurred_at, login_code, client_ip FROM emergency_lockdown_events "
                        + "ORDER BY occurred_at DESC, id DESC LIMIT ?",
                (rs, i) -> new Event(
                        rs.getString("action"),
                        rs.getObject("occurred_at", OffsetDateTime.class),
                        rs.getString("login_code"),
                        rs.getString("client_ip")),
                limit);
    }

    private void record(String action, OffsetDateTime at, CurrentActor actor, String clientIp, long epoch) {
        jdbcTemplate.update(
                "INSERT INTO emergency_lockdown_events "
                        + "(action, occurred_at, operator_id, login_code, client_ip, token_epoch_after) "
                        + "VALUES (?, ?, ?, ?, ?, ?)",
                action, at, actor.operatorId(), actor.loginCode(), clientIp, epoch);
    }
}
