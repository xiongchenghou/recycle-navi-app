-- 履歴退避の後も「何回目の客か」が分かるように — 顧客に退避分の基線を持たせる
--
-- 2026-09-01 の商用開始で取引履歴を別スキーマへ退避したとき、reset-for-golive.sh は
--     UPDATE customers SET total_transactions = 0, total_amount = 0, last_transaction_at = NULL;
-- を無条件に撃った。データは退避先に無傷で残ったが、「何回目の客か」「累計いくら」
-- 「最終取引はいつか」は顧客表にしか無かったので、9,353 人中 9,076 人が「初めて来た人」に化けた。
-- 2026-09-06 本番実測: 退避後に来た 279 人のうち 229 人（82%）が老客なのに緑の「初回」（284 枚）。
-- 取引履歴・出納帳の「初回」バッジ、顧客一覧の「N回」「最終取引」、顧客詳細の累計、開単の
-- 顧客候補の並び（回数順 — 同じ車番 5 人の押し間違い防止）、名寄せ画面の左右比較が全部嘘になった。
--
-- 直し方: 顧客に「退避した分」の基線を 5 列持たせ、total_* は「public の集計 + 基線」で定義し直す。
--   ・findCustomerSequences（取引履歴・出納帳の「初回」）は ROW_NUMBER + archived_transactions
--   ・syncAllTransactionStats / resetCustomersWithoutSettledSlipsToBaseline / revertTransactionStats
--     は基線を床にする（0 へ潰さない）
--   ・基線は recompute_customer_archived_baseline() が archive_YYYYMMDD スキーマから
--     <b>絶対値</b>で計算する（+= ではない）。同じ関数を reset-for-golive.sh と顧客統合も呼ぶ。
--     絶対値なので何度呼んでも同じ値 — 本番で呼び直して「更新 0 行」を見ることが幂等の証拠になる。
--
-- 口径: customer_id IS NOT NULL AND COALESCE(status,'SAVED') NOT IN ('VOID','SAVED')
--   ＝ syncAllTransactionStats と同じ「成立伝票」。下書き（SAVED）は金が動いていない。
--   ⚠️ findCustomerSequences の public 側は != 'VOID'（下書きを数える。一覧が下書きを見せる契約）。
--      基線側との差は退避データで SAVED 7 枚。意図的に揃えない（別の議論）。
--
-- 帰属: 退避側の customer_id は統合（名寄せ）で付け替えられない（凍結スナップショット）。
--   merged_into_customer_id を辿って統合先へ算入する（本番: 14 枚・鎖の深さ最大 1）。
--   統合を実行するたびに CustomerMergeService が同じ関数を呼び直すので、統合元は 0 に戻り
--   統合先が引き継ぐ。
--
-- 本番の検収基準（2026-09-06 SSM 実測）:
--   退避伝票 37,336 / うち成立 37,286 / うち customer_id あり 36,083（7,505 人）
--   customer_id NULL の成立伝票 1,203 は誰にも算入しない（車番は人手に渡るので推測しない）
--   VOID 43 / SAVED 7 / transaction_date の最小値 1900-01-25 は既存の汚れ（退避前の MIN() も同じ）
--   最大の 1 人: 529 枚（id 37298）・¥419,940,197（id 43269）・5,707,261 kg — 列幅の 5 桁下
--
-- 列型: TIMESTAMP（TIMESTAMPTZ ではない）。実体は LocalDateTime — V51 pin_set_at で
--   TIMESTAMPTZ にして operators を読む全 API が 500 になった。
-- ⚠️ 開発環境・CI には退避スキーマが無い。関数は 0 回反復して 0 を返す（例外にしない）。
-- ⚠️ 退避スキーマ名を直書きしない。次の退避（archive_2027XXXX）も同じ関数で拾う。
-- ⚠️ PostgreSQL の LEAST / GREATEST は NULL を無視する（他方言と逆）。ここではその意味論が
--    欲しい（片方しか無ければ在るほう）。COALESCE へ「直さない」こと。
-- ⚠️ updated_at は触らない（V47 と同じ理由: 利用者の編集ではなく系側の埋め戻し）。

