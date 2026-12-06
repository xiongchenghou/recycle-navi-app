-- V205〔仮番・規則 A：main へ合流するときに main の最大 +1 へ振り直す〕
-- 売鉄記録の「入金を記録」の二重送信を後端で止める（1.0 11-11 の指示・Codex P1 #1548 の後端側の手当て）
--
-- 【なぜ】前端は送信中の錠を買主ごとに持つが、標签を 2 枚開いた・通信の再送が起きた、では前端の錠が届かない。
--   入金の窓を開くたびに前端が請求の鍵（request_key）を作って送り、後端は同じ鍵で 1 本しか入金を作らない。
--   2 回目以降は 1 回目の結果（result_json）をそのまま返す。
--
-- 【作り】request_key を主キーにし、入金を作る前に INSERT … ON CONFLICT DO NOTHING で先に席を取る。
--   同時に来た 2 本目は 1 本目の取引が終わるまで主キーで待ち、1 本目が commit すれば 0 行（＝再送）、
--   1 本目が巻き戻れば 2 本目が席を取って入金する（取り違えが起きない）。
--   body_hash は送った中身（買主・伝票・額・入金日・方法・摘要）の SHA-256。同じ鍵で中身が違えば断る（取り違えの検出）。
--   payment_id に FK を張らない：入金の取消の門を増やさないため（照合の控えで、金の経路には入らない）。
-- 【時刻】DEFAULT CURRENT_TIMESTAMP は DB の時区（本番 RDS=UTC）なので使わない。応用側が JST で書く。

CREATE TABLE sale_payment_requests (
    request_key  VARCHAR(64)  PRIMARY KEY,
    body_hash    VARCHAR(64)  NOT NULL,
    payment_id   BIGINT,
    result_json  TEXT,
    created_at   TIMESTAMP    NOT NULL,
    created_by   VARCHAR(64)
);
