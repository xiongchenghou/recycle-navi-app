// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { loadDraft } from '../utils/draftStorage';
import { toast } from 'sonner';
vi.mock('../api/products',()=>({productApi:{getAll:vi.fn().mockResolvedValue({data:[]})}}));
vi.mock('../api/statistics',()=>({operatorApi:{getAll:vi.fn().mockResolvedValue({data:[]})}}));
vi.mock('../components/SlipForm',()=>({default:()=>null}));
// 頁の上の帯（営業開始・OCR 端末なし）は Router の中でしか描けない。帯そのものは CounterOpenBanner.render.test が見る
vi.mock('../components/counter/CounterOpenBanner', () => ({ default: () => null }));
vi.mock('../components/counter/FieldTerminalBanner', () => ({ default: () => null }));
vi.mock('../components/OnboardingTour',()=>({default:()=>null}));
vi.mock('../components/TabBar',()=>({default:()=>null}));
vi.mock('../components/DailyLedgerChip',()=>({default:()=>null}));
vi.mock('../components/DraftListDialog',()=>({default:()=>null}));
vi.mock('../components/InputHistoryDialog',()=>({default:()=>null}));
vi.mock('../hooks/useNewerBuild',()=>({useNewerBuild:()=>null}));
vi.mock('../hooks/useOrderTabContext',()=>({useOrderTabContext:()=>({rootRef:{current:null},prepareSwitch:vi.fn()})}));
vi.mock('../stores/useTourStore',()=>({default:(selector:(x:unknown)=>unknown)=>selector({hasSeenTour:true,tourActive:false,startTour:vi.fn()})}));
vi.mock('sonner',()=>({toast:{error:vi.fn(),success:vi.fn(),warning:vi.fn(),info:vi.fn()}}));
import NewSlip from './NewSlip';
const store=()=>useSlipTabStore.getState();
let tabId:string;
beforeEach(()=>{
 vi.useFakeTimers();vi.clearAllMocks();
 const values=new Map<string,string>();
 vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
 vi.stubGlobal('localStorage',{getItem:vi.fn((k:string)=>values.get(k)??null),setItem:vi.fn((k:string,v:string)=>values.set(k,v)),removeItem:vi.fn((k:string)=>values.delete(k))});
 store().closeAllTabs();useSlipTabStore.setState({initialized:true});tabId=store().activeTabId;
 useLayoutStore.setState({locale:'ja-JP'});
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();});
it('清空して1秒の保存を待たず再読込しても前の客の下書きを復活させない',async()=>{
 store().updateTabFields(tabId,{customerId:42,customerName:'合成客A',plateNo:'1234',isDirty:true});
 render(<NewSlip/>);await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
 expect(loadDraft()?.tabs[0].customerName).toBe('合成客A');
 act(()=>{store().resetTabToNew(tabId,'担当');window.dispatchEvent(new Event('beforeunload',{cancelable:true}));});
 expect(loadDraft()?.tabs[0].customerName).toBe('');
 expect(loadDraft()?.tabs[0].customerId).toBeUndefined();
 expect(loadDraft()?.tabs[0].plateNo).toBe('');
});
it('再描画前の最新入力も同期保存し、未保存の離脱警告を残す',()=>{
 render(<NewSlip/>);const event=new Event('beforeunload',{cancelable:true});
 act(()=>{store().updateTabFields(tabId,{customerName:'合成客B',plateNo:'5678',isDirty:true});window.dispatchEvent(event);});
 expect(loadDraft()?.tabs[0].customerName).toBe('合成客B');expect(event.defaultPrevented).toBe(true);
});
it('保存領域が一杯なら従来のエラーを示し、清空前の下書きへ戻る離脱を警告する',()=>{
 render(<NewSlip/>);vi.mocked(localStorage.setItem).mockImplementation(()=>{throw new Error('quota');});
 const event=new Event('beforeunload',{cancelable:true});act(()=>{window.dispatchEvent(event);});
 expect(toast.error).toHaveBeenCalledWith(expect.any(String),{id:'draft-quota',duration:10000});
 expect(event.defaultPrevented).toBe(true);
});
