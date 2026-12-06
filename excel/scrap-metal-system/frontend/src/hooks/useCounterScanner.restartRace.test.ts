// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { __resetRememberedScannerForTest, useCounterScanner } from './useCounterScanner';
const gum = vi.fn(), enumerate = vi.fn();
const scanner = [{kind:'videoinput',deviceId:'czur-1',label:'CZUR Fancy'}];
function stream() {
  const track = {readyState:'live',stop:vi.fn(),addEventListener:vi.fn(),removeEventListener:vi.fn()};
  return {getTracks:()=>[track],getVideoTracks:()=>[track]} as unknown as MediaStream;
}
beforeEach(()=>{
  __resetRememberedScannerForTest();gum.mockReset();enumerate.mockReset().mockResolvedValue(scanner);
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:gum,enumerateDevices:enumerate}});
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();});
it('late old enumeration cannot hide an already ready force-restarted camera',async()=>{
  let release!:(v:unknown)=>void;
  enumerate.mockImplementationOnce(()=>new Promise(r=>{release=r;})).mockResolvedValue(scanner);
  gum.mockResolvedValue(stream());
  const hook=renderHook(({key})=>useCounterScanner(true,key),{initialProps:{key:undefined as string|undefined}});
  await waitFor(()=>expect(enumerate).toHaveBeenCalledTimes(1));
  hook.rerender({key:'fresh-session'});
  await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
  await act(async()=>release([{kind:'videoinput',deviceId:'builtin',label:'FaceTime HD Camera'}]));
  expect(hook.result.current.camera).toBe('READY');
});
it('late old enumeration cannot acquire another stream after force restart',async()=>{
  let release!:(v:unknown)=>void;
  enumerate.mockImplementationOnce(()=>new Promise(r=>{release=r;})).mockResolvedValue(scanner);
  gum.mockResolvedValueOnce(stream()).mockResolvedValueOnce(stream());
  const hook=renderHook(({key})=>useCounterScanner(true,key),{initialProps:{key:undefined as string|undefined}});
  await waitFor(()=>expect(enumerate).toHaveBeenCalledTimes(1));
  hook.rerender({key:'fresh-session'});
  await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
  await act(async()=>release(scanner));
  expect(gum).toHaveBeenCalledTimes(1);
});

for (const lateDevices of [
  [{kind:'videoinput',deviceId:'builtin',label:'FaceTime HD Camera'}],
  scanner,
]) {
  it(`late post-permission enumeration cannot alter a new generation (${lateDevices[0].deviceId})`,async()=>{
    let release!:(v:unknown)=>void;
    const probe=stream();
    enumerate.mockResolvedValueOnce([{kind:'videoinput',deviceId:'',label:''}])
      .mockImplementationOnce(()=>new Promise(r=>{release=r;})).mockResolvedValue(scanner);
    gum.mockResolvedValueOnce(probe).mockResolvedValue(stream());
    const hook=renderHook(({key})=>useCounterScanner(true,key),{initialProps:{key:undefined as string|undefined}});
    await waitFor(()=>expect(enumerate).toHaveBeenCalledTimes(2));
    expect(probe.getTracks()[0].stop).toHaveBeenCalledTimes(1);
    hook.rerender({key:'fresh-after-probe'});
    await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
    await act(async()=>release(lateDevices));
    expect(hook.result.current.camera).toBe('READY');
    expect(gum).toHaveBeenCalledTimes(2);
  });
}
it('a delayed NotReadable retry cannot reenter an obsolete generation',async()=>{
  vi.useFakeTimers();
  let release!:(v:MediaStream)=>void;
  gum.mockRejectedValueOnce(Object.assign(new Error('busy'),{name:'NotReadableError'}))
    .mockImplementationOnce(()=>new Promise(r=>{release=r;})).mockResolvedValue(stream());
  enumerate.mockResolvedValue(scanner);
  const hook=renderHook(({key})=>useCounterScanner(true,key),{initialProps:{key:undefined as string|undefined}});
  await act(async()=>{});
  // NotReadable の 300ms 待ちと、OPENING の時間切れ（SCAN_OPENING_TIMEOUT_MS）の 2 本
  expect(vi.getTimerCount()).toBe(2);
  hook.rerender({key:'fresh-before-retry'});
  await act(async()=>{});
  expect(gum).toHaveBeenCalledTimes(2);
  await act(async()=>{await vi.advanceTimersByTimeAsync(300);});
  expect(gum).toHaveBeenCalledTimes(2);
  expect(enumerate).toHaveBeenCalledTimes(2);
  await act(async()=>release(stream()));
  expect(hook.result.current.camera).toBe('READY');
});
it('a late remembered-device failure cannot erase the new generation device or reopen it',async()=>{
  let reject!:(e:Error)=>void;
  gum.mockResolvedValueOnce(stream()).mockImplementationOnce(()=>new Promise((_resolve,r)=>{reject=r;})).mockResolvedValue(stream());
  enumerate.mockResolvedValue(scanner);
  const hook=renderHook(({key})=>useCounterScanner(true,key),{initialProps:{key:undefined as string|undefined}});
  await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
  hook.rerender({key:'pending-remembered'});
  await waitFor(()=>expect(gum).toHaveBeenCalledTimes(2));
  hook.rerender({key:'fresh-remembered'});
  await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
  await act(async()=>reject(Object.assign(new Error('old device missing'),{name:'OverconstrainedError'})));
  expect(gum).toHaveBeenCalledTimes(3);
  expect(enumerate).toHaveBeenCalledTimes(1);
  hook.rerender({key:'still-remembered'});
  await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
  expect(gum).toHaveBeenCalledTimes(4);
  expect(enumerate).toHaveBeenCalledTimes(1);
});
it('a devicechange enumeration started before restart cannot release the fresh stream',async()=>{
  let onChange!:()=>void, release!:(v:unknown)=>void;
  const fresh=stream();
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:gum,enumerateDevices:enumerate,
    addEventListener:(_event:string,fn:()=>void)=>{onChange=fn;},removeEventListener:vi.fn()}});
  gum.mockResolvedValueOnce(stream()).mockResolvedValueOnce(fresh);
  const hook=renderHook(({key})=>useCounterScanner(true,key),{initialProps:{key:undefined as string|undefined}});
  await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
  enumerate.mockImplementationOnce(()=>new Promise(r=>{release=r;}));
  act(()=>onChange());
  hook.rerender({key:'fresh-after-devicechange'});
  await waitFor(()=>expect(gum).toHaveBeenCalledTimes(2));
  await waitFor(()=>expect(hook.result.current.camera).toBe('READY'));
  await act(async()=>release([{kind:'videoinput',deviceId:'builtin',label:'FaceTime HD Camera'}]));
  expect(hook.result.current.camera).toBe('READY');
  expect(fresh.getTracks()[0].stop).not.toHaveBeenCalled();
  expect(gum).toHaveBeenCalledTimes(2);
});
it('an enumeration that finishes after unmount cannot request camera permission',async()=>{
  let release!:(v:unknown)=>void;
  enumerate.mockImplementationOnce(()=>new Promise(r=>{release=r;}));
  gum.mockResolvedValue(stream());
  const hook=renderHook(()=>useCounterScanner(true));
  await waitFor(()=>expect(enumerate).toHaveBeenCalledTimes(1));
  hook.unmount();
  await act(async()=>release([{kind:'videoinput',deviceId:'',label:''}]));
  expect(gum).not.toHaveBeenCalled();
});
