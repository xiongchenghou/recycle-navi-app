// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode, Ref } from 'react';
const api=vi.hoisted(()=>({poll:vi.fn(),current:vi.fn(),get:vi.fn(),read:vi.fn(),capture:vi.fn(),select:vi.fn(),gum:vi.fn(),step:vi.fn(),save:vi.fn()}));
vi.mock('../api/counterAgent',async original=>({...await original<object>(),getCounterCredential:()=> 'synthetic-device-key',getCounterDeviceName:()=> '合成受付',getCounterShiftMode:()=> 'TEST',
  pollCounterSession:api.poll,fetchCurrentCounterSession:api.current,getCounterRegistration:api.get,selectCounterRegistration:api.select,markCounterStep:api.step,saveCounterDeclared:api.save}));
vi.mock('../utils/counterIdDocument',async original=>({...await original<object>(),readIdDocument:api.read}));
vi.mock('../utils/counterIdDocumentCapture',async original=>({...await original<object>(),grabFrame:api.capture}));
// 読めた後の ✓（約 1.2 秒・草稿 v2）はこの試験の主題ではない。間は CounterTabletPage.scanReadOk.render.test.tsx が実寸で留める
vi.mock('../utils/counterScanFace',async original=>({...await original<object>(),SCAN_READ_OK_HOLD_MS:0,SCAN_MIN_SWEEP_MS:0}));
vi.mock('../utils/counterArrivalVoice',()=>({unlockCounterVoice:vi.fn()}));
vi.mock('../stores/useCompanySettingsStore',()=>({useCompanySettingsStore:(select:(x:unknown)=>unknown)=>select({fetch:()=>Promise.resolve(),settings:{companyName:'合成会社'}})}));
vi.mock('../components/counter/CounterFaces',()=>({
  FaceLayout:({children}:{children:ReactNode})=><div>{children}</div>,FacePrimary:({children,onClick}:{children:ReactNode;onClick:()=>void})=><button onClick={onClick}>{children}</button>,FaceSecondary:({children,onClick}:{children:ReactNode;onClick:()=>void})=><button onClick={onClick}>{children}</button>,
  ScanFace:({videoRef,camera,phase,onRead}:{videoRef:Ref<HTMLVideoElement>;camera:string;phase:string;onRead:()=>void})=><div data-testid="scan-face"><video ref={videoRef} muted/><span>{camera}</span><span>{phase}</span><button onClick={onRead}>scan-now</button></div>,
  WaitForOperatorFace:()=> <div>operator</div>,DetailsFace:()=> <div>details</div>,SignatureFace:()=> <div>signature</div>,RegistrationKindFace:()=> <div>registration</div>,
  ProfileFace:({name,address,phone}:{name:string;address:string;phone:string})=><div data-testid="profile-face"><span>{name}</span><span>{address}</span><input aria-label="phone" readOnly value={phone}/></div>,
}));
import CounterTabletPage from './CounterTabletPage';
import { __resetRememberedScannerForTest } from '../hooks/useCounterScanner';
const old={id:'old-active',plateNo:'5687',step:'PROFILE',status:'IN_PROGRESS',displayJson:'{}'};
const fresh={...old,id:'new-explicit-restart',displayJson:JSON.stringify({restartScanner:true})};
const empty={companies:[],selection:null,declared:null,displayJson:'{}'};
function stream() {const track={readyState:'live',stop:vi.fn(()=>{track.readyState='ended';}),addEventListener:vi.fn(),removeEventListener:vi.fn()};return {media:{getTracks:()=>[track],getVideoTracks:()=>[track]} as unknown as MediaStream,track};}
let finishOld!:(x:unknown)=>void;
let oldStream:ReturnType<typeof stream>,newStream:ReturnType<typeof stream>;
beforeEach(()=>{vi.clearAllMocks();__resetRememberedScannerForTest();oldStream=stream();newStream=stream();
  api.gum.mockReset().mockResolvedValueOnce(oldStream.media).mockResolvedValueOnce(newStream.media);
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:api.gum,enumerateDevices:vi.fn().mockResolvedValue([{kind:'videoinput',deviceId:'czur-1',label:'CZUR Fancy'}]),addEventListener:vi.fn(),removeEventListener:vi.fn()}});
  api.poll.mockReset().mockResolvedValueOnce({session:old}).mockResolvedValue({session:fresh});
  api.current.mockReset().mockImplementation((id:string)=>id===old.id?new Promise(r=>{finishOld=r;}):new Promise(()=>{}));
  api.get.mockReset().mockResolvedValue(empty);api.select.mockReset().mockResolvedValue({...empty,selection:{kind:'INDIVIDUAL'}});
  api.step.mockResolvedValue({});api.save.mockResolvedValue({});api.capture.mockReturnValue({cropped:true,imageBase64:'SYNTHETIC_FRAME',mime:'image/jpeg'});
  api.read.mockReset().mockImplementation(async(args:{onUploaded?:(id:number)=>void})=>{args.onUploaded?.(99);return {status:'DONE',intakeId:99,name:'合成新本人',address:'新証明書の住所'};});
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
async function forceRestart() {
  await act(async()=>finishOld({ended:'CANCELLED',session:null,idDocument:{status:'NONE'},version:'cancelled'}));
  await waitFor(()=>expect(api.current).toHaveBeenCalledWith(fresh.id,null));
  await waitFor(()=>expect(screen.getByTestId('scan-face')).toBeTruthy(),{timeout:4500});
  await waitFor(()=>expect(api.gum).toHaveBeenCalledTimes(2));
}
describe('fresh reception reopens real scanner hook and submits only the new OCR generation',()=>{
  it('ends old reception, reopens CZUR, then sends a new frame with only the new session ID',async()=>{
    render(<CounterTabletPage/>);await waitFor(()=>expect(api.current).toHaveBeenCalledWith(old.id,null));
    await forceRestart();expect(oldStream.track.stop).toHaveBeenCalledTimes(1);expect(oldStream.track.removeEventListener).toHaveBeenCalledWith('ended',expect.any(Function));
    fireEvent.click(screen.getByText('scan-now'));await screen.findByText('合成新本人');
    expect(api.read).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({sessionId:fresh.id,imageBase64:'SYNTHETIC_FRAME'}));
    expect((screen.getByLabelText('phone') as HTMLInputElement).value).toBe('');
    expect(api.read.mock.calls[0][0].signal.aborted).toBe(false);
  });
  it('failed OCR on the new session stays retryable and retries only that new session',async()=>{
    api.read.mockRejectedValueOnce(new Error('synthetic-upload-failure'));
    render(<CounterTabletPage/>);await waitFor(()=>expect(api.current).toHaveBeenCalledWith(old.id,null));await forceRestart();
    fireEvent.click(screen.getByText('scan-now'));await screen.findByText('RETRY');expect(screen.queryByTestId('profile-face')).toBeNull();
    fireEvent.click(screen.getByText('scan-now'));await screen.findByText('合成新本人');
    expect(api.read.mock.calls.map(call=>call[0].sessionId)).toEqual([fresh.id,fresh.id]);
  });
  /* 本番 2026-10-15 14:01（加耒様）: 1 回目は上がったが OCR が読めず（FAILED）、受付はその写しを指したまま。
     2 回目以降は頁が「写しなし（intakeId 0）」を名乗り続け、後端が毎回 409 COUNTER_SOURCE_CHANGED で断っていた。 */
  it('after an unreadable upload, the next scan names the uploaded copy so the server accepts it',async()=>{
    const sha='a'.repeat(64);
    api.read.mockImplementationOnce(async(args:{onUploaded?:(id:number)=>void})=>{args.onUploaded?.(98);return {status:'FAILED',intakeId:98,intakeSha256:sha,name:null,address:null};});
    render(<CounterTabletPage/>);await waitFor(()=>expect(api.current).toHaveBeenCalledWith(old.id,null));await forceRestart();
    fireEvent.click(screen.getByText('scan-now'));await screen.findByText('RETRY');
    fireEvent.click(screen.getByText('scan-now'));await screen.findByText('合成新本人');
    expect(api.read.mock.calls[0][0].sourceContext).toMatchObject({intakeId:0,sourceVersion:null});
    expect(api.read.mock.calls[1][0].sourceContext).toMatchObject({intakeId:98,sourceVersion:sha});
  });
  /* A の P2（#860）: 前の客の「読めなかった写し」を次の客の 1 回目で名乗ると、本 bug が入口を替えて再発する
     （新しい受付には写しが無いので、取り直しても何も得られない）。 */
  it('an unreadable copy from the previous reception is never named by the next reception',async()=>{
    api.read.mockImplementationOnce(async(args:{onUploaded?:(id:number)=>void})=>{args.onUploaded?.(96);return {status:'FAILED',intakeId:96,intakeSha256:'c'.repeat(64),name:null,address:null};});
    render(<CounterTabletPage/>);await waitFor(()=>expect(api.current).toHaveBeenCalledWith(old.id,null));
    fireEvent.click(screen.getByText('scan-now'));await screen.findByText('RETRY');
    await forceRestart();
    fireEvent.click(screen.getByText('scan-now'));await screen.findByText('合成新本人');
    expect(api.read.mock.calls.map(call=>call[0].sessionId)).toEqual([old.id,fresh.id]);
    expect(api.read.mock.calls[1][0].sourceContext).toMatchObject({intakeId:0,sourceVersion:null});
  });
  it('a rejected scan re-reads the server copy so the following scan is accepted',async()=>{
    const sha='b'.repeat(64);
    api.read.mockRejectedValueOnce({response:{data:{code:'COUNTER_SOURCE_CHANGED'}}});
    render(<CounterTabletPage/>);await waitFor(()=>expect(api.current).toHaveBeenCalledWith(old.id,null));await forceRestart();
    api.current.mockImplementation((id:string,version?:string|null)=>id===fresh.id&&version===undefined
      ?Promise.resolve({session:fresh,ended:null,idDocument:{status:'FAILED',intakeId:97,intakeSha256:sha,name:null,address:null}})
      :new Promise(()=>{}));
    fireEvent.click(screen.getByText('scan-now'));await screen.findByText('RETRY');
    await waitFor(()=>expect(api.current).toHaveBeenCalledWith(fresh.id));
    fireEvent.click(screen.getByText('scan-now'));await screen.findByText('合成新本人');
    expect(api.read.mock.calls[1][0].sourceContext).toMatchObject({intakeId:97,sourceVersion:sha});
  });
  it('aborts old OCR polling and never lets its late upload/reading populate the fresh reception',async()=>{
    let finishRead!:(x:unknown)=>void;api.read.mockImplementationOnce(()=>new Promise(r=>{finishRead=r;}));
    render(<CounterTabletPage/>);await waitFor(()=>expect(api.current).toHaveBeenCalledWith(old.id,null));
    fireEvent.click(screen.getByText('scan-now'));await waitFor(()=>expect(api.read).toHaveBeenCalledTimes(1));
    const oldSignal=api.read.mock.calls[0][0].signal as AbortSignal;await forceRestart();expect(oldSignal.aborted).toBe(true);
    await act(async()=>finishRead({status:'DONE',intakeId:7,name:'旧本人の遅着',address:'旧住所'}));
    expect(screen.queryByText('旧本人の遅着')).toBeNull();expect(screen.queryByTestId('profile-face')).toBeNull();
    fireEvent.click(screen.getByText('scan-now'));await screen.findByText('合成新本人');
    expect(api.read.mock.calls.map(call=>call[0].sessionId)).toEqual([old.id,fresh.id]);
  });
});
