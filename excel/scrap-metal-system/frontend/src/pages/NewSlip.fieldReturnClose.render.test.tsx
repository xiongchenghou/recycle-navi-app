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
// 未保存の確認（大王 10-25「問两句」のまま）は押せば閉じる釦だけにする。その中身は TabCloseDialog の試験が見る
vi.mock('../components/TabCloseDialog', () => ({ default: ({ open, onConfirmClose }: { open: boolean; onConfirmClose: () => void }) =>
  open ? <button onClick={onConfirmClose}>Confirm close</button> : null }));
vi.mock('../stores/useTourStore', () => ({ default: (selector: (value: unknown) => unknown) => selector({ hasSeenTour: true, tourActive: false, startTour: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
const officeClose = vi.hoisted(() => vi.fn());
vi.mock('../utils/fieldForceEnd', async orig => ({ ...await orig<typeof import('../utils/fieldForceEnd')>(), fieldDeviceKeyFor: () => 'dev_key' }));
vi.mock('../utils/fieldParked', async orig => ({ ...await orig<typeof import('../utils/fieldParked')>(), officeCloseFieldWork: officeClose }));
import { toast } from 'sonner';
import NewSlip from './NewSlip';

import { loadParked } from '../utils/fieldParked';

const store = () => useSlipTabStore.getState();
const mem = new Map<string, string>();

beforeEach(() => {
  vi.clearAllMocks();
  mem.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  store().closeAllTabs();
  useSlipTabStore.setState({ initialized: true, plateEditorValidity: {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** 2 枚の標签。現在の札を外場の来場にする（returnedAt があれば外場へ戻したまま） */
function fieldTab(returnedAt: number | null) {
  const keep = store().activeTabId;
  store().addTab();
  const id = store().activeTabId;
  act(() => { useSlipTabStore.setState(state => ({ tabs: state.tabs.map(t => (t.id === id ? { ...t, plateNo: '5678', fieldWork: { workId: 'w1', shiftId: 's1', returnedAt } } : t)) })); });
  return { id, keep };
}

describe('外場へ戻したままの札を閉じる（大王 10-24「关时问一句」）', () => {
  it('🔴 外場へ戻したままの札の × は一問を出し、まだ閉じない（A 変異 NS-NOASK）', async () => {
    fieldTab(1000);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    expect(screen.getByTestId('field-return-close-dialog')).toBeTruthy();
    expect(store().tabs.length).toBe(2);
  });

  it('普通の札は一問なしで閉じる', async () => {
    const keep = store().activeTabId;
    store().addTab();
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    expect(screen.queryByTestId('field-return-close-dialog')).toBeNull();
    expect(store().tabs.map(t => t.id)).toEqual([keep]);
  });

  it('🔴 ①「戻したまま閉じる」: PC で手を入れていなければ一問だけで閉じ、この PC の置き場に来場を覚える（大王問答卡「PC 没手改就只问一次」・A 変異 NS-NOPARK）', async () => {
    const { id } = fieldTab(1000);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    fireEvent.click(screen.getByTestId('field-return-close-keep'));
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Confirm close' })).toBeNull();
    expect(store().tabs.some(t => t.id === id)).toBe(false);
    expect(loadParked()).toEqual({ w1: expect.objectContaining({ workId: 'w1', shiftId: 's1', plateNo: '5678' }) });
  });

  it('🔴 ①「戻したまま閉じる」: PC で手を入れた札だけ、未保存の確認をもう一度出す（手で入れた分を黙って捨てない）', async () => {
    const { id } = fieldTab(1000);
    act(() => { store().updateTabField(id, 'remarks', 'PC で書いた備考'); });
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    fireEvent.click(screen.getByTestId('field-return-close-keep'));
    await act(async () => {});
    expect(store().tabs.some(t => t.id === id)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm close' }));
    await act(async () => {});
    expect(store().tabs.some(t => t.id === id)).toBe(false);
    expect(loadParked()).toEqual({ w1: expect.objectContaining({ workId: 'w1' }) });
  });

  it('外場から届いた値（readings）だけでは手直しに数えない', async () => {
    const { id } = fieldTab(1000);
    act(() => { store().applyFieldReadings(id, [{ readingId: 'r1', productId: '', productName: '鉄', gross: '1200', deduction: '0' }], () => '0', Date.now()); });
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    fireEvent.click(screen.getByTestId('field-return-close-keep'));
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Confirm close' })).toBeNull();
    expect(store().tabs.some(t => t.id === id)).toBe(false);
  });

  it('「やめる」は何も変えない', async () => {
    fieldTab(1000);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(screen.queryByTestId('field-return-close-dialog')).toBeNull();
    expect(store().tabs.length).toBe(2);
    expect(loadParked()).toEqual({});
  });
});

describe('戻していない外場の札を × で閉じる（大王「关闭时问一句」・裁定 145〔仮番〕）', () => {
  it('🔴 × は「この来場を終わらせる」を先頭にした一問を出し、まだ閉じない', async () => {
    fieldTab(null);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    expect(screen.getByTestId('field-return-close-dialog').getAttribute('data-mode')).toBe('open');
    expect(store().tabs.length).toBe(2);
  });

  it('🔴 終わらせる: office-close が通れば未保存の確認を挟まずに閉じ、置き場には覚えない', async () => {
    officeClose.mockResolvedValue('ended');
    const { id } = fieldTab(null);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    await act(async () => { fireEvent.click(screen.getByTestId('field-return-close-end')); });
    expect(officeClose).toHaveBeenCalledWith('dev_key', 'w1', undefined, true);
    expect(screen.queryByRole('button', { name: 'Confirm close' })).toBeNull();
    expect(store().tabs.some(t => t.id === id)).toBe(false);
    expect(loadParked()).toEqual({});
  });

  it('🔴 断られても閉じる（理由を toast・閉じ方は残すと同じ＝未保存の確認を普段どおり）', async () => {
    officeClose.mockResolvedValue('hasSlip');
    const { id } = fieldTab(null);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    await act(async () => { fireEvent.click(screen.getByTestId('field-return-close-end')); });
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('伝票に結び付いている'));
    expect(screen.queryByTestId('field-return-close-dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm close' }));
    await act(async () => {});
    expect(store().tabs.some(t => t.id === id)).toBe(false);
  });

  it('来場を残して閉じる: 後端を呼ばず今までどおり閉じる', async () => {
    const { id } = fieldTab(null);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    fireEvent.click(screen.getByTestId('field-return-close-keep'));
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Confirm close' }));
    await act(async () => {});
    expect(officeClose).not.toHaveBeenCalled();
    expect(store().tabs.some(t => t.id === id)).toBe(false);
    expect(loadParked()).toEqual({});
  });

  it('伝票を保存した外場の札・他を閉じる／全部閉じるでは聞かない', async () => {
    const { id } = fieldTab(null);
    act(() => { useSlipTabStore.setState(state => ({ tabs: state.tabs.map(t => (t.id === id ? { ...t, savedSlipId: 9 } : t)) })); });
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close current' }));
    await act(async () => {});
    expect(screen.queryByTestId('field-return-close-dialog')).toBeNull();
    cleanup();
    store().closeAllTabs();
    fieldTab(null);
    render(<NewSlip />);
    fireEvent.click(screen.getByRole('button', { name: 'Close all' }));
    await act(async () => {});
    expect(screen.queryByTestId('field-return-close-dialog')).toBeNull();
  });
});
