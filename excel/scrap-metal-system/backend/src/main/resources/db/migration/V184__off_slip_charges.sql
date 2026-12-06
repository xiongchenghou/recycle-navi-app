-- V184: 別収費用（ゴミ代など）（規則 A の仮番号。合流の瞬間に main の最大 +1 へ振り直す）
--
-- 大王 2026-10-26（1.2 問答卡＋D 草稿 v1 SRLjKLm638AWxJNFJjtcA9 点頭）: ゴミ代などは開単で明細のように入れ、
-- 客へ渡す額から差し引くだけ。伝票の合計・消費税・紙・出納帳には入れない（大王「当没收到过这笔钱」）。
-- 記録は照実に残し、日ごとに数え（小黒板の代わり）、CSV で出せる。裁定 65 のゴミの部分を覆す。
--
-- 設計判断:
--   * slip_items に混ぜない —— 合計・税・在庫・集計・紙・税理士 CSV の全部が「この行は除く」を覚えさせられる。
--   * 種類（off_slip_charge_types）は消さない。使わない種類は show_on_entry = false（開単に出さない）。
--   * slip_off_charges は伝票ごとの行。名前・数え方・単位・既定単価は写し（種類を後から直しても過去は変わらない）。
--   * 作廃は伝票の status を見る（行に印を持たない —— 戻し（restore）でも二重に管理しない）。
--   * 買取だけ（大王 10-26 問 3）。販売に付けない検査はアプリが行う。
--
-- 時刻列は DB DEFAULT を持たない（本番 RDS は UTC・アプリは JST。値はアプリが JST で書く）。

CREATE TABLE off_slip_charge_types (
    id            BIGSERIAL PRIMARY KEY,
    name          VARCHAR(40)  NOT NULL,
    unit_kind     VARCHAR(8)   NOT NULL,
    unit_label    VARCHAR(8)   NOT NULL,
    default_price INTEGER      NOT NULL,
    show_on_entry BOOLEAN      NOT NULL,
    sort_order    INTEGER      NOT NULL,
    created_at    TIMESTAMP    NOT NULL,
    updated_at    TIMESTAMP    NOT NULL,
    updated_by    VARCHAR(100),
    CONSTRAINT uq_off_slip_charge_type_name UNIQUE (name),
    CONSTRAINT ck_off_slip_charge_type_unit CHECK (unit_kind IN ('KG', 'PIECE')),
    CONSTRAINT ck_off_slip_charge_type_price CHECK (default_price >= 0)
);

CREATE TABLE slip_off_charges (
    id             BIGSERIAL PRIMARY KEY,
    slip_id        BIGINT        NOT NULL REFERENCES slips(id) ON DELETE CASCADE,  -- 永久削除は作廃済みの伝票だけ（明細と同じ）
    charge_type_id BIGINT        REFERENCES off_slip_charge_types(id),
    name           VARCHAR(40)   NOT NULL,
    unit_kind      VARCHAR(8)    NOT NULL,
    unit_label     VARCHAR(8)    NOT NULL,
    quantity       NUMERIC(8,1)  NOT NULL,
    unit_price     INTEGER       NOT NULL,
    default_price  INTEGER,
    amount         INTEGER       NOT NULL,
    sort_order     INTEGER       NOT NULL,
    created_at     TIMESTAMP     NOT NULL,
    created_by     VARCHAR(100),
    CONSTRAINT ck_slip_off_charge_unit CHECK (unit_kind IN ('KG', 'PIECE')),
    CONSTRAINT ck_slip_off_charge_quantity CHECK (quantity > 0),
    CONSTRAINT ck_slip_off_charge_price CHECK (unit_price >= 0),
    CONSTRAINT ck_slip_off_charge_amount CHECK (amount >= 0)
);

CREATE INDEX idx_slip_off_charges_slip ON slip_off_charges (slip_id);
