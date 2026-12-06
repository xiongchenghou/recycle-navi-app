// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const searchPaged = vi.hoisted(() => vi.fn());
const correctSlipType = vi.hoisted(() => vi.fn());
const batchCorrectSlipType = vi.hoisted(() => vi.fn());
const batchDelete = vi.hoisted(() => vi.fn());
const batchVoid = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({ slipApi: { searchPaged, correctSlipType, batchCorrectSlipType, batchDelete, batchVoid } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('not used')) } }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: vi.fn(), warning: toastWarning } }));
import TransactionHistory from './TransactionHistory';

const slip: Slip = {
  id: 3, slipNo: 10003, transactionDate: '2026-09-06T10:00:00+09:00', customerName: '訂正確認の取引先', plateNo: '3300',
  region: '', operatorName: '担当', remarks: '', printedAt: '2026-09-06T10:01:00+09:00', ledgerConfirmedAt: null,
  totalNetWeight: 20, totalAmount: 10000, taxAmount: 909, slipType: 'PURCHASE', status: 'PRINTED', paymentMethod: 'CASH', items: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll();
});
afterEach(cleanup);

async function open(slips: Slip[]) {
  searchPaged.mockResolvedValue({ data: { list: slips, total: slips.length, totalPages: 1 } });
  render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
  return screen.findByRole('table');
}

