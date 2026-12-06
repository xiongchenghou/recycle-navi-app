-- 受付 OCR 端末の画面をそのまま PC へ映す（大王 2026-10-16「客が何を見て立ち止まっているのか分からない」）。
--
-- 端末は rrweb で DOM の変化を 1 秒ごとに束ね、gzip してここへ書く。PC の観覧窓は同じ行を読んで再生する。
-- 生中継（柜台操作員）と録画の回放（管理員のみ）が同じ行を読む。保存は 48 時間（大王裁定 2026-10-16・7 日から短縮）・過ぎた行は毎時消す。
--
-- 🔴 画面には証件の氏名・住所が映る。だから 48 時間で必ず消し、回放は ADMIN に限る。顧客主档へは何も書かない。
-- ⚠️ 受付（counter_sessions）・端末（counter_devices）へ外部キーを張らない（消える側どうし・端末は毎朝入れ替わる）。
-- ⚠️ received_at に DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
CREATE TABLE counter_screen_chunks (
    id                BIGSERIAL    PRIMARY KEY,
    device_id         UUID         NOT NULL,
    device_name       VARCHAR(100),
    -- 端末の頁を開くたびに振り直す。rrweb は頁ごとに全体スナップショットから始まる
    page_id           UUID         NOT NULL,
    seq               INTEGER      NOT NULL,
    -- この束に全体スナップショット（rrweb type 2）が入っているか。途中から観る人はここから再生する
    has_full_snapshot BOOLEAN      NOT NULL,
    first_ts          BIGINT       NOT NULL,
    last_ts           BIGINT       NOT NULL,
    -- 'gzip' | 'identity'（CompressionStream の無い古い Safari）
    encoding          VARCHAR(10)  NOT NULL CHECK (encoding IN ('gzip', 'identity')),
    payload           BYTEA        NOT NULL,
    -- 容量の上限に達した間の束（大王裁定: 100% でも生中継は続ける・録画は止める）。
    -- 使用量に数えず・回放に出さず・5 分で消す
    live_only         BOOLEAN      NOT NULL DEFAULT FALSE,
    received_at       TIMESTAMP    NOT NULL,
    CONSTRAINT uk_counter_screen_chunk_seq UNIQUE (page_id, seq)
);

CREATE INDEX idx_counter_screen_chunks_device ON counter_screen_chunks(device_id, id);
CREATE INDEX idx_counter_screen_chunks_received ON counter_screen_chunks(received_at);

-- 録画を回放した控え（誰が・どの頁の・どの範囲を・いつ）。証件の内容を見る行為なので、
-- 普通のログでは足りない（ログは回転・実例の入れ替えで消える）。**控えが書けなければ回放を返さない**
-- （Service が同じ取引の中で先に INSERT する）。録画が 48 時間で消えても、見た事実は残す。
-- ⚠️ viewed_at に DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
CREATE TABLE counter_screen_replay_audit (
    id                BIGSERIAL    PRIMARY KEY,
    page_id           UUID         NOT NULL,
    from_ts           BIGINT       NOT NULL,
    to_ts             BIGINT       NOT NULL,
    viewer_id         BIGINT       NOT NULL,
    viewer_login_code VARCHAR(50)  NOT NULL,
    viewer_name       VARCHAR(100),
    viewed_at         TIMESTAMP    NOT NULL
);

CREATE INDEX idx_counter_screen_replay_audit_viewed ON counter_screen_replay_audit(viewed_at);

-- 録画の開関と容量の予約（大王 2026-10-16「专门预留一个空间…达到上限的90%就提示」）。単一行。
-- enabled=false なら録画しない（束は live_only で受け生中継だけ続ける・大王裁定 2026-10-16「只停录像」）。
-- 使用量が quota_bytes に達したら録画を止める（生中継は live_only の束で続ける・営業は止めない・画面に「録画停止中」と出す）。
-- 90% で PC の操作員・管理者へ「過去の録画を削除して」と出す。消すのは管理者の一押し（last_purged_* に控える）。
-- ⚠️ updated_at / last_purged_at に DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
-- reset では残す（KEEP）：管理者が決めた設定なので。
CREATE TABLE counter_screen_settings (
    id                 SMALLINT     PRIMARY KEY CHECK (id = 1),
    enabled            BOOLEAN      NOT NULL,
    quota_bytes        BIGINT       NOT NULL CHECK (quota_bytes >= 104857600 AND quota_bytes <= 107374182400),
    updated_at         TIMESTAMP,
    updated_by         VARCHAR(50),
    last_purged_at     TIMESTAMP,
    last_purged_by     VARCHAR(50),
    last_purged_bytes  BIGINT
);

-- 既定 2GB: 本地実測で 1 台あたり操作中 約 2KB/秒・待機 約 1.6MB/時。1 台が 48 時間ずっと操作中でも 約 350MB、
-- 端末 2〜3 台でも 48 時間で 1GB に届かない見込み。余裕を見て 2GB（RDS の空きは配布前に実測すること）
-- 既定は録画しない（大王 2026-10-16: 上線は録画 OFF で出し、要るときに会社設定で ON にする）。OFF でも生中継は続く
INSERT INTO counter_screen_settings (id, enabled, quota_bytes) VALUES (1, FALSE, 2147483648);
