// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import TabBar from '../components/TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipTabState } from '../types';
import { translate } from '../i18n';
import {
  AUTO_CLOSE_DELAY_MS, finishedTabIds, isFinishedTab, readAutoCloseEnabled, saveAutoCloseEnabled,
  tabsDueForAutoClose, trackFinishedAt,
} from './finishedTabs';

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));
import { useAutoCloseFinishedTabs, AUTO_CLOSE_GRACE_MS } from '../hooks/useAutoCloseFinishedTabs';

const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string, patch: Partial<SlipTabState> = {}): SlipTabState =>
  ({ ...emptyTab, id, customerName: `架空 ${id}`, plateNo: '1234', ...patch });
const printed = (id: string) => tab(id, { slipStatus: 'PRINTED', savedSlipId: 1, savedSlipNo: 1 });
const posted = (id: string) => tab(id, { slipStatus: 'LEDGER_CONFIRMED', savedSlipId: 2, savedSlipNo: 2 });
const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('ja-JP', key, params);

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
    clear: () => saved.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  Element.prototype.scrollIntoView = vi.fn();
  toastMock.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('未処理の確認が残る標签は「済んだ」に数えない（Q-20261008-10 の漏れ）', () => {
  it('🔴 印刷済でも記入待ち・印刷結果待ち・売鉄記録待ちなら済みでなく、一括で閉じる対象にも自動クローズにも入らない', () => {
    for (const kind of ['print', 'ledger', 'sale'] as const) {
      const pending = { ...printed(`p-${kind}`), pendingConfirm: kind };
      expect(isFinishedTab(pending), kind).toBe(false);
      expect(finishedTabIds([pending, printed('done')])).toEqual(['done']);
    }
    const confirmedButPending = { ...posted('x'), pendingConfirm: 'ledger' as const };
    expect(isFinishedTab(confirmedButPending)).toBe(false);
    expect(trackFinishedAt([confirmedButPending], new Map(), 1000).size).toBe(0);
  });
  it('待ちが消えれば（処理が済めば）また済みに数える', () => {
    expect(isFinishedTab({ ...printed('a'), pendingConfirm: undefined })).toBe(true);
  });
});

describe('済んだタブの判定（Q-20260927-05）', () => {
  it('印刷済・記入済・作廃は済み／入力中・保存済・未保存の変更ありは済みでない', () => {
    expect(isFinishedTab(printed('p'))).toBe(true);
    expect(isFinishedTab(tab('c', { slipStatus: 'LEDGER_CONFIRMED', savedSlipId: 2 }))).toBe(true);
    expect(isFinishedTab(tab('v', { slipStatus: 'VOID', savedSlipId: 3 }))).toBe(true);
    expect(isFinishedTab(tab('i'))).toBe(false);
    expect(isFinishedTab(tab('s', { slipStatus: 'SAVED', savedSlipId: 4 }))).toBe(false);
    expect(isFinishedTab(tab('m', { slipStatus: 'SAVED', savedSlipId: 5, isDirty: true }))).toBe(false);
    expect(finishedTabIds([tab('i'), printed('p'), tab('s', { slipStatus: 'SAVED', savedSlipId: 4 })])).toEqual(['p']);
  });

  it('済んだ時刻は最初に済んだときのまま・済みでなくなれば消える', () => {
    const first = trackFinishedAt([posted('p'), tab('i')], new Map(), 1000);
    expect([...first]).toEqual([['p', 1000]]);
    expect(trackFinishedAt([posted('p')], first, 9000).get('p')).toBe(1000);
    expect(trackFinishedAt([tab('p', { slipStatus: 'SAVED', savedSlipId: 1 })], first, 9000).size).toBe(0);
  });

  it('期限が来たタブだけ・今見ているタブと「残す」を押したタブは除く', () => {
    const at = new Map([['a', 0], ['b', 0], ['c', 0], ['d', AUTO_CLOSE_DELAY_MS]]);
    expect(tabsDueForAutoClose(at, AUTO_CLOSE_DELAY_MS, 'b', new Set(['c']))).toEqual(['a']);
  });

  it('設定は既定オン・切れば覚える', () => {
    expect(readAutoCloseEnabled()).toBe(true);
    saveAutoCloseEnabled(false);
    expect(readAutoCloseEnabled()).toBe(false);
    saveAutoCloseEnabled(true);
    expect(readAutoCloseEnabled()).toBe(true);
  });
});

function barProps(patch: Partial<ComponentProps<typeof TabBar>> = {}): ComponentProps<typeof TabBar> {
  return {
    tabs: [tab('a'), printed('b')], tabOrder: ['a', 'b'], activeTabId: 'a',
    onSelectTab: vi.fn(), onAddTab: vi.fn(), onCloseTab: vi.fn(), onCloseOthers: vi.fn(), onCloseAll: vi.fn(),
    onReorder: vi.fn(), onCopyTab: vi.fn(), onRefreshTab: vi.fn(), onCloseFinished: vi.fn(),
    ...patch,
  };
}

