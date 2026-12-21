package com.scrapmetalrecycling.mapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

/**
 * OCR 平板の使用統計（V159 {@code counter_ux_events}）。事象は機械の語だけ —— 客の資料は 1 字も持たない。
 *
 * <p>集計はすべて {@code [from, to)} の JST 壁時計（occurred_at）で切る。テストの回の受付は
 * {@code counter_sessions.test_mode} で外す（受付に紐付かない事象＝待機画面などは常に数える）。</p>
 */
@Repository
public class CounterUxEventRepository {
    private final JdbcTemplate jdbc;

    public CounterUxEventRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Row(UUID eventUid, UUID deviceId, UUID sessionId, String eventType, String page, String control,
                      Integer dwellMs, String appVersion, long clientTs, LocalDateTime occurredAt,
                      LocalDateTime receivedAt, Integer serverMs, Integer httpStatus) { }

    /**
     * 頁ごと: 入った回数・入った受付の数・停留の中位数と P90（ミリ秒）・その頁で超時／取消になった受付の数。
     * {@code cancels} は iPad が受け取った取消の全部で、大半は<b>係員が PC で止めた物</b>（本番 28 日の実測）。
     * {@code resends}（同じ伝票の送り直し）と {@code notMe}（お客様「私ではありません」）はその内訳（大王 2026-12-21）。
     */
    public record PageStat(String page, long enters, long sessions, Long medianMs, Long p90Ms, long dwellSamples,
                           long timeouts, long cancels, long resends, long notMe) { }

    /** 頁 × 控件ごと: 押した（TAP・BACK・CALL_STAFF）・直した（FIELD_EDIT）・止められた（VALIDATION_BLOCK） */
    public record ControlStat(String page, String control, long taps, long backs, long calls, long edits, long blocks) { }

    /**
     * 日（または週の初日）ごと: 受付の数・完了（P18 到達）・超時／取消・完了した受付の所要の中位数。
     * {@code dropped} の内訳: {@code customerDropped}＝客が終えた便（時間切れ・「私ではありません」）、
     * {@code resent}＝係員の送り直し。残りは係員の取消（大王 2026-12-21「店员重发单独算」）。
     */
    public record TrendPoint(LocalDate bucket, long sessions, long completed, long dropped, Long medianTotalMs,
                             long customerDropped, long resent) { }

    /**
     * 明細の頁（p17）を 2 つの時間に分けた 1 行（大王 2026-12-21）: 見て「確認」を押すまで（read）と、確認した後に
     * 係員が「印刷成功」を押すまで（wait）。{@code toOk}＝受付の始まりから「確認」まで。買取だけ（販売は「確認」の釦が無い）。
     * {@code visit}＝ALL／FIRST（初めて・顧客が付かなかった受付）／RETURN（この受付より前に来たことのある顧客。会社は会社ごと）。
     *
     * <p>🔴 wait の終わりは完了の頁（p18）ではない: p18 は印刷を出してから 30 秒の秒読みの後に出る（裁定 253）ので、
     * それで測ると秒読みの 30 秒が「待たせた時間」に化け、長く待った便は逆に短く切れる
     * （本番 12-07〜20 の 804 件: p18 では中央 36・P90 40 秒、「印刷成功」では 34・90 秒）。</p>
     */
    public record PhaseStat(String visit, long sessions, Long toOkMedianMs, Long toOkP90Ms, Long readMedianMs,
                            Long readP90Ms, Long waitMedianMs, Long waitP90Ms, long waitSamples) { }

    /**
     * 日ごとの口コミのお願い（裁定 280〔仮番〕・④b-2）: 大きい画面を 3 秒出した数・完了の角の小さい QR を出した数・それを押した数。
     * 週の転化率の分母（Google 側の口コミ件数を分子にして人が割る）。客の資料は持たない。
     */
    public record ReviewDay(LocalDate day, long fullShown, long smallShown, long smallTaps, long bigClosed) { }

