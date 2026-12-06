// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { DashboardV2 } from '../types';

const api = vi.hoisted(() => ({ getDashboardV2: vi.fn(), getHome: vi.fn(), unconfirmed: vi.fn(), alerts: vi.fn(), markRead: vi.fn() }));
vi.mock('../api/statistics', () => ({ statsApi: { getDashboardV2: api.getDashboardV2, getHome: api.getHome } }));
vi.mock('../api/products', () => ({ productApi: { getTaxMaterialUnconfirmed: api.unconfirmed } }));
vi.mock('../api/payables', () => ({ payableApi: { getSummary: vi.fn().mockResolvedValue({ data: null }) } }));
vi.mock('../api/payments', () => ({ paymentApi: { receivableSummary: vi.fn().mockResolvedValue({ data: null }) } }));
vi.mock('../api/payLater', () => ({ payLaterApi: { summary: vi.fn().mockResolvedValue({ data: null }) } }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../api/syncHealth', () => ({ syncHealthApi: { getSummary: vi.fn().mockResolvedValue({ data: null }) } }));
vi.mock('../api/marketPrices', () => ({ marketPriceApi: { getUnreadAlerts: api.alerts, markAlertsRead: api.markRead } }));
vi.mock('../components/customer/ProfileGapPanel', () => ({ default: () => null }));
vi.mock('recharts', () => Object.fromEntries(['AreaChart', 'Area', 'BarChart', 'Bar', 'ComposedChart', 'Line', 'PieChart', 'Pie', 'Cell', 'Label', 'XAxis', 'YAxis', 'CartesianGrid', 'Tooltip', 'Legend', 'ResponsiveContainer'].map(name => [name, () => null])));
import Dashboard from './Dashboard';
import { CHECK_TIMEOUT_MS, STATS_TIMEOUT_MS } from '../hooks/useDashboardChecks';

const quantityBreakdown = { quantities: [{ unit: 'kg', quantity: 100 }], unknownUnitRows: 0 };
const dashboard = () => ({ todaySummary: { slipCount: 2, totalAmount: 10500, totalWeight: 777, avgAmountPerSlip: 5250, yesterdaySlipCount: 1, yesterdayTotalAmount: 5000, yesterdayTotalWeight: 888, quantityBreakdown, yesterdayQuantityBreakdown: quantityBreakdown }, weeklyTrend: [], categoryBreakdown: [], topCustomers: [], hourlyActivity: [], topProducts: [], statusSummary: { savedCount: 0, printedCount: 0, ledgerConfirmedCount: 2 }, cashFlow: { totalDeposits: 0, totalPayments: 0, totalExpenses: 0, balance: 0 } }) as unknown as DashboardV2;

const home = () => ({
  asOf: '2026-11-10T11:20:00',
  day: { date: '2026-11-10', yesterday: false, fullDay: false, purchaseCount: 31, purchaseAmount: 2418300, purchaseWeight: 12480, saleCount: 1, saleAmount: 5000, comparePurchaseAmount: 2106000, compareDate: '2026-11-03' },
  month: { monthStart: '2026-11-01', dayOfMonth: 10, purchaseAmount: 30000000, lastMonthPurchaseAmount: 28000000, target: null, daysInMonth: 30 },
  staleSaved: { purchase: 0, sale: 0, before: '2026-11-09' },
  cashClose: { date: '2026-11-09', today: false, closed: true, difference: 0, activity: true },
});

const painted = () => screen.queryByTestId('dashboard-quantities');
const failed = () => screen.queryByTestId('dashboard-load-failed');
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async () => { render(<MemoryRouter><Dashboard /></MemoryRouter>); await tick(0); };

beforeEach(() => {
  vi.useFakeTimers();
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.unconfirmed.mockResolvedValue({ data: [] });
  api.getHome.mockResolvedValue({ data: home() });
  api.alerts.mockResolvedValue({ data: [] });
  api.markRead.mockResolvedValue({ data: null });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('首頁の待ち時間に上限がある（大王の「宁可记错也不能挡营业」）', () => {
  it('🔴 主統計の応答が来ないと 15 秒で「読み込めませんでした」＋再読み込み', async () => {
    api.getDashboardV2.mockReturnValueOnce(new Promise(() => {}));
    await show();
    await tick(STATS_TIMEOUT_MS - 1);
    expect(failed()).toBeNull();
    await tick(1);
    expect(failed()?.textContent).toContain('読み込めませんでした');
    expect(STATS_TIMEOUT_MS).toBe(15000);
  });

  it('再読み込みで読めれば本体が出る', async () => {
    api.getDashboardV2.mockReturnValueOnce(new Promise(() => {}));
    await show();
    await tick(STATS_TIMEOUT_MS);
    api.getDashboardV2.mockResolvedValue({ data: dashboard() });
    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }));
    await tick(0);
    expect(failed()).toBeNull();
    expect(painted()).not.toBeNull();
  });

  it('時間切れの後に遅れて来た応答では画面を替えない（裁定 111）', async () => {
    let release: (v: unknown) => void = () => {};
    api.getDashboardV2.mockReturnValueOnce(new Promise(r => { release = r; }));
    await show();
    await tick(STATS_TIMEOUT_MS);
    await act(async () => { release({ data: dashboard() }); await Promise.resolve(); });
    expect(failed()).not.toBeNull();
    expect(painted()).toBeNull();
  });

  it('15 秒以内の遅い応答は普通に出る', async () => {
    let release: (v: unknown) => void = () => {};
    api.getDashboardV2.mockReturnValueOnce(new Promise(r => { release = r; }));
    await show();
    await tick(STATS_TIMEOUT_MS - 1);
    await act(async () => { release({ data: dashboard() }); await Promise.resolve(); });
    await tick(0);
    expect(painted()).not.toBeNull();
    expect(failed()).toBeNull();
  });

  it('サーバーの失敗は今までどおりその理由を言う（時間切れの文言にしない）', async () => {
    api.getDashboardV2.mockRejectedValueOnce(new Error('offline'));
    await show();
    expect(failed()?.textContent).toContain('統計の取得に失敗しました');
  });

  it('🔴 材質提醒の応答が来なくても 5 秒で本体を出す', async () => {
    api.getDashboardV2.mockResolvedValue({ data: dashboard() });
    api.unconfirmed.mockReturnValue(new Promise(() => {}));
    await show();
    await tick(CHECK_TIMEOUT_MS - 1);
    expect(painted()).toBeNull();
    await tick(1);
    expect(painted()).not.toBeNull();
  });
});

describe('ホーム上段（首页改版 D 草稿 DWEqpf2Bcgwf6Q75UatJiv）', () => {
  it('8 項目が全部読めて何も無ければ「要対応なし」と 8 つの ✓', async () => {
    api.getDashboardV2.mockResolvedValue({ data: dashboard() });
    await show();
    await tick(0);
    const att = screen.getByTestId('home-attention');
    expect(att.textContent).toContain('要対応なし');
    expect(att.textContent).toContain('8 項目を確認しました');
    expect(screen.getByTestId('home-day').textContent).toContain('¥2,418,300');
    expect(screen.getByTestId('home-day').textContent).toContain('昨日の日結');
  });

  it('🔴 /stats/home が来なければ 5 秒で「確認できなかった項目」を名前で言い、「なし」と言わない', async () => {
    api.getDashboardV2.mockResolvedValue({ data: dashboard() });
    api.getHome.mockReturnValue(new Promise(() => {}));
    await show();
    await tick(CHECK_TIMEOUT_MS);
    const att = screen.getByTestId('home-attention');
    expect(att.textContent).not.toContain('要対応なし');
    expect(att.textContent).toContain('6 / 8 項目だけ確認');
    expect(att.textContent).toContain('伝票の残・日結');
    expect(screen.getByTestId('home-day').textContent).toContain('読み込めませんでした');
  });

  it('上段の 3 枠は高さ固定（読込中と表示後で同じクラス・裁定 111）', async () => {
    let release: (v: unknown) => void = () => {};
    api.getDashboardV2.mockResolvedValue({ data: dashboard() });
    api.getHome.mockReturnValue(new Promise(r => { release = r; }));
    await show();
    const before = ['home-day', 'home-month', 'home-attention'].map(id => screen.getByTestId(id).className.match(/h-\[\d+px\]/g)?.join(' '));
    await act(async () => { release({ data: home() }); await Promise.resolve(); });
    await tick(0);
    const after = ['home-day', 'home-month', 'home-attention'].map(id => screen.getByTestId(id).className.match(/h-\[\d+px\]/g)?.join(' '));
    expect(after).toEqual(before);
    expect(after.every(Boolean)).toBe(true);
  });

  it('🔴 要対応が枠に収まっても（「すべて見る」なし）相場は枠の下から既読にできる（Codex #1488 指摘 2）', async () => {
    api.getDashboardV2.mockResolvedValue({ data: dashboard() });
    api.alerts.mockResolvedValue({ data: [{ id: 1, metalType: 'COPPER', oldPrice: 1000, newPrice: 1100, changeAmount: 100, changePercent: 10, alertDate: '2026-11-10', isRead: false, createdAt: '', productName: '銅線', sourceName: '自社建値' }] });
    await show();
    await tick(0);
    expect(screen.queryByTestId('home-att-more')).toBeNull();
    fireEvent.click(screen.getByTestId('home-att-dismiss'));
    await tick(0);
    expect(api.markRead).toHaveBeenCalledTimes(1);
  });

  it('🔴 欄だけ null（保存のまま）でも「再確認」で /stats/home を読み直す（Codex #1488 指摘 3）', async () => {
    api.getDashboardV2.mockResolvedValue({ data: dashboard() });
    api.getHome.mockResolvedValue({ data: { ...home(), staleSaved: null } });
    await show();
    await tick(0);
    const calls = api.getHome.mock.calls.length;
    fireEvent.click(screen.getByTestId('home-att-unread'));
    await tick(0);
    expect(api.getHome.mock.calls.length).toBe(calls + 1);
  });

  it('買取の kg が取れなければ「—」（0 kg と偽らない・本は混ぜない口径）', async () => {
    api.getDashboardV2.mockResolvedValue({ data: dashboard() });
    api.getHome.mockResolvedValue({ data: { ...home(), day: { ...home().day, purchaseWeight: null } } });
    await show();
    await tick(0);
    expect(screen.getByTestId('home-day').textContent).toContain('— kg');
    expect(screen.getByTestId('home-day').textContent).not.toContain('0 kg');
  });
});
