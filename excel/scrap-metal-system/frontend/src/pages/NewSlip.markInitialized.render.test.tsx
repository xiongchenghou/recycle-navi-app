// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { loadDraft } from '../utils/draftStorage';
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
beforeEach(()=>{
 vi.useFakeTimers();vi.clearAllMocks();
 const values=new Map<string,string>();
 vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
 vi.stubGlobal('localStorage',{getItem:vi.fn((k:string)=>values.get(k)??null),setItem:vi.fn((k:string,v:string)=>values.set(k,v)),removeItem:vi.fn((k:string)=>values.delete(k))});
 store().closeAllTabs();useLayoutStore.setState({locale:'ja-JP'});
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();});
it('🔴 下書きが無い初回訪問でも initialized が true になる（外場標签の輪詢が始まる・2.2 DT3 #5）',async()=>{
 useSlipTabStore.setState({initialized:false});
 expect(loadDraft()).toBeNull();
 render(<NewSlip/>);await act(async()=>{await vi.advanceTimersByTimeAsync(10);});
 expect(store().initialized).toBe(true);
});