    public List<ReviewDay> reviewDaily(LocalDateTime from, LocalDateTime to, boolean includeTest) {
        return jdbc.query(scoped(includeTest) + """
                SELECT occurred_at::date AS day,
                       COUNT(*) FILTER (WHERE control = 'review-full-shown') AS full_shown,
                       COUNT(*) FILTER (WHERE control = 'review-small-shown') AS small_shown,
                       COUNT(*) FILTER (WHERE event_type = 'TAP' AND control = 'review-small') AS small_taps,
                       COUNT(*) FILTER (WHERE event_type = 'TAP' AND control = 'review-big-close') AS big_closed
                FROM ev WHERE control IN ('review-full-shown', 'review-small-shown', 'review-small', 'review-big-close')
                GROUP BY 1 ORDER BY 1
                """, (rs, n) -> new ReviewDay(rs.getObject("day", LocalDate.class), rs.getLong("full_shown"),
                rs.getLong("small_shown"), rs.getLong("small_taps"), rs.getLong("big_closed")), from, to);
    }

    /** 推移の束ね方。ALL は期間全体を 1 行に（看板の要約。日ごとの中位数を平均すると中位数にならない） */
    public enum Bucket { DAY, WEEK, ALL }

    /**
     * 完了しなかった受付を「どこから止めたか（来源）× どの頁で止まったか（step）」で数えた 1 行（/evolve v1 D1・大王 11-02 Q1）。
     * 来源は {@code counter_sessions.cancel_reason} と status から機械の語へ畳む（{@link #RESTART_SOURCE}）。
     */
    public record RestartStat(String source, String step, long sessions) { }

    /**
     * 来源の畳み方。店員に理由を選ばせず、押した釦（PC が送る {@code PC_CANCEL_*}）と既存の印から決める。
     * 🔴 前端 {@code utils/counterCancelSource.ts} の語と完全一致で対になる（語を変えるなら両端同時に）。
     * {@code UNKNOWN} は 11-02 より前の PC 取消（理由を送っていなかった）の受け皿で、推測で振り分けない（裁定 181）。
     * {@code PC_SWITCH}＝署名前に PC で客・区分・担当者を直し、取り消さずに渡し替えた便（大王 2026-12-21）。頁の表と推移では送り直しに数える。
     * {@code RESEND}＝PC の取消の後、同じ開単タブが 10 分内に iPad へ渡し直した便（保存値は変えず、数える時に判定する）。
     * 時刻は取消の {@code updated_at} から測る —— 中断中の古い受付を後から取り消すことがあり、作成の順では取消より前の受付を拾う。
     */
    static final String RESTART_SOURCE = """
            CASE
              WHEN s.status = 'EXPIRED' THEN 'EXPIRED'
              WHEN s.cancel_reason IS NULL THEN 'UNKNOWN'
              WHEN s.cancel_reason IN ('PC_CANCEL_STRIP', 'PC_CANCEL_ZONE') AND EXISTS (
                     SELECT 1 FROM counter_sessions resent
                     WHERE resent.pc_tab_key = s.pc_tab_key AND resent.id <> s.id
                       AND resent.test_mode = s.test_mode
                       AND resent.created_at > s.updated_at
                       AND resent.created_at <= s.updated_at + INTERVAL '10 minutes') THEN 'RESEND'
              WHEN s.cancel_reason = 'PC_CANCEL_STRIP' THEN 'PC_CANCEL_STRIP'
              WHEN s.cancel_reason = 'PC_CANCEL_ZONE' THEN 'PC_CANCEL_ZONE'
              WHEN s.cancel_reason LIKE 'RST:%' THEN 'RESTART'
              WHEN s.cancel_reason = 'NOT_ME' THEN 'NOT_ME'
              WHEN s.cancel_reason = 'FORCED_PRINT' THEN 'FORCED_PRINT'
              WHEN s.cancel_reason LIKE 'FORCE_RELEASE:%' THEN 'FORCE_RELEASE'
              WHEN s.cancel_reason = 'REPLACED_BY_CORPORATE_QUICK' THEN 'REPLACED'
              WHEN s.cancel_reason = 'REPLACED_BY_PC' THEN 'PC_SWITCH'
              ELSE 'OTHER'
            END""";

