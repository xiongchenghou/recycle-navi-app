// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import TabBar from './TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, SHORTCUT_LABEL_KEY } from '../utils/orderShortcuts';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';

/**
 * 快捷键「新しい伝票のタブを開く」（大王 2026-11-23）。録ったキーでタブの「＋」と同じ処理が 1 回だけ走る。
 * 設定窓の一番上の行（見つけやすく）・既定は持たない（裁定 234）。
 */
const tabs = [{ ...useSlipTabStore.getState().tabs[0], id: 'a', plateNo: '1234' }];

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, tabNew: 'F10' }, loadedFor: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS } });
});

const mount = (onAddTab = vi.fn(), onCopyTab = vi.fn()) => {
  render(<TabBar tabs={tabs} tabOrder={['a']} activeTabId="a"
    onSelectTab={vi.fn()} onAddTab={onAddTab} onCloseTab={vi.fn()} onCloseOthers={vi.fn()} onCloseAll={vi.fn()}
    onReorder={vi.fn()} onCopyTab={onCopyTab} onRefreshTab={vi.fn()} />);
  return { onAddTab, onCopyTab };
};

describe('快捷键 tabNew', () => {
  it('録ったキーを押すと「＋」と同じく新しいタブを 1 枚開く（同じ客の新規ではない）', () => {
    const { onAddTab, onCopyTab } = mount();
    act(() => { fireEvent.keyDown(document.body, { key: 'F10', code: 'F10' }); });
    expect(onAddTab).toHaveBeenCalledTimes(1);
    expect(onCopyTab).not.toHaveBeenCalled();
  });

  it('押し続けても（キーリピート）タブは増えない', () => {
    const { onAddTab } = mount();
    act(() => {
      fireEvent.keyDown(document.body, { key: 'F10', code: 'F10' });
      fireEvent.keyDown(document.body, { key: 'F10', code: 'F10', repeat: true });
      fireEvent.keyDown(document.body, { key: 'F10', code: 'F10', repeat: true });
    });
    expect(onAddTab).toHaveBeenCalledTimes(1);
  });

  it('設定窓の一番上・既定は未設定・3 言語に名前がある', () => {
    expect(SHORTCUT_ACTIONS[0]).toBe('tabNew');
    expect(DEFAULT_SHORTCUTS.tabNew).toBeNull();
    for (const dict of [jaJP, zhCN, enUS]) {
      expect((dict as Record<string, string>)[SHORTCUT_LABEL_KEY.tabNew]).toBeTruthy();
    }
  });

  it('「＋」の hover は本人が録ったキーを出す（手機・PC の 2 つとも・大王 2026-11-24）', () => {
    mount();
    const plus = document.querySelectorAll('[data-tour="tab-add"]');
    expect(plus.length).toBe(2);
    for (const b of plus) {
      expect(b.getAttribute('title')).toBe('新規伝票（F10）');
    }
  });

  it('録っていなければ名前だけ（ブラウザが取る Ctrl+N は出さない）', () => {
    useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS } });
    mount();
    const plus = document.querySelectorAll('[data-tour="tab-add"]');
    expect(plus.length).toBe(2);
    for (const b of plus) {
      expect(b.getAttribute('title')).toBe('新規伝票');
      expect(b.getAttribute('title')).not.toContain('Ctrl+N');
    }
  });
});
