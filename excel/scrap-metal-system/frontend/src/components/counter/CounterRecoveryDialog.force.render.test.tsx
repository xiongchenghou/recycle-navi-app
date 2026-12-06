// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ list: vi.fn(), restart: vi.fn(), result: vi.fn(), customer: vi.fn() }));
vi.mock('../../api/counter', async orig => ({ ...await orig<typeof import('../../api/counter')>(),
  getCounterRecoverySessions: api.list, restartCounterSession: api.restart, resolveCounterRestart: api.result }));
vi.mock('../../stores/useCounterDeviceStore', async orig => ({ ...await orig<typeof import('../../stores/useCounterDeviceStore')>(), refreshCounterDispatch: vi.fn().mockResolvedValue(undefined) }));
vi.mock('sonner', () => ({ toast: { dismiss: vi.fn() } }));
vi.mock('../../api/customers',()=>({customerApi:{getById:api.customer}}));
import CounterRecoveryDialog from './CounterRecoveryDialog';
import { openCounterRecovery } from '../../utils/counterRecovery';
import { pickSelectMenu } from '../ui/selectMenuTesting';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { isCounterDispatchQuarantined } from '../../utils/counterDiscardedSessions';
import { forgetClosedCounterTab } from '../../utils/counterTabClose';
const old = { sessionId: 'old-signed', pcTabKey: 'lost', plateNo: '0', operatorName: '別担当', step: 'SIGNATURE', status: 'IN_PROGRESS', updatedAt: '2026-10-01T16:00:00', canManage: false };
const store = () => useSlipTabStore.getState();
function deferred<T>() { let resolve!: (value: T) => void; return { promise: new Promise<T>(r => { resolve = r; }), resolve: (v: T) => resolve(v) }; }
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  // Previous case's fresh reception is held by the real close guard; clear only this isolated test fixture's links.
  store().tabs.forEach(tab=>forgetClosedCounterTab(tab.id));
  store().closeAllTabs();
  expect(store().tabs).toHaveLength(1);expect(store().getActiveTab()?.customerId).toBeUndefined();
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'ADMIN', operatorId: 7 });
  useCounterDeviceStore.setState({ dispatch: { deviceId: 'ipad-target', testMode: true }, state: { readiness: 'READY' } });
  api.customer.mockReset().mockResolvedValue({data:{id:101,name:'合成個人',customerKind:'INDIVIDUAL'}});
  api.list.mockReset().mockResolvedValue([old]); api.restart.mockReset().mockResolvedValue('fresh-session'); api.result.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
