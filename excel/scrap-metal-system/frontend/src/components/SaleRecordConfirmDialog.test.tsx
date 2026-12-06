// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const confirmSaleRecord = vi.hoisted(() => vi.fn());

vi.mock('../api/slips', () => ({
  slipApi: { confirmSaleRecord: (...args: unknown[]) => confirmSaleRecord(...args) },
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

import SaleRecordConfirmDialog from './SaleRecordConfirmDialog';
import { useLayoutStore } from '../stores/useLayoutStore';

describe('SaleRecordConfirmDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    useLayoutStore.setState({ locale: 'ja-JP' });
    confirmSaleRecord.mockResolvedValue({ data: { status: 'CREATED', version: 3 } });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('時間が経過しても自動計上せず、売掛金が発生することを明示する', () => {
    render(<SaleRecordConfirmDialog slipId={91} slipNo={9001} onClose={vi.fn()} />);

    expect(screen.getByRole('dialog', { name: '売鉄記録へ記入' })).toBeTruthy();
    expect(screen.getByText(/時間経過では確定しません/)).toBeTruthy();
    expect(screen.getByText(/売掛金にも計上されます/)).toBeTruthy();

    vi.advanceTimersByTime(60_000);
    expect(confirmSaleRecord).not.toHaveBeenCalled();
  });

  it('明示ボタンを押した時だけ計上し、CREATED なら onConfirmed に version を渡す', async () => {
    vi.useRealTimers();
    const onClose = vi.fn();
    const onConfirmed = vi.fn();
    render(
      <SaleRecordConfirmDialog slipId={91} slipNo={9001} onClose={onClose} onConfirmed={onConfirmed} />,
    );

    fireEvent.click(screen.getByRole('button', { name: '売鉄記録へ記入' }));

    await waitFor(() => expect(confirmSaleRecord).toHaveBeenCalledWith(91));
    expect(onConfirmed).toHaveBeenCalledWith({ status: 'CREATED', version: 3 }, 91);   // 束では枚ごとに呼ぶので伝票 id も渡る
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('業務失敗（NOT_SALE 等）は onConfirmed を呼ばない — 200 でも計上済み扱いにしない', async () => {
    vi.useRealTimers();
    confirmSaleRecord.mockResolvedValue({ data: { status: 'NOT_SALE', message: '販売伝票ではありません' } });
    const onConfirmed = vi.fn();
    render(
      <SaleRecordConfirmDialog slipId={91} slipNo={9001} onClose={vi.fn()} onConfirmed={onConfirmed} />,
    );

    fireEvent.click(screen.getByRole('button', { name: '売鉄記録へ記入' }));

    await waitFor(() => expect(confirmSaleRecord).toHaveBeenCalled());
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it('言語を切り替えると説明だけが変わり、計上 API は呼ばない', () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    render(<SaleRecordConfirmDialog slipId={91} slipNo={9001} onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: '记入销售记录' })).toBeTruthy();
    expect(screen.getByText(/不会随时间经过而自动确认/)).toBeTruthy();

    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(screen.getByRole('dialog', { name: 'Add to sales records' })).toBeTruthy();
    expect(screen.getByText(/never confirmed automatically/)).toBeTruthy();
    expect(confirmSaleRecord).not.toHaveBeenCalled();
  });
});