describe('「完了済みを閉じる」の釦', () => {
  it('済んだタブがあれば件数つきで出て、押すと閉じる処理を呼ぶ', () => {
    const p = barProps();
    render(<TabBar {...p} />);
    const button = screen.getByTestId('close-finished-tabs');
    expect(button.textContent).toContain(t('ui.tab.closeFinished'));
    expect(button.textContent).toContain('1');
    fireEvent.click(button);
    expect(p.onCloseFinished).toHaveBeenCalledTimes(1);
  });

  it('🔴 印刷済でも未処理の確認（記入待ち）が残る標签は件数に入らず、それだけなら釦も出ない（Q-20261008-10 の漏れ）', () => {
    const waiting = { ...printed('w'), pendingConfirm: 'ledger' as const };
    render(<TabBar {...barProps({ tabs: [tab('a'), waiting], tabOrder: ['a', 'w'] })} />);
    expect(screen.queryByTestId('close-finished-tabs')).toBeNull();
    cleanup();
    render(<TabBar {...barProps({ tabs: [tab('a'), waiting, printed('done')], tabOrder: ['a', 'w', 'done'] })} />);
    expect(screen.getByTestId('close-finished-tabs').textContent).toContain('1');
  });

  it('済んだタブが無ければ出さない（場所を取らない）', () => {
    render(<TabBar {...barProps({ tabs: [tab('a'), tab('b')] })} />);
    expect(screen.queryByTestId('close-finished-tabs')).toBeNull();
  });
});

describe('済んでから 5 分で自動で閉じる', () => {
  function setup(tabs: SlipTabState[], activeTabId: string, enabled = true) {
    vi.useFakeTimers();
    useSlipTabStore.setState({ tabs, activeTabId });
    const closeTab = vi.fn();
    renderHook(() => useAutoCloseFinishedTabs(tabs, enabled, closeTab, t));
    return closeTab;
  }

  it('期限の後、先に知らせてから閉じる（今見ているタブは閉じない）', () => {
    const closeTab = setup([posted('p'), posted('q'), tab('i')], 'q');
    act(() => { vi.advanceTimersByTime(AUTO_CLOSE_DELAY_MS - 15_000); });
    expect(toastMock).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(15_000); });
    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(closeTab).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(AUTO_CLOSE_GRACE_MS); });
    expect(closeTab.mock.calls).toEqual([['p']]);
  });

  it('🔴 知らせた後の 10 秒の間にそのタブを開いた／編集へ戻した → 閉じない（目の前で消さない）', () => {
    const closeTab = setup([posted('p'), posted('q'), tab('i')], 'i');
    act(() => { vi.advanceTimersByTime(AUTO_CLOSE_DELAY_MS); });
    expect(toastMock).toHaveBeenCalledTimes(1);
    act(() => {
      // p を開いた・q は編集に戻した（SAVED）
      useSlipTabStore.setState({
        activeTabId: 'p',
        tabs: [posted('p'), tab('q', { slipStatus: 'SAVED', savedSlipId: 1, savedSlipNo: 1 }), tab('i')],
      });
      vi.advanceTimersByTime(AUTO_CLOSE_GRACE_MS);
    });
    expect(closeTab).not.toHaveBeenCalled();
  });

  it('「残す」を押せば閉じない', () => {
    const closeTab = setup([posted('p'), tab('i')], 'i');
    act(() => { vi.advanceTimersByTime(AUTO_CLOSE_DELAY_MS); });
    const opts = toastMock.mock.calls[0][1] as { action: { onClick: () => void } };
    act(() => { opts.action.onClick(); vi.advanceTimersByTime(AUTO_CLOSE_GRACE_MS + 60_000); });
    expect(closeTab).not.toHaveBeenCalled();
  });

  it('🔴 印刷済（出納帳への記入がまだ）は自動では閉じない（手の釦では閉じる）', () => {
    const closeTab = setup([printed('p'), tab('i')], 'i');
    act(() => { vi.advanceTimersByTime(AUTO_CLOSE_DELAY_MS * 3); });
    expect(toastMock).not.toHaveBeenCalled();
    expect(closeTab).not.toHaveBeenCalled();
    expect(finishedTabIds([printed('p')])).toEqual(['p']);
  });

  it('設定を切っていれば何もしない', () => {
    const closeTab = setup([posted('p'), tab('i')], 'i', false);
    act(() => { vi.advanceTimersByTime(AUTO_CLOSE_DELAY_MS * 3); });
    expect(toastMock).not.toHaveBeenCalled();
    expect(closeTab).not.toHaveBeenCalled();
  });
});
