-- V93: カウンターの受付セッション（PC ⇄ iPad の「机の上の紙きれ」）。
--
-- 【この機能が解こうとしている問題】
-- 客はカウンターに立っているのに、操作員の PC は離れている。
-- 客に見せたいもの（あなたのお名前とご住所はこれで合っていますか）と
-- 操作員が打つもの（品目・重量）は<b>同じ瞬間に別の画面</b>で進む。
-- いまは「客の側に画面が無い」ので、操作員が口で読み上げて確かめている。
--
-- 【2 台は直接つながらない】
-- PC も iPad も、サーバーのこの 1 行を読み書きするだけ。
-- 机の上に紙きれが 1 枚あって、二人が交代で見る —— それだけの仕掛けにする。
-- 端末どうしの対にも、同じ Wi-Fi にいることにも依存しない
--   （裁定 33: 局所網直結は getUserMedia の安全上下文を壊すので採らない）。
--
-- 【長ポーリングの先例をそのまま写す】
-- iPad が「自分の仕事はあるか」と訊き、サーバーは<b>すぐ答えず最大 25 秒抱える</b>。
-- その間に PC がボタンを押せばその場で返す。V74 の ScannerAgentController.poll と
-- CustomerIdScanJobService（DeferredResult + waiter + REQUIRES_NEW）が手本で、
-- 事務所の複合機代理が同じ形で本番稼働している。WebSocket は入れない。
--
-- 【表を 2 群に分けた理由 — リセットで消える側と残る側】
-- counter_devices は「どの iPad を信用するか」の登録簿で、消えると全端末が
-- その場で使えなくなり再登録が要る → KEEP。
-- counter_sessions は「いまカウンターで起きている 1 回の接客」で、
-- その日が終われば意味を失う → 消える側。
-- ⚠️ 消える側 → 残る側 の参照（device_id）は安全（子を TRUNCATE するだけ）。
--    逆向き（KEEP が ephemeral を参照）を作ってはいけない —— V74 scan_job_id・
--    V80 source_event_key と同じ規律で、reset-for-golive.sh の向き検査が止める。
--
-- 【created_at に DB DEFAULT を置かない】
-- RDS の now() は UTC で 9 時間ずれる（CLAUDE.md「時刻列に UTC と JST が同居」）。
-- アプリが JST の LocalDateTime を明示的に書く。
--
-- 【customer_id / slip_id / intake_id に外部キーを張らない】
-- 受付は「まだ誰か分からない」状態で先に始まる（V77 の預かりと同じ）。
-- 顧客が後から決まる・決まらないまま終わる・統合で消える、のどれも起こる。
-- 逆向きの整合は status の CHECK と業務側で担保する。

-- ============================================================
-- 第 1 群: 残る側（KEEP）— どの端末を信用するか
-- ============================================================

-- 1) 登録済みの iPad。
-- 🔴 **操作員の JWT を iPad に持たせない。** 無人でカウンターに置かれ、誰でも触れる。
-- 操作員トークンを持たせることは、顧客名簿をカウンターに置きっぱなしにすることと同じ。
-- この行が持つのは「この 1 回の接客」だけを触れる設備資格で、顧客を引く能力も
-- 一覧する能力も持たない（通路の白名単は JwtAuthFilter 側・完全一致だけ）。
--
-- 【code の持ち方は V45 の教訓をそのまま写す】
-- pepper だけだと DB ダンプ 1 枚で全行が同じ土俵に乗る。
--   code_salt   … 行ごとの塩（この行だけの土俵）
--   code_hash   … 実際に照合する値 hash(code + salt + pepper)
--   code_lookup … 引くための値 hash(code + pepper)。索引はこちらに張る
-- 塩が行ごとなので、照合には先に行を引く必要がある → lookup 列を分けてある。
CREATE TABLE counter_devices (
    id            UUID PRIMARY KEY,
    device_name   VARCHAR(64)  NOT NULL,
    kind          VARCHAR(16)  NOT NULL DEFAULT 'PRIMARY',
    code_salt     CHAR(32)     NOT NULL,
    code_hash     CHAR(64)     NOT NULL,
    code_lookup   CHAR(64)     NOT NULL,
    status        VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE',
    issued_at     TIMESTAMP    NOT NULL,
    issued_by     VARCHAR(64)  NOT NULL,
    expires_at    TIMESTAMP,
    last_seen_at  TIMESTAMP,
    agent_note    VARCHAR(200),
    revoked_at    TIMESTAMP,
    revoked_by    VARCHAR(64),
    CONSTRAINT ck_counter_device_kind
        CHECK (kind IN ('PRIMARY', 'SPARE', 'DAY_PASS')),
    CONSTRAINT ck_counter_device_status
        CHECK (status IN ('ACTIVE', 'REVOKED')),
    -- 取り消しの 2 列は必ず対で入る（片方だけ入ると「誰が取り消したか」が永久に不明）
    CONSTRAINT ck_counter_device_revoke_pair
        CHECK ((revoked_at IS NULL AND revoked_by IS NULL)
            OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)),
    -- REVOKED を名乗るなら取り消し時刻が要る（画面が「無効」と言う根拠）
    CONSTRAINT ck_counter_device_revoked_needs_time
        CHECK (status <> 'REVOKED' OR revoked_at IS NOT NULL),
    -- 当日限りの合鍵は期限を必ず持つ（67-1②: 予備機が手元に無いとき PC から出す QR）
    CONSTRAINT ck_counter_device_day_pass_expires
        CHECK (kind <> 'DAY_PASS' OR expires_at IS NOT NULL)
);
CREATE UNIQUE INDEX uk_counter_device_lookup ON counter_devices (code_lookup);
CREATE INDEX idx_counter_device_active ON counter_devices (status) WHERE status = 'ACTIVE';

