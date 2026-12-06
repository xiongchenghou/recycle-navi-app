// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { SlipSplitPrintCard } from './SlipSplitPrintCard';
import { SPLIT_DETACH_TIMEOUT_MS } from '../utils/slipSplitReturn';

const toastMock = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));

const api = vi.hoisted(() => ({
  listCounterSessionsByTab: vi.fn(),
  cancelCounterSession: vi.fn(),
}));
vi.mock('../api/counter', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/counter')>()),
  listCounterSessionsByTab: api.listCounterSessionsByTab,
  cancelCounterSession: api.cancelCounterSession,
}));

const ORIGIN = 'tab-origin';
const CHILD = 'tab-child';

function seed(opts: { originSigned?: boolean; childSigned?: boolean; childName?: string } = {}) {
  const base = useSlipTabStore.getState().tabs[0];
  useSlipTabStore.setState({
    activeTabId: ORIGIN,
    splitPrintChain: [],
    tabs: [
      { ...base, id: ORIGIN, plateNo: '1234', customerName: '甲', slipStatus: 'INPUTTING', slipType: 'PURCHASE', splitGen: 'g1',
        splitSignedSession: opts.originSigned === false ? undefined : 's1' },
      { ...base, id: CHILD, plateNo: '1234', customerName: opts.childName ?? '', slipStatus: 'INPUTTING', slipType: 'PURCHASE',
        splitOrigin: { tabId: ORIGIN, gen: 'g1', part: 1 }, splitSignedSession: opts.childSigned ? 's2' : undefined },
    ] as never,
  });
}

