/**
 * 売鉄記録の検収訂正（裁定 258〔仮番〕）の判断を持つ純関数。画面（SalesInspectionSheet）は並べて呼ぶだけ。
 *
 * <p>計算の式は持たない —— 行は {@link calculateLine}、伝票の合計・税は {@link calcSlipTotals}（開単・後端と同じ口径）。
 * ここが持つのは「うち」の行のつなぎ方（Excel の書き方: 抜いた公斤を元の行の重量引へ足す）と、
 * 保存してよいか・確認してよいか・仕切書と合うか、の判断だけ。</p>
 */
import { calculateLine, calcSlipTotals, calcTax } from './calculation';
import { saleDeductionKg } from './productPatch';
import type { PriceTaxMode } from '../types';
import type { InspectionItem, InspectionSlip, InspectionStatement, SaleCorrectionLine } from '../api/salesRecords';

/** 1 枚の伝票の行の上限（後端 MAX_ITEMS_PER_SLIP と同じ） */
export const MAX_LINES = 7;

/** 画面で持つ 1 行。「うち」の行は gross/empty を持たず、抜いた公斤 w だけを持つ */
export interface DraftLine {
  key: string;
  itemId: number | null;
  productId: number | null;
  name: string;
  gross: number | null;
  empty: number | null;
  /** 「うち」の行の公斤（元の行から抜いた分） */
  w: number | null;
  /** 旧いダスト率（5% の伝票など）。「引き」を打ち直したら 0 */
  dustRate: number;
  /** この行自身の引き（kg）。うちで抜いた分は含めない */
  ded: number;
  price: number | null;
  mode: PriceTaxMode;
  /** 「うち」の行なら元の行の key */
  splitOf: string | null;
}

const n = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? 0 : v);
const r2 = (v: number) => Math.round(v * 100) / 100;

let keySeq = 0;
export function newLineKey(): string {
  keySeq += 1;
  return `n${keySeq}`;
}

/** 後端の明細を画面の行へ。元の行の重量引から「うち」で抜いた公斤を引いて、その行自身の引きにする */
export function fromSlipItems(items: InspectionItem[]): DraftLine[] {
  const sorted = [...items].sort((a, b) => n(a.lineNo) - n(b.lineNo));
  const keyOf = (it: InspectionItem, i: number) => (it.id != null ? `i${it.id}` : `x${i}`);
  const byLineNo = new Map<number, string>();
  sorted.forEach((it, i) => { if (it.lineNo != null) byLineNo.set(it.lineNo, keyOf(it, i)); });
  const childKg = new Map<number, number>();
  for (const it of sorted) {
    if (it.splitOfLineNo != null) {
      const base = n(it.grossWeight) - n(it.emptyWeight);
      if (base > 0) childKg.set(it.splitOfLineNo, n(childKg.get(it.splitOfLineNo)) + base);
    }
  }
  return sorted.map((it, i) => {
    const isChild = it.splitOfLineNo != null && byLineNo.has(it.splitOfLineNo);
    const common = {
      key: keyOf(it, i),
      itemId: it.id ?? null,
      productId: it.productId ?? null,
      name: it.productName ?? '',
      dustRate: n(it.dustRate),
      price: it.unitPrice ?? null,
      mode: (it.priceTaxMode === 'INCL' ? 'INCL' : 'EXCL') as PriceTaxMode,
    };
    if (isChild) {
      return { ...common, gross: null, empty: null, w: r2(n(it.grossWeight) - n(it.emptyWeight)),
        ded: n(it.weightDeduction), splitOf: byLineNo.get(it.splitOfLineNo as number) ?? null };
    }
    return { ...common, gross: it.grossWeight ?? null, empty: it.emptyWeight ?? null, w: null,
      ded: r2(n(it.weightDeduction) - n(it.lineNo != null ? childKg.get(it.lineNo) : 0)), splitOf: null };
  });
}

/** 元の行のすぐ下に、その「うち」の行が並ぶ順へ（保存の splitOf は位置で送るので順を固める） */
export function tidy(lines: DraftLine[]): DraftLine[] {
  const parents = lines.filter(l => !l.splitOf || !lines.some(p => p.key === l.splitOf));
  const out: DraftLine[] = [];
  for (const p of parents) {
    out.push(p);
    if (!p.splitOf) for (const c of lines) if (c.splitOf === p.key) out.push(c);
  }
  return out;
}

export const childrenOf = (lines: DraftLine[], parentKey: string) => lines.filter(l => l.splitOf === parentKey);

