// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';

/*
 * #1461 A 意見①（JW-102886）: 別の画面で刷った・記帳した伝票を、開単のタブへ映す配線の描画テスト。
 * 判断は utils/slipStatusRefresh.ts（純関数のテスト済み）。ここは「画面がそれを呼び・未保存を渡し・別伝票の応答を捨てる」を見る。
 */
const getById = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', async importOriginal => {
  const real = await importOriginal<typeof import('../api/slips')>();
  return { ...real, slipApi: { ...real.slipApi, getById } };
});
vi.mock('../api/scale', () => ({ scaleApi: { status: () => new Promise(() => {}), wait: () => new Promise(() => {}), take: vi.fn(), discard: vi.fn() } }));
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
const tab = () => store().getTab(tabId)!;
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const patchTab = (over: Record<string, unknown>) => useSlipTabStore.setState(s => ({
  tabs: s.tabs.map(t => (t.id === tabId ? { ...t, ...over } : t)),
}));
const gross = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[data-row="0"][data-col="1"]')!;
const focusWindow = () => act(() => { window.dispatchEvent(new Event('focus')); });

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  useSlipTabStore.setState({ tabs: [], tabOrder: [], activeTabId: '' });
  store().addTab();
  tabId = store().activeTabId;
  store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '100', unitPrice: '50' });
  patchTab({ savedSlipId: 55, slipNo: 102886, slipStatus: 'SAVED', isDirty: false, saving: false });
  getById.mockReset();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('別画面で刷った伝票をタブへ映す（JW-102886）', () => {
  it('🔴 保存済みのタブ: 画面へ戻った時に後端が PRINTED なら錠が掛かる', async () => {
    getById.mockResolvedValue({ data: { id: 55, status: 'SAVED' } });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await flush();
    expect(tab().slipStatus).toBe('SAVED');
    expect(gross(container).disabled).toBe(false);
    getById.mockResolvedValue({ data: { id: 55, status: 'PRINTED' } });
    focusWindow();
    await flush();
    expect(getById).toHaveBeenLastCalledWith(55);
    expect(tab().slipStatus).toBe('PRINTED');
    expect(gross(container).disabled).toBe(true);
  });

  it('🔴 未保存の手直しがあるタブ（isDirty）は採らない —— 未保存の金額に印刷済の錠を掛けない（Codex P2）', async () => {
    patchTab({ isDirty: true });
    getById.mockResolvedValue({ data: { id: 55, status: 'PRINTED' } });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await flush();
    focusWindow();
    await flush();
    expect(getById).toHaveBeenCalled();
    expect(tab().slipStatus).toBe('SAVED');
    expect(gross(container).disabled).toBe(false);
  });

  it('保存中（saving）も採らない', async () => {
    patchTab({ saving: true });
    getById.mockResolvedValue({ data: { id: 55, status: 'PRINTED' } });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await flush();
    expect(getById).toHaveBeenCalled();
    expect(tab().slipStatus).toBe('SAVED');
  });

  it('🔴 読んでいる間に別の伝票へ移ったら、古い応答は捨てる', async () => {
    let resolve!: (v: unknown) => void;
    getById.mockReturnValue(new Promise(r => { resolve = r; }));
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await flush();
    expect(getById).toHaveBeenCalledWith(55);
    patchTab({ savedSlipId: 77, slipNo: 102900 });
    getById.mockResolvedValue({ data: { id: 77, status: 'SAVED' } });
    resolve({ data: { id: 55, status: 'PRINTED' } });
    await flush();
    expect(tab().slipStatus).toBe('SAVED');
  });

  it('前に出ていないタブは読まない（輪詢しない）', async () => {
    getById.mockResolvedValue({ data: { id: 55, status: 'PRINTED' } });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive={false} />);
    await flush();
    focusWindow();
    await flush();
    expect(getById).not.toHaveBeenCalled();
    expect(tab().slipStatus).toBe('SAVED');
  });
});