describe('SlipSplitPrintCard（拆単 B2・裁定 194）', () => {
  beforeEach(() => {
    api.listCounterSessionsByTab.mockReset().mockResolvedValue([]);
    api.cancelCounterSession.mockReset().mockResolvedValue(undefined);
    Object.values(toastMock).forEach(f => f.mockReset());
  });
  afterEach(cleanup);

  it('2 人目がまだ: 待つ／元へ戻す／切り離す／強制印刷 の 4 つの出口がある', () => {
    seed();
    render(<SlipSplitPrintCard tabId={ORIGIN} onClose={() => {}} />);
    expect(screen.getByTestId('slip-split-print-card')).toBeTruthy();
    expect(screen.getByTestId('slip-split-print-wait')).toBeTruthy();
    expect((screen.getByTestId('slip-split-print-return') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId('slip-split-print-detach') as HTMLButtonElement).disabled).toBe(false);
  });

  it('🔴 強制でも保存の門が断る枚が混ざるなら赤い釦とその説明を出さない（他の 3 つの出口は残す・裁定 92 の続き）', () => {
    seed();
    useSlipTabStore.setState(st => ({ tabs: st.tabs.map(x => x.id === CHILD ? { ...x, totalAmount: 1000000000 } : x) }));
    render(<SlipSplitPrintCard tabId={ORIGIN} onClose={() => {}} />);
    expect(screen.queryByTestId('force-print-dialog')).toBeNull();
    expect(screen.queryByText('署名なしで強制印刷')).toBeNull();
    expect(screen.getByTestId('slip-split-print-wait')).toBeTruthy();
    expect(screen.getByTestId('slip-split-print-return')).toBeTruthy();
    expect(screen.getByTestId('slip-split-print-detach')).toBeTruthy();
  });

  it('待つ: 何も変えず閉じる', () => {
    seed();
    const onClose = vi.fn();
    render(<SlipSplitPrintCard tabId={ORIGIN} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('slip-split-print-wait'));
    expect(onClose).toHaveBeenCalled();
    expect(useSlipTabStore.getState().splitPrintChain).toEqual([]);
    expect(useSlipTabStore.getState().tabs.find(t => t.id === CHILD)?.splitOrigin).toBeTruthy();
  });

  it('切り離す: 走っている受付を止め、枚を普通のタブにし、署名した人だけ刷る', async () => {
    seed();
    api.listCounterSessionsByTab.mockResolvedValue([{ id: 'live', status: 'PENDING' }]);
    const onClose = vi.fn();
    render(<SlipSplitPrintCard tabId={ORIGIN} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('slip-split-print-detach'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.cancelCounterSession).toHaveBeenCalledWith('live', 'SPLIT_DETACH', SPLIT_DETACH_TIMEOUT_MS);
    // 受付の読みにも待ちの上限が渡る（挂住で札が灰色のまま戻らない・audit 11-13 03 の ①）
    expect(api.listCounterSessionsByTab).toHaveBeenCalledWith(CHILD, SPLIT_DETACH_TIMEOUT_MS);
    expect(SPLIT_DETACH_TIMEOUT_MS).toBeGreaterThan(0);
    expect(toastMock.warning).not.toHaveBeenCalled();
    const state = useSlipTabStore.getState();
    expect(state.tabs.find(t => t.id === CHILD)?.splitOrigin).toBeUndefined();
    expect(state.splitPrintChain).toEqual([{ tabId: ORIGIN, forced: false }]);
  });

  it('切り離す: 受付を取り消せなくても止めない（印刷を止めない）', async () => {
    seed();
    api.listCounterSessionsByTab.mockRejectedValue(new Error('net'));
    const onClose = vi.fn();
    render(<SlipSplitPrintCard tabId={ORIGIN} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('slip-split-print-detach'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(useSlipTabStore.getState().splitPrintChain).toEqual([{ tabId: ORIGIN, forced: false }]);
    // 黙らない: iPad の受付が残っているかもしれないと言う
    expect(toastMock.warning).toHaveBeenCalledOnce();
  });

  // 変異検査 11-18: 取り消しの失敗を数えなくても緑だった（上の 1 本は一覧の読みが落ちる形だけ）
  it('🔴 切り離す: 一覧は読めたが受付の取り消しが落ちたときも、iPad に残ったかもしれないと言う', async () => {
    seed();
    api.listCounterSessionsByTab.mockResolvedValue([{ id: 'live', status: 'IN_PROGRESS' }]);
    api.cancelCounterSession.mockRejectedValue(new Error('timeout'));
    const onClose = vi.fn();
    render(<SlipSplitPrintCard tabId={ORIGIN} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('slip-split-print-detach'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.cancelCounterSession).toHaveBeenCalledWith('live', 'SPLIT_DETACH', SPLIT_DETACH_TIMEOUT_MS);
    expect(useSlipTabStore.getState().splitPrintChain).toEqual([{ tabId: ORIGIN, forced: false }]);
    expect(toastMock.warning).toHaveBeenCalledOnce();
  });

  it('🔴 切り離しが途中で落ちたら: 札は開いたまま、釦は全部戻り、強制印刷も Esc も効く（audit 11-13 03 の ①）', async () => {
    seed({ childName: '乙' });   // 名前が入っている＝強制印刷は入力待ちでなく押せる形
    const detach = vi.spyOn(useSlipTabStore.getState(), 'detachSplitChild').mockImplementation(() => { throw new Error('boom'); });
    useSlipTabStore.setState({ detachSplitChild: detach } as never);
    const onClose = vi.fn();
    render(<SlipSplitPrintCard tabId={ORIGIN} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('slip-split-print-detach'));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledOnce());
    expect(onClose).not.toHaveBeenCalled();
    expect(useSlipTabStore.getState().splitPrintChain).toEqual([]);
    await waitFor(() => expect((screen.getByTestId('slip-split-print-detach') as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByTestId('slip-split-print-wait') as HTMLButtonElement).disabled).toBe(false);
    const force = screen.getByTestId('force-print-dialog') as HTMLButtonElement;
    expect(force.disabled).toBe(false);
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onClose).toHaveBeenCalledOnce();
    detach.mockRestore();
  });

  it('元のタブがまだ署名していない: 元へ戻すは押せない（「1 人目はもう一度」が当てはまらない）', () => {
    seed({ originSigned: false, childSigned: true });
    render(<SlipSplitPrintCard tabId={CHILD} onClose={() => {}} />);
    expect((screen.getByTestId('slip-split-print-return') as HTMLButtonElement).disabled).toBe(true);
  });

  it('札を開いている間に全員の署名が届いたら閉じる', async () => {
    seed();
    const onClose = vi.fn();
    render(<SlipSplitPrintCard tabId={ORIGIN} onClose={onClose} />);
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      useSlipTabStore.setState(s => ({ tabs: s.tabs.map(t => t.id === CHILD ? { ...t, splitSignedSession: 's2' } : t) }));
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByTestId('slip-split-print-card')).toBeNull();
  });
});
