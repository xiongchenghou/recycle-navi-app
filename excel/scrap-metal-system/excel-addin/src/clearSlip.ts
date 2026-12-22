/**
 * 大窓の「この伝票をクリア」（大王 2026-12-22 草稿承認「三件都按推荐做」）。画面は dialog.ts、判断はここ。
 *   - 確認は出さずすぐ消し、UNDO_MS の間だけ「元に戻す」が出る。過ぎたら Excel には残らない（Web の「入力の記録」は無い）
 *   - 消した後に打ち始めていたら、元の伝票は新しい標签に戻す（どちらも捨てない）
 *   - 「この伝票を直す」で開いた伝票には出さない（白紙にして打ち直すと、別の新しい伝票として二重に入る）
 */
import { MAX_TABS } from './tabs';
import type { ScaleOne } from './scale';
import { emptyLine, inLedger, isBlankLine, type Draft } from './model';

export const UNDO_MS = 8000;
export const UNDO_FULL = `タブが ${MAX_TABS} 枚いっぱいです。どれかを閉じてから「元に戻す」を押してください`;

/** クリアできない理由（できるなら null）。釦・右クリック・ショートカットで同じ判定。busy＝保存中・秤の読み取り中 */
export type ClearBlock = 'locked' | 'edit' | 'busy';
export function clearBlock(d: Draft, s: { webLocked: boolean; busy: boolean }): ClearBlock | null {
  if (inLedger(d) || s.webLocked) return 'locked';
  if (d.edit) return 'edit';
  return s.busy ? 'busy' : null;
}
/** 右クリックの菜单に出す理由（locked・busy は Web と同じ文） */
export const CLEAR_BLOCK_TEXT: Record<ClearBlock, string> = {
  locked: 'この伝票は印刷済み／確定済みのため、クリアできません',
  edit: '保存済みの伝票を直しているため、クリアできません',
  busy: '保存中はクリアできません',
};

/** 新しい伝票と同じ中身か（単価だけ・販売に替えただけも「消す物がある」） */
export function isPristine(d: Draft, takes: number): boolean {
  if (takes > 0 || d.customerId != null || d.slipType !== 'PURCHASE' || d.paymentMethod !== 'CASH') return false;
  if (d.customerName || d.plateNo || d.remarks || d.plateRegion || d.plateClass || d.plateKana) return false;
  const e = emptyLine();
  return d.lines.every((l) => (Object.keys(e) as (keyof typeof e)[]).every((k) => l[k] === e[k]));
}

/** 何を消したか: 客・車号・明細 n 行（最初の品名 重さ ほか） */
export function clearSummary(d: Draft): string {
  const lines = d.lines.filter((l) => !isBlankLine(l));
  const first = lines[0];
  const head = first && [first.productName.trim(), first.gross ? `${first.gross.toLocaleString('ja-JP')} kg` : ''].filter(Boolean).join(' ');
  return [d.customerName.trim(), d.plateNo.trim(),
    lines.length ? `明細 ${lines.length} 行${head ? `（${head}${lines.length > 1 ? ' ほか' : ''}）` : ''}` : ''].filter(Boolean).join('・');
}

export type UndoPlace = { do: 'replace'; at: number } | { do: 'insert'; at: number; keptLeft: boolean } | { do: 'full' };
/** 元の伝票をどこへ戻すか。blankId＝クリアで置いた白紙の clientId */
export function undoPlace(tabs: { draft: Draft; takes: number }[], active: number, blankId: string): UndoPlace {
  const home = tabs.findIndex((t) => t.draft.clientId === blankId);
  const at = home >= 0 ? home : active;
  // 入れ替えてよいのは、台帳に入った標签（離れたら閉じるのと同じ）か、まっさらな標签だけ。区分・単価だけ変えた物も残す
  if (inLedger(tabs[at].draft) || isPristine(tabs[at].draft, tabs[at].takes)) return { do: 'replace', at };
  if (tabs.length >= MAX_TABS) return { do: 'full' };
  return { do: 'insert', at: home >= 0 ? home + 1 : tabs.length, keptLeft: home >= 0 };
}

/** クリアした伝票が持っている読みは「まだ取れる」と見る（車が載ったままなら F8・F9 で入れ直せる） */
export function unheld(one: ScaleOne | undefined, held: number[]): ScaleOne | undefined {
  return one?.taken && one.seq != null && held.includes(one.seq) ? { ...one, taken: false } : one;
}

/** Ctrl+Shift+Backspace（Web の clearTabSignal と同じ: ⌘・Alt・変換中は対象外） */
export function isClearShortcut(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'metaKey' | 'altKey' | 'isComposing' | 'keyCode' | 'repeat'>): boolean {
  if (e.isComposing || e.keyCode === 229 || e.repeat) return false;
  return e.key === 'Backspace' && e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey;
}
