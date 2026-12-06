// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ end: vi.fn(), result: vi.fn(), list: vi.fn(), byTab: vi.fn() }));
vi.mock('../api/counter', async orig => ({ ...await orig<typeof import('../api/counter')>(), endCounterSession: api.end, resolveCounterEnd: api.result, getCounterRecoverySessions: api.list, listCounterSessionsByTab: api.byTab }));
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { beginCounterTabOperation, counterTabNeedsRelease, forgetClosedCounterTab, rememberCounterTabSession, releaseCounterTabsForClose, markCounterTabRestoreUnknown } from './counterTabClose';
import { useAuthStore } from '../stores/useAuthStore';
const store = () => useSlipTabStore.getState();
const row = { sessionId: 'close-old', pcTabKey: '', updatedAt: 'server-v1', status: 'IN_PROGRESS', step: 'SIGNATURE', canManage: true };
function deferred<T>() { let resolve!: (v: T) => void; return { promise: new Promise<T>(r => { resolve = r; }), resolve: (v: T) => resolve(v) }; }
beforeEach(() => {
  useCounterDeviceStore.setState({ state: null, dispatch: null }); store().tabs.forEach(tab => forgetClosedCounterTab(tab.id)); store().closeAllTabs();
  api.end.mockReset().mockResolvedValue(undefined); api.result.mockReset().mockResolvedValue({ status: 'IN_PROGRESS', updatedAt: 'server-v2' }); api.list.mockReset().mockResolvedValue([]);
  api.byTab.mockReset().mockResolvedValue([]);
});
function held() { const id = store().activeTabId; rememberCounterTabSession(id, { id: row.sessionId, deviceId: 'ipad-own', status: 'IN_PROGRESS' }); return id; }
describe('END後だけ閉じる', () => {
  it('未知metadataは失敗後も保持し、同tabの空を再確認して初めて閉じる', async () => {
    const id = store().activeTabId; markCounterTabRestoreUnknown(id);
    api.byTab.mockRejectedValueOnce(new Error('offline'));
    await expect(releaseCounterTabsForClose([id], store().getTab)).rejects.toBeTruthy();
    store().closeTab(id); expect(store().getTab(id)).toBeTruthy(); expect(counterTabNeedsRelease(id)).toBe(true);
    await releaseCounterTabsForClose([id], store().getTab); store().closeTab(id);
    expect(store().getTab(id)).toBeUndefined(); expect(api.byTab).toHaveBeenCalledTimes(2); expect(api.end).not.toHaveBeenCalled(); expect(api.list).not.toHaveBeenCalled();
  });
  it.each(['FIELD','ACCOUNTANT','VIEWER','UNKNOWN'])('既存本人%sは未知のSUSPENDEDも同tab読取と可信ENDで閉じ、管理者一覧を要求しない', async role => {
    useAuthStore.setState({role}); const id = store().activeTabId; markCounterTabRestoreUnknown(id);
    api.byTab.mockResolvedValue([{id:'own-suspended',pcTabKey:id,deviceId:'legacy-ipad',status:'SUSPENDED'}]);
    api.result.mockResolvedValue({status:'SUSPENDED',updatedAt:'server-v2'});
    await releaseCounterTabsForClose([id], store().getTab); store().closeTab(id);
    expect(store().getTab(id)).toBeUndefined(); expect(api.end).toHaveBeenCalledWith('legacy-ipad', expect.objectContaining({sessionId:'own-suspended',updatedAt:'server-v2'})); expect(api.list).not.toHaveBeenCalled();
  });
  it('known sessionは最小可信status/versionを読んでからENDし、署名資料を読み戻さない', async () => {
    const id = held(); await releaseCounterTabsForClose([id], store().getTab);
    expect(api.result).toHaveBeenCalledWith('ipad-own', expect.objectContaining({ sessionId: 'close-old' }));
    expect(api.end).toHaveBeenCalledWith('ipad-own', expect.objectContaining({ sessionId: 'close-old', updatedAt: 'server-v2' }));
    expect(api.list).not.toHaveBeenCalled(); store().closeTab(id); expect(store().getTab(id)).toBeUndefined();
  });
  it('停止/通信不明は保持、読取でSUSPENDEDでも解放済と見なさず再POSTしない', async () => {
    const id = held(); api.end.mockRejectedValue(new Error('timeout')); api.result.mockResolvedValueOnce({ status: 'IN_PROGRESS', updatedAt: 'server-v2' }).mockResolvedValue({ status: 'SUSPENDED', updatedAt: 'server-v3' });
    await expect(releaseCounterTabsForClose([id], store().getTab)).rejects.toBeTruthy(); store().closeTab(id); expect(store().getTab(id)).toBeTruthy();
    await expect(releaseCounterTabsForClose([id], store().getTab)).rejects.toBeTruthy(); expect(api.end).toHaveBeenCalledTimes(1);
  });
  it('END通信不明でも同じidのCANCELLEDが可信確認できれば一回で閉じる', async () => {
    const id = held(); api.end.mockRejectedValue(new Error('timeout')); api.result.mockResolvedValueOnce({ status: 'IN_PROGRESS', updatedAt: 'server-v2' }).mockResolvedValue({ status: 'CANCELLED', updatedAt: 'server-v3' });
    await releaseCounterTabsForClose([id], store().getTab); store().closeTab(id); expect(store().getTab(id)).toBeUndefined(); expect(api.end).toHaveBeenCalledTimes(1);
  });
  it.each(['reset', 'customer', 'new-session'])('END待ちに%sが変われば成功でもBを消さない', async change => {
    const id = held(); const response = deferred<void>(); api.end.mockReturnValue(response.promise);
    const outcome = releaseCounterTabsForClose([id], store().getTab); const rejected = expect(outcome).rejects.toBeTruthy();
    await vi.waitFor(() => expect(api.end).toHaveBeenCalledTimes(1));
    if (change === 'reset') store().resetTabToNew(id); else if (change === 'customer') store().updateTabFields(id, { customerName: 'B' }); else rememberCounterTabSession(id, { id: 'new-B', deviceId: 'ipad-own', status: 'PENDING' });
    response.resolve(); await rejected; expect(store().getTab(id)).toBeTruthy();
  });
  it('発送中のtabは終了対象を推測せず保持する', async () => {
    const id = store().activeTabId; const done = beginCounterTabOperation(id);
    try { await expect(releaseCounterTabsForClose([id], store().getTab)).rejects.toBeTruthy(); expect(counterTabNeedsRelease(id)).toBe(true); expect(api.end).not.toHaveBeenCalled(); }
    finally { done(); }
  });
});
