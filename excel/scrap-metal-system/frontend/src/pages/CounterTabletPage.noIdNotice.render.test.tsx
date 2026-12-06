// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode, Ref } from 'react';
import { NO_ID_ATTEMPT_TIMEOUT_MS } from '../utils/counterNoIdNotice';
/*
 * 🔴 本番 10-17（1.0 只読実測）: 平板の「証明書がない」は、送れなかった便を頁が catch で黙って捨てていた。
 * 客は押しても何も起きず、PC も何も知らない。頁の配線（handleNoId → 画面の状態）を本物の頁で通す。
 */
const api=vi.hoisted(()=>({poll:vi.fn(),current:vi.fn(),get:vi.fn(),read:vi.fn(),capture:vi.fn(),gum:vi.fn(),exit:vi.fn(),voice:vi.fn()}));
// 光の最低 1 往復（3400ms）は別の試験（scanMinSweep）が守る。ここの主題ではないので 0 にする
vi.mock('../utils/counterScanFace', async original => ({ ...await original<object>(), SCAN_MIN_SWEEP_MS: 0 }));
vi.mock('../api/counterAgent',async original=>({...await original<object>(),getCounterCredential:()=> 'synthetic-device-key',getCounterDeviceName:()=> '合成受付',getCounterShiftMode:()=> 'TEST',
  pollCounterSession:api.poll,fetchCurrentCounterSession:api.current,getCounterRegistration:api.get,requestCounterIdExit:api.exit}));
vi.mock('../utils/counterIdDocument',async original=>({...await original<object>(),readIdDocument:api.read}));
vi.mock('../utils/counterIdDocumentCapture',async original=>({...await original<object>(),grabFrame:api.capture}));
// 送り直しの間（1・2・4 秒）は待たない。回数と結果は本物の sendNoIdNotice が決める
vi.mock('../utils/counterNoIdNotice',async original=>{const real=await original<typeof import('../utils/counterNoIdNotice')>();
  return {...real,sendNoIdNotice:(send:(timeoutMs:number)=>Promise<void>,opts:{alive?:()=>boolean}={})=>real.sendNoIdNotice(send,{...opts,sleep:async()=>{}})};});
