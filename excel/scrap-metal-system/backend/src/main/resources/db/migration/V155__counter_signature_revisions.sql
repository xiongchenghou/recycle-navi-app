-- 🔴 署名後に客が資料を直したときの「前の署名と申告」の控え（大王 2026-10-14 23:20 平板試験・A 審査 6 点）。
--
-- 印刷前なら客は確認頁へ戻って直してよい。直すと前の署名は無効になり、もう一度署名してもらう。
-- 前の署名行（counter_signatures）は<b>消す</b> —— 残すと PC が新しい申告に古い署名を付けて刷れてしまう。
-- 消す前に、客が署名した申告・同意の時刻と文案版・署名そのものをここへ写す（#55「客が署名した申告は消さない」）。
--
-- 番号は取っていない（main の最大＋1 を合流の窓が決める）。受付・署名へは外部キーを張らない
-- （counter_signatures と同じく、受付が消えても控えは残す）。
CREATE TABLE counter_signature_revisions (
    id                     UUID PRIMARY KEY,
    session_id             UUID         NOT NULL,
    -- 消した署名行の id（外部キーなし）
    signature_id           UUID,
    -- 客が署名した申告（受付の submitted_json そのまま）
    declared_json          TEXT,
    consent_agreed_at      TIMESTAMP,
    consent_agreed_version VARCHAR(32),
    signed_at              TIMESTAMP,
    collected_at           TIMESTAMP,
    -- 法人で PC が一度収下したとき書いた担当者（partySelection.contactId）。消さない・統合しない（#9/#10）
    contact_id             BIGINT,
    -- 署名そのもの（無い受付もある：同意だけ・署名行が無い）
    signature_display_json TEXT,
    stroke_json            TEXT,
    image_png              BYTEA,
    captured_at            TIMESTAMP,
    device_id              UUID,
    reason                 VARCHAR(40)  NOT NULL,
    voided_at              TIMESTAMP    NOT NULL
);

CREATE INDEX idx_counter_signature_revisions_session ON counter_signature_revisions(session_id);
