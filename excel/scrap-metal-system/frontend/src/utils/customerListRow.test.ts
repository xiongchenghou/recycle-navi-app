import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  customerNameChips, DEFAULT_HIDDEN_COLUMNS, hiddenColumnsKey, isCreatedToday, loadHiddenColumns,
  recentLabel, saveHiddenColumns, splitCustomerQuery, toggleHiddenColumn,
} from './customerListRow';

// 2026-11-01 10:00 JST
const NOW = new Date('2026-11-01T01:00:00Z');

describe('splitCustomerQuery（検索欄 1 つ・裁定 170）', () => {
  it('数字だけ 4 桁までは車号（全角も半角へ）', () => {
    expect(splitCustomerQuery('1234')).toEqual({ plateNo: '1234', customerName: '' });
    expect(splitCustomerQuery(' ７ ')).toEqual({ plateNo: '7', customerName: '' });
  });
  it('5 桁以上・記号・文字が混じれば name（電話・登録番号・氏名は後端が照合）', () => {
    expect(splitCustomerQuery('09012345678')).toEqual({ plateNo: '', customerName: '09012345678' });
    expect(splitCustomerQuery('090-1234')).toEqual({ plateNo: '', customerName: '090-1234' });
    expect(splitCustomerQuery('T1234567890123')).toEqual({ plateNo: '', customerName: 'T1234567890123' });
    expect(splitCustomerQuery('みほん')).toEqual({ plateNo: '', customerName: 'みほん' });
  });
  it('空は両方空', () => {
    expect(splitCustomerQuery('  ')).toEqual({ plateNo: '', customerName: '' });
  });
});

describe('recentLabel（○日前）', () => {
  it('取引なしは never・今日・日数・1 年超は old', () => {
    expect(recentLabel(null, NOW)).toEqual({ kind: 'never' });
    expect(recentLabel('2026-11-01T09:30:00', NOW)).toEqual({ kind: 'today' });
    expect(recentLabel('2026-10-29T18:00:00', NOW)).toEqual({ kind: 'days', days: 3, old: false });
    expect(recentLabel('2025-11-01T00:00:00', NOW)).toEqual({ kind: 'days', days: 365, old: false });
    expect(recentLabel('2025-10-31T00:00:00', NOW)).toEqual({ kind: 'days', days: 366, old: true });
  });
  it('JST の 0 時〜9 時でも暦日は JST（UTC で数えると 1 日ずれる）', () => {
    const earlyJst = new Date('2026-10-31T16:00:00Z'); // 11-01 01:00 JST
    expect(recentLabel('2026-10-31T23:00:00', earlyJst)).toEqual({ kind: 'days', days: 1, old: false });
    expect(isCreatedToday('2026-11-01T00:30:00', earlyJst)).toBe(true);
  });
});

describe('customerNameChips', () => {
  const base = { createdAt: '2025-01-01', features: '' } as const;
  it('空いた列を札へ: 月結・売り先・T✓/T?・旧名・メモ・テスト・法人・NEW', () => {
    const chips = customerNameChips({
      ...base, createdAt: '2026-11-01T08:00:00', corporate: true, defaultPaymentMethod: 'MONTHLY', isSalesPartner: true,
      invoiceRegistration: 'T1234567890123', invoiceRegistrationStatus: 'VERIFIED_NOT_FOUND',
      matchedFormerIdentity: true, formerName: '見本太朗', features: ' 青い軽トラ ', isTest: true,
    }, { monthlyTerms: '20日締・翌月末', now: NOW });
    expect(chips.map((c) => c.kind)).toEqual(['new', 'corporate', 'monthly', 'sale', 'invoiceUnknown', 'former', 'memo', 'test']);
    expect(chips.find((c) => c.kind === 'monthly')?.detail).toBe('20日締・翌月末');
    expect(chips.find((c) => c.kind === 'invoiceUnknown')?.detail).toBe('T1234567890123');
    expect(chips.find((c) => c.kind === 'memo')?.detail).toBe('青い軽トラ');
  });
  it('登録番号があって国税庁で引けなかった以外は T✓・何も無ければ札なし', () => {
    expect(customerNameChips({ ...base, invoiceRegistration: 'T1', invoiceRegistrationStatus: 'VERIFIED_REGISTERED' }, { now: NOW })
      .map((c) => c.kind)).toEqual(['invoiceOk']);
    expect(customerNameChips({ ...base, defaultPaymentMethod: 'CASH' }, { now: NOW })).toEqual([]);
  });
});

describe('列の出し入れ（人ごと）', () => {
  const ids = ['dataStatus', 'name', 'createdAt', 'idDocument', 'features', 'invoiceRegistration', 'purchaseTerms', 'actions'];
  beforeEach(() => {
    // 本物に近い localStorage の桩（jsdom の版によっては localStorage が無い・dailyDepositListPref.test と同じ作法）
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => store.clear(),
    });
  });
  it('覚えが無ければ既定で 登録日・本人確認・特徴（＋札へ移した 登録番号・支払条件）を畳む', () => {
    expect(loadHiddenColumns('u1', ids)).toEqual([...DEFAULT_HIDDEN_COLUMNS]);
  });
  it('人ごとに別に覚える・名前と操作は畳めない・知らない id は捨てる', () => {
    saveHiddenColumns('u1', ['dataStatus', 'name', 'gone']);
    expect(loadHiddenColumns('u1', ids)).toEqual(['dataStatus']);
    expect(loadHiddenColumns('u2', ids)).toEqual([...DEFAULT_HIDDEN_COLUMNS]);
    expect(hiddenColumnsKey(null)).toBe('cm-column-hidden');
  });
  it('壊れた覚えは既定へ', () => {
    localStorage.setItem(hiddenColumnsKey('u1'), '{');
    expect(loadHiddenColumns('u1', ids)).toEqual([...DEFAULT_HIDDEN_COLUMNS]);
  });
  it('toggle は出し入れできない列を触らない', () => {
    expect(toggleHiddenColumn(['features'], 'features')).toEqual([]);
    expect(toggleHiddenColumn([], 'idDocument')).toEqual(['idDocument']);
    expect(toggleHiddenColumn([], 'name')).toEqual([]);
  });
});
