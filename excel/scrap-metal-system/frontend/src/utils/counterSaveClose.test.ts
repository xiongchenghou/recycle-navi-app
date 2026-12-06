// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {CounterSession} from '../api/counter';
import type {SlipTabState} from '../types';
import {discardCounterSession} from './counterDiscardedSessions';
import {counterSaveCloseNeedsNormalSave} from './counterSaveClose';
const tab={id:'save-close-owned-tab',plateNo:'9539',customerId:1,isDirty:true,savedSlipId:null} as SlipTabState;
const session: CounterSession={id:'save-close-owned-session',pcTabKey:tab.id,status:'COMPLETED',collectedAt:'2026-10-04T00:02:00'};
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());
describe('scanned save-and-close keeps authoritative save in SlipForm',()=>{
  it('collected completed and active sessions still require the normal save path',()=>{
    expect(counterSaveCloseNeedsNormalSave(tab,[session])).toBe(true);
    expect(counterSaveCloseNeedsNormalSave(tab,[{...session,status:'IN_PROGRESS',collectedAt:undefined}])).toBe(true);
  });
  it('no reception, unrelated order/tab and terminal discarded records do not lock a fresh order',()=>{
    expect(counterSaveCloseNeedsNormalSave(tab,[])).toBe(false);
    expect(counterSaveCloseNeedsNormalSave(tab,[{...session,pcTabKey:'different-tab'}])).toBe(false);
    expect(counterSaveCloseNeedsNormalSave(tab,[{...session,slipId:99}])).toBe(false);
    for(const status of ['CANCELLED','EXPIRED'] as const)expect(counterSaveCloseNeedsNormalSave(tab,[{...session,status}])).toBe(false);
    const old={...session,id:'save-close-explicitly-discarded'};discardCounterSession(tab.id,old.id);
    expect(counterSaveCloseNeedsNormalSave(tab,[old])).toBe(false);
  });
  it('an edited saved profile cannot bypass its frozen receipt even when the current-session list is empty',()=>{
    expect(counterSaveCloseNeedsNormalSave({...tab,savedSlipId:51,transactionProfileChoice:{choiceRev:'frozen'} as SlipTabState['transactionProfileChoice']},[])).toBe(true);
  });
  it('already normally saved clean orders can close without repeating saves',()=>{
    expect(counterSaveCloseNeedsNormalSave({...tab,savedSlipId:51,isDirty:false},[session])).toBe(false);
  });
});
