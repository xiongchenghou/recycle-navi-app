// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import TabBar from './TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipTabState } from '../types';


const emptyTab = useSlipTabStore.getState().tabs[0];

function tab(id: string, customerName: string, patch: Partial<SlipTabState> = {}): SlipTabState {
  return { ...emptyTab, id, customerName, plateNo: id === 'a' ? '1234' : '5678', ...patch };
}


function props(patch: Partial<ComponentProps<typeof TabBar>> = {}): ComponentProps<typeof TabBar> {
  return {
    tabs: [tab('a', '青葉金属'), tab('b', '森田商店')],
    tabOrder: ['a', 'b'], activeTabId: 'a',
    onSelectTab: vi.fn(), onAddTab: vi.fn(), onCloseTab: vi.fn(),
    onCloseOthers: vi.fn(), onCloseAll: vi.fn(), onReorder: vi.fn(),
    onCopyTab: vi.fn(), onRefreshTab: vi.fn(), onOpenDrafts: vi.fn(), onOpenHistory: vi.fn(),
    ...patch,
  };
}

beforeEach(() => {
  // Node 26 exposes a localStorage getter that can hide jsdom's storage.
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
    clear: () => saved.clear(),
  });
  useLayoutStore.setState({ locale: 'zh-CN', theme: 'light', resolvedTheme: 'light' });
  document.documentElement.classList.remove('dark');
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });


describe('未処理の確認の小標と「待办 N」（Q-20261008-10）', () => {
  const pending = (kind: 'print' | 'ledger' | 'sale') => ({ pendingConfirm: kind });

  it('🔴 待ちのある標签にだけ小標が付き、押すとその標签へ移って開き直しの合図が立つ', () => {
    const onSelectTab = vi.fn();
    const tabs = [tab('a', '青葉金属', { savedSlipId: 1, ...pending('ledger') }), tab('b', '森田商店')];
    useSlipTabStore.setState({ tabs, tabOrder: ['a', 'b'], activeTabId: 'b' });
    render(<TabBar {...props({ tabs, activeTabId: 'b', onSelectTab })} />);
    const badges = screen.getAllByTestId('tab-pending-badge');
    expect(badges).toHaveLength(1);
    expect(badges[0].getAttribute('data-kind')).toBe('ledger');
    fireEvent.click(badges[0]);
    expect(onSelectTab).toHaveBeenCalledWith('a');
    expect(useSlipTabStore.getState().tabs.find(t => t.id === 'a')?.confirmReopenAt).toBeGreaterThan(0);
  });

  it('待ちが無ければ小標も「待办」も出ない', () => {
    render(<TabBar {...props()} />);
    expect(screen.queryByTestId('tab-pending-badge')).toBeNull();
    expect(screen.queryByTestId('pending-confirm-chip')).toBeNull();
  });

  it('🔴 裁定 111: 「待办 N」の枠は待ちが無くても同じ幅で取る（小札が出入りしても標签と「＋」が動かない）', () => {
    const slotBox = () => screen.getByTestId('pending-confirm-slot');
    const { rerender } = render(<TabBar {...props()} />);
    expect(screen.queryByTestId('pending-confirm-chip')).toBeNull();
    expect(slotBox().className).toContain('w-[92px]');
    expect(slotBox().className).toContain('shrink-0');
    const tabs = [tab('a', '青葉金属', pending('ledger')), tab('b', '森田商店')];
    useSlipTabStore.setState({ tabs, tabOrder: ['a', 'b'], activeTabId: 'a' });
    rerender(<TabBar {...props({ tabs })} />);
    expect(screen.getByTestId('pending-confirm-chip')).toBeTruthy();
    expect(slotBox().className).toContain('w-[92px]');
    expect(slotBox().contains(screen.getByTestId('pending-confirm-chip'))).toBe(true);
  });

  it('🔴 「待办 N」は待ちのある標签の数で、開くと一覧に出て、行を押すとその標签へ', () => {
    const onSelectTab = vi.fn();
    const tabs = [tab('a', '青葉金属', pending('ledger')), tab('b', '森田商店', pending('print'))];
    useSlipTabStore.setState({ tabs, tabOrder: ['a', 'b'], activeTabId: 'a' });
    render(<TabBar {...props({ tabs, onSelectTab })} />);
    const chip = within(screen.getByTestId('pending-confirm-chip'));
    expect(chip.getByRole('button', { name: /2/ })).toBeTruthy();
    fireEvent.click(chip.getByRole('button', { name: /2/ }));
    const goes = chip.getAllByRole('menuitem');
    expect(goes).toHaveLength(2);
    fireEvent.click(goes[1]);
    expect(onSelectTab).toHaveBeenCalledWith('b');
  });
});

describe('署名なしで強制印刷した標签の印（大王 2026-10-14・草稿 D 採用）', () => {
  it('🔴 強制印刷した伝票の標签にだけ橙の「署名なし」（選ばれていなくても出す）', () => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    const forced = { generatedBy: 'FORCED_PRINT', forcedAt: '2026-10-14T10:42:13', forcedBy: '合成担当' } as SlipTabState['transactionProfileChoice'];
    const tabs = [tab('a', '青葉金属', { savedSlipId: 1, slipStatus: 'PRINTED', transactionProfileChoice: forced }),
      tab('b', '森田商店', { savedSlipId: 2, slipStatus: 'PRINTED', transactionProfileChoice: { ...forced!, generatedBy: 'SAVE_FALLBACK' } })];
    useSlipTabStore.setState({ tabs, tabOrder: ['a', 'b'], activeTabId: 'b' });
    render(<TabBar {...props({ tabs, activeTabId: 'b' })} />);
    const marks = screen.getAllByTestId('tab-force-print');
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe('署名なし');
  });
});
