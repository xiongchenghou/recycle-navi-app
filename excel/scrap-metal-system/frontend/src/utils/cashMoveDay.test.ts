import { describe, expect, it } from 'vitest';
import type { CashSpentRow } from '../types/cashDaily';
import type { LedgerTableRow } from './cashLedgerTable';
import { addDays, canMoveTo, defaultMoveTarget, moveDateChips, moveGroup, moveGroupNet } from './cashMoveDay';

const row = (o: Partial<LedgerTableRow> & Pick<LedgerTableRow, 'key'>): LedgerTableRow => ({
  kind: 'ledger', outside: null, ledgerId: 1, slipId: 1, slipNo: 1, time: '', customer: '', kana: '', items: '', operator: '',
  paymentMethod: 'CASH', cash: true, slipAmount: 0, stamp: 0, net: 0, version: 1, mismatchSlipAmount: null,
  extra: false, edited: false, crossDay: false, hints: [], expenseId: null, locked: false, expenseHistory: [], ...o,
});
const spent = (slipId: number, head?: number): CashSpentRow => ({
  ledgerId: slipId + 9000, slipId, slipNo: slipId, time: '', customerName: '', itemsSummary: '', operatorName: '', paymentMethod: 'CASH',
  ledgerAmount: 0, stampDeduction: 0, amount: 0, ...(head !== undefined ? { bundle: { headSlipId: head, size: 2, bundleTotal: 0 } } : {}),
});

describe('別の日へ移す（第 7 批）の範囲', () => {
  it('暦の足し算は月・年をまたぐ', () => {
    expect(addDays('2026-10-01', -1)).toBe('2026-09-30');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
  });

  it('今日まで・31 日前まで・同じ日と未来は不可（サーバと同じ境目）', () => {
    const today = '2026-10-18';
    expect(canMoveTo('2026-10-18', '2026-10-17', today)).toBe(true);
    expect(canMoveTo('2026-10-17', '2026-10-18', today)).toBe(true);    // 前の日から今日へ
    expect(canMoveTo('2026-10-18', '2026-10-18', today)).toBe(false);   // 同じ日
    expect(canMoveTo('2026-10-17', '2026-10-19', today)).toBe(false);   // 未来
    expect(canMoveTo('2026-10-18', '2026-09-17', today)).toBe(true);    // ちょうど 31 日前
    expect(canMoveTo('2026-10-18', '2026-09-16', today)).toBe(false);   // 32 日前
    expect(canMoveTo('2026-10-18', '', today)).toBe(false);
  });

  it('早押しは元の日の 3 日前〜前日と翌日（今日まで）。既定は前日', () => {
    expect(moveDateChips('2026-10-18', '2026-10-18')).toEqual(['2026-10-15', '2026-10-16', '2026-10-17']);
    expect(moveDateChips('2026-10-10', '2026-10-18')).toEqual(['2026-10-07', '2026-10-08', '2026-10-09', '2026-10-11']);
    expect(defaultMoveTarget('2026-10-18', '2026-10-18')).toBe('2026-10-17');
    // 元の日が 31 日前ちょうど: 前日は範囲外なので既定なし・翌日だけ
    expect(defaultMoveTarget('2026-09-17', '2026-10-18')).toBeNull();
    expect(moveDateChips('2026-09-17', '2026-10-18')).toEqual(['2026-09-18']);
  });
});

describe('一緒に移る行（続き伝票の束）', () => {
  const rows = [
    row({ key: 'l1', ledgerId: 1, slipId: 11, net: 47_800 }),
    row({ key: 'l2', ledgerId: 2, slipId: 12, net: 45_000 }),
    row({ key: 'l3', ledgerId: 3, slipId: 13, net: 9_000 }),
    row({ key: 'e9', kind: 'outside', outside: 'EXPENSE', ledgerId: null, slipId: null, expenseId: 9, cash: false, net: 4_320 }),
  ];
  it('同じ束の行をまとめ、実付額を足す（印紙はもう引いてある）', () => {
    const group = moveGroup(rows, rows[1], [spent(11, 11), spent(12, 11), spent(13)]);
    expect(group.map(r => r.key)).toEqual(['l1', 'l2']);
    expect(moveGroupNet(group)).toBe(92_800);
  });
  it('束でない・③ の行に無い・経費はその行だけ', () => {
    expect(moveGroup(rows, rows[2], [spent(11, 11), spent(12, 11), spent(13)]).map(r => r.key)).toEqual(['l3']);
    expect(moveGroup(rows, rows[2], []).map(r => r.key)).toEqual(['l3']);
    expect(moveGroup(rows, rows[3], [spent(11, 11)]).map(r => r.key)).toEqual(['e9']);
  });
});
