package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;

/**
 * 人ごとのトークン世代（V222〔仮番〕・裁定 305〔仮番〕）。
 *
 * <h2>なぜ要るのか</h2>
 * <p>それまで {@code JwtAuthFilter} は全社の世代（{@link AuthTokenEpochService}）しか見ず、
 * <b>停止した人・役割を下げた人のトークンが次の朝 4:00 まで旧い権限のまま通っていた</b>
 * （画面の「最長 24 時間」は 4:00 の締めを指していた）。
 * 停止・役割の変更・パスワード再設定・強制ログアウトでこの世代を 1 つ上げ、
 * トークンの {@code oe} と一致しなければ、その人だけを落とす。</p>
 *
 * <h2>毎リクエスト読む・キャッシュしない</h2>
 * <p>全社の世代も毎リクエスト主キー 1 行を読んでいる（復審 003 P1-06）。同じ重さなので
 * キャッシュを持たない —— 持てば「止めたのにまだ動く」窓がインスタンスの数だけ開く。
 * 読めないときは倒れる（fail closed・{@link SessionStateUnavailableException}）。</p>
 *
 * <h2>理由を残す</h2>
 * <p>落とされた人の画面に「なぜ」を出す（D 稿：4 種の理由で題を変える）。
 * 残すのは最後の 1 回だけ（{@code token_revoked_reason} / {@code _detail} / {@code _at}）。</p>
 */
@Service
@Slf4j
public class OperatorSessionService {

    /** 落とした理由（DB の CHECK と同じ 5 種） */
    public static final String DEACTIVATED = "DEACTIVATED";
    public static final String ROLE_CHANGED = "ROLE_CHANGED";
    public static final String PASSWORD_RESET = "PASSWORD_RESET";
    public static final String LOGGED_OUT_BY_ADMIN = "LOGGED_OUT_BY_ADMIN";
    public static final String LOGGED_OUT_BY_SELF = "LOGGED_OUT_BY_SELF";
    public static final Set<String> REASONS =
            Set.of(DEACTIVATED, ROLE_CHANGED, PASSWORD_RESET, LOGGED_OUT_BY_ADMIN, LOGGED_OUT_BY_SELF);

    private final JdbcTemplate jdbcTemplate;

    public OperatorSessionService(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    /** いまの状態。行が無ければ null（消された人） */
    public record SessionState(long epoch, boolean active, String reason, String detail,
                               OffsetDateTime revokedAt) {
    }

    /**
     * 毎リクエストの判定に使う。
     *
     * @throws SessionStateUnavailableException 読めなかった（倒れる）
     */
    public SessionState current(long operatorId) {
        try {
            List<SessionState> rows = jdbcTemplate.query(
                    "SELECT token_epoch, active, token_revoked_reason, token_revoked_detail, token_revoked_at "
                            + "FROM operators WHERE id = ?",
                    (rs, i) -> new SessionState(
                            rs.getLong(1),
                            // active は NULL 可の古い列。NULL は「有効」（AuthService.login と同じ読み方）
                            rs.getObject(2) == null || rs.getBoolean(2),
                            rs.getString(3),
                            rs.getString(4),
                            rs.getObject(5, OffsetDateTime.class)),
                    operatorId);
            return rows.isEmpty() ? null : rows.get(0);
        } catch (DataAccessException e) {
            throw new SessionStateUnavailableException("操作員の世代を読めない: " + e.getMessage(), e);
        }
    }

    /** 発行するトークンに刻む世代。行が無ければ 1 */
    public long epochOf(long operatorId) {
        SessionState state = current(operatorId);
        return state == null ? 1L : state.epoch();
    }

    /**
     * 世代を 1 つ上げて理由を残す。呼び出し側の取引の中で走る（審計と同じ取引に乗せる）。
     *
     * @return 上げた後の世代
     */
    public long revoke(long operatorId, String reason, String detail) {
        if (!REASONS.contains(reason)) {
            throw new IllegalArgumentException("未知の理由: " + reason);
        }
        Long next = jdbcTemplate.queryForObject(
                "UPDATE operators SET token_epoch = token_epoch + 1, token_revoked_reason = ?, "
                        + "token_revoked_detail = ?, token_revoked_at = ? WHERE id = ? RETURNING token_epoch",
                Long.class,
                reason, truncate(detail, 200), OffsetDateTime.now(JstBusinessDate.ZONE), operatorId);
        if (next == null) {
            throw new IllegalStateException("操作員が見つかりません: " + operatorId);
        }
        log.info("操作員のトークン世代を上げた: operatorId={} reason={} epoch={}", operatorId, reason, next);
        return next;
    }

    private static String truncate(String s, int max) {
        if (s == null) return null;
        return s.length() <= max ? s : s.substring(0, max);
    }

    public static class SessionStateUnavailableException extends RuntimeException {
        public SessionStateUnavailableException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
