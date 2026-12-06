package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.util.Map;

/**
 * 管理者が操作員を変えた記録（V222〔仮番〕・裁定 305〔仮番〕・大王 2026-11-21 問答卡②「全做」）。
 *
 * <p><b>呼び出し側の取引の中で書く。書けなければ例外が上がり、操作ごと巻き戻る</b>
 * —— 「誰が誰を変えたか」が答えられない変更を残さない（交接 3）。消さない（定時の掃除もしない）。</p>
 *
 * <p>前後の値に<b>パスワード・PIN・その値の形跡は入れない</b>（「再設定した」という事実だけ）。</p>
 */
@Service
public class OperatorChangeEventService {

    /** 何をしたか（画面の「何を」列はこの語で引く） */
    public static final String CREATE = "CREATE";
    public static final String RENAME = "RENAME";
    public static final String LOGIN_CODE = "LOGIN_CODE";
    public static final String ROLE = "ROLE";
    public static final String DEACTIVATE = "DEACTIVATE";
    public static final String REACTIVATE = "REACTIVATE";
    public static final String PASSWORD_RESET = "PASSWORD_RESET";
    public static final String LOGOUT = "LOGOUT";
    public static final String DELETE = "DELETE";
    public static final String CAPABILITY_GRANT = "CAPABILITY_GRANT";
    public static final String CAPABILITY_REVOKE = "CAPABILITY_REVOKE";
    public static final String TEST_ACCOUNT = "TEST_ACCOUNT";
    public static final String PROFILE = "PROFILE";
    public static final String LOGIN_UNLOCK = "LOGIN_UNLOCK";

    private static final ObjectMapper JSON = new ObjectMapper();

    private final JdbcTemplate jdbcTemplate;

    public OperatorChangeEventService(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    /**
     * 1 行書く。target はこの操作の<b>前</b>の姿（名前・ID は変更前で残す）。
     */
    public void record(CurrentActor actor, Operator target, String action,
                       Map<String, ?> before, Map<String, ?> after) {
        jdbcTemplate.update(
                "INSERT INTO operator_change_events (occurred_at, actor_id, actor_login_code, actor_name, "
                        + "target_id, target_login_code, target_name, action, before_value, after_value) "
                        + "VALUES (?,?,?,?,?,?,?,?,CAST(? AS jsonb),CAST(? AS jsonb))",
                OffsetDateTime.now(JstBusinessDate.ZONE),
                actor == null ? null : actor.operatorId(),
                actor == null ? null : actor.loginCode(),
                actor == null ? null : actor.name(),
                target == null ? null : target.getId(),
                target == null ? null : target.getLoginCode(),
                target == null ? null : target.getName(),
                action, json(before), json(after));
    }

    private static String json(Map<String, ?> value) {
        if (value == null) return null;
        try {
            return JSON.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("変更の記録を作れない: " + e.getMessage(), e);
        }
    }
}
