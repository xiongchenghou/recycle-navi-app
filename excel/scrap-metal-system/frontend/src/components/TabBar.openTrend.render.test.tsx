// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import TabBar from './TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { DEFAULT_SHORTCUTS } from '../utils/orderShortcuts';
import { PUBLIC_TREND_PATH } from '../navConfig';

/**
 * 快捷键「相場のうごき」（裁定 234・#1770）は、メニューの項目と同じく<b>新しいタブ</b>で開く。
 * 同じタブで跳ぶと、客の前で開単が消える（A 審 #1770 の変異で唯一生き残った形をここで止める）。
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
  useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, openTrend: 'Alt+T' }, loadedFor: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS } });
});

describe('快捷键 openTrend', () => {
  it('録ったキーを押すと /trend を新しいタブで開き、開単の画面（URL）はそのまま', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const before = window.location.href;
    render(<TabBar tabs={tabs} tabOrder={['a']} activeTabId="a"
      onSelectTab={vi.fn()} onAddTab={vi.fn()} onCloseTab={vi.fn()} onCloseOthers={vi.fn()} onCloseAll={vi.fn()}
      onReorder={vi.fn()} onCopyTab={vi.fn()} onRefreshTab={vi.fn()} />);
    act(() => { fireEvent.keyDown(document.body, { key: 't', code: 'KeyT', altKey: true }); });
    expect(open).toHaveBeenCalledTimes(1);
    const [url, target, features] = open.mock.calls[0];
    expect(url).toBe(PUBLIC_TREND_PATH);
    expect(target).toBe('_blank');
    expect(String(features)).toContain('noopener');
    expect(window.location.href).toBe(before);
  });
});
