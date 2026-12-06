// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ end: vi.fn(), result: vi.fn() }));
vi.mock('../api/counter', async orig => ({ ...await orig<typeof import('../api/counter')>(), endCounterSession: api.end, resolveCounterEnd: api.result }));
vi.mock('../api/products', () => ({ productApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../components/SlipForm', () => ({ default: () => null }));
// 頁の上の帯（営業開始・OCR 端末なし）は Router の中でしか描けない。帯そのものは CounterOpenBanner.render.test が見る
vi.mock('../components/counter/CounterOpenBanner', () => ({ default: () => null }));
vi.mock('../components/counter/FieldTerminalBanner', () => ({ default: () => null }));
vi.mock('../components/OnboardingTour', () => ({ default: () => null }));
vi.mock('../components/DailyLedgerChip', () => ({ default: () => null }));
vi.mock('../components/DraftListDialog', () => ({ default: () => null }));
vi.mock('../components/InputHistoryDialog', () => ({ default: () => null }));
vi.mock('../hooks/useNewerBuild', () => ({ useNewerBuild: () => null }));
vi.mock('../hooks/useOrderTabContext', () => ({ useOrderTabContext: () => ({ rootRef: { current: null }, prepareSwitch: vi.fn() }) }));
vi.mock('../stores/useTourStore', () => ({ default: (s: (x: unknown) => unknown) => s({ hasSeenTour: true, tourActive: false, startTour: vi.fn() }) }));
vi.mock('../components/TabBar', () => ({ default: (p: {activeTabId: string; onCloseTab: (id: string)=>void; onCloseAll: ()=>void; onCloseFinished: ()=>void}) => <><button onClick={() => p.onCloseTab(p.activeTabId)}>close one</button><button onClick={p.onCloseAll}>close all</button><button onClick={p.onCloseFinished}>finished</button></> }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import NewSlip from './NewSlip';
import { toast } from 'sonner';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { forgetClosedCounterTab, rememberCounterTabSession } from '../utils/counterTabClose';
const store = () => useSlipTabStore.getState();
let id: string;
beforeEach(() => {
 const storage = new Map<string,string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string,v:string) => storage.set(k,v), removeItem: (k:string) => storage.delete(k) });
 vi.stubGlobal('matchMedia', () => ({ matches:false, addEventListener:vi.fn(), removeEventListener:vi.fn() }));
 vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => setTimeout(() => f(0),0)); vi.stubGlobal('cancelAnimationFrame', clearTimeout);
 useCounterDeviceStore.setState({ state:null, dispatch:null }); store().tabs.forEach(t => forgetClosedCounterTab(t.id)); store().closeAllTabs(); useSlipTabStore.setState({ initialized:true }); id=store().activeTabId;
 useLayoutStore.setState({ locale:'ja-JP' }); store().updateTabFields(id,{savedSlipId:42,slipStatus:'LEDGER_CONFIRMED',isDirty:false});
 rememberCounterTabSession(id,{id:'owned-session',deviceId:'ipad-one',status:'IN_PROGRESS'});
 vi.clearAllMocks();api.result.mockReset().mockResolvedValue({status:'IN_PROGRESS',updatedAt:'server-v2'});api.end.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it.each(['close one','close all','finished'])('%sは終了応答を待ってから閉じ、失敗なら入力を残す',async action=>{
 api.end.mockRejectedValue({response:{status:403,data:{message:'権限を確認してください'}}});
 render(<NewSlip/>);fireEvent.click(screen.getByRole('button',{name:action}));
 await waitFor(()=>expect(api.end).toHaveBeenCalledTimes(1));expect(store().getTab(id)).toBeTruthy();expect(toast.success).not.toHaveBeenCalled();
});
it('占用がある保存済tabもブラウザ離脱警告を試みる',()=>{
 render(<NewSlip/>);const event=new Event('beforeunload',{cancelable:true});act(()=>window.dispatchEvent(event));expect(event.defaultPrevented).toBe(true);
});
it.each(['same','reset'])('終了応答待ち%s: 確認後だけ閉じ、新Bには閉じた通知を出さない',async change=>{
 let resolve!:()=>void; api.end.mockReturnValue(new Promise<void>(r=>{resolve=r;}));
 render(<NewSlip/>); fireEvent.click(screen.getByRole('button',{name:'finished'}));
 await waitFor(()=>expect(api.end).toHaveBeenCalledTimes(1)); expect(store().getTab(id)).toBeTruthy();
 if(change==='reset') act(()=>store().resetTabToNew(id));
 await act(async()=>resolve());
 if(change==='same') { await waitFor(()=>expect(store().getTab(id)).toBeUndefined()); expect(toast.success).toHaveBeenCalled(); }
 else { expect(store().getTab(id)).toBeTruthy(); expect(toast.success).not.toHaveBeenCalled(); }
});
