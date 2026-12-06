import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { DRAFT_EPOCH } from './draftStorage';
import { restoreSlipTabsFromDraftOnce } from './slipTabsRestore';
import type { SlipTabState } from '../types';

const mark = vi.hoisted(() => vi.fn());
vi.mock('../stores/useSlipEditLogStore', () => ({ markNextChange: mark }));

/** 開単頁と PC 右上の札が共有する「下書きから 1 回だけ戻す」 */
const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string): SlipTabState => ({ ...emptyTab, id, plateNo: '9093' });
let saved: Map<string, string>;

beforeEach(() => {
  saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  mark.mockClear();
  useSlipTabStore.setState({ tabs: [emptyTab], tabOrder: [emptyTab.id], activeTabId: emptyTab.id, initialized: false });
});
afterEach(() => { vi.unstubAllGlobals(); });

function draftWith(tabs: SlipTabState[]) {
  saved.set('slip-draft-tabs', JSON.stringify({
    tabs, tabOrder: tabs.map((x) => x.id), activeTabId: tabs[0].id, savedAt: Date.now(), epoch: DRAFT_EPOCH,
  }));
}

describe('restoreSlipTabsFromDraftOnce', () => {
  it('下書きがあれば戻し、編集記録には「下書き復元」と宣言する', () => {
    draftWith([tab('t93')]);
    expect(restoreSlipTabsFromDraftOnce()).toBe(true);
    expect(useSlipTabStore.getState().tabs.map((x) => x.id)).toContain('t93');
    expect(useSlipTabStore.getState().initialized).toBe(true);
    expect(mark).toHaveBeenCalledWith('draft-restore');
  });

  it('戻した後は 2 回目を呼んでも何もしない（開単頁と札が両方呼んでも二重に戻さない）', () => {
    draftWith([tab('t93')]);
    restoreSlipTabsFromDraftOnce();
    useSlipTabStore.setState({ tabs: [tab('t93'), tab('t07')] });
    mark.mockClear();
    expect(restoreSlipTabsFromDraftOnce()).toBe(false);
    expect(useSlipTabStore.getState().tabs.map((x) => x.id)).toEqual(['t93', 't07']);
    expect(mark).not.toHaveBeenCalled();
  });

  it('下書きが無ければ帳簿にも起動済みの印にも触れない（開単頁が markInitialized する）', () => {
    expect(restoreSlipTabsFromDraftOnce()).toBe(false);
    expect(useSlipTabStore.getState().initialized).toBe(false);
    expect(useSlipTabStore.getState().tabs.map((x) => x.id)).toEqual([emptyTab.id]);
    expect(mark).not.toHaveBeenCalled();
  });
});
