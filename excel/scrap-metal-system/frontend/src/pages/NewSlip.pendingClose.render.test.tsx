// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
vi.mock('../components/TabBar', () => ({ default: ({ activeTabId, onCloseTab, onCloseOthers, onCloseAll }: {
  activeTabId: string; onCloseTab: (id: string) => void; onCloseOthers: (id: string) => void; onCloseAll: () => void }) =>
  <div>
    <button onClick={() => onCloseTab(activeTabId)}>Close current</button>
    <button onClick={() => onCloseOthers(activeTabId)}>Close others</button>
    <button onClick={() => onCloseAll()}>Close all</button>
  </div> }));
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

/** 2 枚の標签。2 枚目（残る側＝現在の標签ではない）に未処理の確認がある */
function twoTabs() {
  const first = store().activeTabId;
  store().addTab();
  const second = store().activeTabId;
  store().setActiveTab(first);
  act(() => { useSlipTabStore.setState(state => ({ tabs: state.tabs.map(t => (t.id === second ? { ...t, pendingConfirm: 'ledger' as const } : t)) })); });
  return { first, second };
}

describe('未処理の確認が残る標签を閉じる前の注意（Q-20261008-10）', () => {
  it('🔴 「全部閉じる」: 未処理があれば先に注意を出し、閉じない。「戻る」でその標签へ', async () => {
    const { second } = twoTabs();
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close all' }));
    await act(async () => {});
    expect(screen.getByTestId('pending-close-dialog')).toBeTruthy();
    expect(store().tabs.length).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: '戻って処理する' }));
    expect(screen.queryByTestId('pending-close-dialog')).toBeNull();
    expect(store().activeTabId).toBe(second);
    expect(store().tabs.length).toBe(2);
  });

  it('🔴 「他を閉じる」: 閉じる側に未処理があれば先に注意（現在の標签の他）', async () => {
    twoTabs();
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close others' }));
    await act(async () => {});
    expect(screen.getByTestId('pending-close-dialog')).toBeTruthy();
    expect(store().tabs.length).toBe(2);
  });

  it('「このまま閉じる」を選ぶと閉じる', async () => {
    twoTabs();
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close others' }));
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'このまま閉じる' }));
    await act(async () => {});
    expect(screen.queryByTestId('pending-close-dialog')).toBeNull();
    expect(store().tabs.length).toBe(1);
  });

  it('未処理が無ければ注意は出ない（従来どおり直接閉じる）', async () => {
    store().addTab();
    store().setActiveTab(store().tabs[0].id);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close others' }));
    await act(async () => {});
    expect(screen.queryByTestId('pending-close-dialog')).toBeNull();
    expect(store().tabs.length).toBe(1);
  });
});
