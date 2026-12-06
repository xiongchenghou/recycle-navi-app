// @vitest-environment jsdom
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { answerDispatchPrompt, useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { customerApi } from '../api/customers';
import { counterDetailsSnapshot } from '../utils/counterDetailsSnapshot';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipActionStore } from '../stores/useSlipActionStore';
import { createJSONStorage } from 'zustand/middleware';
import type { TransactionProfileChoice } from '../utils/counterTransactionProfile';
// persist は import 時に storage を確定する。テスト専用の storage を先に用意する。
vi.hoisted(() => {
  const initial = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => initial.get(key) ?? null, setItem: (key: string, value: string) => initial.set(key, value), removeItem: (key: string) => initial.delete(key) });
});
import { announceCounterRestart } from '../utils/counterRestartContext';
import { isCounterSessionDiscarded, quarantineCounterDispatch } from '../utils/counterDiscardedSessions';
import { forgetClosedCounterTab } from '../utils/counterTabClose';
import { toast, type Action } from 'sonner';
import { COUNTER_NO_ID_PC_TOAST_MS } from '../utils/counterNoIdNeeded';
vi.setConfig({ testTimeout: 20000 });
/* 負荷時は SlipForm の初回描画だけで 1 秒を超える。既定 1000ms の findBy／waitFor が先に切れて偶発赤になるので、
   このファイルの非同期待ちは一度にまとめて 8000ms にする（A 審査 #918。個別に足すと書き漏らす） */
configure({ asyncUtilTimeout: 8000 });

const A_SESSION = vi.hoisted(() => ({ current: { id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55,
  signedAt: '2026-09-27T10:00:00', collectedAt: '2026-09-27T10:01:00', slipId: null as number | null } as Record<string, unknown> }));
