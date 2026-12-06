-- 開単の軌跡を 1 枚ぶん時系列で並べる（V172 pc_trace_events）。🔴 客の資料を原样で含む ―― ADMIN の調べ物専用。
-- 使い方（どちらか一方を渡す）:
--   psql -d <db> -v slip_id=12345 -f scripts/pc-trace/trace-of-slip.sql
--   psql -d <db> -v trace_id="'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'" -f scripts/pc-trace/trace-of-slip.sql
-- 伝票 ID で引くと、その伝票に紐付いた trace_id の「全件」（保存前の件を含む）を出す。
-- 並びは client_ts（ブラウザの時計）→ id。TRACE_START から TRACE_END まで読める。
\if :{?slip_id}
\else
  \set slip_id 0
\endif
\if :{?trace_id}
\else
  \set trace_id NULL
\endif

WITH wanted AS (
    SELECT DISTINCT trace_id
      FROM pc_trace_events
     WHERE trace_id = :trace_id
        OR (:slip_id <> 0 AND slip_id = :slip_id)
)
SELECT e.id,
       e.trace_id,
       to_char(e.occurred_at, 'HH24:MI:SS.MS')           AS jst_time,
       e.client_ts - first_value(e.client_ts) OVER w      AS ms_from_start,
       e.event_type,
       e.target,
       e.field,
       e.value_source,
       e.value_before,
       e.value_after,
       e.dwell_ms,
       e.slip_id,
       e.counter_session_id,
       e.is_test,
       e.operator_login_code,
       e.app_version,
       e.meta
  FROM pc_trace_events e
  JOIN wanted USING (trace_id)
WINDOW w AS (PARTITION BY e.trace_id ORDER BY e.client_ts, e.id)
 ORDER BY e.trace_id, e.client_ts, e.id;