// 頁の声（p06「係員に連絡しました」）は届いたときだけ —— 頁がどの声を頼んだかだけ見る
vi.mock('../hooks/useCounterPageVoice',()=>({useCounterPageVoice:(cue:string|null)=>api.voice(cue)}));
vi.mock('../utils/counterArrivalVoice',()=>({unlockCounterVoice:vi.fn()}));
vi.mock('../stores/useCompanySettingsStore',()=>({useCompanySettingsStore:(select:(x:unknown)=>unknown)=>select({fetch:()=>Promise.resolve(),settings:{companyName:'合成会社'}})}));
vi.mock('../components/counter/CounterFaces',()=>({
  FaceLayout:({children}:{children:ReactNode})=><div>{children}</div>,FacePrimary:({children,onClick}:{children:ReactNode;onClick:()=>void})=><button onClick={onClick}>{children}</button>,FaceSecondary:({children,onClick}:{children:ReactNode;onClick:()=>void})=><button onClick={onClick}>{children}</button>,
  ScanFace:({videoRef,phase,onRead,onNoId,noIdNotice}:{videoRef:Ref<HTMLVideoElement>;phase:string;onRead:()=>void;onNoId?:()=>void;noIdNotice?:string|null})=>
    <div data-testid="scan-face"><video ref={videoRef} muted/><span>{phase}</span><button onClick={onRead}>scan-now</button>
      {onNoId&&<button onClick={onNoId}>no-id</button>}<span data-testid="no-id-notice">{noIdNotice??'none'}</span></div>,
  WaitForOperatorFace:()=> <div>operator</div>,DetailsFace:()=> <div>details</div>,SignatureFace:()=> <div>signature</div>,RegistrationKindFace:()=> <div>registration</div>,
  ProfileFace:()=> <div data-testid="profile-face"/>,
}));
import CounterTabletPage from './CounterTabletPage';
import { waitReceptionSettled } from '../utils/testing/counterTabletSettled';
import { __resetRememberedScannerForTest } from '../hooks/useCounterScanner';
const visit={id:'synthetic-visit',plateNo:'9902',step:'PROFILE',status:'IN_PROGRESS',displayJson:'{}'};
function stream(){const track={readyState:'live',stop:vi.fn(),addEventListener:vi.fn(),removeEventListener:vi.fn()};return {getTracks:()=>[track],getVideoTracks:()=>[track]} as unknown as MediaStream;}
beforeEach(()=>{vi.clearAllMocks();__resetRememberedScannerForTest();
  api.gum.mockReset().mockResolvedValue(stream());
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:api.gum,enumerateDevices:vi.fn().mockResolvedValue([{kind:'videoinput',deviceId:'czur-1',label:'CZUR Fancy'}]),addEventListener:vi.fn(),removeEventListener:vi.fn()}});
  api.poll.mockReset().mockResolvedValue({session:visit});
  api.current.mockReset().mockImplementation(()=>new Promise(()=>{}));
  api.get.mockReset().mockResolvedValue({companies:[],selection:null,declared:null,displayJson:'{}'});
  api.capture.mockReturnValue({cropped:true,imageBase64:'SYNTHETIC_FRAME',mime:'image/jpeg'});
  // 置いたが読めなかった（「もう一度置いてください」の頁）—— 本番で客が「証明書がない」を押す場面
  api.read.mockReset().mockImplementation(async(args:{onUploaded?:(id:number)=>void})=>{args.onUploaded?.(98);return {status:'FAILED',intakeId:98,intakeSha256:'a'.repeat(64),name:null,address:null};});
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
async function retryPage(){
  render(<CounterTabletPage/>);
  await waitFor(()=>expect(screen.getByTestId('scan-face')).toBeTruthy(),{timeout:4500});
  await waitReceptionSettled(api.current,'synthetic-visit');
  fireEvent.click(screen.getByText('scan-now'));await screen.findByText('RETRY');
}
describe('「証明書がない」を押したら必ず何か起きる', ()=>{
  it('届けば「伝えた」になる（送ったのはこの受付）',async()=>{
    api.exit.mockResolvedValue(undefined);
    await retryPage();
    fireEvent.click(screen.getByText('no-id'));
    await waitFor(()=>expect(screen.getByTestId('no-id-notice').textContent).toBe('SENT'));
    expect(api.exit).toHaveBeenCalledExactlyOnceWith(visit.id, NO_ID_ATTEMPT_TIMEOUT_MS);   // 長ポーリングの 35 秒を貰わない（Codex 審査 #883）
    // 🔴 #872（頁の声）と #883 の合流で、この声の条件が消えた変数を指して頁ごと落ちた（main 173478b14）
    await waitFor(()=>expect(api.voice).toHaveBeenLastCalledWith('p06'));
  });
  it('🔴 届かなければ 1 回目 + 3 回送り直して「届かなかった」を出す（黙らない）',async()=>{
    api.exit.mockRejectedValue({response:{status:409}});
    await retryPage();
    fireEvent.click(screen.getByText('no-id'));
    expect(screen.getByTestId('no-id-notice').textContent).toBe('SENDING');
    await waitFor(()=>expect(screen.getByTestId('no-id-notice').textContent).toBe('FAILED'));
    expect(api.exit).toHaveBeenCalledTimes(4);
    expect(api.exit.mock.calls.every(call=>call[0]===visit.id)).toBe(true);
    expect(api.voice.mock.calls.some(call=>call[0]==='p06')).toBe(false);   // 届いていないのに「お伝えしました」と言わない
  });
  it('呼んでいる間の二度押しでは 2 本目を送らない',async()=>{
    let finish!:()=>void;api.exit.mockImplementation(()=>new Promise<void>(r=>{finish=r;}));
    await retryPage();
    fireEvent.click(screen.getByText('no-id'));fireEvent.click(screen.getByText('no-id'));
    expect(api.exit).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(()=>expect(screen.getByTestId('no-id-notice').textContent).toBe('SENT'));
  });
});
