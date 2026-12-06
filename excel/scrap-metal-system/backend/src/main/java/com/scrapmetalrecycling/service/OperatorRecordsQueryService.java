package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.JwtUtil;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 操作員管理の「ログイン記録」「変更の記録」「今日の端末」を読む（V222〔仮番〕・裁定 305〔仮番〕）。読むだけ。
 *
 * <ul>
 *   <li>IP は伏せて返す（{@link OperatorLoginEventService#maskIp}）。打たれた ID は元から持っていない</li>
 *   <li>「今日ログインした端末」は本当に今つながっている台数ではない ——
 *       今日の 4:00（{@link JwtUtil#DAILY_CUTOFF}・トークンが一斉に切れる時刻）より後、かつ
 *       その人を最後に落とした時刻より後に成功したログインの端末の数。画面もそう書く</li>
 *   <li>記録の始まり（{@code since}）は V222 が入った時刻。それより前は「無い」と画面に書く</li>
 * </ul>
 */
@Service
@Slf4j
public class OperatorRecordsQueryService {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final int MAX_LOGIN_ROWS = 500;

    private final JdbcTemplate jdbcTemplate;

    public OperatorRecordsQueryService(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    /** 今日の 4:00（JST）。まだ 4:00 前なら昨日の 4:00 */
    static OffsetDateTime todayCutoff(ZonedDateTime now) {
        ZonedDateTime cutoff = now.toLocalDate().atTime(JwtUtil.DAILY_CUTOFF).atZone(JstBusinessDate.ZONE);
        if (now.isBefore(cutoff)) cutoff = cutoff.minusDays(1);
        return cutoff.toOffsetDateTime();
    }

    /** 記録が始まった時刻（V222 の適用時刻）。読めなければ null（画面は日付を出さない） */
    public OffsetDateTime recordsSince() {
        try {
            List<OffsetDateTime> rows = jdbcTemplate.query(
                    "SELECT installed_on FROM flyway_schema_history "
                            + "WHERE script LIKE 'V%\\_\\_operator\\_sessions\\_and\\_audit.sql' AND success "
                            + "ORDER BY installed_rank LIMIT 1",
                    (rs, i) -> {
                        java.sql.Timestamp ts = rs.getTimestamp(1);
                        return ts == null ? null
                                : ts.toLocalDateTime().atZone(java.time.ZoneId.systemDefault()).toOffsetDateTime();
                    });
            return rows.isEmpty() ? null : rows.get(0);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** 一覧に足す列（人ごと）: 検証用・最後のログインの端末・今日の端末の数 */
    public record ListExtras(boolean testAccount, String lastLoginDevice, int todayDevices) {
    }

    public Map<Long, ListExtras> listExtras() {
        OffsetDateTime cutoff = todayCutoff(ZonedDateTime.now(JstBusinessDate.ZONE));
        Map<Long, ListExtras> out = new HashMap<>();
        jdbcTemplate.query("""
                SELECT o.id, o.is_test_account,
                       (SELECT e.browser_label FROM operator_login_events e
                         WHERE e.operator_id = o.id AND e.result = 'SUCCESS'
                         ORDER BY e.occurred_at DESC LIMIT 1) AS last_device,
                       (SELECT COUNT(DISTINCT COALESCE(e.device_id, 'ip:' || COALESCE(e.client_ip, '')))
                          FROM operator_login_events e
                         WHERE e.operator_id = o.id AND e.result = 'SUCCESS'
                           AND e.occurred_at >= ?
                           AND (o.token_revoked_at IS NULL OR e.occurred_at > o.token_revoked_at)) AS today_devices
                  FROM operators o
                """, rs -> {
            out.put(rs.getLong("id"), new ListExtras(
                    rs.getBoolean("is_test_account"), rs.getString("last_device"), rs.getInt("today_devices")));
        }, cutoff);
        return out;
    }

    /** 詳細の「ログイン・端末」: 今日ログインした端末（新しい順） */
    public List<Map<String, Object>> devicesToday(long operatorId) {
        OffsetDateTime cutoff = todayCutoff(ZonedDateTime.now(JstBusinessDate.ZONE));
        return jdbcTemplate.query("""
                SELECT COALESCE(e.device_id, 'ip:' || COALESCE(e.client_ip, '')) AS device_key,
                       MAX(e.browser_label) AS label,
                       MIN(e.occurred_at) AS since,
                       BOOL_OR(e.new_device) AS new_device,
                       MAX(e.client_ip) AS ip
                  FROM operator_login_events e
                  JOIN operators o ON o.id = e.operator_id
                 WHERE e.operator_id = ? AND e.result = 'SUCCESS' AND e.occurred_at >= ?
                   AND (o.token_revoked_at IS NULL OR e.occurred_at > o.token_revoked_at)
                 GROUP BY 1
                 ORDER BY MAX(e.occurred_at) DESC
                """, (rs, i) -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("label", rs.getString("label"));
            m.put("since", rs.getObject("since", OffsetDateTime.class));
            m.put("newDevice", rs.getBoolean("new_device"));
            m.put("ip", OperatorLoginEventService.maskIp(rs.getString("ip")));
            return m;
        }, operatorId, cutoff);
    }

    /**
     * ログインの記録。days は 1 / 7 / 30（それ以外は 1）。operatorId で一人に、failuresOnly で失敗だけに絞る。
     */
    public Map<String, Object> loginEvents(int days, Long operatorId, boolean failuresOnly) {
        int span = days == 7 || days == 30 ? days : 1;
        OffsetDateTime from = span == 1
                ? todayCutoff(ZonedDateTime.now(JstBusinessDate.ZONE))
                : OffsetDateTime.now(JstBusinessDate.ZONE).minusDays(span);
        StringBuilder where = new StringBuilder("e.occurred_at >= ?");
        List<Object> args = new ArrayList<>();
        args.add(from);
        if (operatorId != null) {
            where.append(" AND e.operator_id = ?");
            args.add(operatorId);
        }
        if (failuresOnly) {
            where.append(" AND e.result IN ('BAD_PASSWORD','UNKNOWN_ID','INACTIVE','LOCKED','LOCKDOWN')");
        }
        List<Map<String, Object>> events = jdbcTemplate.query(
                "SELECT e.*, o.role AS role FROM operator_login_events e LEFT JOIN operators o ON o.id = e.operator_id "
                        + "WHERE " + where + " ORDER BY e.occurred_at DESC LIMIT " + MAX_LOGIN_ROWS,
                (rs, i) -> loginRow(rs), args.toArray());

        // 摘要は「失敗だけ」の絞り込みに関係なく、その期間全体で数える（D 稿: 今日 成功 n 失敗 n 締め出し中 n 人 初めての端末 n）。
        // ただし一人に絞ったときはその人の数（「○○ だけ」の札の横に全員の数を並べると、その人の数に見える＝嘘になる）
        String summaryWhere = operatorId != null ? "occurred_at >= ? AND operator_id = ?" : "occurred_at >= ?";
        Object[] summaryArgs = operatorId != null ? new Object[]{from, operatorId} : new Object[]{from};
        Map<String, Object> summary = jdbcTemplate.queryForObject("""
                SELECT COUNT(*) FILTER (WHERE result = 'SUCCESS') AS success,
                       COUNT(*) FILTER (WHERE result IN ('BAD_PASSWORD','UNKNOWN_ID','INACTIVE','LOCKED','LOCKDOWN')) AS failed,
                       COUNT(*) FILTER (WHERE new_device) AS new_devices,
                       COUNT(*) FILTER (WHERE new_device AND slack_notified) AS new_devices_notified
                  FROM operator_login_events
                 WHERE\s""" + summaryWhere, (rs, i) -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("success", rs.getLong("success"));
            m.put("failed", rs.getLong("failed"));
            m.put("newDevices", rs.getLong("new_devices"));
            m.put("newDevicesNotified", rs.getLong("new_devices_notified"));
            return m;
        }, summaryArgs);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("since", recordsSince());
        body.put("days", span);
        body.put("events", events);
        body.put("summary", summary);
        return body;
    }

    private static Map<String, Object> loginRow(ResultSet rs) throws SQLException {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", rs.getLong("id"));
        m.put("occurredAt", rs.getObject("occurred_at", OffsetDateTime.class));
        long opId = rs.getLong("operator_id");
        m.put("operatorId", rs.wasNull() ? null : opId);
        m.put("operatorName", rs.getString("operator_name"));
        m.put("role", rs.getString("role"));
        m.put("result", rs.getString("result"));
        int attempt = rs.getInt("attempt_no");
        m.put("attemptNo", rs.wasNull() ? null : attempt);
        m.put("device", rs.getString("browser_label"));
        m.put("ip", OperatorLoginEventService.maskIp(rs.getString("client_ip")));
        m.put("newDevice", rs.getBoolean("new_device"));
        m.put("slackNotified", rs.getBoolean("slack_notified"));
        m.put("actorName", rs.getString("actor_name"));
        return m;
    }

    /** 変更の記録（新しい順・最大 limit 行・1〜500） */
    public Map<String, Object> changeEvents(Long operatorId, int limit) {
        int n = Math.max(1, Math.min(limit, 500));
        String sql = "SELECT * FROM operator_change_events "
                + (operatorId != null ? "WHERE target_id = ? " : "")
                + "ORDER BY occurred_at DESC, id DESC LIMIT " + n;
        Object[] args = operatorId != null ? new Object[]{operatorId} : new Object[]{};
        List<Map<String, Object>> events = jdbcTemplate.query(sql, (rs, i) -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", rs.getLong("id"));
            m.put("occurredAt", rs.getObject("occurred_at", OffsetDateTime.class));
            m.put("actorName", rs.getString("actor_name"));
            m.put("actorLoginCode", rs.getString("actor_login_code"));
            long target = rs.getLong("target_id");
            m.put("targetId", rs.wasNull() ? null : target);
            m.put("targetName", rs.getString("target_name"));
            m.put("targetLoginCode", rs.getString("target_login_code"));
            m.put("action", rs.getString("action"));
            m.put("before", parse(rs.getString("before_value")));
            m.put("after", parse(rs.getString("after_value")));
            return m;
        }, args);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("since", recordsSince());
        body.put("events", events);
        return body;
    }

    /** 詳細の「旧い名前」（古い順） */
    public List<Map<String, Object>> formerNames(long operatorId) {
        return jdbcTemplate.query(
                "SELECT former_name, changed_at FROM operator_former_names WHERE operator_id = ? ORDER BY changed_at, id",
                (rs, i) -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("name", rs.getString("former_name"));
                    m.put("changedAt", rs.getObject("changed_at", OffsetDateTime.class));
                    return m;
                }, operatorId);
    }

    /** 検証用の札 */
    public boolean isTestAccount(long operatorId) {
        List<Boolean> rows = jdbcTemplate.query("SELECT is_test_account FROM operators WHERE id = ?",
                (rs, i) -> rs.getBoolean(1), operatorId);
        return !rows.isEmpty() && Boolean.TRUE.equals(rows.get(0));
    }

    private static Map<String, Object> parse(String json) {
        if (json == null) return null;
        try {
            return JSON.readValue(json, new TypeReference<Map<String, Object>>() { });
        } catch (Exception e) {
            return null;
        }
    }
}
