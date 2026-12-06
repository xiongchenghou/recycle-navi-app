-- V80: 来場車両の即時識別（作業位カード・待機エリア看板・車両の学習）。
--
-- 【この機能が解こうとしている問題】
-- 事務所からは車のナンバーが見えない。4 桁を打ってもらってから Excel へ入れると
-- 同じ番号に何人もぶら下がっていて（本番実測: 活きている顧客 9,254 人のうち 67% が
-- 撞号車号の側に居る）、結局「あなたはどなたですか」を毎回訊いている。
-- 一年の伝票 20,501 枚のうち 57% が撞号車号に落ち、そのうち 21% は
-- その番号の常連ではない客に開かれていた（＝並び順の先頭を信じると 5 回に 1 回外す）。
-- カメラで車の見た目を控え、次に来たときに「たぶんこの人」を出す。
--
-- 【表を 2 群に分けた理由 — リセットで消える側と残る側】
-- 事件・フレーム・待機スナップショット・目撃・軌跡は「その日の出来事」で、
-- 9/1 リセット（docs/RESET-TABLE-LIST.md）では消えてよい。
-- 一方 vehicles / vehicle_customer_links / vehicle_exemplars / customer_portraits は
-- 「この車はこの客」という学習の成果そのもので、消すと現場が半年かけて教えた内容が
-- 一晩で無くなる。だから KEEP 側に置く。
-- ⚠️ KEEP 側の表は KEEP 側しか参照してはならない（reset-for-golive.sh の向き検査）。
--   そのため vehicle_exemplars.source_event_key は VARCHAR(36) の値だけを持ち、
--   yard_vehicle_events への外部キーは張らない（V74 の scan_job_id と同じ判断）。
--
-- 【画像を主表に置かない】
-- V50 / V68 / V73 / V74 と同じ。CurrentActorService 経由の selectById は全列を運び、
-- SlipAuditService は writeValueAsString(entity) を書く。画像列が主表にあると
-- 監査 1 行ごとに base64 が丸ごと乗る。画像は独立表 + 専用端点。
-- ⚠️ 原図とサムネが同じ行に同居するので、この 4 表に SELECT * を書かない
--   （一覧はサムネ列だけを読む。V73 slip_photos と同じ規律で、守衛はコード側に置く）。
--
-- 【created_at に DB DEFAULT を置かない】
-- RDS の now() は UTC で 9 時間ずれる（CLAUDE.md「時刻列に UTC と JST が同居」）。
-- アプリが JST の LocalDateTime を明示的に書く。
--
-- 【customer_id / vehicle_id / slip_id に外部キーを張らない（events 側）】
-- 事件は「まだ誰か分からない」状態で先に生まれ、後から人が結びつける。
-- 参照先が消えても事件そのものは記録として成立してよい（顧客を統合・削除しても
-- 「その日 15:04 に白い軽トラが来た」は嘘にならない）。
-- 逆向きの整合は resolution の CHECK で担保する。

-- ============================================================
-- 第 1 群: 消える側（ephemeral）— その日の出来事
-- ============================================================

-- 1) 常駐エージェントの生存痕跡。
-- V14 vba_channel_heartbeat / V74 scanner_agent_heartbeat は「単一行 CHECK(id=1)」だったが、
-- こちらは agent_id を主キーにする —— 場内・門外・（D-2 の）窓口で最大 3 実例が
-- 同じ 1 台の PC から同時に打ってくる。単一行にすると互いの last_seen_at を
-- 上書きし合い、「どのカメラが落ちたか」が原理的に分からなくなる。
CREATE TABLE yard_agent_heartbeat (
    agent_id        VARCHAR(64) PRIMARY KEY,
    agent_version   VARCHAR(32),
    camera_id       VARCHAR(32),
    zone            VARCHAR(8),
    waiting_rect    VARCHAR(40),
    camera_status   VARCHAR(16),
    camera_model    VARCHAR(64),
    detail          VARCHAR(300),
    sharpness_ratio NUMERIC(4,2),
    last_seen_at    TIMESTAMP NOT NULL,
    last_event_at   TIMESTAMP,
    event_count     BIGINT NOT NULL DEFAULT 0,
    updated_at      TIMESTAMP NOT NULL,
    CONSTRAINT ck_yard_agent_heartbeat_zone
        CHECK (zone IS NULL OR zone IN ('WORK', 'GATE', 'COUNTER')),
    CONSTRAINT ck_yard_agent_heartbeat_status
        CHECK (camera_status IS NULL OR camera_status IN ('READY', 'ERROR', 'OFFLINE'))
);
COMMENT ON TABLE  yard_agent_heartbeat IS
    '来場カメラ常駐エージェントの生存痕跡（agent 単位・上書き）。60 秒以内の到達が無ければ画面はオフライン表示';
