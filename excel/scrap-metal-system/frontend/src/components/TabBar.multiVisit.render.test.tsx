// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import TabBar from './TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipTabState } from '../types';

const emptyTab = useSlipTabStore.getState().tabs[0];
const item = { ...emptyTab.items[0], productName: '鉄', grossWeight: '100' } as SlipTabState['items'][number];
const tab = (id: string, patch: Partial<SlipTabState>): SlipTabState =>
  ({ ...emptyTab, id, items: [item], ...patch });
const shonan = { pendingPlateRegion: '湘南', pendingPlateClass: '432', pendingPlateKana: 'せ' };

function renderBar(tabs: SlipTabState[], activeTabId = tabs[0].id) {
  return render(<TabBar tabs={tabs} tabOrder={tabs.map(t => t.id)} activeTabId={activeTabId}
    onSelectTab={vi.fn()} onAddTab={vi.fn()} onCloseTab={vi.fn()} onCloseOthers={vi.fn()} onCloseAll={vi.fn()}
    onReorder={vi.fn()} onCopyTab={vi.fn()} onRefreshTab={vi.fn()} />);
}
const tabEl = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)!;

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
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/**
 * 待ちの客が戻って続けて入れている標签（大王 2026-12-05「按客人真来的次数」・草稿 9s9NQ2Hy v1）。
 * 戻ったのに「⏸ 第5回待ち」のまま／回数が飛ぶ —— を「▶ N回目 来店 HH:MM」（N は行の印から数え直した今の回）にする。
 */
describe('分けて量る伝票の標签', () => {
  const rows = [
    { ...item, amount: '100', weighRound: 1 }, { ...item, amount: '200', weighRound: 2 }, { ...item, amount: '300', weighRound: 4 },
    { ...item, productName: '銅' },
  ] as SlipTabState['items'];

  it('待っている間は「⏸ 第N回待ち HH:MM」', () => {
    const { container } = renderBar([tab('a', { plateNo: '9733', items: rows, weighRound: 5, pendingWait: { round: 5, at: '2026-12-05T12:35:28' } })]);
    expect(tabEl(container, 'a').querySelector('[data-testid="tab-second-weigh"]')?.textContent).toContain('⏸ 第5回待ち 12:35');
  });

  it('🔴 客が戻って続けて入れ始めたら「▶ 4回目 来店 12:36」（印 1・2・4 は 3 回来た＝今は 4 回目）', () => {
    const { container } = renderBar([tab('a', { plateNo: '9733', items: rows, weighRound: 5, visitAt: '2026-12-05T12:36' })]);
    expect(tabEl(container, 'a').querySelector('[data-testid="tab-second-weigh"]')).toBeNull();
    expect(tabEl(container, 'a').querySelector('[data-testid="tab-visit-here"]')?.textContent).toContain('▶ 4回目 来店 12:36');
  });

  it('伝票になった後は出さない', () => {
    const { container } = renderBar([tab('a', { plateNo: '9733', items: rows, visitAt: '2026-12-05T12:36', savedSlipId: 9 })]);
    expect(tabEl(container, 'a').querySelector('[data-testid="tab-visit-here"]')).toBeNull();
  });
});
