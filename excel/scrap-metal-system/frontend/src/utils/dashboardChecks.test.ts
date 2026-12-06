import { describe, expect, it } from 'vitest';
import type { ReceivableSummary } from '../api/payments';
import type { PayableSummary } from '../types';
import { findingsOf } from './dashboardChecks';
import { shouldShowPayableBanner } from './payables';

const payable = (over: Partial<PayableSummary> = {}): PayableSummary => ({
  unpaidCount: 0, unpaidAmount: 0, partialCount: 0, partialAmount: 0, overdueCount: 0, overdueAmount: 0,
  dueTodayCount: 0, dueTodayAmount: 0, detachedCount: 0, prepaidTotal: 0, ...over,
});
const receivable = (over: Partial<ReceivableSummary> = {}): ReceivableSummary => ({
  unpaidCount: 0, unpaidAmount: 0, partialCount: 0, partialAmount: 0, overdueCount: 0, overdueAmount: 0,
  dueTodayCount: 0, dueTodayAmount: 0, openTotal: 0, ...over,
});
const labels = (v: Parameters<typeof findingsOf>[0]) => findingsOf(v, '/q').map(f => f.labelKey);

describe('findingsOf: 再確認の結果は元の横幅と同じ口径（出す物があるのに「問題なし」と言わない）', () => {
  it('🔴 買掛: 期日前の未払・一部払いも「問題なし」にしない', () => {
    const found = findingsOf({ payable: payable({ unpaidCount: 2, partialCount: 1 }) }, '/q');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ labelKey: 'dashboard.checks.found.payableOpen', count: 3, to: '/payables' });
  });

  it('🔴 買掛: 元伝票を失った債務は単独でも言う', () => {
    const found = findingsOf({ payable: payable({ detachedCount: 2 }) }, '/q');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ labelKey: 'dashboard.checks.found.payableDetached', count: 2, to: '/payables' });
  });

  it('🔴 買掛: 期限切れがあっても元伝票を失った債務を隠さない（未払合計の外の別の話）', () => {
    expect(labels({ payable: payable({ overdueCount: 1, unpaidCount: 1, detachedCount: 1 }) }))
      .toEqual(['dashboard.checks.found.payableOverdue', 'dashboard.checks.found.payableDetached']);
  });

  it('買掛: 期限切れ＞今日期日＞未払 の順で 1 つだけ（同じ債務を重ねて数えない）', () => {
    expect(labels({ payable: payable({ overdueCount: 1, dueTodayCount: 1, unpaidCount: 5 }) })).toEqual(['dashboard.checks.found.payableOverdue']);
    expect(labels({ payable: payable({ dueTodayCount: 1, unpaidCount: 5 }) })).toEqual(['dashboard.checks.found.payableDue']);
  });

  it('🔴 買掛: 元の横幅が出る値なら必ず何か言う・出ない値なら黙る', () => {
    const cases: Partial<PayableSummary>[] = [{}, { unpaidCount: 1 }, { partialCount: 1 }, { detachedCount: 1 }, { unpaidCount: 1, detachedCount: 1 }];
    for (const c of cases) {
      const p = payable(c);
      expect(labels({ payable: p }).length > 0).toBe(shouldShowPayableBanner(p));
    }
  });

  it('買掛: 旧サーバーで detachedCount が無くても黙るだけで落ちない', () => {
    const { detachedCount: _omit, ...old } = payable();
    expect(labels({ payable: old as PayableSummary })).toEqual([]);
  });

  it('🔴 売掛: 期限前でも未回収があれば金額で言う', () => {
    const found = findingsOf({ receivable: receivable({ openTotal: 12000 }) }, '/q');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ labelKey: 'dashboard.checks.found.receivableOpen', amount: 12000, to: '/receivables' });
  });

  it('売掛: 期限切れがあれば期限切れの件数だけ・未回収 0 なら黙る', () => {
    expect(labels({ receivable: receivable({ overdueCount: 1, openTotal: 500 }) })).toEqual(['dashboard.checks.found.receivable']);
    expect(labels({ receivable: receivable() })).toEqual([]);
  });

  it('読めていない項目は何も言わない', () => {
    expect(findingsOf({}, '/q')).toEqual([]);
  });
});
