// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DraftListDialog from './DraftListDialog';
import { useLayoutStore } from '../stores/useLayoutStore';

const api = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), remove: vi.fn() }));
vi.mock('../api/slipDrafts', () => ({ slipDraftApi: api }));

const draft = {
  id: 41,
  version: 3,
  plateNo: '8801',
  customerName: '柳沢商店',
  itemCount: 2,
  totalAmount: 75083,
  updatedAt: '2026-09-07T01:00:00',
};

beforeEach(() => {
  vi.resetAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.list.mockResolvedValue({ data: [draft] });
  api.remove.mockResolvedValue({ data: undefined });
});
afterEach(cleanup);

describe('下書き一覧の破棄保護', () => {
  it('ごみ箱では削除せず、対象を示す確認後に一度だけ破棄する', async () => {
    render(<DraftListDialog open onClose={vi.fn()} onOpenDraft={vi.fn()} />);
    await screen.findByText('柳沢商店');

    fireEvent.click(screen.getByRole('button', { name: 'この下書きを破棄' }));
    expect(api.remove).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: '下書きを破棄しますか？' })).toBeTruthy();
    expect(screen.getByText(/8801 \/ 柳沢商店/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '下書きを破棄' }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledTimes(1));
    expect(api.remove).toHaveBeenCalledWith(41);
    await waitFor(() => expect(screen.queryByText('柳沢商店')).toBeNull());
  });

  it('キャンセルすると下書きも API も動かさない', async () => {
    render(<DraftListDialog open onClose={vi.fn()} onOpenDraft={vi.fn()} />);
    await screen.findByText('柳沢商店');
    fireEvent.click(screen.getByRole('button', { name: 'この下書きを破棄' }));
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }));

    expect(api.remove).not.toHaveBeenCalled();
    expect(screen.getByText('柳沢商店')).toBeTruthy();
  });
});
