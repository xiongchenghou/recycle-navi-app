-- 〔仮番〕Excel v4: 断網中に開いた伝票の「仮番」と、来網後にサーバーが振った正式番号の対応（規則 A で合流時に確定）
-- 仮番は端末記号＋連番（例: 仮-K7Q2M9-001）で確率的に撞かないだけ。撞いても 2 枚とも受け、要確認を立てる
-- ＝一意制約は付けない（1 枚も落とさない）。照合は大小・前後の空白を無視する（アプリが大文字・trim で書く）。
-- 続き伝票の n 枚目は紙と同じく「仮番-n」（仮番は 40 字まで＋枝番の分）
ALTER TABLE slips ADD COLUMN excel_provisional_no VARCHAR(48);
ALTER TABLE slips ADD COLUMN excel_device_id VARCHAR(64);
ALTER TABLE slips ADD COLUMN excel_provisional_conflict BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX idx_slips_excel_provisional_no ON slips (excel_provisional_no) WHERE excel_provisional_no IS NOT NULL;

COMMENT ON COLUMN slips.excel_provisional_no IS
    'Excel が断線中に付けた仮番（大文字・trim 済み）。続き伝票の n 枚目（n≥2）は「仮番-n」＝紙と同じ。正式番号は slip_no。一意ではない（撞号は 2 枚とも残す）';
COMMENT ON COLUMN slips.excel_device_id IS 'この伝票を仮番で送った Excel の端末記号（撞号のとき誰と撞いたかを示す）';
COMMENT ON COLUMN slips.excel_provisional_conflict IS
    '同じ仮番で clientId の違う伝票が他に在る＝要確認。撞いた全部の伝票に立てる';
