import { describe, expect, it } from 'vitest';
import type { CashReconcile, ReplenishRow } from '../types/cashDaily';
import { SETTLE_CLUE_ROW_MAX, settleClues, type SettleClue, type SettleClueInput } from './cashSettleClues';

const rec = (): CashReconcile => ({
  date: '2026-10-16',
  ledgerSide: { count: 3, amount: 0, cashAmount: 0 },
  slipSide: { count: 4, amount: 0 },
  slipRows: [
    { slipId: 1, slipNo: 100231, customerName: '田中', slipAmount: 12300, slipDate: '2026-10-16', ledgerId: 11, note: '' },
    { slipId: 9, slipNo: 100239, customerName: '加藤', slipAmount: 5000, paidAmount: 5000, slipDate: '2026-10-16', note: '', printedAt: '2026-10-16T16:45:10' },
    { slipId: 8, slipNo: 100238, customerName: '後払', slipAmount: 5000, paidAmount: 0, paymentMethod: 'PAY_LATER', slipDate: '2026-10-16', note: '' },
  ],
  ledgerRows: [
    { ledgerId: 11, slipId: 1, slipNo: 100231, customerName: '田中', amount: 12300, entryDate: '2026-10-16', paymentMethod: 'CASH', edited: false, version: 0 },
    { ledgerId: 12, slipId: 2, slipNo: 100232, customerName: '小林', amount: 58200, stampDeduction: 200, entryDate: '2026-10-16', paymentMethod: 'CASH', edited: false, version: 0 },
    { ledgerId: 13, slipId: 3, slipNo: 100240, customerName: '北陸金属', amount: 12300, entryDate: '2026-10-16', paymentMethod: 'TRANSFER', edited: false, version: 0 },
  ],
  missing: [
    { slipId: 9, slipNo: 100239, customerName: '加藤', slipAmount: 5000, slipDate: '2026-10-16', note: '' },
    { slipId: 8, slipNo: 100238, customerName: '後払', slipAmount: 5000, slipDate: '2026-10-16', note: '' },
  ],
  extra: [], mismatch: [], edited: [], crossDay: [],
});

const top = (id: number, kind: ReplenishRow['kind'], amount: number): ReplenishRow =>
  ({ id, time: '2026-10-16T10:00:00', operator: '山田', delta: {}, amount, kind });

const input = (difference: number | null, over: Partial<SettleClueInput> = {}): SettleClueInput =>
  ({ difference, reconcile: rec(), topRows: [], topCancelled: [], stampCount: 0, shownCountedTotal: 250_000, ...over });

const clues = (s: ReturnType<typeof settleClues>): SettleClue[] => (s.kind === 'clues' ? s.clues : []);
const kinds = (s: ReturnType<typeof settleClues>) => clues(s).map(c => c.kind);

