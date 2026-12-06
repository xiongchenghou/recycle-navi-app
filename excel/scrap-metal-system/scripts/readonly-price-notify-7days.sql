-- ============================================================
-- 価格のお知らせ（SMS）の同意 第③便（裁定 306〔仮番〕・V228〔仮番〕）: 上線 +7 日の振り返り（只読）
-- ============================================================
-- 🔴 SELECT だけ。書き込み・削除は 1 つも無い（生産 DB は AI に只読）。
-- 🔴 客の名前・電話は出さない（数と比率だけ）。番号の列は読まない。
-- 使い方: :since に上線した日時（JST の壁時計）を入れて流す。例 psql -v since="'2026-11-24 00:00'" -f この文件
--   時刻列はアプリが JST で書いている（V228 の注記どおり）ので、そのまま比べてよい。

-- 1) 聞いた・ON・OFF（iPad で本人）・PC で止めた・もう一度聞く —— 受付ごとの母数と ON 率
SELECT
    COUNT(*) FILTER (WHERE kind = 'ASKED')                              AS asked_sessions,
    COUNT(DISTINCT customer_id) FILTER (WHERE kind = 'ASKED')           AS asked_customers,
    COUNT(*) FILTER (WHERE kind = 'ON'  AND source = 'IPAD')            AS on_by_customer,
    COUNT(*) FILTER (WHERE kind = 'OFF' AND source = 'IPAD')            AS off_by_customer,
    COUNT(*) FILTER (WHERE kind = 'OFF' AND source = 'PC')              AS stopped_by_staff,
    COUNT(*) FILTER (WHERE kind = 'REASK')                              AS reask,
    COUNT(*) FILTER (WHERE kind = 'REASK_CANCEL')                       AS reask_cancel,
    ROUND(100.0 * COUNT(DISTINCT customer_id) FILTER (WHERE kind = 'ON' AND source = 'IPAD')
          / NULLIF(COUNT(DISTINCT customer_id) FILTER (WHERE kind = 'ASKED'), 0), 1) AS on_rate_pct
FROM price_notify_consent_events
WHERE created_at >= :since::timestamp;

-- 2) いまの状態の分布（1 客 1 行）
SELECT status, COUNT(*) AS customers
FROM price_notify_consents
GROUP BY status
ORDER BY status;

-- 3) PC で止めた理由（任意・空は「理由なし」）
SELECT COALESCE(reason, '（理由なし）') AS reason, COUNT(*) AS n
FROM price_notify_consent_events
WHERE kind = 'OFF' AND source = 'PC' AND created_at >= :since::timestamp
GROUP BY 1
ORDER BY n DESC;

-- 4) iPad の押し方と失敗（counter_ux_events の control）: 保存失敗・結果不明は 0 に近いはず
SELECT control, COUNT(*) AS n, COUNT(DISTINCT session_id) AS sessions
FROM counter_ux_events
WHERE control LIKE 'price-notify-%' AND occurred_at >= :since::timestamp
GROUP BY control
ORDER BY control;

-- 5) カードが出た受付と出なかった受付の「明細確定 → 係員が引き取る」秒数の中央値（遅くしていないか）
--    比べるのは明細を確定して係員が引き取った受付だけ
WITH s AS (
    SELECT cs.id,
           EXTRACT(EPOCH FROM (cs.collected_at - cs.details_confirmed_at)) AS sec,
           EXISTS (SELECT 1 FROM price_notify_consent_events e
                    WHERE e.session_id = cs.id AND e.kind = 'ASKED') AS asked
    FROM counter_sessions cs
    WHERE cs.details_confirmed_at >= :since::timestamp
      AND cs.collected_at IS NOT NULL
      AND cs.collected_at >= cs.details_confirmed_at
)
SELECT asked,
       COUNT(*) AS sessions,
       PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY sec) AS median_sec,
       PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY sec) AS p90_sec
FROM s
GROUP BY asked
ORDER BY asked;

-- 6) 日ごと（聞いた数と ON の数）
SELECT created_at::date AS day,
       COUNT(*) FILTER (WHERE kind = 'ASKED') AS asked,
       COUNT(*) FILTER (WHERE kind = 'ON' AND source = 'IPAD') AS on_by_customer
FROM price_notify_consent_events
WHERE created_at >= :since::timestamp
GROUP BY 1
ORDER BY 1;