const pushDisplay = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const request = vi.hoisted(() => vi.fn().mockResolvedValue('new-session'));
const closeIpad = vi.hoisted(() => vi.fn());
const readSession = vi.hoisted(() => vi.fn());
const choiceGet = vi.hoisted(() => vi.fn());
const choicePost = vi.hoisted(() => vi.fn());
const nameChoicePost = vi.hoisted(() => vi.fn());
const profileChoicePost = vi.hoisted(() => vi.fn());
const profileContextGet = vi.hoisted(() => vi.fn());
const storedFrontGet = vi.hoisted(() => vi.fn());
const storedFrontAdopt = vi.hoisted(() => vi.fn());
const putPlate = vi.hoisted(() => vi.fn());
const putWeighing = vi.hoisted(() => vi.fn());
const getCustomer = vi.hoisted(() => vi.fn());
const getStatus = vi.hoisted(() => vi.fn());
const release = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const list = vi.hoisted(() => vi.fn());
const receipt = vi.hoisted(() => vi.fn());
const deviceState = vi.hoisted(() => vi.fn());
const fillDeclared = vi.hoisted(() => vi.fn());
const customerCreate = vi.hoisted(() => vi.fn());
const createContact = vi.hoisted(() => vi.fn());
const listContacts = vi.hoisted(() => vi.fn());
const updateContact = vi.hoisted(() => vi.fn());
const guessCategory = vi.hoisted(() => vi.fn());
const attach = vi.hoisted(() => vi.fn().mockResolvedValue({ attempted: false }));
const toastError = vi.hoisted(() => vi.fn());
const slipCreate = vi.hoisted(() => vi.fn());
const slipUpdate = vi.hoisted(() => vi.fn());
const draftRemove = vi.hoisted(() => vi.fn());
const draftCreate = vi.hoisted(() => vi.fn());
const printPdf = vi.hoisted(() => vi.fn().mockResolvedValue([222]));
const collect = vi.hoisted(() => vi.fn());
const cancelSession = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const stripCallbacks = vi.hoisted(() => ({ read: null as null | ((s: never) => void), collected: null as null | ((s: never) => void), cancel: null as null | ((id: string, phase: 'start' | 'done' | 'failed') => void), dismiss: null as null | (() => void) }));
const voicePerson = vi.hoisted(() => vi.fn());
const handoffPreviewGet = vi.hoisted(() => vi.fn());
const voiceOnceSend = vi.hoisted(() => vi.fn());
vi.mock('../api/counterVoiceFamiliar', async (orig) => ({ ...await orig<typeof import('../api/counterVoiceFamiliar')>(),
  fetchVoicePerson: voicePerson, setVoiceSessionOnce: voiceOnceSend }));
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    listCounterSessionsByTab: list,
    getCounterDetailsReceipt: receipt,
    requestCounterSession: request,
    closeCounterIpad: closeIpad,
    pushCounterDisplay: pushDisplay,
    getCounterSession: readSession,
    getCounterDocumentCustomerChoice: choiceGet,
    chooseCounterDocumentCustomer: choicePost,
    chooseCounterDisplayName: nameChoicePost,
    chooseCounterTransactionProfile: profileChoicePost,
    getCounterTransactionProfile: profileContextGet,
    getCounterStoredFront: storedFrontGet,
    adoptCounterStoredFront: storedFrontAdopt,
    putCounterPlate: putPlate,
    putCounterWeighing: putWeighing,
    collectCounterSession: collect,
    releaseCounterSessionFromTab: release,
    attachCounterSlip: attach,
    cancelCounterSession: cancelSession,
    getCounterSignature: vi.fn().mockResolvedValue({ pngBase64: 'SIG', meta: { hasPressure: false } }),
    getCounterDeviceState: deviceState,
    getCounterHandoffPreview: handoffPreviewGet,
  };
});
vi.mock('../api/slipContinuation', async orig => ({ ...await orig<typeof import('../api/slipContinuation')>(),
  fetchContinuationPlan: vi.fn(async (count: number) => count === 15 ? [5, 5, 5] : [count]),
}));
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: (id: number | null) => id == null ? null : `data:image/png;base64,ID${id}`, invalidateCounterIdThumbCache: vi.fn() }));
vi.mock('../api/customers', () => ({ customerApi: { guessCategory, create: customerCreate, fillDeclaredFields: fillDeclared, createContact, listContacts, updateContact, getById: getCustomer, searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  search: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/printPdf', () => ({ printSlipGroup: printPdf }));
vi.mock('../api/slipDrafts', () => ({ slipDraftApi: { remove: draftRemove, create: draftCreate, update: draftCreate } }));
vi.mock('../api/slips', () => ({ slipApi: { create: slipCreate, update: slipUpdate, salePriceReferences: vi.fn().mockResolvedValue({ data: [] }), idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }),
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../api/idDocuments', async (orig) => {
  const real = await orig<typeof import('../api/idDocuments')>();
  return { ...real, idDocumentApi: { ...real.idDocumentApi, getStatus } };
});
vi.mock('./counter/ContactPickerDialog', () => ({ default: (p: { onPick: (v: null) => void }) => <button onClick={() => p.onPick(null)}>新しい担当者で受付</button> }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
/* 小札そのものは描かない。旧写しの採用待ちを親が渡しているかだけ見えるようにする（2026-11-27） */
vi.mock('./customer/IdScanLauncher', () => ({ default: (p: { storedFrontPending?: string | null }) => p.storedFrontPending ? <span data-testid="launcher-stored-front-pending">{p.storedFrontPending}</span> : null }));
/* 読み取りの帯は中身を描かず目印だけ置く —— 置き場所（PC は浮き層）を守衛が数えられるように（A2 11-27 の指摘） */
vi.mock('./customer/IdScanTray', () => ({ default: () => <div data-testid="id-scan-tray-mock" /> }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: toastError, success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('./customer/CounterSessionStrip', async (orig) => {
  const real = await orig<typeof import('./customer/CounterSessionStrip')>();
  return { ...real, default: (props: Parameters<typeof real.default>[0]) => {
    stripCallbacks.read = props.onSessionRead ?? null;
    stripCallbacks.collected = props.onCollected;
    stripCallbacks.cancel = props.onOperatorCancel ?? null;
    stripCallbacks.dismiss = props.onDismiss;
    return <real.default {...props} />;
  } };
});
import SlipForm from './SlipForm';
import operatorAttachedCollected from '../utils/fixtures/operator-attached-collected-session.json';
import manualServerDto from '../utils/fixtures/manual-first-collected-session.json';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

const store = () => useSlipTabStore.getState();
let tabId: string;
const company = { id: 38, name: '架空会社', address: '架空の会社住所', phone: '000-0000-0038', customerKind: 'CORPORATE' };
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((r, fail) => { resolve = r; reject = fail; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  storedFrontGet.mockReset().mockImplementation(async(sessionId,pcTabKey)=>{const tab=store().getTab(pcTabKey)!;return {sessionId,pcTabKey,deviceId:'test-ipad',customerId:tab.customerId,testMode:true,vehicle:{plateNo:tab.plateNo||'',plateRegion:tab.pendingPlateRegion||'',plateClass:tab.pendingPlateClass||'',plateKana:tab.pendingPlateKana||''},accountSelectionVersion:'account',vehicleVersion:'vehicle',expiryState:'NONE',eligible:false,reason:'NO_STORED_FRONT'};});
  storedFrontAdopt.mockReset();
  // 各合成ケースの受付占用追跡を隔離する。製品の解放門は変えない。
  useSlipTabStore.getState().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipActionStore.persist.setOptions({ storage: createJSONStorage(() => localStorage) });
  useSlipActionStore.getState().setAll({doPrint:true,doEmail:false,doLine:false,doSlack:false,doLedger:false,doSaleRecord:false});
  toastError.mockClear();
  vi.mocked(toast.success).mockClear();
  customerCreate.mockReset().mockImplementation(async body => ({data:{...body,id:88}}));
  listContacts.mockReset().mockResolvedValue({ data: [{ id: 77, name: '合成運転手', phone: '0000000077', primary: false }] });
  updateContact.mockReset().mockImplementation(async (_companyId, id, body) => ({ data: { ...body, id } }));
  useCounterDeviceStore.setState({ state: { readiness: 'READY' }, dispatch: { deviceId: 'test-ipad', testMode: true }, confirmed: ['test-ipad', 'other-test-device', 'another-ipad', 'other-ipad'] /* 初回確認は済み（大王 2026-10-19 v2 ③） */ });
  handoffPreviewGet.mockReset().mockImplementation(() => new Promise(() => {}));
  list.mockReset().mockResolvedValue([]);deviceState.mockReset().mockResolvedValue({readiness:'READY'});
  receipt.mockReset().mockResolvedValue(null);
  // 喇叭の札は人を読みに行く。この describe 以外では返事を返さない（読み込み中のまま・他の試験の流れを変えない）
  voicePerson.mockReset().mockImplementation(() => new Promise(() => {})); voiceOnceSend.mockReset().mockResolvedValue(undefined);
  request.mockReset().mockResolvedValue('new-session'); pushDisplay.mockClear(); attach.mockReset().mockResolvedValue({ attempted: false }); createContact.mockReset(); stripCallbacks.read = null; stripCallbacks.collected = null; customerCreate.mockReset().mockImplementation(async p=>({data:{...p,id:88}})); fillDeclared.mockReset().mockResolvedValue({data:{filled:[],kept:[],customer:{}}});
  collect.mockReset().mockImplementation(async () => { A_SESSION.current = {...A_SESSION.current,collectedAt:'2026-09-30T10:00:00'}; return A_SESSION.current; });
  readSession.mockReset().mockImplementation(async () => A_SESSION.current);
  profileContextGet.mockReset().mockResolvedValue(null);
  putPlate.mockReset().mockResolvedValue(undefined);
  putWeighing.mockReset().mockResolvedValue(undefined);
  // 実際の保存応答は入力 DTO ではなく、後端計算済みの重量・金額・行 ID を含む。
  slipCreate.mockReset().mockImplementation(async (payload) => ({ data: { ...payload, id: 222, slipNo: 100222, version: 1, status: 'SAVED', totalAmount: 1000, taxAmount: 91,
    items: payload.items.map((row: Record<string, number>, index: number) => ({ ...row, id: 100 + index,
      emptyWeight: row.emptyWeight ?? 0, dustRate: row.dustRate ?? 0, weightDeduction: row.weightDeduction ?? 0,
      dustDeduction: 0, netWeight: row.grossWeight - (row.emptyWeight ?? 0) - (row.weightDeduction ?? 0),
      amount: Math.floor((row.grossWeight - (row.emptyWeight ?? 0) - (row.weightDeduction ?? 0)) * row.unitPrice) })) } }));
  slipUpdate.mockReset().mockImplementation(async (_id, payload) => slipCreate(payload));
  draftRemove.mockReset().mockResolvedValue(undefined);
  draftCreate.mockReset().mockResolvedValue({ data: { id: 333, version: 1 } });
  printPdf.mockClear().mockResolvedValue([222]);
  vi.mocked(toast.error).mockClear();
  getCustomer.mockReset().mockResolvedValue({ data: company });
  guessCategory.mockReset().mockImplementation(async (name: string) => ({ data: { category: /株式会社/.test(name) ? 'CORPORATE' : 'INDIVIDUAL', basis: '', certain: /株式会社/.test(name) } }));
  getStatus.mockReset().mockResolvedValue({ data: { customerKind: 'CORPORATE', copied: false } });
  store().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  store().closeAllTabs(); tabId = store().activeTabId;
  store().updateTabFields(tabId, { customerId: 38, customerName: company.name, plateNo: '0038' });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function mount(products: Parameters<typeof SlipForm>[0]['products'] = []) { render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />); }
async function handoff() { fireEvent.click(await screen.findByRole('button', { name: /OCR へ渡す/ })); }

describe('🔴 送り先を選んでいない PC の「OCR へ渡す」（大王 2026-10-19 草稿 v2・A 審査 #981）', () => {
  const CANDIDATE = { id: 'cand-1', name: '受付', testMode: true, registeredTerminalId: 'term-1' };
  beforeEach(() => {
    useCounterDeviceStore.setState({ dispatch: null, candidates: [CANDIDATE], confirmed: [], prompt: null });
  });
  it('押すと「どの端末へ送りますか？」が出て、選ぶまで送らない。選んだら選んだ端末へ送る', async () => {
    mount();
    await handoff();
    await waitFor(() => expect(useCounterDeviceStore.getState().prompt?.kind).toBe('pick'));
    expect(request).not.toHaveBeenCalled();
    await act(async () => { answerDispatchPrompt('cand-1'); });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(useCounterDeviceStore.getState().dispatch?.deviceId).toBe('cand-1');
  });
  it('「やめる」なら何も送らない', async () => {
    mount();
    await handoff();
    await waitFor(() => expect(useCounterDeviceStore.getState().prompt?.kind).toBe('pick'));
    await act(async () => { answerDispatchPrompt(null); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(request).not.toHaveBeenCalled();
    expect(useCounterDeviceStore.getState().prompt).toBeNull();
  });
});

describe('G3 計量中の品目数（裁定 185 ②）', () => {
  it('受付を出す前の行も数えて送り、品名の行が増減したときだけ件数を送る（金額・品名は送らない）', async () => {
    store().updateTabItem(tabId, 0, { productName: '架空の鉄', grossWeight: '10', unitPrice: '100' });
    mount();
    expect(putWeighing).not.toHaveBeenCalled();
    await handoff();
    await waitFor(() => expect(putWeighing).toHaveBeenCalledWith('new-session', 1));
    await act(async () => { store().updateTabItem(tabId, 0, { grossWeight: '20', unitPrice: '300' }); });
    expect(putWeighing).toHaveBeenCalledTimes(1);
    await act(async () => { store().updateTabItem(tabId, 1, { productName: '架空の銅' }); });
    await waitFor(() => expect(putWeighing).toHaveBeenLastCalledWith('new-session', 2));
    await act(async () => { store().updateTabItem(tabId, 1, { productName: '' }); });
    await waitFor(() => expect(putWeighing).toHaveBeenLastCalledWith('new-session', 1));
    await act(async () => { store().updateTabItem(tabId, 0, { productName: '' }); });
    await waitFor(() => expect(putWeighing).toHaveBeenLastCalledWith('new-session', 0));
    expect(putWeighing).toHaveBeenCalledTimes(4);
  });
});

describe('🔴 開単の喇叭「今回だけ」の配線（裁定 245〔仮番〕・#1469 A 意見①）', () => {
  const unknownPerson = { recognized: false, muted: false, mode: 'AUTO' };
  beforeEach(() => {
    voicePerson.mockReset().mockResolvedValue(unknownPerson);
    voiceOnceSend.mockReset().mockResolvedValue(undefined);
  });
  const chip = () => screen.findByTestId('voice-speaker');

  it('渡す前に押した今回だけは、交接の表示に合図として載る。客が替わった古い選択は載せない', async () => {
    const t = store().getTab(tabId)!;
    store().updateTabFields(tabId, { voiceOnce: { muted: true, customerId: 38, resetAt: t.counterResetAt } });
    mount();
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson).voiceOnceMuted).toBe(true);
    expect(voiceOnceSend).not.toHaveBeenCalled();

    cleanup(); request.mockClear();
    store().closeAllTabs(); tabId = store().activeTabId;
    store().updateTabFields(tabId, { customerId: 38, customerName: company.name, plateNo: '0038',
      voiceOnce: { muted: true, customerId: 39, resetAt: store().getTab(tabId)!.counterResetAt } });
    mount();
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson).voiceOnceMuted).toBeUndefined();
  });

  it('渡した後に押すと受付の印を書き換え、札は点線の「今回」になる', async () => {
    store().updateTabItem(tabId, 0, { productName: '架空の鉄', grossWeight: '10', unitPrice: '100' });
    mount();
    await handoff();
    await waitFor(() => expect(putWeighing).toHaveBeenCalledWith('new-session', 1));
    await waitFor(async () => expect((await chip()).hasAttribute('disabled')).toBe(false));
    fireEvent.click(await chip());
    await waitFor(() => expect(voiceOnceSend).toHaveBeenCalledWith('new-session', true));
    await waitFor(() => expect(store().getTab(tabId)!.voiceOnce).toMatchObject({ muted: true, customerId: 38 }));
    expect((await screen.findByTestId('voice-speaker-sub')).textContent).toBe('今回');
  });

  it('返事を待つ間に客を替えたら、古い押下を今のタブへ書かない', async () => {
    let finish!: () => void;
    voiceOnceSend.mockImplementation(() => new Promise<void>(res => { finish = res; }));
    store().updateTabItem(tabId, 0, { productName: '架空の鉄', grossWeight: '10', unitPrice: '100' });
    mount();
    await handoff();
    await waitFor(() => expect(putWeighing).toHaveBeenCalledWith('new-session', 1));
    await waitFor(async () => expect((await chip()).hasAttribute('disabled')).toBe(false));
    fireEvent.click(await chip());
    await waitFor(() => expect(voiceOnceSend).toHaveBeenCalledWith('new-session', true));
    await act(async () => { store().updateTabFields(tabId, { customerId: 39, customerName: '架空 次郎' }); });
    await act(async () => { finish(); });
    expect(store().getTab(tabId)!.voiceOnce).toBeUndefined();
  });
});

describe('履歴の車の印を受付へ渡す（裁定 204）', () => {
  const car = { pendingPlateRegion: '湘南', pendingPlateClass: '131', pendingPlateKana: 'ら', plateNo: '45', customerId: 77,
    chosenHistoryCar: { customerId: 77, plateNo: '45', region: '湘南', plateClass: '131', kana: 'ら' } };
  const mark = { customerId: 77, plateNo: '45', plateRegion: '湘南', plateClass: '131', plateKana: 'ら' };

  it('🔴 受付を開いたまま履歴の車を押すと、変わった格と一緒に印を送る。手で直すと印を積まない', async () => {
    store().updateTabItem(tabId, 0, { productName: '架空の鉄', grossWeight: '10', unitPrice: '100' });
    mount();
    await handoff();
    await waitFor(() => expect(putWeighing).toHaveBeenCalledWith('new-session', 1));
    await act(async () => { store().updateTabFields(tabId, car); });
    await waitFor(() => expect(putPlate).toHaveBeenCalled());
    const sent = putPlate.mock.calls.at(-1)![1];
    expect(sent).toMatchObject({ plateRegion: '湘南', plateClass: '131', plateKana: 'ら' });
    expect(JSON.parse(sent.historyCar)).toEqual(mark);

    await act(async () => { store().updateTabFields(tabId, { pendingPlateRegion: '品川' }); });
    await waitFor(() => expect(putPlate.mock.calls.at(-1)![1]).toMatchObject({ plateRegion: '品川' }));
    expect(putPlate.mock.calls.at(-1)![1].historyCar).toBeUndefined();
  });

  describe('3 格が同じまま印だけ変わる（Codex の指摘・#1398）', () => {
    const { chosenHistoryCar, ...sameDetails } = car;
    async function typedThenSent() {
      store().updateTabItem(tabId, 0, { productName: '架空の鉄', grossWeight: '10', unitPrice: '100' });
      mount();
      await handoff();
      await waitFor(() => expect(putWeighing).toHaveBeenCalledWith('new-session', 1));
      await act(async () => { store().updateTabFields(tabId, sameDetails); });
      await waitFor(() => expect(putPlate).toHaveBeenCalled());
      expect(putPlate.mock.calls.at(-1)![1].historyCar).toBeUndefined();
      putPlate.mockClear();
    }

    it('🔴 手で入れた詳細と同じ履歴の車を押すと、印だけを送る', async () => {
      await typedThenSent();
      await act(async () => { store().updateTabFields(tabId, { chosenHistoryCar }); });
      await waitFor(() => expect(putPlate).toHaveBeenCalledTimes(1));
      expect(putPlate.mock.calls[0][1]).toEqual({ historyCar: JSON.stringify(mark) });
    });

    it('🔴 車号を直して印が外れると、3 格が同じでも消す送信を出す', async () => {
      await typedThenSent();
      await act(async () => { store().updateTabFields(tabId, { chosenHistoryCar }); });
      await waitFor(() => expect(putPlate).toHaveBeenCalledTimes(1));
      await act(async () => { store().updateTabFields(tabId, { plateNo: '46' }); });
      await waitFor(() => expect(putPlate).toHaveBeenCalledTimes(2));
      expect(putPlate.mock.calls[1][1]).toEqual({});
    });

    it('印に変わりがなければ送らない（関係ない更新で叩かない）', async () => {
      await typedThenSent();
      await act(async () => { store().updateTabFields(tabId, { remarks: '架空の備考' }); });
      await new Promise(r => setTimeout(r, 30));
      expect(putPlate).not.toHaveBeenCalled();
    });
  });

  it('🔴 履歴の車を押してから受付を出すと、受付の表示に印が載る', async () => {
    getCustomer.mockResolvedValue({ data: { id: 77, name: '架空 太郎', plateNo: '247' } });
    store().updateTabFields(tabId, { ...car, customerName: '架空 太郎' });
    mount();
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const created = JSON.parse(request.mock.calls.at(-1)![0].displayJson);
    expect(created.historyCar).toEqual(mark);
  });
});

describe('G3 計量中の品目数: 届かなくても開単は止めない', () => {
  it('🔴 送信が失敗しても例外を外へ漏らさず、次に件数が変わればまた送る', async () => {
    // 失敗した送信を誰かが受け止めたかを直接見る（jsdom では受け止め損ねた reject が試験の失敗として表に出ない・変異で実測）
    const failed = Promise.reject(new Error('down'));
    failed.catch(() => {});
    const handled = vi.spyOn(failed, 'catch');
    putWeighing.mockReset().mockReturnValueOnce(failed).mockResolvedValue(undefined);
    store().updateTabItem(tabId, 0, { productName: '架空の鉄' });
    mount();
    await handoff();
    await waitFor(() => expect(putWeighing).toHaveBeenCalledWith('new-session', 1));
    expect(handled, '失敗を受け止める').toHaveBeenCalled();
    await act(async () => { store().updateTabItem(tabId, 1, { productName: '架空の銅' }); });
    await waitFor(() => expect(putWeighing).toHaveBeenLastCalledWith('new-session', 2));
    expect(putWeighing).toHaveBeenCalledTimes(2);
  });
});

describe('保存収尾の接客範囲', () => {
  function readyToSave() {
    store().updateTabFields(tabId, { operatorName: '合成担当', customerInvoiceRegistration: '' });
    store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '10', unitPrice: '100' });
  }
  it.each(['reset', 'receipt', 'first-slip'])('1枚目の遅い保存拒否は%s後の新単をエラー・別人確認にしない', async change => {
    readyToSave();
    const first = pending<never>();
    if (change !== 'reset') {
      store().updateTabFields(tabId, { savedSlipId: 222, savedSlipNo: 100222, savedSlipVersion: 1 });
      slipUpdate.mockReturnValueOnce(first.promise);
    } else slipCreate.mockReturnValueOnce(first.promise);
    mount();
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(() => expect(change !== 'reset' ? slipUpdate : slipCreate).toHaveBeenCalledTimes(1));
    if (change === 'reset') act(() => store().resetTabToNew(tabId, '新しい担当'));
    else if (change === 'first-slip') act(() => store().updateTabFields(tabId, { savedSlipId: 888, savedSlipNo: 100888 }));
    else { await handoff(); await waitFor(() => expect(request).toHaveBeenCalledTimes(1)); }
    const next = structuredClone(store().getTab(tabId)!);
    const error = change !== 'reset' ? Object.assign(new Error('synthetic identity mismatch'), {
      response: { status: 409, data: { code: 'COUNTER_IDENTITY_MISMATCH', verifiedCustomerId: 88 } },
    }) : new Error('synthetic late rejection');
    await act(async () => { first.reject(error); await first.promise.catch(() => {}); });
    await waitFor(() => expect(store().getTab(tabId)?.saving).toBe(false));
    expect(store().getTab(tabId)?.errorMessage).toBe(next.errorMessage);
    expect(store().getTab(tabId)?.hasError).toBe(next.hasError);
    expect(store().getTab(tabId)?.customerId).toBe(next.customerId);
    expect(getCustomer).not.toHaveBeenCalledWith(88);
    expect(printPdf).not.toHaveBeenCalled();
  });
  it('草稿削除の待機中に別の正式単へ移ったら旧保存を成功扱いして新単のPDFを出さない', async () => {
    readyToSave();
    store().updateTabFields(tabId, { serverDraftId: 101, serverDraftVersion: 1 });
    const removed = pending<void>(); draftRemove.mockReturnValueOnce(removed.promise);
    mount();
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(() => expect(draftRemove).toHaveBeenCalledWith(101));
    expect(store().getTab(tabId)?.savedSlipId).toBe(222);
    act(() => store().updateTabFields(tabId, { savedSlipId: 888, savedSlipNo: 100888,
      serverDraftId: 202, serverDraftVersion: 1, isDirty: false }));
    await act(async () => { removed.resolve(); await removed.promise; });
    await waitFor(() => expect(store().getTab(tabId)?.saving).toBe(false));
    expect(store().getTab(tabId)?.savedSlipId).toBe(888);
    expect(store().getTab(tabId)?.serverDraftId).toBe(202);
    expect(draftRemove).toHaveBeenCalledTimes(1);
    expect(printPdf).not.toHaveBeenCalled();
  });
});

describe('続き伝票の接客範囲', () => {
  async function savingSecond() {
    store().updateTabFields(tabId, { operatorName: '合成担当', customerInvoiceRegistration: '' });
    for (let row = 0; row < 15; row++) {
      if (row >= store().getTab(tabId)!.items.length) store().addTabItemRow(tabId);
      store().updateTabItem(tabId, row, { productName: `合成品目${row}`, grossWeight: '1', unitPrice: '100' });
    }
    const second = pending<void>(); const response = slipCreate.getMockImplementation()!;
    slipCreate.mockImplementation(async payload => {
      const saved = await response(payload);
      const seq = payload.continuationOfSlipId ? (payload.clientRequestKey.endsWith('-2-0') ? 2 : 3) : 1;
      if (seq === 2) await second.promise;
      return { data: { ...saved.data, id: seq * 111 + 111, slipNo: 100220 + seq } };
    });
    mount();
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(() => expect(slipCreate).toHaveBeenCalledTimes(2));
    return second;
  }
  it.each(['reset', 'customer', 'receipt', 'first-slip', 'version', 'late-error'])('2枚目の遅い応答は%s後の新単へ戻さず3枚目も送らない', async change => {
    const second = await savingSecond();
    act(() => {
      if (change === 'reset') store().resetTabToNew(tabId, '新しい担当');
      else if (change === 'customer') store().updateTabFields(tabId, { customerId: 88, customerName: '別の会社', totalAmount: 123 });
      else if (change === 'first-slip') store().updateTabFields(tabId, { savedSlipId: 999, savedSlipNo: 100999 });
      else if (change === 'version') store().updateTabFields(tabId, { savedSlipVersion: 2 });
      else if (change === 'late-error') store().resetTabToNew(tabId, '新しい担当');
    });
    if (change === 'receipt') { await handoff(); await waitFor(() => expect(request).toHaveBeenCalledTimes(1)); }
    const next = structuredClone(store().getTab(tabId)!);
    await act(async () => {
      if (change === 'late-error') second.reject(new Error('synthetic late failure'));
      else second.resolve();
      await second.promise.catch(() => {});
    });
    await waitFor(() => expect(store().getTab(tabId)?.saving).toBe(false));
    expect(store().getTab(tabId)).toMatchObject({ customerId: next.customerId, customerName: next.customerName,
      totalAmount: next.totalAmount });
    expect(store().getTab(tabId)?.continuationSlips).toEqual(next.continuationSlips);
    expect(store().getTab(tabId)?.counterResetAt).toBe(next.counterResetAt);
    expect(store().getTab(tabId)?.errorMessage).toBe(next.errorMessage);
    expect(store().getTab(tabId)?.hasError).toBe(next.hasError);
    expect(slipCreate).toHaveBeenCalledTimes(2); expect(printPdf).not.toHaveBeenCalled();
  });
  it('同じ接客なら2枚目の完了後に3枚目を保存し束PDFへ進む', async () => {
    const second = await savingSecond();
    await act(async () => { second.resolve(); await second.promise; });
    await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
    expect(slipCreate).toHaveBeenCalledTimes(3);
    expect(store().getTab(tabId)?.continuationSlips?.map(s => s.slipId)).toEqual([333, 444]);
    expect(printPdf).toHaveBeenCalledWith(222, { reprint: false });
  });
});

describe('受付開始時の法人資料', () => {
  it('未保存の販売は入力画面と同じ本単位・既定税率を送り、保存済み単位はマスタで変えない', async () => {
    store().updateTabFields(tabId, { slipType: 'SALE', taxRate: undefined });
    store().updateTabItem(tabId, 0, { productName: '合成個数商品', grossWeight: '1', unitPrice: '550', priceTaxMode: 'INCL' });
    store().updateTabItem(tabId, 1, { productName: '合成保存商品', grossWeight: '2', unitPrice: '100' });
    store().updateTabFields(tabId, { savedItemIds: [99] });
    store().updateTabItem(tabId, 1, { itemId: 99, unit: '箱' });
    A_SESSION.current = { id: 'sale-unit-session', pcTabKey: tabId, customerId: 38, mode: 'SALE', status: 'IN_PROGRESS', step: 'DETAILS' };
    list.mockResolvedValue([A_SESSION.current]);
    mount([{ id: 1, name: '合成個数商品', unit: '本' }, { id: 2, name: '合成保存商品', unit: 'kg' }] as Parameters<typeof SlipForm>[0]['products']);
    fireEvent.click(await screen.findByTestId('push-details'));
    await waitFor(() => expect(pushDisplay).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(pushDisplay.mock.calls[0][1]);
    expect(sent.items.map((item: { netWeight: string }) => item.netWeight)).toEqual(['1.0本', '2.0箱']);
    expect(sent.taxRate).toBe(10);
    expect(JSON.parse(sent.detailsRev).i).toEqual(sent.items);
  });
  it('購入の遅れたpollは販売タブへ氏名や申告を書き戻さない', async () => {
    const old = { id: 'late-purchase', pcTabKey: tabId, mode: 'PURCHASE', customerId: 38,
      status: 'IN_PROGRESS', step: 'PROFILE', submittedJson: JSON.stringify({ declared: { name: '旧購入氏名', phone: '000-0000-0099' } }) };
    list.mockResolvedValue([old]); A_SESSION.current = { ...old, submittedJson: null };
    mount(); await waitFor(() => expect(stripCallbacks.read).not.toBeNull());
    act(() => store().updateTabFields(tabId, { slipType: 'SALE', customerName: '' }));
    await act(async () => { stripCallbacks.read!(old as never); });
    expect(store().getTab(tabId)?.customerName).toBe('');
    expect(fillDeclared).not.toHaveBeenCalled(); expect(createContact).not.toHaveBeenCalled();
  });
  it('購入のcollectで顧客取得が遅れても販売へ切替後は資料を採用しない', async () => {
    const old = { id: 'late-collect', pcTabKey: tabId, mode: 'PURCHASE', customerId: 38,
      status: 'IN_PROGRESS', step: 'PROFILE', submittedJson: JSON.stringify({ declared: { name: '旧購入氏名', phone: '000-0000-0099' } }) };
    list.mockResolvedValue([old]); A_SESSION.current = { ...old, submittedJson: null };
    mount(); await waitFor(() => expect(stripCallbacks.collected).not.toBeNull());
    const delayed = pending<{ data: typeof company }>(); getCustomer.mockReturnValue(delayed.promise);
    const collected = { ...old, status: 'COMPLETED', collectedAt: 'now' };
    await act(async () => { stripCallbacks.collected!(collected as never); });
    act(() => store().updateTabFields(tabId, { slipType: 'SALE', customerName: '販売のお客様' }));
    await act(async () => { delayed.resolve({ data: company }); });
    expect(store().getTab(tabId)?.customerName).toBe('販売のお客様');
    expect(fillDeclared).not.toHaveBeenCalled(); expect(createContact).not.toHaveBeenCalled();
    expect(attach).not.toHaveBeenCalled();
  });

  it('REVIEW: failed initial reception metadata is not proof that a tab has no held reception', async () => {
    list.mockRejectedValue(new Error('synthetic-offline'));
    useCounterDeviceStore.setState({ state: { readiness: 'READY', live: { pcTabKey: 'other-tab' } } });
    mount(); await waitFor(() => expect(list).toHaveBeenCalled()); await act(async () => {});
    act(() => store().closeTab(tabId)); expect(store().getTab(tabId)).toBeTruthy();
  });
  it('受付状態が不明なら再読取出口を示し、既存VIEWERも同じtabの空を確認して閉じられる', async () => {
    useAuthStore.setState({role:'VIEWER'}); list.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
    mount(); const retry = await screen.findByRole('button', {name:'受付状態を再確認'});
    expect(screen.getByRole('alert').textContent).toContain('タブは閉じません');
    act(() => store().closeTab(tabId)); expect(store().getTab(tabId)).toBeTruthy();
    fireEvent.click(retry); await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('button',{name:'受付状態を再確認'})).toBeNull());
    act(() => store().closeTab(tabId)); expect(store().getTab(tabId)).toBeUndefined();
  });
  it('復元一覧が未応答の間はtabを閉じず、空の結果を確認した通常tabは閉じられる', async () => {
    const read = pending<[]>(); list.mockReturnValue(read.promise); mount();
    act(() => store().closeTab(tabId)); expect(store().getTab(tabId)).toBeTruthy();
    await act(async () => read.resolve([]));
    act(() => store().closeTab(tabId)); expect(store().getTab(tabId)).toBeUndefined();
  });
  it('新しい受付への切替直後に旧受付の応答が届いても、旧資料を復活させない', async () => {
    mount(); await waitFor(() => expect(list).toHaveBeenCalled());
    act(() => announceCounterRestart({ tabId, sessionId: 'fresh-restart', oldSessionId: 'late-old',
      deviceId: 'test-ipad', who: '今回', managementOnly: false }));
    expect(isCounterSessionDiscarded(tabId, 'late-old')).toBe(true);
    const before = store().getTab(tabId);
    act(() => stripCallbacks.read?.({ id: 'late-old', status: 'IN_PROGRESS', step: 'SIGNATURE',
      declared: { name: '旧客', nameConfirmed: true }, plateNo: '9999' } as never));
    expect(store().getTab(tabId)).toBe(before);
  });
  it('保存して結び付いた同じ伝票は、live一覧が空の再読込でも確認表示だけを戻す', async () => {
    store().updateTabItem(tabId, 0, { productName: '架空の鉄', grossWeight: '10', unitPrice: '100' });
    store().updateTabFields(tabId, { savedSlipId: 222, slipStatus: 'SAVED' });
    const tab = store().getTab(tabId)!;
    const rev = counterDetailsSnapshot(tab, { segments: [], segmentAmounts: [] }).detailsRev;
    receipt.mockResolvedValue({ id: 'receipt-222', slipId: 222, status: 'COMPLETED',
      detailsConfirmedAt: '2026-09-28T01:00:01', details: { rev, total: tab.totalAmount, confirmedRev: rev, confirmedTotal: tab.totalAmount } });
    mount();
    expect((await screen.findByTestId('saved-details-receipt')).getAttribute('data-emphasis')).toBe('confirmed');
    expect(receipt).toHaveBeenCalledWith(222);
    expect(screen.queryByTestId('push-details')).toBeNull();
    expect(attach).not.toHaveBeenCalled();
    await act(async () => { store().updateTabItem(tabId, 0, { unitPrice: '200', amount: '2000' }); });
    expect(screen.getByTestId('saved-details-receipt').getAttribute('data-emphasis')).toBe('changed');
  });

  it.each(['wrong-slip', 'verbal-only', 'old-revision', 'wrong-total'])('保存済み回执の不一致は確認済み表示に使わない: %s', async (kind) => {
    store().updateTabItem(tabId, 0, { productName: '架空の鉄', grossWeight: '10', unitPrice: '100' });
    store().updateTabFields(tabId, { savedSlipId: 222, slipStatus: 'SAVED' });
    const tab = store().getTab(tabId)!;
    const rev = counterDetailsSnapshot(tab, { segments: [], segmentAmounts: [] }).detailsRev;
    receipt.mockResolvedValue({ id: 'receipt-222', slipId: kind === 'wrong-slip' ? 333 : 222, status: 'COMPLETED',
      detailsConfirmedAt: kind === 'verbal-only' ? undefined : '2026-09-28T01:00:01',
      details: { rev, total: tab.totalAmount, confirmedRev: kind === 'old-revision' ? 'old' : rev,
        confirmedTotal: kind === 'wrong-total' ? 9999 : tab.totalAmount } });
    mount();
    await waitFor(() => expect(receipt).toHaveBeenCalledWith(222));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('saved-details-receipt')).toBeNull();
  });

  it('別伝票へ移った後に旧伝票の確認回执が遅れても表示しない', async () => {
    const old = pending<unknown>();
    receipt.mockImplementation((id: number) => id === 222 ? old.promise : Promise.resolve(null));
    store().updateTabFields(tabId, { savedSlipId: 222 });
    mount();
    await waitFor(() => expect(receipt).toHaveBeenCalledWith(222));
    await act(async () => { store().updateTabFields(tabId, { savedSlipId: 333 }); });
    await waitFor(() => expect(receipt).toHaveBeenCalledWith(333));
    await act(async () => { old.resolve({ id: 'old', slipId: 222, status: 'COMPLETED',
      detailsConfirmedAt: '2026-09-28T01:00:01', details: { rev: 'old', total: 1000, confirmedRev: 'old', confirmedTotal: 1000 } }); });
    expect(screen.queryByTestId('saved-details-receipt')).toBeNull();
  });


  it('実際の開単画面も送信後の顧客確認を読み取り、編集時は確認済みを外す', async () => {
    store().updateTabItem(tabId, 0, { productName: '架空の鉄', grossWeight: '10', unitPrice: '100' });
    A_SESSION.current = { id: 'feedback-session', pcTabKey: tabId, customerId: 38,
      status: 'IN_PROGRESS', step: 'DETAILS', plateNo: '0038', collectedAt: '2026-09-28T01:00:00' };
    list.mockResolvedValue([A_SESSION.current]);
    mount();
    const send = await screen.findByTestId('push-details');
    fireEvent.click(send);
    await waitFor(() => expect(pushDisplay).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(pushDisplay.mock.calls[0][1]);
    A_SESSION.current = { ...A_SESSION.current, status: 'COMPLETED', step: 'DONE',
      detailsConfirmedAt: '2026-09-28T01:00:01',
      details: { rev: sent.detailsRev, total: sent.detailsTotalYen,
        confirmedRev: sent.detailsRev, confirmedTotal: sent.detailsTotalYen } };
    // 受付条の実際の1.5秒読取を通し、親から明細ボタンへの接続も確かめる。
    await waitFor(() => expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('confirmed'), { timeout: 4000 });
    await act(async () => { store().updateTabItem(tabId, 0, { unitPrice: '200', amount: '2000' }); });
    expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('changed');
  });
  it('分類取得を待って正しい会社情報を送り、PCの担当者選択は要求しない', async () => {
    const status = pending<{ data: { customerKind: string; copied: boolean } }>();
    getStatus.mockReturnValue(status.promise);
    mount(); await handoff();
    expect(request).not.toHaveBeenCalled();
    await act(async () => { status.resolve({ data: { customerKind: 'CORPORATE', copied: false } }); });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson).partyKind).toBe('CORPORATE');
    expect(JSON.parse(request.mock.calls[0][0].displayJson).contact).toBeUndefined();
    expect(screen.queryByRole('button', { name: '新しい担当者で受付' })).toBeNull();
  });
  it('主档の取得が遅くても、会社名と主档の会社電話を送る（住所は iPad へ出さない・09-25／09-27 裁定・10-06 に電話を戻した）', async () => {
    getCustomer.mockImplementation(() => new Promise(() => {}));
    mount();
    await waitFor(() => expect(getStatus).toHaveBeenCalled());
    await act(async () => {});
    getCustomer.mockResolvedValue({ data: company });
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(request.mock.calls[0][0].displayJson);
    expect(sent.company).toEqual({ name: company.name, phone: company.phone });
    expect(request.mock.calls[0][0].displayJson).not.toContain(company.address);
  });
  it('🔴 明細を送るときも会社電話を積み直す（片方の送り手だけ落とすと、明細を送った瞬間に iPad の会社電話が消える）', async () => {
    A_SESSION.current = { id: 'company-phone-push', pcTabKey: tabId, customerId: 38, mode: 'PURCHASE', status: 'IN_PROGRESS', step: 'DETAILS' };
    list.mockResolvedValue([A_SESSION.current]);
    store().updateTabItem(tabId, 0, { productName: '架空の鉄', grossWeight: '10', unitPrice: '100' });
    mount();
    fireEvent.click(await screen.findByTestId('push-details'));
    await waitFor(() => expect(pushDisplay).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(pushDisplay.mock.calls[0][1]);
    expect(sent.partyKind).toBe('CORPORATE');
    expect(sent.company).toEqual({ name: company.name, phone: company.phone });
    expect(pushDisplay.mock.calls[0][1]).not.toContain(company.address);
  });
  it('取得失敗を個人扱いにせず、再操作できる', async () => {
    getStatus.mockRejectedValue(new Error('offline'));
    mount(); await act(async () => {}); await handoff();
    await act(async () => {});
    expect(request).not.toHaveBeenCalled();
    getStatus.mockResolvedValue({ data: { customerKind: 'CORPORATE', copied: false } });
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  });
  it('会社資料を取得中に新規へ移ったら前の会社を送らない', async () => {
    const data = pending<{ data: typeof company }>();
    getCustomer.mockReturnValue(data.promise);
    mount(); await act(async () => {}); await handoff();
    const pick = screen.queryByRole('button', { name: '新しい担当者で受付' });
    if (pick) fireEvent.click(pick);
    act(() => { store().resetTabToNew(tabId, '担当'); });
    await act(async () => { data.resolve({ data: company }); });
    expect(request).not.toHaveBeenCalled();
  });
  it('受付 POST の間に新規へ移っても、作成済み受付の操作条を失わない', async () => {
    const sent = pending<string>();
    request.mockImplementationOnce(() => sent.promise);
    getStatus.mockResolvedValue({ data: { customerKind: 'INDIVIDUAL', copied: false } });
    mount(); await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    act(() => { store().resetTabToNew(tabId, '担当'); });
    await act(async () => { sent.resolve('new-session'); });
    expect(document.querySelector('[data-counter-strip-tab]')).not.toBeNull();
    expect(store().getTab(tabId)?.customerId).toBeUndefined();
    act(() => { store().resetTabToNew(tabId, '担当'); });
    expect(document.querySelector('[data-counter-strip-tab]')).not.toBeNull();
    const old = { id: 'new-session', pcTabKey: tabId, customerId: 38, status: 'COMPLETED', signedAt: '2026-09-28T10:00:00',
      submittedJson: JSON.stringify({ declared: { name: '前のお客様', phone: '000-0000-0038' } }) };
    await act(async () => { stripCallbacks.read!(old as never); stripCallbacks.collected!(old as never); });
    expect(store().getTab(tabId)?.customerName).toBe('');
    expect(attach).not.toHaveBeenCalled();
    expect(fillDeclared).not.toHaveBeenCalled();
    // 再読込しても管理条は戻るが、旧客の資料を新しい伝票へは戻さない。
    cleanup(); list.mockResolvedValue([old]); A_SESSION.current = old;
    mount();
    // 区に文字枠は無い: 管理条の説明は主釦（受付を見る）から開く
    fireEvent.click(await screen.findByTestId('counter-strip-details-open', undefined, { timeout: 4000 }));
    expect((await screen.findAllByText(/切替前のお客様の受付です/)).length).toBeGreaterThan(0);
    expect(document.querySelector('[data-testid="counter-strip-collect"]')).toBeNull();
    await act(async () => {
      store().updateTabFields(tabId, { customerId: 88, customerName: '新しいお客様', savedSlipId: 888 });
    });
    const event = { slipId: 888, handled: false };
    await act(async () => { window.dispatchEvent(new CustomEvent('counter-push-details', { detail: event })); });
    expect(event.handled).toBe(true);
    expect(pushDisplay).not.toHaveBeenCalled();
    expect(store().getTab(tabId)?.customerName).toBe('新しいお客様');
  });

});

describe('開単の「個人｜法人｜その他」（大王 2026-10-14・裁定 Q1）', () => {
  const newCustomer = (customerName: string) => store().updateTabFields(tabId, { customerId: undefined, customerName, plateNo: '0381' });
  it('🔴 新しいお客様で法人を選び客户名が空 → OCR へ渡せない（赤）。個人へ戻せば名前が空でも渡せる', async () => {
    newCustomer('');
    mount();
    expect(screen.getByTestId('customer-kind-INDIVIDUAL').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('customer-kind-CORPORATE'));
    await waitFor(() => expect(screen.getByTestId('counter-handoff').getAttribute('data-ready')).toBe('false'));
    expect(screen.getByTestId('customer-kind-hint').getAttribute('data-hint')).toBe('corporateNeedsName');
    expect((screen.getByTestId('counter-handoff') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('customer-kind-INDIVIDUAL'));
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson).partyKind).toBeUndefined();
  });
  it('新しいお客様で名前に法人格 → 後端の判定で法人が既定になり、法人として会社名を送る', async () => {
    newCustomer('リバー株式会社');
    mount();
    await waitFor(() => expect(screen.getByTestId('customer-kind-CORPORATE').getAttribute('aria-checked')).toBe('true'));
    expect(guessCategory).toHaveBeenCalledWith('リバー株式会社');
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(request.mock.calls[0][0].displayJson);
    expect(sent.partyKind).toBe('CORPORATE');
    expect(sent.company).toEqual({ name: 'リバー株式会社' });
  });
  it('法人を選んだが名前に法人格が無い → 黄色の注意だけで渡せる', async () => {
    newCustomer('鈴木商店');
    mount();
    fireEvent.click(screen.getByTestId('customer-kind-CORPORATE'));
    await waitFor(() => expect(screen.getByTestId('customer-kind-hint').getAttribute('data-hint')).toBe('corporateNoMark'));
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson).partyKind).toBe('CORPORATE');
  });
  it('🔴 会社らしい名前の新しいお客様「山田商事」→ 黄色の釦「法人ですか？」1 つ（10-18 夜に注意の字と釦を合成）。押せば法人になり「法人格の表記なし」へ替わる（大王 2026-10-18）', async () => {
    newCustomer('山田商事');
    mount();
    await waitFor(() => expect(screen.getByTestId('customer-kind-make-corporate').textContent).toBe('法人ですか？'));
    expect(screen.queryByTestId('customer-kind-hint')).toBeNull();
    expect(screen.getByTestId('customer-kind-INDIVIDUAL').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('customer-kind-make-corporate'));
    await waitFor(() => expect(screen.getByTestId('customer-kind-CORPORATE').getAttribute('aria-checked')).toBe('true'));
    expect(screen.getByTestId('customer-kind-hint').getAttribute('data-hint')).toBe('corporateNoMark');
    expect(screen.queryByTestId('customer-kind-make-corporate')).toBeNull();
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson).partyKind).toBe('CORPORATE');
  });
  it('🔴 「法人ですか？」を無視して「OCR へ渡す」→ 今までどおり個人で渡る（止めない・段を足さない）', async () => {
    newCustomer('山田商事');
    mount();
    await waitFor(() => expect(screen.getByTestId('customer-kind-make-corporate').textContent).toBe('法人ですか？'));
    expect(screen.queryByTestId('customer-kind-hint')).toBeNull();
    expect(screen.getByTestId('counter-handoff').getAttribute('data-ready')).not.toBe('false');
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson).partyKind).toBeUndefined();
  });
  it('🔴 「法人ですか？」が出ている間に、既に点いている「個人」をもう一度押す → 個人と決めたので釦は消え、個人のまま渡る（T 実測 10-18）', async () => {
    newCustomer('山田商事');
    mount();
    await waitFor(() => expect(screen.getByTestId('customer-kind-make-corporate')).toBeTruthy());
    fireEvent.click(screen.getByTestId('customer-kind-INDIVIDUAL'));
    await waitFor(() => expect(screen.queryByTestId('customer-kind-make-corporate')).toBeNull());
    expect(screen.getByTestId('customer-kind-INDIVIDUAL').getAttribute('aria-checked')).toBe('true');
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson).partyKind).toBeUndefined();
  });
  it('個人の名前「山田 太郎」の新しいお客様には「法人ですか？」を出さない', async () => {
    newCustomer('山田 太郎');
    mount();
    await waitFor(() => expect(guessCategory).toHaveBeenCalledWith('山田 太郎'));
    await new Promise(r => setTimeout(r, 50));
    expect(screen.queryByTestId('customer-kind-hint')).toBeNull();
    expect(screen.queryByTestId('customer-kind-make-corporate')).toBeNull();
  });
  it('名前の判定が落ちても止めない（個人のまま渡す）', async () => {
    guessCategory.mockRejectedValue(new Error('offline'));
    newCustomer('リバー株式会社');
    mount();
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson).partyKind).toBeUndefined();
  });
  it('受付が OCR を押さえている間は区分を変えられない。取消・収下で手を離したら戻る（D 2026-10-14 P2）', async () => {
    A_SESSION.current = { id: 'kind-lock-session', pcTabKey: tabId, customerId: 38, status: 'IN_PROGRESS', step: 'DETAILS', plateNo: '0038' };
    list.mockResolvedValue([A_SESSION.current]);
    mount();
    // 負荷時は SlipForm の初回描画だけで既定の 1000ms を越える（1.0 の全量で 1 回赤・#911 と同じ形）
    await screen.findByTestId('push-details', undefined, { timeout: 8000 });
    await waitFor(() => expect(stripCallbacks.read).not.toBeNull(), { timeout: 8000 });
    await act(async () => { stripCallbacks.read!(A_SESSION.current as never); });
    for (const kind of ['INDIVIDUAL', 'CORPORATE', 'SOLE_PROPRIETOR'])
      expect((screen.getByTestId(`customer-kind-${kind}`) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { stripCallbacks.read!({ ...A_SESSION.current, status: 'CANCELLED' } as never); });
    await waitFor(() => expect((screen.getByTestId('customer-kind-CORPORATE') as HTMLButtonElement).disabled).toBe(false), { timeout: 8000 });
  });
  it('🔴 署名後に自動収下されても、客が OCR で明細を確認している間は「OCR へ渡す」を押させない（大王 2026-10-15）', async () => {
    A_SESSION.current = { id: 'on-device-session', pcTabKey: tabId, customerId: 38, status: 'IN_PROGRESS', step: 'DETAILS', plateNo: '0038',
      signedAt: '2026-10-15T10:00:00', collectedAt: '2026-10-15T10:00:01' };
    list.mockResolvedValue([A_SESSION.current]);
    mount();
    await waitFor(() => expect(stripCallbacks.read).not.toBeNull());
    await act(async () => { stripCallbacks.read!(A_SESSION.current as never); });
    const button = () => screen.getByTestId('counter-handoff') as HTMLButtonElement;
    await waitFor(() => expect(button().disabled).toBe(true));
    expect(button().textContent).toContain('OCR に表示中');
    // 陽性対照: 客が送信を終えたら（COMPLETED・収下済み）従来どおり押せる
    await act(async () => { stripCallbacks.read!({ ...A_SESSION.current, status: 'COMPLETED', step: 'DONE' } as never); });
    await waitFor(() => expect(button().disabled).toBe(false));
    // 見える字は道だけに短くなった（349 卡答 A）。何の釦かは読み上げの名前「OCR へ渡す…」が持つ
    expect(screen.getByRole('button', { name: /OCR へ渡す/ })).toBe(button());
    expect(request).not.toHaveBeenCalled();
  });
  it('作廃（隔離）した受付の読みでも「OCR に表示中」は最新に追いつく —— 押さえたまま固まらない（#856 A P3）', async () => {
    A_SESSION.current = { id: 'discarded-on-device', pcTabKey: tabId, customerId: 38, status: 'IN_PROGRESS', step: 'DETAILS', plateNo: '0038',
      signedAt: '2026-10-15T10:00:00', collectedAt: '2026-10-15T10:00:01' };
    list.mockResolvedValue([A_SESSION.current]);
    mount();
    await waitFor(() => expect(stripCallbacks.read).not.toBeNull());
    await act(async () => { stripCallbacks.read!(A_SESSION.current as never); });
    const button = () => screen.getByTestId('counter-handoff') as HTMLButtonElement;
    await waitFor(() => expect(button().textContent).toContain('OCR に表示中'));
    // 受付を隔離した後に届く読みは「早期 return」の道を通る。そこでも onDevice を更新しないと永久に押せない
    quarantineCounterDispatch(tabId, 'discarded-on-device');
    await act(async () => { stripCallbacks.read!({ ...A_SESSION.current, status: 'COMPLETED', step: 'DONE' } as never); });
    await waitFor(() => expect(button().textContent).not.toContain('OCR に表示中'));
  });
  it('老客（主档は法人）でも手で個人を選べば個人として送る', async () => {
    mount();
    await waitFor(() => expect(screen.getByTestId('customer-kind-CORPORATE').getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(screen.getByTestId('customer-kind-INDIVIDUAL'));
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(request.mock.calls[0][0].displayJson);
    expect(sent.partyKind).toBeUndefined();
    expect(sent.company).toBeUndefined();
  });
  it('🔴 受付中に客户名を消した法人の新客は、明細を送る前にも止める（ボタンを通らない送り口の門）', async () => {
    store().updateTabItem(tabId, 0, { productName: '架空の鉄', grossWeight: '10', unitPrice: '100' });
    store().updateTabFields(tabId, { customerId: undefined, customerName: '', plateNo: '0381',
      customerKindChoice: { kind: 'CORPORATE', customerId: null, resetAt: store().getTab(tabId)?.counterResetAt } });
    A_SESSION.current = { id: 'kind-gate-session', pcTabKey: tabId, status: 'IN_PROGRESS', step: 'DETAILS', plateNo: '0381' };
    list.mockResolvedValue([A_SESSION.current]);
    mount();
    fireEvent.click(await screen.findByTestId('push-details'));
    await waitFor(() => expect(vi.mocked(toast.error).mock.calls.length + toastError.mock.calls.length).toBeGreaterThan(0));
    expect(pushDisplay).not.toHaveBeenCalled();
  });
  it('名前の判定を問い合わせるのは新しいお客様の仕入だけ（老客・販売では要求を飛ばさない）', async () => {
    mount();
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(guessCategory).not.toHaveBeenCalled();
    cleanup();
    store().updateTabFields(tabId, { customerId: undefined, customerName: 'リバー株式会社', slipType: 'SALE' });
    mount();
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(guessCategory).not.toHaveBeenCalled();
  });
  it('保存は手で選んだ区分だけを送る（選んでいなければ送らない —— 後端が档案・推定で決める）', async () => {
    store().updateTabFields(tabId, { operatorName: '合成担当', customerInvoiceRegistration: '' });
    store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '10', unitPrice: '100' });
    mount();
    await waitFor(() => expect(screen.getByTestId('customer-kind-CORPORATE').getAttribute('aria-checked')).toBe('true'));
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(slipCreate).toHaveBeenCalledTimes(1));
    expect(slipCreate.mock.calls[0][0].customerKind).toBeUndefined();
    fireEvent.click(screen.getByTestId('customer-kind-SOLE_PROPRIETOR'));
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(slipCreate.mock.calls.length + slipUpdate.mock.calls.length).toBeGreaterThan(1));
    const last = slipUpdate.mock.calls.at(-1)?.[1] ?? slipCreate.mock.calls.at(-1)?.[0];
    expect(last.customerKind).toBe('SOLE_PROPRIETOR');
  });
});

