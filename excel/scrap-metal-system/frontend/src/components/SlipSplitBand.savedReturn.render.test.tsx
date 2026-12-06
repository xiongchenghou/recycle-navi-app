// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { SlipSplitBand } from './SlipSplitBand';
import { SlipSplitPrintCard } from './SlipSplitPrintCard';

const api = vi.hoisted(() => ({
  listCounterSessionsByTab: vi.fn(),
  cancelCounterSession: vi.fn(),
  closeCounterIpad: vi.fn(),
  releaseCounterSessionFromTab: vi.fn(),
  reopenSplitForResign: vi.fn(),
  getCounterDetailsReceipt: vi.fn(),
  getCounterSession: vi.fn(),
}));
vi.mock('../api/counter', async importOriginal => ({ ...(await importOriginal<typeof import('../api/counter')>()), ...api }));
const slips = vi.hoisted(() => ({ delete: vi.fn(), assertUnprinted: vi.fn() }));
const sonner = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', async importOriginal => ({ ...(await importOriginal<typeof import('sonner')>()), toast: sonner }));
vi.mock('../api/slips', async importOriginal => {
  const real = await importOriginal<typeof import('../api/slips')>();
  return { ...real, slipApi: { ...real.slipApi, delete: slips.delete, assertUnprinted: slips.assertUnprinted } };
});
const close = vi.hoisted(() => ({ completeCounterTabRestore: vi.fn(), releaseCounterTabsForClose: vi.fn(async () => true) }));
vi.mock('../utils/counterTabClose', async importOriginal => ({ ...(await importOriginal<typeof import('../utils/counterTabClose')>()), ...close }));

const ORIGIN = 'tab-origin';
const CHILD = 'tab-child';
const row = (id: string, gross: string) => ({ id, productName: '銅A', grossWeight: gross, tareWeight: '', dustRate: '', dustAmount: '', weightDeduction: '', netWeight: gross, unitPrice: '100', amount: String(Number(gross) * 100) });

// 前のテストが動かしたタブを引き継がない
const base = useSlipTabStore.getState().tabs[0];

function seed(o: { childSaved?: boolean; originSaved?: boolean; originPrinted?: boolean; sale?: boolean } = {}) {
  const slipType = o.sale ? 'SALE' : 'PURCHASE';
  useSlipTabStore.setState({
    activeTabId: ORIGIN,
    tabs: [
      { ...base, id: ORIGIN, plateNo: '1234', customerName: '甲', slipType, splitGen: 'g1', splitSignedSession: 's1', items: [row('a', '30')],
        slipStatus: o.originPrinted ? 'PRINTED' : o.originSaved ? 'SAVED' : 'INPUTTING', savedSlipId: o.originSaved || o.originPrinted ? 11 : undefined, savedSlipNo: o.originSaved || o.originPrinted ? 9011 : undefined },
      { ...base, id: CHILD, plateNo: '1234', customerName: '甲', slipType, splitOrigin: { tabId: ORIGIN, gen: 'g1', part: 1 }, items: [row('b', '15')],
        slipStatus: o.childSaved ? 'SAVED' : 'INPUTTING', savedSlipId: o.childSaved ? 22 : undefined, savedSlipNo: o.childSaved ? 9022 : undefined },
    ] as never,
  });
}

