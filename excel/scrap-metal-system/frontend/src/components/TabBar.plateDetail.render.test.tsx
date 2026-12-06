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

describe('客名が無い間は名前の位置に車牌の詳細（大王 2026-10-24）', () => {
  it('同じ「12」2 枚が詳細で見分けられる', () => {
    const { container } = renderBar([
      tab('a', { plateNo: '12', ...shonan }),
      tab('b', { plateNo: '12', pendingPlateRegion: '品川', pendingPlateClass: '581', pendingPlateKana: 'あ' }),
    ]);
    const a = tabEl(container, 'a').querySelector('[data-testid="tab-plate-detail"]');
    const b = tabEl(container, 'b').querySelector('[data-testid="tab-plate-detail"]');
    expect(a?.querySelector('.entry-tab__plate-detail-region')?.textContent).toBe('湘南');
    expect(a?.querySelector('.entry-tab__plate-detail-rest')?.textContent).toBe('432 せ');
    expect(b?.querySelector('.entry-tab__plate-detail-region')?.textContent).toBe('品川');
    expect(tabEl(container, 'a').querySelector('button')?.getAttribute('title')).toContain('湘南 432 せ');
  });

  it('客名があれば名前だけ（詳細は出さない）', () => {
    const { container } = renderBar([tab('a', { plateNo: '12', customerName: '山口', ...shonan })]);
    expect(tabEl(container, 'a').querySelector('[data-testid="tab-plate-detail"]')).toBeNull();
    expect(tabEl(container, 'a').querySelector('.entry-tab__customer')?.textContent).toBe('山口');
  });

  it('詳細も名前も無い同じ「12」2 枚には番号 1, 2', () => {
    const { container } = renderBar([
      tab('a', { plateNo: '12', createdAt: 2 }),
      tab('b', { plateNo: '12', createdAt: 1 }),
    ]);
    const badge = (id: string) => tabEl(container, id).querySelector('[data-testid="tab-dup-index"]')?.textContent;
    expect(badge('b')).toBe('1');
    expect(badge('a')).toBe('2');
  });

  it('詳細が違う同じ「12」には番号を付けない（詳細で見分けがつく）', () => {
    const { container } = renderBar([
      tab('a', { plateNo: '12', ...shonan }),
      tab('b', { plateNo: '12', pendingPlateRegion: '品川' }),
    ]);
    expect(container.querySelectorAll('[data-testid="tab-dup-index"]')).toHaveLength(0);
  });
});

describe('窄いと先に地名を省く（DOM は 分類・かな → 地名、CSS の row-reverse で地名を左に見せる）', () => {
  it('詳細の 1 番目の子は分類・かな、2 番目が地名', () => {
    const { container } = renderBar([tab('a', { plateNo: '12', ...shonan })]);
    const kids = [...tabEl(container, 'a').querySelector('[data-testid="tab-plate-detail"]')!.children];
    expect(kids.map(el => el.className)).toEqual(['entry-tab__plate-detail-rest', 'entry-tab__plate-detail-region']);
  });
});