COMMENT ON COLUMN yard_agent_heartbeat.zone IS
    'WORK=作業位（秤台・卸し場） / GATE=門外の車列 / COUNTER=窓口（顔認証の便で使う。CHECK を後から緩めずに済むよう先に許可値へ入れてある）';
COMMENT ON COLUMN yard_agent_heartbeat.sharpness_ratio IS
    'レンズの汚れ検知。設置日の空場シャープネスに対する比。0.5 未満で画面に「レンズを拭いてください」';

-- 2) 作業位の事件（＝この 1 台が今そこに居る）。
CREATE TABLE yard_vehicle_events (
    id                     BIGSERIAL PRIMARY KEY,
    event_key              VARCHAR(36) NOT NULL,
    -- ⚠️ ここと track_key / snapshot_key / source_event_key は **CHAR ではなく VARCHAR**。
    --    CHAR(n) は短い値を空白で埋めて返すので、36 文字ちょうどの UUID 以外が 1 度でも
    --    入ると、Java 側で読み返した文字列が送った文字列と一致しなくなる。
    --    track_key は sightings ↔ tracks の突き合わせに使い、Map の鍵にもなるので、
    --    埋められた空白は「なぜか毎回 NEW 扱いになる」という静かな壊れ方をする。
    --    SQL の比較は末尾空白を無視するので **DB の中では正しく見え、外に出た瞬間に壊れる**。
    --    sha256 だけが CHAR(64)（16 進で常に厳密に 64 文字。V73/V74 と同じ作法）。
    source                 VARCHAR(16) NOT NULL,
    agent_id               VARCHAR(64),
    camera_id              VARCHAR(32),
    zone                   VARCHAR(8),
    captured_at            TIMESTAMP,
    received_at            TIMESTAMP NOT NULL,
    low_light              BOOLEAN NOT NULL DEFAULT FALSE,
    motion_json            TEXT,
    roi_rect               VARCHAR(40),
    duplicate_of           BIGINT,
    visit_group_id         BIGINT,
    -- 読み取り（Claude が画像から拾った見た目。人物は 1 項目も持たない）
    read_status            VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    observation_json       TEXT,
    plate_no_guess         VARCHAR(4),
    plate_region_guess     VARCHAR(10),
    plate_class_guess      VARCHAR(4),
    plate_kana_guess       VARCHAR(2),
    plate_visibility       VARCHAR(8),
    vehicle_type           VARCHAR(30),
    body_type              VARCHAR(30),
    vehicle_color          VARCHAR(30),
    cab_text               VARCHAR(200),
    image_quality          VARCHAR(16),
    read_error             VARCHAR(300),
    read_at                TIMESTAMP,
    read_model             VARCHAR(64),
    -- 決着（誰だったか）
    resolution             VARCHAR(20) NOT NULL DEFAULT 'OPEN',
    resolution_source      VARCHAR(16),
    customer_id            BIGINT,
    vehicle_id             BIGINT,
    slip_id                BIGINT,
    candidate_json         TEXT,
    resolved_by_name       VARCHAR(100),
    resolved_at            TIMESTAMP,
    -- 待機エリアからの引き継ぎ（軟らかい手掛かり。判定には使わず並び順だけ動かす）
    track_key              VARCHAR(36),
    handover_kind          VARCHAR(12),
    handover_score         NUMERIC(4,2),
    handover_state         VARCHAR(12),
    created_by_operator_id BIGINT,
    created_by_login_code  VARCHAR(100),
    created_by_name        VARCHAR(100),
    created_at             TIMESTAMP NOT NULL,
    CONSTRAINT uk_yard_vehicle_events_key UNIQUE (event_key),
    CONSTRAINT ck_yard_vehicle_events_source
        CHECK (source IN ('AGENT', 'MANUAL')),
    CONSTRAINT ck_yard_vehicle_events_zone
        CHECK (zone IS NULL OR zone IN ('WORK', 'GATE')),
    CONSTRAINT ck_yard_vehicle_events_read_status
        CHECK (read_status IN ('PENDING', 'DONE', 'FAILED', 'SKIPPED')),
    CONSTRAINT ck_yard_vehicle_events_resolution
        CHECK (resolution IN ('OPEN', 'CONFIRMED_PENDING', 'LEARNED', 'AUTO', 'IGNORED', 'SUPERSEDED')),
    CONSTRAINT ck_yard_vehicle_events_resolution_source
        CHECK (resolution_source IS NULL OR resolution_source IN
               ('MANUAL', 'PLATE_MATCH', 'SLIP_WEB', 'SLIP_VBA', 'EXEMPLAR_IGNORE')),
    -- まだ誰か決まっていない事件が顧客を指していてはいけない（画面が「決まった」と読む）
    CONSTRAINT ck_yard_vehicle_events_open_has_no_customer
        CHECK (resolution <> 'OPEN' OR customer_id IS NULL),
    -- 逆に、決まった事件が誰も指していないのも成立しない
    CONSTRAINT ck_yard_vehicle_events_decided_has_customer
        CHECK (resolution NOT IN ('CONFIRMED_PENDING', 'LEARNED', 'AUTO') OR customer_id IS NOT NULL),
    CONSTRAINT ck_yard_vehicle_events_handover_kind
        CHECK (handover_kind IS NULL OR handover_kind IN ('SINGLE_DEPART', 'ATTR_MATCH')),
    CONSTRAINT ck_yard_vehicle_events_handover_state
        CHECK (handover_state IS NULL OR handover_state IN ('PROVISIONAL', 'CONFIRMED', 'REVOKED'))
);
COMMENT ON TABLE  yard_vehicle_events IS
    '作業位（秤台・卸し場）に車が入った 1 回ぶん。読み取り結果と、誰だったかの決着を持つ';
