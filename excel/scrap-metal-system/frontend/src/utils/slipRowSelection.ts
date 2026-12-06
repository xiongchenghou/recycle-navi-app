import type { Product, SlipFormItem } from '../types';
import { entryItemUnit } from './slipEntryUnits';

/**
 * 明細の「選択した行」の合計表示（Q-20261007-10 ①・大王 2026-10-07）。Excel の選択即合計と同じ**純粋な表示**:
 * 保存データ・金額計算・store には一切書かない。行番号の列を押して選ぶ。
 */

/** 選択の状態。`rows` は昇順・重複なし。`anchor` は Shift の起点（最後に単独で押した行） */
export interface RowSelection {
  rows: number[];
  anchor: number | null;
}

export const EMPTY_SELECTION: RowSelection = { rows: [], anchor: null };

export type SelectGesture = 'single' | 'range' | 'toggle';

function span(a: number, b: number): number[] {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
}

/**
 * 行番号の押し方 → 新しい選択。
 * - single（素の押下）: その 1 行だけ。すでにその 1 行だけが選ばれていれば解除
 * - range（Shift・ドラッグ中）: 起点〜この行を選び直す（起点は動かさない）
 * - toggle（Ctrl/⌘）: この行を足す／外す。起点はこの行へ
 */
export function selectRow(state: RowSelection, index: number, gesture: SelectGesture): RowSelection {
  if (gesture === 'range') {
    const from = state.anchor ?? index;
    return { rows: span(from, index), anchor: from };
  }
  if (gesture === 'toggle') {
    const has = state.rows.includes(index);
    const rows = has ? state.rows.filter(r => r !== index) : [...state.rows, index].sort((a, b) => a - b);
    return { rows, anchor: index };
  }
  if (state.rows.length === 1 && state.rows[0] === index) return EMPTY_SELECTION;
  return { rows: [index], anchor: index };
}

/** 行数が減ったあとに残る選択（範囲外の行は落とす）。変わらなければ同じ参照を返す */
export function clampSelection(state: RowSelection, rowCount: number): RowSelection {
  if (state.rows.every(r => r < rowCount)) return state;
  const rows = state.rows.filter(r => r < rowCount);
  return rows.length ? { rows, anchor: state.anchor !== null && state.anchor < rowCount ? state.anchor : rows[0] } : EMPTY_SELECTION;
}

export interface UnitQuantity {
  unit: string;
  quantity: number;
}

export interface RowSelectionSummary {
  /** 選んだ行の数（空の行も数える＝画面で選んだ行の数） */
  rowCount: number;
  /** 明細の「金額」欄の合計（欄と同じ値の和。税の前後も欄と同じ） */
  amount: number;
  /** 単位ごとの正味（違う単位は足さない） */
  net: UnitQuantity[];
  /** 総重量。選んだ行がすべて kg で、合計が 0 より大きいときだけ（数量単位の行に「総重量」は無い・0.0 kg は出さない） */
  gross: number | null;
}

/** 小数の浮動誤差を出さないため 1/100 単位の整数で足す（重量は小数 2 位まで） */
function sumHundredths(values: number[]): number {
  return values.reduce((acc, v) => acc + Math.round(v * 100), 0) / 100;
}

function num(text: string | undefined): number | null {
  if (!text || !text.trim()) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function summarizeRowSelection(
  items: readonly SlipFormItem[],
  rows: readonly number[],
  products: readonly Pick<Product, 'name' | 'unit'>[],
): RowSelectionSummary {
  const picked = rows.filter(r => r >= 0 && r < items.length).map(r => items[r]);
  const amounts = picked.map(item => num(item.amount)).filter((v): v is number => v !== null);
  const byUnit = new Map<string, number[]>();
  for (const item of picked) {
    const net = num(item.netWeight);
    if (net === null) continue;
    const unit = entryItemUnit(item, products);
    byUnit.set(unit, [...(byUnit.get(unit) ?? []), net]);
  }
  const net = [...byUnit].map(([unit, list]) => ({ unit, quantity: sumHundredths(list) }));
  const allKg = picked.every(item => entryItemUnit(item, products) === 'kg');
  const grosses = picked.map(item => num(item.grossWeight)).filter((v): v is number => v !== null);
  const grossSum = sumHundredths(grosses);
  return {
    rowCount: picked.length,
    amount: amounts.reduce((a, b) => a + b, 0),
    net,
    // 総重量は「入力があって 0 より大きい」ときだけ。正味だけを直接入れた行（総重量 0）で「0.0 kg」を出さない
    gross: allKg && grossSum > 0 ? grossSum : null,
  };
}
