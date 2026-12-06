import { describe, expect, it } from 'vitest';
import type { CashReconcile } from '../types/cashDaily';
import {
  LEDGER_NO_FILTER, buildLedgerRows, filterLedgerRows, isCashMissingRow, matchesQuery, nextSort, normalizeForSearch, sortLedgerRows, type LedgerTableRow,
} from './cashLedgerTable';

const rec = (): CashReconcile => ({
  date: '2026-10-16',
  ledgerSide: { count: 3, amount: 0, cashAmount: 0 },
  slipSide: { count: 4, amount: 0 },
  slipRows: [
    { slipId: 1, slipNo: 100231, customerName: '田中', slipAmount: 12300, slipDate: '2026-10-16', ledgerId: 11, note: '' },
    { slipId: 9, slipNo: 100239, customerName: '加藤', slipAmount: 5000, paidAmount: 5000, slipDate: '2026-10-16', note: '', printedAt: '2026-10-16T16:45:10', items: '銅' },
  ],
  ledgerRows: [
    { ledgerId: 11, slipId: 1, slipNo: 100231, customerName: '田中', amount: 12300, entryDate: '2026-10-16', paymentMethod: 'CASH', edited: false, version: 0,
      confirmedAt: '2026-10-16T09:05:00', operatorName: '山田', items: '鉄くず', customerKana: 'タナカ', checked: true },
    { ledgerId: 12, slipId: 2, slipNo: 100232, customerName: '小林', amount: 58200, stampDeduction: 200, entryDate: '2026-10-16', paymentMethod: 'CASH', edited: false, version: 0,
      confirmedAt: '2026-10-16T13:20:00', operatorName: '佐藤', items: '銅線、真鍮', customerKana: 'コバヤシ', slipAmount: 58200 },
    { ledgerId: 13, slipId: 3, slipNo: 100240, customerName: '（株）北陸金属', amount: 182000, entryDate: '2026-10-16', paymentMethod: 'TRANSFER', edited: false, version: 0,
      confirmedAt: '2026-10-16T11:30:00', operatorName: '山田' },
  ],
  missing: [{ slipId: 9, slipNo: 100239, customerName: '加藤', slipAmount: 5000, slipDate: '2026-10-16', note: '' }],
  extra: [], mismatch: [], edited: [], crossDay: [],
});

const byNo = (rows: LedgerTableRow[], no: number) => rows.find(r => r.slipNo === no)!;

