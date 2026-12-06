// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ getAll: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() }));
vi.mock('../api/remarks', () => ({ remarkApi: api }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

import RemarkSettings from './RemarkSettings';
import { useLayoutStore } from '../stores/useLayoutStore';

const rows = [
  { id: 11, text: '雨天のため', useCount: 3, lastUsed: null, createdAt: '2026-11-01T09:00:00' },
  { id: 12, text: '午後の便', useCount: 1, lastUsed: null, createdAt: '2026-11-01T09:00:00' },
];

async function pressDeleteOfFirstRow() {
  render(<MemoryRouter><RemarkSettings /></MemoryRouter>);
  const row = (await screen.findByText('雨天のため')).closest('tr')!;
  await act(async () => { fireEvent.click(within(row).getByRole('button', { name: '削除' })); });
  return screen.findByRole('dialog', { name: 'この備考を削除します' });
}

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.getAll.mockResolvedValue({ data: rows });
  api.delete.mockResolvedValue({ data: null });
});
afterEach(cleanup);

describe('備考の削除は確認してから（物理削除）', () => {
  it('「削除」を押しただけでは消さず、やめれば何も送らない', async () => {
    const dialog = await pressDeleteOfFirstRow();
    expect(api.delete).not.toHaveBeenCalled();
    expect(within(dialog).getByText('候補の一覧から消えます。元に戻せません。')).toBeTruthy();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'やめる' })); });
    expect(api.delete).not.toHaveBeenCalled();
    expect(screen.getByText('雨天のため')).toBeTruthy();
  });

  it('確認すると押した行だけ消して読み直す', async () => {
    const dialog = await pressDeleteOfFirstRow();
    const loads = api.getAll.mock.calls.length;
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '削除する' })); });
    expect(api.delete).toHaveBeenCalledTimes(1);
    expect(api.delete).toHaveBeenCalledWith(11);
    await waitFor(() => expect(api.getAll.mock.calls.length).toBeGreaterThan(loads));
    expect(toast.success).toHaveBeenCalled();
  });

  it('消せなければ言う（成功とは言わない）', async () => {
    api.delete.mockRejectedValue(new Error('offline'));
    const dialog = await pressDeleteOfFirstRow();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '削除する' })); });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });
});
