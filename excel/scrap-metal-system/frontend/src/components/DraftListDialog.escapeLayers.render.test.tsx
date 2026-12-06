// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DraftListDialog from './DraftListDialog';
import { useLayoutStore } from '../stores/useLayoutStore';
import { resetLayerStack } from '../utils/layerStack';
import type { TempSlipView } from '../api/tempSlips';

const drafts = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), remove: vi.fn() }));
const temp = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), link: vi.fn(), print: vi.fn() }));
vi.mock('../api/slipDrafts', () => ({ slipDraftApi: drafts }));
vi.mock('../api/tempSlips', () => ({ tempSlipApi: temp }));
vi.mock('../api/slips', () => ({ slipApi: { findByNo: vi.fn() } }));

// jsdom の localStorage は環境により無い。最小実装を置く
const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  } as Storage,
});

function rec(over: Partial<TempSlipView> = {}): TempSlipView {
  return {
    id: 1, tempNo: 42, tempNoLabel: '仮No. 0042', status: 'ISSUED', slipType: 'PURCHASE', itemSummary: '鉄 他1件',
    totalWeight: 135.7, priceComplete: false, issuedAt: '2026-10-05T14:32:00', printCount: 1, ...over,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  store.clear();
  resetLayerStack();
  useLayoutStore.setState({ locale: 'ja-JP' });
  drafts.list.mockResolvedValue({ data: [] });
  temp.list.mockImplementation(async (status: string) => ({
    data: { items: status === 'ISSUED' ? [rec()] : [], total: 0, page: 1, size: 50 },
  }));
});
afterEach(cleanup);

describe('記録一覧の上に層を開いたときの Escape', () => {
  async function openLinkDialogInsideDraftList() {
    const onClose = vi.fn();
    render(<DraftListDialog open onClose={onClose} onOpenDraft={vi.fn()} onContinueTemp={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('draft-dialog-tab-temp').textContent).toContain('(1)'));
    fireEvent.click(screen.getByTestId('draft-dialog-tab-temp'));
    fireEvent.click(await screen.findByTestId('temp-slip-manual-link'));
    await screen.findByTestId('temp-slip-manual-dialog');
    return onClose;
  }

  it('🔴 「伝票 № で転記済みにする」を開いているとき、Escape は<b>その層だけ</b>閉じる（記録一覧ごと閉じない）', async () => {
    const onClose = await openLinkDialogInsideDraftList();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('temp-slip-manual-dialog')).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    // 層が無くなれば、次の Escape は記録一覧を閉じる
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('層が無いときは今までどおり Escape 1 回で閉じる', async () => {
    const onClose = vi.fn();
    render(<DraftListDialog open onClose={onClose} onOpenDraft={vi.fn()} onContinueTemp={vi.fn()} />);
    await waitFor(() => expect(drafts.list).toHaveBeenCalled());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
