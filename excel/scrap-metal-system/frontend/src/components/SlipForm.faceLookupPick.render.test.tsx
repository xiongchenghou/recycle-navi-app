// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipActionStore } from '../stores/useSlipActionStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import type { Customer, PlateHistoryCar } from '../types';
import type { CounterFaceSearchCard } from '../api/counterFace';
import { forgetClosedCounterTab } from '../utils/counterTabClose';

/**
 * 🔴 2026-11-24 本番（大王「我选中8888后，得到的是车号88的信息，很奇怪」）: 「顔で探す」の候補で「この方です」を押すと、
 * 車番の枠が空だったので Q-29 の自動補完が档案の車番（88）を黙って入れ、8888 で来た客の伝票が 88 になった。
 * 顔で探すのは車を替えて来た方なので、空の車番は空のまま（「以前の車」の釦で人が選ぶ）—— を実際の SlipForm で確かめる。
 * 顔の部品は差し替え、SlipForm が渡す onChoose / onPickCar を直接呼ぶ。
 *
 * （以下は元にした #1649 の試験の説明）（2026-11-13 本番・車号 1199）: 「OCR へ渡す」の前に、保存時と同じ同名・登録番号の確認を通す —— の実際の画面の試験。
 * 既存の守りは SlipForm の字面（?raw）と純関数だけで、渡す道を実際に押す試験が無かった。
 * 2026-11-18 の変異検査で「待った後の表の標签の確認を外す」「登録番号の窓に purpose を渡さない」
 * 「渡す途中の戻るで保存の一言」の 3 つが字面の守りを素通りしたので、ここで押して確かめる。
 * 送り先の確認（ensureDispatchReady）は差し替え、そこへ来たか＝「渡す道を先へ進んだか」として数える。
 */
vi.setConfig({ testTimeout: 15000 });

const api = vi.hoisted(() => ({ getById: vi.fn(), searchByPlateExact: vi.fn(), search: vi.fn(),
  delete: vi.fn(), create: vi.fn(), update: vi.fn(), updatePlateDetails: vi.fn(), listSalesPartners: vi.fn(), listContacts: vi.fn(),
  findByInvoiceRegistration: vi.fn(), findSameName: vi.fn(), recentPlates: vi.fn() }));
const slipCreate = vi.hoisted(() => vi.fn());
const slipUpdate = vi.hoisted(() => vi.fn());
const ensureDispatchReady = vi.hoisted(() => vi.fn());
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../api/slips', () => ({ slipApi: { create: slipCreate, update: slipUpdate, executeActions: vi.fn(),
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/printPdf', () => ({ printSlipGroup: vi.fn() }));
vi.mock('../api/idDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('../api/idDocuments')>(),
  scannerAgentApi: { status: vi.fn().mockResolvedValue({ data: { online: false } }) },
}));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/counter', async importOriginal => ({
  ...await importOriginal<typeof import('../api/counter')>(),
  listCounterSessionsByTab: vi.fn().mockResolvedValue([]),
}));
vi.mock('../stores/useCounterDeviceStore', async importOriginal => ({
  ...await importOriginal<typeof import('../stores/useCounterDeviceStore')>(),
  ensureDispatchReady,
}));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
type FaceProps = { onChoose: (card: CounterFaceSearchCard) => Promise<boolean>; onPickCar: (card: CounterFaceSearchCard, car: PlateHistoryCar) => Promise<void> };
const face = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('./counter/CounterFaceLookup', () => ({ default: (props: unknown) => { face.props = props; return null; } }));
const { toastMock } = vi.hoisted(() => ({ toastMock: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: toastMock }));
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
const current = () => store().tabs.find(tab => tab.id === tabId)!;
/** 档案の車番は 88（本番の形）。今日は 8888 の車で来た */
const owner: Customer = { id: 9, name: '熊 成厚', plateNo: '88', region: '', features: '' };
const card: CounterFaceSearchCard = { customerId: 9, name: '熊 成厚', similarity: 99.7,
  cars: [{ plateNo: '8888', plateRegion: '横浜', plateClass: '400', plateKana: 'あ', useCount: 126, registered: true }] };
const faceProps = () => { expect(face.props, '顔で探す の部品が描かれている（前提）').not.toBeNull(); return face.props as FaceProps; };

function worksheet() { return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />); }
const settle = async () => {
  await act(async () => {});
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
};

beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks(); face.props = null;
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipActionStore.persist.setOptions({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
  useCounterDeviceStore.setState({ dispatch: { deviceId: 'test-ipad', testMode: true }, state: { readiness: 'READY' } } as never);
  store().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  store().closeAllTabs(); tabId = store().activeTabId;
  store().updateTabFields(tabId, { plateNo: '', operatorName: '担当' });
  api.getById.mockResolvedValue({ data: owner });
  api.searchByPlateExact.mockResolvedValue({ data: [] });
  api.search.mockResolvedValue({ data: { data: [], totalCount: 0 } });
  api.listSalesPartners.mockResolvedValue({ data: [] });
  api.listContacts.mockResolvedValue({ data: [] });
  api.findSameName.mockResolvedValue({ data: [] });
  api.findByInvoiceRegistration.mockResolvedValue({ data: [] });
  api.recentPlates.mockResolvedValue({ data: ['8888'] });
  ensureDispatchReady.mockResolvedValue(null);
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('「顔で探す」で選んだ客の車番（2026-11-24 本番 8888→88）', () => {
  it('🔴 車番が空のまま「この方です」: 客は入り、車番は空のまま（档案の 88 も最近の伝票の車番も入れない）', async () => {
    worksheet(); await settle();
    let ok = false;
    await act(async () => { ok = await faceProps().onChoose(card); });
    await settle();
    expect(ok).toBe(true);
    expect(current().customerId).toBe(9);
    expect(current().plateNo ?? '').toBe('');
    expect(current().plateNoChoices).toBeUndefined();
    expect(api.recentPlates).not.toHaveBeenCalled();
  });

  it('打ってあった車番は「この方です」でも変えない', async () => {
    store().updateTabFields(tabId, { plateNo: '5687' });
    worksheet(); await settle();
    await act(async () => { await faceProps().onChoose(card); });
    await settle();
    expect(current().customerId).toBe(9);
    expect(current().plateNo).toBe('5687');
  });

  it('陽性対照: 「以前の車」を押せば、押した車の車番が入る', async () => {
    worksheet(); await settle();
    await act(async () => { await faceProps().onChoose(card); });
    await settle();
    await act(async () => { await faceProps().onPickCar(card, card.cars![0]); });
    await settle();
    expect(current().customerId).toBe(9);
    expect(current().plateNo).toBe('8888');
  });
});