    /**
     * 期間（受付を作った JST の日・{@code [from, to)}）に作られ、完了しなかった受付。
     * 数えるのは取消（CANCELLED）と、無操作で期限が切れた受付（EXPIRED のうち頁が残っていて PC も受け取っていない物）。
     * 販売の印刷済み・PC が受け取った後の片付け・7 日廃棄は step='DONE' か collected_at ありなので入らない。
     */
    public List<RestartStat> restartStats(LocalDateTime from, LocalDateTime to, boolean includeTest) {
        return jdbc.query("SELECT " + RESTART_SOURCE + """
                 AS source, s.step, COUNT(*) AS sessions
                FROM counter_sessions s
                WHERE s.created_at >= ? AND s.created_at < ?
                  AND (s.status = 'CANCELLED'
                       OR (s.status = 'EXPIRED' AND s.step <> 'DONE' AND s.collected_at IS NULL))
                """ + (includeTest ? "" : "  AND s.test_mode = FALSE\n") + """
                GROUP BY 1, 2 ORDER BY COUNT(*) DESC, 1, 2
                """, (rs, n) -> new RestartStat(rs.getString("source"), rs.getString("step"), rs.getLong("sessions")),
                from, to);
    }

    public record VersionSeen(String appVersion, LocalDateTime firstSeen, LocalDateTime lastSeen, long sessions) { }

    /** 再送（弱電波での二重送信）は event_uid で黙って捨てる */
    public int insertAll(List<Row> rows) {
        int[][] counts = jdbc.batchUpdate("""
                INSERT INTO counter_ux_events
                  (event_uid, device_id, session_id, event_type, page, control, dwell_ms, app_version,
                   client_ts, occurred_at, received_at, server_ms, http_status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (event_uid) DO NOTHING
                """, rows, 200, (ps, r) -> {
            ps.setObject(1, r.eventUid());
            ps.setObject(2, r.deviceId());
            ps.setObject(3, r.sessionId());
            ps.setString(4, r.eventType());
            ps.setString(5, r.page());
            ps.setString(6, r.control());
            ps.setObject(7, r.dwellMs());
            ps.setString(8, r.appVersion());
            ps.setLong(9, r.clientTs());
            ps.setTimestamp(10, Timestamp.valueOf(r.occurredAt()));
            ps.setTimestamp(11, Timestamp.valueOf(r.receivedAt()));
            ps.setObject(12, r.serverMs(), java.sql.Types.INTEGER);
            ps.setObject(13, r.httpStatus(), java.sql.Types.SMALLINT);
        });
        int n = 0;
        for (int[] batch : counts) for (int c : batch) n += Math.max(c, 0);
        return n;
    }

    /**
     * 期間とテストの扱いで絞った事象（CTE）。集計の全問いが同じ母数を読む。
     * 🔴 接口の待ち（API・第 4 歩）は看板の母数に入れない —— 頁・釦・流失の数を 1 つも変えないため（夜の報告だけが読む）。
     */
    private static String scoped(boolean includeTest) {
        return """
                WITH ev AS (
                  SELECT e.* FROM counter_ux_events e
                  LEFT JOIN counter_sessions s ON s.id = e.session_id
                  WHERE e.occurred_at >= ? AND e.occurred_at < ?
                    AND e.event_type <> 'API'
                """ + (includeTest ? "" : "    AND COALESCE(s.test_mode, FALSE) = FALSE\n") + ")\n";
    }

    /** 取消の事象を出した受付を「誰が終えたか」（{@link #RESTART_SOURCE} の語）へ。{@code ev} の直後に続ける CTE */
    private static final String ENDED = """
            , ended AS (
              SELECT s.id, %s AS ended_by FROM counter_sessions s
              WHERE s.id IN (SELECT session_id FROM ev WHERE event_type = 'CANCEL')
            )
            """.formatted(RESTART_SOURCE);

