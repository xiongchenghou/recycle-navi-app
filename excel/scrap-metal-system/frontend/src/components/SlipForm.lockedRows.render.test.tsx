// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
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
import SlipForm from './SlipForm';
const store = () => useSlipTabStore.getState();
let tabId: string;
const rows = () => store().getTab(tabId)!.items.length;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

import { emptySlipFormItem } from '../types';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

const blanks = (n: number) => Array.from({ length: n }, () => emptySlipFormItem());
function lockedTab(opts: { defaultRows: 3 | 5 | 7; items: number; filled: number[]; status?: string }) {
  useSlipTabStore.setState({ defaultItemRows: opts.defaultRows });
  const items = blanks(opts.items).map((it, i) => (opts.filled.includes(i) ? { ...it, productName: `鉄${i}`, grossWeight: '100', unitPrice: '30' } : it));
  store().updateTabFields(tabId, { items, slipStatus: (opts.status ?? 'LEDGER_CONFIRMED') as never, savedSlipId: 1 });
  return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
}
const shownRows = (container: HTMLElement) => new Set(Array.from(container.querySelectorAll('tbody input[data-row]'), i => (i as HTMLElement).dataset.row)).size
  + container.querySelectorAll('[data-testid="locked-pad-row"]').length;

describe('記入済・打印完の閲覧ページ（Q-20261008-12）: 大印章の復元と行数', () => {
  it('🔴 大印章（状態ごとの原画）が出る。記入済は ledger-confirmed、打印済は printed の画像', () => {
    const { container } = lockedTab({ defaultRows: 5, items: 7, filled: [0] });
    expect(container.querySelector('.slip-stamp--asset img')?.getAttribute('src')).toBe('/assets/stamp-ledger-confirmed-reference.png');
    cleanup();
    const second = lockedTab({ defaultRows: 5, items: 7, filled: [0], status: 'PRINTED' });
    expect(second.container.querySelector('.slip-stamp--asset img')?.getAttribute('src')).toBe('/assets/stamp-printed-reference.png');
  });
  it('🔴 初期行数 5・実データ 1 行 → 5 行出る（1 行だけ太くならない）。表は高さいっぱいに伸ばさない', () => {
    const { container } = lockedTab({ defaultRows: 5, items: 7, filled: [0] });
    expect(shownRows(container)).toBe(5);
    expect(container.querySelector('table.entry-form__table')?.className).toContain('h-auto');
  });
  it('🔴 初期行数 3・実データ 6 行 → 6 行出る', () => {
    const { container } = lockedTab({ defaultRows: 3, items: 7, filled: [0, 1, 2, 3, 4, 5] });
    expect(shownRows(container)).toBe(6);
  });
  it('保存済みが 1 行しか持たないとき、足りない 4 行は空行で補う（合計 5 行）', () => {
    const { container } = lockedTab({ defaultRows: 5, items: 1, filled: [0] });
    expect(container.querySelectorAll('[data-testid="locked-pad-row"]').length).toBe(4);
    expect(shownRows(container)).toBe(5);
  });
});
