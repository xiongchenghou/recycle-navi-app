// @vitest-environment jsdom
import { act, cleanup, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useSlipActionStore } from '../stores/useSlipActionStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { SlipTabState } from '../types';
import { getVisualState, isLockedVisualState } from '../utils/slipTabState';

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
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

const store = () => useSlipTabStore.getState();
let tabId: string;
const currentTab = () => store().tabs.find(tab => tab.id === tabId)!;
function patchTab(patch: Partial<SlipTabState>) {
  useSlipTabStore.setState({ tabs: store().tabs.map(tab => tab.id === tabId ? { ...tab, ...patch } : tab) });
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  patchTab({ customerName: '計上表示確認', plateNo: '3300', slipType: 'SALE', slipStatus: 'SAVED',
    isDirty: false, saleRecordState: 'unconfirmed' });
});
afterEach(() => {
  cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('sale accounting in the actual entry toolbar', () => {
  // 2026-09-17 信号清点: 編集中の状態（保存済／未保存変更あり）はタブに同じ胶囊があるので
  // 工具欄には出さない。工具欄に残るのはロック状態（印刷済／作廃）— 本文が読取専用になる理由。
  it.each([
    ['SAVED', false, '保存済', false, true, false], ['SAVED', true, '未保存変更あり', false, true, false],
    ['PRINTED', true, '印刷済', true, true, true], ['VOID', true, '作廃', true, false, true],
  ] as const)('keeps %s/dirty=%s visible without changing locking or execution defaults',
    (slipStatus, isDirty, label, locked, confirmed, labelInToolbar) => {
      patchTab({ slipStatus, isDirty, saleRecordState: 'confirmed' });
      const actionDefaults = useSlipActionStore.getState();
      const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
      const toolbar = container.querySelector<HTMLElement>('.entry-form__toolbar')!;
      const status = within(toolbar).getByRole('status');
      if (labelInToolbar) expect(status.textContent).toContain(label);
      else expect(status.textContent).not.toContain(label);
      expect(status.querySelectorAll('[data-sale-record-state="confirmed"]')).toHaveLength(confirmed ? 1 : 0);
      expect(isLockedVisualState(getVisualState(currentTab()))).toBe(locked);
      expect(useSlipActionStore.getState()).toEqual(actionDefaults);
    });

  it('announces confirmed accounting after the live store result while retaining saved and editable state', () => {
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const toolbar = container.querySelector<HTMLElement>('.entry-form__toolbar')!;
    expect(toolbar.querySelector('[data-sale-record-state]')).toBeNull();
    act(() => store().setSaleRecordState(tabId, 'confirmed'));
    const status = within(toolbar).getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    // 「保存済」はタブが言う。工具欄の live region には計上の結果だけが載る
    expect(status.textContent).not.toContain('保存済');
    expect(status.textContent).toContain('計上済');
    expect(isLockedVisualState(getVisualState(currentTab()))).toBe(false);
  });
});