COMMENT ON COLUMN yard_vehicle_events.event_key IS
    'エージェントが採る冪等キー。弱い電波で再送しても 2 件目を作らない（V21 slips.client_request_key と同じ役目）';
COMMENT ON COLUMN yard_vehicle_events.plate_no_guess IS
    '画像から読めた一連番号（4 桁）。読めなければ NULL。伝票との自動突合はこの列だけを根拠にする';
COMMENT ON COLUMN yard_vehicle_events.customer_id IS
    '決着した顧客。外部キーは張らない — 統合・削除されても「その時刻に車が来た」記録自体は成立する';
COMMENT ON COLUMN yard_vehicle_events.track_key IS
    '待機エリアのどの車から移ってきたか。候補の並び順を +0.5 動かすだけで、三態判定と学習には使わない';

CREATE INDEX idx_yard_vehicle_events_received  ON yard_vehicle_events (received_at DESC);
CREATE INDEX idx_yard_vehicle_events_open      ON yard_vehicle_events (received_at) WHERE resolution = 'OPEN';
CREATE INDEX idx_yard_vehicle_events_pending   ON yard_vehicle_events (id) WHERE read_status = 'PENDING';
CREATE INDEX idx_yard_vehicle_events_customer  ON yard_vehicle_events (customer_id) WHERE customer_id IS NOT NULL;
-- 伝票が保存された瞬間に「同じ 4 桁の未決着事件」を引く経路（AttributionRule の主クエリ）
CREATE INDEX idx_yard_vehicle_events_plate_open ON yard_vehicle_events (plate_no_guess, received_at)
    WHERE resolution IN ('OPEN', 'CONFIRMED_PENDING');

