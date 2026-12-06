// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import OrderListDrawer from './OrderListDrawer';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipTabState } from '../types';

const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string, patch: Partial<SlipTabState>): SlipTabState => ({ ...emptyTab, id, ...patch });
const shonan = { pendingPlateRegion: '湘南', pendingPlateClass: '432', pendingPlateKana: 'せ' };

function renderDrawer(tabs: SlipTabState[]) {
  return render(<OrderListDrawer tabs={tabs} activeTabId={tabs[0].id} statusLabel={() => ''}
    onClose={vi.fn()} onSelect={vi.fn()} onCloseTab={vi.fn()} onCloseOthers={vi.fn()} onCloseAll={vi.fn()}
    onCopy={vi.fn()} onRefresh={vi.fn()} />);
}
const rowNames = () => [...document.querySelectorAll('.order-tabs-row__name')].map(el => el.textContent);

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
});
afterEach(() => cleanup());

describe('すべての伝票の一覧も車牌の詳細で見分ける（大王 2026-10-24）', () => {
  it('客名が無い行の標題は「12 · 湘南 432 せ」', () => {
    renderDrawer([tab('a', { plateNo: '12', ...shonan }), tab('b', { plateNo: '12', customerName: '山口', ...shonan })]);
    expect(rowNames()).toEqual(['買取12 · 湘南 432 せ', '買取12 · 山口']);
  });

  it('「湘南」で検索すると客名の無い 12 が残る', () => {
    renderDrawer([tab('a', { plateNo: '12', ...shonan }), tab('b', { plateNo: '12', pendingPlateRegion: '品川' })]);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '湘南' } });
    expect(rowNames()).toEqual(['買取12 · 湘南 432 せ']);
  });
});
