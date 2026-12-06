// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ExpenseOpeningPreview, ExpenseOpeningRow } from '../../types';

const mocks = vi.hoisted(() => ({
  get: vi.fn(), history: vi.fn(), preview: vi.fn(), save: vi.fn(), toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('../../api/taxReports', () => ({
  taxReportApi: {
    getExpenseOpening: mocks.get, getExpenseOpeningHistory: mocks.history,
    previewExpenseOpening: mocks.preview, saveExpenseOpening: mocks.save,
  },
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));

import { useLayoutStore } from '../../stores/useLayoutStore';
import ExpenseOpeningCard from './ExpenseOpeningCard';

const row = (id: number, asOfDate: string, amount: number, note: string | null = null): ExpenseOpeningRow =>
  ({ id, asOfDate, amount, note, setBy: '山田', setAt: `2026-10-10T15:0${id}:00` });
const prev = (p: Partial<ExpenseOpeningPreview>): ExpenseOpeningPreview => ({
  applies: true, asOfDate: '2026-09-01', startAmount: -8290, depositsTotal: 300000, depositsCount: 1,
  expensesTotal: 285120, expensesCount: 42, carryover: 6590, csvLine: ',,,繰　越　,,,6590,,,,,,,,,', ...p,
});

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  mocks.get.mockResolvedValue({ data: '' });          // 204: 起点なし
  mocks.history.mockResolvedValue({ data: [] });
  mocks.preview.mockResolvedValue({ data: prev({ applies: true, asOfDate: '2000-01-01', startAmount: 0, carryover: 12480 }) });
});
afterEach(cleanup);

describe('経費繰越の起点カード', () => {
  it('起点が無いとき（204）: 累計から計算した繰越と「起点を設定」を出し、一切書かない', async () => {
    render(<ExpenseOpeningCard year={2026} month={10} />);
    expect(await screen.findByRole('button', { name: '起点を設定' })).toBeTruthy();
    expect(screen.getByTestId('expense-opening-card').textContent).toContain('12,480');
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.preview).toHaveBeenCalledWith(2026, 10, '2000-01-01', 0);
  });

  it('設定済み: 起点・繰越と算式・最終変更の 3 行。履歴は開くと 旧→新（同じ起点日付のひとつ前）', async () => {
    mocks.get.mockResolvedValue({ data: row(2, '2026-09-01', -8920, 'Excel を見直し') });
    mocks.history.mockResolvedValue({ data: [row(2, '2026-09-01', -8920, 'Excel を見直し'), row(1, '2026-09-01', -8290, 'Excel 8/31')] });
    mocks.preview.mockResolvedValue({ data: prev({ startAmount: -8920, carryover: 5960 }) });
    render(<ExpenseOpeningCard year={2026} month={10} />);
    expect(await screen.findByText('2026/09/01')).toBeTruthy();
    expect(screen.getByTestId('expense-opening-carry').textContent).toBe('5,960');
    expect(screen.getByTestId('expense-opening-card').textContent).toContain('−8,920');
    fireEvent.click(screen.getByRole('button', { name: /変更履歴（2）/ }));
    const history = within(screen.getByTestId('expense-opening-history'));
    expect(history.getByText('−8,290 → −8,920')).toBeTruthy();
    expect(history.getByText('（なし） → −8,290')).toBeTruthy();
  });

  it('入力が不正なら赤字を出し保存できない（日付は今日以前・金額は整数円）', async () => {
    render(<ExpenseOpeningCard year={2026} month={10} />);
    fireEvent.click(await screen.findByRole('button', { name: '起点を設定' }));
    fireEvent.change(screen.getByLabelText('起点の日付'), { target: { value: '2099-01-01' } });
    fireEvent.change(screen.getByLabelText('残高（円）'), { target: { value: '−8,920.5' } });
    expect(screen.getByText('円の整数で入れてください（小数・文字は不可）。')).toBeTruthy();
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('入力が通ると保存前プレビュー（旧値を消して新値・CSV の繰越行）。保存で PUT して読み直す', async () => {
    mocks.get.mockResolvedValueOnce({ data: '' });
    render(<ExpenseOpeningCard year={2026} month={10} />);
    fireEvent.click(await screen.findByRole('button', { name: '起点を設定' }));
    mocks.preview.mockResolvedValue({ data: prev({}) });
    fireEvent.change(screen.getByLabelText('起点の日付'), { target: { value: '2026-09-01' } });
    fireEvent.change(screen.getByLabelText('残高（円）'), { target: { value: '−8,290' } });
    await waitFor(() => expect(screen.getByTestId('expense-opening-preview-carry').textContent).toContain('6,590'));
    expect(mocks.preview).toHaveBeenLastCalledWith(2026, 10, '2026-09-01', -8290);
    expect(screen.getByTestId('expense-opening-csv').textContent).toContain(',,,繰　越　,,,6590,,,,,,,,,');
    mocks.save.mockResolvedValue({ data: row(1, '2026-09-01', -8290) });
    mocks.get.mockResolvedValue({ data: row(1, '2026-09-01', -8290) });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ asOfDate: '2026-09-01', amount: -8290, note: undefined }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalled());
  });

  it('起点が対象月より後（applies=false）: 繰越は変わらないと言う', async () => {
    render(<ExpenseOpeningCard year={2026} month={10} />);
    fireEvent.click(await screen.findByRole('button', { name: '起点を設定' }));
    mocks.preview.mockResolvedValue({ data: prev({ applies: false, asOfDate: '2026-10-05', carryover: 6590 }) });
    fireEvent.change(screen.getByLabelText('起点の日付'), { target: { value: '2026-10-05' } });
    fireEvent.change(screen.getByLabelText('残高（円）'), { target: { value: '1' } });
    await waitFor(() => expect(screen.getByText(/この月の繰越は変わりません（6,590 のまま）/)).toBeTruthy());
  });

  it('起点の日に入金があれば二重計上を知らせる（保存は止めない）・無ければ出さない', async () => {
    render(<ExpenseOpeningCard year={2026} month={10} />);
    fireEvent.click(await screen.findByRole('button', { name: '起点を設定' }));
    mocks.preview.mockResolvedValue({ data: prev({ asOfDayDepositsCount: 2 }) });
    fireEvent.change(screen.getByLabelText('起点の日付'), { target: { value: '2026-10-01' } });
    fireEvent.change(screen.getByLabelText('残高（円）'), { target: { value: '1' } });
    expect(screen.getByTestId('expense-opening-asof-slot').className).toContain('min-h-[66px]');
    const hint = await screen.findByTestId('expense-opening-asof-deposits');
    expect(hint.textContent).toMatch(/2 件.*二重/);
    mocks.preview.mockResolvedValue({ data: prev({ asOfDayDepositsCount: 0 }) });
    fireEvent.change(screen.getByLabelText('残高（円）'), { target: { value: '2' } });
    await waitFor(() => expect(screen.queryByTestId('expense-opening-asof-deposits')).toBeNull());
    expect(screen.getByTestId('expense-opening-asof-slot').className).toContain('min-h-[66px]');
  });

  it('±で符号を反転できる', async () => {
    render(<ExpenseOpeningCard year={2026} month={10} />);
    fireEvent.click(await screen.findByRole('button', { name: '起点を設定' }));
    const amount = screen.getByLabelText('残高（円）') as HTMLInputElement;
    fireEvent.change(amount, { target: { value: '8290' } });
    fireEvent.click(screen.getByRole('button', { name: '符号を反転' }));
    expect(amount.value).toBe('-8290');
  });
});
