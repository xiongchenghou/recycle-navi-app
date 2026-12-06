package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.UserAgentLabel;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.HexFormat;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * ログインの記録（V222〔仮番〕・裁定 305〔仮番〕・大王 2026-11-21 問答卡②）。
 *
 * <ul>
 *   <li>成功も失敗も 1 行。<b>記録が書けなくてもログインは止めない</b>（WARN だけ・裁定「宁可记错，也不能挡营业」）</li>
 *   <li>打たれた ID は平文で置かない —— ID 欄にパスワードを打つ人が居る。HMAC の値だけ（同じ打ち間違いを束ねる用）</li>
 *   <li>IP は全部置く（返すときに伏せる・{@link #maskIp}）</li>
 *   <li>初めての端末: その人に<b>以前の成功がある</b>のに、この端末の成功が一度も無い。
 *       記録を始めた日に全員の全端末が「初めて」になって Slack が溢れないよう、以前の成功が無い人は数えない。
 *       端末 ID の無いログイン（古い画面）は判定しない</li>
 *   <li>初めての端末は #経営日報 へ（緊急ロックと同じ宛先）。送れなくてもログインは止めない</li>
 *   <li>1 年たった行は毎朝消す</li>
 * </ul>
 */
@Service
@Slf4j
public class OperatorLoginEventService {

    public static final String SUCCESS = "SUCCESS";
    public static final String BAD_PASSWORD = "BAD_PASSWORD";
    public static final String UNKNOWN_ID = "UNKNOWN_ID";
    public static final String INACTIVE = "INACTIVE";
    public static final String LOCKED = "LOCKED";
    public static final String LOCKDOWN = "LOCKDOWN";
    public static final String FORCED_LOGOUT = "FORCED_LOGOUT";

    /** 前端 utils/deviceId.ts と同じ形だけ置く（LoginLockService.DEVICE_ID と同じ口径） */
    private static final Pattern DEVICE_ID = Pattern.compile("^[A-Za-z0-9_-]{8,64}$");
    private static final DateTimeFormatter SLACK_TIME = DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm");

    private final JdbcTemplate jdbcTemplate;
    private final NotificationService notificationService;
    private final byte[] hmacKey;
    private final String appUrl;
    /** Slack はログインの応答を待たせないよう別の糸で送る（@EnableAsync は使っていない） */
    private final ExecutorService slackExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "login-event-slack");
        t.setDaemon(true);
        return t;
    });

    public OperatorLoginEventService(JdbcTemplate jdbcTemplate,
                                     NotificationService notificationService,
                                     @Value("${app.auth.jwt-secret:}") String jwtSecret,
                                     @Value("${app.metal-report.app-url:https://app.recycle-navi.co.jp}") String appUrl) {
        this.jdbcTemplate = jdbcTemplate;
        this.notificationService = notificationService;
        String secret = jwtSecret == null || jwtSecret.isBlank() ? "operator-login-events" : jwtSecret;
        this.hmacKey = ("login-code:" + secret).getBytes(StandardCharsets.UTF_8);
        this.appUrl = appUrl == null || appUrl.isBlank() ? "https://app.recycle-navi.co.jp" : appUrl.replaceAll("/+$", "");
    }

    /** 1 回のログインの試み */
    public record Attempt(Long operatorId, String operatorName, String role, String loginCode,
                          String result, Integer attemptNo, String rawDeviceId, String clientIp,
                          String userAgent) {
    }

    /**
     * 記録する。成功なら初めての端末かも見て、そうなら Slack へ送る。
     * 何が起きても例外を外へ出さない（ログインを止めない）。
     */
    public void record(Attempt a) {
        try {
            OffsetDateTime now = OffsetDateTime.now(JstBusinessDate.ZONE);
            String deviceId = deviceIdOf(a.rawDeviceId());
            boolean newDevice = SUCCESS.equals(a.result()) && isNewDevice(a.operatorId(), deviceId);
            Long id = jdbcTemplate.queryForObject(
                    "INSERT INTO operator_login_events (occurred_at, operator_id, operator_name, login_code_hash, "
                            + "result, attempt_no, device_id, client_ip, user_agent, browser_label, new_device) "
                            + "VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id",
                    Long.class,
                    now, a.operatorId(), cut(a.operatorName(), 100), hashLoginCode(a.loginCode()),
                    a.result(), a.attemptNo(), deviceId, cut(a.clientIp(), 64), cut(a.userAgent(), 400),
                    cut(UserAgentLabel.of(a.userAgent()), 80), newDevice);
            if (newDevice && id != null) {
                notifyNewDevice(id, a, now);
            }
        } catch (RuntimeException e) {
            log.warn("ログインの記録を書けなかった（ログインは止めない）: result={} {}", a.result(), e.toString());
        }
    }

    /** 管理者がその人を強制ログアウトした（ログインの記録にも残す・D 稿「ログアウトさせた」） */
    public void recordForcedLogout(Long operatorId, String operatorName, String actorLoginCode, String actorName) {
        try {
            jdbcTemplate.update(
                    "INSERT INTO operator_login_events (occurred_at, operator_id, operator_name, result, "
                            + "actor_login_code, actor_name) VALUES (?,?,?,?,?,?)",
                    OffsetDateTime.now(JstBusinessDate.ZONE), operatorId, cut(operatorName, 100), FORCED_LOGOUT,
                    cut(actorLoginCode, 50), cut(actorName, 100));
        } catch (RuntimeException e) {
            log.warn("強制ログアウトの記録を書けなかった: operatorId={} {}", operatorId, e.toString());
        }
    }

    boolean isNewDevice(Long operatorId, String deviceId) {
        if (operatorId == null || deviceId == null) return false;
        Boolean hadAny = jdbcTemplate.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM operator_login_events WHERE operator_id = ? AND result = 'SUCCESS')",
                Boolean.class, operatorId);
        if (!Boolean.TRUE.equals(hadAny)) return false;
        Boolean known = jdbcTemplate.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM operator_login_events "
                        + "WHERE operator_id = ? AND device_id = ? AND result = 'SUCCESS')",
                Boolean.class, operatorId, deviceId);
        return !Boolean.TRUE.equals(known);
    }

    private void notifyNewDevice(long eventId, Attempt a, OffsetDateTime at) {
        String text = newDeviceMessage(a.operatorName(), roleLabel(a.role()), at,
                UserAgentLabel.of(a.userAgent()), appUrl + "/settings/operators");
        slackExecutor.execute(() -> {
            try {
                if (notificationService.sendSecurityAlert(text)) {
                    jdbcTemplate.update("UPDATE operator_login_events SET slack_notified = TRUE WHERE id = ?", eventId);
                }
            } catch (RuntimeException e) {
                log.warn("初めての端末の Slack 通知に失敗: {}", e.toString());
            }
        });
    }

    /** Slack の本文（D 稿の文面）。完全な IP は載せない */
    static String newDeviceMessage(String name, String roleLabel, OffsetDateTime at, String browser, String link) {
        return "初めての端末でログインしました\n"
                + (name == null ? "（名前なし）" : name) + "（" + roleLabel + "）\n"
                + at.atZoneSameInstant(JstBusinessDate.ZONE).format(SLACK_TIME) + "\n"
                + (browser == null || browser.isBlank() ? "ブラウザ不明" : browser) + "\n"
                + "心当たりがなければ、操作員管理で『すべての端末をログアウト』してください。\n"
                + "操作員管理を開く: " + link;
    }

    static String roleLabel(String role) {
        if ("ADMIN".equals(role)) return "管理者";
        if ("FIELD_OPERATOR".equals(role)) return "旧・外場";
        return "操作員";
    }

    /** 1 年たった行を毎朝 4:30 に消す（ログインの記録だけ。変更の記録は消さない） */
    @Scheduled(cron = "0 30 4 * * *", zone = "Asia/Tokyo")
    public void purgeOld() {
        try {
            int n = jdbcTemplate.update("DELETE FROM operator_login_events WHERE occurred_at < ?",
                    OffsetDateTime.now(JstBusinessDate.ZONE).minusYears(1));
            if (n > 0) log.info("1 年たったログインの記録を消した: {} 行", n);
        } catch (RuntimeException e) {
            log.warn("ログインの記録の掃除に失敗: {}", e.toString());
        }
    }

    String hashLoginCode(String loginCode) {
        if (loginCode == null || loginCode.isBlank()) return null;
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(hmacKey, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(loginCode.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            return null;
        }
    }

    static String deviceIdOf(String raw) {
        return raw != null && DEVICE_ID.matcher(raw).matches() ? raw : null;
    }

    /**
     * 画面へ返す IP は伏せる（210.xx.xx.14）。IPv6 は先頭と末尾のブロックだけ。
     */
    public static String maskIp(String ip) {
        if (ip == null || ip.isBlank()) return null;
        String[] v4 = ip.split("\\.");
        if (v4.length == 4) return v4[0] + ".xx.xx." + v4[3];
        String[] v6 = ip.split(":");
        if (v6.length > 2) return v6[0] + ":…:" + v6[v6.length - 1];
        return "xx";
    }

    private static String cut(String s, int max) {
        if (s == null) return null;
        return s.length() <= max ? s : s.substring(0, max);
    }
}
