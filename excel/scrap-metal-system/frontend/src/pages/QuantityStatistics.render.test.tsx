// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { DashboardV2 } from '../types';
const api = vi.hoisted(() => ({ getDashboardV2: vi.fn(), getDailyStats: vi.fn(), getMonthlyStats: vi.fn() }));
vi.mock('../api/statistics', () => ({ statsApi: api }));
vi.mock('../api/payables', () => ({ payableApi: { getSummary: vi.fn().mockResolvedValue({ data: null }) } }));
vi.mock('../api/payments', () => ({ paymentApi: { receivableSummary: vi.fn().mockResolvedValue({ data: null }) } }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../api/syncHealth', () => ({ syncHealthApi: { getSummary: vi.fn().mockResolvedValue({ data: null }) } }));
vi.mock('../api/marketPrices', () => ({ marketPriceApi: { getUnreadAlerts: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../components/customer/ProfileGapPanel', () => ({ default: () => null }));
vi.mock('recharts', () => Object.fromEntries(['AreaChart','Area','BarChart','Bar','ComposedChart','Line','PieChart','Pie','Cell','Label','XAxis','YAxis','CartesianGrid','Tooltip','Legend','ResponsiveContainer'].map(name => [name, () => null])));
import Dashboard from './Dashboard';
import Reports from './Reports';
const quantityBreakdown = { quantities: [{ unit: 'kg', quantity: 100 }, { unit: '本', quantity: 2 }], unknownUnitRows: 0, missingDetailSlips: 0 };
const dashboard = (): DashboardV2 => ({ todaySummary: { slipCount: 2, totalAmount: 10500, totalWeight: 777, avgAmountPerSlip: 5250, yesterdaySlipCount: 1, yesterdayTotalAmount: 5000, yesterdayTotalWeight: 888, quantityBreakdown, yesterdayQuantityBreakdown: { ...quantityBreakdown, unknownUnitRows: 0 } }, weeklyTrend: [], categoryBreakdown: [], topCustomers: [], hourlyActivity: [], topProducts: [{ productName: '単位検証商品', category: '検証', totalWeight: 777, totalAmount: 10500, transactionCount: 2, quantityBreakdown }], statusSummary: { savedCount: 0, printedCount: 0, ledgerConfirmedCount: 2 }, cashFlow: { totalDeposits: 0, totalPayments: 0, totalExpenses: 0, balance: 0 } });
const daily = () => [{ productName: '単位検証商品', totalWeight: 777, totalAmount: 10500, transactionCount: 2, quantityBreakdown }];
const show = (page: 'dashboard' | 'reports') => render(<MemoryRouter>{page === 'dashboard' ? <Dashboard /> : <Reports />}</MemoryRouter>);
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; };
beforeEach(() => { vi.clearAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' }); api.getDashboardV2.mockResolvedValue({ data: dashboard() }); api.getDailyStats.mockResolvedValue({ data: daily() }); api.getMonthlyStats.mockResolvedValue({ data: daily() }); });
afterEach(cleanup);
describe('live statistics pages use explicit unit quantities', () => {
  it('dashboard translates controls while preserving Japanese business master data', async () => {
    useLayoutStore.setState({ locale: 'en-US' });
    show('dashboard');
    await screen.findByTestId('dashboard-quantities');
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'This month' })).toBeTruthy();
    expect(screen.getByText('Today’s purchase quantity')).toBeTruthy();
    expect(screen.getByText('Item ranking')).toBeTruthy();
    expect(screen.getAllByText('単位検証商品').length).toBeGreaterThan(0);
    expect(screen.queryByText('品目別取引ランキング')).toBeNull();
  });
  it('reports translates navigation and summaries while preserving Japanese business master data', async () => {
    useLayoutStore.setState({ locale: 'en-US' });
    show('reports');
    await screen.findByTestId('reports-quantities');
    expect(screen.getByRole('heading', { name: 'Reports' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Daily' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Monthly' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Customer contribution' })).toBeTruthy();
    expect(screen.getByText('Item summary')).toBeTruthy();
    expect(screen.getAllByText('単位検証商品').length).toBeGreaterThan(0);
    expect(screen.queryByText('品目別集計')).toBeNull();
  });
  it.each(['dashboard', 'reports'] as const)('%s does not relabel old totalWeight as kg', async page => {
    show(page); const tile = await screen.findByTestId(`${page}-quantities`);
    expect(tile.textContent).toContain('100 kg'); expect(tile.textContent).toContain('2 本'); expect(tile.textContent).not.toContain('単位未記録'); expect(tile.textContent).not.toContain('777');
    expect(screen.getAllByText('¥10,500').length).toBeGreaterThan(0);
  });
  it('daily and monthly preserve product name, quantities, money and counts in desktop rows and mobile cards', async () => {
    show('reports'); await screen.findByTestId('reports-quantities');
    const table = screen.getByRole('table'); const mobile = screen.getByRole('list', { name: '品目別集計' });
    for (const surface of [table, mobile]) { expect(surface.textContent).toContain('単位検証商品'); expect(surface.textContent).toContain('100 kg'); expect(surface.textContent).toContain('2 本'); expect(surface.textContent).toContain('¥10,500'); }
    expect(within(table).getByRole('columnheader', { name: '数量・単位' })).toBeTruthy(); expect(screen.queryByText(/kg\/品目/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '月別' }));
    await screen.findByTestId('reports-quantities'); expect(api.getMonthlyStats).toHaveBeenCalledTimes(1);
  });
  it.each(['dashboard', 'reports'] as const)('%s shows missing contract rather than inventing units', async page => {
    const old = dashboard(); old.todaySummary.quantityBreakdown = undefined; old.topProducts[0].quantityBreakdown = undefined;
    api.getDashboardV2.mockResolvedValue({ data: old }); api.getDailyStats.mockResolvedValue({ data: daily().map(row => ({ ...row, quantityBreakdown: undefined })) });
    show(page); const tile = await screen.findByTestId(`${page}-quantities`); expect(tile.textContent).toContain('数量の単位を確認できません'); expect(tile.textContent).not.toContain('777');
  });
  it.each(['dashboard', 'reports'] as const)('%s distinguishes failed retrieval and retries', async page => {
    if (page === 'dashboard') api.getDashboardV2.mockRejectedValueOnce(new Error('offline')); else api.getDailyStats.mockRejectedValueOnce(new Error('offline'));
    show(page); await screen.findByRole('alert'); expect(screen.queryByTestId(`${page}-quantities`)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: page === 'dashboard' ? '再読み込み' : '再試行' })); await screen.findByTestId(`${page}-quantities`);
  });
  it('dashboard does not overwrite new-period quantities with a late old-period response', async () => {
    const old = deferred<{ data: DashboardV2 }>(); api.getDashboardV2.mockReturnValueOnce(old.promise);
    show('dashboard'); fireEvent.click(screen.getByRole('button', { name: '今月' }));
    const tile = await screen.findByTestId('dashboard-quantities'); expect(tile.textContent).toContain('100 kg');
    const late = dashboard(); late.todaySummary.quantityBreakdown = { ...quantityBreakdown, quantities: [{ unit: 'kg', quantity: 9876 }] };
    await act(async () => old.resolve({ data: late })); expect(tile.textContent).not.toContain('9,876');
  });
  it('reports ignores a late daily response after switching to monthly', async () => {
    const old = deferred<{ data: ReturnType<typeof daily> }>(); api.getDailyStats.mockReturnValueOnce(old.promise);
    show('reports'); fireEvent.click(screen.getByRole('button', { name: '月別' }));
    await screen.findByTestId('reports-quantities');
    await act(async () => old.resolve({ data: [{ ...daily()[0], productName: '古い日付の品目' }] }));
    expect(screen.queryByText('古い日付の品目')).toBeNull(); expect(screen.getAllByText('単位検証商品').length).toBeGreaterThan(0);
  });
});