describe('受付の確認後、一度の印刷で保存と署名を待つ', () => {
  async function ready() {
    store().updateTabFields(tabId,{customerId:undefined,customerName:'修正 全名',operatorName:'合成担当',plateNo:'1234'});
    store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
    getCustomer.mockResolvedValue({data:{id:9,name:'旧氏名',customerKind:'INDIVIDUAL',address:'合成住所',phone:'0000000000'}});
    getStatus.mockResolvedValue({data:{customerKind:'INDIVIDUAL',copied:true}});
    A_SESSION.current={id:'print-visit',pcTabKey:tabId,plateNo:'1234',status:'IN_PROGRESS',step:'PROFILE'};
    list.mockResolvedValue([A_SESSION.current]);
    mount();
    await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
    await act(async()=>{stripCallbacks.read!(A_SESSION.current as never);});
    A_SESSION.current={...A_SESSION.current,status:'COMPLETED',step:'DONE',customerId:9,intakeId:55,
      profileConfirmedAt:'2026-09-30T09:59:00',signedAt:'2026-09-30T09:59:01',
      identityResolution:JSON.stringify({outcome:'ONE',customerId:9}),
      submittedJson:JSON.stringify({declared:{party:'INDIVIDUAL',name:'修正 全名',phone:'0000000000'}})};
  }
  it('自動收下は通信失敗を知らせ、10秒後にだけ再試行して回復する', async () => {
    await ready();
    act(() => store().updateTabFields(tabId, { customerId: 9 }));
    let now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now);
    collect.mockRejectedValueOnce(new Error('synthetic transient collection failure'));
    act(() => { stripCallbacks.read!(A_SESSION.current as never); });
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    act(() => { stripCallbacks.read!(A_SESSION.current as never); stripCallbacks.read!(A_SESSION.current as never); });
    await act(async () => {});
    expect(collect).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    now += 10001;
    act(() => { stripCallbacks.read!(A_SESSION.current as never); stripCallbacks.read!(A_SESSION.current as never); });
    await waitFor(() => expect(collect).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(A_SESSION.current.collectedAt).toBeTruthy());
    expect(printPdf).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
    expect(collect).toHaveBeenCalledTimes(2);
  });
  it('署名後に客が氏名を直して署名し直した便: 前の署名の氏名のままの伝票名を新しい氏名へ換えて保存する（A 審査 条件⑤）', async()=>{
    await ready();
    act(()=>store().updateTabFields(tabId,{customerId:9,customerName:'合成 太郎'}));
    // 氏名が変わると後端は認人の結果を空にする（customer_id はそのまま）。前に署名した氏名は印に残る
    A_SESSION.current={...A_SESSION.current,identityResolution:undefined,
      // 本番の PC 受付行の形（display は来ない・派生欄だけ）。display に入れた替え玉で緑だった（2026-10-15）
      displayJson:undefined,signatureRevision:{previousName:'合成 太郎',voidedAt:'2026-10-14T23:30:00'},
      submittedJson:JSON.stringify({declared:{party:'INDIVIDUAL',name:'合成 次郎',phone:'0000000000'}})};
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(()=>expect(slipCreate).toHaveBeenCalledTimes(1));
    expect(slipCreate.mock.calls[0][0]).toMatchObject({customerId:9,customerName:'合成 次郎',counterSessionId:'print-visit'});
  });
  it('車号だけの訪問を同じ受付の客へ結び、修正氏名で保存し、掛接成功後だけPDFへ進む', async()=>{
    await ready();
    const linked=pending<{attempted:boolean,handedOver:boolean}>();
    attach.mockReturnValueOnce(linked.promise);
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(()=>expect(slipCreate).toHaveBeenCalledTimes(1));
    expect(slipCreate.mock.calls[0][0]).toMatchObject({customerId:9,customerName:'修正 全名',plateNo:'1234',counterSessionId:'print-visit'});
    await waitFor(()=>expect(attach).toHaveBeenCalled());
    expect(printPdf).not.toHaveBeenCalled();
    await act(async()=>linked.resolve({attempted:true,handedOver:true}));
    await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
    expect(collect).toHaveBeenCalledTimes(1);
    expect(store().getTab(tabId)?.customerName).toBe('修正 全名');
  });
  it('同時の Ctrl+S と印刷は同じ保存を一度だけ待つ', async () => {
    await ready();
    const created = pending<{ data: Record<string, unknown> }>();
    const realResponse = slipCreate.getMockImplementation()!;
    slipCreate.mockImplementationOnce(async payload => { const response = await realResponse(payload); return created.promise.then(() => response); });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(() => expect(slipCreate).toHaveBeenCalledTimes(1));
    expect(printPdf).not.toHaveBeenCalled();
    await act(async () => created.resolve({ data: {} }));
    await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
    expect(slipCreate).toHaveBeenCalledTimes(1); expect(collect).toHaveBeenCalledTimes(1);
  });
  it('同じ既存老客を選択済みでも、今回確定した全名で保存する', async () => {
    await ready();
    act(() => store().updateTabFields(tabId, { customerId: 9, customerName: '旧氏名' }));
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
    expect(slipCreate.mock.calls[0][0]).toMatchObject({ customerId: 9, customerName: '修正 全名' });
    expect(store().getTab(tabId)?.customerName).toBe('修正 全名');
  });
  it('確認記録が409なら印刷を止め、明示した差替えだけ第四引数を許可する', async () => {
    await ready();
    attach.mockImplementation(async (_session, _slip, _contact, replace) => { if (!replace) throw { response: { status: 409, data: { code: 'COUNTER_VISIT_VERIFICATION_REPLACEMENT_REQUIRED' } } }; return { attempted: true, handedOver: true }; });
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    const confirm = await screen.findByRole('button', { name: '記録を残して差替え' });
    expect(attach).toHaveBeenCalledWith('print-visit', 222, null);
    expect(attach.mock.calls.every(call => call[3] !== true)).toBe(true);
    expect(printPdf).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(attach).toHaveBeenLastCalledWith('print-visit', 222, null, true));
    await waitFor(() => expect(screen.queryByRole('button', { name: '記録を残して差替え' })).toBeNull());
    expect(printPdf).not.toHaveBeenCalled();
  });
  it.each(['customer', 'receipt'])('差替え確認中に%sが替わったら旧記録を差替えない', async kind => {
    await ready();
    attach.mockImplementation(async (_session, _slip, _contact, replace) => { if (!replace) throw { response: { status: 409, data: { code: 'COUNTER_VISIT_VERIFICATION_REPLACEMENT_REQUIRED' } } }; return { attempted: true, handedOver: true }; });
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    const confirm = await screen.findByRole('button', { name: '記録を残して差替え' });
    if (kind === 'customer') act(() => store().updateTabFields(tabId, { customerId: 88, customerName: '次の客' }));
    else {
      await act(async () => { stripCallbacks.read!(A_SESSION.current as never); });
      await handoff();
      await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
      A_SESSION.current = { id: 'new-session', pcTabKey: tabId, customerId: 9, status: 'IN_PROGRESS', step: 'PROFILE' };
      await act(async () => { stripCallbacks.read!(A_SESSION.current as never); });
    }
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole('button', { name: '記録を残して差替え' })).toBeNull());
    expect(attach.mock.calls.every(call => call[3] !== true)).toBe(true);
    expect(printPdf).not.toHaveBeenCalled();
  });
  it('掛接に失敗すると保存済み伝票は残すが署名なしPDFは印刷しない', async()=>{
    await ready(); attach.mockRejectedValue(new Error('synthetic link failure'));
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(()=>expect(attach).toHaveBeenCalled());
    await act(async()=>{});
    expect(store().getTab(tabId)?.savedSlipId).toBe(222);
    expect(printPdf).not.toHaveBeenCalled();
    attach.mockResolvedValue({attempted:true,handedOver:true});
  });
  describe('🔴 受付の返事を待つ間に操作員が受付を取り消した（2026-11-25 本番 104037）', () => {
    async function waitingForReception() {
      await ready();
      const slow = pending<Record<string, unknown>>();
      readSession.mockImplementationOnce(() => slow.promise);
      const before = readSession.mock.calls.length;
      fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
      await waitFor(() => expect(readSession.mock.calls.length).toBeGreaterThan(before));
      return slow;
    }
    it.each(['取消の返事もまだ', '取消が通った'])('%s: 返事が戻っても伝票・顧客を作らず、刷らず、一言知らせる', async state => {
      const slow = await waitingForReception();
      await act(async () => {
        stripCallbacks.cancel!('print-visit', 'start');
        if (state === '取消が通った') { stripCallbacks.cancel!('print-visit', 'done'); stripCallbacks.dismiss!(); }
      });
      await act(async () => slow.resolve({ ...A_SESSION.current }));
      await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
        '受付を取り消したので、保存・印刷を止めました。入力はそのまま残っています', expect.anything()));
      expect(slipCreate).not.toHaveBeenCalled();
      expect(customerCreate).not.toHaveBeenCalled();
      expect(printPdf).not.toHaveBeenCalled();
      expect(store().getTab(tabId)?.items[0].productName).toBe('合成鉄');
      expect(store().getTab(tabId)?.saving).toBeFalsy();
    });
    it('取消が送れなかったら（受付は生きている）保存を続ける', async () => {
      const slow = await waitingForReception();
      await act(async () => {
        stripCallbacks.cancel!('print-visit', 'start');
        stripCallbacks.cancel!('print-visit', 'failed');
      });
      await act(async () => slow.resolve({ ...A_SESSION.current }));
      await waitFor(() => expect(slipCreate).toHaveBeenCalledTimes(1));
    });
    // A 審査・Codex（#1876）: 保存が届いた後に取り消すと、応答を捨てて 2 枚目を作っていた（104037 と同じ害を取消が起こす）
    it.each(['新規', '更新'])('%s の保存が届いた後に取り消しても、その保存は標签のもの（もう一度押しても 2 枚目を作らない）', async kind => {
      await ready();
      const slow = pending<void>(); const response = slipCreate.getMockImplementation()!;
      const late = async (payload: unknown) => { const r = await response(payload); await slow.promise; return r; };
      if (kind === '更新') {
        act(() => store().updateTabFields(tabId, { customerId: 9, savedSlipId: 222, savedSlipNo: 100222, savedSlipVersion: 1, slipStatus: 'SAVED', isDirty: true }));
        slipUpdate.mockImplementationOnce(async (_id, payload) => late(payload));
      } else slipCreate.mockImplementationOnce(late);
      const sent = kind === '更新' ? slipUpdate : slipCreate;
      fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
      await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
      await act(async () => {
        stripCallbacks.cancel!('print-visit', 'start'); stripCallbacks.cancel!('print-visit', 'done'); stripCallbacks.dismiss!();
      });
      await act(async () => slow.resolve());
      await waitFor(() => expect(store().getTab(tabId)?.saving).toBeFalsy());
      expect(store().getTab(tabId)).toMatchObject({ savedSlipId: 222, savedSlipNo: 100222 });
      expect(store().getTab(tabId)?.isDirty).toBeFalsy();
      // 取り消した受付の紙は自動では出さない（署名が結べない）。保存済みであることは言う
      expect(printPdf).not.toHaveBeenCalled();
      expect(toast.warning).toHaveBeenCalledWith('伝票 100222 は保存済みです。受付を取り消したので、印刷は止めました', expect.anything());
      await waitFor(() => expect(document.querySelector<HTMLButtonElement>('[data-tour="btn-execute"]')!.disabled).toBe(false));
      fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
      await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
      expect(slipCreate.mock.calls.length + slipUpdate.mock.calls.length).toBe(1);
    });
    it('収下した受付を取り消したら、覚えを放して印刷を止め続けない', async () => {
      await ready(); attach.mockRejectedValue(Object.assign(new Error('synthetic gone'), { response: { status: 404 } }));
      fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
      await waitFor(() => expect(attach).toHaveBeenCalled());
      await waitFor(() => expect(store().getTab(tabId)?.savedSlipId).toBe(222));
      await waitFor(() => expect(document.querySelector<HTMLButtonElement>('[data-tour="btn-execute"]')!.disabled).toBe(false));
      expect(printPdf).not.toHaveBeenCalled();
      await act(async () => {
        stripCallbacks.cancel!('print-visit', 'start'); stripCallbacks.cancel!('print-visit', 'done'); stripCallbacks.dismiss!();
      });
      fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
      await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
      expect(slipCreate).toHaveBeenCalledTimes(1);
    });
  });
});