describe('伝票訂正・完全削除の実行前説明', () => {
  it.each(['PURCHASE', 'SALE'] as const)('%s からの一括訂正は合計・消費税と発行済み伝票への影響を説明する', async (slipType) => {
    const table = await open([{ ...slip, slipType }]);
    fireEvent.click(within(table).getAllByRole('checkbox')[0]);
    const action = screen.getByRole('button', { name: slipType === 'PURCHASE' ? '1件を売鉄へ訂正' : '1件を仕入へ訂正' });
    expect(action.title).toContain('合計金額・消費税を再計算');
    fireEvent.click(action);

    const dialog = screen.getByRole('dialog', { name: '取引区分の一括訂正' });
    expect(within(dialog).getByText('合計金額・消費税を再計算します')).toBeTruthy();
    expect(within(dialog).getByText(/買取は内税・販売は外税/)).toBeTruthy();
    expect(within(dialog).getByText(/前回の印刷内容が保存されている場合/)).toBeTruthy();
    expect(dialog.textContent).not.toContain('金額は変わりません');
    expect(dialog.textContent).not.toContain('消費税・印刷済みの状態はそのまま');
    expect(batchCorrectSlipType).not.toHaveBeenCalled();
  });

  it('離れた番号の作廃伝票でも削除確認を開き、作廃条件と取消不可を明示する', async () => {
    const table = await open([{ ...slip, id: 1, slipNo: 10001, status: 'VOID' }, { ...slip, status: 'VOID' }]);
    fireEvent.click(within(table).getAllByRole('checkbox')[0]);
    fireEvent.click(screen.getByRole('button', { name: '一括削除' }));

    const dialog = screen.getByRole('dialog', { name: '一括削除の確認' });
    expect(within(dialog).getByText(/選択した伝票がすべて作廃済みで、印刷していない必要/)).toBeTruthy();
    expect(within(dialog).getByText(/番号の位置・連続性は問いません/)).toBeTruthy();
    expect(within(dialog).getByText(/監査ログと台帳の行は残ります。番号は再利用せず/)).toBeTruthy();
    expect(within(dialog).queryByTestId('batch-delete-printed')).toBeNull();
    expect(dialog.textContent).not.toContain('連続する末尾のブロックだけ');
    expect(within(dialog).getByText('この操作は取り消せません！')).toBeTruthy();
    expect(batchDelete).not.toHaveBeenCalled();
  });

  it('🔴 印刷した伝票が混じると、番号を言って削除を押せない', async () => {
    const table = await open([{ ...slip, id: 1, slipNo: 10001, status: 'VOID', everPrinted: true }, { ...slip, status: 'VOID', everPrinted: false }]);
    fireEvent.click(within(table).getAllByRole('checkbox')[0]);
    fireEvent.click(screen.getByRole('button', { name: '一括削除' }));
    const dialog = await screen.findByRole('dialog', { name: '一括削除の確認' });
    expect(within(dialog).getByTestId('batch-delete-printed').textContent).toContain('No.10001');
    expect((within(dialog).getByRole('button', { name: '一括削除する' }) as HTMLButtonElement).disabled).toBe(true);
    expect(batchDelete).not.toHaveBeenCalled();
  });

  it('単張訂正の確認と成功通知でも再印刷が訂正後の金額になるとは約束しない', async () => {
    await open([slip]);
    fireEvent.click(screen.getByTitle('取引区分を「売鉄」へ訂正'));
    const dialog = screen.getByRole('dialog', { name: '取引区分の訂正' });
    expect(within(dialog).getByText(/前回の印刷内容が保存されている場合/)).toBeTruthy();
    correctSlipType.mockResolvedValueOnce({ data: { ...slip, slipType: 'SALE', totalAmount: 11000 } });
    fireEvent.click(within(dialog).getByRole('button', { name: /訂正/ }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const options = toastSuccess.mock.lastCall?.[1];
    expect(options.description).toContain('前回の印刷内容が保存されている場合');
    expect(options.description).not.toContain('渡し直すなら印刷し直して');
    expect(options.action.label).toBe('再印刷');
    expect(correctSlipType).toHaveBeenCalledWith(3, 'SALE', undefined, '担当');
  });
});

describe('一括作廃の通知は実際に作廃できた枚数を言う', () => {
  const two = [{ ...slip, id: 1, slipNo: 10001 }, { ...slip, id: 2, slipNo: 10002 }];

  async function runBatchVoid() {
    const table = await open(two);
    fireEvent.click(within(table).getAllByRole('checkbox')[0]); // 全選択
    fireEvent.click(screen.getByRole('button', { name: '一括作廃' }));
    const dialog = screen.getByRole('dialog', { name: '一括作廃の確認' });
    fireEvent.click(within(dialog).getByRole('button', { name: '一括作廃する' }));
    await waitFor(() => expect(batchVoid).toHaveBeenCalled());
  }

  it('🔴 2 枚選んで後端が 1 枚だけ作廃（残りは対象外）: 「2 件作廃した」と言わず、警告で 1／2 を告げる', async () => {
    batchVoid.mockResolvedValueOnce({ data: { success: true, count: 1 } });
    await runBatchVoid();
    await waitFor(() => expect(toastWarning).toHaveBeenCalled());
    expect(toastWarning.mock.lastCall?.[0]).toContain('2 枚のうち 1 枚だけ');
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('全部作廃できたときは従来どおり成功（件数は後端の実数）', async () => {
    batchVoid.mockResolvedValueOnce({ data: { success: true, count: 2 } });
    await runBatchVoid();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(toastSuccess.mock.lastCall?.[0]).toBe('2件の伝票を作廃しました');
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it('🔴 一括作廃は理由が空だと押せない（後端も 400）', async () => {
    const table = await open(two);
    fireEvent.click(within(table).getAllByRole('checkbox')[0]);
    fireEvent.click(screen.getByRole('button', { name: '一括作廃' }));
    const dialog = screen.getByRole('dialog', { name: '一括作廃の確認' });
    const input = within(dialog).getByLabelText('作廃理由');
    fireEvent.change(input, { target: { value: '   ' } });
    expect((within(dialog).getByRole('button', { name: '一括作廃する' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'テスト整理' } });
    expect((within(dialog).getByRole('button', { name: '一括作廃する' }) as HTMLButtonElement).disabled).toBe(false);
    expect(batchVoid).not.toHaveBeenCalled();
  });
});

describe('単票の作廃も理由必須', () => {
  it('🔴 理由が空のあいだ「作廃する」は押せない。書けば押せて、前後の空白を落として送る', async () => {
    const deleteSlip = vi.fn().mockResolvedValue({});
    (await import('../api/slips')).slipApi.delete = deleteSlip as never;
    await open([{ ...slip, status: 'SAVED' }]);
    fireEvent.click(screen.getByTitle('作廃'));
    const dialog = screen.getByRole('dialog', { name: '伝票作廃' });
    const confirm = within(dialog).getByRole('button', { name: '作廃する' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('作廃理由（必須）'), { target: { value: ' 重複 ' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(deleteSlip).toHaveBeenCalledWith(3, '重複', '担当'));
  });
});
