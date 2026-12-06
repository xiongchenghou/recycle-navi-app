-- 開単軌跡の当日分を 1 つの JSON で書き出す（只読の SELECT 1 本・V172 pc_trace_events / V159 counter_ux_events / counter_sessions）。
-- 使い方: psql -At -v day=2026-10-24 -f scripts/pc-trace/export-day.sql   （:'day' は psql が文字列に包む）
-- 🔴 客の資料を原样で含む ―― 取り扱いは spec §6（中継は一時 S3 のみ・分析後に即削除）。
-- 「当日」= JST [day 00:00, day+1 00:00)。trace の帰属日 = MIN(client_ts)（epoch ms）の JST 日付（parked 4d）。
--   帰属日が day の trace は、翌日にはみ出した行（23:58 開始 → 00:03 印刷）も含めて全行を返す。
-- is_test は trace 内に 1 行でもあれば整条テスト（parked 4b: bool_or）。
-- psql のメタコマンドは使わない（テストが SQL 原文をそのまま実行する）。
WITH d AS (
    SELECT (:'day')::date AS day
),
-- 候補の trace は occurred_at（アプリが JST で書く・索引あり）で [day-1, day+2) に 1 行でもあるものだけに絞る
-- （全表 90 日分を毎日 GROUP BY しない）。帰属日の判定（MIN）は候補の全行で取るので、窓の外で始まった trace を
-- 窓の中の行だけで「当日開始」と誤認しない。PC の時計が 1 日以上ずれた trace は拾えない（帰属日も client_ts 依存）。
traces AS (
    SELECT trace_id,
           MIN(client_ts)   AS start_ts,
           bool_or(is_test) AS is_test
      FROM pc_trace_events
     WHERE trace_id IN (SELECT w.trace_id
                          FROM pc_trace_events w, d
                         WHERE w.occurred_at >= d.day - 1 AND w.occurred_at < d.day + 2)
     GROUP BY trace_id
    HAVING (to_timestamp(MIN(client_ts) / 1000.0) AT TIME ZONE 'Asia/Tokyo')::date = (SELECT day FROM d)
)
SELECT json_build_object(
    'day', (SELECT to_char(day, 'YYYY-MM-DD') FROM d),
    'traces', COALESCE((
        SELECT json_agg(json_build_object(
                   'traceId', t.trace_id,
                   'isTest',  t.is_test,
                   'startTs', t.start_ts,
                   'events',  (
                       SELECT COALESCE(json_agg(json_build_object(
                                  'id',                e.id,
                                  'eventUid',          e.event_uid,
                                  'traceId',           e.trace_id,
                                  'pcTabKey',          e.pc_tab_key,
                                  'slipId',            e.slip_id,
                                  'counterSessionId',  e.counter_session_id,
                                  'isTest',            e.is_test,
                                  'operatorLoginCode', e.operator_login_code,
                                  'browserId',         e.browser_id,
                                  'appVersion',        e.app_version,
                                  'eventType',         e.event_type,
                                  'target',            e.target,
                                  'field',             e.field,
                                  'valueSource',       e.value_source,
                                  'valueBefore',       e.value_before,
                                  'valueAfter',        e.value_after,
                                  'meta',              e.meta,
                                  'dwellMs',           e.dwell_ms,
                                  'clientTs',          e.client_ts,
                                  'occurredAt',        e.occurred_at,
                                  'receivedAt',        e.received_at
                              ) ORDER BY e.client_ts, e.id), '[]'::json)
                         FROM pc_trace_events e
                        WHERE e.trace_id = t.trace_id)
               ) ORDER BY t.start_ts, t.trace_id)
          FROM traces t
    ), '[]'::json),
    'counterUx', COALESCE((
        SELECT json_agg(json_build_object(
                   'id',         u.id,
                   'eventUid',   u.event_uid,
                   'deviceId',   u.device_id,
                   'sessionId',  u.session_id,
                   'eventType',  u.event_type,
                   'page',       u.page,
                   'control',    u.control,
                   'dwellMs',    u.dwell_ms,
                   -- 平板の接口の待ち（V220・無感監視 第 4 歩）。to_jsonb で読むのは、V220 が本番に入る前の夜に
                   -- 列が無くても SELECT ごと落とさないため（無ければ null）
                   'serverMs',   to_jsonb(u) -> 'server_ms',
                   'httpStatus', to_jsonb(u) -> 'http_status',
                   'appVersion', u.app_version,
                   'clientTs',   u.client_ts,
                   'occurredAt', u.occurred_at,
                   'receivedAt', u.received_at
               ) ORDER BY u.client_ts, u.id)
          FROM counter_ux_events u, d
         WHERE u.occurred_at >= d.day AND u.occurred_at < d.day + 1
    ), '[]'::json),
    'counterSessions', COALESCE((
        SELECT json_agg(json_build_object(
                   'id',                   s.id,
                   'isTest',               s.test_mode,
                   'status',               s.status,
                   'step',                 s.step,
                   'receptionMode',        s.reception_mode,
                   'pcTabKey',             s.pc_tab_key,
                   'slipId',               s.slip_id,
                   'createdAt',            s.created_at,
                   'updatedAt',            s.updated_at,
                   'expiresAt',            s.expires_at,
                   'identityConfirmedAt',  s.identity_confirmed_at,
                   'profileConfirmedAt',   s.profile_confirmed_at,
                   'detailsConfirmedAt',   s.details_confirmed_at,
                   'signedAt',             s.signed_at,
                   'submittedAt',          s.submitted_at,
                   'collectedAt',          s.collected_at,
                   'helpRequestedAt',      s.help_requested_at,
                   'consentAgreedAt',      s.consent_agreed_at,
                   -- 新客／老客（大王 11-20 問答卡「按证件分」）: 本受付の前に、この客の証件が既に保存されていた＝老客。
                   -- 客の特定は受付の customer_id、無ければ受付が作った伝票の customer_id。customer_id 自体は書き出さない。
                   -- テスト用の証件は本番受付の「老客」の根拠にしない（テスト受付ならテスト証件も数える）。
                   -- 🔴 customer_id_documents.created_at だけで判断しない: 撮り直しの upsert（ON CONFLICT）が本受付の時刻で
                   --    上書きするので、撮り直した老客が新客に化ける。初めて写しを取った時刻は証件の監査
                   --    （UPLOAD/SCAN/ATTACH/FORCE_ATTACH）に残る ―― SlipIdEvidenceMapper の on_file_since と同じ読み方。
                   --    3 表とも created_at はアプリが JST で書く（DB DEFAULT なし・V74/V77/V93）ので時区は混ざらない。
                   'hadIdDocBefore',       c.cust IS NOT NULL AND (
                       EXISTS (SELECT 1 FROM customer_id_documents doc
                                WHERE doc.customer_id = c.cust
                                  AND doc.created_at < s.created_at
                                  AND (NOT doc.is_test OR s.test_mode))
                       OR EXISTS (SELECT 1 FROM customer_id_document_audit a
                                   WHERE a.customer_id = c.cust
                                     AND a.action IN ('UPLOAD', 'SCAN', 'ATTACH', 'FORCE_ATTACH')
                                     AND a.created_at < s.created_at
                                     AND (s.test_mode OR (
                                          NOT EXISTS (SELECT 1 FROM customer_id_document_intake ti WHERE ti.id = a.intake_id AND ti.is_test)
                                          AND NOT EXISTS (SELECT 1 FROM customer_id_documents td WHERE td.id = a.document_id AND td.is_test))))),
                   'scannedThisTime',      s.intake_id IS NOT NULL,
                   -- identity_resolution は TEXT の JSON。壊れた行で全体を落とさないよう cast せず正規表現で outcome だけ取る
                   'identityOutcome',      substring(s.identity_resolution from '"outcome"\s*:\s*"([A-Z_]+)"'),
                   'cancelReason',         s.cancel_reason,
                   'shiftId',              s.shift_id,
                   'deviceId',             s.device_id
               ) ORDER BY s.created_at, s.id)
          FROM counter_sessions s
          CROSS JOIN d
          CROSS JOIN LATERAL (SELECT COALESCE(s.customer_id,
                                              (SELECT sl.customer_id FROM slips sl WHERE sl.id = s.slip_id)) AS cust) c
         WHERE s.created_at >= d.day AND s.created_at < d.day + 1
    ), '[]'::json),
    -- 印刷後の再印刷・作廃を元の伝票へ繋ぐ（当日の trace に出た伝票のうち、取引日が当日の伝票だけ）。種別と時刻だけ・旧値/新値は書き出さない。
    -- 時刻列は DB DEFAULT（UTC）とアプリ（JST）が混ざり得るので、分析は時刻ではなく id の順で「最初の印刷の後」を判断する。
    -- 🔴 古い伝票を今日開き直しただけで、その伝票の過去の再印刷・作廃が今日の数に入らないよう、取引日（アプリが書く業務日）で絞る。
    --    時刻で絞らないのは上の UTC/JST 混在のため。今日の伝票に後日の操作が入るのは、後日に同じ日を分析し直したときだけ。
    'slipPrints', COALESCE((
        SELECT json_agg(json_build_object(
                   'id',        p.id,
                   'slipId',    p.slip_id,
                   'printType', p.print_type,
                   'result',    p.result,
                   'createdAt', p.created_at
               ) ORDER BY p.slip_id, p.id)
          FROM print_logs p
         WHERE p.slip_id IN (SELECT e.slip_id FROM pc_trace_events e
                              WHERE e.trace_id IN (SELECT trace_id FROM traces) AND e.slip_id IS NOT NULL)
           AND p.slip_id IN (SELECT sd.id FROM slips sd, d WHERE sd.transaction_date >= d.day AND sd.transaction_date < d.day + 1)
    ), '[]'::json),
    'slipAudits', COALESCE((
        SELECT json_agg(json_build_object(
                   'id',        a.id,
                   'slipId',    a.slip_id,
                   'action',    a.action,
                   'createdAt', a.created_at
               ) ORDER BY a.slip_id, a.id)
          FROM slip_audit_log a
         WHERE a.slip_id IN (SELECT e.slip_id FROM pc_trace_events e
                              WHERE e.trace_id IN (SELECT trace_id FROM traces) AND e.slip_id IS NOT NULL)
           AND a.slip_id IN (SELECT sd.id FROM slips sd, d WHERE sd.transaction_date >= d.day AND sd.transaction_date < d.day + 1)
    ), '[]'::json)
) AS doc;