-- 3) 事件のフレーム（原図とサムネ）。
CREATE TABLE yard_vehicle_event_frames (
    id              BIGSERIAL PRIMARY KEY,
    event_id        BIGINT NOT NULL REFERENCES yard_vehicle_events(id) ON DELETE CASCADE,
    position        SMALLINT NOT NULL,
    mime            VARCHAR(32) NOT NULL,
    byte_size       INTEGER NOT NULL,
    sha256          CHAR(64) NOT NULL,
    image_bytes     BYTEA NOT NULL,
    thumb_mime      VARCHAR(32) NOT NULL,
    thumb_byte_size INTEGER NOT NULL,
    thumb_bytes     BYTEA NOT NULL,
    width           INTEGER,
    height          INTEGER,
    sharpness       NUMERIC(8,2),
    created_at      TIMESTAMP NOT NULL,
    CONSTRAINT uk_yard_vehicle_event_frames_position UNIQUE (event_id, position),
    CONSTRAINT ck_yard_vehicle_event_frames_position CHECK (position BETWEEN 1 AND 3),
    CONSTRAINT ck_yard_vehicle_event_frames_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_yard_vehicle_event_frames_thumb_mime CHECK (thumb_mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_yard_vehicle_event_frames_size CHECK (byte_size BETWEEN 1 AND 1048576),
    CONSTRAINT ck_yard_vehicle_event_frames_thumb_size CHECK (thumb_byte_size BETWEEN 1 AND 24576)
);
COMMENT ON TABLE yard_vehicle_event_frames IS
    '作業位フレームの実体。原図 1MB / サムネ 24KB 上限は V73 slip_photos と同値。⚠️ この表に SELECT * を書かない';

-- 4) 待機エリアの広角スナップショット（＝画面の点呼に使う 1 枚）。
CREATE TABLE yard_waiting_snapshots (
    id              BIGSERIAL PRIMARY KEY,
    snapshot_key    VARCHAR(36) NOT NULL,
    agent_id        VARCHAR(64),
    camera_id       VARCHAR(32),
    zone            VARCHAR(8) NOT NULL,
    captured_at     TIMESTAMP,
    received_at     TIMESTAMP NOT NULL,
    trigger_kind    VARCHAR(10) NOT NULL,
    waiting_rect    VARCHAR(40),
    changed_blocks  SMALLINT,
    motion_blur     BOOLEAN NOT NULL DEFAULT FALSE,
    read_status     VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    read_error      VARCHAR(300),
    read_at         TIMESTAMP,
    read_model      VARCHAR(64),
    sighting_count  SMALLINT,
    mime            VARCHAR(32) NOT NULL,
    byte_size       INTEGER NOT NULL,
    sha256          CHAR(64) NOT NULL,
    image_bytes     BYTEA NOT NULL,
    thumb_mime      VARCHAR(32) NOT NULL,
    thumb_byte_size INTEGER NOT NULL,
    thumb_bytes     BYTEA NOT NULL,
    width           INTEGER,
    height          INTEGER,
    created_at      TIMESTAMP NOT NULL,
    CONSTRAINT uk_yard_waiting_snapshots_key UNIQUE (snapshot_key),
    CONSTRAINT ck_yard_waiting_snapshots_zone CHECK (zone IN ('WAITING', 'GATE')),
    CONSTRAINT ck_yard_waiting_snapshots_trigger
        CHECK (trigger_kind IN ('ENTER', 'CHANGE', 'ROLLCALL', 'MANUAL')),
    CONSTRAINT ck_yard_waiting_snapshots_read_status
        CHECK (read_status IN ('PENDING', 'DONE', 'FAILED', 'SKIPPED')),
    CONSTRAINT ck_yard_waiting_snapshots_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_yard_waiting_snapshots_thumb_mime CHECK (thumb_mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_yard_waiting_snapshots_size CHECK (byte_size BETWEEN 1 AND 1048576),
    CONSTRAINT ck_yard_waiting_snapshots_thumb_size CHECK (thumb_byte_size BETWEEN 1 AND 24576)
);
COMMENT ON TABLE  yard_waiting_snapshots IS
    '待機エリア（門外を含む）の広角 1 枚。ここに写る全部の車を 1 回のモデル呼び出しで点呼する。⚠️ SELECT * を書かない';
COMMENT ON COLUMN yard_waiting_snapshots.trigger_kind IS
    'ENTER/CHANGE=ブロック差分で撮った / ROLLCALL=定期点呼（既定 OFF） / MANUAL=画面から';
COMMENT ON COLUMN yard_waiting_snapshots.changed_blocks IS
    '16x9 ブロックのうち何個が変わって撮ったか。60% を超えるものは日照変化として撮らない（撮っていれば診断用）';

CREATE INDEX idx_yard_waiting_snapshots_camera  ON yard_waiting_snapshots (camera_id, received_at DESC);
CREATE INDEX idx_yard_waiting_snapshots_pending ON yard_waiting_snapshots (id) WHERE read_status = 'PENDING';

-- 5) 1 枚のスナップショットに写っていた車 1 台ぶん（画像は持たない）。
CREATE TABLE yard_vehicle_sightings (
    id               BIGSERIAL PRIMARY KEY,
    snapshot_id      BIGINT NOT NULL REFERENCES yard_waiting_snapshots(id) ON DELETE CASCADE,
    seq              SMALLINT NOT NULL,
    bbox_x           NUMERIC(5,4),
    bbox_y           NUMERIC(5,4),
    bbox_w           NUMERIC(5,4),
    bbox_h           NUMERIC(5,4),
    in_work_roi      BOOLEAN NOT NULL DEFAULT FALSE,
    vehicle_type     VARCHAR(30),
    body_type        VARCHAR(30),
    vehicle_color    VARCHAR(30),
    cab_text         VARCHAR(200),
    plate_no_guess   VARCHAR(4),
    plate_visibility VARCHAR(8),
    distinct_marks   VARCHAR(200),
    track_key        VARCHAR(36),
    assoc_kind       VARCHAR(6),
    assoc_score      NUMERIC(4,2),
    created_at       TIMESTAMP NOT NULL,
    CONSTRAINT uk_yard_vehicle_sightings_seq UNIQUE (snapshot_id, seq),
    -- 1 枚から拾うのは最大 8 台。これ以上は画面にも並ばないし、モデルの出力も当てにならない
    CONSTRAINT ck_yard_vehicle_sightings_seq CHECK (seq BETWEEN 1 AND 8),
    CONSTRAINT ck_yard_vehicle_sightings_assoc
        CHECK (assoc_kind IS NULL OR assoc_kind IN ('IOU', 'ATTR', 'NEW'))
);
COMMENT ON COLUMN yard_vehicle_sightings.bbox_x IS
    '0〜1 に正規化した枠。画面の番号札を重ねるためだけに使う（サーバ側では前後 2 枚の対応付けにしか使わない）';
