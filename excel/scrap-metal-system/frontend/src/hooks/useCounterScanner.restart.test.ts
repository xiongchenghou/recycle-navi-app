// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetRememberedScannerForTest, useCounterScanner } from './useCounterScanner';

function stream() {
  const listeners = new Map<string, Set<() => void>>();
  const track = { readyState:'live', stop:vi.fn(()=>{track.readyState='ended';}),
    addEventListener:(name:string,fn:()=>void)=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name)!.add(fn);},
    removeEventListener:(name:string,fn:()=>void)=>listeners.get(name)?.delete(fn) };
  return { media:{getTracks:()=>[track],getVideoTracks:()=>[track]} as unknown as MediaStream,track,listeners };
}
const gum=vi.fn(),enumerate=vi.fn();
beforeEach(()=>{__resetRememberedScannerForTest();gum.mockReset();enumerate.mockReset().mockResolvedValue([{kind:'videoinput',deviceId:'czur-1',label:'CZUR Fancy'}]);
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:gum,enumerateDevices:enumerate}});});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('explicit reception restart releases the scanner once',()=>{
  it('stops the old stream/listener and opens CZUR for a new restart session, without restarting ordinary customers',async()=>{
    const old=stream(),fresh=stream();gum.mockResolvedValueOnce(old.media).mockResolvedValueOnce(fresh.media);
    const hook=renderHook(({key})=>useCounterScanner(true,key),{initialProps:{key:undefined as string|undefined}});
    await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
    hook.rerender({key:'new-fresh-session'});
    await waitFor(()=>expect(gum).toHaveBeenCalledTimes(2));
    await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
    expect(old.track.stop).toHaveBeenCalledTimes(1);expect(old.listeners.get('ended')?.size??0).toBe(0);
    expect(gum.mock.calls[1][0]).toMatchObject({video:{deviceId:{exact:'czur-1'}}});
    hook.rerender({key:'new-fresh-session'});hook.rerender({key:undefined});
    expect(gum).toHaveBeenCalledTimes(2);expect(fresh.track.stop).not.toHaveBeenCalled();
  });
  it('discards a late opening from the old generation before opening the new session camera',async()=>{
    const old=stream(),fresh=stream();let release!:(s:MediaStream)=>void;
    gum.mockImplementationOnce(()=>new Promise(r=>{release=r;})).mockResolvedValueOnce(fresh.media);
    const hook=renderHook(({key})=>useCounterScanner(true,key),{initialProps:{key:undefined as string|undefined}});
    await waitFor(()=>expect(gum).toHaveBeenCalledTimes(1));hook.rerender({key:'new-after-inflight'});
    // A pending OS camera request cannot be aborted. It must not block the explicit new generation.
    await waitFor(()=>expect(gum).toHaveBeenCalledTimes(2));
    await act(async()=>release(old.media));
    await waitFor(()=>expect(gum).toHaveBeenCalledTimes(2));await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
    expect(old.track.stop).toHaveBeenCalledTimes(1);expect(fresh.track.stop).not.toHaveBeenCalled();
  });
  it('shows denied after a forced reopen fails and supports a direct manual retry',async()=>{
    const old=stream(),fresh=stream();gum.mockResolvedValueOnce(old.media)
      .mockRejectedValueOnce(Object.assign(new Error('denied'),{name:'NotAllowedError'})).mockResolvedValueOnce(fresh.media);
    const hook=renderHook(({key})=>useCounterScanner(true,key),{initialProps:{key:undefined as string|undefined}});
    await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));hook.rerender({key:'fresh-denied'});
    await waitFor(()=>expect(hook.result.current.camera).toBe('DENIED'));expect(old.track.stop).toHaveBeenCalledTimes(1);
    await act(async()=>{await hook.result.current.open();});expect(hook.result.current.camera).toBe('READY');expect(gum).toHaveBeenCalledTimes(3);
  });
});