COMMENT ON TABLE  counter_devices IS
    'カウンターの受付端末（iPad）の登録簿。ADMIN が発行し、1 台ずつ無効化できる（裁定 63-4 / 67-1）';
COMMENT ON COLUMN counter_devices.kind IS
    'PRIMARY=常用機 / SPARE=予備機（常時充電・主機と同じ長期資格）/ DAY_PASS=当日限りの合鍵（PC から QR を出す・翌日失効）';
COMMENT ON COLUMN counter_devices.code_salt IS
    '行ごとの塩。pepper だけだと DB ダンプ 1 枚で全行が同じ土俵になる（V45 P2-1 と同じ教訓）';
COMMENT ON COLUMN counter_devices.code_lookup IS
    '引くための値 hash(code + pepper)。塩が行ごとなので、照合の前にまずこの列で行を引く';
COMMENT ON COLUMN counter_devices.expires_at IS
    'NULL=長期資格（PRIMARY / SPARE）。DAY_PASS だけ必ず入る';
COMMENT ON COLUMN counter_devices.last_seen_at IS
    '最後に poll が届いた時刻。受付条のオフライン表示はこれを見る（裁定 22-3: オフラインは Slack へ流さない）';

-- ============================================================
-- 第 2 群: 消える側（ephemeral）— いま起きている 1 回の接客
-- ============================================================

-- 2) 受付セッション ＝ 机の上の「紙きれ」。
-- PC が書き、iPad が読む。iPad が書き、PC が読む。それだけ。
--
-- 🔴 **SUSPENDED と CANCELLED は別の値にする（裁定 62-5a）。**
-- 一時中断 = 客が車のナンバーを見に出た。内容は<b>残す</b>、iPad は空けて次の客へ。
-- 取消     = やめた。内容は<b>捨てる</b>。
-- 1 つの値にまとめると、客が出て行った隙に入れた内容が黙って消える。
--
-- 🔴 **書きかけの内容は主档へ落とさない（C-10）。**
-- submitted_json は「客が送信したが、まだ操作員が受け取っていない」内容の置き場。
-- 取消・期限切れでこの行ごと消える ＝ 顧客主档に「書きかけ」は 1 行も残らない。
-- 同意（同意して送信）を押していない内容は、そもそもここにも入らない（裁定 67-2）。
CREATE TABLE counter_sessions (
    id                    UUID PRIMARY KEY,
    device_id             UUID         NOT NULL REFERENCES counter_devices (id),
    operator_id           BIGINT       NOT NULL,
    operator_name         VARCHAR(100) NOT NULL,
    pc_tab_key            VARCHAR(128),
    plate_no              VARCHAR(8),
    customer_id           BIGINT,
    slip_id               BIGINT,
    intake_id             UUID,
    step                  VARCHAR(20)  NOT NULL DEFAULT 'IDENTITY',
    status                VARCHAR(16)  NOT NULL DEFAULT 'PENDING',
    display_json          TEXT,
    submitted_json        TEXT,
    consent_version       VARCHAR(32),
    cancel_reason         VARCHAR(40),
    identity_confirmed_at TIMESTAMP,
    profile_confirmed_at  TIMESTAMP,
    details_confirmed_at  TIMESTAMP,
    signed_at             TIMESTAMP,
    submitted_at          TIMESTAMP,
    collected_at          TIMESTAMP,
    created_at            TIMESTAMP    NOT NULL,
    updated_at            TIMESTAMP    NOT NULL,
    expires_at            TIMESTAMP    NOT NULL,
    -- 便 3（明細確認・署名）で使う値まで先に許可しておく —— CHECK を後から
    -- 緩める便は「緩めた日にだけ」動作が変わるので、追いにくい事故になる。
    CONSTRAINT ck_counter_session_step
        CHECK (step IN ('IDENTITY', 'PROFILE', 'DETAILS', 'SIGNATURE', 'DONE')),
    CONSTRAINT ck_counter_session_status
        CHECK (status IN ('PENDING', 'IN_PROGRESS', 'SUSPENDED',
                          'COMPLETED', 'CANCELLED', 'EXPIRED')),
    -- 送信済みを名乗るなら中身と時刻が要る（「完了したのに何も入っていない」を作らせない）
    CONSTRAINT ck_counter_session_completed_needs_payload
        CHECK (status <> 'COMPLETED' OR (submitted_at IS NOT NULL AND submitted_json IS NOT NULL))
);