    /**
     * この受付（s・伝票 sl）の顧客が、<b>この受付より前に</b>来ているか。作廃でない別の伝票か、終わった別の受付が 1 件以上。
     *
     * <p>🔴 {@code display_json.returning} は使わない（A 審査 2026-12-21）: あれは「明細を送る瞬間にタブへ顧客 id が付いているか」で、
     * 初めての客でも自動登録・「顧客登録」・先に保存した便は true になる（本番 12-07〜21 の 853 件: 初めての 45 件が「来た客」、
     * 来たことのある 33 件が「初めて」へ化けていた）。
     * 考え方は {@code CounterSessionService.greetReturningFor} と同じで、時刻の条件だけ足す —— 無いと、後でまた来た客の
     * 1 回目まで「来た客」に変わる。受付は顧客ごとの最初の完了（done）だけ見る（1 件ずつ探すと全期間で 3.4 秒かかる）。比べる 3 つの時刻はどれもアプリが書く JST（伝票は DB 既定値のある created_at でなく伝票の日時）。</p>
     */
    private static final String CAME_BEFORE = """
            (EXISTS (SELECT 1 FROM slips p WHERE p.customer_id = COALESCE(s.customer_id, sl.customer_id)
                        AND COALESCE(p.status, '') <> 'VOID' AND p.id IS DISTINCT FROM s.slip_id AND p.transaction_date < s.created_at
                        AND NOT EXISTS (SELECT 1 FROM counter_session_slips b WHERE b.session_id = s.id AND b.slip_id = p.id))
                  OR done.first_at < s.created_at)""";

    /** これより長い「確認後の待ち」は数えない（印刷のやり直し・後日の印刷。本番 14 日で 804 件中 4 件） */
    private static final String PHASE_WAIT_MAX = "10 minutes";

    /**
     * 明細の頁の 2 つの時間（{@link PhaseStat}）。🔴 平板が送る頁の名前（p17）は変えない —— 声の「見慣れた客」の判定も同じ
     * 記録を読むので、分けるのはここだけ。見る時間は最初の一押しまで、待ちは最後に確認した時刻
     * （{@code details_confirmed_at}。明細を直して確認し直した便は最後）から測る。
     */
    public List<PhaseStat> phaseStats(LocalDateTime from, LocalDateTime to, boolean includeTest) {
        return jdbc.query(scoped(includeTest) + """
                , per AS (
                  SELECT session_id, MIN(occurred_at) AS first_at,
                         MIN(occurred_at) FILTER (WHERE event_type = 'PAGE_ENTER' AND page = 'p17') AS details_at,
                         MIN(occurred_at) FILTER (WHERE event_type = 'TAP' AND page = 'p17' AND control = 'details-ok') AS ok_at
                  FROM ev WHERE session_id IS NOT NULL GROUP BY session_id
                ), ms AS (
                  SELECT CASE WHEN %s THEN 'RETURN' ELSE 'FIRST' END AS visit,
                         EXTRACT(EPOCH FROM (p.ok_at - p.first_at)) * 1000 AS to_ok,
                         EXTRACT(EPOCH FROM (p.ok_at - p.details_at)) * 1000 AS read_ms,
                         CASE WHEN sl.printed_at >= s.details_confirmed_at
                               AND sl.printed_at < s.details_confirmed_at + INTERVAL '%s'
                              THEN EXTRACT(EPOCH FROM (sl.printed_at - s.details_confirmed_at)) * 1000 END AS wait_ms
                  FROM per p JOIN counter_sessions s ON s.id = p.session_id LEFT JOIN slips sl ON sl.id = s.slip_id
                    LEFT JOIN (SELECT customer_id, MIN(created_at) AS first_at FROM counter_sessions
                                WHERE status = 'COMPLETED' AND customer_id IS NOT NULL GROUP BY customer_id) done
                           ON done.customer_id = COALESCE(s.customer_id, sl.customer_id)
                  WHERE p.ok_at IS NOT NULL AND p.details_at <= p.ok_at
                )
                SELECT CASE WHEN GROUPING(visit) = 1 THEN 'ALL' ELSE visit END AS visit_kind,
                       COUNT(*) AS sessions,
                       percentile_cont(0.5) WITHIN GROUP (ORDER BY to_ok) AS to_ok_median,
                       percentile_cont(0.9) WITHIN GROUP (ORDER BY to_ok) AS to_ok_p90,
                       percentile_cont(0.5) WITHIN GROUP (ORDER BY read_ms) AS read_median,
                       percentile_cont(0.9) WITHIN GROUP (ORDER BY read_ms) AS read_p90,
                       percentile_cont(0.5) WITHIN GROUP (ORDER BY wait_ms) AS wait_median,
                       percentile_cont(0.9) WITHIN GROUP (ORDER BY wait_ms) AS wait_p90,
                       COUNT(wait_ms) AS wait_samples
                FROM ms GROUP BY GROUPING SETS ((), (visit))
                HAVING COUNT(*) > 0
                ORDER BY 1
                """.formatted(CAME_BEFORE, PHASE_WAIT_MAX), (rs, n) -> new PhaseStat(rs.getString("visit_kind"), rs.getLong("sessions"),
                roundOrNull(rs.getObject("to_ok_median")), roundOrNull(rs.getObject("to_ok_p90")),
                roundOrNull(rs.getObject("read_median")), roundOrNull(rs.getObject("read_p90")),
                roundOrNull(rs.getObject("wait_median")), roundOrNull(rs.getObject("wait_p90")),
                rs.getLong("wait_samples")), from, to);
    }

