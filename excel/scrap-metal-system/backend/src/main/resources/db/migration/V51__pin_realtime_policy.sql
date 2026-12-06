-- V51: PIN を「実時間の関所」にする（大王裁定 2026-08-22 夜）。
--
-- 【なぜ V49 のやり方を捨てるのか】
-- V49 で入れた PIN は「一度通せば 24〜72 時間は聞かない」免除方式だった。
-- 大王の本意は<b>そうではなかった</b> ——「万一悪い人がこのパソコンを触っても、
-- いつでも見せない」。免除がある限り、免除中の端末は PIN が無いのと同じ。
-- そこで免除を全廃し、<b>受保護画面へ入るたびに毎回聞く</b>形へ変える。
--
-- 免除の残骸 operators.pin_grace_hours は<b>DROP しない</b>。今日入れたばかりで
-- 既定値しか入っておらず消しても得は無い一方、DROP は取り消せない。
-- コード側で読み書きを止め、休眠列として残す。

-- ============================================================
-- 1. PIN の有効期限（10 日で強制変更）
-- ============================================================
-- 大王「pin码10天要强制换一次」。期限の起点が要る。
-- ⚠️ TIMESTAMP（時区なし）。TIMESTAMPTZ にしてはいけない —— この表の既存の時刻列
-- （last_login_at / created_at）が全部 TIMESTAMP で、対応する実体の型が LocalDateTime だから。
-- TIMESTAMPTZ にすると PostgreSQL の JDBC が
-- 「Cannot convert the column of type TIMESTAMPTZ to requested type java.time.LocalDateTime」
-- で落ち、operators を読む<b>すべての API が 500 になる</b>（実際にブラウザ実測で踏んだ）。
-- 表ごとに口径が違う: operator_capabilities は TIMESTAMPTZ ↔ OffsetDateTime。
ALTER TABLE operators ADD COLUMN IF NOT EXISTS pin_set_at TIMESTAMP;

-- 既に PIN を持っている人（V49 の便で設定した分）は、この移行の時点を起点にする。
-- NULL のままだと「起点不明＝即期限切れ」になり、朝いちで全員が締め出される。
UPDATE operators
   SET pin_set_at = now()
 WHERE pin_hash IS NOT NULL AND pin_hash <> '' AND pin_set_at IS NULL;

-- ============================================================
-- 2. PIN 方針（全社で 1 行。ADMIN が画面から編集する）
-- ============================================================
-- 「どの画面を守るか」は<b>会社の方針</b>であって個人の好みではない。
-- 操作員ごとに持たせると、守られる側が自分で外せてしまい保護が成立しない。
CREATE TABLE IF NOT EXISTS pin_policy (
    id                 SMALLINT     PRIMARY KEY DEFAULT 1,
    -- 守る画面のパス。既定は V49 で大王が選んだ「金 + 顧客資料」の 10 本。
    protected_paths    TEXT[]       NOT NULL,
    -- 無操作でこの秒数が経ったら鍵を掛け直す（大王裁定の既定 = 3 分）。
    idle_lock_seconds  INTEGER      NOT NULL DEFAULT 180,
    -- PIN の寿命（日）。既定 = 10 日。
    pin_max_age_days   INTEGER      NOT NULL DEFAULT 10,
    updated_at         TIMESTAMP    NOT NULL DEFAULT now(),   -- 実体は LocalDateTime（上と同じ理由）
    updated_by         VARCHAR(100),
    CONSTRAINT ck_pin_policy_single_row CHECK (id = 1),
    CONSTRAINT ck_pin_policy_idle       CHECK (idle_lock_seconds BETWEEN 30 AND 3600),
    CONSTRAINT ck_pin_policy_age        CHECK (pin_max_age_days  BETWEEN 1 AND 365)
);

INSERT INTO pin_policy (id, protected_paths, idle_lock_seconds, pin_max_age_days)
VALUES (1, ARRAY[
    '/cash','/ledger','/petty-cash','/payables','/receivables',
    '/dashboard','/reports','/tax-reports','/sales-records','/customers'
], 180, 10)
ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- 3. PIN を他人に再設定させられる人（大王裁定: makoto だけ）
-- ============================================================
-- ⚠️ 鍵は login_code。operators.id は 9/01 のリセット（TRUNCATE ... RESTART
-- IDENTITY）で 1 から振り直されるので、id で授けると<b>別人に権限が移る</b>。
-- V44 の operator_capabilities が login_code を鍵にしているのは同じ理由。
--
-- 名前ではなく login_code で引く。login_code は DataInitializer の種でもあり
-- 本番でも実在を確認済み（2026-08-22 SSM 実測: id=3 makoto 四本松 誠 ADMIN）。
-- 居ない環境では 1 行も入らない（空振りするだけで移行は落ちない）。
--
-- ★ 9/01 のリセット後も、この付与は<b>意図して生き残る</b> ——
-- reset-for-golive.sh の KEEP に operator_capabilities が入っているため。
-- operators は TRUNCATE され makoto は DataInitializer が同じ login_code で作り直すので、
-- 新しい makoto がそのまま PIN_RESET を引き継ぐ。<b>これは事故ではなく設計</b>:
-- 消えると「リセット直後、誰も他人の PIN を再設定できない」状態で上線することになる。
INSERT INTO operator_capabilities (login_code, capability, note)
SELECT 'makoto', 'PIN_RESET', 'V51: 大王裁定 — 他人の PIN を再設定できるのは makoto だけ'
 WHERE EXISTS (SELECT 1 FROM operators WHERE login_code = 'makoto')
ON CONFLICT (login_code, capability) DO NOTHING;