describe('法人收下の再試行と遅延応答', () => {
  async function corporateVisit() {
    A_SESSION.current = { id: 'corporate-collected', pcTabKey: tabId, customerId: 38, plateNo: '0038',
      status: 'IN_PROGRESS', step: 'PROFILE' };
    list.mockResolvedValue([A_SESSION.current]); mount();
    await waitFor(() => expect(stripCallbacks.collected).not.toBeNull());
    A_SESSION.current = { ...A_SESSION.current, status: 'COMPLETED', step: 'DONE',
      collectedAt: '2026-09-30T10:00:00', signedAt: '2026-09-30T09:59:00',
      submittedJson: JSON.stringify({ declared: { party: 'CORPORATE', company: { name: company.name, address: '今回申告の会社住所', phone: '0000000038' }, contact: { id: 77, name: '合成運転手', phone: '0000000077' } } }) };
    return A_SESSION.current;
  }
  it('同社・同車の新受付Bへ切替後、印刷待ちの旧受付A応答は收下・掛接・PDFへ進めない', async () => {
    const session = await corporateVisit();
    act(() => { stripCallbacks.read!(session as never); });
    const slow = pending<Record<string, unknown>>(); readSession.mockReturnValueOnce(slow.promise);
    store().updateTabFields(tabId, { operatorName: '合成担当' });
    store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '10', unitPrice: '100' });
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(() => expect(readSession).toHaveBeenCalled());
    await handoff(); await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    A_SESSION.current = { id: 'new-session', pcTabKey: tabId, customerId: 38, plateNo: '0038', status: 'IN_PROGRESS', step: 'PROFILE' };
    act(() => { stripCallbacks.read!(A_SESSION.current as never); });
    await act(async () => { slow.resolve(session); await slow.promise; });
    expect(collect).not.toHaveBeenCalled(); expect(attach).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();
    // 古い strip callback 自体の遅延も新受付へ戻さない。
    act(() => { stripCallbacks.collected!(session as never); });
    await act(async () => {});
    expect(attach).not.toHaveBeenCalled();
  });
  it('重複收下は同じ保存済み担当者を使い新規作成しない', async () => {
    const session = await corporateVisit();
    const slow = pending<{ data: Record<string, unknown> }>(); updateContact.mockReturnValueOnce(slow.promise);
    act(() => { stripCallbacks.collected!(session as never); stripCallbacks.collected!(session as never); });
    await waitFor(() => expect(updateContact).toHaveBeenCalledTimes(1));
    await act(async () => { slow.resolve({ data: { id: 77, name: '合成運転手' } }); await slow.promise; });
    expect(createContact).not.toHaveBeenCalled(); expect(updateContact.mock.calls[0].slice(0, 2)).toEqual([38, 77]);
  });
  it('連絡先埋め戻しの遅い応答は切客後の住所を上書きしない', async () => {
    const session = await corporateVisit();
    const slow = pending<{ data: Record<string, unknown> }>(); fillDeclared.mockReturnValueOnce(slow.promise);
    act(() => { stripCallbacks.collected!(session as never); });
    await waitFor(() => expect(fillDeclared).toHaveBeenCalledTimes(1));
    act(() => store().updateTabFields(tabId, { customerId: 88, customerName: '次の会社', customerAddress: '次の会社住所' }));
    await act(async () => { slow.resolve({ data: { filled: ['address', 'phone'], kept: [], customer: { phone: '0000000038' } } }); await slow.promise; });
    expect(store().getTab(tabId)).toMatchObject({ customerId: 88, customerName: '次の会社', customerAddress: '次の会社住所' });
    expect(attach).not.toHaveBeenCalled();
  });
  it('同じ会社・同じタブの新受付にも遅い旧担当者を渡さない', async () => {
    const session = await corporateVisit();
    const slow = pending<{ data: Record<string, unknown> }>(); updateContact.mockReturnValueOnce(slow.promise);
    act(() => { stripCallbacks.collected!(session as never); stripCallbacks.read!(session as never); });
    await waitFor(() => expect(updateContact).toHaveBeenCalledTimes(1));
    const previous = store().getTab(tabId)!;
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    A_SESSION.current = { id: 'new-session', pcTabKey: tabId, customerId: 38, plateNo: '0038', status: 'IN_PROGRESS', step: 'PROFILE' };
    await act(async () => { stripCallbacks.read!(A_SESSION.current as never); });
    expect(store().getTab(tabId)).toMatchObject({ customerId: 38, plateNo: '0038' });
    expect(store().getTab(tabId)?.counterResetAt).toBe(previous.counterResetAt);
    await act(async () => { slow.resolve({ data: { id: 77, name: '旧担当者' } }); await slow.promise; });
    act(() => store().updateTabFields(tabId, { savedSlipId: 888 }));
    A_SESSION.current = { ...A_SESSION.current, status: 'COMPLETED', step: 'DONE', collectedAt: '2026-09-30T11:00:00', signedAt: '2026-09-30T10:59:00' };
    act(() => { stripCallbacks.collected!(A_SESSION.current as never); });
    await waitFor(() => expect(attach).toHaveBeenLastCalledWith('new-session', 888, null));
    expect(createContact).not.toHaveBeenCalled();
  });
  it('担当者更新の遅い応答は次の受付へ古い担当者IDを渡さない', async () => {
    const session = await corporateVisit();
    const slow = pending<{ data: Record<string, unknown> }>(); updateContact.mockReturnValueOnce(slow.promise);
    act(() => { stripCallbacks.collected!(session as never); });
    await waitFor(() => expect(updateContact).toHaveBeenCalledTimes(1));
    act(() => store().updateTabFields(tabId, { customerId: 88, customerName: '次の会社', customerAddress: '次の住所' }));
    await act(async () => { slow.resolve({ data: { id: 77, name: '旧担当者' } }); await slow.promise; });
    expect(store().getTab(tabId)).toMatchObject({ customerId: 88, customerName: '次の会社', customerAddress: '次の住所' });
    expect(attach).not.toHaveBeenCalled();
    getCustomer.mockResolvedValue({ data: { ...company, id: 88, name: '次の会社' } });
    request.mockResolvedValueOnce('next-collected');
    act(() => { stripCallbacks.read!(session as never); });
    await handoff(); await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    act(() => store().updateTabFields(tabId, { savedSlipId: 888 }));
    const next = { id: 'next-collected', pcTabKey: tabId, customerId: 88, status: 'COMPLETED', collectedAt: '2026-09-30T11:00:00', signedAt: '2026-09-30T10:59:00' };
    await act(async () => { stripCallbacks.collected!(next as never); });
    await waitFor(() => expect(attach).toHaveBeenLastCalledWith('next-collected', 888, null));
  });
});


describe('占用受付の復旧入口', () => {
  it('5687の原タブが無い409を4→5→5分と三度受けても同じ警告IDで復旧を開ける', async () => {
    request.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { message: 'この受付端末は 車号 5687 のお客様の接客中です。先に「一時中断」を押すか、完了させてください' } } });
    for (const minutes of [4,5,5]) deviceState.mockResolvedValueOnce({readiness:'READY',live:{
      pcTabKey:'closed-5687-tab',plateNo:'5687',operatorName:'合成担当者',since:new Date(Date.now()-minutes*60_000).toISOString()}});
    mount();
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('5687'), expect.anything()));
    const calls = vi.mocked(toast.error).mock.calls;
    const first = calls[calls.length - 1][1];
    expect(first?.id).toBe('counter-busy:test-ipad');
    expect(first?.action).toMatchObject({ label: '受付を確認・復旧' });
    const opened = vi.fn();
    window.addEventListener('counter-recovery-open', opened, { once: true });
    const action = first?.action as Action;
    render(<button onClick={action.onClick}>復旧トースト操作</button>);
    fireEvent.click(screen.getByRole('button', { name: '復旧トースト操作' }));
    expect(opened).toHaveBeenCalledWith(expect.objectContaining({ detail: { deviceId: 'test-ipad', tabId } }));
    await handoff();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(calls[calls.length - 1][1]?.id).toBe(first?.id);
    await handoff();await waitFor(()=>expect(request).toHaveBeenCalledTimes(3));await waitFor(()=>expect(calls.length).toBe(3));
    expect(calls.slice(-3).map(call=>call[1]?.id)).toEqual([first?.id,first?.id,first?.id]);
    expect(calls.slice(-3).map(call=>call[0])).toEqual([
      expect.stringMatching(/5687.*4/s),expect.stringMatching(/5687.*5/s),expect.stringMatching(/5687.*5/s)]);
    expect(store().getTab(tabId)?.customerName).toBe(company.name);
    expect(store().getTab(tabId)?.plateNo).toBe('0038');
  });
  it('掉網で派単釦が無効でも復旧の入口は残る', async () => {
    useCounterDeviceStore.setState({ state: { readiness: 'OFFLINE' } });
    mount();
    expect(await screen.findByRole('button', { name: '強制終了して再スキャン' })).toBeTruthy();
  });
});


function profileReceipt() {
  const visitor={version:'identity-profile',sessionId:'profile-guard',accountId:38,intakeId:55,sha256:'b'.repeat(64),pcTabKey:tabId,
    plateNo:'0038',orderName:'合成 旧口座',registeredName:'合成 登録名',registeredAddress:'合成 登録住所',
    accountSelectionVersion:'account-profile',vehicleVersion:'vehicle-profile',person:{name:'合成 来店者',address:'合成 本人住所',phone:'000-0000-0011'}};
  const choice: TransactionProfileChoice={choiceRev:'choice-profile',accountSelectionVersion:'account-profile',identityVersion:'identity-profile',vehicleVersion:'vehicle-profile',
    name:{source:'CUSTOM',value:'合成 取引名'},address:{source:'CUSTOM',value:'合成 取引住所'},chosenByOperatorId:1,chosenAt:'2026-10-03T12:03:00'};
  const session={id:visitor.sessionId,customerId:38,intakeId:55,mode:'PURCHASE',pcTabKey:tabId,plateNo:'0038',status:'COMPLETED',step:'DONE',
    profileConfirmedAt:'2026-10-03T12:00:00',signedAt:'2026-10-03T12:01:00',collectedAt:'2026-10-03T12:02:00',slipId:null,
    identityResolution:JSON.stringify({outcome:'SEPARATE_VISITOR',visitor}),submittedJson:JSON.stringify({declared:visitor.person}),
    displayJson:JSON.stringify({currentTransactionVisitor:visitor})};
  store().updateTabFields(tabId,{customerId:38,customerName:'合成 旧口座',operatorName:'合成担当',slipType:'PURCHASE',customerInvoiceRegistration:'',
    pendingPlateRegion:'合成地域',pendingPlateClass:'400',pendingPlateKana:'あ',paymentMethod:'CASH'});
  getStatus.mockResolvedValue({data:{copied:false,verified:false}});profileChoicePost.mockReset();
  return {visitor,choice,session};
}
it('transaction profile: 旧選択のpollで操作員の新しい手入力を黙って戻さない',async()=>{
  const {visitor,choice,session}=profileReceipt();
  const selected={...session,displayJson:JSON.stringify({currentTransactionVisitor:visitor,transactionProfileChoice:choice})};
  A_SESSION.current=selected;list.mockResolvedValue([selected]);mount();
  await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(selected as never);});
  expect(store().getTab(tabId)?.customerName).toBe('合成 取引名');
  act(()=>store().updateTabFields(tabId,{customerName:'合成 新入力名'}));
  await act(async()=>{stripCallbacks.read!(selected as never);});
  expect(store().getTab(tabId)?.customerName).toBe('合成 新入力名');
});
it('transaction profile: 收下前は窓も選択POSTも出さない（大王 2026-10-08 窓を自分から開かない）',async()=>{
  const {session}=profileReceipt();const waiting={...session,collectedAt:undefined};
  A_SESSION.current=waiting;list.mockResolvedValue([waiting]);mount();
  await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(waiting as never);});
  await act(async()=>{stripCallbacks.read!(waiting as never);});
  expect(screen.queryByRole('radio',{name:/自由入力の氏名/})).toBeNull();
  expect(profileChoicePost).not.toHaveBeenCalled();
});
/* 大王 2026-10-15「直接去掉」: 「伝票の氏名・住所」釦と窓は無い。氏名を直す出口は客户名の欄だけで、保存の直前の自動決定がそれを拾う */
function normalProfileSave(chosen: TransactionProfileChoice) {
  const {session}=profileReceipt();
  const normal={...session,identityResolution:JSON.stringify({outcome:'ONE',customerId:38}),displayJson:undefined};
  let posted=false;
  const base={sessionId:normal.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:chosen.accountSelectionVersion,identityVersion:chosen.identityVersion,vehicleVersion:chosen.vehicleVersion,
    ready:true,signed:true,collected:true,registered:{name:'合成 旧口座',address:'合成 登録住所'},confirmed:{name:'合成 証明書名',address:'合成 証明書住所',phone:'00000000000',source:'CONFIRMED_PROFILE'},
    vehicle:{plateNo:'0038',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},difference:{name:true,address:true},canReselect:true,reason:null};
  profileContextGet.mockImplementation(async()=>posted ? {...base,choiceRev:chosen.choiceRev,transactionProfileChoice:chosen} : {...base,choiceRev:null,transactionProfileChoice:null});
  A_SESSION.current=normal;list.mockResolvedValue([normal]);
  store().updateTabFields(tabId,{plateNo:'0038'});
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
  return {normal,commit:()=>{posted=true;}};
}
async function correctNameThenSave(normal: {id:string}, name: string) {
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(normal as never);stripCallbacks.collected!(normal as never);});
  await act(async()=>{await new Promise(r=>setTimeout(r,50));});
  // 欄で直した印（counterNameCorrection）は handleCustomerNameChange が付けるものと同じ形
  act(()=>store().updateTabFields(tabId,{customerName:name,counterNameCorrection:{sessionId:normal.id,customerId:38,plateNo:'0038',resetAt:store().getTab(tabId)?.counterResetAt ?? 0}}));
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
}
it('transaction profile: 客户名の欄で直した氏名は初回の保存でも証明書の氏名で上書きしない（釦撤去後の唯一の出口・大王 2026-10-15）',async()=>{
  const chosen: TransactionProfileChoice={choiceRev:'typed-name',accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',
    name:{source:'CUSTOM',value:'合成 手直し名'},address:{source:'CONFIRMED_IDENTITY',value:'合成 証明書住所'},chosenByOperatorId:1,chosenAt:'2026-10-15T10:00:00'};
  const {normal,commit}=normalProfileSave(chosen);
  profileChoicePost.mockImplementation(async()=>{commit();return chosen;});
  await correctNameThenSave(normal,'合成 手直し名');
  await waitFor(()=>expect(profileChoicePost).toHaveBeenCalledTimes(1));
  expect(profileChoicePost.mock.calls[0][1]).toMatchObject({name:{source:'CUSTOM',customValue:'合成 手直し名'},address:{source:'CONFIRMED_IDENTITY'}});
  await waitFor(()=>expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerName:'合成 手直し名',transactionAddress:'合成 証明書住所',counterProfileChoiceRev:'typed-name'})));
  expect(screen.queryByRole('radio',{name:/自由入力の氏名/})).toBeNull();
});
it('transaction profile: 開単の「✎ 修正」で直した住所は初回の保存でも証明書の住所で上書きしない（PR #1177 査読 P1・裁定 148）',async()=>{
  const chosen: TransactionProfileChoice={choiceRev:'fixed-address',accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',
    name:{source:'CONFIRMED_IDENTITY',value:'合成 証明書名'},address:{source:'CUSTOM',value:'合成 修正住所'},chosenByOperatorId:1,chosenAt:'2026-10-27T10:00:00'};
  const {normal,commit}=normalProfileSave(chosen);
  profileChoicePost.mockImplementation(async()=>{commit();return chosen;});
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(normal as never);stripCallbacks.collected!(normal as never);});
  await act(async()=>{await new Promise(r=>setTimeout(r,50));});
  // 「✎ 修正」の保存が付けるものと同じ形（slipFixTabPatch ＋ counterAddressCorrection）。氏名は勾選していない
  act(()=>store().updateTabFields(tabId,{customerAddress:'合成 修正住所',transactionAddress:'合成 修正住所',
    counterAddressCorrection:{sessionId:normal.id,customerId:38,plateNo:'0038',resetAt:store().getTab(tabId)?.counterResetAt ?? 0}}));
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(profileChoicePost).toHaveBeenCalledTimes(1));
  expect(profileChoicePost.mock.calls[0][1]).toMatchObject({address:{source:'CUSTOM',customValue:'合成 修正住所'}});
  await waitFor(()=>expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({transactionAddress:'合成 修正住所',counterProfileChoiceRev:'fixed-address'})));
});
it('transaction profile: 保存直前の選択POSTの応答が失われても、同じ來源と値の控えを回読して保存を続ける（POST は再送しない）',async()=>{
  const chosen: TransactionProfileChoice={choiceRev:'lost-response',accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',
    name:{source:'CUSTOM',value:'合成 手直し名'},address:{source:'CONFIRMED_IDENTITY',value:'合成 証明書住所'},chosenByOperatorId:1,chosenAt:'2026-10-15T10:00:00'};
  const {normal,commit}=normalProfileSave(chosen);
  profileChoicePost.mockImplementation(async()=>{commit();throw new Error('synthetic response lost after commit');});
  await correctNameThenSave(normal,'合成 手直し名');
  await waitFor(()=>expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerName:'合成 手直し名',transactionAddress:'合成 証明書住所',counterProfileChoiceRev:'lost-response'})));
  expect(profileChoicePost).toHaveBeenCalledTimes(1);
});
function sameProfileReceipt() {
  const base=profileReceipt();
  const visitor={...base.visitor,person:{...base.visitor.person,name:'合成　登録名',address:'合成 登録住所'}};
  const session={...base.session,identityResolution:JSON.stringify({outcome:'SEPARATE_VISITOR',visitor}),
    submittedJson:JSON.stringify({declared:visitor.person}),displayJson:JSON.stringify({currentTransactionVisitor:visitor})};
  return {...base,visitor,session};
}
it('transaction profile: 收下後の読込でも窓を出さず POST もしない・「伝票の氏名・住所」釦も無い（大王 2026-10-15「直接去掉」）',async()=>{
  const {session}=profileReceipt();A_SESSION.current=session;list.mockResolvedValue([session]);
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(session as never);stripCallbacks.collected!(session as never);});
  await act(async()=>{await new Promise(r=>setTimeout(r,50));});
  expect(screen.queryByRole('radio',{name:/自由入力の氏名/})).toBeNull();
  expect(screen.queryByRole('button',{name:'伝票の氏名・住所'})).toBeNull();
  expect(screen.queryByRole('button',{name:'この伝票に適用'})).toBeNull();
  expect(profileChoicePost).not.toHaveBeenCalled();
});
it('transaction profile: 住所がどちらにも無い客でも收下後に窓を自分から開かない（空のまま刷る・大王 2026-10-15）',async()=>{
  const {session}=profileReceipt();
  const normal={...session,identityResolution:JSON.stringify({outcome:'ONE',customerId:38}),displayJson:undefined};
  profileContextGet.mockResolvedValue({sessionId:normal.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',
    ready:true,signed:true,collected:true,registered:{name:'合成 旧口座',address:''},confirmed:{name:'GOUSEI TARO',address:'',phone:'00000000000',source:'CONFIRMED_PROFILE'},
    vehicle:{plateNo:'0038',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},difference:{name:true,address:false},canReselect:true,reason:null,choiceRev:null,transactionProfileChoice:null});
  A_SESSION.current=normal;list.mockResolvedValue([normal]);store().updateTabFields(tabId,{plateNo:'0038'});
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(normal as never);stripCallbacks.collected!(normal as never);});
  await waitFor(()=>expect(profileContextGet).toHaveBeenCalled());
  await act(async()=>{await new Promise(r=>setTimeout(r,50));});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(profileChoicePost).not.toHaveBeenCalled();
});
it('transaction profile: 同じでも選び直し不可（canReselect=false）の受付では自動選択しない',async()=>{
  const {session}=sameProfileReceipt();const locked={...session,slipId:222};
  A_SESSION.current=locked;list.mockResolvedValue([locked]);
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(locked as never);});
  await act(async()=>{await new Promise(r=>setTimeout(r,50));});
  expect(profileChoicePost).not.toHaveBeenCalled();
});
/**
 * 🔴 客区の高さは外から来る事で変えない（大王 2026-11-25「这一块的高度总是因为外部的原因…绝对杜绝」・111）。
 * 顧客名の列で<b>入力の行より下</b>に流れの要素を置かない —— 置いた瞬間に列が伸び、下端揃えの車号と右の釦が跳ぶ。
 * 出したい物は見出し行の札・入力の中の予約枠・浮き層（counter-pc-float-cards / portal）のどれか。写真の入口（hidden）だけ例外。
 */
