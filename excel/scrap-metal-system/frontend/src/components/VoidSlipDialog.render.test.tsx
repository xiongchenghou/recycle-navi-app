// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AxiosError } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import VoidSlipDialog from './VoidSlipDialog';
import { slipApi } from '../api/slips';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../api/slips', () => ({ slipApi: { delete: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const del = vi.mocked(slipApi.delete);
const T1 = { id: 11, slipNo: 50231, customerName: '山田商会', totalAmount: 38_200, paymentMethod: 'CASH', fromExcel: true, transactionDate: '2026-10-07' };
const T2 = { id: 12, slipNo: 100288, customerName: '鈴木商店', totalAmount: 27_400, paymentMethod: 'MONTHLY', fromExcel: false, transactionDate: '2026-10-08' };

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '熊田' } as never);
  vi.clearAllMocks();
  del.mockResolvedValue({} as never);
});
afterEach(() => cleanup());

const open = (targets = [T1], onVoided = vi.fn(), onClose = vi.fn()) => {
  render(<VoidSlipDialog targets={targets} onVoided={onVoided} onClose={onClose} />);
  return { onVoided, onClose };
};
const next = () => screen.getByRole('button', { name: '作廃へ進む…' });

describe('VoidSlipDialog — 理由必須・2 段階・実際に作廃できた枚数だけ数える', () => {
  it('🔴 理由を選ぶまで進めない／「その他」は文言が要る／確認を通るまで作廃は呼ばれない', async () => {
    open();
    expect((next() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'その他' }));
    expect((next() as HTMLButtonElement).disabled).toBe(true); // 文言が空
    fireEvent.change(screen.getByLabelText('理由の詳しい内容'), { target: { value: '客の都合' } });
    expect((next() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(next());
    expect(screen.getByTestId('void-confirm-line')).toBeTruthy();
    expect(del).not.toHaveBeenCalled(); // 赤い確認の前では呼ばない
  });

  it('確認の「作廃する」で 1 回だけ呼ぶ（理由は日本語固定・操作員つき）。戻れる', async () => {
    const { onVoided, onClose } = open();
    fireEvent.click(screen.getByRole('button', { name: '重複して入力した' }));
    fireEvent.click(next());
    fireEvent.click(screen.getByRole('button', { name: '戻る' }));
    expect(screen.queryByTestId('void-confirm-line')).toBeNull();
    fireEvent.click(next());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '作廃する（1 枚）' })); });
    expect(del).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith(11, '重複して入力した', '熊田');
    expect(onVoided).toHaveBeenCalledWith([11]);
    expect(onClose).toHaveBeenCalled();
  });

  it('Excel 由来の伝票が混ざるときだけ「Excel で記録するが断られる」注意を出す', () => {
    open([T2]);
    expect(screen.queryByTestId('void-excel-hint')).toBeNull();
    cleanup();
    open([T1, T2]);
    expect(screen.getByTestId('void-excel-hint')).toBeTruthy();
  });

  it('🔴 一括で 1 枚だけ失敗: 成功した 1 枚だけ返し、失敗は理由つきで残す（ダイアログは閉じない）', async () => {
    del.mockResolvedValueOnce({} as never).mockRejectedValueOnce(
      new AxiosError('conflict', 'ERR_BAD_REQUEST', undefined, undefined, { status: 409, data: { message: '支払済みのため作廃できません' } } as never)
    );
    const { onVoided, onClose } = open([T1, T2]);
    fireEvent.click(screen.getByRole('button', { name: 'テストで作った' }));
    fireEvent.click(next());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '作廃する（2 枚）' })); });
    expect(del).toHaveBeenCalledTimes(2);
    expect(onVoided).toHaveBeenCalledWith([11]);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('void-failures').textContent).toContain('100288');
    expect(screen.getByTestId('void-failures').textContent).toContain('支払済み');
  });
});
