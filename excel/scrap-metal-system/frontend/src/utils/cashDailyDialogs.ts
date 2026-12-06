import { clockTime } from './cashDailyPage';
import { initTileSub } from './cashDailyTiles';
import type { ReplenishRow } from '../types/cashDaily';

/**
 * 現金日結 v4 PR2: ① 初期資金・② 途中の出し入れ の入力の小窓（D 草稿 v5）。画面の塊①②は畳み、入力はここへ移した。
 * 小窓の中で「何を言うか・どう閉じてよいか」をここで決める。JSX は並べるだけ。
 */

export type OpeningNote = { kind: 'legacy' } | { kind: 'carried'; date: string } | { kind: 'empty' } | null;

/**
 * ① の小窓の「どこから来た額か」の一行（旧 ① の塊の注記）。順は磁貼の下の一行（initTileSub）と同じ 1 本 ——
 * 面額なしの旧データ → 前の決算の残りを入れた → まだ空（保存中は言わない）。人が入れた日は何も言わない（下の「最後に入れた」が言う）。
 * 日付は塊の注記と同じ「MM-DD」（磁貼は「MM/DD」）
 */
export function openingNote(p: { countsTotal: number; legacy: number | null; carriedFrom: string | null; saving: boolean }): OpeningNote {
  const s = initTileSub(p);
  if (s.kind === 'legacy') return { kind: 'legacy' };
  if (s.kind === 'carried') return { kind: 'carried', date: (p.carriedFrom ?? '').slice(5) };
  if (s.kind === 'empty') return { kind: 'empty' };
  return null;
}

/** ① を最後に入れた「時刻 人」。どちらかが無ければ null（推測しない）。前の決算の残りを写しただけの日も、サーバが人を返さなければ null */
export function openingLastSet(setAt: string | null | undefined, setBy: string | null | undefined): { time: string; by: string } | null {
  const time = clockTime(setAt);
  const by = (setBy ?? '').trim();
  return time && by ? { time, by } : null;
}

/**
 * 小窓の外（暗い所）を押したら閉じてよいか。② で記録していない入力（書きかけの記録・直しかけの枚数）があるときは閉じない ——
 * 外を押しただけで入れた枚数が黙って消える。× ・「完了」・Esc は dialogCloseAction で「捨てますか」を聞く
 */
export function dialogBackdropCloses(dirty: boolean): boolean {
  return !dirty;
}

/**
 * × ・「完了」・Esc を押したとき: 記録していない入力があれば閉じずに小窓の中で「記録していない入力があります」と聞く（入力に戻る／捨てて閉じる）。
 * 無ければそのまま閉じる。「完了」は「保存した」に読めるので、書きかけを黙って捨てると何も記録されないまま終わる（#1020 PR2 査読）
 */
export function dialogCloseAction(dirty: boolean): 'close' | 'confirm' {
  return dirty ? 'confirm' : 'close';
}

/** ② 記録を追加が書きかけか: 枚数（入れる・取り出すどちらの列も。種類を切り替えて見えていない列も残っている）か理由が 1 つでも入っている */
export function recordFormDirty(inCounts: readonly number[], outCounts: readonly number[], reason: string): boolean {
  return inCounts.some(n => n > 0) || outCounts.some(n => n > 0) || reason.trim() !== '';
}

/**
 * ② 今日の記録に、直しかけで保存していない枚数があるか（editing は `${id}:${line}` → 入力中の枚数）。
 * 元と同じ値に戻した行・消した行・もう無い行は数えない（画面に「n → m」と「保存」が出ている行だけ）
 */
export function unsavedLineEdits(editing: Readonly<Record<string, number>>, rows: readonly ReplenishRow[]): boolean {
  return Object.entries(editing).some(([key, draft]) => {
    const [id, line] = key.split(':');
    const l = rows.find(r => String(r.id) === id)?.lines?.find(x => String(x.line) === line);
    return !!l && !l.deleted && l.count !== draft;
  });
}

/** 入力法の変換中の Esc は候補を消すだけ（小窓まで閉じると、入れた枚数と理由が消える・d43e16420） */
export function isPlainEscape(e: Pick<KeyboardEvent, 'key' | 'isComposing' | 'keyCode'>): boolean {
  return e.key === 'Escape' && !e.isComposing && e.keyCode !== 229;
}