describe('保存した後で元へ戻す（裁定 194）の画面', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    slips.assertUnprinted.mockResolvedValue(undefined);
    api.listCounterSessionsByTab.mockResolvedValue([]);
    api.getCounterDetailsReceipt.mockResolvedValue(null);
    api.getCounterSession.mockImplementation(async (id: string) => ({ id, status: 'COMPLETED', signedAt: 'signed-at' }));
    api.cancelCounterSession.mockResolvedValue(undefined);
    api.closeCounterIpad.mockResolvedValue(undefined);
    api.reopenSplitForResign.mockResolvedValue(undefined);
    slips.delete.mockResolvedValue(undefined);
  });
  afterEach(cleanup);

  it('🔴 保存した枚: 札なしで作廃しない。札に番号を見せ、押してから作廃して行を戻す', async () => {
    seed({ childSaved: true });
    render(<SlipSplitBand tabId={ORIGIN} />);
    fireEvent.click(screen.getByTestId('slip-split-return-2'));
    const voids = await screen.findByTestId('slip-split-return-voids');
    expect(voids.textContent).toContain('9022');
    expect(slips.delete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('slip-split-return-confirm'));
    await waitFor(() => expect(slips.delete).toHaveBeenCalledTimes(1));
    expect(slips.delete.mock.calls[0][0]).toBe(22);
    await waitFor(() => expect(useSlipTabStore.getState().tabs.some(t => t.id === CHILD)).toBe(false));
    expect(useSlipTabStore.getState().tabs.find(t => t.id === ORIGIN)?.items.some(i => Number(i.grossWeight) === 45)).toBe(true);
  });

  it('🔴 他の端末で印刷された枚: 札を出さず、サーバの言葉（番号つき）で止まる。作廃しない・行も動かない（大王 11-06）', async () => {
    seed({ childSaved: true });
    slips.assertUnprinted.mockRejectedValue(new AxiosError('conflict', '409', undefined, undefined,
      { status: 409, statusText: 'Conflict', headers: {}, config: {} as never, data: { message: 'No.9022 は印刷済みのため元へ戻せません' } }));
    render(<SlipSplitBand tabId={ORIGIN} />);
    fireEvent.click(screen.getByTestId('slip-split-return-2'));
    await waitFor(() => expect(sonner.error).toHaveBeenCalledWith('No.9022 は印刷済みのため元へ戻せません', expect.anything()));
    expect(screen.queryByTestId('slip-split-return-voids')).toBeNull();
    expect(slips.delete).not.toHaveBeenCalled();
    expect(api.reopenSplitForResign).not.toHaveBeenCalled();
    expect(useSlipTabStore.getState().tabs.some(t => t.id === CHILD)).toBe(true);
  });

  it('🔴 札を開いている間に番号が変わったら、作廃しないで札を出し直す', async () => {
    seed({ childSaved: true });
    render(<SlipSplitBand tabId={ORIGIN} />);
    fireEvent.click(screen.getByTestId('slip-split-return-2'));
    await screen.findByTestId('slip-split-return-voids');
    useSlipTabStore.setState(s => ({ tabs: s.tabs.map(t => (t.id === CHILD ? { ...t, continuationSlips: [{ slipId: 23, slipNo: 9023, status: 'SAVED' }] as never } : t)) }));
    fireEvent.click(screen.getByTestId('slip-split-return-confirm'));
    await waitFor(() => expect(screen.getByTestId('slip-split-return-voids').textContent).toContain('9023'));
    expect(slips.delete).not.toHaveBeenCalled();
  });

  it('🔴 元の枚が伝票に結ばれた署名: 札で署名の警告を出し、開き直してから行を戻す', async () => {
    seed({ originSaved: true });
    api.getCounterDetailsReceipt.mockImplementation(async (id: number) => (id === 11 ? { id: 'first', status: 'COMPLETED' } : null));
    render(<SlipSplitBand tabId={ORIGIN} />);
    fireEvent.click(screen.getByTestId('slip-split-return-2'));
    await screen.findByTestId('slip-split-return-signwarn');
    fireEvent.click(screen.getByTestId('slip-split-return-confirm'));
    await waitFor(() => expect(api.reopenSplitForResign).toHaveBeenCalledWith('first', null, 'return'));
    await waitFor(() => expect(useSlipTabStore.getState().tabs.some(t => t.id === CHILD)).toBe(false));
    expect(slips.delete).not.toHaveBeenCalled();
  });

  it('🔴 開き直せなければ行を動かさない（古い署名を変わった明細に残さない）', async () => {
    seed({ originSaved: true });
    api.getCounterDetailsReceipt.mockImplementation(async (id: number) => (id === 11 ? { id: 'first', status: 'COMPLETED' } : null));
    api.reopenSplitForResign.mockRejectedValue(new Error('断られた'));
    render(<SlipSplitBand tabId={ORIGIN} />);
    fireEvent.click(screen.getByTestId('slip-split-return-2'));
    await screen.findByTestId('slip-split-return-signwarn');
    fireEvent.click(screen.getByTestId('slip-split-return-confirm'));
    await waitFor(() => expect(api.reopenSplitForResign).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('slip-split-return-card')).toBeNull());
    expect(useSlipTabStore.getState().tabs.some(t => t.id === CHILD)).toBe(true);
    expect(useSlipTabStore.getState().tabs.find(t => t.id === ORIGIN)?.items.some(i => Number(i.grossWeight) === 45)).toBe(false);
  });

  it('🔴 印刷した元の枚は戻せない。販売は今まで通り戻せない', () => {
    seed({ childSaved: true, originPrinted: true });
    render(<SlipSplitBand tabId={ORIGIN} />);
    expect(screen.queryByTestId('slip-split-return-2')).toBeNull();
    expect(screen.getByTestId('slip-split-return-blocked-2')).toBeTruthy();
    cleanup();
    seed({ childSaved: true, sale: true });
    render(<SlipSplitBand tabId={ORIGIN} />);
    expect(screen.queryByTestId('slip-split-return-2')).toBeNull();
    expect(screen.getByTestId('slip-split-return-blocked-2')).toBeTruthy();
  });

  it('🔴 印刷の札にも作廃する番号を出す', () => {
    seed({ childSaved: true });
    render(<SlipSplitPrintCard tabId={ORIGIN} onClose={() => {}} />);
    expect(screen.getByTestId('slip-split-print-return-voids').textContent).toContain('9022');
  });
});
