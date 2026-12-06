import { describe, it, expect } from 'vitest';
import { deriveBalanceStrip } from './cashBalanceStrip';
import { deriveDayStatus, buildNextActions } from './cashDayStatus';
import type { DailyCashSummary, DailyCashCount } from '../types';
import { translate, type TranslateParams, type TranslationKey } from '../i18n';

const jaT = (key: TranslationKey, params?: TranslateParams) => translate('ja-JP', key, params);

/** 設計: docs/DESIGN-cash-page-redesign.md §5「cashDayStatus.test.ts（約12例）」 */

const count = (over: Partial<DailyCashCount> = {}): DailyCashCount => ({
  countDate: '2026-06-07',
  yen10000: 0, yen5000: 0, yen2000: 0, yen1000: 0, yen500: 0,
  yen100: 0, yen50: 0, yen10: 0, yen5: 0, yen1: 0,
  countedTotal: 1473191,
  expectedTotal: 1473191,
  difference: 0,
  closedBy: '田中',
  closedAt: '2026-06-07T18:42:00',
  notes: '',
  ...over,
});

const base = (over: Partial<DailyCashSummary> = {}): DailyCashSummary => ({
  date: '2026-06-07',
  totalDeposits: 5800000,
  totalSlipPayments: 5822300,
  totalCashSlipPayments: 5512300,
  totalCashPayablePayments: 0,
  totalExpenses: 54509,
  ledgerCount: 107,
  expectedRemaining: 1473191,
  openingBalance: 1240000,
  openingBalanceDate: '2026-06-06',
  cashCount: null,
  ...over,
});

const stripOf = (s: DailyCashSummary | null, range = false) => deriveBalanceStrip(s, range);

describe('deriveDayStatus', () => {
  it('summary=null → null', () => {
    expect(deriveDayStatus(null, false, null)).toBeNull();
  });

  it('期間モード → range（締め状態を出さない）', () => {
    const s = base();
    expect(deriveDayStatus(s, true, stripOf(s, true))).toEqual({ kind: 'range' });
  });

  it('cashCount 無し → open', () => {
    const s = base();
    expect(deriveDayStatus(s, false, stripOf(s))).toEqual({ kind: 'open' });
  });

  it('差額 0 で締め済み → closed / difference 0（現状は画面に何も出ない穴を塞ぐ）', () => {
    const s = base({ cashCount: count() });
    const st = deriveDayStatus(s, false, stripOf(s));
    expect(st?.kind).toBe('closed');
    if (st?.kind === 'closed') {
      expect(st.difference).toBe(0);
      expect(st.closedBy).toBe('田中');
    }
  });

  it('差額 -3000 → closed / difference -3000', () => {
    const s = base({
      cashCount: count({ countedTotal: 1470191, difference: -3000 }),
    });
    const st = deriveDayStatus(s, false, stripOf(s));
    if (st?.kind === 'closed') expect(st.difference).toBe(-3000);
  });

  it('expectedTotal !== expectedRemaining → closed-stale（差額 0 でも stale 優先）', () => {
    const s = base({
      expectedRemaining: 1500000,
      cashCount: count(),
    });
    const st = deriveDayStatus(s, false, stripOf(s));
    expect(st).toEqual({
      kind: 'closed-stale',
      closedAt: '2026-06-07T18:42:00',
      savedExpected: 1473191,
      currentExpected: 1500000,
    });
  });

  it('no-baseline + cashCount あり → closed / difference null（初回点鈔当日）', () => {
    const s = base({
      openingBalance: undefined,
      openingBalanceDate: undefined,
      totalDeposits: 0,
      expectedRemaining: -5566809,
      cashCount: count({ countedTotal: 1864700, expectedTotal: -5566809, difference: 7431509 }),
    });
    const st = deriveDayStatus(s, false, stripOf(s));
    expect(st?.kind).toBe('closed');
    if (st?.kind === 'closed') expect(st.difference).toBeNull();
  });
});

describe('buildNextActions', () => {
  it('range では空', () => {
    const s = base();
    expect(buildNextActions(s, stripOf(s, true), { kind: 'range' }, jaT)).toEqual([]);
  });

  it('基準なし+入金0+未締め → no-baseline / not-closed（補充0の朝は正常なので催促しない）', () => {
    const s = base({
      openingBalance: undefined, openingBalanceDate: undefined,
      totalDeposits: 0, expectedRemaining: -5566809,
    });
    const strip = stripOf(s);
    const st = deriveDayStatus(s, false, strip);
    const acts = buildNextActions(s, strip, st, jaT);
    // 「朝の入金が0件」の催促は撤去した — 昨日の残りは繰越が自動で引き継ぐ運用
    // （大王の定義 2026-08-07）なので、補充が無い朝はそれが正常。
    expect(acts.map(a => a.id)).toEqual(['no-baseline', 'not-closed']);
    expect(acts[0].target).toBe('settlement');
    expect(acts[1].target).toBe('settlement');
  });

  it('prevCloseWarning あり → prev-close が入る', () => {
    const s = base({ prevCloseWarning: '6/3〜6/6 が締められていません' });
    const strip = stripOf(s);
    const acts = buildNextActions(s, strip, deriveDayStatus(s, false, strip), jaT);
    expect(acts.some(a => a.id === 'prev-close')).toBe(true);
  });

  it('closed-stale → stale アクション', () => {
    const s = base({ expectedRemaining: 1500000, cashCount: count() });
    const strip = stripOf(s);
    const acts = buildNextActions(s, strip, deriveDayStatus(s, false, strip), jaT);
    expect(acts.some(a => a.id === 'stale')).toBe(true);
  });

  it('差額0で締め済み・入金あり → アクションなし（平常）', () => {
    const s = base({ cashCount: count() });
    const strip = stripOf(s);
    const acts = buildNextActions(s, strip, deriveDayStatus(s, false, strip), jaT);
    expect(acts).toEqual([]);
  });
});
