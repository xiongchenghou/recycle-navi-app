// 売鉄記録 v7（裁定 261〔仮番〕）: 仕切書 1 枚＝1 行の判断。名前・車番は全部架空。
import { describe, expect, it } from 'vitest';
import type { InspectionItem, InspectionSlip } from '../api/salesRecords';
import { fromSlipItems, groupSlips, type DraftLine } from './saleInspection';
import { auditSentenceKey, ledgerCounts, ledgerFilterHit, ledgerRow, ledgerState, nextOpenKey, ourNetOf } from './saleLedger';

const item = (o: Partial<InspectionItem> = {}): InspectionItem => ({
  id: 1, lineNo: 1, productId: 10, productName: '架空新断', grossWeight: 5210, emptyWeight: 2980, dustRate: 0,
  dustDeduction: 0, weightDeduction: 20, netWeight: 2210, unitPrice: 50, priceTaxMode: 'EXCL', amount: 110500,
  unit: 'kg', splitOfLineNo: null, ...o,
});
const slip = (o: Partial<InspectionSlip> = {}): InspectionSlip => ({
  slipId: 1, slipNo: 91201, transactionDate: '2026-10-14T10:00:00', customerId: 7, customerName: '架空メタル商会',
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 11050, totalAmount: 121550, inSales: true,
  legacy: false, lock: null, checkedAt: null, checkedBy: null, baselineJson: null, items: [item()], ...o,
});
const rowOf = (list: InspectionSlip[], statement: number | null = null, edit?: (id: number, l: DraftLine[]) => DraftLine[]) => {
  const g = groupSlips(list)[0];
  const lines = new Map(list.map(s => [s.slipId, edit ? edit(s.slipId, fromSlipItems(s.items)) : fromSlipItems(s.items)]));
  return ledgerRow(g, id => lines.get(id), statement);
};

describe('ledgerRow', () => {
  it('2 台を 1 行にまとめる: 車番は重ねず、品名は先頭＋他 N、当社 kg は足す', () => {
    const r = rowOf([
      slip(),
      slip({ slipId: 2, slipNo: 91202, plateNo: '5678', items: [item({ id: 2, productName: '架空ダライ粉', netWeight: 1000, grossWeight: 3000, emptyWeight: 2000, weightDeduction: 0 })] }),
      slip({ slipId: 3, slipNo: 91203, plateNo: '1234' }),
    ]);
    expect(r.plates).toEqual(['1234', '5678']);
    expect(r.firstName).toBe('架空新断');
    expect(r.moreNames).toBe(1);
    expect(r.ourKg).toBe(2210 + 1000 + 2210);
    expect(r.slipIds).toEqual([1, 2, 3]);
  });

  it('車番 0 と空は「—」1 つにまとめる', () => {
    expect(rowOf([slip({ plateNo: '0' }), slip({ slipId: 2, plateNo: null })]).plates).toEqual(['—']);
  });

  it('まだ何もしていない組は買主 kg・差を出さない（分からないものを 0 と書かない）', () => {
    const r = rowOf([slip()]);
    expect(r.buyerKg).toBeNull();
    expect(r.diffKg).toBeNull();
    expect(r.state).toBe('wait');
  });

  it('直した組は、当社 kg を写しから・買主 kg を今の明細から取って差を出す', () => {
    const baselineJson = JSON.stringify([{ productName: '架空新断', netWeight: 2210, unitPrice: 50, amount: 110500 }]);
    const r = rowOf([slip({ baselineJson, items: [item({ weightDeduction: 60, netWeight: 2170 })] })]);
    expect(r.changed).toBe(true);
    expect(r.ourKg).toBe(2210);
    expect(r.buyerKg).toBe(2170);
    expect(r.diffKg).toBe(-40);
  });

  it('仕切書が 1 円も違わなければ wait のまま（Enter で確定する）・違えば diff', () => {
    expect(rowOf([slip()], 121550).state).toBe('wait');
    expect(rowOf([slip()], 121550).match).toBe('ok');
    expect(rowOf([slip()], 121545).state).toBe('diff');
    expect(rowOf([slip()], 100000).state).toBe('diff');
  });

  it('合計は今の明細から（打ち直した単価がその場で効く）', () => {
    const r = rowOf([slip()], null, (_id, lines) => lines.map(l => ({ ...l, price: 51 })));
    // 2210 × 51 = 112710 → 外税 11271 → 123981
    expect(r.total).toBe(123981);
  });
});