async function mount() { render(<CounterRecoveryDialog />); act(() => openCounterRecovery('ipad-target')); await screen.findByTestId('counter-recovery-old-signed'); }
async function confirm() {
  pickSelectMenu(screen.getByRole('combobox', { name: '再スキャンする伝票' }), store().activeTabId);
  fireEvent.click(screen.getByRole('button', { name: '強制終了して再スキャン' }));
  return screen.getByRole('alertdialog');
}
describe('PC強制終了と新しいOCR受付', () => {
  it('explicit recovery after plate edits preserves selected account, all plate parts, goods and payment without carrying adoption or signature',async()=>{
    const id=store().activeTabId;
    store().updateTabFields(id,{customerId:101,customerName:'合成個人',plateNo:'8888',pendingPlateRegion:'品川',pendingPlateClass:'500',pendingPlateKana:'あ',paymentMethod:'MONTHLY',remarks:'合成備考'});
    const tab=store().getTab(id)!;
    const items=tab.items.map(item=>({...item,productId:66,productName:'合成銅'}));
    store().updateTabFields(id,{items});const before=structuredClone(store().getTab(id));
    api.list.mockResolvedValue([{...old,pcTabKey:id,plateNo:'8888',step:'PROFILE',canManage:true}]);
    await mount();const dialog=await confirm();expect(api.restart).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button',{name:'確認して実行'}));
    await waitFor(()=>expect(api.restart).toHaveBeenCalledTimes(1));
    await screen.findByText(/新しい受付で OCR/);
    expect(store().getTab(id)).toEqual(before);
    const body=api.restart.mock.calls[0][0];expect(body).toMatchObject({deviceId:'ipad-target',pcTabKey:id,customerId:101,plateNo:'8888'});
    const display=JSON.parse(body.displayJson);expect(display).toMatchObject({plateRegion:'品川',plateClass:'500',plateKana:'あ'});
    expect(display).not.toHaveProperty('storedFrontAdoption');expect(display).not.toHaveProperty('serverSignedSource');
    expect(body).not.toHaveProperty('intakeId');expect(body).not.toHaveProperty('signatureId');
  });
  it('OPは他担当の受付を強制終了できず、自分の受付だけ操作する', async () => {
    useAuthStore.setState({ role: 'OPERATOR' }); await mount();
    pickSelectMenu(screen.getByRole('combobox', { name: '再スキャンする伝票' }), store().activeTabId);
    expect(screen.getByRole('button', { name: '強制終了して再スキャン' }).hasAttribute('disabled')).toBe(true);
    expect(api.restart).not.toHaveBeenCalled();
  });
  it('成功応答でもsessionId欠落なら可信結果を確認し、不明は再POST禁止', async () => {
    api.restart.mockResolvedValue(undefined); api.result.mockResolvedValue({ status: 'CANCELLED' });
    await mount(); const dialog = await confirm(); fireEvent.click(within(dialog).getByRole('button', { name: '確認して実行' }));
    await screen.findByRole('alert'); expect(api.result).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '強制終了して再スキャン' }).hasAttribute('disabled')).toBe(true);
  });
  it('原タブが無くても他担当の占用を表示し、伝票選択なしでは再派単しない', async () => {
    await mount(); const button = screen.getByRole('button', { name: '強制終了して再スキャン' });
    expect(button.hasAttribute('disabled')).toBe(true); fireEvent.click(button); expect(api.restart).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: '再スキャンする伝票' }).getAttribute('data-value')).not.toBe(store().activeTabId);
  });
  it.each(['0', '5687'])('共用車号%sも選んだ現伝票だけに新受付を作り、旧資料を転記しない', async plateNo => {
    const id = store().activeTabId; store().updateTabFields(id, { plateNo, customerName: '今回の客' });
    const received: unknown[] = []; const onResult = (e: Event) => received.push((e as CustomEvent).detail);
    window.addEventListener('counter-restarted', onResult);
    try {
      await mount(); const dialog = await confirm(); expect(dialog.textContent).toContain('署名済みの署名'); expect(dialog.textContent).toContain('未署名の途中入力'); expect(dialog.textContent).toContain('今回の客'); expect(dialog.textContent).toContain('ipad-target');
      expect(api.restart).not.toHaveBeenCalled(); fireEvent.click(within(dialog).getByRole('button', { name: '確認して実行' }));
      await waitFor(() => expect(received).toHaveLength(1));
      expect(api.restart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ deviceId: 'ipad-target', pcTabKey: id, plateNo }), old);
      expect(received[0]).toMatchObject({ tabId: id, sessionId: 'fresh-session', managementOnly: false });
      expect(store().getTab(id)?.customerName).toBe('今回の客');
      const body = api.restart.mock.calls[0][0]; expect(body).not.toHaveProperty('signedAt'); expect(body).not.toHaveProperty('intakeId');
    } finally { window.removeEventListener('counter-restarted', onResult); }
  });
  it.each(['reset', 'customer', 'tab', 'device'])('POST待ちに%sが変われば結果を隔離し、Bへ結ばない', async change => {
    const id = store().activeTabId; store().updateTabFields(id, { customerName: 'A', plateNo: '5687' });
    const pending = deferred<string>(); api.restart.mockReturnValue(pending.promise); await mount(); const dialog = await confirm();
    fireEvent.click(within(dialog).getByRole('button', { name: '確認して実行' }));
    act(() => {
      if (change === 'reset') store().resetTabToNew(id);
      if (change === 'customer') store().updateTabFields(id, { customerName: 'B' });
      if (change === 'tab') store().addTab();
      if (change === 'device') useCounterDeviceStore.setState({ dispatch: { deviceId: 'ipad-B', testMode: true } });
    });
    await act(async () => pending.resolve('fresh-quarantined'));
    await waitFor(() => expect(isCounterDispatchQuarantined(id, 'fresh-quarantined')).toBe(true));
    expect(api.restart).toHaveBeenCalledTimes(1);
  });
  it('ネットワーク結果不明では可信結果を読み、確認不能なら再POSTしない', async () => {
    api.restart.mockRejectedValue(new Error('timeout')); api.result.mockRejectedValue(new Error('offline'));
    await mount(); const dialog = await confirm(); const button = within(dialog).getByRole('button', { name: '確認して実行' });
    fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(api.result).toHaveBeenCalledWith('ipad-target', old, store().activeTabId));
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '強制終了して再スキャン' })); expect(api.restart).toHaveBeenCalledTimes(1);
  });
  it('POST応答を失っても信頼済みの新受付IDを回収できれば二重作成せず結ぶ', async () => {
    api.restart.mockRejectedValue(new Error('timeout')); api.result.mockResolvedValue({ status: 'CANCELLED', restartedSessionId: 'proven-fresh', restartedStatus: 'PENDING' });
    await mount(); const dialog = await confirm(); fireEvent.click(within(dialog).getByRole('button', { name: '確認して実行' }));
    expect(await screen.findByText(/新しい受付で OCR/)).toBeTruthy(); expect(api.restart).toHaveBeenCalledTimes(1);
  });
  it.each([403, 404, 409])('HTTP %s拒否は入力を保留し、自動再POSTしない', async status => {
    api.restart.mockRejectedValue({ isAxiosError: true, response: { status, data: { message: `HTTP ${status}` } } });
    const before = store().tabs; await mount(); const dialog = await confirm(); fireEvent.click(within(dialog).getByRole('button', { name: '確認して実行' }));
    expect((await screen.findByRole('alert')).textContent).toContain(`HTTP ${status}`); expect(store().tabs).toBe(before); expect(api.restart).toHaveBeenCalledTimes(1);
  });
});
