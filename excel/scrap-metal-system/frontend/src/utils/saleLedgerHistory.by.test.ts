import { describe, expect, it } from 'vitest';
import type { HistoryEvent } from '../api/salesRecords';
import { historyLines, type HistoryFormat } from './saleLedgerHistory';
import type { LedgerPayment } from './saleLedger';

/**
 * 仕切の経緯（#1570）の「誰が」: どの種類の行も、後端が渡した人（入金は記録した人）をそのまま持つ。
 * 既存の試験は訂正と入金の行の by を見ておらず、null に落としても通っていた（変異検査 2026-11-18）。
 * 「誰が直したか」「誰が入金を付けたか」が消えると、経緯は後で確かめる役に立たない。
 */
const f: HistoryFormat = { kg: v => v.toFixed(1), price: v => String(v), yen: v => `¥${v}`, lineName: (n, l) => `${n}#${l}` };

const pay = (over: Partial<LedgerPayment> = {}): LedgerPayment => ({
  paymentId: 1, paymentDate: '2026-11-12', method: 'BANK_TRANSFER', allocated: 539759, amount: 539759, operatorName: '入金した人', notes: null, slipIds: [10], ...over,
});

describe('historyLines: 行ごとの「誰が」', () => {
  const events: HistoryEvent[] = [
    { kind: 'audit', at: '2026-11-09T10:12:00', action: 'CREATE', slipId: 10, slipNo: 100512, by: '作った人' },
    { kind: 'statement', at: '2026-11-10T16:02:00', total: 539759, by: '合計を入れた人' },
    { kind: 'correct', at: '2026-11-10T16:05:00', slipId: 10, slipNo: 100512, by: '直した人', saves: 2, known: true,
      changes: [{ kind: 'price', name: 'アルミ缶', from: 210, to: 212 }] },
    { kind: 'correct', at: '2026-11-10T17:05:00', slipId: 10, slipNo: 100512, by: '分からず直した人', saves: 1, known: false, changes: [] },
    { kind: 'taxReport', at: '2026-11-11T09:00:00', yearMonth: '2026-11', version: 1, by: '版を作った人' },
  ];

  it('訂正の行（中身が分かる・分からない）は直した人を持つ', () => {
    const out = historyLines(events, { payments: [] }, f);
    expect(out.find(l => l.key === 'saleLedger.hist.correct')?.by).toBe('直した人');
    expect(out.find(l => l.key === 'saleLedger.hist.correctUnknown')?.by).toBe('分からず直した人');
  });

  it('入金の行（全額・一部）は記録した人を持つ', () => {
    const out = historyLines([], { payments: [
      pay(),
      pay({ paymentId: 2, paymentDate: '2026-11-13', amount: 800000, allocated: 100000, operatorName: '一部を入れた人' }),
    ] }, f);
    expect(out.find(l => l.key === 'saleLedger.hist.payment')?.by).toBe('入金した人');
    expect(out.find(l => l.key === 'saleLedger.hist.paymentPart')?.by).toBe('一部を入れた人');
  });

  it('監査・仕切書の合計・税理士資料の版も、それぞれ渡された人', () => {
    const out = historyLines(events, { payments: [] }, f);
    expect(out.find(l => l.key === 'saleLedger.hist.statement')?.by).toBe('合計を入れた人');
    expect(out.find(l => l.key === 'saleLedger.hist.taxReport')?.by).toBe('版を作った人');
    expect(out[0].by).toBe('作った人');
  });

  it('人が分からない行は null（空の名前を作らない）', () => {
    const out = historyLines([{ kind: 'correct', at: '2026-11-10T16:05:00', slipId: 10, slipNo: 1, saves: 1, known: true,
      changes: [{ kind: 'price', name: 'アルミ缶', from: 210, to: 212 }] }], { payments: [pay({ operatorName: null })] }, f);
    expect(out.map(l => l.by)).toEqual([null, null]);
  });
});