function inFlowBelowNameRow(){
  const row=document.querySelector('.entry-form__name-row');
  if(!row) throw new Error('name-row が無い（守衛が空転する）');
  const out:string[]=[];
  for(let el=row.nextElementSibling;el;el=el.nextElementSibling){
    if(el instanceof HTMLInputElement&&el.type==='file'&&el.classList.contains('hidden')) continue;
    out.push(`${el.tagName.toLowerCase()}${el.getAttribute('data-testid')?`[${el.getAttribute('data-testid')}]`:''}.${el.className}`.slice(0,120));
  }
  return out;
}
it('PC の読み取りの帯は顧客欄の下の浮き層に置き、客区の流れに入れない（大王 2026-11-25・111）',()=>{
  mount();
  const tray=screen.getByTestId('id-scan-tray-mock');
  expect(screen.getByTestId('counter-pc-float-cards').contains(tray)).toBe(true);
  expect(tray.closest('.entry-form__identity')).toBeNull();
  expect(inFlowBelowNameRow()).toEqual([]);
});
it('transaction profile: 選択済みの住所が登録と違えば画面に出す（選び直しの釦は無い・大王 2026-10-15）',async()=>{
  const {session,choice,visitor}=profileReceipt();
  const selected={...session,displayJson:JSON.stringify({currentTransactionVisitor:visitor,transactionProfileChoice:choice})};
  A_SESSION.current=selected;list.mockResolvedValue([selected]);mount();
  await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(selected as never);});
  /* PC は見出し行の小札。顧客名の下へ行を足さない（客区を伸ばさない・大王 2026-11-27 問答卡）。全文は札に焦点で浮き層 */
  const chip=screen.getByTestId('final-address-chip');
  expect(chip.closest('.entry-form__identity-actions')).toBeTruthy();
  expect(inFlowBelowNameRow()).toEqual([]);
  expect(screen.queryByText('合成 取引住所')).toBeNull();
  fireEvent.focus(chip);
  expect(screen.getByTestId('final-address-pop').textContent).toContain('合成 取引住所');
  expect(screen.getByTestId('final-address-pop').closest('.entry-form__customer')).toBeNull();
  fireEvent.blur(chip);
  expect(screen.queryByTestId('final-address-pop')).toBeNull();
  expect(screen.queryByRole('button',{name:'伝票の氏名・住所'})).toBeNull();
  expect(profileChoicePost).not.toHaveBeenCalled();
});
it.each(['success','response-lost','other-order','order-version','late-order','refresh'] as const)('transaction profile: saved pending %sは旧快照と区別して回読・保存する',async(result)=>{
  const {session,choice,visitor}=profileReceipt();
  const saved={...session,slipId:222,displayJson:undefined};
  const original: TransactionProfileChoice={...choice,choiceRev:'original',name:{source:'CUSTOM',value:'合成 保存名'},address:{source:'CUSTOM',value:'合成 保存住所'}};
  const initial={sessionId:saved.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:choice.accountSelectionVersion,identityVersion:choice.identityVersion,vehicleVersion:choice.vehicleVersion,
    choiceRev:'current-session-choice-B',ready:true,signed:true,collected:true,registered:{name:visitor.registeredName,address:visitor.registeredAddress},confirmed:{...visitor.person,source:'TRANSACTION_VISITOR'},
    vehicle:{plateNo:'0038',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},canReselect:true,reason:null,slipId:222,expectedSlipVersion:3,transactionProfileChoice:original};
  let context: typeof initial & {pendingTransactionProfileChoice?: TransactionProfileChoice & {slipId:number;expectedSlipVersion:number}}=initial;
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
  store().updateTabFields(tabId,{savedSlipId:222,savedSlipNo:100222,savedSlipVersion:3,slipStatus:'SAVED',customerName:original.name.value,transactionAddress:original.address.value,transactionProfileChoice:original});
  A_SESSION.current=saved;list.mockResolvedValue(result==='refresh'?[]:[saved]);profileContextGet.mockImplementation(async()=>context);
  if(result==='refresh') receipt.mockResolvedValue({id:saved.id,slipId:222,status:'COMPLETED',details:null});
  profileChoicePost.mockImplementationOnce(async()=>{
    context={...context,choiceRev:choice.choiceRev,pendingTransactionProfileChoice:{...choice,slipId:result==='other-order'?999:222,expectedSlipVersion:result==='order-version'?2:3}};
    // POST commits a pending session choice, not the saved order's transaction snapshot.
    if(result==='late-order') store().updateTabFields(tabId,{savedSlipVersion:4});
    if(result==='response-lost') throw new Error('synthetic response lost after pending commit');
    return choice;
  });
  mount();
  if(result!=='refresh') {
    await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
    await act(async()=>{stripCallbacks.read!(saved as never);});
  }
  // 釦は無い（大王 2026-10-15）: 保存済みの伝票で欄を直して保存し直すと、保存の直前の自動決定が選び直しを POST する
  await waitFor(()=>expect(profileContextGet).toHaveBeenCalled());
  act(()=>store().updateTabFields(tabId,{customerName:choice.name.value,transactionAddress:choice.address.value,isDirty:true}));
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  if(result==='success'||result==='response-lost'||result==='refresh') {
    await waitFor(()=>expect(slipUpdate).toHaveBeenCalledWith(222,expect.objectContaining({customerName:choice.name.value,transactionAddress:choice.address.value,
      counterProfileChoiceRev:choice.choiceRev,counterAccountSelectionVersion:choice.accountSelectionVersion,counterVehicleVersion:choice.vehicleVersion})));
  } else {
    // 別伝票・別版・保存中に版が進んだ選び直しは採らない（古い控えに新しい選択を載せない）。保存そのものは 10-14 の兜底で止めない
    await waitFor(()=>expect(profileChoicePost).toHaveBeenCalledTimes(1));
    await act(async()=>{await new Promise(r=>setTimeout(r,50));});
    expect(store().getTab(tabId)?.transactionProfileChoice?.choiceRev).toBe('original');
    expect(slipUpdate).not.toHaveBeenCalledWith(222,expect.objectContaining({counterProfileChoiceRev:choice.choiceRev}));
    await waitFor(()=>expect(slipUpdate).toHaveBeenCalledWith(222,expect.objectContaining({customerName:choice.name.value,counterProfileChoiceRev:'original'})));
  }
  expect(context.transactionProfileChoice.choiceRev).toBe('original');
  expect(profileChoicePost).toHaveBeenCalledWith(saved.id,expect.objectContaining({slipId:222,expectedSlipVersion:3,expectedChoiceRev:'current-session-choice-B'}));
  expect(profileChoicePost).toHaveBeenCalledTimes(1);
  if(result==='refresh') {
    expect(store().getTab(tabId)).toMatchObject({plateNo:'0038',pendingPlateRegion:'合成地域',pendingPlateClass:'400',pendingPlateKana:'あ',paymentMethod:'CASH',totalAmount:1000});
    expect(slipUpdate).toHaveBeenCalledWith(222,expect.objectContaining({counterSessionId:saved.id,counterPcTabKey:tabId}));
    expect(request).not.toHaveBeenCalled();expect(collect).not.toHaveBeenCalled();expect(attach).not.toHaveBeenCalled();
    expect(fillDeclared).not.toHaveBeenCalled();expect(customerCreate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('push-details')).toBeNull();
  }
});
it('transaction profile: 保存済みの再選択が許可されなければ自己控えを変えず入口も出さない',async()=>{
  const {session,choice,visitor}=profileReceipt();const saved={...session,slipId:222,displayJson:undefined};
  const context={sessionId:saved.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:choice.accountSelectionVersion,identityVersion:choice.identityVersion,vehicleVersion:choice.vehicleVersion,
    choiceRev:choice.choiceRev,ready:true,signed:true,collected:true,registered:{name:visitor.registeredName,address:visitor.registeredAddress},confirmed:{...visitor.person,source:'TRANSACTION_VISITOR'},
    vehicle:{plateNo:'0038',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},canReselect:false,reason:'ORDER_CONTEXT_CHANGED',transactionProfileChoice:choice};
  store().updateTabFields(tabId,{savedSlipId:222,savedSlipVersion:3,slipStatus:'SAVED',customerName:'合成 歴史名',transactionAddress:'合成 歴史住所',transactionProfileChoice:choice});
  A_SESSION.current=saved;list.mockResolvedValue([saved]);profileContextGet.mockResolvedValue(context);mount();
  await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());await act(async()=>{stripCallbacks.read!(saved as never);});
  await waitFor(()=>expect(profileContextGet).toHaveBeenCalledWith(saved.id,tabId,222));
  expect(screen.queryByRole('button',{name:'伝票の氏名・住所'})).toBeNull();
  expect(store().getTab(tabId)?.customerName).toBe('合成 歴史名');expect(store().getTab(tabId)?.transactionAddress).toBe('合成 歴史住所');
});
it.each(['owner','order','version','source','plate','source-version','late-order'] as const)('transaction profile: saved refresh %s不一致は旧受付を戻さず選択を止める',async(kind)=>{
  const {session,choice,visitor}=profileReceipt();
  const saved={...session,slipId:222,displayJson:undefined};
  const context={sessionId:saved.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:choice.accountSelectionVersion,
    identityVersion:kind==='source-version'?'another-signed-source':choice.identityVersion,vehicleVersion:choice.vehicleVersion,choiceRev:choice.choiceRev,
    ready:kind!=='source',signed:true,collected:true,registered:{name:visitor.registeredName,address:visitor.registeredAddress},confirmed:visitor.person,
    vehicle:{plateNo:'0038',plateRegion:kind==='plate'?'別地域':'合成地域',plateClass:'400',plateKana:'あ'},
    canReselect:kind!=='source',reason:kind==='source'?'IDENTITY_SOURCE_CHANGED':null,slipId:kind==='order'?333:222,
    expectedSlipVersion:kind==='version'?4:3,transactionProfileChoice:choice};
  store().updateTabFields(tabId,{savedSlipId:222,savedSlipVersion:3,slipStatus:'SAVED',customerName:choice.name.value,transactionAddress:choice.address.value,transactionProfileChoice:choice});
  A_SESSION.current=saved;receipt.mockResolvedValue({id:saved.id,slipId:222,status:'COMPLETED',details:null});
  const delayed=pending<typeof context>();
  if(kind==='owner') profileContextGet.mockRejectedValue({response:{status:403}});
  else profileContextGet.mockReturnValue(kind==='late-order'?delayed.promise:Promise.resolve(context));
  mount();await waitFor(()=>expect(profileContextGet).toHaveBeenCalledWith(saved.id,tabId,222));
  if(kind==='late-order') {
    await act(async()=>store().updateTabFields(tabId,{savedSlipId:333,savedSlipVersion:4}));
    await act(async()=>delayed.resolve(context));
  } else await act(async()=>{await new Promise(r=>setTimeout(r,50));});
  expect(screen.queryByRole('button',{name:'伝票の氏名・住所'})).toBeNull();
  expect(store().getTab(tabId)).toMatchObject({customerName:choice.name.value,transactionAddress:choice.address.value,plateNo:'0038'});
  expect(profileChoicePost).not.toHaveBeenCalled();expect(slipUpdate).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();expect(collect).not.toHaveBeenCalled();expect(attach).not.toHaveBeenCalled();
});
it('transaction profile: visitorなしの正常顧客は専用GETの既定選択で追加操作なく保存する',async()=>{
  const {session}=profileReceipt();
  const normal={...session,identityResolution:JSON.stringify({outcome:'ONE',customerId:38}),displayJson:undefined};
  const choice={choiceRev:'normal-default',accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',
    name:{source:'REGISTERED',value:'合成 旧口座'},address:{source:'REGISTERED',value:'合成 登録住所'},chosenByOperatorId:1,chosenAt:'2026-10-03T12:03:00'};
  const context={sessionId:normal.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',choiceRev:'normal-default',
    ready:true,signed:true,collected:true,registered:{name:'合成 旧口座',address:'合成 登録住所'},confirmed:{name:'合成 旧口座',address:'合成 登録住所',phone:'00000000000',source:'CONFIRMED_PROFILE'},
    vehicle:{plateNo:'0038',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},difference:{name:false,address:false},canReselect:true,reason:null,transactionProfileChoice:choice};
  A_SESSION.current=normal;list.mockResolvedValue([normal]);profileContextGet.mockResolvedValue(context);
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});mount();
  await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(normal as never);stripCallbacks.collected!(normal as never);});
  await waitFor(()=>expect(store().getTab(tabId)?.transactionProfileChoice?.choiceRev).toBe('normal-default'));
  expect(screen.queryByRole('radio',{name:/自由入力の氏名/})).toBeNull();
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerName:'合成 旧口座',transactionAddress:'合成 登録住所',counterProfileChoiceRev:'normal-default'})));
  expect(profileChoicePost).not.toHaveBeenCalled();
});
it('transaction profile: 保存の直前に今回の証明書の姓名・住所で黙って決め、窓を出さずに保存する（大王 2026-10-08）',async()=>{
  const {session}=profileReceipt();
  const normal={...session,identityResolution:JSON.stringify({outcome:'ONE',customerId:38}),displayJson:undefined};
  const chosen={choiceRev:'auto-confirmed',accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',
    name:{source:'CONFIRMED_IDENTITY',value:'合成 証明書名'},address:{source:'CONFIRMED_IDENTITY',value:'合成 証明書住所'},chosenByOperatorId:1,chosenAt:'2026-10-08T10:00:00'};
  let posted=false;
  const base={sessionId:normal.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',
    ready:true,signed:true,collected:true,registered:{name:'合成 旧口座',address:'合成 登録住所'},confirmed:{name:'合成 証明書名',address:'合成 証明書住所',phone:'00000000000',source:'CONFIRMED_PROFILE'},
    vehicle:{plateNo:'0038',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},difference:{name:true,address:true},canReselect:true,reason:null};
  profileContextGet.mockImplementation(async()=>posted ? {...base,choiceRev:'auto-confirmed',transactionProfileChoice:chosen} : {...base,choiceRev:null,transactionProfileChoice:null});
  profileChoicePost.mockImplementation(async()=>{posted=true;return chosen;});
  A_SESSION.current=normal;list.mockResolvedValue([normal]);
  store().updateTabFields(tabId,{plateNo:'0038'});
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});mount();
  await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(normal as never);stripCallbacks.collected!(normal as never);});
  await act(async()=>{await new Promise(r=>setTimeout(r,50));});
  expect(screen.queryByRole('radio',{name:/自由入力の氏名/})).toBeNull();
  expect(profileChoicePost).not.toHaveBeenCalled();
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(profileChoicePost).toHaveBeenCalledTimes(1));
  expect(profileChoicePost.mock.calls[0][1]).toMatchObject({name:{source:'CONFIRMED_IDENTITY'},address:{source:'CONFIRMED_IDENTITY'}});
  await waitFor(()=>expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerName:'合成 証明書名',transactionAddress:'合成 証明書住所'})));
  expect(screen.queryByRole('radio',{name:/自由入力の氏名/})).toBeNull();
});
/* 🔴 大王 2026-10-14「阻挡营业…让客人无数次的重新确认…打印总是被挡」（生産: 外国名の客・住所空で「氏名と住所をそれぞれ選び…」の赤帯、出口なし）。
   客が確認を終えた後は、一組が自動で決まらなくても止めない —— 画面の値で保存へ進み、後端が SAVE_FALLBACK の控えで受ける */
it.each([
  ['住所が両方空で自動選択できない', {ready:true,canReselect:true,reason:null,registered:{name:'合成 旧口座',address:''},confirmed:{name:'GOUSEI TARO',address:'',phone:'00000000000',source:'CONFIRMED_PROFILE'}}],
  ['選び直せない（証明書の元が変わった）', {ready:false,canReselect:false,reason:'IDENTITY_SOURCE_CHANGED',registered:{name:'合成 旧口座',address:'合成 登録住所'},confirmed:{name:'GOUSEI TARO',address:'合成 証明書住所',phone:'00000000000',source:'CONFIRMED_PROFILE'}}],
] as const)('transaction profile: 客の確認後に一組が決まらなくても止めずに保存する（%s・大王 2026-10-14）',async(label,patch)=>{
  vi.mocked(toast.warning).mockClear();
  const {session}=profileReceipt();
  const normal={...session,identityResolution:JSON.stringify({outcome:'ONE',customerId:38}),displayJson:undefined};
  const context={sessionId:normal.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',
    signed:true,collected:true,vehicle:{plateNo:'0038',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},difference:{name:true,address:false},
    choiceRev:null,transactionProfileChoice:null,...patch};
  profileContextGet.mockResolvedValue(context);
  A_SESSION.current=normal;list.mockResolvedValue([normal]);
  store().updateTabFields(tabId,{plateNo:'0038'});
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});mount();
  await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(normal as never);stripCallbacks.collected!(normal as never);});
  await act(async()=>{await new Promise(r=>setTimeout(r,50));});
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(slipCreate).toHaveBeenCalledTimes(1));
  // 赤帯（tab の errorMessage）で止めない。両方空のときだけ従来どおり手入力の窓は開くが、閉じなくても保存は進む
  expect(store().getTab(tabId)?.errorMessage || '').toBe('');
  expect(profileChoicePost).not.toHaveBeenCalled();
  // 総司令 10-14 a: 黙って降ろさない —— PC に一言。住所がどこにも無いときは「空です・後で補って」を添える
  expect(toast.warning).toHaveBeenCalledWith(label.startsWith('住所が両方空')
    ? 'この伝票の氏名・住所は確定できなかったため、PC に表示中の値で保存します。住所が空です —— 後で補ってください。'
    : 'この伝票の氏名・住所は確定できなかったため、PC に表示中の値で保存します。', expect.anything());
});
it('transaction profile: 同名同址の署名前readは選択窓を先走りせず、収下既定へ進む',async()=>{
  const {session}=profileReceipt();
  const normal={...session,identityResolution:JSON.stringify({outcome:'ONE',customerId:38}),displayJson:undefined};
  const waiting={...normal,status:'IN_PROGRESS',step:'PROFILE',signedAt:undefined,collectedAt:undefined};
  const choice={choiceRev:'normal-after-profile',accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',
    name:{source:'REGISTERED',value:'合成 旧口座'},address:{source:'REGISTERED',value:'合成 登録住所'},chosenByOperatorId:1,chosenAt:'2026-10-03T12:03:00'};
  const sources={registered:{name:'合成 旧口座',address:'合成 登録住所'},confirmed:{name:'合成 旧口座',address:'合成 登録住所'}};
  const context={sessionId:normal.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:choice.accountSelectionVersion,identityVersion:'',vehicleVersion:choice.vehicleVersion,choiceRev:null,
    ready:false,signed:false,collected:false,...sources,vehicle:{plateNo:'0038',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},canReselect:false,reason:'WAIT_COLLECT'};
  A_SESSION.current=waiting;list.mockResolvedValue([waiting]);profileContextGet.mockResolvedValue(context);
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(waiting as never);});
  await waitFor(()=>expect(profileContextGet).toHaveBeenCalled());
  expect(screen.queryByRole('radio',{name:/自由入力の氏名/})).toBeNull();
  profileContextGet.mockResolvedValue({...context,identityVersion:choice.identityVersion,choiceRev:choice.choiceRev,ready:true,signed:true,collected:true,canReselect:true,reason:null,transactionProfileChoice:choice});
  A_SESSION.current=normal;
  await act(async()=>{stripCallbacks.read!(normal as never);stripCallbacks.collected!(normal as never);});
  await waitFor(()=>expect(store().getTab(tabId)?.transactionProfileChoice?.choiceRev).toBe(choice.choiceRev));
  expect(screen.queryByRole('radio',{name:/自由入力の氏名/})).toBeNull();expect(profileChoicePost).not.toHaveBeenCalled();
});
it('transaction profile: 接客中に収下済みへ変わった正本を読んでも保存DTOと署名紐付けに原受付を残す',async()=>{
  const {session}=profileReceipt();
  const normal={...session,identityResolution:JSON.stringify({outcome:'ONE',customerId:38}),displayJson:undefined};
  const waiting={...normal,status:'IN_PROGRESS',step:'ID_DOC',profileConfirmedAt:undefined,signedAt:undefined,collectedAt:undefined};
  const choice={choiceRev:'late-collected-default',accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',
    name:{source:'REGISTERED',value:'合成 旧口座'},address:{source:'REGISTERED',value:'合成 登録住所'},chosenByOperatorId:1,chosenAt:'2026-10-03T12:03:00'};
  const context={sessionId:normal.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:'normal-account',identityVersion:'normal-identity',vehicleVersion:'normal-vehicle',choiceRev:choice.choiceRev,
    ready:true,signed:true,collected:true,registered:{name:'合成 旧口座',address:'合成 登録住所'},confirmed:{name:'合成 旧口座',address:'合成 登録住所',source:'CONFIRMED_PROFILE'},
    vehicle:{plateNo:'0038',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},difference:{name:false,address:false},canReselect:true,reason:null,transactionProfileChoice:choice};
  A_SESSION.current=waiting;list.mockResolvedValue([waiting]);profileContextGet.mockResolvedValue(context);
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});mount();
  await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  A_SESSION.current=normal;
  await act(async()=>{stripCallbacks.read!(normal as never);});
  await waitFor(()=>expect(store().getTab(tabId)?.transactionProfileChoice?.choiceRev).toBe(choice.choiceRev));
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({counterSessionId:normal.id,counterPcTabKey:tabId,counterProfileChoiceRev:choice.choiceRev})));
  await waitFor(()=>expect(attach).toHaveBeenCalledWith(normal.id,222,null,false,tabId));
  expect(profileChoicePost).not.toHaveBeenCalled();
});
it('transaction profile: 客户名の欄で直した自由名を保存へ渡し、車牌・支払・本人資料を保持する（釦撤去後・大王 2026-10-15）', async () => {
  const visitor={version:'identity-1',sessionId:'profile-visit',accountId:38,intakeId:55,sha256:'a'.repeat(64),pcTabKey:tabId,
    plateNo:'0038',orderName:'合成 旧口座',registeredName:'合成 登録名',registeredAddress:'合成 登録住所',
    accountSelectionVersion:'account-1',vehicleVersion:'vehicle-1',person:{name:'合成 来店者',address:'合成 本人住所',phone:'000-0000-0011'}};
  const session={id:visitor.sessionId,customerId:38,intakeId:55,mode:'PURCHASE',pcTabKey:tabId,plateNo:'0038',status:'COMPLETED',step:'DONE',
    profileConfirmedAt:'2026-10-03T12:00:00',signedAt:'2026-10-03T12:01:00',collectedAt:'2026-10-03T12:02:00',slipId:null,
    identityResolution:JSON.stringify({outcome:'SEPARATE_VISITOR',visitor}),submittedJson:JSON.stringify({declared:visitor.person}),
    displayJson:JSON.stringify({currentTransactionVisitor:visitor})};
  A_SESSION.current=session;list.mockResolvedValue([session]);getStatus.mockResolvedValue({data:{copied:false,verified:false}});
  store().updateTabFields(tabId,{customerId:38,customerName:visitor.orderName,operatorName:'合成担当',slipType:'PURCHASE',customerInvoiceRegistration:'',
    pendingPlateRegion:'合成地域',pendingPlateClass:'400',pendingPlateKana:'あ',paymentMethod:'CASH'});
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
  profileChoicePost.mockReset().mockImplementation(async()=>{
    const choice={choiceRev:'choice-1',accountSelectionVersion:'account-1',identityVersion:'identity-1',vehicleVersion:'vehicle-1',
      name:{source:'CUSTOM',value:'合成 自由取引名'},address:{source:'CONFIRMED_IDENTITY',value:'合成 本人住所'},chosenByOperatorId:1,chosenAt:'2026-10-03T12:03:00'};
    A_SESSION.current={...session,displayJson:JSON.stringify({currentTransactionVisitor:visitor,transactionProfileChoice:choice})};
    return choice;
  });
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(session as never);stripCallbacks.collected!(session as never);});
  act(()=>store().updateTabFields(tabId,{customerName:'合成 自由取引名',counterNameCorrection:{sessionId:session.id,customerId:38,plateNo:'0038',resetAt:store().getTab(tabId)?.counterResetAt ?? 0}}));
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerId:38,customerName:'合成 自由取引名',
    transactionAddress:'合成 本人住所',counterProfileChoiceRev:'choice-1',counterAccountSelectionVersion:'account-1',counterVehicleVersion:'vehicle-1',
    plateRegion:'合成地域',plateClass:'400',plateKana:'あ',paymentMethod:'CASH'})));
  expect(profileChoicePost).toHaveBeenCalledWith(session.id,{pcTabKey:tabId,accountSelectionVersion:'account-1',identityVersion:'identity-1',vehicleVersion:'vehicle-1',expectedChoiceRev:null,
    name:{source:'CUSTOM',customValue:'合成 自由取引名'},address:{source:'CONFIRMED_IDENTITY'}});
  expect(fillDeclared).not.toHaveBeenCalled();expect(customerCreate).not.toHaveBeenCalled();
  expect(visitor.person.name).toBe('合成 来店者');
});

it.each(['ORDER_NAME','DOCUMENT_NAME'] as const)('独立来店者の%sを明示選択して、主档を変えず同じ账户の署名伝票を保存する',async choice=>{
  const visitor={version:'visit-1',sessionId:'separate-visit',accountId:38,intakeId:55,sha256:'a'.repeat(64),pcTabKey:tabId,
   plateNo:'0038',orderName:'合成 旧口座',person:{name:'合成 来店者',address:'合成来店者住所',phone:'000-0000-0011'}};
  const separate={id:visitor.sessionId,customerId:38,intakeId:55,mode:'PURCHASE',pcTabKey:tabId,plateNo:'0038',status:'COMPLETED',step:'DONE',
   profileConfirmedAt:'2026-10-03T12:00:00',signedAt:'2026-10-03T12:01:00',collectedAt:'2026-10-03T12:02:00',slipId:null,
   identityResolution:JSON.stringify({outcome:'SEPARATE_VISITOR',visitor}),submittedJson:JSON.stringify({declared:visitor.person})};
  A_SESSION.current=separate;list.mockResolvedValue([separate]);getStatus.mockResolvedValue({data:{copied:false,verified:false}});
  store().updateTabFields(tabId,{customerId:38,customerName:visitor.orderName,operatorName:'合成担当',slipType:'PURCHASE',customerInvoiceRegistration:''});
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
  nameChoicePost.mockReset().mockImplementation(async()=>{
   const name=choice==='ORDER_NAME'?visitor.orderName:visitor.person.name;
   const selected={version:'name-1',visitorVersion:visitor.version,choice,name};
   A_SESSION.current={...separate,identityResolution:JSON.stringify({outcome:'SEPARATE_VISITOR',visitor,nameChoice:selected})};return selected;
  });
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(separate as never);stripCallbacks.collected!(separate as never);});
  expect(store().getTab(tabId)?.customerName).toBe(visitor.orderName);
  fireEvent.click(await screen.findByTestId(choice==='ORDER_NAME'?'counter-name-order':'counter-name-document'));
  await waitFor(()=>expect(nameChoicePost).toHaveBeenCalledWith(separate.id,{pcTabKey:tabId,visitorVersion:visitor.version,expectedChoiceVersion:null,choice}));
  await waitFor(()=>expect(store().getTab(tabId)?.customerName).toBe(choice==='ORDER_NAME'?visitor.orderName:visitor.person.name));
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerId:38,
   customerName:choice==='ORDER_NAME'?visitor.orderName:visitor.person.name,counterSessionId:separate.id,counterNameChoiceVersion:'name-1'})));
  await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
  expect(fillDeclared).not.toHaveBeenCalled();expect(customerCreate).not.toHaveBeenCalled();expect(createContact).not.toHaveBeenCalled();
});

it('初回の手入力を本人確認・署名・収下した後はOCRの選択待ち下書きへ戻さず新客保存とPDFへ進む', async () => {
  store().updateTabFields(tabId,{customerId:undefined,customerName:'合成 手入力初来店',plateNo:'0038',operatorName:'合成担当',customerInvoiceRegistration:'',slipType:'PURCHASE'});
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
  const manual={id:'manual-first',mode:'PURCHASE',pcTabKey:tabId,plateNo:'0038',status:'IN_PROGRESS',step:'DETAILS',
    profileConfirmedAt:'2026-10-02T12:00:00',signedAt:'2026-10-02T12:01:00',collectedAt:'2026-10-02T12:02:00',
    submittedJson:JSON.stringify({declarationSource:{kind:'MANUAL'},declared:{name:'合成 手入力初来店',address:'合成住所三丁目',phone:'000-0000-0088',age:40,registrationKind:'PERSONAL'}})};
  A_SESSION.current=manual;getStatus.mockResolvedValue({data:{copied:false,verified:false}});list.mockResolvedValue([manual]);
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(manual as never);});
  await act(async()=>{stripCallbacks.collected!(manual as never);});
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(customerCreate).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
  expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerId:88,counterSessionId:'manual-first',slipType:'PURCHASE'}));
  expect(attach).toHaveBeenCalledWith('manual-first',222,null);
  expect(customerCreate.mock.calls[0][0]).not.toHaveProperty('verified');
  expect(toastError).not.toHaveBeenCalledWith(expect.stringContaining('証明書とお客様の照合'));
});

