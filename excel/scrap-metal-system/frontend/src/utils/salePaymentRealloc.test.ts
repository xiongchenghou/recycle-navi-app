import { describe, expect, it } from 'vitest';
import type { ReallocShare } from '../api/salesRecords';
import type { LedgerRow } from './saleLedger';
import { reallocBlockKey, reallocChoice, reallocGroups, reallocSides } from './salePaymentRealloc';

/** 組 1 つ（必要な所だけ埋める） */
function row(key: string, date: string, slips: { id: number; open?: number }[], over: Partial<LedgerRow> = {}): LedgerRow {
  const openSlips = slips.filter(s => (s.open ?? 0) > 0).map(s => ({ slipId: s.id, rest: s.open as number }));
  return {
    key, date, customerId: 7, customerName: '買主', slipIds: slips.map(s => s.id), plates: [], firstName: '鉄', moreNames: 0,
    ourKg: 0, buyerKg: null, diffKg: null, total: 0, statement: null, match: 'none', state: 'done', changed: false, checkableIds: [],
    unpostedCount: 0, pay: openSlips.length ? 'wait' : 'paid', receivableTotal: 0, paid: 0, rest: null, dueDate: null, dueBasis: null,
    dueProvisional: false, overdue: false, payments: [], openSlipIds: openSlips.map(o => o.slipId), openSlips, originals: null, ...over,
  } as LedgerRow;
}
const share = (slipId: number, amount: number, fee = 0, date = '2026-11-01'): ReallocShare =>
  ({ slipId, slipNo: slipId + 1000, date, shipmentId: slipId + 500, amount, ...(fee ? { fee } : {}) });

describe('reallocGroups: 移せる組と、この入金が今入れている額', () => {
  it('今の充て先の組は残 0 でも出し、移す前提で今の分（手数料も）を残へ戻す', () => {
    const rows = [
      row('a', '2026-11-01', [{ id: 1 }]),                // 今この入金で締まっている組（残 0）
      row('b', '2026-11-02', [{ id: 2, open: 30000 }]),   // 本当に入れるはずだった組
      row('c', '2026-11-03', [{ id: 3 }]),                // ほかの入金で締まっている組＝出さない
    ];
    const { groups, outside } = reallocGroups(rows, 7, [share(1, 29340, 660)]);
    expect(groups.map(g => g.key)).toEqual(['a', 'b']);
    expect(groups[0]).toMatchObject({ mine: 29340, feeNow: 660, slips: [{ slipId: 1, rest: 30000 }] });
    expect(groups[1]).toMatchObject({ mine: 0, slips: [{ slipId: 2, rest: 30000 }] });
    expect(outside).toEqual([]);
  });

  it('ほかの買主の組・確定前の組は出さない／一覧に無い充て先は outside', () => {
    const rows = [
      row('x', '2026-11-01', [{ id: 9, open: 5000 }], { customerId: 8 }),
      row('y', '2026-11-02', [{ id: 10, open: 5000 }], { state: 'wait' }),
      row('z', '2026-11-03', [{ id: 11, open: 5000 }]),
    ];
    const { groups, outside } = reallocGroups(rows, 7, [share(11, 1000), share(99, 2000)]);
    expect(groups.map(g => g.key)).toEqual(['z']);
    expect(groups[0].slips).toEqual([{ slipId: 11, rest: 6000 }]);
    expect(outside.map(s => s.slipId)).toEqual([99]);
  });
});

describe('reallocChoice: 選んだ組へ並べた順に充てた見通し', () => {
  const rows = [row('a', '2026-11-01', [{ id: 1 }]), row('b', '2026-11-02', [{ id: 2, open: 30000 }]), row('c', '2026-11-03', [{ id: 3, open: 10000 }])];
  const { groups } = reallocGroups(rows, 7, [share(1, 30000)]);
  it('入りきらなければ over（組を足させる）', () => {
    const c = reallocChoice(25000, groups.filter(g => g.key === 'c'));
    expect(c.over).toBe(15000);
    expect(c.shortfall).toBe(0);
  });
  it('少なければ shortfall・手数料は 1 組だけ', () => {
    const one = reallocChoice(29340, groups.filter(g => g.key === 'b'));
    expect(one).toMatchObject({ over: 0, shortfall: 660, feeAllowed: true });
    expect(one.plan).toEqual([{ slipId: 2, amount: 29340 }]);
    const two = reallocChoice(30000, groups.filter(g => g.key !== 'a'));
    expect(two).toMatchObject({ over: 0, shortfall: 10000, feeAllowed: false });
    expect(two.slipIds).toEqual([2, 3]);
  });
});

describe('reallocSides: 前と後（組ごと）', () => {
  it('前は今の充て先・後は見通し。手数料は選んだ時だけ残の伝票へ', () => {
    const rows = [row('a', '2026-11-01', [{ id: 1 }]), row('b', '2026-11-02', [{ id: 2, open: 20000 }, { id: 4, open: 10000 }])];
    const { groups, outside } = reallocGroups(rows, 7, [share(1, 29340, 660)]);
    const choice = reallocChoice(29340, groups.filter(g => g.key === 'b'));
    const s = reallocSides(groups, outside, choice, 660);
    expect(s.before).toEqual([{ key: 'a', date: '2026-11-01', amount: 29340, fee: 660 }]);
    expect(s.after).toEqual([{ key: 'b', date: '2026-11-02', amount: 29340, fee: 660 }]);
    expect(s.same).toBe(false);
    expect(reallocSides(groups, outside, choice, 0).after).toEqual([{ key: 'b', date: '2026-11-02', amount: 29340, fee: 0 }]);
  });
  it('今と同じ充て方は same（押しても何も変わらない）', () => {
    const rows = [row('a', '2026-11-01', [{ id: 1 }])];
    const { groups, outside } = reallocGroups(rows, 7, [share(1, 29340, 660)]);
    const choice = reallocChoice(29340, groups);
    expect(reallocSides(groups, outside, choice, 660).same).toBe(true);
    expect(reallocSides(groups, outside, choice, 0).same).toBe(false);  // 手数料を外して未収で残す＝変わる
  });
});

describe('reallocBlockKey: 押せない理由は 1 つだけ・優先順', () => {
  const base = { loaded: true, blocked: null, outside: 0, picked: 1, over: 0, shortUnchosen: false, same: false, sending: false };
  it('押せる時は null', () => expect(reallocBlockKey(base)).toBeNull());
  it('後端の理由 → 一覧の外 → 未選択 → 入りきらない → 差額未選択 → 同じ', () => {
    expect(reallocBlockKey({ ...base, blocked: 'x', outside: 1, picked: 0 })).toBe('backend');
    expect(reallocBlockKey({ ...base, outside: 1, picked: 0 })).toBe('outside');
    expect(reallocBlockKey({ ...base, picked: 0, over: 5 })).toBe('pick');
    expect(reallocBlockKey({ ...base, over: 5, shortUnchosen: true })).toBe('over');
    expect(reallocBlockKey({ ...base, shortUnchosen: true, same: true })).toBe('short');
    expect(reallocBlockKey({ ...base, same: true })).toBe('same');
    expect(reallocBlockKey({ ...base, loaded: false })).toBe('loading');
    expect(reallocBlockKey({ ...base, sending: true })).toBe('sending');
  });
});
