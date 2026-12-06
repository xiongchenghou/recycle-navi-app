// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import TabBar from './TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { usePrintCueStore } from '../stores/usePrintCueStore';
import type { SlipTabState } from '../types';

/**
 * 客が明細を確認した伝票は、タブに「印刷待ち」（青）。販売で印刷済みの後に確認したら「確認済」（緑）
 * （大王 2026-10-13 方案 B・RULINGS 92 ④）。タブバーは一行のまま —— 札は短い 1 語。
 */
const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string): SlipTabState => ({ ...emptyTab, id, plateNo: id === 'a' ? '1234' : '5678', customerName: `客${id}` });
const props = () => ({
  tabs: [tab('a'), tab('b'), tab('c')], tabOrder: ['a', 'b', 'c'], activeTabId: 'a',
  onSelectTab: vi.fn(), onAddTab: vi.fn(), onCloseTab: vi.fn(), onCloseOthers: vi.fn(), onCloseAll: vi.fn(),
  onReorder: vi.fn(), onCopyTab: vi.fn(), onRefreshTab: vi.fn(), onOpenDrafts: vi.fn(), onOpenHistory: vi.fn(),
});

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear() });
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  useCounterDeviceStore.setState({ state: null });
  usePrintCueStore.setState({ byTab: {}, background: {}, chimed: new Set() });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('タブの「印刷待ち」「確認済」', () => {
  it('印刷待ちのタブにだけ青い「印刷待ち」、販売の印刷済み確認には緑の「確認済」', () => {
    usePrintCueStore.setState({ byTab: { b: 'waiting', c: 'printedConfirmed' } });
    render(<TabBar {...props()} />);
    const chips = screen.getAllByTestId('tab-print-cue');
    expect(chips.map(c => [c.closest('[data-tab-id]')?.getAttribute('data-tab-id'), c.getAttribute('data-badge'), c.textContent]))
      .toEqual([['b', 'waiting', '印刷待ち'], ['c', 'printedConfirmed', '確認済']]);
  });
  it('何も無ければ札は出ない', () => {
    render(<TabBar {...props()} />);
    expect(screen.queryByTestId('tab-print-cue')).toBeNull();
  });
  // 大王 11-08 卡答「走代理的电脑后台也打」: 裏のタブで刷れたら打勾、刷れなかったら赤。印刷待ちの札と同じ席で差し替える（111）
  it('裏で刷れた標签は「印刷済✓」、刷れなかった標签は赤の「印刷失敗」（印刷待ちより優先・同じ席）', () => {
    usePrintCueStore.setState({ byTab: { b: 'waiting', c: 'waiting' }, background: { b: 'printed', c: 'failed' } });
    render(<TabBar {...props()} />);
    const chips = screen.getAllByTestId('tab-print-cue');
    expect(chips.map(c => [c.closest('[data-tab-id]')?.getAttribute('data-tab-id'), c.getAttribute('data-badge'), c.textContent]))
      .toEqual([['b', 'backgroundPrinted', '印刷済✓'], ['c', 'backgroundFailed', '印刷失敗']]);
  });
  // A 意見①（#1467 N5）: 紙が出たか分からない・裏で確認の窓が開いた標签は「要確認」。印刷失敗の赤とは別の札（意見③: 注意は黄）
  it('裏で答えが要る標签は「要確認」（印刷待ちより優先・同じ席・印刷失敗とは別の札）', () => {
    usePrintCueStore.setState({ byTab: { b: 'waiting' }, background: { b: 'attention', c: 'failed' } });
    render(<TabBar {...props()} />);
    const chips = screen.getAllByTestId('tab-print-cue');
    expect(chips.map(c => [c.closest('[data-tab-id]')?.getAttribute('data-tab-id'), c.getAttribute('data-badge'), c.textContent]))
      .toEqual([['b', 'backgroundAttention', '要確認'], ['c', 'backgroundFailed', '印刷失敗']]);
  });
});