/** Q-14（2026-10-07 大王）: 新客 247・車牌詳細を選んでから OCR へ渡す／車号だけで渡す、どちらも使える */
it('🔴 新客（顧客なし）で車牌詳細を選んでから渡すと、地名・分類・かなが最初の表示に載る', async () => {
  store().updateTabFields(tabId, { customerId: undefined, customerName: '', plateNo: '0247', operatorName: '合成担当',
    pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た' });
  mount(); await handoff();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  const display = JSON.parse(request.mock.calls[0][0].displayJson);
  expect(display).toMatchObject({ plateNo: '0247', plateRegion: '相模', plateClass: '480', plateKana: 'た' });
});
it('車号だけで渡せる（車牌詳細は空のまま・後から選んでも差分が OCR へ届く）', async () => {
  store().updateTabFields(tabId, { customerId: undefined, customerName: '', plateNo: '0247', operatorName: '合成担当',
    pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' });
  mount(); await handoff();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  const display = JSON.parse(request.mock.calls[0][0].displayJson);
  expect(display.plateNo).toBe('0247');
  expect(display.plateRegion).toBeUndefined();
  putPlate.mockClear();
  act(() => store().updateTabFields(tabId, { pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た' }));
  await waitFor(() => expect(putPlate).toHaveBeenCalled());
  const sent = Object.assign({}, ...putPlate.mock.calls.map((call) => call[1]));
  expect(sent).toMatchObject({ plateRegion: '相模', plateClass: '480', plateKana: 'た' });
});

it('real PG authenticated operator choice survives afterCommit collection and reaches formal PC save/PDF',async()=>{
  // Generated by CounterOperatorAttachedClosureIntegrationTest against real Spring/PG, not a success-shaped mock.
  const actual={...operatorAttachedCollected,pcTabKey:tabId};
  store().updateTabFields(tabId,{customerId:undefined,customerName:'合成 太郎',plateNo:actual.plateNo,operatorName:'合成担当',customerInvoiceRegistration:'',slipType:'PURCHASE'});
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
  A_SESSION.current=actual;list.mockResolvedValue([actual]);getStatus.mockResolvedValue({data:{copied:true,verified:false}});
  getCustomer.mockResolvedValue({data:{id:actual.customerId,name:'合成 太郎',customerKind:'INDIVIDUAL'}});
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(actual as never);});
  await act(async()=>{stripCallbacks.collected!(actual as never);});
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerId:actual.customerId,customerName:'合成 太郎',counterSessionId:actual.id,slipType:'PURCHASE'})));
  await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
  expect(attach).toHaveBeenCalledWith(actual.id,222,null);
  expect(customerCreate).not.toHaveBeenCalled();
});

it('正常PROFILEを含む実サーバの手入力完了DTOで、草稿へ落とさず新客・正式伝票・本次署名PDFを保存する', async()=>{
  const manual={...manualServerDto,pcTabKey:tabId};
  const declared=JSON.parse(manual.submittedJson).declared;
  store().updateTabFields(tabId,{customerId:undefined,customerName:declared.name,plateNo:manual.plateNo,operatorName:'合成担当',customerInvoiceRegistration:'',slipType:'PURCHASE'});
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
  A_SESSION.current=manual;getStatus.mockResolvedValue({data:{copied:false,verified:false}});list.mockResolvedValue([manual]);
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(manual as never);});
  await act(async()=>{stripCallbacks.collected!(manual as never);});
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(customerCreate).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
  expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerId:88,counterSessionId:manual.id,slipType:'PURCHASE'}));
  expect(attach).toHaveBeenCalledWith(manual.id,222,null);
  expect(customerCreate.mock.calls[0][0]).not.toHaveProperty('verified');
  expect(toastError).not.toHaveBeenCalledWith(expect.stringContaining('証明書とお客様の照合'));
});

describe('候補の明示選択後に現在の受付へ続ける', () => {
  const candidate = { id: 41, name: '合成新選択客', region: '', plateNo: '0038', features: '',
    corporate: false, isSalesPartner: false, plateRegion: '相模', plateClass: '480', plateKana: 'た', counterEvidence: { hasFrontImage: false, hasBackImage: false,
      reusableFrontLive: false, reusableFrontTest: false } };
  async function openCandidate(prepare?: () => void, field: 'plate' | 'name' = 'plate') {
    // The real anchored popup needs a visible viewport anchor; jsdom defaults to zero rectangles.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 16, y: 80, left: 16, top: 80,
      right: 416, bottom: 116, width: 400, height: 36, toJSON: () => ({}) });
    vi.mocked(customerApi.searchByPlateExact).mockResolvedValue({ data: [candidate] } as never);
    getStatus.mockImplementation(async (id: number) => ({ data: { customerKind: id === 38 ? 'CORPORATE' : 'INDIVIDUAL', copied: false } }));
    getCustomer.mockImplementation(async (id: number) => ({ data: id === 38 ? company : candidate }));
    if (field === 'name') {
      store().updateTabFields(tabId, { customerName: candidate.name });
      vi.mocked(customerApi.search).mockResolvedValue({ data: { data: [candidate], totalCount: 1 } } as never);
    }
    prepare?.();
    mount();
    const input = document.querySelector<HTMLInputElement>(`input[data-tour="${field === 'plate' ? 'plate-no' : 'customer-name'}"]`)!;
    fireEvent.focus(input);fireEvent.click(input);
    return screen.findByRole('button', { name: '選択して読み取り' });
  }
  it('同じクリックで新選択客へ進み、旧company IDや旧closureを送らない', async () => {
    const action = await openCandidate();
    fireEvent.mouseDown(action);fireEvent.click(action);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const payload = request.mock.calls[0][0];
    expect(payload.customerId).toBe(41);
    expect(payload.plateNo).toBe('0038');
    expect(JSON.parse(payload.displayJson)).toMatchObject({ plateRegion: '相模', plateClass: '480', plateKana: 'た' });
    expect(store().getTab(tabId)).toMatchObject({ pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た' });
    expect(JSON.parse(payload.displayJson).name).toBe('合成新選択客');
    expect(JSON.parse(payload.displayJson).partyKind).not.toBe('CORPORATE');
    expect(store().getTab(tabId)?.customerId).toBe(41);
  });
  // A の #1441 意見 M4: 「選択して読み取り」の 2 箇所（車号・顧客名）が候補の印を落とすと、✕ の後に詳細が戻らないまま受付へ進む
  it.each(['plate', 'name'] as const)('🔴 ✕ で消した後に %s の候補から「選択して読み取り」を押すと、档案の 3 項が戻って受付へ渡る', async field => {
    const action = await openCandidate(() => {
      store().updateTabFields(tabId, { plateNo: '0038', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
        visitPlateDetailEdits: { region: true, class: true, kana: true, by: 41 } });
    }, field);
    fireEvent.mouseDown(action);fireEvent.click(action);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson)).toMatchObject({ plateRegion: '相模', plateClass: '480', plateKana: 'た' });
    expect(store().getTab(tabId)).toMatchObject({ pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た' });
    expect(store().getTab(tabId)?.visitPlateDetailEdits).toBeUndefined();
  });
  it('🔴 法人を選んで「本次司机」の司機を押すと、その司機が受付の display.contact として実際に送られる（Q-21・Q-16）', async () => {
    const corporateCandidate = { ...candidate, id: 38, name: '架空会社', corporate: true, counterEvidence: undefined };
    listContacts.mockResolvedValue({ data: [
      { id: 77, customerId: 38, name: '合成運転手', phone: '0000000077', primary: false },
      { id: 78, customerId: 38, name: '合成二人目', phone: '0000000078', primary: false }] });
    // 法人行には「選択して読み取り」の釦が無い（司機ごとの釦になる）ので、openCandidate の待ちは外して候補を開くだけに使う
    await openCandidate(() => {
      store().updateTabFields(tabId, { customerId: undefined, customerName: '' });
      vi.mocked(customerApi.searchByPlateExact).mockResolvedValue({ data: [corporateCandidate] } as never);
    })
      .catch(() => undefined);
    // Q-20261008-16: 候補行は会社を選ぶだけ。司機は伝票の「本次司机」で押す（押した瞬間に受付へ・確認なし）
    fireEvent.mouseDown(await screen.findByRole('button', { name: '架空会社を選択' }));
    const driver = await screen.findByTestId('driver-pick-78');
    fireEvent.click(driver);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const payload = request.mock.calls[0][0];
    expect(payload.customerId).toBe(38);
    const contact = JSON.parse(payload.displayJson).contact;
    expect(contact).toMatchObject({ id: 78, name: '合成二人目' });
  });
  it('ただの顧客行選択は受付を自動送信しない', async () => {
    await openCandidate();
    fireEvent.mouseDown(screen.getByRole('button', { name: '合成新選択客を選択' }));
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(41));
    expect(request).not.toHaveBeenCalled();
  });
  it('同号の複数客は自動認人せず、明示した個人の四項を本次控えへ入れる', async () => {
    const action = await openCandidate();
    const other = { ...candidate, id: 42, name: '合成別候補', plateRegion: '京都', plateClass: '100', plateKana: 'あ' };
    vi.mocked(customerApi.searchByPlateExact).mockResolvedValue({ data: [candidate, other] } as never);
    fireEvent.click(document.querySelector('.entry-customer-search')!);
    await screen.findByText('合成別候補');
    expect(store().getTab(tabId)?.customerId).toBe(38);
    fireEvent.mouseDown(screen.getByRole('button', { name: '合成別候補を選択' }));
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(42));
    expect(store().getTab(tabId)).toMatchObject({ plateNo: '0038', pendingPlateRegion: '京都', pendingPlateClass: '100', pendingPlateKana: 'あ' });
    expect(request).not.toHaveBeenCalled();
    expect(action.isConnected).toBe(false);
  });
  it('名前検索で明示選択しても人工三項と意図的な空欄は主档で上書きしない', async () => {
    store().updateTabFields(tabId, { pendingPlateRegion: '横浜', pendingPlateClass: '', pendingPlateKana: 'ら', visitPlateDetailEdits: { class: true } });
    // Number search now correctly excludes known conflicting details. The independent name
    // search still lets the operator explicitly choose a customer using a different car.
    const action = await openCandidate(undefined, 'name');fireEvent.click(action);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(JSON.parse(request.mock.calls[0][0].displayJson)).toMatchObject({ plateRegion: '横浜', plateKana: 'ら' });
    expect(JSON.parse(request.mock.calls[0][0].displayJson).plateClass).toBeUndefined();
    expect(store().getTab(tabId)?.pendingPlateClass).toBe('');
  });
  it.each(['customer', 'plateDetails', 'device', 'items'])('選択後の読戻し中に%sが変われば旧snapshotを派単しない', async change => {
    const action = await openCandidate();
    const late = pending<{ data: { customerKind: string; copied: boolean } }>();
    getStatus.mockImplementation((id: number) => id === 41 ? late.promise : Promise.resolve({ data: { customerKind: 'CORPORATE', copied: false } }));
    fireEvent.click(action);
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(41));
    act(() => {
      if (change === 'customer') store().updateTabFields(tabId, { customerId: 42, customerName: '合成別客' });
      else if (change === 'plateDetails') store().updateTabFields(tabId, { pendingPlateRegion: '京都' });
      else if (change === 'device') useCounterDeviceStore.setState({ dispatch: { deviceId: 'other-test-device', testMode: true } });
      else store().updateTabItem(tabId, 0, { grossWeight: '11' });
    });
    await act(async () => late.resolve({ data: { customerKind: 'INDIVIDUAL', copied: false } }));
    expect(request).not.toHaveBeenCalled();
  });
  it.each(['switch', 'roundtrip', 'close', 'reset', 'session'])('選択して続行の読戻し中に%sなら旧intentを再開しない', async change => {
    const action = await openCandidate();
    const late = pending<{ data: { customerKind: string; copied: boolean } }>();
    getStatus.mockClear();
    getStatus.mockImplementation((id: number) => id === 41 ? late.promise : Promise.resolve({ data: { customerKind: 'CORPORATE', copied: false } }));
    fireEvent.click(action);
    await waitFor(() => expect(getStatus).toHaveBeenCalledWith(41));
    act(() => {
      if (change === 'switch' || change === 'roundtrip') {
        store().addTab();
        expect(store().activeTabId).not.toBe(tabId);
        if (change === 'roundtrip') store().setActiveTab(tabId);
      } else if (change === 'close') {
        store().closeTab(tabId);
        expect(store().getTab(tabId)).toBeUndefined();
      } else if (change === 'reset') store().resetTabToNew(tabId, '合成担当');
      else announceCounterRestart({ tabId, sessionId: 'replacement-during-read', oldSessionId: 'prior-during-read',
        deviceId: 'test-ipad', who: '別の受付', managementOnly: false });
    });
    await act(async () => late.resolve({ data: { customerKind: 'INDIVIDUAL', copied: false } }));
    expect(request).not.toHaveBeenCalled();
  });
  it('POST済みの候補受付はタブ切替後も管理出口を残す', async () => {
    const action = await openCandidate(); const sent = pending<string>();
    request.mockReturnValueOnce(sent.promise);
    fireEvent.click(action);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    act(() => store().addTab());
    await act(async () => sent.resolve('posted-before-switch'));
    expect(request).toHaveBeenCalledTimes(1);
    expect(document.querySelector(`[data-counter-strip-tab="${tabId}"]`)).not.toBeNull();
  });

  const invoiceCustomer = { ...candidate, invoiceRegistration: 'T1234567890123' };
  async function openInvoiceCandidate(read: Promise<{ data: typeof invoiceCustomer }>) {
    return openCandidate(() => {
      store().updateTabFields(tabId, { customerId: undefined, customerName: candidate.name,
        pendingPlateRegion: candidate.plateRegion, pendingPlateClass: candidate.plateClass,
        pendingPlateKana: candidate.plateKana, pendingInvoiceRegistration: invoiceCustomer.invoiceRegistration });
      getCustomer.mockImplementation((id: number) => id === candidate.id ? read : Promise.resolve({ data: company }));
    });
  }
  async function expireInvoiceIntent(change: string) {
    if (change === 'session') {
      const replacement = { id: 'replacement-before-selection', pcTabKey: tabId, mode: 'PURCHASE', status: 'CANCELLED', step: 'PROFILE' };
      readSession.mockImplementation(async id => id === replacement.id ? replacement : A_SESSION.current);
      act(() => announceCounterRestart({ tabId, sessionId: replacement.id, oldSessionId: 'prior-before-selection',
        deviceId: 'test-ipad', who: '別受付', managementOnly: false }));
      // Let the real session strip release device occupancy: request=0 must come from intent expiry, not a busy button.
      await waitFor(() => expect(stripCallbacks.read).not.toBeNull());
      act(() => stripCallbacks.read?.(replacement as never));
      await waitFor(() => expect(screen.getByRole('button', { name: /OCR へ渡す/ }).hasAttribute('disabled')).toBe(false));
    } else act(() => {
      if (change === 'roundtrip') { store().addTab(); store().setActiveTab(tabId); }
      else if (change === 'device') useCounterDeviceStore.setState({ dispatch: { deviceId: 'another-ipad', testMode: true } });
      else if (change === 'items') store().updateTabItem(tabId, 0, { grossWeight: '11' });
    });
  }
  it.each(['stable', 'roundtrip', 'session', 'device', 'items'])('入口のInvoice読戻しから%sまで同じcontinue intentだけを使う', async change => {
    const late = pending<{ data: typeof invoiceCustomer }>();
    const action = await openInvoiceCandidate(late.promise);
    fireEvent.click(action);
    await waitFor(() => expect(getCustomer).toHaveBeenCalledWith(candidate.id));
    expect(store().getTab(tabId)?.customerId).toBeUndefined();
    await expireInvoiceIntent(change);
    await act(async () => late.resolve({ data: invoiceCustomer }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store().getTab(tabId)?.customerId).toBe(candidate.id);
    if (change === 'stable') await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    else expect(request).not.toHaveBeenCalled();
  });
  it.each(['stable', 'roundtrip', 'session'])('Invoice確認のcallbackでも%s後にcontinue intentを新しく発行しない', async change => {
    const late = pending<{ data: typeof invoiceCustomer }>();
    const action = await openInvoiceCandidate(late.promise);
    fireEvent.click(action);
    await waitFor(() => expect(getCustomer).toHaveBeenCalledWith(candidate.id));
    await act(async () => late.resolve({ data: { ...invoiceCustomer, invoiceRegistration: 'T2222222222222' } }));
    const adopt = await screen.findByRole('button', { name: '選択した顧客を採用' });
    expect(request).not.toHaveBeenCalled();
    await expireInvoiceIntent(change);
    fireEvent.click(adopt);
    await act(async () => {});
    expect(store().getTab(tabId)?.customerId).toBe(candidate.id);
    if (change === 'stable') await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    else expect(request).not.toHaveBeenCalled();
  });
});

describe('PCの氏名訂正を明示保存・blurなしで本次印刷へ渡す',()=>{
  async function individualVisit(corporate=false){
    const person={id:38,name:'合成 OCR誤読',customerKind:corporate?'CORPORATE':'INDIVIDUAL',address:'合成住所',phone:'000-0000-0038'};
    store().updateTabFields(tabId,{customerId:38,customerName:person.name,plateNo:'0038',operatorName:'合成担当',customerInvoiceRegistration:'',slipType:'PURCHASE',pendingPlateRegion:'合成県',pendingPlateClass:'300',pendingPlateKana:'あ'});
    store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
    getCustomer.mockResolvedValue({data:person});getStatus.mockResolvedValue({data:{customerKind:'INDIVIDUAL',copied:true,verified:true}});
    const s={id:'name-correction-current',mode:'PURCHASE',pcTabKey:tabId,customerId:38,partyConfirmedCustomerId:38,plateNo:'0038',status:'IN_PROGRESS',step:'DETAILS',
      intakeId:55,profileConfirmedAt:'2026-10-02T13:00:00',signedAt:'2026-10-02T13:01:00',collectedAt:null,
      identityResolution:JSON.stringify({outcome:'ONE',customerId:38}),submittedJson:JSON.stringify({declared:{name:corporate?'合成 運転者':person.name,address:person.address,phone:person.phone,registrationKind:corporate?'CORPORATE':'INDIVIDUAL',...(corporate?{party:'CORPORATE',company:{name:person.name},contact:{id:77,name:'合成 運転者',phone:person.phone}}:{})}})};
    attach.mockImplementation(async (_sessionId,slipId)=>{A_SESSION.current={...A_SESSION.current,slipId};return {attempted:false};});
    A_SESSION.current=s;list.mockResolvedValue([s]);mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
    await act(async()=>{stripCallbacks.read!(s as never);});return s;
  }
  it('実入力で訂正して即実行した最新氏名と元の顧客ID・車号を正式保存し、新客を増やさない',async()=>{
    const s=await individualVisit();A_SESSION.current={...s,status:'COMPLETED',step:'DONE'};
    fireEvent.change(document.querySelector('[data-tour="customer-name"]')!,{target:{value:'合成 訂正123氏名'}});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
    expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerId:38,customerName:'合成 訂正123氏名',plateNo:'0038',counterSessionId:'name-correction-current'}));
    expect(customerCreate).not.toHaveBeenCalled();
    expect(store().getTab(tabId)).toMatchObject({customerId:38,customerName:'合成 訂正123氏名',plateNo:'0038',pendingPlateRegion:'合成県',pendingPlateClass:'300',pendingPlateKana:'あ'});
  });
  it('收下の遅い資料埋戻し中に実入力した訂正を旧申告名へ戻さない',async()=>{
    const s=await individualVisit();const slow=pending<{data:Record<string,unknown>}>();fillDeclared.mockReturnValueOnce(slow.promise);
    act(()=>store().updateTabFields(tabId,{savedSlipId:222}));
    A_SESSION.current={...s,collectedAt:'2026-10-02T13:02:00'};
    act(()=>{stripCallbacks.collected!(A_SESSION.current as never);});
    await waitFor(()=>expect(fillDeclared).toHaveBeenCalled());
    fireEvent.change(document.querySelector('[data-tour="customer-name"]')!,{target:{value:'合成 後から訂正'}});
    await act(async()=>{slow.resolve({data:{filled:[],kept:[],customer:{}}});await slow.promise;});
    await waitFor(()=>expect(attach).toHaveBeenCalledWith(s.id,222,null));
    expect(store().getTab(tabId)).toMatchObject({customerId:38,customerName:'合成 後から訂正',plateNo:'0038'});
  });
  it('タブを描画し直しても本次の氏名訂正を失わず即印刷できる',async()=>{
    const s=await individualVisit();fireEvent.change(document.querySelector('[data-tour="customer-name"]')!,{target:{value:'合成 タブ復帰後の訂正'}});
    cleanup();mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
    await act(async()=>{stripCallbacks.read!(s as never);});A_SESSION.current={...s,status:'COMPLETED',step:'DONE'};
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
    expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerId:38,customerName:'合成 タブ復帰後の訂正',plateNo:'0038'}));
  });
  it('法人のPC最終入力はIME入力中・focusありでも即印刷し、会社IDを保って運転者名へ戻さない',async()=>{
    const s=await individualVisit(true);A_SESSION.current={...s,status:'COMPLETED',step:'DONE'};
    const input=document.querySelector('[data-tour="customer-name"]')! as HTMLInputElement;
    input.focus();fireEvent.compositionStart(input);fireEvent.change(input,{target:{value:'合成 最後入力法人123'}});fireEvent.compositionEnd(input);
    expect(document.activeElement).toBe(input);fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
    expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerId:38,customerName:'合成 最後入力法人123',plateNo:'0038'}));
    expect(customerCreate).not.toHaveBeenCalled();
  });
  it('現受付のない文字変更は既存の新客入力へ進み、別人の顧客IDを保持しない',async()=>{
    mount();fireEvent.change(document.querySelector('[data-tour="customer-name"]')!,{target:{value:'合成 別の新客'}});
    expect(store().getTab(tabId)).toMatchObject({customerId:undefined,customerName:'合成 別の新客'});
  });

  it('氏名の明示クリアは文字訂正と分け、顧客IDと更正來源を外して本次車号を保つ',async()=>{
    await individualVisit();const input=document.querySelector('[data-tour="customer-name"]')!;
    const clear=input.parentElement!.querySelector('button[title]:last-of-type');expect(clear).not.toBeNull();
    fireEvent.mouseDown(clear!);
    expect(store().getTab(tabId)).toMatchObject({customerId:undefined,customerName:'',plateNo:'0038'});
    expect(store().getTab(tabId)?.counterNameCorrection).toBeUndefined();
  });

});


it('初回の手入力を本人確認・署名・収下した後はOCRの選択待ち下書きへ戻さず新客保存とPDFへ進む', async () => {
  store().updateTabFields(tabId,{customerId:undefined,customerName:'合成 手入力初来店',plateNo:'0038',operatorName:'合成担当',customerInvoiceRegistration:'',slipType:'PURCHASE'});
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
  const manual={id:'manual-first',mode:'PURCHASE',pcTabKey:tabId,plateNo:'0038',status:'IN_PROGRESS',step:'DETAILS',
    profileConfirmedAt:'2026-10-02T12:00:00',signedAt:'2026-10-02T12:01:00',collectedAt:'2026-10-02T12:02:00',
    submittedJson:JSON.stringify({declarationSource:{kind:'MANUAL'},declared:{name:'合成 手入力初来店',address:'合成住所三丁目',phone:'000-0000-0088',age:40,registrationKind:'PERSONAL'}})};
  A_SESSION.current=manual;getStatus.mockResolvedValue({data:{copied:false,verified:false}});list.mockResolvedValue([manual]);
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(manual as never);});
  await act(async()=>{stripCallbacks.collected!(manual as never);});
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(customerCreate).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
  expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerId:88,counterSessionId:'manual-first',slipType:'PURCHASE'}));
  expect(attach).toHaveBeenCalledWith('manual-first',222,null);
  expect(customerCreate.mock.calls[0][0]).not.toHaveProperty('verified');
  expect(toastError).not.toHaveBeenCalledWith(expect.stringContaining('証明書とお客様の照合'));
});

