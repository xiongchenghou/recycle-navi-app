// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prefs = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: prefs }));
import ShortcutHelpOverlay from './ShortcutHelpOverlay';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { DEFAULT_SHORTCUTS } from '../utils/orderShortcuts';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorId: null });
});
afterEach(() => { cleanup(); document.body.innerHTML = ''; });

const open = () => { render(<ShortcutHelpOverlay />); fireEvent.keyDown(document.body, { key: '?' }); };
const group = () => screen.getByText('開単の ☰ メニュー（あなたの設定）').parentElement!;

describe('? 一覧は本人のショートカットを読む（大王 2026-10-26）', () => {
  it('設定した操作だけをそのキーで出し、本人のキーが当たる固定キーは「あなたの設定が優先」で消し線', () => {
    useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, allOrders: null, drafts: 'Ctrl+S' }, loadedFor: 1 });
    open();
    const text = group().textContent ?? '';
    expect(text).toContain('現金補充');
    expect(text).toContain('F4');
    expect(text).toContain('下書き一覧');
    expect(text).not.toContain('すべての伝票');
    const save = screen.getByText(/^現在の伝票を保存/).closest('[data-overridden]');
    expect(save?.getAttribute('data-overridden')).toBe('true');
    expect(save?.textContent).toContain('（あなたの設定が優先）');
    expect(screen.getByText(/^品名セルで商品一覧/).closest('[data-overridden]')).toBeNull();
  });

  it('全部外していれば「まだ設定していません」', () => {
    useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, cashRefill: null, allOrders: null, gomi: null }, loadedFor: 1 });
    open();
    expect(group().textContent).toContain('まだ設定していません');
  });
});
