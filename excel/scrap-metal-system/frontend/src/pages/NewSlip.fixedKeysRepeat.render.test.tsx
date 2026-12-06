// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const create = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
const customerCreate = vi.hoisted(() => vi.fn());
const customerSearch = vi.hoisted(() => vi.fn());
const customerDetail = vi.hoisted(() => vi.fn());
vi.mock('../api/counter', async orig => ({...await orig<typeof import('../api/counter')>(),listCounterSessionsByTab:vi.fn().mockResolvedValue([])}));
vi.mock('../api/slips', () => ({ slipApi: { create, update } }));
vi.mock('../api/customers', () => ({ customerApi: { create: customerCreate, searchByPlateExact: customerSearch, getById: customerDetail } }));
vi.mock('../api/products', () => ({ productApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/serverDraft', () => ({ discardServerDraft: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../utils/draftStorage', () => ({ loadDraft: () => null, saveDraft: () => true }));
vi.mock('../components/SlipForm', () => ({ default: () => null }));
// 頁の上の帯（営業開始・OCR 端末なし）は Router の中でしか描けない。帯そのものは CounterOpenBanner.render.test が見る
vi.mock('../components/counter/CounterOpenBanner', () => ({ default: () => null }));
vi.mock('../components/counter/FieldTerminalBanner', () => ({ default: () => null }));
vi.mock('../components/OnboardingTour', () => ({ default: () => null }));
vi.mock('../components/DraftListDialog', () => ({ default: () => null }));
vi.mock('../components/InputHistoryDialog', () => ({ default: () => null }));
vi.mock('../components/TabBar', () => ({ default: () => null }));
vi.mock('../stores/useTourStore', () => ({ default: (selector: (value: unknown) => unknown) => selector({ hasSeenTour: true, tourActive: false, startTour: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import NewSlip from './NewSlip';

const store = () => useSlipTabStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  store().closeAllTabs();
  useSlipTabStore.setState({ initialized: true, plateEditorValidity: {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('固定キー Ctrl+N・Ctrl+D の押し続け', () => {
  it.each([
    ['Ctrl+N', { ctrlKey: true, key: 'n', code: 'KeyN' }],
    ['Ctrl+D', { ctrlKey: true, key: 'd', code: 'KeyD' }],
  ])('🔴 %s は押し続けてもタブが 1 枚だけ増える。リピートもブラウザへは渡さない', (_name, init) => {
    store().updateTabFields(store().activeTabId, { plateNo: '3333' });
    render(<NewSlip />);
    const before = store().tabs.length;
    expect(fireEvent.keyDown(window, init)).toBe(false);
    for (let i = 0; i < 3; i++) expect(fireEvent.keyDown(window, { ...init, repeat: true })).toBe(false);
    expect(store().tabs.length).toBe(before + 1);
  });
  it('Ctrl+Tab は押し続けで次々に移れるまま（リピートを止めるのは増える・消える操作だけ）', () => {
    store().addTab();
    store().addTab();
    const order = store().tabOrder;
    store().setActiveTab(order[0]);
    render(<NewSlip />);
    fireEvent.keyDown(window, { ctrlKey: true, key: 'Tab', code: 'Tab' });
    fireEvent.keyDown(window, { ctrlKey: true, key: 'Tab', code: 'Tab', repeat: true });
    expect(store().activeTabId).toBe(order[2]);
  });
});