/** その行から「うち」で抜いた公斤の合計 */
export function splitOutKg(lines: DraftLine[], parentKey: string): number {
  return r2(childrenOf(lines, parentKey).reduce((a, c) => a + (n(c.w) > 0 ? n(c.w) : 0), 0));
}

/** 重量（元の行は 総重量−空車−うちで抜いた分・うちの行は抜いた公斤） */
export function lineWeight(lines: DraftLine[], l: DraftLine): number {
  if (l.splitOf) return n(l.w);
  return r2(n(l.gross) - n(l.empty) - splitOutKg(lines, l.key));
}

/** net は開単と同じく 0 で止めた値（金額はこれで計算）。rawNet は止めない値 —— 後端はマイナスの正味を保存で断るので、門と赤字はこちらを見る */
export interface LineResult { dust: number; deduction: number; net: number; rawNet: number; amount: number }

/** 行の計算は開単と同じ calculateLine（うちの行は 総重量=w・空車=0 で送るので同じ形で計算する） */
export function computeLine(lines: DraftLine[], l: DraftLine): LineResult {
  const gross = l.splitOf ? n(l.w) : n(l.gross);
  const empty = l.splitOf ? 0 : n(l.empty);
  const weightDeduction = r2(n(l.ded) + (l.splitOf ? 0 : splitOutKg(lines, l.key)));
  const r = calculateLine(gross, empty, n(l.dustRate), weightDeduction, n(l.price));
  const rawNet = r2(gross - empty - r.dustDeduction - weightDeduction);
  return { dust: r.dustDeduction, deduction: r2(r.dustDeduction + n(l.ded)), net: r.netWeight, rawNet, amount: r.amount };
}

/** 伝票の合計（税込）と税。旧い内税の売り（税率 NULL）は金額の和がそのまま合計 */
export function computeSlipTotals(lines: DraftLine[], taxRate: number | null): { total: number; tax: number; net: number } {
  let excl = 0; let incl = 0; let net = 0;
  for (const l of lines) {
    const r = computeLine(lines, l);
    net += r.net;
    if (l.mode === 'INCL') incl += r.amount; else excl += r.amount;
  }
  if (taxRate == null) {
    const sum = excl + incl;
    return { total: sum, tax: calcTax(sum), net: r2(net) };
  }
  const t = calcSlipTotals('SALE', excl, taxRate, incl);
  return { total: t.totalAmount, tax: t.taxAmount, net: r2(net) };
}

export type SaveBlock = 'noName' | 'noPrice' | 'negative' | 'tooMany' | 'empty';

/** 保存してはいけない理由（null＝保存してよい）。正味がマイナスは保存もしない（口径 15） */
export function saveBlock(lines: DraftLine[]): SaveBlock | null {
  if (lines.length === 0) return 'empty';
  if (lines.length > MAX_LINES) return 'tooMany';
  if (lines.some(l => !l.name.trim())) return 'noName';
  if (lines.some(l => l.price == null)) return 'noPrice';
  if (lines.some(l => computeLine(lines, l).rawNet < 0)) return 'negative';
  return null;
}

/** PUT の本文。splitOf は保存する配列の 1 始まりの位置 */
export function toRequestLines(input: DraftLine[]): SaleCorrectionLine[] {
  const lines = tidy(input);
  const pos = new Map(lines.map((l, i) => [l.key, i + 1]));
  return lines.map(l => ({
    itemId: l.itemId,
    productId: l.productId,
    productName: l.name.trim(),
    grossWeight: l.splitOf ? n(l.w) : n(l.gross),
    emptyWeight: l.splitOf ? 0 : n(l.empty),
    dustRate: n(l.dustRate),
    ownDeduction: n(l.ded),
    unitPrice: n(l.price),
    priceTaxMode: l.mode,
    splitOf: l.splitOf ? pos.get(l.splitOf) ?? null : null,
  }));
}

/** 「引き」の欄に打った kg を行へ: 旧いダスト率は捨て、打った値をその行自身の引きにする */
export function withDeduction(l: DraftLine, kg: number): DraftLine {
  return { ...l, dustRate: 0, ded: kg };
}

/** 売りの控除の候補（商品の「売りの控除 %」・10kg 単位・裁定 124）。押したら入る。無ければ null */
export function deductionSuggestion(lines: DraftLine[], l: DraftLine, ratePercent: number | null | undefined): number | null {
  if (!(n(ratePercent) > 0)) return null;
  const w = lineWeight(lines, l);
  const kg = saleDeductionKg(w, 0, n(ratePercent));
  return kg > 0 && kg !== computeLine(lines, l).deduction ? kg : null;
}