    public List<PageStat> pageStats(LocalDateTime from, LocalDateTime to, boolean includeTest) {
        return jdbc.query(scoped(includeTest) + ENDED + """
                SELECT page,
                       COUNT(*) FILTER (WHERE event_type = 'PAGE_ENTER') AS enters,
                       COUNT(DISTINCT session_id) FILTER (WHERE event_type = 'PAGE_ENTER') AS sessions,
                       percentile_cont(0.5) WITHIN GROUP (ORDER BY dwell_ms) FILTER (WHERE event_type = 'PAGE_LEAVE') AS median_ms,
                       percentile_cont(0.9) WITHIN GROUP (ORDER BY dwell_ms) FILTER (WHERE event_type = 'PAGE_LEAVE') AS p90_ms,
                       COUNT(*) FILTER (WHERE event_type = 'PAGE_LEAVE') AS dwell_samples,
                       COUNT(DISTINCT session_id) FILTER (WHERE event_type = 'TIMEOUT') AS timeouts,
                       COUNT(DISTINCT session_id) FILTER (WHERE event_type = 'CANCEL') AS cancels,
                       COUNT(DISTINCT session_id) FILTER (WHERE event_type = 'CANCEL' AND ended_by IN ('RESEND', 'PC_SWITCH')) AS resends,
                       COUNT(DISTINCT session_id) FILTER (WHERE event_type = 'CANCEL' AND ended_by = 'NOT_ME') AS not_me
                FROM (SELECT ev.*, en.ended_by FROM ev LEFT JOIN ended en ON en.id = ev.session_id) e
                GROUP BY page ORDER BY page
                """, (rs, n) -> new PageStat(rs.getString("page"), rs.getLong("enters"), rs.getLong("sessions"),
                roundOrNull(rs.getObject("median_ms")), roundOrNull(rs.getObject("p90_ms")),
                rs.getLong("dwell_samples"), rs.getLong("timeouts"), rs.getLong("cancels"),
                rs.getLong("resends"), rs.getLong("not_me")), from, to);
    }

    public List<ControlStat> controlStats(LocalDateTime from, LocalDateTime to, boolean includeTest) {
        return jdbc.query(scoped(includeTest) + """
                SELECT page, control,
                       COUNT(*) FILTER (WHERE event_type = 'TAP') AS taps,
                       COUNT(*) FILTER (WHERE event_type = 'BACK') AS backs,
                       COUNT(*) FILTER (WHERE event_type = 'CALL_STAFF') AS calls,
                       COUNT(*) FILTER (WHERE event_type = 'FIELD_EDIT') AS edits,
                       COUNT(*) FILTER (WHERE event_type = 'VALIDATION_BLOCK') AS blocks
                FROM ev WHERE control IS NOT NULL
                  AND event_type IN ('TAP', 'BACK', 'CALL_STAFF', 'FIELD_EDIT', 'VALIDATION_BLOCK')
                GROUP BY page, control ORDER BY COUNT(*) DESC, page, control
                """, (rs, n) -> new ControlStat(rs.getString("page"), rs.getString("control"), rs.getLong("taps"),
                rs.getLong("backs"), rs.getLong("calls"), rs.getLong("edits"), rs.getLong("blocks")), from, to);
    }

