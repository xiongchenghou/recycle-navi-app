// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const get = vi.hoisted(() => vi.fn());
const recover = vi.hoisted(() => vi.fn());
const getSlip = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('../../api/counter', async orig => ({ ...await orig<typeof import('../../api/counter')>(), getCounterRecoverySessions: get, recoverCounterSession: recover }));
vi.mock('../../api/slips', () => ({ slipApi: { getById: getSlip } }));
vi.mock('../../utils/appNavigator', () => ({ navigateApp: navigate }));
vi.mock('../../stores/useCounterDeviceStore', async orig => ({ ...await orig<typeof import('../../stores/useCounterDeviceStore')>(), refreshCounterDispatch: refresh }));
vi.mock('sonner', () => ({ toast: { dismiss: vi.fn() } }));
import { toast } from 'sonner';
import CounterRecoveryDialog from './CounterRecoveryDialog';
import { openCounterRecovery, recoveryTab, recoveryAction } from '../../utils/counterRecovery';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { discardCounterSession, quarantineCounterDispatch } from '../../utils/counterDiscardedSessions';
import { buildTabResetPatch } from '../../utils/slipTabState';
import type { CounterRecoverySession } from '../../api/counter';
const row: CounterRecoverySession = { sessionId: 'exact-old-session', pcTabKey: 'closed-tab', slipId: null, plateNo: '5687', operatorName: '合成操作員', step: 'PROFILE', status: 'IN_PROGRESS', updatedAt: '2026-10-01T14:22:00', canManage: true };
function deferred<T>() { let resolve!: (v:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {promise,resolve}; }
function open(device='ipad-one') { act(()=>openCounterRecovery(device)); }
async function ready() { return screen.findByTestId('counter-recovery-exact-old-session'); }
beforeEach(()=>{
 const storage=new Map<string,string>();
 vi.stubGlobal('localStorage',{getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>storage.set(key,value),removeItem:(key:string)=>storage.delete(key)});
 vi.clearAllMocks();get.mockReset().mockResolvedValue([row]);recover.mockReset().mockResolvedValue(undefined);getSlip.mockReset();
 useLayoutStore.setState({locale:'ja-JP'});useSlipTabStore.getState().closeAllTabs();
 useCounterDeviceStore.setState({state:{readiness:'OFFLINE'},dispatch:{deviceId:'ipad-one',testMode:true}});
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('受付占用の安全な復旧',()=>{
 it('原タブを閉じても離線時も特定受付を表示し、資料を現タブへ移さない',async()=>{
  const before=useSlipTabStore.getState().tabs;
  render(<CounterRecoveryDialog/>);expect(screen.queryByRole('dialog')).toBeNull();open();await ready();
  expect(get).toHaveBeenCalledWith('ipad-one');expect(screen.getByText(/受付 ID：exact-old-session/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'元の伝票を開く'})).toBeNull();expect(screen.getByText(/受付の資料はこの受付に保管/)).toBeTruthy();
  expect(useSlipTabStore.getState().tabs).toBe(before);expect(recover).not.toHaveBeenCalled();
 });
 it('中断は対象を確認する二段階で、キャンセルならAPIを呼ばない',async()=>{
  render(<CounterRecoveryDialog/>);open();await ready();fireEvent.click(screen.getByRole('button',{name:'この受付を一時中断'}));
  const confirmation=screen.getByRole('alertdialog');expect(confirmation.textContent).toContain('入力・証明書・署名・確認済み資料は残ります');
  expect(recover).not.toHaveBeenCalled();fireEvent.click(within(confirmation).getByRole('button',{name:'やめる'}));
  expect(screen.queryByRole('alertdialog')).toBeNull();expect(recover).not.toHaveBeenCalled();
 });
 it('確認したdevice/session/versionで一件だけ中断し、再派単や資料の自動移動をしない',async()=>{
  const before=useSlipTabStore.getState().tabs;
  render(<CounterRecoveryDialog/>);open();await ready();fireEvent.click(screen.getByRole('button',{name:'この受付を一時中断'}));
  get.mockResolvedValue([{...row,status:'SUSPENDED',updatedAt:'2026-10-01T14:23:00'}]);
  fireEvent.click(screen.getByRole('button',{name:'確認して実行'}));
  await waitFor(()=>expect(refresh).toHaveBeenCalledTimes(1));
  expect(recover).toHaveBeenCalledExactlyOnceWith('ipad-one',row,'SUSPEND');expect(useSlipTabStore.getState().tabs).toBe(before);
  expect(await screen.findByRole('button',{name:'この受付を再開'})).toBeTruthy();
 });
 it('他の操作員の受付は見えるが中断・再開の釦を出さない',async()=>{
  get.mockResolvedValue([{...row,canManage:false}]);render(<CounterRecoveryDialog/>);open();await ready();
  expect(screen.getByText(/他の操作員の受付です/)).toBeTruthy();expect(screen.queryByRole('button',{name:'この受付を一時中断'})).toBeNull();
  expect(screen.queryByRole('button',{name:'この受付を再開'})).toBeNull();expect(recover).not.toHaveBeenCalled();
 });
 it('中断中の同じ受付を再開する時も確認し、他の受付へ付け替えない',async()=>{
  const paused={...row,status:'SUSPENDED'};get.mockResolvedValue([paused]);render(<CounterRecoveryDialog/>);open();await ready();
  fireEvent.click(screen.getByRole('button',{name:'この受付を再開'}));expect(screen.getByRole('alertdialog').textContent).toContain('端末が別の接客中なら再開できません');
  fireEvent.click(screen.getByRole('button',{name:'確認して実行'}));await waitFor(()=>expect(recover).toHaveBeenCalledExactlyOnceWith('ipad-one',paused,'RESUME'));
 });
 it('409なら再読込し、別の接客になった最新状態を示して自動再試行しない',async()=>{
  recover.mockRejectedValue({isAxiosError:true,response:{status:409,data:{message:'状態が変わりました'}}});
  render(<CounterRecoveryDialog/>);open();await ready();fireEvent.click(screen.getByRole('button',{name:'この受付を一時中断'}));
  get.mockResolvedValue([{...row,sessionId:'other-new-session',operatorName:'別担当',canManage:false}]);
  fireEvent.click(screen.getByRole('button',{name:'確認して実行'}));
  expect(await screen.findByTestId('counter-recovery-other-new-session')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('状態が変わりました');expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(recover).toHaveBeenCalledTimes(1);expect(screen.queryByRole('button',{name:'この受付を一時中断'})).toBeNull();
 });
 it('再読込が失敗したら古い受付と確認を消し、古い状態で操作させない',async()=>{
  render(<CounterRecoveryDialog/>);open();await ready();fireEvent.click(screen.getByRole('button',{name:'この受付を一時中断'}));
  get.mockRejectedValue(new Error('offline'));fireEvent.click(screen.getByRole('button',{name:'再読込'}));
  await screen.findByRole('alert');expect(screen.queryByTestId('counter-recovery-exact-old-session')).toBeNull();
  expect(screen.queryByRole('alertdialog')).toBeNull();expect(screen.queryByRole('button',{name:'確認して実行'})).toBeNull();expect(recover).not.toHaveBeenCalled();
 });
 it('不正な一覧応答も空き扱いにせずエラーに倒す',async()=>{
  get.mockResolvedValue({wrong:'shape'});render(<CounterRecoveryDialog/>);open();
  expect(await screen.findByRole('alert')).toBeTruthy();expect(screen.queryByText('この端末に接客中・一時中断中の受付はありません。')).toBeNull();
 });
 it('端末を切り替えた後の旧読み取り応答は捨てる',async()=>{
  const old=deferred<CounterRecoverySession[]>();get.mockReturnValueOnce(old.promise).mockResolvedValueOnce([{...row,sessionId:'new-device-session'}]);
  render(<CounterRecoveryDialog/>);open();open('ipad-two');await screen.findByTestId('counter-recovery-new-device-session');
  await act(async()=>old.resolve([row]));expect(screen.queryByTestId('counter-recovery-exact-old-session')).toBeNull();
 });
 it('二重クリックと処理中の別端末への切替を抑止する',async()=>{
  const response=deferred<void>();recover.mockReturnValue(response.promise);render(<CounterRecoveryDialog/>);open();await ready();
  fireEvent.click(screen.getByRole('button',{name:'この受付を一時中断'}));const button=screen.getByRole('button',{name:'確認して実行'});
  fireEvent.click(button);fireEvent.click(button);open('ipad-two');expect(recover).toHaveBeenCalledTimes(1);expect(get).not.toHaveBeenCalledWith('ipad-two');
  await act(async()=>response.resolve());
 });
 it('同じ車号の現タブを選ばず正確な元タブに戻し、未保存入力を残す',async()=>{
  const store=useSlipTabStore.getState();const current=store.activeTabId;
  store.updateTabFields(current,{plateNo:'5687',customerName:'別の顧客'});
  store.addTab();const original=useSlipTabStore.getState().activeTabId;
  store.updateTabFields(original,{plateNo:'5687',customerName:'元の未保存顧客'});store.setActiveTab(current);
  get.mockResolvedValue([{...row,pcTabKey:original}]);render(<CounterRecoveryDialog/>);open();await ready();
  fireEvent.click(screen.getByRole('button',{name:'元の伝票を開く'}));await waitFor(()=>expect(useSlipTabStore.getState().activeTabId).toBe(original));
  expect(useSlipTabStore.getState().getTab(current)?.customerName).toBe('別の顧客');expect(useSlipTabStore.getState().getTab(original)?.customerName).toBe('元の未保存顧客');
  expect(navigate).toHaveBeenCalledWith('/new-slip');expect(getSlip).not.toHaveBeenCalled();
 });
 it.each([null,undefined])('保存済み旧受付42のタブが新規%sになったらID42を読み、現在Bを変えない',async(savedSlipId)=>{
  const store=useSlipTabStore.getState();const original=store.activeTabId;
  store.updateTabFields(original,{savedSlipId:42,customerName:'元のA'});store.resetTabToNew(original);
  store.updateTabFields(original,{savedSlipId,customerName:'新しいB',plateNo:'5687',remarks:'Bの未保存入力'});
  const before=store.getTab(original);get.mockResolvedValue([{...row,slipId:42,pcTabKey:original}]);
  getSlip.mockResolvedValue({data:{id:42,slipNo:42,slipType:'SALE',status:'SAVED',items:[],customerName:'元の保存A'}});
  render(<CounterRecoveryDialog/>);open();await ready();fireEvent.click(screen.getByRole('button',{name:'元の伝票を開く'}));
  await waitFor(()=>expect(getSlip).toHaveBeenCalledExactlyOnceWith(42));
  await waitFor(()=>expect(useSlipTabStore.getState().getActiveTab()?.savedSlipId).toBe(42));
  expect(useSlipTabStore.getState().getTab(original)).toEqual(before);
  expect(useSlipTabStore.getState().getActiveTab()?.id).not.toBe(original);
 });
 it.each(['new','clear'])('未保存受付の原タブが%sで新Bになっていたら開く釦を出さず資料を残す',async(reset)=>{
  const store=useSlipTabStore.getState();const original=store.activeTabId;
  store.updateTabFields(original,{customerName:'未保存のA'});
  if(reset==='new') store.resetTabToNew(original);else store.updateTabFields(original,buildTabResetPatch());
  store.updateTabFields(original,{customerName:'新しいB',remarks:'新Bの未保存入力'});
  store.addTab();const current=useSlipTabStore.getState().activeTabId;const before=useSlipTabStore.getState().tabs;
  get.mockResolvedValue([{...row,pcTabKey:original}]);render(<CounterRecoveryDialog/>);open();await ready();
  expect(screen.queryByRole('button',{name:'元の伝票を開く'})).toBeNull();expect(navigate).not.toHaveBeenCalled();expect(getSlip).not.toHaveBeenCalled();
  expect(useSlipTabStore.getState().activeTabId).toBe(current);expect(useSlipTabStore.getState().tabs).toBe(before);
  expect(screen.getByRole('button',{name:'この受付を一時中断'})).toBeTruthy();
 });
 it('復旧を表示した直後に原タブが新規へ変わっても古い釦でBへ跳ばない',async()=>{
  const store=useSlipTabStore.getState();const original=store.activeTabId;
  get.mockResolvedValue([{...row,pcTabKey:original}]);render(<CounterRecoveryDialog/>);open();await ready();
  const button=screen.getByRole('button',{name:'元の伝票を開く'});
  act(()=>{store.resetTabToNew(original);store.updateTabFields(original,{customerName:'新B',remarks:'未保存入力'});fireEvent.click(button);});
  expect(navigate).not.toHaveBeenCalled();expect(store.getTab(original)?.customerName).toBe('新B');
  expect(screen.getByRole('dialog')).toBeTruthy();expect(screen.queryByRole('button',{name:'元の伝票を開く'})).toBeNull();
 });
 it.each(['discarded','quarantined'])('無効化済み%sの未保存受付は元タブへ復活させない',async(kind)=>{
  const store=useSlipTabStore.getState();const original=store.activeTabId;
  if(kind==='discarded')discardCounterSession(original,row.sessionId);else quarantineCounterDispatch(original,row.sessionId);
  get.mockResolvedValue([{...row,pcTabKey:original}]);render(<CounterRecoveryDialog/>);open();await ready();
  expect(screen.queryByRole('button',{name:'元の伝票を開く'})).toBeNull();expect(navigate).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'この受付を一時中断'})).toBeTruthy();
 });
 it('帰属記録が読めなければ未保存原単を推測で開かず中断入口を残す',async()=>{
  const original=useSlipTabStore.getState().activeTabId;
  localStorage.setItem('counter-discarded-sessions:'+original,'invalid');
  get.mockResolvedValue([{...row,pcTabKey:original}]);render(<CounterRecoveryDialog/>);open();await ready();
  expect(screen.queryByRole('button',{name:'元の伝票を開く'})).toBeNull();expect(navigate).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'この受付を一時中断'})).toBeTruthy();
 });
 it('画面を離れた後に到着した保存済み注文を勝手に開かない',async()=>{
  const result=deferred<{data:never}>();get.mockResolvedValue([{...row,slipId:123}]);getSlip.mockReturnValue(result.promise);
  const before=useSlipTabStore.getState().tabs;const view=render(<CounterRecoveryDialog/>);open();await ready();
  fireEvent.click(screen.getByRole('button',{name:'元の伝票を開く'}));view.unmount();
  await act(async()=>result.resolve({data:{} as never}));expect(navigate).not.toHaveBeenCalled();expect(useSlipTabStore.getState().tabs).toBe(before);
 });
 it('保存済み注文を開いた後も復旧入口を再度使える',async()=>{
  get.mockResolvedValue([{...row,slipId:123}]);
  getSlip.mockResolvedValue({data:{id:123,slipNo:123,slipType:'SALE',status:'SAVED',items:[],plateNo:'5687',customerName:'合成保存済み注文'}});
  render(<CounterRecoveryDialog/>);open();await ready();fireEvent.click(screen.getByRole('button',{name:'元の伝票を開く'}));
  await waitFor(()=>expect(navigate).toHaveBeenCalledWith('/new-slip'));expect(screen.queryByRole('dialog')).toBeNull();
  open();await ready();expect((screen.getByRole('button',{name:'この受付を一時中断'}) as HTMLButtonElement).disabled).toBe(false);
 });
 it('占用が解けた最新応答はその端末の警告だけを消す',async()=>{
  get.mockResolvedValue([]);render(<CounterRecoveryDialog/>);open();await screen.findByText('この端末に接客中・一時中断中の受付はありません。');
  expect(toast.dismiss).toHaveBeenCalledWith('counter-busy:ipad-one');
 });
 it('再読込・閉じる操作から遅れて返った古い占用を表示しない',async()=>{
  const result=deferred<CounterRecoverySession[]>();get.mockReturnValue(result.promise);render(<CounterRecoveryDialog/>);open();
  fireEvent.click(screen.getByRole('button',{name:'閉じる'}));await act(async()=>result.resolve([row]));expect(screen.queryByRole('dialog')).toBeNull();
 });
});
describe('受付の対象境界',()=>{
 it('元タブが消えても同じ車号を理由に他タブを選ばない',()=>{
  expect(recoveryTab(row,[{id:'same-plate-other-tab',savedSlipId:null}])).toBeNull();
  expect(recoveryTab({...row,slipId:42},[{id:'different-order',savedSlipId:43},{id:'exact-slip',savedSlipId:42}])).toBe('exact-slip');
 });
 it.each([null,undefined])('保存済み受付は元タブのsavedSlipId=%sを一致と扱わない',savedSlipId=>{
  expect(recoveryTab({...row,slipId:42},[{id:'closed-tab',savedSlipId}])).toBeNull();
  expect(recoveryTab({...row,slipId:42},[{id:'closed-tab',savedSlipId},{id:'exact42',savedSlipId:42}])).toBe('exact42');
 });
 it.each([3600_000,-3600_000])('server clock offset %sでもreset済み未保存tabを元伝票とは推測しない',offset=>{
  const session={...row,createdAt:new Date(Date.now()+offset).toISOString()};
  expect(recoveryTab(session,[{id:'closed-tab',counterResetAt:Date.now()}])).toBeNull();
 });
 it('同じタブIDが別の保存伝票へ再利用されたら元伝票として開かない',()=>{
  expect(recoveryTab({...row,slipId:42},[{id:'closed-tab',savedSlipId:43}])).toBeNull();
  expect(recoveryTab({...row,slipId:42},[{id:'closed-tab',savedSlipId:43},{id:'correct-saved-order',savedSlipId:42}])).toBe('correct-saved-order');
 });
 it.each(['COMPLETED','CANCELLED','EXPIRED'])('終了状態%sからの操作は出さない',status=>{
  expect(recoveryAction({...row,status})).toBeNull();
 });
});