/** 1t 以上の行に旧い 5% の引きが残っているか（買主の検収は 1% が多い・口径 3 の注意） */
export function looksLikeFivePercent(lines: DraftLine[], l: DraftLine): boolean {
  const d = computeLine(lines, l).deduction;
  const w = lineWeight(lines, l);
  return d > 0 && w >= 1000 && Math.abs(d - w * 0.05) <= 1;
}

// ===== 状態 =====

export type SlipState = 'legacy' | 'locked' | 'unposted' | 'checked' | 'negative' | 'open';

export function slipState(s: InspectionSlip, lines: DraftLine[]): SlipState {
  if (s.legacy) return 'legacy';
  if (s.lock) return 'locked';
  if (s.status === 'LEDGER_CONFIRMED') return 'locked';
  if (s.checkedAt) return 'checked';
  if (!s.inSales) return 'unposted';
  if (lines.some(l => computeLine(lines, l).rawNet < 0)) return 'negative';
  return 'open';
}

/** 直してよいか（錠・確認済・旧い仕入名義は直せない） */
export const editable = (state: SlipState) => state === 'open' || state === 'unposted' || state === 'negative';
/** 確認してよいか（売上に入っている・正味マイナスなし・まだ確認していない） */
export const checkable = (state: SlipState) => state === 'open';

// ===== 組（日 × 買主）と仕切書 =====

export const dateOf = (iso: string) => (iso ?? '').slice(0, 10);
export const groupKey = (date: string, customerId: number | null) => `${date}|${customerId ?? 0}`;

export interface SlipGroup { key: string; date: string; customerId: number | null; customerName: string; slips: InspectionSlip[] }

/** 日 × 買主の組へ（新しい日が上・同じ日は買主名順・中は伝票番号順） */
export function groupSlips(slips: InspectionSlip[]): SlipGroup[] {
  const map = new Map<string, SlipGroup>();
  for (const s of slips) {
    const date = dateOf(s.transactionDate);
    const key = groupKey(date, s.customerId);
    let g = map.get(key);
    if (!g) { g = { key, date, customerId: s.customerId, customerName: s.customerName ?? '', slips: [] }; map.set(key, g); }
    g.slips.push(s);
  }
  const out = [...map.values()];
  for (const g of out) g.slips.sort((a, b) => n(a.slipNo) - n(b.slipNo));
  return out.sort((a, b) => (a.date === b.date ? a.customerName.localeCompare(b.customerName, 'ja') : a.date < b.date ? 1 : -1));
}

export function statementFor(statements: InspectionStatement[], date: string, customerId: number | null): number | null {
  if (customerId == null) return null;
  const st = statements.find(s => dateOf(s.date) === date && s.customerId === customerId);
  return st ? Number(st.total) : null;
}

export type StatementMatch = 'none' | 'ok' | 'frac' | 'ng';

/** 仕切書の合計と系統の合計: 1 円も違わない＝ok・10 円以内＝端数（frac）・それ以上＝ng（口径 1・14） */
export function statementMatch(statement: number | null, systemTotal: number): StatementMatch {
  if (statement == null) return 'none';
  const d = Math.abs(statement - systemTotal);
  if (d === 0) return 'ok';
  return d <= 10 ? 'frac' : 'ng';
}

// ===== 当社の計量との差 =====

/** 初めて直す前の当社の正味の合計。写しが無ければ null（0 と言わない・口径 ③） */
export function baselineNet(baselineJson: string | null): number | null {
  if (!baselineJson) return null;
  try {
    const rows = JSON.parse(baselineJson) as { netWeight?: number | string | null }[];
    if (!Array.isArray(rows)) return null;
    return r2(rows.reduce((a, r) => a + n(r.netWeight == null ? null : Number(r.netWeight)), 0));
  } catch {
    return null;
  }
}

export interface BaselineLine { productName: string; net: number; unitPrice: number | null; amount: number | null }

export function baselineLines(baselineJson: string | null): BaselineLine[] {
  if (!baselineJson) return [];
  try {
    const rows = JSON.parse(baselineJson) as Record<string, unknown>[];
    if (!Array.isArray(rows)) return [];
    const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
    return rows.map(r => ({ productName: String(r.productName ?? ''), net: n(num(r.netWeight)),
      unitPrice: num(r.unitPrice), amount: num(r.amount) }));
  } catch {
    return [];
  }
}

