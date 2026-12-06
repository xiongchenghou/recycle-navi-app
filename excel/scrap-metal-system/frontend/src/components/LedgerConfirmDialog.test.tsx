// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const confirmSlip = vi.hoisted(() => vi.fn());

vi.mock('../api/cashManagement', () => ({
  cashApi: { confirmSlip: (...args: unknown[]) => confirmSlip(...args) },
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

import { toast } from 'sonner';
import LedgerConfirmDialog from './LedgerConfirmDialog';
import { useLayoutStore } from '../stores/useLayoutStore';

describe('LedgerConfirmDialog', () => {
  beforeEach(() => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    vi.useFakeTimers();
    vi.clearAllMocks();
    confirmSlip.mockResolvedValue({ data: { warning: null } });
  });

  it.each([
    ['zh-CN', '记入出纳账', '现金收购的记入金额'],
    ['en-US', 'Post to cash ledger', 'Cash purchases are included'],
  ] as const)('%s は確認内容を翻訳する', (locale, action, effect) => {
    useLayoutStore.setState({ locale });
    render(<LedgerConfirmDialog slipId={91} slipNo={9001} onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: action })).toBeTruthy();
    expect(screen.getByText(new RegExp(effect))).toBeTruthy();
    expect(screen.getByText(/9001/)).toBeTruthy();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('時間が経過しても自動記入せず、支払方法ごとの現金日結への影響を明示する', () => {
    render(
      <LedgerConfirmDialog slipId={91} slipNo={9001} onClose={vi.fn()} />,
    );

    expect(screen.getByRole('dialog', { name: '出納帳へ記入' })).toBeTruthy();
    expect(screen.getByText(/時間経過では確定しません/)).toBeTruthy();
    expect(screen.getByText(/現金の買取は、記入額が現金日結の支払額に反映されます/)).toBeTruthy();
    expect(screen.queryByText(/月結・振込は手元現金の残高に影響しません/)).toBeNull(); // 既定は現金: 関係する 1 文だけ
    expect(screen.queryByText(/今日の現金業務/)).toBeNull();
    expect(screen.queryByText(/残り.*秒/)).toBeNull();

    vi.advanceTimersByTime(60_000);
    expect(confirmSlip).not.toHaveBeenCalled();
  });

  it('操作者が明示ボタンを押した時だけ出納帳へ記入する', async () => {
    vi.useRealTimers();
    const onClose = vi.fn();
    const onConfirmed = vi.fn();
    render(
      <LedgerConfirmDialog
        slipId={91}
        slipNo={9001}
        onClose={onClose}
        onConfirmed={onConfirmed}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '出納帳へ記入' }));

    await waitFor(() => expect(confirmSlip).toHaveBeenCalledWith(91));
    expect(onConfirmed).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // A 査読 2026-11-18（#1741）: 既定の口（後端）の warning を落としても 87 項が緑だった穴を塞ぐ
  it('後端が warning を返したら（買掛金が立たない等）必ず黄色で知らせる', async () => {
    vi.useRealTimers();
    confirmSlip.mockResolvedValue({ data: { warning: '顧客未登録のため買掛金を計上できませんでした' } });
    render(<LedgerConfirmDialog slipId={91} slipNo={9001} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '出納帳へ記入' }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('顧客未登録のため買掛金を計上できませんでした', { duration: 10000 }));
  });
});
