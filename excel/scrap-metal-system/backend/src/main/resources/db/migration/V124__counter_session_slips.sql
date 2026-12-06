-- V124（仮番号・規則 A: main へ合流する瞬間に最大 +1 へ振り直す）
-- 一つの受付（counter_sessions）に伝票を何枚でも結ぶ —— 超 7 行の続き伝票（大王 2026-09-26 13:0x）
--
-- それまでは counter_sessions.slip_id / counter_signatures.slip_id の 1 列で「受付 ↔ 伝票」を持っていた。
-- 2 枚目を結ぶと 1 枚目が上書きで外れ、続き伝票は署名欄が空・台帳に申告が無いまま刷られる（しかも例外にならない）。
--
-- 🔴 KEEP（reset-for-golive で消さない）。署名（counter_signatures・KEEP）が「どの伝票のための署名か」の記録なので、
--    署名と同じ側に置く。KEEP の表は消える側（counter_sessions・slips）へ外部キーを張らない（V94 と同じ作法）。
-- 🔴 slip_id に UNIQUE —— 伝票 → 受付 の答えは必ず 1 つ（2 つの受付に同じ伝票が結ばれると、刷る署名が決まらない）。
-- ⚠️ attached_at に DB DEFAULT を置かない（本番 RDS は UTC。値は応用が JST で書く）。
CREATE TABLE counter_session_slips (
    session_id   UUID         NOT NULL,
    slip_id      BIGINT       NOT NULL,
    seq          SMALLINT     NOT NULL,
    attached_at  TIMESTAMP    NOT NULL,
    CONSTRAINT uk_counter_session_slips_slip UNIQUE (slip_id),
    CONSTRAINT uk_counter_session_slips_seq UNIQUE (session_id, seq),
    CONSTRAINT ck_counter_session_slips_seq CHECK (seq >= 1)
);

-- 受付 → 伝票 の検索は uk_counter_session_slips_seq（session_id が先頭列）が引き受ける。別の索引は置かない

-- 既存の 1 対 1 の結び付きを写す（これで「伝票 → 受付」を読む所は全部この表だけを見ればよい）。
-- 同じ伝票が 2 つの受付に結ばれていた行は、最後に更新された受付を採る（UNIQUE (slip_id) を守るため）
INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at)
SELECT DISTINCT ON (s.slip_id) s.id, s.slip_id, 1, COALESCE(s.updated_at, s.created_at)
FROM counter_sessions s
WHERE s.slip_id IS NOT NULL
ORDER BY s.slip_id, s.updated_at DESC NULLS LAST, s.created_at DESC;

-- 🔴 受付が既に消えている結び付きは署名の側から写す。counter_sessions は reset-for-golive で消える側
--    （2026-09-25 の切り替えで実際に消した）が、counter_signatures は KEEP で slip_id を持ったまま残っている ——
--    ここで写さないと、切り替え前に署名した伝票を再印刷したとき署名欄が空になる
INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at)
SELECT DISTINCT ON (g.slip_id) g.session_id, g.slip_id, 1, g.captured_at
FROM counter_signatures g
WHERE g.slip_id IS NOT NULL
ORDER BY g.slip_id, g.captured_at DESC
ON CONFLICT DO NOTHING;

-- 続き伝票が「どの伝票の続きか」。NULL = 1 枚目（または続きの無い普通の伝票）。
-- 外部キーを張らない —— 1 枚目を物理削除（作廃済みのみ）するとき、続きが残っていても消せるように
ALTER TABLE slips ADD COLUMN continuation_of_slip_id BIGINT;
CREATE INDEX idx_slips_continuation_of ON slips (continuation_of_slip_id)
    WHERE continuation_of_slip_id IS NOT NULL;
