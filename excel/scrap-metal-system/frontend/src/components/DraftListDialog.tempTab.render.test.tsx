// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DraftListDialog from './DraftListDialog';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { TempSlipView } from '../api/tempSlips';

const drafts = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), remove: vi.fn() }));
const temp = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));
vi.mock('../api/slipDrafts', () => ({ slipDraftApi: drafts }));
vi.mock('../api/tempSlips', () => ({ tempSlipApi: temp }));

function rec(over: Partial<TempSlipView> = {}): TempSlipView {
  return {
    id: 1, tempNo: 42, tempNoLabel: '仮No. 0042', status: 'ISSUED', slipType: 'PURCHASE', itemSummary: '鉄 他1件',
    totalWeight: 135.7, priceComplete: false, issuedAt: '2026-10-05T14:32:00', printCount: 1, ...over,
  };
}

const pending = [rec(), rec({ id: 2, tempNo: 41, tempNoLabel: '仮No. 0041', itemSummary: 'アルミ 8kg', issuedAt: '2026-10-05T11:10:00' })];
const converted = [rec({ id: 3, tempNo: 40, tempNoLabel: '仮No. 0040', status: 'CONVERTED', itemSummary: '鉄 220.3kg', issuedAt: '2026-10-04T16:45:00' })];

beforeEach(() => {
  vi.resetAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  drafts.list.mockResolvedValue({ data: [] });
  temp.list.mockImplementation(async (status: string) => ({
    data: { items: status === 'ISSUED' ? pending : status === 'CONVERTED' ? converted : [], total: 0, page: 1, size: 50 },
  }));
});
afterEach(cleanup);

describe('草稿一覧の「仮一時記録」頁', () => {
  it('onContinueTemp を渡さない呼び出しでは頁ごと出さず、一時記録の API も呼ばない', async () => {
    render(<DraftListDialog open onClose={vi.fn()} onOpenDraft={vi.fn()} />);
    await waitFor(() => expect(drafts.list).toHaveBeenCalled());
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(temp.list).not.toHaveBeenCalled();
  });

  it('頁は 草稿一覧 / 仮一時記録 (件数)。件数は未転記＋転記済みの行数。既定は草稿', async () => {
    render(<DraftListDialog open onClose={vi.fn()} onOpenDraft={vi.fn()} onContinueTemp={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('draft-dialog-tab-temp').textContent).toContain('(3)'));
    expect(screen.getByTestId('draft-dialog-tab-draft').textContent).toBe('草稿一覧');
    expect(screen.getByTestId('draft-dialog-tab-temp').textContent).toBe('仮一時記録 (3)');
    expect(screen.getByTestId('draft-dialog-tab-draft').getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByTestId('temp-slip-records')).toBeNull();
  });

  it('開いたときに未転記・転記済みの 2 本を取る（作廃は取らない）', async () => {
    render(<DraftListDialog open onClose={vi.fn()} onOpenDraft={vi.fn()} onContinueTemp={vi.fn()} />);
    await waitFor(() => expect(temp.list).toHaveBeenCalledTimes(2));
    expect(temp.list.mock.calls.map(c => c[0]).sort()).toEqual(['CONVERTED', 'ISSUED']);
  });

  it('仮一時記録の頁へ切り替えると新しい順の一覧が出る', async () => {
    render(<DraftListDialog open onClose={vi.fn()} onOpenDraft={vi.fn()} onContinueTemp={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('draft-dialog-tab-temp').textContent).toContain('(3)'));
    fireEvent.click(screen.getByTestId('draft-dialog-tab-temp'));
    const rows = await screen.findAllByTestId('temp-slip-row');
    expect(rows.map(r => r.textContent?.match(/仮No\. \d{4}/)?.[0])).toEqual(['仮No. 0042', '仮No. 0041', '仮No. 0040']);
    expect(screen.getByTestId('draft-dialog-tab-temp').getAttribute('aria-selected')).toBe('true');
  });

  it('続ける: 詳細を渡して弾窓を閉じる', async () => {
    const detail = rec({ items: [{ productName: '鉄', grossWeight: 10, netWeight: 10 }] });
    temp.get.mockResolvedValue({ data: detail });
    const onContinueTemp = vi.fn();
    const onClose = vi.fn();
    render(<DraftListDialog open onClose={onClose} onOpenDraft={vi.fn()} onContinueTemp={onContinueTemp} />);
    await waitFor(() => expect(screen.getByTestId('draft-dialog-tab-temp').textContent).toContain('(3)'));
    fireEvent.click(screen.getByTestId('draft-dialog-tab-temp'));
    fireEvent.click((await screen.findAllByTestId('temp-slip-continue'))[0]);
    await waitFor(() => expect(onContinueTemp).toHaveBeenCalledWith(detail));
    expect(onClose).toHaveBeenCalled();
  });

  it('開き直すと草稿の頁に戻る', async () => {
    const { rerender } = render(<DraftListDialog open onClose={vi.fn()} onOpenDraft={vi.fn()} onContinueTemp={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('draft-dialog-tab-temp').textContent).toContain('(3)'));
    fireEvent.click(screen.getByTestId('draft-dialog-tab-temp'));
    expect(screen.getByTestId('draft-dialog-tab-temp').getAttribute('aria-selected')).toBe('true');
    rerender(<DraftListDialog open={false} onClose={vi.fn()} onOpenDraft={vi.fn()} onContinueTemp={vi.fn()} />);
    rerender(<DraftListDialog open onClose={vi.fn()} onOpenDraft={vi.fn()} onContinueTemp={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('draft-dialog-tab-draft').getAttribute('aria-selected')).toBe('true'));
  });
});
