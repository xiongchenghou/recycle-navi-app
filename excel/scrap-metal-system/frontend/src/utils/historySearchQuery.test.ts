import { describe, expect, it } from 'vitest';
import { ALL_PERIOD_FROM, effectiveDateRange, parseHistoryQuery, parseLooseDate, queryTokens, rangeForPeriod, removeQueryKind } from './historySearchQuery';

describe('parseHistoryQuery', () => {
  it.each([
    ['1234', { plateNo: '1234' }],
    ['８５７０', { plateNo: '8570' }],
    ['12-34', { plateNo: '1234' }],
    ['0', { plateNo: '0' }],
    ['38853', { slipNoFrom: 38853, slipNoTo: 38853 }],
    ['３８８５３', { slipNoFrom: 38853, slipNoTo: 38853 }],
    ['123456789', { slipNoFrom: 123456789, slipNoTo: 123456789 }],
    ['09012345678', { phone: '09012345678' }],
    ['090-1234-5678', { phone: '09012345678' }],
    ['０９０－１２３４－５６７８', { phone: '09012345678' }],
    ['03(1234)5678', { phone: '0312345678' }],
    ['¥12,000', { amountMin: 12000, amountMax: 12000 }],
    ['￥12000', { amountMin: 12000, amountMax: 12000 }],
    ['12,000', { amountMin: 12000, amountMax: 12000 }],
    ['12000円', { amountMin: 12000, amountMax: 12000 }],
    ['１２，０００円', { amountMin: 12000, amountMax: 12000 }],
    ['山田', { customerName: '山田' }],
    ['山田　太郎', { customerName: '山田　太郎' }],
    ['1234 田中', { plateNo: '1234', customerName: '田中' }],
    ['38853　田中 商店', { slipNoFrom: 38853, slipNoTo: 38853, customerName: '田中 商店' }],
    ['¥12,000 山田', { amountMin: 12000, amountMax: 12000, customerName: '山田' }],
    ['123456789012', { customerName: '123456789012' }],
    ['第2工場', { customerName: '第2工場' }],
    // Excel の仮番（断網中に開いた伝票）: 完全一致で探す。大小・全角は揃える
    ['仮-K7Q2M9-001', { provisionalNo: '仮-K7Q2M9-001' }],
    ['仮-k7q2m9-001', { provisionalNo: '仮-K7Q2M9-001' }],
    ['仮－Ｋ７Ｑ２Ｍ９－００１', { provisionalNo: '仮-K7Q2M9-001' }],
    ['仮-K7Q2M9-001 田中', { provisionalNo: '仮-K7Q2M9-001', customerName: '田中' }],
    ['仮-', { customerName: '仮-' }],
    ['仮', { customerName: '仮' }],
  ])('%s', (raw, expected) => {
    expect(parseHistoryQuery(raw)).toEqual({
      plateNo: '', customerName: '', slipNoFrom: null, slipNoTo: null, phone: '', amountMin: null, amountMax: null,
      provisionalNo: '',
      ...expected,
    });
  });

  it('空は何も絞らない', () => {
    expect(parseHistoryQuery('   ').customerName).toBe('');
  });
});

describe('effectiveDateRange', () => {
  const today = '2026-11-04';
  it('順当ならそのまま', () => {
    expect(effectiveDateRange('2026-11-01', '2026-11-04', today)).toEqual({ from: '2026-11-01', to: '2026-11-04', swapped: false });
  });
  it('逆なら入れ替える', () => {
    expect(effectiveDateRange('2026-11-04', '2026-11-01', today)).toEqual({ from: '2026-11-01', to: '2026-11-04', swapped: true });
  });
  it('開始日なし＝全部の始まり・終了日なし＝今日', () => {
    expect(effectiveDateRange('', '2026-11-01', today)).toEqual({ from: '2020-01-01', to: '2026-11-01', swapped: false });
    expect(effectiveDateRange('2026-11-01', '', today)).toEqual({ from: '2026-11-01', to: today, swapped: false });
    expect(effectiveDateRange('', '', today)).toEqual({ from: '2020-01-01', to: today, swapped: false });
  });
});

describe('queryTokens / removeQueryKind — 札の × で語を外す', () => {
  it('語を読み取った種類に分ける（parseHistoryQuery と同じ読み）', () => {
    expect(queryTokens('山田 ８５７０ 100925 090-1234-5678 ¥12,000 1234567890123').map(t => t.kind))
      .toEqual(['name', 'plate', 'slip', 'phone', 'amount', 'name']);
  });

  it('種類ごと外し、ほかの語の綴りは変えない', () => {
    expect(removeQueryKind('山田 太郎 ８５７０', 'name')).toBe('８５７０');
    expect(removeQueryKind('山田 太郎 ８５７０', 'plate')).toBe('山田 太郎');
    expect(removeQueryKind('¥12,000', 'amount')).toBe('');
  });
});

describe('rangeForPeriod — 期間の分段ボタン', () => {
  const now = new Date(2026, 10, 4, 15, 0, 0); // 2026-11-04（水）

  it.each([
    ['today', '2026-11-04', '2026-11-04'],
    ['yesterday', '2026-11-03', '2026-11-03'],
    ['week', '2026-11-01', '2026-11-04'],
    ['month', '2026-11-01', '2026-11-04'],
    ['lastMonth', '2026-10-01', '2026-10-31'],
    ['all', ALL_PERIOD_FROM, '2026-11-04'],
  ] as const)('%s', (period, from, to) => {
    expect(rangeForPeriod(period, now)).toEqual({ dateFrom: from, dateTo: to });
  });

  it('月初の昨日と先月は月・年をまたぐ', () => {
    expect(rangeForPeriod('yesterday', new Date(2026, 0, 1))).toEqual({ dateFrom: '2025-12-31', dateTo: '2025-12-31' });
    expect(rangeForPeriod('lastMonth', new Date(2026, 0, 31))).toEqual({ dateFrom: '2025-12-01', dateTo: '2025-12-31' });
  });
});

describe('parseLooseDate — 指定の日付は打ちやすい形で', () => {
  const today = '2026-11-04';

  it.each([
    ['2026-11-04', '2026-11-04'],
    ['2026/1/5', '2026-01-05'],
    ['20261104', '2026-11-04'],
    ['1104', '2026-11-04'],
    ['11/4', '2026-11-04'],
    ['１１０４', '2026-11-04'],
  ])('%s → %s', (input, want) => {
    expect(parseLooseDate(input, today)).toBe(want);
  });

  it('年なしで今日より後なら去年', () => {
    expect(parseLooseDate('1225', today)).toBe('2025-12-25');
  });

  it('無い日付・読めない字は null', () => {
    for (const bad of ['', '1345', '2/30', '2026-13-01', 'abc', '12345']) {
      expect(parseLooseDate(bad, today)).toBeNull();
    }
  });
});
