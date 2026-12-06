// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { companySettingsApi } from '../../api/companySettings';
import { useLayoutStore } from '../../stores/useLayoutStore';
import MonthlyPurchaseTargetPanel from './MonthlyPurchaseTargetPanel';

vi.mock('../../api/companySettings', () => ({
  companySettingsApi: { getMonthlyTarget: vi.fn(), saveMonthlyTarget: vi.fn() },
}));

const getTarget = vi.mocked(companySettingsApi.getMonthlyTarget);
const saveTarget = vi.mocked(companySettingsApi.saveMonthlyTarget);

describe('MonthlyPurchaseTargetPanel', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    useLayoutStore.setState({ locale: 'ja-JP' });
    getTarget.mockImplementation(async (month: string) => ({ data: { month, purchaseAmount: null } }) as never);
  });

  const input = () => screen.getByLabelText('仕入目標（税込金額）') as HTMLInputElement;
  const saveButton = () => screen.getByRole('button', { name: '目標を保存' }) as HTMLButtonElement;

  it('未設定の月は空欄で、変えるまで保存できない', async () => {
    render(<MonthlyPurchaseTargetPanel />);
    await screen.findByText('この月の目標はまだ設定されていません');
    expect(input().value).toBe('');
    expect(saveButton().disabled).toBe(true);
  });

  it('全角で打った目標を数値で保存し、保存者を出す', async () => {
    saveTarget.mockResolvedValue({ data: { month: '2026-10', purchaseAmount: 80000000, updatedBy: 'makoto', updatedAt: '2026-10-22T09:15:00' } } as never);
    render(<MonthlyPurchaseTargetPanel />);
    await screen.findByText('この月の目標はまだ設定されていません');
    fireEvent.change(input(), { target: { value: '８０，０００，０００' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(saveTarget).toHaveBeenCalledTimes(1));
    expect(saveTarget.mock.calls[0][0].purchaseAmount).toBe(80000000);
    expect(await screen.findByText('makoto が 2026-10-22 09:15 に保存')).toBeTruthy();
    expect(input().value).toBe('80,000,000');
  });

  it('0 や文字は保存させず、理由を出す', async () => {
    render(<MonthlyPurchaseTargetPanel />);
    await screen.findByText('この月の目標はまだ設定されていません');
    fireEvent.change(input(), { target: { value: '0' } });
    expect(screen.getByRole('alert').textContent).toContain('1 円以上の整数');
    expect(saveButton().disabled).toBe(true);
  });

  it('設定済みの月を空欄で保存すると null を送って目標を消す', async () => {
    getTarget.mockResolvedValue({ data: { month: '2026-10', purchaseAmount: 5000000, updatedBy: 'a', updatedAt: '2026-10-01T08:00:00' } } as never);
    saveTarget.mockResolvedValue({ data: { month: '2026-10', purchaseAmount: null } } as never);
    render(<MonthlyPurchaseTargetPanel />);
    await waitFor(() => expect(input().value).toBe('5,000,000'));
    fireEvent.change(input(), { target: { value: '' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(saveTarget).toHaveBeenCalledTimes(1));
    expect(saveTarget.mock.calls[0][0].purchaseAmount).toBeNull();
  });

  it('前の月へ送ると、その月を読み直す', async () => {
    render(<MonthlyPurchaseTargetPanel />);
    await screen.findByText('この月の目標はまだ設定されていません');
    const first = getTarget.mock.calls[0][0];
    fireEvent.click(screen.getByRole('button', { name: '前の月' }));
    await waitFor(() => expect(getTarget).toHaveBeenCalledTimes(2));
    expect(getTarget.mock.calls[1][0]).not.toBe(first);
  });

  it('月を送った後に前の月の応答が遅れて届いても、今の月の欄を上書きしない', async () => {
    let resolveFirst: (v: unknown) => void = () => {};
    getTarget.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }) as never);
    getTarget.mockImplementationOnce(async (month: string) => ({ data: { month, purchaseAmount: 3000000 } }) as never);
    render(<MonthlyPurchaseTargetPanel />);
    const first = getTarget.mock.calls[0][0];
    fireEvent.click(screen.getByRole('button', { name: '前の月' }));
    await waitFor(() => expect(input().value).toBe('3,000,000'));
    resolveFirst({ data: { month: first, purchaseAmount: 9000000 } });
    await new Promise((r) => setTimeout(r, 0));
    expect(input().value).toBe('3,000,000');
  });

  it('保存中は月を送れない（保存の応答が別の月の欄へ入らない）', async () => {
    saveTarget.mockImplementation(() => new Promise(() => {}) as never);
    render(<MonthlyPurchaseTargetPanel />);
    await screen.findByText('この月の目標はまだ設定されていません');
    fireEvent.change(input(), { target: { value: '1000' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(saveTarget).toHaveBeenCalledTimes(1));
    expect((screen.getByRole('button', { name: '前の月' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '次の月' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
