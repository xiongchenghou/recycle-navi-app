-- 使い方の 3 日集計（大王 2026-11-09 問答卡「每 3 天一份优化清单」）。
-- 🔴 件数・時間・種類名だけを出す。value_before / value_after / 客の値は SELECT しない。
-- 流し方: 1.0-tools/ro-sql.sh で只読トランザクション。:days を置換して使う（既定 3）。
\set days 3

\echo == 1. 毎日の開単（軌跡数・伝票数）
SELECT occurred_at::date AS day, count(DISTINCT trace_id) AS traces, count(DISTINCT slip_id) AS slips
FROM pc_trace_events WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test
GROUP BY 1 ORDER BY 1;

\echo == 2. 大秤の取り入れ: 押し方別（via）× 結果
SELECT coalesce(meta->>'via','?') AS via, coalesce(meta->>'ok','-') AS ok, count(*) AS n
FROM pc_trace_events WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test
  AND event_type = 'MILESTONE' AND target = 'SCALE_TAKE'
GROUP BY 1,2 ORDER BY 3 DESC;

\echo == 3. 取り入れが断られた理由
SELECT meta->>'reason' AS reason, count(*) AS n
FROM pc_trace_events WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test
  AND target = 'SCALE_TAKE' AND meta->>'ok' = 'false' AND meta ? 'reason'
GROUP BY 1 ORDER BY 2 DESC;

\echo == 4. 重量の格: 手で打った（TYPED）軌跡数 vs 秤で入れた軌跡数
SELECT 'typed_gross' AS what, count(DISTINCT trace_id) FROM pc_trace_events
 WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test AND event_type='FIELD' AND field='grossWeight' AND value_source='TYPED'
UNION ALL SELECT 'typed_tare', count(DISTINCT trace_id) FROM pc_trace_events
 WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test AND event_type='FIELD' AND field='emptyWeight' AND value_source='TYPED'
UNION ALL SELECT 'scale_take_ok', count(DISTINCT trace_id) FROM pc_trace_events
 WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test AND target='SCALE_TAKE' AND meta->>'ok'='true'
UNION ALL SELECT 'scale_value_edited', count(*) FROM pc_trace_events
 WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test AND target='SCALE_VALUE_EDITED';

\echo == 5. 予約（安定待ち）の行方と待ち時間
SELECT meta->>'end' AS ended, count(*) AS n, round(avg((meta->>'ms')::numeric)/1000,1) AS avg_sec
FROM pc_trace_events WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test AND target='SCALE_RESERVE_END'
GROUP BY 1 ORDER BY 2 DESC;

\echo == 6. 大秤履歴: 開いた所・回数・開いていた時間・最初に触るまで・書いた率
SELECT meta->>'from' AS opened_from, count(*) AS n,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY (meta->>'openMs')::numeric))::numeric/1000,1) AS median_open_sec,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY (meta->>'firstActMs')::numeric))::numeric/1000,1) AS median_first_act_sec,
       sum((meta->>'used')::int) AS writes, sum((meta->>'undos')::int) AS undos,
       sum((meta->>'queries')::int) AS queries, sum((meta->>'selects')::int) AS selects, sum((meta->>'copies')::int) AS copies,
       sum(CASE WHEN (meta->>'queries')::int = 0 AND (meta->>'selects')::int = 0 THEN 1 ELSE 0 END) AS opened_and_left
FROM pc_trace_events WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test AND target='SCALE_HISTORY_CLOSE'
GROUP BY 1;

\echo == 7. 大秤履歴: 何で探したか
SELECT meta->>'kinds' AS kinds, meta->>'range' AS range, meta->>'filter' AS filter, meta->>'read' AS read, meta->>'hours' AS hours, count(*) AS n
FROM pc_trace_events WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test AND target='SCALE_HISTORY_QUERY'
GROUP BY 1,2,3,4,5 ORDER BY 6 DESC LIMIT 20;

\echo == 8. 大秤履歴: 一覧で開いた物
SELECT meta->>'what' AS what, count(*) AS n FROM pc_trace_events
WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test AND target='SCALE_HISTORY_SELECT' GROUP BY 1 ORDER BY 2 DESC;

\echo == 9. 時間帯別の大秤履歴の開き（何時に回查するか）
SELECT extract(hour FROM occurred_at)::int AS hour_jst, count(*) AS opens FROM pc_trace_events
WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test AND target='SCALE_HISTORY_OPEN' GROUP BY 1 ORDER BY 1;

\echo == 10. 開単頁のキー（軌跡の KEY・☰ ショートカットは別に SCALE_PRESS で数える）
SELECT meta->>'key' AS key, count(*) AS n FROM pc_trace_events
WHERE occurred_at >= current_date - (:days || ' days')::interval AND NOT is_test AND event_type='KEY' GROUP BY 1 ORDER BY 2 DESC;
