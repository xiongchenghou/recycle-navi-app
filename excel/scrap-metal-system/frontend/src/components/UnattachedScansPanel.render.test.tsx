// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import UnattachedScansPanel, { formatReceivedAt } from './UnattachedScansPanel';
import { unattachedScansApi, type UnattachedScan } from '../api/unattachedScans';
import { useLayoutStore } from '../stores/useLayoutStore';

const row = (over: Partial<UnattachedScan> = {}): UnattachedScan => ({
  intakeId: 11, sessionId: 's', receivedAt: '2026-10-12T15:10:03', customerId: 7,
  masterName: '合成', idName: '合成 太郎', slipNos: '100001', reason: 'SURNAME_ONLY', ...over,
});

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('証明書が顧客に紐付いていない受付（大王 2026-10-12）', () => {
  it('行に 受付時刻・伝票・両方の名前・理由 が出る', async () => {
    vi.spyOn(unattachedScansApi, 'list').mockResolvedValue({ data: [row()] } as never);
    render(<UnattachedScansPanel />);
    const r = await screen.findByTestId('unattached-row');
    expect(r.textContent).toContain('10/12 15:10');
    expect(r.textContent).toContain('No.100001');
    expect(r.textContent).toContain('合成 太郎');
    expect(r.textContent).toContain('主档が姓だけ');
  });

  it('🔴「この方に紐付け」で attach を呼び、行が消える', async () => {
    vi.spyOn(unattachedScansApi, 'list').mockResolvedValue({ data: [row(), row({ intakeId: 12, reason: 'NAME_DIFFERS', idName: '別人 花子' })] } as never);
    const attach = vi.spyOn(unattachedScansApi, 'attach').mockResolvedValue({ data: row() } as never);
    render(<UnattachedScansPanel />);
    await screen.findAllByTestId('unattached-row');
    fireEvent.click(screen.getAllByTestId('unattached-attach')[0]);
    await waitFor(() => expect(screen.getAllByTestId('unattached-row')).toHaveLength(1));
    expect(attach).toHaveBeenCalledWith(11);
  });

  it('🔴「別の方なので紐付けない」で dismiss を呼び、行が消える', async () => {
    vi.spyOn(unattachedScansApi, 'list').mockResolvedValue({ data: [row({ reason: 'NAME_DIFFERS' })] } as never);
    const dismiss = vi.spyOn(unattachedScansApi, 'dismiss').mockResolvedValue({ data: undefined } as never);
    render(<UnattachedScansPanel />);
    await screen.findByTestId('unattached-row');
    fireEvent.click(screen.getByTestId('unattached-dismiss'));
    await waitFor(() => expect(screen.queryByTestId('unattached-row')).toBeNull());
    expect(dismiss).toHaveBeenCalledWith(11);
  });

  it('🔴 別の画面・後日の来店で先に片付いていた（409 UNATTACHED_SCAN_GONE）→ 赤字にせず行を外して一覧を取り直す', async () => {
    const list = vi.spyOn(unattachedScansApi, 'list')
      .mockResolvedValueOnce({ data: [row()] } as never)
      .mockResolvedValue({ data: [] } as never);
    vi.spyOn(unattachedScansApi, 'attach').mockRejectedValue(Object.assign(new Error('409'), {
      isAxiosError: true,
      response: { status: 409, data: { status: 409, code: 'UNATTACHED_SCAN_GONE', message: 'この受付はもう一覧にありません（先に処理されています）' } },
    }));
    const sonner = await import('sonner');
    const error = vi.spyOn(sonner.toast, 'error');
    const info = vi.spyOn(sonner.toast, 'info');
    render(<UnattachedScansPanel />);
    await screen.findByTestId('unattached-row');
    fireEvent.click(screen.getByTestId('unattached-attach'));
    await waitFor(() => expect(screen.queryByTestId('unattached-row')).toBeNull());
    expect(error).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith('もう片付いていました（一覧を新しくしました）');
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('🔴 開きっぱなしの画面へ戻ってきたら一覧を取り直す（10-13 の行が 10-18 まで残っていた）', async () => {
    const list = vi.spyOn(unattachedScansApi, 'list')
      .mockResolvedValueOnce({ data: [row()] } as never)
      .mockResolvedValue({ data: [] } as never);
    render(<UnattachedScansPanel />);
    await screen.findByTestId('unattached-row');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(screen.queryByTestId('unattached-row')).toBeNull());
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('🔴 取り直しが一時的に失敗しても、表示中の一覧は消さない（Codex #916 P2）', async () => {
    vi.spyOn(unattachedScansApi, 'list')
      .mockResolvedValueOnce({ data: [row()] } as never)
      .mockRejectedValue(new Error('timeout'));
    render(<UnattachedScansPanel />);
    await screen.findByTestId('unattached-row');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('unattached-row')).toBeTruthy();
    expect(screen.queryByText(/まだ利用できません/)).toBeNull();
  });

  it('0 件は「ありません」、後端が無い（404）ときは欄だけ「まだ利用できません」', async () => {
    vi.spyOn(unattachedScansApi, 'list').mockResolvedValue({ data: [] } as never);
    render(<UnattachedScansPanel />);
    expect(await screen.findByText('ありません')).toBeTruthy();
    cleanup();
    vi.spyOn(unattachedScansApi, 'list').mockRejectedValue(new Error('404'));
    render(<UnattachedScansPanel />);
    expect(await screen.findByText(/まだ利用できません/)).toBeTruthy();
  });

  it('時刻の表示', () => {
    expect(formatReceivedAt('2026-01-05T08:07:00')).toBe('1/5 08:07');
    expect(formatReceivedAt(null)).toBe('—');
  });
});
