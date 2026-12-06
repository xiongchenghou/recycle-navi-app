-- V212（〔仮番〕・規則 A で合流時に確定。main に V210 payment_allocation_fee、V211 google_review_ask が先に入ったので 210→211→212）: 店舗アプリ（店舗端の統一代理）の第 1 期。
--
-- 【大王 2026-11-11 の裁定（設計草稿 v1・「按推荐走」「按你推荐的来」）】
--   打印/扫描・来場カメラ・監視カメラ・秤の 4 つの代理を 1 つの Windows の「店舗アプリ」へまとめる。
--   重装・換機は「ダウンロード → 6 桁 → 自動で元の設定に戻る」。配対は固定端末の登録（V166）をそのまま使う。
--   ① 相機の暗証番号はサーバーで暗号化して持ち、重装で自動で戻す（画面には「設定済み」だけ・値は出さない）
--   ③ 店舗アプリは Windows だけ。樹莓派の秤は今のまま（SCALE_AGENT_KEY）
--   裁定 34「正式の後端へつなぐ代理は 1 台だけ」は変えない —— これからは人の記憶ではなくサーバーが止める（租約）。
--
-- 【第 1 期は通路を作るだけ】既存 4 代理と 4 本の共有鍵（SCANNER/YARD/CAMERA/SCALE_AGENT_KEY）には一切触れない。
-- この表を読む代理はまだ 1 台も無いので、営業には影響しない。
--
-- 【モジュールの一覧は DB に書かない】PRINT_SCAN / YARD / CAMERA / SCALE はコード（StoreAgentModule）が持つ。
-- 新しい代理を足すたびに CHECK を作り直す移行が要らないように（大王 11-12「将来新的代理怎么办」）。
--
-- 【時刻列に DEFAULT を置かない】RDS の now() は UTC。アプリが JST を明示的に書く（V166 と同じ）。

-- ① 固定端末の登録簿に用途 STORE を足す
ALTER TABLE registered_terminals DROP CONSTRAINT ck_registered_terminal_purpose;
ALTER TABLE registered_terminals ADD CONSTRAINT ck_registered_terminal_purpose
    CHECK (purpose IN ('OCR', 'FIELD', 'STORE'));

ALTER TABLE terminal_enroll_codes DROP CONSTRAINT ck_enroll_code_purpose;
ALTER TABLE terminal_enroll_codes ADD CONSTRAINT ck_enroll_code_purpose
    CHECK (purpose IN ('OCR', 'FIELD', 'STORE'));
-- 店舗アプリには「今日だけ」が無い（常駐する PC なので、登録か鍵の作り直しだけ）
ALTER TABLE terminal_enroll_codes ADD CONSTRAINT ck_enroll_code_store_no_today
    CHECK (purpose <> 'STORE' OR kind <> 'TODAY');

-- ② 1 台ごとの設定と最後の様子
CREATE TABLE store_agent_settings (
    terminal_id        UUID         PRIMARY KEY REFERENCES registered_terminals (id),
    -- 多店舗の予約（商業化の租戸分離は別の計画）。いまは常に NULL
    store_id           BIGINT,
    -- {"PRINT_SCAN": {"enabled": true, "settings": {"printerName": "…"}}, …}。暗証番号は入れない（③）
    modules            JSONB        NOT NULL,
    -- 設定を変えるたびに 1 増える。代理は心跳の応答でこれを見て、変わっていたら設定を取り直す
    config_revision    BIGINT       NOT NULL,
    agent_version      VARCHAR(64),
    -- 代理が心跳で報告した各モジュールの様子（{"PRINT_SCAN": {"state": "RUNNING", "message": "…"}}）
    module_status      JSONB,
    last_heartbeat_at  TIMESTAMP,
    updated_at         TIMESTAMP    NOT NULL,
    updated_by         VARCHAR(64)  NOT NULL,
    CONSTRAINT ck_store_agent_config_revision CHECK (config_revision >= 1)
);

COMMENT ON TABLE store_agent_settings IS
    '店舗アプリ 1 台ごとの設定（どのモジュールを動かすか・印刷機の名前等）。暗証番号は store_agent_secrets（大王 2026-11-11）';

-- ③ 暗証番号（相機の RTSP 等）。AES-GCM で暗号化した物だけ。鍵は環境変数 STORE_AGENT_SECRET_KEY（DB には無い）
CREATE TABLE store_agent_secrets (
    terminal_id    UUID         NOT NULL REFERENCES registered_terminals (id),
    module         VARCHAR(32)  NOT NULL,
    name           VARCHAR(32)  NOT NULL,
    -- "v1:" + base64(iv 12 byte || 暗号文 || tag)。AAD に 端末・モジュール・名前 を入れるので行を跨いで使い回せない
    ciphertext     TEXT         NOT NULL,
    updated_at     TIMESTAMP    NOT NULL,
    updated_by     VARCHAR(64)  NOT NULL,
    -- その端末が最後に取り出した時刻（誰が見たかの控え。画面の人は値を見られない）
    last_read_at   TIMESTAMP,
    PRIMARY KEY (terminal_id, module, name)
);

COMMENT ON TABLE store_agent_secrets IS
    '店舗アプリの暗証番号（暗号文だけ）。画面・管理 API は値を返さない。取り出せるのはその端末の鍵だけ（大王 2026-11-11 裁定①）';

-- ④ 「このモジュールはいまどの PC が動かしているか」（裁定 34 をサーバーが止める）。期限が切れれば次の PC が取れる
CREATE TABLE store_agent_module_leases (
    module        VARCHAR(32)  PRIMARY KEY,
    terminal_id   UUID         NOT NULL REFERENCES registered_terminals (id),
    acquired_at   TIMESTAMP    NOT NULL,
    expires_at    TIMESTAMP    NOT NULL,
    CONSTRAINT ck_store_agent_lease_window CHECK (expires_at > acquired_at)
);

COMMENT ON TABLE store_agent_module_leases IS
    '店舗アプリのモジュールごとの租約（同じモジュールを同時に動かすのは 1 台だけ・裁定 34）。消えても次の心跳で取り直す';
