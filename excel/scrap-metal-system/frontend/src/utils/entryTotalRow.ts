import { formatEntryTotalsBare } from './slipEntryUnits';

/**
 * 開単頁・新しい配置の明細の最後の行「合計」の出し方（大王 11-21「这么多数字都是啥玩意」→ 草稿 JUCZrYdZ「照这版做」）。
 *
 * 数だけ 6 つ並べると、どれが何かは表頭まで目で辿るしかなかった。だから
 * ①どの数にも列の見出しと同じ名前を付け（名前は画面側が i18n で必ず出す）、
 * ②「総重量 − 皮重 − ダスト引 − 重量引 ＝ 正味」が<b>実際に成り立つときだけ</b>間に − と ＝ を置き、
 * ③0 の数とその前の記号は薄くする。
 * 判断は JSX に書かずここに置く（画面の約束・描画テストでは守り切れない）。数の算法は一切変えない。
 */
export interface EntryTotalGroups {
  gross: readonly { unit: string; quantity: number }[];
  tare: readonly { unit: string; quantity: number }[];
  dust: readonly { unit: string; quantity: number }[];
  weightDeduction: readonly { unit: string; quantity: number }[];
  net: readonly { unit: string; quantity: number }[];
  amount: number;
}

/** 記号の濃さ。null＝出さない（式が成り立たない・単位が kg でない・上限超過） */
export type EntryTotalOp = 'strong' | 'faint' | null;
export interface EntryTotalCell { text: string; zero: boolean }
export interface EntryTotalRowFace {
  gross: EntryTotalCell;
  tare: EntryTotalCell;
  dust: EntryTotalCell;
  weightDeduction: EntryTotalCell;
  net: EntryTotalCell;
  amount: { value: number; zero: boolean };
  /** 各数の<b>左</b>に置く記号（皮重・ダスト・重量引の前は −、正味の前は ＝） */
  ops: { tare: EntryTotalOp; dust: EntryTotalOp; weightDeduction: EntryTotalOp; net: EntryTotalOp };
}

const sum = (groups: EntryTotalGroups['gross']) => groups.reduce((s, g) => s + g.quantity, 0);
/** 銭（0.01 kg）に揃えて比べる —— ダスト引は小数 2 桁で丸めた値なので、浮動小数の端数で式を落とさない */
const cents = (n: number) => Math.round(n * 100);
const onlyKg = (groups: EntryTotalGroups['gross']) => groups.every(g => g.unit === 'kg');

export function entryTotalRowFace(groups: EntryTotalGroups, tableUnit: string | null, opts: { overflow: boolean }): EntryTotalRowFace {
  const cell = (g: EntryTotalGroups['gross']): EntryTotalCell => ({
    text: formatEntryTotalsBare(g, tableUnit),
    zero: cents(sum(g)) === 0,
  });
  const gross = cell(groups.gross);
  const tare = cell(groups.tare);
  const dust = cell(groups.dust);
  const weightDeduction = cell(groups.weightDeduction);
  const net = cell(groups.net);

  const all = [groups.gross, groups.tare, groups.dust, groups.weightDeduction, groups.net];
  // 違う単位（個・本）を引き算の形に並べない。正味の格が赤字に替わるとき（上限超過）も式は出さない
  const holds = tableUnit === 'kg' && all.every(onlyKg) && !opts.overflow
    && cents(sum(groups.gross)) - cents(sum(groups.tare)) - cents(sum(groups.dust)) - cents(sum(groups.weightDeduction))
      === cents(sum(groups.net));
  const op = (c: EntryTotalCell): EntryTotalOp => (holds ? (c.zero ? 'faint' : 'strong') : null);

  return {
    gross, tare, dust, weightDeduction, net,
    amount: { value: groups.amount, zero: groups.amount === 0 },
    ops: { tare: op(tare), dust: op(dust), weightDeduction: op(weightDeduction), net: op(net) },
  };
}