it('正常PROFILEを含む実サーバの手入力完了DTOで、草稿へ落とさず新客・正式伝票・本次署名PDFを保存する', async()=>{
  const manual={...manualServerDto,pcTabKey:tabId};
  const declared=JSON.parse(manual.submittedJson).declared;
  store().updateTabFields(tabId,{customerId:undefined,customerName:declared.name,plateNo:manual.plateNo,operatorName:'合成担当',customerInvoiceRegistration:'',slipType:'PURCHASE'});
  store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
  A_SESSION.current=manual;getStatus.mockResolvedValue({data:{copied:false,verified:false}});list.mockResolvedValue([manual]);
  mount();await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
  await act(async()=>{stripCallbacks.read!(manual as never);});
  await act(async()=>{stripCallbacks.collected!(manual as never);});
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await waitFor(()=>expect(customerCreate).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
  expect(slipCreate).toHaveBeenCalledWith(expect.objectContaining({customerId:88,counterSessionId:manual.id,slipType:'PURCHASE'}));
  expect(attach).toHaveBeenCalledWith(manual.id,222,null);
  expect(customerCreate.mock.calls[0][0]).not.toHaveProperty('verified');
  expect(toastError).not.toHaveBeenCalledWith(expect.stringContaining('証明書とお客様の照合'));
});


describe('証明書のお客様を操作員が明示的に選び直す', () => {
  const original = { id: 1, name: '合成旧客', plateNo: '1111', customerKind: 'INDIVIDUAL' };
  const chosen = { id: 2, name: '合成証明書客', plateNo: '8888', customerKind: 'INDIVIDUAL',
    plateRegion: '主档地域', plateClass: '500', plateKana: 'あ' };
  const sha = 'a'.repeat(64);
  const context = (expectedPcCustomerId: number | null) => ({ sessionId: 'document-choice', pcTabKey: tabId,
    intakeId: 55, intakeSha256: sha, expectedPcCustomerId });
  async function openChoice(selected: number | null = null, legacy = false, blocked = false) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 16, y: 80, left: 16, top: 80,
      right: 416, bottom: 116, width: 400, height: 36, toJSON: () => ({}) });
    store().updateTabFields(tabId, { customerId: selected ?? undefined, customerName: selected ? original.name : '',
      plateNo: '9539', pendingPlateRegion: '人工地域', pendingPlateClass: '', pendingPlateKana: 'ら',
      visitPlateDetailEdits: { region: true, class: true, kana: true } });
    store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '10', unitPrice: '100' });
    getStatus.mockResolvedValue({ data: { customerKind: 'INDIVIDUAL', copied: false } });
    getCustomer.mockImplementation(async (id: number) => ({ data: id === 1 ? original : { ...chosen, id } }));
    vi.mocked(customerApi.search).mockResolvedValue({ data: { data: [chosen], totalCount: 1 } } as never);
    A_SESSION.current = { id: 'document-choice', pcTabKey: tabId, mode: 'PURCHASE', receptionMode: 'STANDARD',
      status: 'IN_PROGRESS', step: 'PROFILE', plateNo: '9539', intakeId: 55, partyProfileConfirmed: true,
      submittedJson: JSON.stringify({ declared: { name: chosen.name, phone: '0000000002' } }),
      identityResolution: JSON.stringify(legacy ? { outcome: 'NOT_FOUND', candidates: [], hints: [2] }
        : { outcome: 'AMBIGUOUS', candidates: [2, 3], hints: [] }) };
    if (blocked) A_SESSION.current = { ...A_SESSION.current, customerId: selected, partyConfirmedCustomerId: selected,
      identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', candidates: [1, 2], pickedCustomerId: selected,
        documentResolution: { state: 'NEEDS_CHOICE', intakeId: 55, intakeSha256: sha, reason: '合成確認待ち' },
        operatorChoiceCandidateIds: [1], operatorChoiceRecheckRequired: true }) };
    list.mockResolvedValue([A_SESSION.current]);
    choiceGet.mockReset().mockImplementation(async () => context(selected));
    choicePost.mockReset().mockImplementation(async (_id, body) => {
      A_SESSION.current = { ...A_SESSION.current, customerId: body.chosenCustomerId,
        identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', candidates: [body.chosenCustomerId],
          pickedCustomerId: body.chosenCustomerId, operatorChoiceRecheckRequired: true }) };
      return context(body.chosenCustomerId);
    });
    mount();
    // 区に文字枠は無い（大王 10-08 最終指示）: 候補の確認は主釦（詳細を開く）から
    fireEvent.click(await screen.findByTestId('counter-strip-details-open', undefined, { timeout: 4000 }));
    // 証件の核対が必要で候補が 1 人（本番で枠に切れて押せなかった形）: 主釦 1 クリックで核対の窓が開く
    if (blocked) await screen.findByTestId('counter-document-choice-confirm', undefined, { timeout: 4000 });
    else await screen.findAllByTestId('counter-strip-candidate');
  }
  async function reviewBlocked() {
    expect(choicePost).not.toHaveBeenCalled();
    return screen.findByTestId('counter-document-choice-confirm');
  }
  it('入力済み同一客を今回の証明書で確定し、手入力・車両・支払・品目を保持する', async () => {
    await openChoice(1, false, true);
    act(() => store().updateTabFields(tabId, { customerName: '合成手入力更正', paymentMethod: 'TRANSFER',
      counterNameCorrection: { sessionId: 'document-choice', customerId: 1, plateNo: '9539', resetAt: store().getTab(tabId)?.counterResetAt ?? 0 } }));
    const before = structuredClone(store().getTab(tabId)!);
    fireEvent.click(await reviewBlocked());
    await waitFor(() => expect(choicePost).toHaveBeenCalledWith('document-choice', {
      pcTabKey: tabId, intakeId: 55, intakeSha256: sha, expectedPcCustomerId: 1, chosenCustomerId: 1,
    }));
    await waitFor(() => expect(readSession.mock.calls.length).toBeGreaterThan(1));
    const after = store().getTab(tabId)!;
    for (const field of ['customerName', 'counterNameCorrection', 'plateNo', 'pendingPlateRegion', 'pendingPlateClass',
      'pendingPlateKana', 'visitPlateDetailEdits', 'paymentMethod', 'slipType', 'items'] as const) expect(after[field]).toEqual(before[field]);
    expect(request).not.toHaveBeenCalled(); expect(attach).not.toHaveBeenCalled();
  });
  it('表示した証明書とGETのSHAが異なればPOSTせず、核対窓で失敗理由を示す', async () => {
    await openChoice(1, false, true);
    choiceGet.mockResolvedValueOnce({ ...context(1), intakeSha256: 'b'.repeat(64) });
    fireEvent.click(await reviewBlocked());
    await screen.findByRole('alert');
    expect(choicePost).not.toHaveBeenCalled(); expect(store().getTab(tabId)?.customerId).toBe(1);
    expect(attach).not.toHaveBeenCalled();
  });
  it('同源NEEDS_CHOICEは氏名・品目・選択客が揃っても正式印刷せず草稿を保持する', async () => {
    await openChoice(1, false, true);
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(() => expect(draftCreate).toHaveBeenCalledTimes(1));
    expect(slipCreate).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    expect(store().getTab(tabId)?.items[0].productName).toBe('合成鉄');
    expect(store().getTab(tabId)?.serverDraftId).toBe(333);
  });
  it.each(['save', 'print'])('SAVED未編集の%s快路でも当前NEEDSをfresh確認し止める', async action => {
    await openChoice(1, false, true);
    act(() => store().updateTabFields(tabId, { savedSlipId: 222, savedSlipNo: 100222, slipStatus: 'SAVED', isDirty: false }));
    const reads = readSession.mock.calls.length;
    if (action === 'save') fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    else fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(() => expect(readSession.mock.calls.length).toBeGreaterThan(reads));
    await waitFor(() => expect(store().getTab(tabId)?.hasError).toBe(true));
    expect(printPdf).not.toHaveBeenCalled(); expect(slipUpdate).not.toHaveBeenCalled();
    expect(store().getTab(tabId)?.savedSlipId).toBe(222);
  });
  it('通常SAVED未編集はfresh確認後に再保存・区分確認へ回らない', async () => {
    await openChoice(1, false, true);
    A_SESSION.current = { ...A_SESSION.current, identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 1, pickedCustomerId: 1 }) };
    act(() => store().updateTabFields(tabId, { savedSlipId: 222, savedSlipNo: 100222, slipStatus: 'SAVED', isDirty: false,
      customerIsSalesPartner: true }));
    const reads = readSession.mock.calls.length;
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(readSession.mock.calls.length).toBeGreaterThan(reads));
    expect(store().getTab(tabId)?.hasError).toBe(false);
    expect(slipUpdate).not.toHaveBeenCalled(); expect(collect).not.toHaveBeenCalled();
    expect(screen.queryByText('販売に切り替える')).toBeNull();
  });
  function pick() { fireEvent.click(screen.getAllByTestId('counter-strip-candidate')[0]); }
  async function pickFromName() {
    fireEvent.click(await screen.findByRole('button', { name: 'お客様を選び直す' }));
    const input = document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')!;
    fireEvent.focus(input);fireEvent.click(input);
    fireEvent.mouseDown(await screen.findByRole('button', { name: '合成証明書客を選択' }));
    // 車号の食い違いは止めずにこの 1 枚だけ打った車号で選ぶ（大王 10-12「直接选中，不拦」）＝旧「今回だけ」と同じ
  }
  it('未選択の候補釦はnull CASでPOSTし、信頼できる成功と最新受付の読戻し後に選ぶ', async () => {
    await openChoice();
    const posted = pending<ReturnType<typeof context>>();choicePost.mockReturnValueOnce(posted.promise);
    const rows = structuredClone(store().getTab(tabId)!.items);
    pick();
    await waitFor(() => expect(choicePost).toHaveBeenCalledWith('document-choice', {
      pcTabKey: tabId, intakeId: 55, intakeSha256: sha, expectedPcCustomerId: null, chosenCustomerId: 2,
    }));
    expect(store().getTab(tabId)?.customerId).toBeUndefined();
    const reads = readSession.mock.calls.length;
    A_SESSION.current = { ...A_SESSION.current, customerId: 2,
      identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', candidates: [2], pickedCustomerId: 2, operatorChoiceRecheckRequired: true }) };
    await act(async () => posted.resolve(context(2)));
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(2));
    expect(readSession.mock.calls.length).toBeGreaterThan(reads);
    expect(store().getTab(tabId)).toMatchObject({ plateNo: '9539', pendingPlateRegion: '人工地域', pendingPlateClass: '', pendingPlateKana: 'ら' });
    expect(store().getTab(tabId)?.items).toEqual(rows);
    expect(request).not.toHaveBeenCalled();expect(attach).not.toHaveBeenCalled();
  });
  it('食い違いの選び直し→実際の名前候補→今回だけ9539も同じサーバー門を通す', async () => {
    await openChoice(1);
    await pickFromName();
    await waitFor(() => expect(choicePost).toHaveBeenCalledWith('document-choice', {
      pcTabKey: tabId, intakeId: 55, intakeSha256: sha, expectedPcCustomerId: 1, chosenCustomerId: 2,
    }));
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(2));
    expect(store().getTab(tabId)).toMatchObject({ plateNo: '9539', pendingPlateRegion: '人工地域', pendingPlateClass: '', pendingPlateKana: 'ら' });
    expect(attach).not.toHaveBeenCalled();expect(request).not.toHaveBeenCalled();
  });
  it.each(['clear-name', 'type-name', 'same-plate'])('現在の証明書更正で%sしても本次車牌を消さず送信しない', async action => {
    await openChoice(1);
    fireEvent.click(await screen.findByRole('button', { name: 'お客様を選び直す' }));
    putPlate.mockClear();
    const input = document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')!;
    if (action === 'clear-name') {
      const clear = input.parentElement!.querySelector<HTMLButtonElement>('button[title]:not([data-entry-action])');
      expect(clear).not.toBeNull();fireEvent.mouseDown(clear!);
    } else if (action === 'type-name') fireEvent.change(input, { target: { value: '合成証明書' } });
    else fireEvent.change(document.querySelector<HTMLInputElement>('input[data-tour="plate-no"]')!, { target: { value: '９５３９' } });
    expect(store().getTab(tabId)).toMatchObject({ plateNo: '9539', pendingPlateRegion: '人工地域', pendingPlateClass: '', pendingPlateKana: 'ら' });
    await act(async () => { await Promise.resolve(); });
    expect(putPlate).not.toHaveBeenCalled();
    expect(choicePost).not.toHaveBeenCalled();expect(request).not.toHaveBeenCalled();
  });
  it('証明書更正中でも別の車号へ変えたら旧車牌を持ち越さない', async () => {
    await openChoice(1);
    fireEvent.click(await screen.findByRole('button', { name: 'お客様を選び直す' }));
    fireEvent.change(document.querySelector<HTMLInputElement>('input[data-tour="plate-no"]')!, { target: { value: '9876' } });
    expect(store().getTab(tabId)).toMatchObject({ plateNo: '9876', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' });
    expect(choicePost).not.toHaveBeenCalled();
  });
  // Q-20261008-06（大王 2026-10-08）: 姓名×は「人」だけを外す。車牌詳情は車両の属性なので残す
  // （旧口径「通常の顧客名クリアは車牌詳情も空にする」を置き換え）。受付の再選択 POST は引き続き発行しない
  it('通常の顧客名クリアは客だけ外し、車牌詳情は残す（再選択 POST も出さない）', async () => {
    await openChoice(1);
    act(() => { store().updateTabFields(tabId, { pendingPlateRegion: '品川', pendingPlateClass: '300', pendingPlateKana: 'あ' }); });
    const input = document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')!;
    fireEvent.mouseDown(input.parentElement!.querySelector<HTMLButtonElement>('button[title]:not([data-entry-action])')!);
    expect(store().getTab(tabId)).toMatchObject({ customerName: '', pendingPlateRegion: '品川', pendingPlateClass: '300', pendingPlateKana: 'あ' });
    expect(store().getTab(tabId)?.customerId).toBeUndefined();
    expect(choicePost).not.toHaveBeenCalled();
  });
  it('可信重選POST失敗時は確認条の旧宛先を成功名に変えない', async () => {
    await openChoice(1);
    const before = screen.getByTestId('counter-strip-who').textContent;
    choicePost.mockRejectedValueOnce(new Error('合成失敗'));
    await pickFromName();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(screen.getByTestId('counter-strip-who').textContent).toBe(before);
  });
  it('可信重選成功後は当受付の確認条を選んだ名前へ更新する', async () => {
    let poll: (() => void) | undefined;
    const nativeInterval = globalThis.setInterval;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 1500 && typeof handler === 'function') {
        poll = handler as () => void;
        return nativeInterval(() => {}, delay);
      }
      return nativeInterval(handler, delay, ...args);
    }) as typeof setInterval);
    await openChoice(1);
    expect(screen.getByTestId('counter-strip-who').textContent).not.toContain(`「${chosen.name}」`);
    await pickFromName();
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(2));
    await waitFor(() => expect(screen.getByTestId('counter-strip-who').textContent).toContain(chosen.name));
    expect(poll).toBeDefined();
    const delayed = pending<typeof A_SESSION.current>();
    readSession.mockReturnValueOnce(delayed.promise);
    await act(async () => { poll!(); });
    // Poll待機中も、信頼済み更正の宛先を失わない。
    expect(screen.getByTestId('counter-strip-who').textContent).toContain(chosen.name);
    await act(async () => delayed.resolve(A_SESSION.current));
    // 宛先は摘要に出さず、読み上げ用の本文として常に DOM に在る（押した時点の宛先を名乗る）。
    expect(screen.getByTestId('counter-strip-who').textContent).toContain(chosen.name);
    // 大王 2026-10-08 最終指示: 候補を選び終えれば手を動かす状態ではなくなり、主釦は普通の「OCR へ渡す」に戻る（詳細釦は出ない）
    expect(screen.queryByTestId('counter-strip-details-open')).toBeNull();
    expect(screen.getByTestId('counter-strip-who').textContent).toContain(chosen.name);
    expect(screen.getByTestId('counter-strip-who').textContent).not.toContain(original.name);
    expect(attach).not.toHaveBeenCalled();expect(request).not.toHaveBeenCalled();
  });
  it.each(['get', 'post'])('%sの409失敗では見せかけの選択もattach回退もせず、明示的に再試行できる', async stage => {
    await openChoice();
    const error = Object.assign(new Error('synthetic changed'), { response: { status: 409,
      data: { code: 'COUNTER_DOCUMENT_CHOICE_CHANGED', message: '合成証明書が変わりました' } } });
    (stage === 'get' ? choiceGet : choicePost).mockRejectedValueOnce(error);
    pick();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(store().getTab(tabId)?.customerId).toBeUndefined();expect(attach).not.toHaveBeenCalled();
    const firstCalls = choicePost.mock.calls.length;
    await act(async () => { await Promise.resolve(); });
    expect(choicePost).toHaveBeenCalledTimes(firstCalls);
    pick();await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(2));
    expect(choiceGet).toHaveBeenCalledTimes(2);
  });
  it.each(['get', 'post'])('サーバー%sの受付/証明書版が違えば選択を反映しない', async stage => {
    await openChoice();
    (stage === 'get' ? choiceGet : choicePost).mockResolvedValueOnce({ ...context(stage === 'get' ? null : 2), intakeId: 999 });
    pick();await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(store().getTab(tabId)?.customerId).toBeUndefined();
    if (stage === 'get') expect(choicePost).not.toHaveBeenCalled();
    expect(attach).not.toHaveBeenCalled();
  });
  it('POST応答が別SHAなら新しい証明書の選択として扱わない', async () => {
    await openChoice();choicePost.mockResolvedValueOnce({...context(2),intakeSha256:'b'.repeat(64)});
    pick();await waitFor(()=>expect(toastError).toHaveBeenCalled());
    expect(store().getTab(tabId)?.customerId).toBeUndefined();expect(attach).not.toHaveBeenCalled();
  });
  it('POST成功後のfresh受付が別人ならlocal選択を成功表示しない', async () => {
    await openChoice();choicePost.mockImplementationOnce(async()=>{
      A_SESSION.current={...A_SESSION.current,customerId:3};return context(2);
    });
    pick();await waitFor(()=>expect(toastError).toHaveBeenCalled());
    expect(store().getTab(tabId)?.customerId).toBeUndefined();expect(attach).not.toHaveBeenCalled();
  });
  it('署名段の強候補は通常local選択へ回退しない', async () => {
    await openChoice();act(()=>{A_SESSION.current={...A_SESSION.current,step:'SIGNATURE'};stripCallbacks.read?.(A_SESSION.current as never);});
    pick();await waitFor(()=>expect(toastError).toHaveBeenCalled());
    expect(store().getTab(tabId)?.customerId).toBeUndefined();expect(choicePost).not.toHaveBeenCalled();expect(attach).not.toHaveBeenCalled();
  });
  it.each(['get', 'post'])('サーバー%s待機中のA→B→Aは旧選択を復活させない', async stage => {
    await openChoice();
    const late = pending<ReturnType<typeof context>>();(stage === 'get' ? choiceGet : choicePost).mockReturnValueOnce(late.promise);
    pick();await waitFor(() => expect(stage === 'get' ? choiceGet : choicePost).toHaveBeenCalledTimes(1));
    act(() => { store().addTab();store().setActiveTab(tabId); });
    await act(async () => late.resolve(context(stage === 'get' ? null : 2)));
    expect(store().getTab(tabId)?.customerId).toBeUndefined();
    if (stage === 'get') expect(choicePost).not.toHaveBeenCalled();
  });
  it.each(['device', 'session', 'customer', 'intake'])('GET待機中に%sが変われば旧候補をPOSTしない', async change => {
    await openChoice();
    const late = pending<ReturnType<typeof context>>();choiceGet.mockReturnValueOnce(late.promise);
    pick();await waitFor(() => expect(choiceGet).toHaveBeenCalledTimes(1));
    act(() => {
      if (change === 'device') useCounterDeviceStore.setState({ dispatch: { deviceId: 'other-ipad', testMode: true } });
      else if (change === 'customer') store().updateTabFields(tabId, { customerId: 3, customerName: '合成別客' });
      else if (change === 'intake') stripCallbacks.read?.({ ...A_SESSION.current, intakeId: 56 } as never);
      else announceCounterRestart({ tabId, sessionId: 'replacement-choice', oldSessionId: 'document-choice',
        deviceId: 'test-ipad', who: '別受付', managementOnly: false });
    });
    await act(async () => late.resolve(context(null)));
    expect(choicePost).not.toHaveBeenCalled();
    expect(store().getTab(tabId)?.customerId).toBe(change === 'customer' ? 3 : undefined);
  });
  it('姓だけの以前の客の候補は既存のlocal選択を保ち新しい証明書門を使わない', async () => {
    await openChoice(null, true);pick();
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(2));
    expect(choiceGet).not.toHaveBeenCalled();expect(choicePost).not.toHaveBeenCalled();
  });
  it.each(['reset', 'roundtrip', 'receipt', 'cancel'])('明示的な選び直し後%sで旧intentを捨て、普通の新選択を阻止しない', async change => {
    await openChoice(1);
    fireEvent.click(screen.getByRole('button', { name: 'お客様を選び直す' }));
    act(() => {
      if (change === 'reset') store().resetTabToNew(tabId, '合成担当');
      else if (change === 'roundtrip') { store().addTab();store().setActiveTab(tabId); }
      else if (change === 'receipt') announceCounterRestart({ tabId, sessionId: 'replacement-choice', oldSessionId: 'document-choice',
        deviceId: 'test-ipad', who: '別受付', managementOnly: false });
      else { A_SESSION.current = { ...A_SESSION.current, status: 'CANCELLED' };stripCallbacks.read?.(A_SESSION.current as never); }
    });
    const input = document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')!;
    if (change === 'reset') fireEvent.change(input, { target: { value: '合成証明書客' } });
    fireEvent.focus(input);fireEvent.click(input);
    fireEvent.mouseDown(await screen.findByRole('button', { name: '合成証明書客を選択' }));
    // 車号の食い違いは止めずに選ぶ（大王 10-12「直接选中，不拦」）
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(2));
    expect(choiceGet).not.toHaveBeenCalled();expect(choicePost).not.toHaveBeenCalled();
  });
  it('二重クリックは在途POSTを繰り返さず、失敗後の次のクリックだけ再試行する', async () => {
    await openChoice();const late=pending<ReturnType<typeof context>>();choicePost.mockReturnValueOnce(late.promise);
    pick();await waitFor(()=>expect(choicePost).toHaveBeenCalledTimes(1));pick();
    expect(choiceGet).toHaveBeenCalledTimes(1);expect(choicePost).toHaveBeenCalledTimes(1);
    await act(async()=>late.reject(new Error('合成回線失敗')));await waitFor(()=>expect(toastError).toHaveBeenCalled());
    expect(store().getTab(tabId)?.customerId).toBeUndefined();pick();await waitFor(()=>expect(store().getTab(tabId)?.customerId).toBe(2));
    expect(choicePost).toHaveBeenCalledTimes(2);
  });
  it('ただの顧客検索は証明書choiceを自動で変更しない', async () => {
    await openChoice(1);fireEvent.click(screen.getByTestId('counter-mismatch-ok'));
    const input = document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')!;
    fireEvent.focus(input);fireEvent.click(input);
    fireEvent.mouseDown(await screen.findByRole('button', { name: '合成証明書客を選択' }));
    // 車号の食い違いは止めずにこの 1 枚だけ打った車号で選ぶ（大王 10-12「直接选中，不拦」）＝旧「今回だけ」と同じ
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(2));
    expect(choiceGet).not.toHaveBeenCalled();expect(choicePost).not.toHaveBeenCalled();
  });
});

