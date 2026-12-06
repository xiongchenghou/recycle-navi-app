import type { DailyCashSummary } from '../types';
import { toHalfWidthNum } from './toHalfWidth';

/**
 * 現金日結の「今日の開始残高」（Q-20260926-16・大王 09-26: 自由入力が主・昨日の実測は既定値）。
 *
 * <p>判断をここへ出す理由は他の現金の純関数と同じ —— この画面には描画テストが薄く、
 * JSX に条件を書くと誰も守れない。</p>
 */
export interface OpeningFace {
  /** その日に手で決めたか（MANUAL） */
  manual: boolean;
  /** 新式で初期資金が未入力の日（EMPTY）。入力するまで結算させない */
  empty: boolean;
  /** いま式に入っている開始残高 */
  amount: number;
  /** 手で決めていなければ入っていた額（前回の実測。無ければ 0） */
  carried: number;
  /** amount − carried（手で決めた日だけ意味がある。引き継ぎの日は 0） */
  diff: number;
  /** 前回の実測の日（無ければ null） */
  carriedFrom: string | null;
  setBy?: string;
  notes?: string | null;
  /**
   * 手で決めた日に入金から外した旧「開始残高の修正」入金（0 なら出さない）。
   * 開始残高の増額を入金の形で書いた物なので、手で決めた開始残高と足すと二重になる（Codex 査読 #341）
   */
  legacyExcluded: number;
}

type OpeningSummary = Pick<DailyCashSummary,
  'openingBalance' | 'openingBalanceDate' | 'openingSource' | 'carriedBalance' | 'openingManual'
  | 'legacyOpeningAdjustExcluded'>;

export function openingFace(summary: OpeningSummary | null): OpeningFace {
  const amount = summary?.openingBalance ?? 0;
  const manual = summary?.openingSource === 'MANUAL';
  const empty = summary?.openingSource === 'EMPTY';
  // 手で決めた日は「決めた時点の控え」を優先する —— 後から前日の実測を直しても、
  // 決めた時の差額と出どころの日は動かない（Codex 査読 #341）。控えの無い旧後端は今の引き継ぎ額。
  // 旧後端は carriedBalance も返さない —— その場合は引き継ぎの額＝いまの開始残高
  const snap = manual ? summary?.openingManual : undefined;
  // EMPTY の日は式の開始残高が 0 なので、入力の目安には「前回の実測（参考）」を使う
  const carried = manual ? (snap?.carriedAmount ?? summary?.carriedBalance ?? 0) : empty ? (summary?.carriedBalance ?? 0) : amount;
  const liveFrom = typeof summary?.openingBalanceDate === 'string' && summary.openingBalanceDate !== ''
    ? summary.openingBalanceDate : null;
  const carriedFrom = manual && snap && snap.carriedAmount != null ? (snap.carriedFrom ?? null) : liveFrom;
  return {
    manual,
    empty,
    amount,
    carried,
    diff: manual ? amount - carried : 0,
    carriedFrom,
    setBy: manual ? summary?.openingManual?.setBy : undefined,
    notes: manual ? summary?.openingManual?.notes ?? null : undefined,
    legacyExcluded: manual ? Math.max(0, summary?.legacyOpeningAdjustExcluded ?? 0) : 0,
  };
}

/** 入力欄の文字を円の整数へ。全角・カンマ・¥・空白を許す。空・負・小数・文字は null */
export function parseOpeningInput(raw: string): number | null {
  const s = toHalfWidthNum(raw ?? '').replace(/[¥￥,，\s]/g, '');
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * 開始残高の編集欄に「まだ保存していない変更」があるか。金額だけでなく<b>メモだけ</b>の変更も数える ——
 * 数えないと、メモだけ直して日付を切り替えたとき未保存の警告も下書きも出ず黙って消える（Codex 査読 #341）。
 */
export function openingEditDirty(face: Pick<OpeningFace, 'amount' | 'notes'>, open: boolean,
  value: string, notes: string): boolean {
  if (!open) return false;
  return value !== String(face.amount) || notes.trim() !== (face.notes ?? '').trim();
}