-- §1 列
ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS archived_transactions         INT           NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS archived_amount               DECIMAL(14,0) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS archived_net_weight           DECIMAL(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS archived_first_transaction_at TIMESTAMP,
    ADD COLUMN IF NOT EXISTS archived_last_transaction_at  TIMESTAMP;

COMMENT ON COLUMN customers.archived_transactions IS
    '履歴退避（archive_YYYYMMDD）へ移した成立伝票の枚数。total_transactions = public の集計 + この列。recompute_customer_archived_baseline() が絶対値で書く';
COMMENT ON COLUMN customers.archived_amount IS
    '退避した成立伝票の税込合計。total_amount = public の集計 + この列';
COMMENT ON COLUMN customers.archived_net_weight IS
    '退避した成立伝票の正味重量の合計（kg）。顧客詳細の累計重量に足す';
COMMENT ON COLUMN customers.archived_first_transaction_at IS
    '退避した成立伝票の最古の取引日。顧客詳細の「初回取引」は LEAST(public の MIN, この列)';
COMMENT ON COLUMN customers.archived_last_transaction_at IS
    '退避した成立伝票の最新の取引日。last_transaction_at = GREATEST(public の MAX, この列)';

-- §2 基線を退避スキーマから絶対値で計算する関数（V79 / reset-for-golive.sh / 顧客統合の 3 か所が呼ぶ）
CREATE OR REPLACE FUNCTION recompute_customer_archived_baseline() RETURNS INT AS $$
DECLARE
    s         record;
    parts     text   := '';   -- 成立伝票の UNION ALL
    nullparts text   := '';   -- customer_id NULL の成立伝票の件数（報告用）
    n         int    := 0;
    updated   int    := 0;
    orphans   bigint := 0;
    nulls     bigint := 0;
BEGIN
    FOR s IN SELECT nspname FROM pg_namespace
              WHERE nspname ~ '^archive_[0-9]{8}$' ORDER BY nspname
    LOOP
        IF to_regclass(format('%I.slips', s.nspname)) IS NULL THEN
            RAISE NOTICE 'archived baseline: % に slips が無いので飛ばす', s.nspname;
            CONTINUE;
        END IF;
        -- 引く列は V1 から在る 5 本だけ（SELECT * は退避時点の列幅に縛られる）
        parts := parts || CASE WHEN parts = '' THEN '' ELSE ' UNION ALL ' END
              || format('SELECT customer_id, total_amount, total_net_weight, transaction_date FROM %I.slips '
                        'WHERE customer_id IS NOT NULL AND COALESCE(status,''SAVED'') NOT IN (''VOID'',''SAVED'')',
                        s.nspname);
        nullparts := nullparts || CASE WHEN nullparts = '' THEN '' ELSE ' + ' END
              || format('(SELECT count(*) FROM %I.slips '
                        'WHERE customer_id IS NULL AND COALESCE(status,''SAVED'') NOT IN (''VOID'',''SAVED''))',
                        s.nspname);
        n := n + 1;
    END LOOP;

    -- 規約外の名前の退避スキーマを黙って飛ばさない（golive-via-ssm.sh は ARCHIVE_SCHEMA を上書きできる）
    IF EXISTS (SELECT 1 FROM pg_namespace
                WHERE nspname LIKE 'archive%' AND nspname !~ '^archive_[0-9]{8}$') THEN
        RAISE WARNING 'archived baseline: 規約外の archive スキーマが在る（archive_YYYYMMDD 以外は基線に入らない）';
    END IF;

    IF n = 0 THEN
        -- 退避スキーマが 1 つも無いのに基線を持つ顧客が居る ＝ 退避データが消えた可能性。
        -- ここで 0 を書くと歴史の累計が黙って消える。書かずに止める。
        IF EXISTS (SELECT 1 FROM customers WHERE archived_transactions > 0) THEN
            RAISE EXCEPTION 'archived baseline: archive スキーマが 1 つも無いのに基線を持つ顧客が居る — 退避データが消えていないか確かめること。基線は書き換えない';
        END IF;
        RAISE NOTICE 'archived baseline: archive スキーマが無い（開発環境の正常系）。基線は 0 のまま';
        RETURN 0;
    END IF;

    -- 統合の鎖を辿って終点の顧客へ帰属させる。深さ 10 で打ち切る（環の保険。本番の実測は 1）
    EXECUTE format($q$
        WITH RECURSIVE chain(src, dst, depth) AS (
            SELECT id, COALESCE(merged_into_customer_id, id), 0 FROM customers
            UNION ALL
            SELECT ch.src, COALESCE(c.merged_into_customer_id, c.id), ch.depth + 1
              FROM chain ch JOIN customers c ON c.id = ch.dst
             WHERE c.merged_into_customer_id IS NOT NULL AND ch.depth < 10
        ),
        resolved AS (
            SELECT DISTINCT ON (src) src, dst FROM chain ORDER BY src, depth DESC
        ),
        src AS (%s),
        agg AS (
            SELECT r.dst                                AS customer_id,
                   COUNT(*)                             AS cnt,
                   COALESCE(SUM(src.total_amount), 0)   AS amt,
                   COALESCE(SUM(src.total_net_weight), 0) AS wt,
                   MIN(src.transaction_date)            AS first_tx,
                   MAX(src.transaction_date)            AS last_tx
              FROM src JOIN resolved r ON r.src = src.customer_id
             GROUP BY r.dst
        ),
        target AS (
            SELECT c2.id, a2.cnt, a2.amt, a2.wt, a2.first_tx, a2.last_tx
              FROM customers c2 LEFT JOIN agg a2 ON a2.customer_id = c2.id
        )
        UPDATE customers c SET
            archived_transactions         = COALESCE(t.cnt, 0),
            archived_amount               = COALESCE(t.amt, 0),
            archived_net_weight           = COALESCE(t.wt, 0),
            archived_first_transaction_at = t.first_tx,
            archived_last_transaction_at  = t.last_tx
          FROM target t
         WHERE c.id = t.id
           AND (c.archived_transactions         IS DISTINCT FROM COALESCE(t.cnt, 0)
             OR c.archived_amount               IS DISTINCT FROM COALESCE(t.amt, 0)
             OR c.archived_net_weight           IS DISTINCT FROM COALESCE(t.wt, 0)
             OR c.archived_first_transaction_at IS DISTINCT FROM t.first_tx
             OR c.archived_last_transaction_at  IS DISTINCT FROM t.last_tx)
    $q$, parts);
    GET DIAGNOSTICS updated = ROW_COUNT;

    -- 誰の基線にも入らなかった成立伝票を黙って捨てない（件数を残す）
    EXECUTE format('SELECT count(*) FROM (%s) x WHERE NOT EXISTS (SELECT 1 FROM customers c WHERE c.id = x.customer_id)', parts)
       INTO orphans;
    EXECUTE 'SELECT ' || nullparts INTO nulls;
    RAISE NOTICE 'archived baseline: % スキーマから再計算・% 顧客を更新。顧客の居ない成立伝票 % 件・customer_id NULL % 件は算入せず',
        n, updated, orphans, nulls;
    RETURN updated;
END
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION recompute_customer_archived_baseline() IS
    'archive_YYYYMMDD.slips から customers.archived_* を絶対値で再計算する（幂等）。V79 / reset-for-golive.sh / CustomerMergeService が呼ぶ。退避スキーマが 1 つも無いのに基線を持つ顧客が居れば例外で止まる';

-- §3 いま在る退避分を基線へ
SELECT recompute_customer_archived_baseline();

-- §4 total_* を「public の集計 + 基線」へ抬げる。
-- 形は CustomerMapper の syncAllTransactionStats + resetCustomersWithoutSettledSlipsToBaseline の対と
-- 同じ（意図的に）。内部結合が届かない「public に成立伝票が無い顧客」を 2 文目が拾う。
-- 2026-09-01 の後に来た 277 人は 1 文目、退避後まだ来ていない約 7,200 人は 2 文目。
UPDATE customers c SET
    total_transactions  = c.archived_transactions + COALESCE(s.cnt, 0),
    total_amount        = c.archived_amount       + COALESCE(s.amt, 0),
    last_transaction_at = GREATEST(s.last_tx, c.archived_last_transaction_at)
  FROM (SELECT customer_id, COUNT(*) AS cnt, SUM(total_amount) AS amt, MAX(transaction_date) AS last_tx
          FROM slips
         WHERE COALESCE(status,'SAVED') NOT IN ('VOID','SAVED')
         GROUP BY customer_id) s
 WHERE c.id = s.customer_id
   AND (c.total_transactions  IS DISTINCT FROM c.archived_transactions + COALESCE(s.cnt, 0)
     OR c.total_amount        IS DISTINCT FROM c.archived_amount       + COALESCE(s.amt, 0)
     OR c.last_transaction_at IS DISTINCT FROM GREATEST(s.last_tx, c.archived_last_transaction_at));

UPDATE customers c SET
    total_transactions  = c.archived_transactions,
    total_amount        = c.archived_amount,
    last_transaction_at = c.archived_last_transaction_at
 WHERE NOT EXISTS (SELECT 1 FROM slips s
                    WHERE s.customer_id = c.id
                      AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED'))
   AND (c.total_transactions  IS DISTINCT FROM c.archived_transactions
     OR c.total_amount        IS DISTINCT FROM c.archived_amount
     OR c.last_transaction_at IS DISTINCT FROM c.archived_last_transaction_at);
