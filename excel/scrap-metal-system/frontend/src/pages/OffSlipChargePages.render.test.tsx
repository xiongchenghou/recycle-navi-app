// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ types: vi.fn(), gomi: vi.fn(), updateGomiPrice: vi.fn(), rows: vi.fn(), exportCsv: vi.fn(), forSlip: vi.fn() }));
vi.mock('../api/offSlipCharges', () => ({ offSlipChargeApi: api }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
import OffSlipChargeStatsPage from './OffSlipChargeStatsPage';
import OffSlipChargeTypesPage from './OffSlipChargeTypesPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { jstToday } from '../utils/transitionalDeduction';
import { monthRange, offSlipViewFloor, summarizeOffSlipRows } from '../utils/offSlipCharges';

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const row = (over: Record<string, unknown>) => ({ id: 1, slipId: 10, slipNo: 101500, customerName: '山田', paymentMethod: 'CASH',
  operatorName: '塚田', voided: false, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', quantity: 12.5, unitPrice: 20, amount: 250,
  createdAt: '2026-10-26T10:15:00', transactionDate: '2026-10-26T00:00:00', ...over });
const ROWS = [
  row({}),
  row({ id: 2, name: 'タイヤ', unitKind: 'PIECE', unitLabel: '本', quantity: 2, unitPrice: 350, amount: 700 }),
  row({ id: 3, slipId: 11, slipNo: 101501, paymentMethod: 'TRANSFER', amount: 400, quantity: 20 }),
  row({ id: 4, slipId: 12, slipNo: 101502, voided: true, amount: 9999 }),
];

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(cleanup);

describe('summarizeOffSlipRows / monthRange', () => {
  it('作廃は外す・件数は伝票の数・非現金の分', () => {
    expect(summarizeOffSlipRows(ROWS)).toEqual({ drawerTotal: 1350, slipCount: 2, nonCashInCash: 400 });
  });
  it('月の初日と末日（閏年の 2 月も）', () => {
    expect(monthRange('2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthRange('2026-10-26')).toEqual({ from: '2026-10-01', to: '2026-10-31' });
  });
});

describe('別収費用の数え（D 草稿 ⑤）', () => {
  it('🔴 袋の額＝作廃を除いた合計、非現金は「振込 → 現金で受取」、作廃は灰色で残る', async () => {
    useAuthStore.setState({ role: 'ADMIN' });
    api.rows.mockResolvedValue({ data: ROWS });
    render(<MemoryRouter><OffSlipChargeStatsPage /></MemoryRouter>);
    await flush();
    expect(screen.getByTestId('off-slip-drawer-total').textContent).toContain('¥1,350');
    expect(screen.getByTestId('off-slip-count').textContent).toBe('2');
    expect(screen.getByTestId('off-slip-noncash').textContent).toBe('¥400');
    const rows = screen.getAllByTestId('off-slip-stat-row');
    expect(rows).toHaveLength(4);
    expect(rows[2].textContent).toContain('振込 → 現金で受取');
    expect(rows[3].dataset.voided).toBe('true');
    expect(rows[3].textContent).toContain('作廃');
    expect(rows[0].textContent).toContain('10:15');
    expect(screen.getByTestId('off-slip-stat-total').textContent).toContain('¥1,350');
    expect(screen.getByTestId('off-slip-csv')).toBeTruthy();
  });

  it('🔴 管理者の画面は直近 7 日だけ（大王 2026-11-19）: 「7日」で 7 日分を読み、日付は 7 日前より前を選べない', async () => {
    useAuthStore.setState({ role: 'ADMIN' });
    api.rows.mockResolvedValue({ data: [] });
    render(<MemoryRouter><OffSlipChargeStatsPage /></MemoryRouter>);
    await flush();
    expect(screen.queryByRole('button', { name: '月' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '7日' }));
    await flush();
    const today = jstToday();
    expect(api.rows).toHaveBeenLastCalledWith(offSlipViewFloor(today), today);
    expect(screen.getByTestId('off-slip-view-limit').textContent).toContain('直近 7 日');
  });

  it('CSV は選んだ月を丸ごと出す（7 日より前の記録の出口・行は消さない）', async () => {
    useAuthStore.setState({ role: 'ADMIN' });
    api.rows.mockResolvedValue({ data: [] });
    api.exportCsv.mockResolvedValue({ data: 'x', headers: {} });
    render(<MemoryRouter><OffSlipChargeStatsPage /></MemoryRouter>);
    await flush();
    fireEvent.click(screen.getByTestId('off-slip-csv'));
    await flush();
    const m = monthRange(jstToday());
    expect(api.exportCsv).toHaveBeenLastCalledWith(m.from, m.to);
  });

  it('操作員は本日だけ（日付・月・CSV の操作を出さない）', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    api.rows.mockResolvedValue({ data: [] });
    render(<MemoryRouter><OffSlipChargeStatsPage /></MemoryRouter>);
    await flush();
    expect(api.rows).toHaveBeenCalledWith(jstToday(), jstToday());
    expect(screen.queryByTestId('off-slip-csv')).toBeNull();
    expect(screen.queryByRole('button', { name: '月' })).toBeNull();
  });
});

describe('ゴミの単価（裁定 151・1 種類・1 単価）', () => {
  const GOMI = { id: 1, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', defaultPrice: 150, showOnEntry: true, sortOrder: 10 };
  it('欄は 1 つだけ・Enter で保存・種類の追加／並び／削除は無い', async () => {
    useAuthStore.setState({ role: 'ADMIN' });
    api.gomi.mockResolvedValue({ data: GOMI });
    api.updateGomiPrice.mockImplementation((p: number) => Promise.resolve({ data: { ...GOMI, defaultPrice: p } }));
    render(<MemoryRouter><OffSlipChargeTypesPage /></MemoryRouter>);
    await flush();
    const boxes = screen.getAllByRole('textbox');
    expect(boxes).toHaveLength(1);
    expect((boxes[0] as HTMLInputElement).value).toBe('150');
    expect(screen.queryByRole('button', { name: /追加|上へ|下へ|削除/ })).toBeNull();
    expect(screen.queryByTestId('off-slip-type-add')).toBeNull();
    expect(api.types).not.toHaveBeenCalled();
    fireEvent.change(boxes[0], { target: { value: '180' } });
    expect(api.updateGomiPrice).not.toHaveBeenCalled();
    fireEvent.keyDown(boxes[0], { key: 'Enter' });
    await flush();
    expect(api.updateGomiPrice).toHaveBeenCalledWith(180);
    expect((boxes[0] as HTMLInputElement).value).toBe('180');
  });

  it('変えずに離れたら送らない・空は戻す', async () => {
    useAuthStore.setState({ role: 'ADMIN' });
    api.gomi.mockResolvedValue({ data: GOMI });
    render(<MemoryRouter><OffSlipChargeTypesPage /></MemoryRouter>);
    await flush();
    const box = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.blur(box);
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    await flush();
    expect(api.updateGomiPrice).not.toHaveBeenCalled();
    expect(box.value).toBe('150');
  });
});
