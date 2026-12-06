// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TabContextMenu from './TabContextMenu';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { CLEAR_TAB_EVENT } from '../utils/clearTabSignal';
import { DEFAULT_SHORTCUTS } from '../utils/orderShortcuts';

let tabId: string;
const mountMenu = () => render(
  <TabContextMenu x={10} y={10} tabId={tabId} onClose={vi.fn()} onCloseTab={vi.fn()} onCloseOthers={vi.fn()} onCloseAll={vi.fn()} onCopy={vi.fn()} onRefresh={vi.fn()} />,
);
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useSlipTabStore.getState().closeAllTabs();
  tabId = useSlipTabStore.getState().activeTabId;
});
afterEach(() => cleanup());

describe('タブの右クリック「本単をクリア」（Q-28）', () => {
  it('入力中のタブでは押せて、そのタブの合図が飛ぶ', () => {
    const seen = vi.fn();
    window.addEventListener(CLEAR_TAB_EVENT, e => seen((e as CustomEvent<{ tabId: string }>).detail.tabId), { once: true });
    mountMenu();
    const item = screen.getByText('本単をクリア').closest('button') as HTMLButtonElement;
    expect(item.disabled).toBe(false);
    fireEvent.click(item);
    expect(seen).toHaveBeenCalledWith(tabId);
  });
  it('🔴 ロック中（記帳済み）のタブでは押せず、理由が出る。合図は飛ばない', () => {
    useSlipTabStore.getState().updateTabFields(tabId, { slipStatus: 'LEDGER_CONFIRMED' });
    const seen = vi.fn();
    window.addEventListener(CLEAR_TAB_EVENT, seen, { once: true });
    mountMenu();
    const item = screen.getByText('本単をクリア').closest('button') as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(item.textContent).toContain('クリアできません');
    fireEvent.click(item);
    expect(seen).not.toHaveBeenCalled();
    window.removeEventListener(CLEAR_TAB_EVENT, seen);
  });
});

describe('タブの右クリック菜単のキーと幅（裁定 234〔仮番〕）', () => {
  afterEach(() => useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS } }));
  it.each([
    ['閉じる', 'Alt+1'],
    ['他を全て閉じる', 'Alt+2'],
    ['全て閉じる', 'Alt+3'],
    ['名前・車号で買取を新規作成', 'Alt+4 / Ctrl+D'],
    ['整張を複製（全品目つき・未保存の新規伝票）', 'Alt+5'],
    ['リフレッシュ', 'Alt+6'],
    ['本単をクリア', 'Alt+7 / Ctrl+Shift+⌫'],
  ])('「%s」の右に本人のキー %s が出る', (label, keys) => {
    useOrderShortcutStore.setState({
      bindings: {
        ...DEFAULT_SHORTCUTS,
        tabClose: 'Alt+1', tabCloseOthers: 'Alt+2', tabCloseAll: 'Alt+3', tabSameCustomer: 'Alt+4',
        tabCopyFull: 'Alt+5', tabRefresh: 'Alt+6', tabClear: 'Alt+7',
      },
    });
    render(<TabContextMenu x={10} y={10} tabId={tabId} onClose={vi.fn()} onCloseTab={vi.fn()} onCloseOthers={vi.fn()} onCloseAll={vi.fn()} onCopy={vi.fn()} onCopyFull={vi.fn()} onRefresh={vi.fn()} />);
    expect(screen.getAllByRole('button').map(b => b.textContent)).toContain(`${label}${keys}`);
  });
  it('🔴 菜単の幅は中身の幅（画面の右端で開いても左へ寄るだけで、字を折り返して細くならない）', () => {
    mountMenu();
    expect(screen.getByText('本単をクリア').closest('.w-max')).not.toBeNull();
  });
});
