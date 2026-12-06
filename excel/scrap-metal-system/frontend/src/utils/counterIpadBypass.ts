/**
 * 買取で iPad が使えない（故障・電池切れ）とき、署名なしで進める記録（総司令 2026-10-06・大王問答卡）。
 * 後端 `CounterSessionService.recordIpadUnavailableFromPc` / `recordIpadUnavailableForSlip` と同じ集合・同じ検査。
 *
 * <p>金額・税・署名の保存は変えない。法定台帳は署名・提示が無いので「要対応」のまま出る（判定には触れない）。</p>
 */
export const IPAD_BYPASS_REASONS = ['IPAD_UNAVAILABLE', 'OTHER'] as const;
export type IpadBypassReason = (typeof IPAD_BYPASS_REASONS)[number];
export const IPAD_BYPASS_NOTE_MAX = 200;

/** 記録できない理由（null ＝ 記録できる）。後端も同じ検査をする */
export function ipadBypassProblem(reason: IpadBypassReason | null, note: string):
  'reasonRequired' | 'noteRequired' | 'noteTooLong' | null {
  if (!reason) return 'reasonRequired';
  const trimmed = note.trim();
  if (reason === 'OTHER' && trimmed === '') return 'noteRequired';
  if (trimmed.length > IPAD_BYPASS_NOTE_MAX) return 'noteTooLong';
  return null;
}

/** 伝票の保存より前に押されたとき、保存後に伝票番号つきの監査行を足すための控え（タブごと・メモリ上） */
export interface PendingIpadBypass {
  reason: IpadBypassReason;
  note: string;
}
