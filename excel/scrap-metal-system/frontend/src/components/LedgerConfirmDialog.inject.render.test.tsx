// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const confirmSlip = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }));
vi.mock('../api/cashManagement', () => ({ cashApi: { confirmSlip: (...a: unknown[]) => confirmSlip(...a) } }));
vi.mock('sonner', () => ({ toast }));

import LedgerConfirmDialog from './LedgerConfirmDialog';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * B3（2026-11-18）: 記入の口を外から渡せる。Excel 加載項は断網時に手元の台帳へ書くため。
 * 🔴 渡されたら後端を叩かない／warning・失敗で止まる束は既定と同じ振る舞い。
 */
describe('LedgerConfirmDialog — confirm 注入', () => {
  beforeEach(() => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    vi.clearAllMocks();
    confirmSlip.mockResolvedValue({ data: {} });
  });
  afterEach(() => { cleanup(); });

  it('confirm を渡すと、それだけを呼び後端（cashApi）は呼ばない', async () => {
    const confirm = vi.fn().mockResolvedValue({});
    const onConfirmed = vi.fn();
    render(<LedgerConfirmDialog slipId={9} slipNo={100035} onClose={() => {}} onConfirmed={onConfirmed} confirm={confirm} />);
    fireEvent.click(screen.getByRole('button', { name: '出納帳へ記入' }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith([9]));
    expect(confirm).toHaveBeenCalledWith(9);
    expect(confirmSlip).not.toHaveBeenCalled();
  });

  it('注入した confirm の warning も必ず知らせる', async () => {
    const confirm = vi.fn().mockResolvedValue({ warning: '買掛金が立ちませんでした' });
    render(<LedgerConfirmDialog slipId={9} slipNo={1} onClose={() => {}} confirm={confirm} />);
    fireEvent.click(screen.getByRole('button', { name: '出納帳へ記入' }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('買掛金が立ちませんでした', { duration: 10000 }));
  });

  it('束の途中で注入 confirm が失敗したら、そこで止まる（残りは記入しない）', async () => {
    const confirm = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    const onConfirmed = vi.fn();
    render(<LedgerConfirmDialog slipId={1} slipNo={11} onClose={() => {}} onConfirmed={onConfirmed} confirm={confirm}
      group={[{ id: 1, no: 11 }, { id: 2, no: 12 }, { id: 3, no: 13 }]} />);
    fireEvent.click(screen.getByRole('button', { name: '出納帳へ記入' }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith([1]));
    expect(confirm.mock.calls.map(c => c[0])).toEqual([1, 2]);
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it('confirm を渡さなければ従来どおり後端へ（Web の全呼び出し元）', async () => {
    const onConfirmed = vi.fn();
    render(<LedgerConfirmDialog slipId={9} slipNo={1} onClose={() => {}} onConfirmed={onConfirmed} />);
    fireEvent.click(screen.getByRole('button', { name: '出納帳へ記入' }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith([9]));
    expect(confirmSlip).toHaveBeenCalledWith(9);
  });
});
