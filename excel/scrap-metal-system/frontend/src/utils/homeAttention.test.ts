import { describe, expect, it } from 'vitest';
import type { HomeSummary } from '../api/statistics';
import type { PayableSummary } from '../types';
import { EMPTY_CHECKS, type DashboardCheckValues } from './dashboardChecks';
import { buildHomeAttention, homeNeedsRefetch, weekCompare } from './homeAttention';

const home = (over: Partial<HomeSummary> = {}): HomeSummary => ({
  asOf: '2026-11-10T11:20:00',
  day: null,
  month: null,
  staleSaved: { purchase: 0, sale: 0, before: '2026-11-09' },
  cashClose: { date: '2026-11-09', today: false, closed: true, difference: 0, activity: true },
  ...over,
} as HomeSummary);

const payable = (over: Partial<PayableSummary>): PayableSummary => ({
  unpaidCount: 0, unpaidAmount: 0, partialCount: 0, partialAmount: 0,
  overdueCount: 0, overdueAmount: 0, dueTodayCount: 0, dueTodayAmount: 0, ...over,
} as PayableSummary);

const alert = (id: number, oldPrice: number, newPrice: number, productName: string | null = '銅線') =>
  ({ id, metalType: 'COPPER', oldPrice, newPrice, changeAmount: newPrice - oldPrice, changePercent: 0, alertDate: '2026-11-10', isRead: false, createdAt: '', productName, sourceName: '自社建値' });

const build = (values: Partial<DashboardCheckValues> = {}, opts: { failed?: (keyof DashboardCheckValues)[]; home?: HomeSummary | null; homeFailed?: boolean } = {}) =>
  buildHomeAttention({
    values: { ...EMPTY_CHECKS, ...values },
    failed: opts.failed ?? [],
    home: opts.home === undefined ? home() : opts.home,
    homeFailed: opts.homeFailed ?? false,
    printQueueUrl: '/history?queue=open',
  });

describe('要対応（首页改版 D 草稿・大王 11-06）', () => {
  it('何も無ければ clear・8 項目確認', () => {
    const a = build();
    expect(a.tone).toBe('clear');
    expect(a.items).toEqual([]);
    expect(a.checked).toBe(8);
  });

  it('🔴 買掛は期日から 8 日以上が赤・1〜7 日が黄（内訳で分ける）', () => {
    const a = build({ payable: payable({ overdueCount: 3, overdueAmount: 450000, overdueLongCount: 1, overdueLongAmount: 300000 }) });
    const rows = a.items.filter(i => i.check === 'payable');
    expect(rows.map(r => [r.level, r.params.count, r.params.amount])).toEqual([
      ['red', 1, '300,000'],
      ['amber', 2, '150,000'],
    ]);
    expect(a.tone).toBe('red');
  });

  it('旧サーバー（8 日の内訳なし）は超過をまとめて黄（赤と偽らない）', () => {
    const a = build({ payable: payable({ overdueCount: 2, overdueAmount: 1000 }) });
    expect(a.items.map(i => [i.check, i.level])).toEqual([['payable', 'amber']]);
  });

  it('🔴 読めない項目は unread に名前で残し、clear と言わない', () => {
    const a = build({}, { failed: ['payable'], homeFailed: true, home: null });
    expect(a.unread).toEqual(['payable', 'stale', 'cashClose']);
    expect(a.checked).toBe(5);
    expect(a.tone).toBe('unknown');
  });

  it('相場は info・件数に数えず最後', () => {
    const a = build({ printFailed: 2, alerts: [alert(1, 2360, 2280)] });
    expect(a.items.map(i => i.check)).toEqual(['print', 'alerts']);
    expect(a.count).toBe(1);
  });

  it('相場だけなら見出しは clear（お知らせは要対応ではない）', () => {
    expect(build({ alerts: [alert(1, 2360, 2280)] }).tone).toBe('clear');
  });

  it('🔴 相場は旧横幅と同じく畳む: 同じ日の往復・品目不明は数えない', () => {
    const a = build({ alerts: [
      alert(3, 1260, 1750, '真鍮'), alert(2, 1750, 1260, '真鍮'),   // 行って戻った
      { ...alert(1, 2700, 1260, null), metalType: ')', sourceName: null },   // 品目不明（V24 以前の欠片キー）
    ] });
    expect(a.items).toEqual([]);
    const b = build({ alerts: [alert(5, 2360, 2280), alert(4, 1260, 1750, '真鍮'), alert(2, 1750, 1260, '真鍮')] });
    expect(b.items.map(i => i.params.count)).toEqual([1]);
  });

  it('日結: 差額は赤・昨日の未締めは伝票があった日だけ黄', () => {
    const diff = build({}, { home: home({ cashClose: { date: '2026-11-09', today: false, closed: true, difference: -500, activity: true } }) });
    expect(diff.items[0]).toMatchObject({ check: 'cashClose', level: 'red', titleKey: 'home.item.cashDiffYesterday', params: { amount: '−¥500' } });
    const unclosed = build({}, { home: home({ cashClose: { date: '2026-11-09', today: false, closed: false, difference: null, activity: true } }) });
    expect(unclosed.items.map(i => i.titleKey)).toEqual(['home.item.cashUnclosed']);
    const quiet = build({}, { home: home({ cashClose: { date: '2026-11-09', today: false, closed: false, difference: null, activity: false } }) });
    expect(quiet.items).toEqual([]);
  });

  it('保存のまま 2 日以上は買取＋販売の合計で 1 行', () => {
    const a = build({}, { home: home({ staleSaved: { purchase: 10, sale: 1, before: '2026-11-09' } }) });
    expect(a.items[0]).toMatchObject({ check: 'stale', level: 'amber', params: { count: 11, purchase: 10, sale: 1 } });
  });

  it('赤が先・黄が後に並ぶ', () => {
    const a = build({ printFailed: 1, receivable: { overdueCount: 1, overdueAmount: 10, openTotal: 10 } as never });
    expect(a.items.map(i => i.level)).toEqual(['red', 'amber']);
  });
});

describe('先週同曜との比較', () => {
  it('相手が 0 か取れなければ比較なし（NEW や ∞ を出さない）', () => {
    expect(weekCompare(100, 0)).toBeNull();
    expect(weekCompare(100, null)).toBeNull();
    expect(weekCompare(2418300, 2106000)!.pct).toBeCloseTo(14.83, 1);
  });
});

describe('再確認で /stats/home を読み直すか（Codex #1488 指摘 3）', () => {
  it('🔴 丸ごと落ちた時だけでなく、欄ごとの null でも読み直す', () => {
    const full = home({
      day: { date: '2026-11-10' } as HomeSummary['day'],
      month: { monthStart: '2026-11-01' } as HomeSummary['month'],
    });
    expect(homeNeedsRefetch(full, false)).toBe(false);
    expect(homeNeedsRefetch(null, false)).toBe(true);
    expect(homeNeedsRefetch(full, true)).toBe(true);
    expect(homeNeedsRefetch({ ...full, staleSaved: null }, false)).toBe(true);
    expect(homeNeedsRefetch({ ...full, cashClose: null }, false)).toBe(true);
    expect(homeNeedsRefetch({ ...full, day: null as unknown as HomeSummary['day'] }, false)).toBe(true);
    expect(homeNeedsRefetch({ ...full, month: null as unknown as HomeSummary['month'] }, false)).toBe(true);
  });
});