CREATE INDEX idx_yard_vehicle_sightings_track ON yard_vehicle_sightings (track_key);

-- 6) 待機エリアに「今 居る」車の連なり。点呼と点呼の間をつなぐ軟らかい鍵。
-- ⚠️ これは多目標追跡ではない。1 枚ごとの点呼が主で、この表は画面の連続性
--   （番号札が飛ばない・何分待っているか）と候補の持ち回りのためだけに在る。
--   取り違えても伝票の帰属と学習には 1 ミリも影響しない設計にしてある。
CREATE TABLE yard_vehicle_tracks (
    track_key        VARCHAR(36) PRIMARY KEY,
    agent_id         VARCHAR(64),
    camera_id        VARCHAR(32),
    zone             VARCHAR(8) NOT NULL,
    status           VARCHAR(12) NOT NULL DEFAULT 'PRESENT',
    display_no       SMALLINT,
    first_seen_at    TIMESTAMP NOT NULL,
    last_seen_at     TIMESTAMP NOT NULL,
    gone_at          TIMESTAMP,
    last_snapshot_id BIGINT,
    last_seq         SMALLINT,
    last_bbox_json   TEXT,
    signature_json   TEXT,
    candidate_json   TEXT,
    candidate_state  VARCHAR(12) NOT NULL DEFAULT 'NONE',
    sighting_count   SMALLINT NOT NULL DEFAULT 1,
    work_event_id    BIGINT,
    created_at       TIMESTAMP NOT NULL,
    updated_at       TIMESTAMP NOT NULL,
    CONSTRAINT ck_yard_vehicle_tracks_zone CHECK (zone IN ('WAITING', 'GATE')),
    CONSTRAINT ck_yard_vehicle_tracks_status
        CHECK (status IN ('PRESENT', 'GONE', 'HANDED_OVER', 'EXPIRED', 'STATIC', 'IGNORED')),
    CONSTRAINT ck_yard_vehicle_tracks_candidate_state
        CHECK (candidate_state IN ('NONE', 'LISTED', 'UNVERIFIED'))
);
COMMENT ON COLUMN yard_vehicle_tracks.status IS
    'PRESENT=今居る / GONE=前回の点呼から消えた / HANDED_OVER=作業位へ渡した / EXPIRED=撮影上限で見失った / STATIC=3 時間動かない（スクラップの山を車と誤認した疑い）/ IGNORED=自社車・フォークリフト';
