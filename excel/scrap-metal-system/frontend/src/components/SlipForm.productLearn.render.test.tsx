// @vitest-environment jsdom
// 開単の品名欄の候補は「この人はこの入力でこれを選ぶ」学習（utils/productQueryLearn.ts）で並べ替わる。
// 🔴 A 査読 #912（sfnolearn / sflisten）: 接線を外しても utils の試験は緑のままだったので、画面で固定する。
//   ① 品名欄が learned を rankProductMatches へ渡す ② 商品弾窓が書いた学習を、開いたままの品名欄が読み直す
import type React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { appendLearn, learnKey, writeLearnLog } from '../utils/productQueryLearn';
import { productSelectorPrefsKey } from '../utils/productSelectorPrefs';
import type { Product } from '../types';
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
// jsdom は寸法を持たず、浮き窓は「錨が画面外」と見て隠れる。並びだけを見るので中身をそのまま出す
vi.mock('./common/AnchoredOverlay', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
import SlipForm from './SlipForm';

const mk = (id: number, name: string) =>
  ({ id, name, category: '鉄', unitPrice: 30 + id, dustRate: 0, priceDirection: 'flat' }) as Product;
// 「t」はどれにも前方一致する。学習が無ければ五十音で タイヤ が先頭
const products = [mk(1, '鉄くず'), mk(2, 'タイヤ'), mk(3, 'トタン')];
const KEY = learnKey(productSelectorPrefsKey('u1', null));

const store = () => useSlipTabStore.getState();
let tabId: string;
beforeEach(() => {
  vi.useFakeTimers();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null, loginCode: 'u1' });
  useFavoriteStore.setState({ favoriteIds: new Set(), useCount: new Map(), frequentIds: [], loaded: true });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const seed = (query: string, p: Product) => writeLearnLog(KEY, appendLearn([], query, p, Date.now()));

function typeT() {
  const view = render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
  const name = view.container.querySelector<HTMLInputElement>('input[data-row="0"][data-col="0"]')!;
  act(() => name.focus());
  fireEvent.change(name, { target: { value: 't' } });
  return view;
}
const candidates = () =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button[data-overlay-index]')].map((b) =>
    products.find((p) => (b.textContent ?? '').includes(p.name))?.name
  );

describe('開単の品名欄の候補と学習', () => {
  it('陽性対照: 学習が無ければ五十音（タイヤが先頭・鉄くずは先頭ではない）', () => {
    typeT();
    const c = candidates();
    expect(c).toHaveLength(3);
    expect(c[0]).toBe('タイヤ');
  });

  it('🔴 「tie → 鉄くず」を学習済みなら「t」で鉄くずが先頭（sfnolearn で赤）', async () => {
    seed('tie', products[0]);
    await act(async () => { await Promise.resolve(); });
    typeT();
    expect(candidates()[0]).toBe('鉄くず');
  });

  it('🔴 品名欄を開いたまま弾窓が学習を書くと、候補の順が追随する（sflisten で赤）', async () => {
    const { rerender } = typeT();
    expect(candidates()[0]).toBe('タイヤ');
    // 商品弾窓（別部品）が同じ鍵へ書いた — 通知は queueMicrotask で出る
    await act(async () => { seed('tie', products[0]); await Promise.resolve(); await Promise.resolve(); });
    rerender(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
    expect(candidates()[0]).toBe('鉄くず');
  });

  it('陽性対照: 別の人の鍵へ書かれた学習では並びは変わらない', async () => {
    typeT();
    await act(async () => {
      writeLearnLog(learnKey(productSelectorPrefsKey('other', null)), appendLearn([], 'tie', products[0], Date.now()));
      await Promise.resolve(); await Promise.resolve();
    });
    expect(candidates()[0]).toBe('タイヤ');
  });
});