describe('決算台の手がかり（現金日結 v4 PR3）', () => {
  it('差額がまだ無い（④ を数えていない＝null）は灰で待つ、0 は緑「決算できます」（手がかりを出さない）', () => {
    expect(settleClues(input(null))).toEqual({ kind: 'wait' });
    expect(settleClues(input(0))).toEqual({ kind: 'ok' });
    expect(settleClues(input(0, { topRows: [top(1, 'OUT', 0)], stampCount: 3 }))).toEqual({ kind: 'ok' });
  });

  it('a: 差額が負で、未記入の現金伝票と同額なら「この伝票が未記入」を一番先に。後払いの未記入は出さない（出納帳の表と同じ目印）', () => {
    const s = settleClues(input(-5000));
    const first = clues(s)[0];
    expect(first).toEqual({ kind: 'missing', key: 'a-m9', rowKey: 'm9', slipId: 9, slipNo: 100239, customer: '加藤', amount: 5000 });
    expect(clues(s).filter(c => c.kind === 'missing')).toHaveLength(1);
    // 差額が正なら記入漏れでは説明できない（③ に入っていない支払いはあるはずを多くする）
    expect(kinds(settleClues(input(5000)))).not.toContain('missing');
  });

  it('b: 記入済みの現金の行と同額なら「二重記入（差額が正）／伝票を確かめる（負）」、半分なら「入出の逆」。現金でない行は見ない', () => {
    const plus = clues(settleClues(input(12300))).filter(c => c.kind === 'ledger');
    expect(plus).toEqual([{ kind: 'ledger', key: 'b-l11-double', rowKey: 'l11', hint: 'double', slipNo: 100231, customer: '田中', amount: 12300 }]);
    const minus = clues(settleClues(input(-12300))).filter(c => c.kind === 'ledger');
    expect(minus.map(c => c.kind === 'ledger' && c.hint)).toEqual(['checkSlip']);
    const twice = clues(settleClues(input(24600))).filter(c => c.kind === 'ledger');
    expect(twice.map(c => c.kind === 'ledger' && c.hint)).toEqual(['reversed']);
    // 小林は記入額 58,200 − 印紙 200 ＝ 実際の現金 58,000 で見る（伝票合計では当てない）
    expect(kinds(settleClues(input(58200)))).not.toContain('ledger');
    expect(kinds(settleClues(input(58000)))).toContain('ledger');
  });

  it('c: ② の入れる・取り出すの記録と同額なら「② の記録を見る」。両替と取り消した記録は数えない', () => {
    const s = settleClues(input(-3000, { topRows: [top(1, 'OUT', -3000), top(2, 'IN', 3000), top(3, 'EXCHANGE', 3000)] }));
    expect(clues(s).filter(c => c.kind === 'record')).toEqual([
      { kind: 'record', key: 'c-1', recordId: 1, recKind: 'OUT', time: '2026-10-16T10:00:00', amount: 3000 },
      { kind: 'record', key: 'c-2', recordId: 2, recKind: 'IN', time: '2026-10-16T10:00:00', amount: 3000 },
    ]);
    const cancelled = settleClues(input(-3000, { topRows: [top(1, 'OUT', 3000)], topCancelled: [{ id: 1 }] }));
    expect(kinds(cancelled)).not.toContain('record');
    expect(kinds(settleClues(input(-3001, { topRows: [top(1, 'OUT', 3000)] })))).not.toContain('record');
  });

  it('d: 印紙代 ¥200 の n 件分（n ≤ 今日の件数）。正は取り出し忘れ・負は取り出しすぎ。件数を超える倍数・半端・件数 0 は出さない', () => {
    expect(clues(settleClues(input(400, { stampCount: 2 }))).find(c => c.kind === 'stamp'))
      .toEqual({ kind: 'stamp', key: 'd', pieces: 2, amount: 400, over: true });
    expect(clues(settleClues(input(-200, { stampCount: 2 }))).find(c => c.kind === 'stamp'))
      .toEqual({ kind: 'stamp', key: 'd', pieces: 1, amount: 200, over: false });
    expect(kinds(settleClues(input(600, { stampCount: 2 })))).not.toContain('stamp');      // 3 件分 > 今日 2 件
    expect(kinds(settleClues(input(300, { stampCount: 2 })))).not.toContain('stamp');
    expect(kinds(settleClues(input(200, { stampCount: 0 })))).not.toContain('stamp');
  });

  it('e: ④ の表が空（枚数の無い旧い結算・まだ数えていない）なら数え違いを出さない —— ④ の下の目安と同じ線（countedMiscountHints）', () => {
    expect(kinds(settleClues(input(-3000, { reconcile: null, shownCountedTotal: 0 })))).not.toContain('miscount');
    expect(kinds(settleClues(input(-3000, { reconcile: null, shownCountedTotal: 1 })))).toContain('miscount');
  });

  it('e: ④ の数え違い（1 種類の 1〜10 枚分）は札・硬貨ごとに。f: いつもの ② → ③ → ① を最後に必ず', () => {
    const s = clues(settleClues(input(-3000, { reconcile: null })));
    expect(s.filter(c => c.kind === 'miscount')).toEqual([
      { kind: 'miscount', key: 'e-1000', denom: 1000, pieces: 3 },
      { kind: 'miscount', key: 'e-500', denom: 500, pieces: 6 },
    ]);
    expect(s.slice(-3)).toEqual([
      { kind: 'fixed', key: 'f-top', target: 'top' },
      { kind: 'fixed', key: 'f-ledger', target: 'ledger' },
      { kind: 'fixed', key: 'f-init', target: 'init' },
    ]);
    // 当たりの無い差額でも f だけは出る
    expect(kinds(settleClues(input(-7, { reconcile: null })))).toEqual(['fixed', 'fixed', 'fixed']);
  });

  it('順は a → b → c → d → e → f', () => {
    const r = rec();
    r.slipRows.push({ slipId: 20, slipNo: 100250, customerName: '印紙客', slipAmount: 200, paidAmount: 200, slipDate: '2026-10-16', note: '' });
    r.missing.push({ slipId: 20, slipNo: 100250, customerName: '印紙客', slipAmount: 200, slipDate: '2026-10-16', note: '' });
    r.ledgerRows.push({ ledgerId: 21, slipId: 21, slipNo: 100251, customerName: '小口', amount: 200, entryDate: '2026-10-16', paymentMethod: 'CASH', edited: false, version: 0 });
    const s = settleClues({ difference: -200, reconcile: r, topRows: [top(5, 'OUT', 200)], topCancelled: [], stampCount: 1, shownCountedTotal: 250_000 });
    expect(kinds(s)).toEqual(['missing', 'ledger', 'record', 'stamp', 'miscount', 'fixed', 'fixed', 'fixed']);
  });

  it(`a・b は差額と同額の行が並んでもそれぞれ ${SETTLE_CLUE_ROW_MAX} 件まで`, () => {
    const r = rec();
    for (let i = 0; i < 5; i++) {
      r.slipRows.push({ slipId: 30 + i, slipNo: 100300 + i, customerName: `客${i}`, slipAmount: 700, paidAmount: 700, slipDate: '2026-10-16', note: '' });
      r.missing.push({ slipId: 30 + i, slipNo: 100300 + i, customerName: `客${i}`, slipAmount: 700, slipDate: '2026-10-16', note: '' });
      r.ledgerRows.push({ ledgerId: 40 + i, slipId: 40 + i, slipNo: 100400 + i, customerName: `記${i}`, amount: 700, entryDate: '2026-10-16', paymentMethod: 'CASH', edited: false, version: 0 });
    }
    const s = settleClues({ difference: -700, reconcile: r, topRows: [], stampCount: 0, shownCountedTotal: 250_000 });
    expect(kinds(s).filter(k => k === 'missing')).toHaveLength(SETTLE_CLUE_ROW_MAX);
    expect(kinds(s).filter(k => k === 'ledger')).toHaveLength(SETTLE_CLUE_ROW_MAX);
  });
});
