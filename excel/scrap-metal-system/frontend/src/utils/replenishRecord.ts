/**
 * ② 途中の出し入れを「記録」で持つ（D 草稿 v3 7rpDLKDs4NRUNbk6opT3kK・大王点頭 2026-10-19）。
 *
 * <p>上の格子は見るだけ（今日の累計＝入れた − 取り出した）。お金を動かしたら「記録を追加」で
 * 入れる／取り出す／両替を 1 件ずつ記録し、記録の行ごとに直す・消す・戻すができる。理由は任意で、
 * 累計がマイナスになっても止めない（赤で知らせるだけ）。判断はここに置き、JSX は並べるだけ。</p>
 */
import type { TranslationKey } from '../i18n/types';
import type { ReplenishChange, ReplenishKind, ReplenishRow, ReplenishToday } from '../types/cashDaily';
import { CASH_DAILY_DENOMS, DENOM_KEYS, countsTotal, signedCounts } from './cashDaily';

export interface TopGridRow {
  /** CASH_DAILY_DENOMS の並び */
  index: number;
  denom: number;
  /** 入れた − 取り出した（負もある） */
  net: number;
  in: number;
  out: number;
  /** 金額（符号つき） */
  amount: number;
}

/** 見るだけの格子の行（面額ごと）。入／出の内訳が無い旧い応答は累計を入れた側に置く */
export function topGridRows(today: Pick<ReplenishToday, 'totals' | 'inTotals' | 'outTotals'> | null): TopGridRow[] {
  const net = signedCounts(today?.totals);
  const hasIo = !!today?.inTotals || !!today?.outTotals;
  const inC = hasIo ? signedCounts(today?.inTotals) : net.map(n => Math.max(0, n));
  const outC = hasIo ? signedCounts(today?.outTotals) : net.map(n => Math.max(0, -n));
  return CASH_DAILY_DENOMS.map((denom, index) => ({ index, denom, net: net[index], in: inC[index], out: outC[index], amount: net[index] * denom }));
}

/** マイナスの面額があるか（応答の negative を正とし、無ければ累計から） */
export function hasNegative(today: Pick<ReplenishToday, 'totals' | 'negative'> | null): boolean {
  if (!today) return false;
  if (today.negative) return today.negative.length > 0;
  return signedCounts(today.totals).some(n => n < 0);
}

export interface RecordDraft {
  /** 送る入れた枚数（取り出すだけの記録では空） */
  in: number[];
  /** 送る取り出した枚数（入れるだけの記録では空） */
  out: number[];
  /** 記録すると ② が動く額（入れる − 取り出す） */
  net: number;
  /** 1 枚も入っていない＝押せない */
  empty: boolean;
  /** 両替なのに差がある（記録は止めない・注意だけ） */
  imbalance: boolean;
  /** 両替なのに片側しか無い（入れる／取り出すと同じ動き。押せない・後端も 400） */
  oneSided: boolean;
}

/** 入力欄の数から送る形を決める: 種類の外の欄は送らない（両替から切り替えたときの取り残しを送らない） */
export function recordDraft(kind: ReplenishKind, inCounts: readonly number[], outCounts: readonly number[]): RecordDraft {
  const zero = CASH_DAILY_DENOMS.map(() => 0);
  const inC = kind === 'OUT' ? zero : CASH_DAILY_DENOMS.map((_, i) => Math.max(0, inCounts[i] ?? 0));
  const outC = kind === 'IN' ? zero : CASH_DAILY_DENOMS.map((_, i) => Math.max(0, outCounts[i] ?? 0));
  const net = countsTotal(inC) - countsTotal(outC);
  const hasIn = inC.some(n => n > 0); const hasOut = outC.some(n => n > 0);
  const empty = !hasIn && !hasOut;
  const oneSided = kind === 'EXCHANGE' && !empty && !(hasIn && hasOut);
  return { in: inC, out: outC, net, empty, oneSided, imbalance: kind === 'EXCHANGE' && hasIn && hasOut && net !== 0 };
}

/** 理由の候補（草稿 v3）。押すと欄に入る・自由に書き換えてよい */
export const REASON_CHIPS: Record<ReplenishKind, readonly TranslationKey[]> = {
  IN: ['cashDaily.b2rec.chip.fromSafe'],
  OUT: ['cashDaily.b2rec.chip.toSafe', 'cashDaily.b2rec.chip.gaveChange'],
  EXCHANGE: ['cashDaily.b2rec.chip.customerChange'],
};

/** 旧い記録（kind を持たない）の種類は増減の符号で決める */
export function rowKind(row: { kind?: ReplenishKind; delta?: ReplenishRow['delta'] | null }): ReplenishKind {
  if (row.kind) return row.kind;
  const d = signedCounts(row.delta);
  const pos = d.some(n => n > 0); const neg = d.some(n => n < 0);
  return pos && neg ? 'EXCHANGE' : neg ? 'OUT' : 'IN';
}

/** 後端が記録に付ける既定のメモ（理由としては出さない） */
const DEFAULT_NOTES = new Set(['現金補充', '現金補充の累計更新']);
export function shownReason(notes: string | null | undefined): string | null {
  return notes && !DEFAULT_NOTES.has(notes) ? notes : null;
}

/** 行の枚数の入力を読む: 1 以上の整数だけ（0・空は「消す」で行う） */
export function lineCountValid(count: number): boolean {
  return Number.isInteger(count) && count >= 1;
}

export interface ChangeText {
  key: TranslationKey;
  /** 金額（記録の操作）・枚数の前後（行の操作） */
  vars: Record<string, string | number>;
  /** 行の操作の面額（呼び側が面額の名を引く）。記録の操作・行が見つからないときは null */
  denom: number | null;
  /** 行の向き（入れる／取り出す） */
  dir: 'IN' | 'OUT' | null;
}

/**
 * 「② の変更」1 行の文の材料。行の面額・向きは今ある記録（rows）から探す。
 * 取り消し済みの記録の行は rows に居ないので、そのときは面額なしで言う
 */
export function changeText(c: ReplenishChange, rows: readonly ReplenishRow[]): ChangeText {
  const row = rows.find(r => String(r.id) === String(c.depositId));
  const line = c.line !== null && row?.lines ? row.lines.find(l => l.line === c.line) : undefined;
  const denom = line ? CASH_DAILY_DENOMS[DENOM_KEYS.indexOf(line.denomination)] ?? null : null;
  const base = { denom, dir: line?.direction ?? null };
  const amount = c.amount ?? 0;
  const counts = { from: c.from ?? '', to: c.to ?? '' };
  switch (c.type) {
    case 'ADD': return { key: 'cashDaily.b2rec.change.add', vars: { amount }, ...base };
    case 'DELETE': return { key: 'cashDaily.b2rec.change.delete', vars: { amount }, ...base };
    case 'RESTORE': return { key: 'cashDaily.b2rec.change.restore', vars: { amount }, ...base };
    case 'LINE_EDIT': return { key: 'cashDaily.b2rec.change.lineEdit', vars: counts, ...base };
    case 'LINE_DELETE': return { key: 'cashDaily.b2rec.change.lineDelete', vars: counts, ...base };
    case 'LINE_RESTORE': return { key: 'cashDaily.b2rec.change.lineRestore', vars: counts, ...base };
    default: return { key: 'cashDaily.b2rec.change.edit', vars: { amount }, ...base };
  }
}

/** 取り消しの結果、何の操作として残ったか（取り消しそのものの行には印を付ける） */
export function isUndoEntry(c: ReplenishChange): boolean {
  return c.undoOf !== null && c.undoOf !== undefined;
}