describe('ledgerState', () => {
  it('上から順に当てる', () => {
    expect(ledgerState(['legacy', 'legacy'], 'none')).toBe('legacy');
    expect(ledgerState(['open', 'unposted'], 'ok')).toBe('unposted');
    expect(ledgerState(['locked', 'legacy'], 'none')).toBe('locked');
    expect(ledgerState(['checked', 'locked'], 'ng')).toBe('done');
    expect(ledgerState(['checked', 'open'], 'ng')).toBe('diff');
    expect(ledgerState(['checked', 'open'], 'frac')).toBe('diff');
    expect(ledgerState(['negative'], 'none')).toBe('wait');
  });
  it('確定した組は仕切書が合っていなくても done（確定は人が決めた）', () => {
    expect(rowOf([slip({ checkedAt: '2026-10-15T09:00:00' })], 1).state).toBe('done');
  });
});

describe('絞り込み', () => {
  it('done は錠の組も含む・fixed は直した組だけ', () => {
    const done = rowOf([slip({ checkedAt: 'x' })]);
    const locked = rowOf([slip({ lock: 'INVOICED' })]);
    const fixed = rowOf([slip({ baselineJson: JSON.stringify([{ productName: 'a', netWeight: 1 }]) })]);
    expect(ledgerFilterHit(locked, 'done')).toBe(true);
    expect(ledgerFilterHit(done, 'done')).toBe(true);
    expect(ledgerFilterHit(done, 'fixed')).toBe(false);
    expect(ledgerFilterHit(fixed, 'fixed')).toBe(true);
    expect(ledgerCounts([done, locked, fixed])).toEqual({ all: 3, wait: 1, diff: 0, done: 2, payWait: 0, paid: 0, fixed: 1, unposted: 0, noOriginal: 0 });
  });

  it('原本なしは「確定した組で原本 0 枚」だけ。結びが分からない間は 0 件と言わず、仕切待ちの組は数えない', () => {
    const g = (list: InspectionSlip[]) => groupSlips(list)[0];
    const lines = (list: InspectionSlip[]) => { const m = new Map(list.map(s => [s.slipId, fromSlipItems(s.items)])); return (id: number) => m.get(id); };
    const doneList = [slip({ checkedAt: 'x' }), slip({ slipId: 2, slipNo: 91202, checkedAt: 'x' })];
    const waitList = [slip({ slipId: 3, slipNo: 91203, customerId: 8, customerName: '架空スチール' })];
    const row = (list: InspectionSlip[], bySlip: Map<number, number[]> | null | undefined) =>
      ledgerRow(g(list), lines(list), null, bySlip === undefined ? {} : { originalsBySlip: bySlip });

    // 結びが届いていない（旧い後端・読み込み前）: 枚数は null。「原本なし」に数えない
    const unknown = row(doneList, undefined);
    expect(unknown.originals).toBeNull();
    expect(ledgerFilterHit(unknown, 'noOriginal')).toBe(false);
    expect(row(doneList, null).originals).toBeNull();

    // 確定済みで 0 枚 → 原本なし
    const none = row(doneList, new Map());
    expect(none.originals).toBe(0);
    expect(ledgerFilterHit(none, 'noOriginal')).toBe(true);

    // 1 枚が 2 台に結ばれていても 1 枚。在れば原本なしではない
    const has = row(doneList, new Map([[1, [50]], [2, [50, 51]]]));
    expect(has.originals).toBe(2);
    expect(ledgerFilterHit(has, 'noOriginal')).toBe(false);

    // 仕切待ち（まだ確定していない）は 0 枚でも催促しない
    const wait = row(waitList, new Map());
    expect(wait.originals).toBe(0);
    expect(ledgerFilterHit(wait, 'noOriginal')).toBe(false);

    expect(ledgerCounts([unknown, none, has, wait]).noOriginal).toBe(1);
  });

  it('次に手を付ける組は今の組の次から一周して探す', () => {
    const rows = [
      { ...rowOf([slip()]), key: 'a' },
      { ...rowOf([slip({ checkedAt: 'x' })]), key: 'b' },
      { ...rowOf([slip()], 1), key: 'c' },
    ];
    expect(nextOpenKey(rows, null)).toBe('a');
    expect(nextOpenKey(rows, 'a')).toBe('c');
    expect(nextOpenKey(rows, 'c')).toBe('a');
    expect(nextOpenKey([rows[1]], 'b')).toBeNull();
  });
});

describe('ourNetOf / auditSentenceKey', () => {
  it('写しが無ければ今の明細の正味を足す', () => {
    expect(ourNetOf(slip({ items: [item(), item({ id: 2, netWeight: 10.25 })] }))).toBe(2220.25);
  });
  it('検収の操作は文の鍵へ・知らない操作は null', () => {
    expect(auditSentenceKey('SALE_CORRECT')).toBe('saleLedger.audit.correct');
    expect(auditSentenceKey('SALE_CHECK')).toBe('saleLedger.audit.check');
    expect(auditSentenceKey('SALE_TAX_ACK')).toBe('saleLedger.audit.taxAck');
    expect(auditSentenceKey('SOMETHING_NEW')).toBeNull();
  });
});