describe('cashLedgerTable', () => {
  it('漏記の伝票は missing 行（印刷の時刻・品目）、出納帳は ledger 行（記入の時刻・実際の現金＝記入額−印紙）', () => {
    const rows = buildLedgerRows(rec(), null);
    expect(rows).toHaveLength(4);
    const m = byNo(rows, 100239);
    expect(m.kind).toBe('missing');
    expect(m.time).toBe('16:45');
    expect(m.items).toBe('銅');
    const k = byNo(rows, 100232);
    expect(k.net).toBe(58000);
    expect(k.time).toBe('13:20');
    // 逐単の「確認済み」は v4（大王 2026-10-20）で画面から外した。サーバが checked を送ってきても行へ写さない
    expect('checked' in byNo(rows, 100231)).toBe(false);
    expect(byNo(rows, 100240).cash).toBe(false);
  });

  it('日結に入らない行（販売・経費）は outside 行。現金扱いせず、目印も付けない', () => {
    const r = { ...rec(), outsideRows: [
      { kind: 'SALE' as const, ledgerId: 21, slipId: 8, slipNo: 200008, customerName: '高橋', items: '銅', amount: 5000, paymentMethod: 'CASH', at: '2026-10-16T16:20:00', operatorName: '山田' },
      { kind: 'EXPENSE' as const, expenseId: 4, customerName: '事務用品', items: '紙', amount: 5000, paymentMethod: 'CASH', at: '2026-10-16T13:50:00', operatorName: '佐藤' },
    ] };
    const rows = buildLedgerRows(r, -5000);
    const s = rows.find(x => x.key === 's21')!;
    expect(s).toMatchObject({ kind: 'outside', outside: 'SALE', cash: false, time: '16:20', net: 5000, slipNo: 200008, ledgerId: null });
    expect(rows.find(x => x.key === 'e4')).toMatchObject({ kind: 'outside', outside: 'EXPENSE', customer: '事務用品', items: '紙', slipNo: null });
    expect(rows.filter(x => x.kind === 'outside').every(x => x.hints.length === 0)).toBe(true);
    expect(filterLedgerRows(rows, { query: '', min: '', max: '', chip: 'cash' }).some(x => x.kind === 'outside')).toBe(false);
    expect(filterLedgerRows(rows, { query: '', min: '', max: '', chip: 'sus' }).some(x => x.kind === 'outside')).toBe(false);
    expect(filterLedgerRows(rows, { query: '事務', min: '', max: '', chip: 'all' }).map(x => x.key)).toEqual(['e4']);
  });

  it('第 4 批: 経費の行だけ expenseId・locked・履歴を持つ（販売・出納帳の行は null／false／空）', () => {
    const hist = [{ at: '2026-10-16T14:00:00', by: '山田', beforeAmount: 1200, amount: 1000, reason: '打ち間違い' }];
    const r = { ...rec(), outsideRows: [
      { kind: 'SALE' as const, ledgerId: 21, expenseId: 99, slipId: 8, slipNo: 200008, amount: 5000, paymentMethod: 'CASH', locked: true },
      { kind: 'EXPENSE' as const, expenseId: 4, amount: 1000, paymentMethod: 'CASH', locked: true, history: hist },
      { kind: 'EXPENSE' as const, expenseId: 5, amount: 800, paymentMethod: 'CASH' },
    ] };
    const rows = buildLedgerRows(r, null);
    expect(rows.find(x => x.key === 's21')).toMatchObject({ expenseId: null, locked: false, expenseHistory: [] });
    expect(rows.find(x => x.key === 'e4')).toMatchObject({ expenseId: 4, locked: true, expenseHistory: hist });
    expect(rows.find(x => x.key === 'e5')).toMatchObject({ expenseId: 5, locked: false, expenseHistory: [] });
    expect(rows.filter(x => x.kind !== 'outside').every(x => x.expenseId === null && !x.locked && x.expenseHistory.length === 0)).toBe(true);
  });

  it('目印: 差額が負で未記入の現金と同額 → top／差額が正で同額 → double／負で同額 → checkSlip／半分 → reversed／現金以外には付けない', () => {
    expect(byNo(buildLedgerRows(rec(), -5000), 100239).hints).toEqual(['top']);
    expect(byNo(buildLedgerRows(rec(), 12300), 100231).hints).toEqual(['double']);
    expect(byNo(buildLedgerRows(rec(), -12300), 100231).hints).toEqual(['checkSlip']);
    expect(byNo(buildLedgerRows(rec(), 116000), 100232).hints).toEqual(['reversed']);
    expect(byNo(buildLedgerRows(rec(), 182000), 100240).hints).toEqual([]);
    expect(buildLedgerRows(rec(), 0).every(r => r.hints.length === 0)).toBe(true);
  });

  it('検索: フリガナ（ひらがな・半角カナ）で引ける／品目・担当のあいまい／伝票番号の一部／金額は完全一致／時刻の頭', () => {
    const rows = buildLedgerRows(rec(), null);
    const k = byNo(rows, 100232);
    expect(matchesQuery(k, 'こばやし')).toBe(true);
    expect(matchesQuery(k, 'ｺﾊﾞﾔｼ')).toBe(true);
    expect(matchesQuery(k, '真鍮')).toBe(true);
    expect(matchesQuery(k, '佐藤')).toBe(true);
    expect(matchesQuery(k, '232')).toBe(true);
    expect(matchesQuery(k, '¥58,000')).toBe(true);   // 実際の現金
    expect(matchesQuery(k, '58200')).toBe(true);     // 伝票合計
    expect(matchesQuery(k, '5800')).toBe(false);     // 金額は部分一致しない
    expect(matchesQuery(k, '13:')).toBe(true);
    expect(matchesQuery(k, '１３：')).toBe(true);
    expect(matchesQuery(k, '9:0')).toBe(false);
    expect(matchesQuery(byNo(rows, 100231), '9:0')).toBe(true);
    expect(matchesQuery(k, 'たなか')).toBe(false);
  });

  it('正規化: 全角英数・カタカナ・中点・空白をそろえる', () => {
    expect(normalizeForSearch('コバヤシ・ ＡＢ')).toBe('こばやしab');
  });

  it('絞り込み: 未記入・現金だけ・あやしい行・金額の範囲（「未確認」のチップは v4 で廃止）', () => {
    const rows = buildLedgerRows(rec(), null);
    const f = (chip: 'miss' | 'cash' | 'sus', min = '', max = '') => filterLedgerRows(rows, { query: '', min, max, chip }).map(r => r.slipNo);
    expect(f('miss')).toEqual([100239]);
    expect(f('cash')).not.toContain(100240);
    expect(f('sus')).toEqual([100239]);
    expect(filterLedgerRows(rows, { query: '', min: '10000', max: '60000', chip: 'all' }).map(r => r.slipNo).sort()).toEqual([100231, 100232]);
  });

  it('🔴 #1020 査読:「未記入」のチップは現金の未記入だけ —— 後払い（PAY_LATER）の未記入は「すべて」「あやしい行」には残るが「未記入」には出ない', () => {
    const base = rec();
    const later = { slipId: 20, slipNo: 100250, customerName: '後払 商店', slipAmount: 7000, paymentMethod: 'PAY_LATER', slipDate: '2026-10-16', note: '' };
    const r2: CashReconcile = { ...base, slipRows: [...base.slipRows, later], missing: [...base.missing, { ...later, paymentMethod: undefined }] };
    const rows = buildLedgerRows(r2, null);
    const nos = (chip: 'all' | 'miss' | 'sus') => filterLedgerRows(rows, { ...LEDGER_NO_FILTER, chip }).map(r => r.slipNo);
    expect(nos('miss')).toEqual([100239]);
    expect(nos('all')).toContain(100250);
    expect(nos('sus')).toEqual([100239, 100250]);
    expect(rows.filter(isCashMissingRow).map(r => r.slipNo)).toEqual([100239]);
  });

  it('並べ替え: 昇順→降順→時刻順。未記入はいつも一番上', () => {
    const rows = buildLedgerRows(rec(), null);
    let s = nextSort({ key: null, dir: 1 }, 'net');
    expect(sortLedgerRows(rows, s).map(r => r.slipNo)).toEqual([100239, 100231, 100232, 100240]);
    s = nextSort(s, 'net');
    expect(sortLedgerRows(rows, s).map(r => r.slipNo)).toEqual([100239, 100240, 100232, 100231]);
    s = nextSort(s, 'net');
    expect(s.key).toBeNull();
    expect(sortLedgerRows(rows, s).map(r => r.slipNo)).toEqual([100239, 100231, 100240, 100232]);
  });
});