-- 🔴 iPad に同時に 2 単を出させない（裁定 62-5a「iPad 上永远只显示一单」）。
-- 並行接客は「一時中断して次の客、あとで PC から切り戻す」で回す。
-- 待機側は SUSPENDED なのでこの索引に当たらない＝何人でもぶら下げられる。
CREATE UNIQUE INDEX uk_counter_session_live_per_device
    ON counter_sessions (device_id)
    WHERE status IN ('PENDING', 'IN_PROGRESS');

-- 長ポーリングが毎回引く形（この端末に配る仕事はあるか）
CREATE INDEX idx_counter_session_device_status ON counter_sessions (device_id, status);
-- 期限切れの掃除が引く形
CREATE INDEX idx_counter_session_expiry ON counter_sessions (status, expires_at);
-- 受付条が「この伝票タブのセッション」を引く形
CREATE INDEX idx_counter_session_tab ON counter_sessions (pc_tab_key) WHERE pc_tab_key IS NOT NULL;

COMMENT ON TABLE  counter_sessions IS
    'カウンターの 1 回の接客。PC と iPad はこの行だけを介してやり取りする（端末どうしは直接つながらない）';
COMMENT ON COLUMN counter_sessions.status IS
    'PENDING=作った（iPad はまだ取っていない）/ IN_PROGRESS=iPad が表示中 / '
    'SUSPENDED=一時中断（内容は残す・iPad は空く）/ COMPLETED=客が送信した / '
    'CANCELLED=操作員が取消（内容は捨てる）/ EXPIRED=時間切れ。'
    '🔴 SUSPENDED と CANCELLED を 1 つにまとめないこと（裁定 62-5a）';
COMMENT ON COLUMN counter_sessions.pc_tab_key IS
    '発起した伝票タブ。受付条はそのタブにだけ出る（裁定 27-4: 他のタブでは出さず、小さな丸印だけ）';
COMMENT ON COLUMN counter_sessions.display_json IS
    'iPad へ出す内容。🔴 本次の証件から読んだ値だけを入れる —— 主档の既存の住所・電話・'
    '生年月日をここへ入れてはいけない（人違いのまま出すと、その場で他人の個人情報が漏れる）';
COMMENT ON COLUMN counter_sessions.submitted_json IS
    '客が送信した内容の一時置き場。操作員が受け取って主档へ書くまでここに居る。'
    '取消・期限切れでこの行ごと消える＝主档に「書きかけ」は残らない（C-10）';
COMMENT ON COLUMN counter_sessions.collected_at IS
    '操作員が PC で受け取った時刻。NULL のまま残っているものが「誰も受け取っていない申告」（裁定 41-2: 7 日で捨てる）';
COMMENT ON COLUMN counter_sessions.expires_at IS
    '既定 10 分（裁定 3-4・設定で変更可）。アプリが JST で明示的に書く';
