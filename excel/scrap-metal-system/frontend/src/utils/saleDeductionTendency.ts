/**
 * 売鉄記録 G「買主の引き方」（裁定 282〔仮番〕）の判断を持つ純関数。画面（SalesInspectionSheet）は並べて呼ぶだけ。
 *
 * <p>重量引の下の 1 行（席は常に 20px・111）に何を書くか、黄色にするか、だけを決める。<b>参考だけ</b>:
 * 何も入れない・何も止めない（保存・確認・印刷はこの判断を見ない・裁定 124）。
 * 買主・品名の寄せ方は後端の 1 か所（{@code SaleTendencyKeys}）。前端は聞いた品名の字のまま当てる。</p>
 */
import { computeLine, lineWeight, type DraftLine } from './saleInspection';
import type { BuyerDeductionTendency, DeductionTendencyResult } from '../api/saleDeductionTendency';
import type { TranslationKey } from '../i18n/types';

/** これより少ない回数では「いつも」の数字を出さない・黄色にしない */
export const MIN_ROUNDS = 3;
/** 今回がこれだけ最大を超えたら黄色（表示の 0.1% 刻みで同じに見える差では黄色にしない） */
export const OVER_MARGIN = 0.05;

/** 読み込みの状態。品名を足した分を読み直している間は前の ok のまま（前の数字を見せる・足した品名は返るまで席だけ） */
export type TendencyLoad =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ok'; data: DeductionTendencyResult };

export type TendencyHint =
  | { kind: 'blank' }
  | { kind: 'error' }
  | { kind: 'newBuyer' }
  | { kind: 'none'; name: string }
  | { kind: 'few'; name: string; count: number }
  | { kind: 'usual'; name: string; count: number; median: number; max: number; excluded: number }
  | { kind: 'over'; name: string; rate: number; count: number; median: number; max: number; excluded: number };

/** 今回の行の引き率（%）。重量引 ÷ その行の重量 × 100。重量が 0 以下なら null */
export function lineRatePercent(lines: DraftLine[], l: DraftLine): number | null {
  const w = lineWeight(lines, l);
  if (!(w > 0)) return null;
  return (computeLine(lines, l).deduction * 100) / w;
}

/** 聞く品名（空でない・重ねない・並びは固定 —— 並びが変わっただけで読み直さない） */
export function tendencyProducts(lineSets: DraftLine[][]): string[] {
  const set = new Set<string>();
  for (const lines of lineSets) for (const l of lines) { const n = l.name.trim(); if (n) set.add(n); }
  return [...set].sort();
}

/** 1 行の参考。品名が空なら何も書かない（席だけ残る） */
export function tendencyHint(load: TendencyLoad | null, name: string, rate: number | null): TendencyHint {
  const n = name.trim();
  if (!n || load == null || load.status === 'loading') return { kind: 'blank' };
  // 読めなかったときは「0 回」「記録なし」と書かない（読めないことと、無いことを混ぜない）
  if (load.status === 'error') return { kind: 'error' };
  const p = load.data.products.find(x => x.name === n);
  if (!p) return { kind: 'blank' }; // 足したばかりの品名（読み直しの途中）
  if (!load.data.buyerKnown) return { kind: 'newBuyer' };
  if (p.count === 0 || p.median == null || p.max == null) return { kind: 'none', name: n };
  if (p.count < MIN_ROUNDS) return { kind: 'few', name: n, count: p.count };
  const base = { name: n, count: p.count, median: p.median, max: p.max, excluded: p.excluded };
  if (rate != null && rate > p.max + OVER_MARGIN) return { kind: 'over', rate, ...base };
  return { kind: 'usual', ...base };
}

const pct = (v: number) => v.toFixed(1);

type Msg = { key: TranslationKey; params: Record<string, string | number> };

/**
 * 画面の字（i18n の鍵と差し込む値）。warn は黄色。detail は黄色のとき指を載せると出す「いつも」の全文、
 * excluded は 20% を超えて数えなかった行（指を載せた時に「n 行は数えていません」と言えるように）
 */
export function tendencyMessage(h: TendencyHint): (Msg & { warn: boolean; excluded: number; detail: Msg | null }) | null {
  const plain = (key: TranslationKey, params: Record<string, string | number> = {}) => ({ key, params, warn: false, excluded: 0, detail: null });
  switch (h.kind) {
    case 'blank': return null;
    case 'error': return plain('salesInspection.tendency.error');
    case 'newBuyer': return plain('salesInspection.tendency.newBuyer');
    case 'none': return plain('salesInspection.tendency.none', { name: h.name });
    case 'few': return plain('salesInspection.tendency.few', { name: h.name, count: h.count });
    case 'usual': return { ...usual(h), warn: false, excluded: h.excluded, detail: null };
    case 'over': return { key: 'salesInspection.tendency.over', params: { rate: pct(h.rate), median: pct(h.median) }, warn: true, excluded: h.excluded, detail: usual(h) };
  }
}

function usual(h: { name: string; count: number; median: number; max: number }): Msg {
  return { key: 'salesInspection.tendency.usual', params: { name: h.name, median: pct(h.median), count: h.count, max: pct(h.max) } };
}

// ===== 買主の札の下 2 行（草稿 G・裁定 282〔仮番〕） =====

/** 買主の札の読み込み。買主の顔ぶれが変わって読み直す間は前の ok のまま（札ごとに、まだ無い買主だけ空） */
export type BuyerTendencyLoad =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ok'; data: BuyerDeductionTendency[] };

/** 札の 1 行。name は太字で前に出す品名（無ければ字だけ）・title は指を載せた時の全文 */
export type BuyerTendencyLine = Msg & { name?: string; title?: Msg };

/**
 * 札の下 2 行（席は常に 2 行ぶん・111）。何を書くかだけを決める —— 参考だけで、何も入れない・止めない（124）。
 * 読めなければ 1 行目に「読み込めませんでした」（「記録なし」と混ぜない）・error が true なら画面は「もう一度読む」を添える。
 */
export function buyerTendencyLines(load: BuyerTendencyLoad | null, customerId: number): { lines: [BuyerTendencyLine | null, BuyerTendencyLine | null]; error: boolean } {
  if (load == null || load.status === 'loading') return { lines: [null, null], error: false };
  if (load.status === 'error') return { lines: [{ key: 'salesInspection.tendency.card.error', params: {} }, null], error: true };
  const row = load.data.find(r => r.customerId === customerId);
  if (!row) return { lines: [null, null], error: false }; // 顔ぶれが変わって読み直している途中
  const shown = row.products.filter(p => p.count > 0).slice(0, 2);
  if (!row.buyerKnown || shown.length === 0) return { lines: [{ key: 'salesInspection.tendency.card.newBuyer', params: {} }, null], error: false };
  const line = (p: BuyerDeductionTendency['products'][number]): BuyerTendencyLine =>
    p.count >= MIN_ROUNDS && p.median != null && p.max != null
      ? { name: p.name, key: 'salesInspection.tendency.card.usual', params: { median: pct(p.median), count: p.count }, title: usual({ name: p.name, count: p.count, median: p.median, max: p.max }) }
      : { name: p.name, key: 'salesInspection.tendency.card.few', params: { count: p.count } };
  return { lines: [line(shown[0]), shown[1] ? line(shown[1]) : null], error: false };
}

/** YYYY-MM-DD の次の日（札は「今日の分まで」数えるので before に明日を渡す） */
export function dayAfter(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