// ===== 前回の単価 =====

/** 同じ買主・同じ品名で、この伝票より前の最後の単価（同じ税区分へ換算しない・区分が違えば拾わない） */
export function lastPrice(slips: InspectionSlip[], current: InspectionSlip, name: string, mode: PriceTaxMode): number | null {
  const want = name.trim();
  if (!want || current.customerId == null) return null;
  let best: { date: string; no: number; price: number } | null = null;
  for (const s of slips) {
    if (s.slipId === current.slipId || s.customerId !== current.customerId) continue;
    const date = s.transactionDate ?? '';
    const before = date < (current.transactionDate ?? '') || (date === current.transactionDate && n(s.slipNo) < n(current.slipNo));
    if (!before) continue;
    for (const it of s.items) {
      if ((it.productName ?? '').trim() !== want || it.unitPrice == null) continue;
      if ((it.priceTaxMode === 'INCL' ? 'INCL' : 'EXCL') !== mode) continue;
      if (!best || date > best.date || (date === best.date && n(s.slipNo) > best.no)) best = { date, no: n(s.slipNo), price: it.unitPrice };
    }
  }
  return best ? best.price : null;
}

// ===== 数の欄（式も打てる） =====

function calcExpr(s: string): number | undefined {
  let i = 0;
  const prim = (): number => {
    if (s[i] === '(') { i++; const v = expr(); if (s[i] !== ')') throw new Error('paren'); i++; return v; }
    if (s[i] === '-') { i++; return -prim(); }
    const m = /^(\d+(\.\d+)?|\.\d+)/.exec(s.slice(i));
    if (!m) throw new Error('num');
    i += m[0].length;
    return Number(m[0]);
  };
  const term = (): number => {
    let v = prim();
    for (;;) {
      if (s[i] === '*') { i++; v *= prim(); } else if (s[i] === '/') { i++; v /= prim(); } else return v;
    }
  };
  const expr = (): number => {
    let v = term();
    for (;;) {
      if (s[i] === '+') { i++; v += term(); } else if (s[i] === '-') { i++; v -= term(); } else return v;
    }
  };
  try {
    const v = expr();
    if (i < s.length || !Number.isFinite(v)) return undefined;
    return r2(v);
  } catch {
    return undefined;
  }
}

/**
 * 数の欄に打った文字を数へ。全角・カンマ・円・kg を落とし、+ − × ÷ とかっこの式も計算する。
 * 空＝null・読めない＝undefined（画面は赤枠にして値を変えない）。
 */
export function parseNumberInput(raw: string): { value: number | null | undefined; expression: boolean } {
  const s = String(raw ?? '')
    .replace(/[０-９．－＋＊／（）＝]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[×xX]/g, '*').replace(/÷/g, '/')
    .replace(/[,，\s¥円]|kg/gi, '').replace(/^=/, '');
  if (s === '') return { value: null, expression: false };
  if (/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return { value: Number(s), expression: false };
  return { value: calcExpr(s), expression: true };
}

export type NetEditNote = { kind: 'deduction'; kg: number; weight: number } | { kind: 'weight'; kg: number } | null;

/**
 * 正味の欄に買主の正味を打った: 重量以下なら差を引きにする（総重量・空車は動かさない）。
 * 重量より大きい・計量の数が無い行は重量そのものを正味にする（元の行は 総重量=正味＋うちの分・空車=0）。
 * 何をしたかを note で返す（画面が一言で名乗る）。
 */
export function setNet(lines: DraftLine[], l: DraftLine, v: number | null): { line: DraftLine; note: NetEditNote } {
  if (v == null) return { line: { ...l, dustRate: 0, ded: 0 }, note: null };
  const r = computeLine(lines, l);
  if (v === r.rawNet) return { line: l, note: null };
  const w = lineWeight(lines, l);
  const hasScale = l.splitOf ? n(l.w) > 0 : n(l.gross) > 0 || n(l.empty) > 0;
  if (v <= w && (hasScale || r.deduction > 0)) {
    const kg = r2(w - v);
    return { line: withDeduction(l, kg), note: { kind: 'deduction', kg, weight: w } };
  }
  if (l.splitOf) return { line: { ...l, w: v, dustRate: 0, ded: 0 }, note: { kind: 'weight', kg: v } };
  return { line: { ...l, gross: r2(v + splitOutKg(lines, l.key)), empty: 0, dustRate: 0, ded: 0 }, note: { kind: 'weight', kg: v } };
}