describe('stored front PC dispatch hook',()=>{
 function storedReceipt(sessionId:string,pcTabKey:string){
  const tab=store().getTab(pcTabKey)!;
  return {sessionId,pcTabKey,deviceId:'test-ipad',customerId:tab.customerId,testMode:true,
   vehicle:{plateNo:tab.plateNo||'',plateRegion:tab.pendingPlateRegion||'',plateClass:tab.pendingPlateClass||'',plateKana:tab.pendingPlateKana||''},
   eligible:true,reason:null,accountSelectionVersion:'account',vehicleVersion:'vehicle',sourceDocumentId:41,sourceVersion:'a'.repeat(64),
   expiryState:'UNKNOWN',expiresOn:null,requiresSamePersonConfirmation:true,requiresNewSignature:true,canRescan:true,historicalBasis:'STORED_REVIEWED_FRONT'};
 }
 function personal(){getStatus.mockResolvedValue({data:{customerKind:'INDIVIDUAL',copied:true}});}
 it('dispatch remains one session and needs explicit staff adoption without rewriting order data',async()=>{
  personal();storedFrontGet.mockImplementation(async(id,tab)=>storedReceipt(id,tab));
  storedFrontAdopt.mockImplementation(async(id,p)=>({...p,schemaVersion:1,sessionId:id,newIntakeId:77,newIntakeVersion:'b'.repeat(64),
    sourceImageDigest:'c'.repeat(64),reusedStoredDocument:true,scannedToday:false,historicalBasis:'STORED_REVIEWED_FRONT',adoptedByOperatorId:1,adoptedAt:'2026-10-04T02:00:00'}));
  /* Q-17（大王 2026-10-07）: 厳密に使える旧写しは選んだ時点で自動採用する。採用の応答を保留して、その間の置き場所を確かめる */
  const hold=pending<unknown>();const realAdopt=storedFrontAdopt.getMockImplementation()!;
  storedFrontAdopt.mockImplementation(async(id,p)=>{await hold.promise;return realAdopt(id,p);});
  const before=structuredClone(store().getTab(tabId)!);
  mount();await handoff();await waitFor(()=>expect(storedFrontAdopt).toHaveBeenCalledTimes(1));
  /* 🔴 採用の応答を待つ間も帯を描かない（大王 2026-11-25・最高指示 111: 客区が撑高→縮む） */
  expect(screen.queryByTestId('stored-front-strip')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  expect(storedFrontAdopt.mock.calls[0][1]).toMatchObject({automatic:true});
  /* 長引いたら今ある小札の字で言う（黙らない・高さは使わない）。採用したら消す */
  await waitFor(()=>expect(screen.getByTestId('launcher-stored-front-pending').textContent).toBe('adopting'),{timeout:3000});
  expect(screen.queryByTestId('stored-front-strip')).toBeNull();
  await act(async()=>hold.resolve(undefined));
  await waitFor(()=>expect(screen.queryByTestId('launcher-stored-front-pending')).toBeNull());
  await waitFor(()=>expect(screen.queryByTestId('stored-front-strip')).toBeNull());
  expect(storedFrontAdopt).toHaveBeenCalledTimes(1);
  /* 裁定 337（大王 2026-11-27・D 稿 SH3rsGDV）: PC は「この方は証明書不要」を 4 秒の浮き字で言う */
  expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('証明書不要'),{duration:COUNTER_NO_ID_PC_TOAST_MS});
  const after=store().getTab(tabId)!;
  expect(after.customerId).toBe(before.customerId);expect(after.items).toEqual(before.items);
  expect(after.plateNo).toBe(before.plateNo);expect(after.paymentMethod).toBe(before.paymentMethod);
 });
 it.each(['customer','region','class','kana','reset'])('late qualification after %s switch cannot offer or post adoption',async change=>{
  personal();const wait=pending<unknown>();storedFrontGet.mockReturnValue(wait.promise);mount();await handoff();
  await waitFor(()=>expect(storedFrontGet).toHaveBeenCalledTimes(1));
  const args=storedFrontGet.mock.calls[0];const receipt=storedReceipt(args[0],args[1]);
  act(()=>{
   if(change==='reset')store().resetTabToNew(tabId,'合成担当');
   else store().updateTabFields(tabId,change==='customer'?{customerId:88,customerName:'合成別人'}:
    change==='region'?{pendingPlateRegion:'品川'}:change==='class'?{pendingPlateClass:'500'}:{pendingPlateKana:'あ'});
  });
  await act(async()=>wait.resolve(receipt));
  expect(screen.queryByRole('button',{name:'写真を見て・同じ方です'})).toBeNull();
  expect(storedFrontAdopt).not.toHaveBeenCalled();
 });
 it.each(['customer','region','class','kana','reset','tab'])('late adoption after %s switch cannot show success or rewrite the destination',async change=>{
  personal();storedFrontGet.mockImplementation(async(id,tab)=>storedReceipt(id,tab));
  const late=pending<unknown>();storedFrontAdopt.mockReturnValue(late.promise);
  mount();await handoff(); // 自動採用（Q-17）が送る。待つ間は帯を描かない
  await waitFor(()=>expect(storedFrontAdopt).toHaveBeenCalledTimes(1));
  const [id,p]=storedFrontAdopt.mock.calls[0];
  const proof={...p,schemaVersion:1,sessionId:id,newIntakeId:77,newIntakeVersion:'b'.repeat(64),sourceImageDigest:'c'.repeat(64),
   reusedStoredDocument:true,scannedToday:false,historicalBasis:'STORED_REVIEWED_FRONT',adoptedByOperatorId:1,adoptedAt:'2026-10-04T02:00:00'};
  act(()=>{
   if(change==='reset')store().resetTabToNew(tabId,'合成担当');
   else if(change==='tab')store().addTab();
   else store().updateTabFields(tabId,change==='customer'?{customerId:88,customerName:'合成別人'}:
    change==='region'?{pendingPlateRegion:'品川'}:change==='class'?{pendingPlateClass:'500'}:{pendingPlateKana:'あ'});
  });
  const destination=structuredClone(store().getTab(store().activeTabId)!);
  vi.mocked(toast.success).mockClear();
  await act(async()=>late.resolve(proof));
  expect(toast.success).not.toHaveBeenCalled();
  expect(store().getTab(store().activeTabId)?.customerId).toBe(destination.customerId);
  expect(store().getTab(store().activeTabId)?.items).toEqual(destination.items);
  expect(storedFrontAdopt).toHaveBeenCalledTimes(1);
 });
 it('an unknown adoption stays inline until the original GET proves success without another POST',async()=>{
  personal();storedFrontGet.mockImplementation(async(id,tab)=>storedReceipt(id,tab));
  storedFrontAdopt.mockRejectedValue(new Error('synthetic lost response'));
  mount();await handoff(); // 自動採用（Q-17）が送り、応答が失われる
  await waitFor(()=>expect(screen.getByTestId('stored-front-title').textContent).toContain('採用できたか確認できません'));
  // 人が決める帯は顧客カードの中の全幅の行（弾窗ではない）。🔴 識別の行（下端揃えの車号・名前・釦）の中には置かない ——
  // 中に置くと出た瞬間に列が伸び、車号と右の釦が一緒に下へ跳ぶ（大王 2026-11-25・最高指示 111）
  const nameInput=document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')!;
  const strip=screen.getByTestId('stored-front-strip');
  const identity=nameInput.closest<HTMLElement>('.entry-form__identity')!;
  /* PC は顧客欄の下の浮き層。客区の流れにも identity にも入れない（明細を 64〜76px 押し下げた・2026-11-27） */
  expect(identity.contains(strip)).toBe(false);
  expect(screen.getByTestId('counter-pc-float-cards').contains(strip)).toBe(true);
  expect(inFlowBelowNameRow()).toEqual([]);
  expect(strip.className).not.toMatch(/(^|\s)mt-/);
  expect(screen.queryByRole('button',{name:'写真を見て・同じ方です'})).toBeNull();
  const [id,p]=storedFrontAdopt.mock.calls[0];
  storedFrontGet.mockResolvedValue({...storedReceipt(id,tabId),alreadyAdopted:true,adoption:{...p,schemaVersion:1,sessionId:id,
   newIntakeId:77,newIntakeVersion:'b'.repeat(64),sourceImageDigest:'c'.repeat(64),reusedStoredDocument:true,scannedToday:false,
   historicalBasis:'STORED_REVIEWED_FRONT',adoptedByOperatorId:1,adoptedAt:'2026-10-04T02:00:00'}});
  fireEvent.click(within(screen.getByTestId('stored-front-strip')).getByRole('button',{name:'再確認'}));
  await waitFor(()=>expect(screen.queryByTestId('stored-front-strip')).toBeNull());
  expect(storedFrontAdopt).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledTimes(2); // original handoff and verified adoption only
 });
 it('corporate dispatch keeps its original scan and contact flow without personal qualification',async()=>{
  mount();await handoff();await waitFor(()=>expect(request).toHaveBeenCalledTimes(1));expect(storedFrontGet).not.toHaveBeenCalled();
 });
});

describe('前のお客様の確認画面が iPad に出たまま（409 IPAD_RESIDENT・大王 2026-10-06「直到 PC 关闭」）', () => {
  const resident = () => ({ response: { status: 409, data: { code: 'IPAD_RESIDENT', residentSessionId: 'prev-1' } } });
  beforeEach(() => { closeIpad.mockReset(); });
  it('自動では譲らない: 確認の窓を出し、「やめる」なら閉じない・渡さない', async () => {
    request.mockRejectedValueOnce(resident());
    mount(); await handoff();
    expect(await screen.findByText('前のお客様の画面を閉じて渡しますか？')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    await waitFor(() => expect(screen.queryByText('前のお客様の画面を閉じて渡しますか？')).toBeNull());
    expect(closeIpad).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('「閉じて渡す」なら前の受付を閉じてから渡し直す（順序: 閉じる → 渡す）', async () => {
    request.mockRejectedValueOnce(resident()).mockResolvedValueOnce('next-session');
    closeIpad.mockResolvedValue(undefined);
    mount(); await handoff();
    fireEvent.click(await screen.findByRole('button', { name: '閉じて渡す' }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(closeIpad).toHaveBeenCalledWith('prev-1');
    expect(closeIpad.mock.invocationCallOrder[0]).toBeLessThan(request.mock.invocationCallOrder[1]);
    await waitFor(() => expect(screen.queryByText('前のお客様の画面を閉じて渡しますか？')).toBeNull());
  });
  it('閉じられなかったら渡さない（理由を出し、窓は残る）', async () => {
    request.mockRejectedValueOnce(resident());
    closeIpad.mockRejectedValueOnce(new Error('x'));
    mount(); await handoff();
    fireEvent.click(await screen.findByRole('button', { name: '閉じて渡す' }));
    await waitFor(() => expect(closeIpad).toHaveBeenCalledTimes(1));
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByText('前のお客様の画面を閉じて渡しますか？')).toBeTruthy();
  });
});

/* 🔴 署名なしで強制印刷（大王 2026-10-14「绝对强制，别再挡营业」・草稿 D pc-force-print-v1 を問答卡で採用） */
describe('署名なしで強制印刷', () => {
  function waitingReceipt() {
    const {session}=profileReceipt();
    const waiting={...session,identityResolution:JSON.stringify({outcome:'ONE',customerId:38}),displayJson:undefined,
      status:'IN_PROGRESS',step:'SIGNATURE',signedAt:undefined,collectedAt:undefined};
    profileContextGet.mockResolvedValue({sessionId:waiting.id,pcTabKey:tabId,accountId:38,accountSelectionVersion:'a',identityVersion:'',vehicleVersion:'v',choiceRev:null,
      ready:false,signed:false,collected:false,registered:{name:'合成 旧口座',address:'合成 登録住所'},confirmed:{name:'合成 旧口座',address:'合成 登録住所'},
      vehicle:{plateNo:'0038',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},canReselect:false,reason:'WAITING_SIGNATURE',transactionProfileChoice:null});
    A_SESSION.current=waiting;list.mockResolvedValue([waiting]);
    store().updateTabFields(tabId,{plateNo:'0038'});
    store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
    cancelSession.mockClear();
    slipCreate.mockImplementation(async (payload) => ({ data: { ...payload, id: 222, slipNo: 100222, version: 1, status: 'SAVED', totalAmount: 1000, taxAmount: 91,
      transactionProfileChoice: payload.forcePrint ? { choiceRev: 'forced', generatedBy: 'FORCED_PRINT', forcedAt: '2026-10-14T10:42:13', forcedBy: '合成担当',
        name: { source: 'CUSTOM', value: payload.customerName }, address: { source: 'CUSTOM', value: '' }, chosenAt: '2026-10-14T10:42:13' } : undefined,
      items: payload.items.map((row: Record<string, number>, index: number) => ({ ...row, id: 100 + index, dustDeduction: 0, netWeight: row.grossWeight, amount: row.grossWeight * row.unitPrice })) } }));
    return waiting;
  }

  it('普段は出さない —— 止められていない画面に赤い釦は無い（②）', async () => {
    store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'10',unitPrice:'100'});
    mount();
    await act(async()=>{await new Promise(r=>setTimeout(r,50));});
    expect(screen.queryByTestId('force-print-banner')).toBeNull();
    expect(screen.queryByTestId('force-print-bar')).toBeNull();
  });

  it('客がまだ署名していない受付で止められても、赤帯の釦から一言確かめて画面の内容のまま刷る（受付に結ばない・刷った後で受付を終わらせる）', async () => {
    const waiting=waitingReceipt();
    mount();
    await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
    await act(async()=>{stripCallbacks.read!(waiting as never);});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    // 止められた（陰性対照）: 保存も印刷もしていない・赤帯が出る
    await waitFor(()=>expect(store().getTab(tabId)?.hasError).toBe(true));
    expect(slipCreate).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled();
    // 赤帯の理由の直後と、実行釦の左の 2 か所に出る
    expect(screen.getByTestId('force-print-bar')).toBeTruthy();
    fireEvent.click(screen.getByTestId('force-print-banner'));
    // ブラウザの confirm ではなく、釦の横の小さな枠で一言だけ。焦点は「強制印刷する」
    const confirm=await screen.findByTestId('force-print-confirm');
    expect(within(confirm).getByText('お客様の署名なしで、いまの画面の内容のまま印刷・保存します（台帳は「要補完」になります）。')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId('force-print-go'));
    // 枠に入力欄は置かない（画面のいつもの欄で入れる）
    expect(screen.getByTestId('force-print-confirm').querySelector('input')).toBeNull();
    fireEvent.click(screen.getByTestId('force-print-go'));
    await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(slipCreate.mock.calls[0][0]).toMatchObject({forcePrint:true,customerName:'合成 旧口座',plateNo:'0038'});
    expect(slipCreate.mock.calls[0][0].counterSessionId).toBeUndefined();
    expect(attach).not.toHaveBeenCalled();
    // 印 ②③: 伝票番号の横の「署名なし・要補完」と右下の一行（誰が何時に）
    await waitFor(()=>expect(screen.getByTestId('force-print-slipno').textContent).toBe('署名なし・要補完'));
    expect(screen.getByTestId('force-print-done').textContent).toBe('⚠ 署名なしで強制印刷しました（10:42・合成担当）· 台帳：未確認・要補完');
    // 赤帯・赤い釦は消える
    expect(store().getTab(tabId)?.hasError).toBe(false);
    expect(screen.queryByTestId('force-print-banner')).toBeNull();
    // 客がまだ OCR にいた受付は刷った後で終わらせる（署名済みの履歴は後端が残す）
    await waitFor(()=>expect(cancelSession).toHaveBeenCalledWith(waiting.id,'FORCED_PRINT'));
  });

  it('保存済み・未編集の伝票でも保存を省かず、forcePrint を付けて送り直す（印は後端の控えにしか残らない）', async () => {
    const waiting=waitingReceipt();
    store().updateTabFields(tabId,{savedSlipId:222,savedSlipVersion:1,savedSlipNo:100222,slipStatus:'SAVED',isDirty:false});
    mount();
    await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
    await act(async()=>{stripCallbacks.read!(waiting as never);});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    fireEvent.click(await screen.findByTestId('force-print-bar'));
    expect(printPdf).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId('force-print-go'));
    await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
    expect(slipUpdate).toHaveBeenCalledWith(222,expect.objectContaining({forcePrint:true}));
    await waitFor(()=>expect(screen.getByTestId('force-print-slipno').textContent).toBe('署名なし・要補完'));
  });

  it('🔴 車番か顧客名が空なら赤い釦は灰色で押せない・右下に一行。画面のいつもの欄で入れれば赤に戻り、「0」でそのまま刷れる（大王 10-14「必须有内容才能强制打印」・草稿 D v4）', async () => {
    const waiting=waitingReceipt();
    // 客はまだ平板で氏名を確かめていない（submittedJson なし）。氏名があれば帯の読み直しが空の顧客名へ入れる（planCounterNameFill）ので、
    // 「車番も顧客名も空」はこの受付でしか起きない
    A_SESSION.current={...waiting,submittedJson:undefined};list.mockResolvedValue([A_SESSION.current]);
    mount();
    await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
    await act(async()=>{stripCallbacks.read!(waiting as never);});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(()=>expect(store().getTab(tabId)?.hasError).toBe(true));
    // 客がまだ平板にいて PC は何も入っていない —— 車番も顧客名も空
    act(()=>{store().updateTabFields(tabId,{plateNo:'',customerName:'',customerId:undefined});});
    // 受付の帯は 1.5 秒ごとに読み直す（CounterSessionStrip の POLL_MS）。読み直しが来ても灰色のままかを、来るのを待ってから見る
    const reads=readSession.mock.calls.length;
    await waitFor(()=>expect(readSession.mock.calls.length).toBeGreaterThan(reads),{timeout:4000});
    const bar=await screen.findByTestId('force-print-bar') as HTMLButtonElement;
    const banner=screen.getByTestId('force-print-banner') as HTMLButtonElement;
    expect(bar.disabled).toBe(true);
    expect(banner.disabled).toBe(true);
    expect(screen.getByTestId('force-print-needs-input').textContent).toBe('車番・顧客名を入れると強制印刷できます（車番は 0 でも可）');
    expect(screen.getByTestId('force-print-needs-input-short').textContent).toBe('車番・顧客名を入れると押せます');
    // 真の灰色（半透明の赤ではない・草稿 v4）
    expect(banner.className).toContain('bg-[#c7ccd1]');
    expect(banner.className).not.toContain('bg-[#d70015]');
    expect(bar.className).toContain('border-[#c7ccd1]');
    fireEvent.click(bar);
    expect(screen.queryByTestId('force-print-confirm')).toBeNull();
    // 名前だけ（どんな名前でも）—— まだ灰色
    act(()=>{store().updateTabFields(tabId,{customerName:'合成 飛込'});});
    expect((screen.getByTestId('force-print-bar') as HTMLButtonElement).disabled).toBe(true);
    // 車番だけ（名前を消す）—— まだ灰色
    act(()=>{store().updateTabFields(tabId,{plateNo:'0',customerName:'  '});});
    expect((screen.getByTestId('force-print-bar') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('force-print-needs-input')).toBeTruthy();
    // 両方入った —— 赤に戻り、一行は消える。あとは一言の確認だけで刷る
    act(()=>{store().updateTabFields(tabId,{customerName:'合成 飛込'});});
    await waitFor(()=>expect((screen.getByTestId('force-print-bar') as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByTestId('force-print-banner') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId('force-print-needs-input')).toBeNull();
    expect(screen.queryByTestId('force-print-needs-input-short')).toBeNull();
    expect(screen.getByTestId('force-print-banner').className).toContain('bg-[#d70015]');
    fireEvent.click(screen.getByTestId('force-print-bar'));
    expect(document.activeElement).toBe(screen.getByTestId('force-print-go'));
    // 枠に入力欄は置かない（画面のいつもの欄で入れる）
    expect(screen.getByTestId('force-print-confirm').querySelector('input')).toBeNull();
    fireEvent.click(screen.getByTestId('force-print-go'));
    await waitFor(()=>expect(printPdf).toHaveBeenCalledTimes(1));
    expect(slipCreate.mock.calls[0][0]).toMatchObject({forcePrint:true,customerName:'合成 飛込',plateNo:'0'});
  });

  it('枠を開いた後で顧客名が消えたら枠も閉じ、刷らない', async () => {
    const waiting=waitingReceipt();
    mount();
    await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
    await act(async()=>{stripCallbacks.read!(waiting as never);});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(()=>expect(store().getTab(tabId)?.hasError).toBe(true));
    fireEvent.click(await screen.findByTestId('force-print-bar'));
    expect(screen.getByTestId('force-print-confirm')).toBeTruthy();
    act(()=>{store().updateTabFields(tabId,{customerName:''});});
    await waitFor(()=>expect(screen.queryByTestId('force-print-confirm')).toBeNull());
    await act(async()=>{await new Promise(r=>setTimeout(r,20));});
    expect(slipCreate).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled();
  });

  it('「やめる」と Esc では何もしない', async () => {
    const waiting=waitingReceipt();
    mount();
    await waitFor(()=>expect(stripCallbacks.read).not.toBeNull());
    await act(async()=>{stripCallbacks.read!(waiting as never);});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await waitFor(()=>expect(store().getTab(tabId)?.hasError).toBe(true));
    fireEvent.click(screen.getByTestId('force-print-bar'));
    fireEvent.click(await screen.findByTestId('force-print-cancel'));
    expect(screen.queryByTestId('force-print-confirm')).toBeNull();
    fireEvent.click(screen.getByTestId('force-print-bar'));
    fireEvent.keyDown(await screen.findByTestId('force-print-go'),{key:'Escape'});
    expect(screen.queryByTestId('force-print-confirm')).toBeNull();
    await act(async()=>{await new Promise(r=>setTimeout(r,50));});
    expect(slipCreate).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled();
  });
});

/** 大王 2026-12-06「像开盲盒」: 押す前に iPad の道を釦に書く。答えは後端の同じ判断（GET /counter/handoff-preview） */
describe('🔴 「OCR へ渡す」に iPad の道を書く（D 草稿 ULHYW7Eg）', () => {
  const person = { id: 41, name: '見本 太郎', address: '架空の住所', phone: '', customerKind: 'INDIVIDUAL' };
  beforeEach(() => {
    getCustomer.mockReset().mockResolvedValue({ data: person });
    getStatus.mockReset().mockResolvedValue({ data: { customerKind: 'INDIVIDUAL', copied: false } });
    store().updateTabFields(tabId, { customerId: 41, customerName: person.name, plateNo: '0041' });
  });
  it('写しが使える老客は緑の「そのまま確認」＋電話なし・聞くのはこの客とこの回（テスト）', async () => {
    handoffPreviewGet.mockResolvedValue({ customerId: 41, testMode: true, eligible: true, reason: null, phonePresent: false });
    mount();
    const button = await screen.findByTestId('counter-handoff');
    await waitFor(() => expect(button.getAttribute('data-route')).toBe('CONFIRM'));
    expect(handoffPreviewGet).toHaveBeenCalledWith(41, true, expect.anything());
    expect(button.textContent).toContain('そのまま確認');
    expect(screen.getByTestId('counter-handoff-chip').textContent).toBe('電話なし');
  });
  it('期限切れの老客は「証明書を読む」＋「期限切れ」', async () => {
    handoffPreviewGet.mockResolvedValue({ customerId: 41, testMode: true, eligible: false, reason: 'FRONT_EXPIRED', phonePresent: true });
    mount();
    const button = await screen.findByTestId('counter-handoff');
    await waitFor(() => expect(button.getAttribute('data-route')).toBe('SCAN'));
    expect(screen.getByTestId('counter-handoff-chip').textContent).toBe('期限切れ');
  });
  it('🔴 答えが取れなければ今までの「OCR へ渡す」のまま押せる（止めない）', async () => {
    handoffPreviewGet.mockRejectedValue(new Error('offline'));
    mount();
    const button = await screen.findByTestId('counter-handoff');
    await waitFor(() => expect(handoffPreviewGet).toHaveBeenCalled());
    expect(button.getAttribute('data-route')).toBe('');
    expect(button.hasAttribute('disabled')).toBe(false);
  });
});