COMMENT ON COLUMN yard_vehicle_tracks.candidate_state IS
    'LISTED=車体文字かナンバー片で候補が挙がっている / UNVERIFIED=見た目だけで対応付けたので前の候補は捨てた / NONE=候補なし';
CREATE INDEX idx_yard_vehicle_tracks_present ON yard_vehicle_tracks (zone, last_seen_at DESC) WHERE status = 'PRESENT';

-- ============================================================
-- 第 2 群: 残す側（KEEP）— 現場が教えた内容
-- ============================================================

-- 7) 車そのもの。ナンバー 4 段が揃って確認できたときだけ控える
--    （4 桁だけでは車の身元にならない。あれは顧客を引く鍵であって車の鍵ではない）。
CREATE TABLE vehicles (
    id             BIGSERIAL PRIMARY KEY,
    signature_json TEXT,
    plate_region   VARCHAR(10),
    plate_class    VARCHAR(5),
    plate_kana     VARCHAR(2),
    plate_no       VARCHAR(20),
    first_seen_at  TIMESTAMP,
    last_seen_at   TIMESTAMP,
    confirm_count  INTEGER NOT NULL DEFAULT 0,
    dismiss_count  INTEGER NOT NULL DEFAULT 0,
    quarantined    BOOLEAN NOT NULL DEFAULT FALSE,
    own_fleet      BOOLEAN NOT NULL DEFAULT FALSE,
    active         BOOLEAN NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMP NOT NULL,
    updated_at     TIMESTAMP NOT NULL
);
COMMENT ON TABLE  vehicles IS
    '見分けの単位としての車。顧客とは M:N（運送会社は 1 台で何人ぶんも運ぶし、1 人が何台も持つ）';
COMMENT ON COLUMN vehicles.signature_json IS
    '見た目の署名（車種・荷台・色・車体文字・ステッカー・傷の最頻値）。人物の特徴は 1 項目も持たない';
COMMENT ON COLUMN vehicles.quarantined IS
    '「たぶんこの人」が人に覆された率が 10% を超えた車。以降は画像比較の候補に出さない';
COMMENT ON COLUMN vehicles.own_fleet IS
    '自社のフォークリフト・社用車。待機看板から外すために人が画面で立てる';
CREATE INDEX idx_vehicles_plate  ON vehicles (plate_no) WHERE plate_no IS NOT NULL;
CREATE INDEX idx_vehicles_active ON vehicles (active) WHERE active;

-- 8) 車 ↔ 顧客（M:N）。
CREATE TABLE vehicle_customer_links (
    id                BIGSERIAL PRIMARY KEY,
    vehicle_id        BIGINT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    customer_id       BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    confirm_count     INTEGER NOT NULL DEFAULT 0,
    dismiss_count     INTEGER NOT NULL DEFAULT 0,
    last_confirmed_at TIMESTAMP,
    active            BOOLEAN NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMP NOT NULL,
    updated_at        TIMESTAMP NOT NULL,
    CONSTRAINT uk_vehicle_customer_links UNIQUE (vehicle_id, customer_id)
);
COMMENT ON TABLE vehicle_customer_links IS
    '「この車で来るのはこの人」。顧客統合のときは target へ付け替え、衝突する行は件数を足してから 1 本にする';
CREATE INDEX idx_vehicle_customer_links_customer ON vehicle_customer_links (customer_id);