    /**
     * 日／週の推移。受付は「その受付の最初の事象の日」に数える（日を跨いだ受付を 2 回数えない）。
     * 所要は完了した受付の最初の事象から P18 に入るまで。
     * 🔴 2026-10-22 までの平板は p18（完了画面）を受付 ID なしで送っていた（完了画面は受付を手放した後に出るため）。
     * ID なしの p18 は「同じ端末で直前 10 分以内に事象を出した受付」の完了として数える —— 記録は書き換えない。
     */
    public List<TrendPoint> trend(LocalDateTime from, LocalDateTime to, boolean includeTest, Bucket by) {
        String bucket = switch (by) {
            case DAY -> "first_at::date";
            case WEEK -> "date_trunc('week', first_at)::date";
            case ALL -> "NULL::date";
        };
        return jdbc.query(scoped(includeTest) + ENDED + """
                , orphan_done AS (
                  SELECT DISTINCT ON (o.event_uid) prev.session_id, o.occurred_at AS done_at
                  FROM ev o
                  JOIN ev prev ON prev.device_id = o.device_id AND prev.session_id IS NOT NULL
                   AND prev.occurred_at <= o.occurred_at AND prev.occurred_at > o.occurred_at - INTERVAL '10 minutes'
                  WHERE o.event_type = 'PAGE_ENTER' AND o.page = 'p18' AND o.session_id IS NULL
                  ORDER BY o.event_uid, prev.occurred_at DESC
                ), per AS (
                  SELECT s.session_id, s.first_at, COALESCE(s.done_at, od.done_at) AS done_at, s.dropped,
                         s.timed_out OR COALESCE(en.ended_by = 'NOT_ME', FALSE) AS by_customer,
                         COALESCE(en.ended_by IN ('RESEND', 'PC_SWITCH'), FALSE) AS resent
                  FROM (
                    SELECT session_id,
                           MIN(occurred_at) AS first_at,
                           MIN(occurred_at) FILTER (WHERE event_type = 'PAGE_ENTER' AND page = 'p18') AS done_at,
                           BOOL_OR(event_type IN ('TIMEOUT', 'CANCEL')) AS dropped,
                           BOOL_OR(event_type = 'TIMEOUT') AS timed_out
                    FROM ev WHERE session_id IS NOT NULL GROUP BY session_id
                  ) s
                  LEFT JOIN (SELECT session_id, MIN(done_at) AS done_at FROM orphan_done GROUP BY session_id) od
                    ON od.session_id = s.session_id
                  LEFT JOIN ended en ON en.id = s.session_id
                )
                SELECT %s AS bucket,
                       COUNT(*) AS sessions,
                       COUNT(*) FILTER (WHERE done_at IS NOT NULL) AS completed,
                       COUNT(*) FILTER (WHERE done_at IS NULL AND dropped) AS dropped,
                       COUNT(*) FILTER (WHERE done_at IS NULL AND dropped AND by_customer) AS customer_dropped,
                       COUNT(*) FILTER (WHERE done_at IS NULL AND dropped AND resent AND NOT by_customer) AS resent,
                       percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (done_at - first_at)) * 1000)
                         FILTER (WHERE done_at IS NOT NULL) AS median_total_ms
                FROM per GROUP BY 1 ORDER BY 1
                """.formatted(bucket), (rs, n) -> new TrendPoint(rs.getObject("bucket", LocalDate.class),
                rs.getLong("sessions"), rs.getLong("completed"), rs.getLong("dropped"),
                roundOrNull(rs.getObject("median_total_ms")), rs.getLong("customer_dropped"), rs.getLong("resent")), from, to);
    }

    /** 版ごとに初めて／最後に見えた時刻。版の前後比較で「いつ上線したか」を選ぶため（期間に依らず全件） */
    public List<VersionSeen> versions(int limit) {
        return jdbc.query("""
                SELECT app_version, MIN(occurred_at) AS first_seen, MAX(occurred_at) AS last_seen,
                       COUNT(DISTINCT session_id) AS sessions
                FROM counter_ux_events GROUP BY app_version ORDER BY MIN(occurred_at) DESC LIMIT ?
                """, (rs, n) -> new VersionSeen(rs.getString("app_version"),
                rs.getTimestamp("first_seen").toLocalDateTime(), rs.getTimestamp("last_seen").toLocalDateTime(),
                rs.getLong("sessions")), limit);
    }

    private static Long roundOrNull(Object v) {
        return v == null ? null : Math.round(((Number) v).doubleValue());
    }
}