-- 9) 車の見本画像。1 台あたり最大 6 枚を、明るさ（昼・夕・夜・雨）で振り分けて持つ。
-- 上限 300KB は「次に来たとき画像同士を比べる」用途に十分な 768px 相当。
CREATE TABLE vehicle_exemplars (
    id                     BIGSERIAL PRIMARY KEY,
    vehicle_id             BIGINT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    mime                   VARCHAR(32) NOT NULL,
    byte_size              INTEGER NOT NULL,
    sha256                 CHAR(64) NOT NULL,
    image_bytes            BYTEA NOT NULL,
    thumb_mime             VARCHAR(32) NOT NULL,
    thumb_byte_size        INTEGER NOT NULL,
    thumb_bytes            BYTEA NOT NULL,
    captured_at            TIMESTAMP,
    lighting               VARCHAR(8),
    load_state             VARCHAR(8),
    quality                NUMERIC(8,2),
    origin                 VARCHAR(12) NOT NULL,
    source_event_key       VARCHAR(36),
    confirmation_kind      VARCHAR(16),
    retired_at             TIMESTAMP,
    created_by_operator_id BIGINT,
    created_by_login_code  VARCHAR(100),
    created_by_name        VARCHAR(100),
    created_at             TIMESTAMP NOT NULL,
    CONSTRAINT uk_vehicle_exemplars_digest UNIQUE (vehicle_id, sha256),
    CONSTRAINT ck_vehicle_exemplars_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_vehicle_exemplars_thumb_mime CHECK (thumb_mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_vehicle_exemplars_size CHECK (byte_size BETWEEN 1 AND 307200),
    CONSTRAINT ck_vehicle_exemplars_thumb_size CHECK (thumb_byte_size BETWEEN 1 AND 24576),
    CONSTRAINT ck_vehicle_exemplars_lighting
        CHECK (lighting IS NULL OR lighting IN ('day', 'dusk', 'night', 'rain')),
    CONSTRAINT ck_vehicle_exemplars_load
        CHECK (load_state IS NULL OR load_state IN ('loaded', 'empty', 'unknown')),
    CONSTRAINT ck_vehicle_exemplars_origin CHECK (origin IN ('LEARNED', 'PLATE_FULL'))
);
COMMENT ON TABLE  vehicle_exemplars IS
    '車の見本画像。人が「この客」と押し、かつ伝票の顧客が一致したときだけ増える。⚠️ SELECT * を書かない';
COMMENT ON COLUMN vehicle_exemplars.origin IS
    'LEARNED=人の確認と伝票の二重一致 / PLATE_FULL=ナンバー 4 段が主档と完全一致。片方だけの信号では作らない';
COMMENT ON COLUMN vehicle_exemplars.source_event_key IS
    'どの事件から採ったか。外部キーは張らない — 事件表はリセットで消える側（KEEP は消える表を参照できない）';
COMMENT ON COLUMN vehicle_exemplars.retired_at IS
    '人に「違う」と言われて外した見本。行は消さない（何を間違えたかが次の判断材料になる）';
CREATE INDEX idx_vehicle_exemplars_vehicle ON vehicle_exemplars (vehicle_id) WHERE retired_at IS NULL;

-- 10) 顧客の控え写真（人の顔ではなく「窓口で目視照合するための 1 枚」）。
-- ⚠️ これは生体識別のためのデータではない。特徴量を作らず、機械は照合しない。
--   人が画面で見比べるためだけに保存する（顔認証をやるなら別の便・別の同意が要る）。
-- customers.photo（JSON 配列 3 枚）は既存のまま残す。あちらは一覧の行に付いて回るので
-- 大きくできない。こちらは候補カードで 240px に拡大して見せるための独立表。
CREATE TABLE customer_portraits (
    id                     BIGSERIAL PRIMARY KEY,
    customer_id            BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    mime                   VARCHAR(32) NOT NULL,
    byte_size              INTEGER NOT NULL,
    sha256                 CHAR(64) NOT NULL,
    image_bytes            BYTEA NOT NULL,
    thumb_mime             VARCHAR(32) NOT NULL,
    thumb_byte_size        INTEGER NOT NULL,
    thumb_bytes            BYTEA NOT NULL,
    captured_on            DATE,
    note                   VARCHAR(50),
    created_by_operator_id BIGINT,
    created_by_login_code  VARCHAR(100),
    created_by_name        VARCHAR(100),
    created_at             TIMESTAMP NOT NULL,
    CONSTRAINT uk_customer_portraits_digest UNIQUE (customer_id, sha256),
    CONSTRAINT ck_customer_portraits_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_customer_portraits_thumb_mime CHECK (thumb_mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_customer_portraits_size CHECK (byte_size BETWEEN 1 AND 102400),
    CONSTRAINT ck_customer_portraits_thumb_size CHECK (thumb_byte_size BETWEEN 1 AND 24576)
);
COMMENT ON TABLE  customer_portraits IS
    '窓口で目視照合するための控え写真（1 人 3 枚まで・アプリ側で担保）。特徴量は作らない＝生体識別ではない。⚠️ SELECT * を書かない';
COMMENT ON COLUMN customer_portraits.captured_on IS
    '撮影日。運転手が替われば古い写真は差し替える（カードに撮影日を出して人が気づけるようにする）';
