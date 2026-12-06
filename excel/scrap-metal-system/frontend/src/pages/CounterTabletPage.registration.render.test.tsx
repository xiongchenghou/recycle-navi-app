// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { CounterRegistrationState } from '../api/counterAgent';
const api = vi.hoisted(() => ({ recover:vi.fn(), poll:vi.fn(), current:vi.fn(), get:vi.fn(), select:vi.fn(), confirm:vi.fn(), resolve:vi.fn(), step:vi.fn(), save:vi.fn(), capture:vi.fn(), signature:vi.fn(), read:vi.fn(), detailsConfirm:vi.fn(), realSignature:vi.fn() }));
vi.mock('../api/counterAgent', async importOriginal => ({ ...await importOriginal<object>(), getCounterCredential:()=> 'test-key', getCounterDeviceName:()=> '合成受付',getCounterShiftMode:()=> 'TEST',pollCounterSession:api.poll,fetchCurrentCounterSession:api.current,getCounterRegistration:api.get,selectCounterRegistration:api.select,confirmCounterRegistration:api.confirm,resolveCounterDocument:api.resolve,markCounterStep:api.step,postCounterSignature:api.signature,confirmCounterSession:api.detailsConfirm,saveCounterDeclared:api.save }));
vi.mock('../utils/counterIdDocument',async original=>({...await original<object>(),readIdDocument:api.read}));
vi.mock('../hooks/useCounterScanner',()=>({useCounterScanner:()=>({videoRef:{current:null},camera:'ready',streamVerdict:null,capture:api.capture,open:vi.fn(),recover:api.recover})}));
// 読めた後の ✓（約 1.2 秒・草稿 v2）はこの試験の主題ではない。間は CounterTabletPage.scanReadOk.render.test.tsx が実寸で留める
vi.mock('../utils/counterScanFace',async original=>({...await original<object>(),SCAN_READ_OK_HOLD_MS:0,SCAN_MIN_SWEEP_MS:0}));
vi.mock('../utils/counterArrivalVoice',()=>({unlockCounterVoice:vi.fn()}));
// jsdom has no layout; supply a non-zero measured host for the actual signature canvas.
vi.mock('../hooks/useMeasuredBox',()=>({useMeasuredBox:()=>[()=>{}, {width:980,height:400}]}));
vi.mock('../stores/useCompanySettingsStore',()=>({useCompanySettingsStore:(select:(x:unknown)=>unknown)=>select({fetch:()=>Promise.resolve(),settings:{companyName:'合成会社'}})}));
vi.mock('../components/counter/CounterFaces',async original=>{
 const actual=await original<typeof import('../components/counter/CounterFaces')>();
 return {
 FaceLayout:({children,main,aside}:{children:ReactNode;main?:ReactNode;aside?:ReactNode})=><div>{children}{main}{aside}</div>, FacePrimary:({children,onClick}:{children:ReactNode;onClick:()=>void})=><button onClick={onClick}>{children}</button>,FaceSecondary:({children,onClick}:{children:ReactNode;onClick:()=>void})=><button onClick={onClick}>{children}</button>,FaceActions:({primary,back}:{primary:ReactNode;back:ReactNode})=><div>{back}{primary}</div>,
 ScanFace:({onRead}:{onRead:()=>void})=> <div>scanning<button onClick={onRead}>scan-again</button></div>, WaitForOperatorFace:()=> <div>operator</div>, DetailsFace:({onConfirm,busy,onBack}:{onConfirm:()=>void;busy:boolean;onBack?:()=>void})=> <div>details<button disabled={busy} onClick={onConfirm}>confirm-current-details</button><button onClick={()=>onBack?.()}>details-back</button></div>, SignatureFace:(props:React.ComponentProps<typeof actual.SignatureFace>)=>api.realSignature()?<actual.SignatureFace {...props}/>:<div>signature{props.resignBanner && <span>resign-banner</span>}<button onClick={()=>props.onBack?.()}>sign-back</button><button disabled={props.busy} onClick={()=>props.onSubmit({pngBase64:'AA==',strokes:[],summary:{pointCount:3,strokeCount:1,durationMs:100,hasPressure:false,inputKind:'TOUCH'},width:700,height:240})}>sign-current-profile</button></div>,
 RegistrationKindFace:({onPick}:{onPick:(k:string)=>void})=><div data-testid="standalone-kind"><button onClick={()=>onPick('CORPORATE')}>company-kind</button><button onClick={()=>onPick('INDIVIDUAL')}>individual-kind</button></div>,
 ProfileFace:({resignNotice,name,address,phone,onChangePhone,onConfirm,onBack,registrationKind,onPickRegistrationKind,registrationBusy,registrationCanConfirm,companyPending,companySummary,plate}:{resignNotice?:{kind:string;fields?:string[]};plate:{region:string;plateClass:string;kana:string;plateNo?:string};name:string;address:string;phone:string;onChangePhone:(s:string)=>void;onConfirm:()=>void;onBack:()=>void;registrationKind:string;onPickRegistrationKind:(k:string)=>void;registrationBusy:boolean;registrationCanConfirm:boolean;companyPending:boolean;companySummary?:{name:string}})=><div data-testid="confirmation-face"><span data-testid="resign-notice">{(resignNotice?.kind ?? '')+(resignNotice?.fields ? ':'+resignNotice.fields.join(',') : '')}</span><div data-testid="kind-toggle" data-value={registrationKind}><button disabled={registrationBusy} onClick={()=>onPickRegistrationKind('CORPORATE')}>company-kind</button><button disabled={registrationBusy} onClick={()=>onPickRegistrationKind('INDIVIDUAL')}>individual-kind</button><button disabled={registrationBusy} onClick={()=>onPickRegistrationKind('SOLE_PROPRIETOR')}>sole-kind</button></div><span>{name}</span><span>{address}</span><span>{companySummary?.name}</span><span data-testid="profile-plate-no">{plate.plateNo}</span>{companyPending && <span>waiting-for-pc-company</span>}<input aria-label="personal-phone" value={phone} onChange={e=>onChangePhone(e.target.value)}/><input aria-label="plate-region" value={plate.region} readOnly/><input aria-label="plate-class" value={plate.plateClass} readOnly/><input aria-label="plate-kana" value={plate.kana} readOnly/><button disabled={registrationBusy || !registrationCanConfirm} onClick={onConfirm}>confirm-person</button><button onClick={onBack}>profile-back</button></div>,
};});
import CounterTabletPage from './CounterTabletPage';
import { PEN_RETURN_HINT_MS } from '../utils/counterPenGuide';
// 表示済みの入力やAPI呼出だけでは選択は完了していない。次の人操作は返事が届いて釦が復帰してから。
// 「呼ばれた・釦はまだ灰色になっていない」の一瞬に押すと、送信中の守衛（registrationInFlight）が黙って捨てる。
// CI の忙しい時に 30ms 遅延の便だけ「2 回のはずが 1 回」で時々赤かった（2026-11〜12）。返事の決着まで待って塞ぐ。
async function waitForIndividualSelection(callCount:number) {
 await waitFor(()=>{
  expect(api.select).toHaveBeenCalledTimes(callCount);
  expect(api.select.mock.settledResults.filter(r=>r.type!=='incomplete')).toHaveLength(callCount);
  expect(screen.getByText('individual-kind')).toHaveProperty('disabled',false);
 });
}
async function chooseIndividual(callCount:number) {
 await waitForIndividualSelection(callCount-1);
 fireEvent.click(screen.getByText('individual-kind'));
 await waitForIndividualSelection(callCount);
}

const session={id:'session-1',plateNo:'1234',step:'PROFILE',status:'IN_PROGRESS',displayJson:'{}'};
const scanned={status:'DONE',intakeId:7,intakeSha256:'0'.repeat(64),name:'合成 太郎',address:'証明書の住所'};
const empty={companies:[],selection:null,declared:null,displayJson:'{}'};
const corporate={companies:[{id:22,name:'合成会社',address:'会社住所',phone:'000-0000-9999'}],selection:{kind:'CORPORATE',companyId:22,returningPerson:{phone:'000-0000-0011',occupation:'会社員'}},declared:null,displayJson:JSON.stringify({partyKind:'CORPORATE',pcCustomerId:22,companyCheck:{state:'CONFIRMED',companyId:22},company:{name:'合成会社',phone:'000-0000-9999'},contact:{id:4,phone:'000-0000-0011'}})};
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});
beforeEach(()=>{vi.clearAllMocks();Object.values(api).forEach(mock=>mock.mockReset());api.poll.mockResolvedValue({session});api.current.mockResolvedValueOnce({session,idDocument:scanned,version:'v1'}).mockImplementation(()=>new Promise(()=>{}));api.get.mockResolvedValue({...empty,companies:corporate.companies});api.step.mockResolvedValue({});api.signature.mockResolvedValue({});api.save.mockResolvedValue({});api.select.mockImplementation((_id,p)=>Promise.resolve(p.kind==='CORPORATE'?corporate:{...empty,selection:{kind:p.kind}}));api.confirm.mockImplementation((_id,declared)=>Promise.resolve({...corporate,declared,selection:{...corporate.selection,confirmed:true}}));});
describe('customer chooses transaction party after scan',()=>{
 const personalConfirmation = () => {
  api.confirm.mockImplementation((_id,declared)=>Promise.resolve({...empty,declared,selection:{kind:'INDIVIDUAL',confirmed:true,person:declared}}));
 };
 const readyPersonal = async () => {
  personalConfirmation();render(<CounterTabletPage/>);
  await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
 };
 const resolved = (state='EXISTING') => ({state,customerId:101,documentId:201,intakeId:7,intakeSha256:scanned.intakeSha256,basis:'DOC_NO',reason:'証明書で一致',candidateIds:[101]});
 const latestBound = () => ({session:{...session,displayJson:JSON.stringify({partySelection:{kind:'INDIVIDUAL',personalCustomerId:101,confirmed:true}})},idDocument:scanned,version:'resolved-v2'});
 it.each([false,true])('server receipt domain %s is sent by the actual Tablet read handler after the adopted proof is gone',async testMode=>{
  const displayJson=JSON.stringify({storedFrontSourceContextRequired:true,transactionProfileSeed:{accountSelectionVersion:'account-current',vehicleVersion:'vehicle-current'}});
  const trusted={...session,testMode,displayJson};
  api.get.mockResolvedValue({...empty,displayJson});
  api.select.mockImplementation((_id,p)=>Promise.resolve({...empty,displayJson,selection:{kind:p.kind}}));
  api.poll.mockResolvedValue({session:trusted});
  api.current.mockReset().mockResolvedValueOnce({session:trusted,idDocument:scanned,version:'after-first-rescan'}).mockImplementation(()=>new Promise(()=>{}));
  await readyPersonal();
  api.capture.mockReturnValue({cropped:true,imageBase64:'AA==',mime:'image/png'});
  api.read.mockImplementation(()=>new Promise(()=>{}));
  fireEvent.click(screen.getByText('profile-back'));fireEvent.click(await screen.findByText('scan-again'));
  await waitFor(()=>expect(api.read).toHaveBeenCalledTimes(1));
  expect(api.read.mock.calls[0][0].sourceContext).toEqual({intakeId:7,sourceVersion:scanned.intakeSha256,accountSelectionVersion:'account-current',vehicleVersion:'vehicle-current',testMode});
 });
 it('unknown server receipt domain never falls back to paired TEST mode and remains recoverable',async()=>{
  const trusted={...session,displayJson:JSON.stringify({storedFrontSourceContextRequired:true})};
  api.get.mockResolvedValue({...empty,displayJson:trusted.displayJson});
  api.select.mockImplementation((_id,p)=>Promise.resolve({...empty,displayJson:trusted.displayJson,selection:{kind:p.kind}}));
  api.poll.mockResolvedValue({session:trusted});
  api.current.mockReset().mockResolvedValueOnce({session:trusted,idDocument:scanned,version:'unknown-domain'}).mockImplementation(()=>new Promise(()=>{}));
  await readyPersonal();
  api.capture.mockReturnValue({cropped:true,imageBase64:'AA==',mime:'image/png'});
  fireEvent.click(screen.getByText('profile-back'));fireEvent.click(await screen.findByText('scan-again'));
  await screen.findByRole('alert');
  expect(api.capture).not.toHaveBeenCalled();expect(api.read).not.toHaveBeenCalled();
 });
 it('a current response can supply the trusted receipt domain without changing the display before retry',async()=>{
  let refresh!:(value:unknown)=>void;
  const displayJson=JSON.stringify({storedFrontSourceContextRequired:true,transactionProfileSeed:{accountSelectionVersion:'account-current',vehicleVersion:'vehicle-current'}});
  const old={...session,displayJson};
  api.get.mockResolvedValue({...empty,displayJson});
  api.select.mockImplementation((_id,p)=>Promise.resolve({...empty,displayJson,selection:{kind:p.kind}}));
  api.poll.mockResolvedValue({session:old});
  api.current.mockReset().mockResolvedValueOnce({session:old,idDocument:scanned,version:'unknown-domain'})
    .mockImplementationOnce(()=>new Promise(resolve=>{refresh=resolve;})).mockImplementation(()=>new Promise(()=>{}));
  await readyPersonal();
  api.capture.mockReturnValue({cropped:true,imageBase64:'AA==',mime:'image/png'});
  api.read.mockImplementation(()=>new Promise(()=>{}));
  fireEvent.click(screen.getByText('profile-back'));fireEvent.click(await screen.findByText('scan-again'));
  await screen.findByRole('alert');expect(api.read).not.toHaveBeenCalled();
  await waitFor(()=>expect(refresh).toBeTypeOf('function'));
  await act(async()=>refresh({session:{...old,testMode:false},idDocument:scanned,version:'domain-now-known'}));
  fireEvent.click(await screen.findByText('scan-again'));
  await waitFor(()=>expect(api.read).toHaveBeenCalledTimes(1));
  expect(api.read.mock.calls[0][0].sourceContext).toMatchObject({intakeId:7,testMode:false,accountSelectionVersion:'account-current',vehicleVersion:'vehicle-current'});
 });
 it.each(['CANCELLED','EXPIRED'])('signature polling still consumes %s without retaining the active signature face',async ended=>{
  let deliver!:(value:unknown)=>void;
  const manual={...session,step:'SIGNATURE',displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',manualSourceSessionId:'history-A'})};
  api.poll.mockReset().mockResolvedValueOnce({session:manual}).mockImplementation(()=>new Promise(()=>{}));
  api.current.mockReset().mockImplementationOnce(()=>new Promise(resolve=>{deliver=resolve;})).mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...empty,displayJson:manual.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'申告A',address:'住所A',phone:'000-0000-0011'}});
  render(<CounterTabletPage/>);await screen.findByText('住所A');fireEvent.click(screen.getByText('confirm-person'));await screen.findByText('signature');
  await act(async()=>deliver({session:null,ended,version:'ended-while-signing'}));
  await waitFor(()=>expect(screen.queryByText('signature')).toBeNull());
  await waitFor(()=>expect(api.poll).toHaveBeenCalledTimes(2));
  expect(api.signature).not.toHaveBeenCalled();expect(api.detailsConfirm).not.toHaveBeenCalled();
 });
 it('signature domain metadata refresh preserves the actual canvas, strokes and frozen profile',async()=>{
  let deliver!:(value:unknown)=>void;
  const manual={...session,step:'SIGNATURE',displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',manualSourceSessionId:'history-A',declared:{name:'申告A',address:'住所A',phone:'000-0000-0011'}})};
  api.realSignature.mockReturnValue(true);
  const ctx={setTransform:vi.fn(),beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),quadraticCurveTo:vi.fn(),arc:vi.fn(),fill:vi.fn(),stroke:vi.fn(),clearRect:vi.fn()};
  // 仮描きの層（線の先端）は毎回消して描き直すので、本描きの canvas とは別の假 ctx で数える
  const preview={...ctx,clearRect:vi.fn(),stroke:vi.fn()};
  // 署名のお手本「佐藤 金属」は枠の上の小窓の自前の canvas に描く（署名の canvas ではない）ので、これも別の假 ctx
  const demo={...ctx,clearRect:vi.fn(),stroke:vi.fn()};
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){return (this.dataset.testid==='counter-sign-preview'?preview:this.closest('.counter-sign-mini')?demo:ctx) as unknown as CanvasRenderingContext2D;} as unknown as HTMLCanvasElement['getContext']);
  vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/png;base64,synthetic-signature');
  vi.spyOn(HTMLCanvasElement.prototype,'getBoundingClientRect').mockReturnValue({left:0,top:0,width:700,height:240,right:700,bottom:240,x:0,y:0,toJSON:()=>{}});
  api.poll.mockResolvedValue({session:manual});
  api.current.mockReset().mockImplementationOnce(()=>new Promise(resolve=>{deliver=resolve;})).mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...empty,displayJson:manual.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'申告A',address:'住所A',phone:'000-0000-0011'}});
  render(<CounterTabletPage/>);await screen.findByText('住所A');fireEvent.click(screen.getByText('confirm-person'));
  const canvas=await screen.findByTestId('counter-sign-canvas');
  for(const [type,x,y] of [['pointerdown',50,50],['pointermove',100,80],['pointerup',100,80]] as const){
   const e=new Event(type,{bubbles:true,cancelable:true});Object.defineProperties(e,{pointerId:{value:1},clientX:{value:x},clientY:{value:y},pressure:{value:0.5},pointerType:{value:'touch'}});fireEvent(canvas,e);
  }
  expect(ctx.stroke).toHaveBeenCalled();
  const drawCount=ctx.stroke.mock.calls.length;
  await act(async()=>deliver({session:{...manual,testMode:false,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',manualSourceSessionId:'history-B',idDoc:{name:'更新B',address:'更新住所B'}})},idDocument:{...scanned,intakeId:8,name:'更新B',address:'更新住所B'},version:'updated-during-ink'}));
  expect(screen.getByTestId('counter-sign-canvas')).toBe(canvas);
  expect(ctx.clearRect).not.toHaveBeenCalled();expect(ctx.stroke).toHaveBeenCalledTimes(drawCount);
  fireEvent.click(screen.getByTestId('counter-sign-submit'));
  await waitFor(()=>expect(api.signature).toHaveBeenCalledTimes(1));
  const sent=api.signature.mock.calls[0][0];
  expect(JSON.parse(sent.strokeJson)).toHaveLength(1);expect(JSON.parse(sent.strokeJson)[0]).toHaveLength(2);
  const submitted=JSON.parse(sent.displayJson);
  expect(submitted.manualSourceSessionId).toBe('history-A');
  expect(submitted.declared).toMatchObject({name:'申告A',address:'住所A'});
  expect(JSON.stringify(submitted)).not.toContain('更新B');expect(JSON.stringify(submitted)).not.toContain('更新住所B');
 });
 it('allows a different confirmed visitor to sign while retaining the PC account and requiring the current receipt source',async()=>{
  api.resolve.mockResolvedValue({...resolved('VISIT_ONLY'),documentId:null,basis:'CURRENT_VISIT'});
  await readyPersonal();
  fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'000-0000-0011'}});
  const person={name:scanned.name,address:scanned.address,phone:'000-0000-0011'};
  api.current.mockResolvedValueOnce({session:{...session,customerId:101,displayJson:JSON.stringify({pcCustomerId:101,
   partySelection:{kind:'INDIVIDUAL',confirmed:true,person},currentTransactionVisitor:{version:'visitor-1',sessionId:session.id,
    accountId:101,intakeId:7,sha256:scanned.intakeSha256,person}})},idDocument:scanned,version:'visit-v2'});
  fireEvent.click(screen.getByText('confirm-person'));
  await screen.findByText('signature');
  expect(api.resolve.mock.calls[0][0].currentVisitOnly).toBe(true);
 });
 it.each(['COUNTER_SOURCE_CHANGED','STORED_DOCUMENT_CHANGED'])('treats %s as a source change and never carries its alert into the next receipt',async code=>{
  let endCurrent!:(value:unknown)=>void;
  api.poll.mockReset().mockResolvedValueOnce({session}).mockImplementation(()=>new Promise(()=>{}));
  api.current.mockReset().mockResolvedValueOnce({session,idDocument:scanned,version:'scan-A'})
   .mockImplementationOnce(()=>new Promise(resolve=>{endCurrent=resolve;})).mockImplementation(()=>new Promise(()=>{}));
  await readyPersonal();
  api.capture.mockReturnValue({cropped:true,imageBase64:'AA==',mime:'image/png'});
  api.read.mockRejectedValue({response:{data:{code}}});
  fireEvent.click(screen.getByText('profile-back'));fireEvent.click(await screen.findByText('scan-again'));
  await waitFor(()=>expect(api.read).toHaveBeenCalledTimes(1));
  expect(api.read).toHaveBeenCalledWith(expect.objectContaining({sourceContext:expect.objectContaining({intakeId:7,sourceVersion:scanned.intakeSha256})}));
  await screen.findByRole('alert');
  const next={...session,id:'session-2'};
  api.poll.mockResolvedValueOnce({session:next});
  api.current.mockResolvedValueOnce({session:next,idDocument:{status:'NONE'},version:'next-A'});
  await act(async()=>endCurrent({session:null,ended:'EXPIRED',version:'end-A'}));
  await waitFor(()=>expect(api.poll).toHaveBeenCalledTimes(2));
  await screen.findByText('scanning');
  expect(screen.queryByRole('alert')).toBeNull();
 });
 it('clears a current NEEDS_CHOICE alert when the receipt expires into idle',async()=>{
  let endCurrent!:(value:unknown)=>void;
  api.poll.mockReset().mockResolvedValueOnce({session}).mockImplementation(()=>new Promise(()=>{}));
  api.current.mockReset().mockResolvedValueOnce({session,idDocument:scanned,version:'scan-A'})
   .mockImplementationOnce(()=>new Promise(resolve=>{endCurrent=resolve;})).mockImplementation(()=>new Promise(()=>{}));
  api.resolve.mockResolvedValue({...resolved('NEEDS_CHOICE'),customerId:null,documentId:null,reason:'候補または不足した控えがあるため自動では決めません'});
  await readyPersonal();fireEvent.click(screen.getByText('confirm-person'));
  await screen.findByRole('alert');
  await act(async()=>endCurrent({session:null,ended:'EXPIRED',version:'end-A'}));
  await waitFor(()=>expect(screen.queryByTestId('confirmation-face')).toBeNull());
  expect(screen.queryByRole('alert')).toBeNull();
  expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);
 });
 it('clears the old document-resolution alert when an explicit rescan starts a new generation',async()=>{
  api.resolve.mockResolvedValue({...resolved('NEEDS_CHOICE'),customerId:null,documentId:null,reason:'old-document-choice-only'});
  await readyPersonal();fireEvent.click(screen.getByText('confirm-person'));await screen.findByRole('alert');
  api.capture.mockReturnValue({cropped:true,imageBase64:'AA==',mime:'image/png'});
  api.read.mockImplementation(()=>new Promise(()=>{}));
  fireEvent.click(screen.getByText('profile-back'));fireEvent.click(await screen.findByText('scan-again'));
  await waitFor(()=>expect(api.read).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);
 });
 it('does not restore a late resolver error after its receipt ends into idle',async()=>{
  let endCurrent!:(value:unknown)=>void;let rejectResolve!:(error:Error)=>void;
  api.poll.mockReset().mockResolvedValueOnce({session}).mockImplementation(()=>new Promise(()=>{}));
  api.current.mockReset().mockResolvedValueOnce({session,idDocument:scanned,version:'scan-A'})
   .mockImplementationOnce(()=>new Promise(resolve=>{endCurrent=resolve;})).mockImplementation(()=>new Promise(()=>{}));
  api.resolve.mockImplementation(()=>new Promise((_resolve,reject)=>{rejectResolve=reject;}));
  await readyPersonal();fireEvent.click(screen.getByText('confirm-person'));
  await waitFor(()=>expect(api.resolve).toHaveBeenCalledTimes(1));
  await act(async()=>endCurrent({session:null,ended:'EXPIRED',version:'end-A'}));
  await waitFor(()=>expect(screen.queryByTestId('confirmation-face')).toBeNull());
  await act(async()=>rejectResolve(new Error('old-receipt-only')));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);
 });
 it.each(['EXISTING','CREATED'])('automatically binds a reliable %s using the real current intake fingerprint before signature',async state=>{
  api.resolve.mockResolvedValue(resolved(state));await readyPersonal();
  api.current.mockResolvedValueOnce(latestBound());fireEvent.click(screen.getByText('confirm-person'));
  await waitFor(()=>expect(api.resolve).toHaveBeenCalledWith({sessionId:'session-1',intakeId:7,intakeSha256:scanned.intakeSha256,currentVisitOnly:true,declared:expect.objectContaining({name:'合成 太郎',address:'証明書の住所'})}));
  await screen.findByText('signature');
  expect(api.confirm.mock.invocationCallOrder[0]).toBeLessThan(api.resolve.mock.invocationCallOrder[0]);
  expect(api.resolve.mock.invocationCallOrder[0]).toBeLessThan(api.step.mock.invocationCallOrder[api.step.mock.calls.findIndex(c=>c[1]==='SIGNATURE')]);
 });
 it.each(['NEEDS_CHOICE','INCOMPLETE'])('keeps %s recoverable instead of falsely advancing to signature',async state=>{
  api.resolve.mockResolvedValue({...resolved(state),customerId:null,documentId:null,reason:'係員が現在の写しを確かめてください'});
  await readyPersonal();fireEvent.click(screen.getByText('confirm-person'));
  expect((await screen.findByRole('alert')).textContent).toContain('係員が現在の写しを確かめてください');
  expect(screen.queryByText('signature')).toBeNull();expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);
  const retry=screen.getByRole('alert').querySelector('button');expect(retry).not.toBeNull();
  api.resolve.mockResolvedValue(resolved());api.current.mockResolvedValueOnce(latestBound());fireEvent.click(retry!);
  await screen.findByText('signature');
 });
 it('does not invent a fingerprint when the current server reading has none',async()=>{
  const missing={...scanned,intakeSha256:null};
  api.current.mockReset().mockResolvedValueOnce({session,idDocument:missing,version:'without-sha'}).mockImplementation(()=>new Promise(()=>{}));
  await readyPersonal();api.current.mockResolvedValueOnce({session,idDocument:missing,version:'without-sha'});
  fireEvent.click(screen.getByText('confirm-person'));await screen.findByRole('alert');
  expect(api.resolve).not.toHaveBeenCalled();expect(screen.queryByText('signature')).toBeNull();
 });
 it('rejects a resolver result for a different image and a current snapshot for a newer intake',async()=>{
  api.resolve.mockResolvedValue({...resolved(),intakeSha256:'1'.repeat(64)});
  await readyPersonal();fireEvent.click(screen.getByText('confirm-person'));await screen.findByRole('alert');
  expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);
  api.resolve.mockResolvedValue(resolved());
  api.current.mockResolvedValueOnce({session:latestBound().session,idDocument:{...scanned,intakeId:8,intakeSha256:'2'.repeat(64)},version:'newer-scan'});
  fireEvent.click(screen.getByText('confirm-person'));
  await waitFor(()=>expect(api.resolve).toHaveBeenCalledTimes(2));await screen.findByRole('alert');
  expect(screen.queryByText('signature')).toBeNull();expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);
 });
 it('cannot adopt a late automatic result from A after the next sale session B arrives',async()=>{
  let finishResolve!:(value:unknown)=>void;let finishCurrent!:(value:unknown)=>void;
  const b={...session,id:'sale-B',step:'DETAILS',displayJson:JSON.stringify({mode:'SALE',name:'次の合成販売先'})};
  api.poll.mockReset().mockResolvedValueOnce({session}).mockResolvedValue({session:b});
  api.current.mockReset().mockResolvedValueOnce({session,idDocument:scanned,version:'scan-A'}).mockImplementationOnce(()=>new Promise(r=>{finishCurrent=r;})).mockImplementation(()=>new Promise(()=>{}));
  api.resolve.mockImplementation(()=>new Promise(r=>{finishResolve=r;}));
  await readyPersonal();fireEvent.click(screen.getByText('confirm-person'));await waitFor(()=>expect(api.resolve).toHaveBeenCalled());
  await act(async()=>finishCurrent({session:null,ended:'EXPIRED',version:'end-A'}));
  await screen.findByTestId('counter-sale-details');await act(async()=>finishResolve(resolved()));
  expect(screen.getByText('次の合成販売先')).toBeTruthy();expect(screen.queryByText('signature')).toBeNull();
  expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);
 });
 it('reuses B current reading after scanned A normally ends on the same mounted purchase tablet, requiring a new B signature',async()=>{
  let finishA!:(value:unknown)=>void;
  const a={...session,displayJson:JSON.stringify({mode:'PURCHASE',plateNo:'5155'})};
  const b={...session,id:'purchase-B',plateNo:'5161',displayJson:JSON.stringify({mode:'PURCHASE',plateNo:'5161',name:'合成 次郎',pcCustomerId:102,partyKind:'INDIVIDUAL',partySelection:{kind:'INDIVIDUAL',personalCustomerId:102}})};
  const readingA={...scanned,returning:{phone:'000-0000-0011',plateNo:'5155'}};
  const readingB={...scanned,intakeId:8,intakeSha256:'1'.repeat(64),name:'合成 次郎',address:'次の証明書住所',returning:{phone:'000-0000-0022',plateNo:'5155'}};
  const registration=(id:string)=>({...empty,displayJson:id===a.id?a.displayJson:b.displayJson,selection:{kind:'INDIVIDUAL',personalCustomerId:id===a.id?101:102,returningPerson:{source:'PC_ATTACHED',customerId:id===a.id?101:102,phone:id===a.id?'000-0000-0011':'000-0000-0022'}}});
  const bound=(id:string)=>({session:{...(id===a.id?a:b),displayJson:JSON.stringify({mode:'PURCHASE',plateNo:id===a.id?'5155':'5161',partySelection:{kind:'INDIVIDUAL',personalCustomerId:id===a.id?101:102,confirmed:true}})},idDocument:id===a.id?readingA:readingB,version:`${id}-bound`});
  const calls=new Map<string,number>();
  api.poll.mockReset().mockResolvedValueOnce({session:a}).mockResolvedValue({session:b});
  api.current.mockReset().mockImplementation((id:string)=>{
   const call=(calls.get(id)??0)+1;calls.set(id,call);
   if(id===a.id&&call===1)return Promise.resolve({session:a,idDocument:{status:'NONE'},version:'A-empty'});
   if(id===a.id&&call===2)return new Promise(resolve=>{finishA=resolve;});
   if(id===b.id&&call===1)return Promise.resolve({session:b,idDocument:readingB,version:'B-copied-DONE'});
   if(call===3)return Promise.resolve(bound(id));
   return new Promise(()=>{});
  });
  api.get.mockImplementation((id:string)=>Promise.resolve(id===a.id?{...empty,displayJson:a.displayJson}:registration(id)));
  api.select.mockImplementation((id:string)=>Promise.resolve(registration(id)));
  api.confirm.mockImplementation((id:string,declared:unknown)=>Promise.resolve({...registration(id),declared,selection:{...registration(id).selection,confirmed:true}}));
  api.resolve.mockImplementation(({sessionId:id}:{sessionId:string})=>Promise.resolve({...resolved(),customerId:id===a.id?101:102,documentId:id===a.id?201:202,intakeId:id===a.id?7:8,intakeSha256:id===a.id?readingA.intakeSha256:readingB.intakeSha256}));
  api.capture.mockReturnValue({cropped:true,imageBase64:'AA==',mime:'image/png'});
  api.read.mockImplementation(async (p:{onUploaded:(id:number)=>void})=>{p.onUploaded(7);return readingA;});
  api.detailsConfirm.mockResolvedValue({});
  render(<CounterTabletPage/>);
  await waitFor(()=>expect(calls.get(a.id)).toBe(2));
  fireEvent.click(await screen.findByText('scan-again'));
  await screen.findByText(readingA.name);
  await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
  expect(screen.getByTestId('profile-plate-no').textContent).toBe('5155');
  fireEvent.click(screen.getByText('confirm-person'));
  await screen.findByText('signature');
  fireEvent.click(screen.getByText('sign-current-profile'));
  await screen.findByText('details');
  fireEvent.click(screen.getByText('confirm-current-details'));
  await waitFor(()=>expect(api.detailsConfirm).toHaveBeenCalledWith(a.id,expect.any(String),'DETAILS'));
  await act(async()=>finishA({session:null,ended:'COMPLETED_NEXT',version:'A-completed-next'}));

  // 新受付はPCが明示選択したB。写しは後端の再利用済みDONEで、再アップロードしない。
  await screen.findByText(readingB.address);
  await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
  expect(screen.getByText(readingB.name)).toBeTruthy();
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0022');
  expect(screen.getByTestId('profile-plate-no').textContent).toBe('5161');
  expect(screen.queryByText(readingA.name)).toBeNull();expect(screen.queryByText(readingA.address)).toBeNull();
  expect(api.capture).toHaveBeenCalledTimes(1);expect(api.read).toHaveBeenCalledTimes(1);
  expect(api.signature).toHaveBeenCalledTimes(1);
  expect(api.signature.mock.calls[0][0].sessionId).toBe(a.id);
  fireEvent.click(screen.getByText('confirm-person'));
  await screen.findByText('signature');
  expect(api.resolve).toHaveBeenLastCalledWith({sessionId:b.id,intakeId:8,intakeSha256:readingB.intakeSha256,currentVisitOnly:true,declared:expect.objectContaining({name:readingB.name,address:readingB.address,phone:'000-0000-0022'})});
  expect(api.signature).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('sign-current-profile'));
  await screen.findByText('details');
  expect(api.signature).toHaveBeenCalledTimes(2);
  expect(api.signature.mock.calls[1][0].sessionId).toBe(b.id);
  const bDetails=JSON.parse(api.step.mock.calls.find(c=>c[0]===b.id&&c[1]==='DETAILS')![2]);
  expect(bDetails.idDocument).toEqual({name:readingB.name,address:readingB.address});
  expect(bDetails.declared).toMatchObject({name:readingB.name,address:readingB.address,phone:'000-0000-0022'});
  // 尾号はPC所有の受付値。iPadの申告へ勝手に再送・変更しない。
  expect(bDetails.declared).not.toHaveProperty('plateNo');
 });
 it('does not adopt a resolved profile after the customer edits the current declaration in flight',async()=>{
  let finishResolve!:(value:unknown)=>void;
  api.resolve.mockImplementation(()=>new Promise(r=>{finishResolve=r;}));
  await readyPersonal();fireEvent.click(screen.getByText('confirm-person'));
  await waitFor(()=>expect(api.resolve).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'000-0000-0022'}});
  await act(async()=>finishResolve(resolved()));
  await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
  expect(screen.queryByText('signature')).toBeNull();
  expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);
  api.resolve.mockResolvedValue(resolved());api.current.mockResolvedValueOnce(latestBound());
  fireEvent.click(screen.getByText('confirm-person'));await screen.findByText('signature');
  expect(api.resolve.mock.calls[1][0].declared.phone).toBe('000-0000-0022');
 });
 it('allows only one automatic resolution for repeated taps while confirmation is pending',async()=>{
  let finishConfirm!:()=>void;
  await readyPersonal();
  api.confirm.mockImplementation((_id,declared)=>new Promise(r=>{finishConfirm=()=>r({...empty,declared,selection:{kind:'INDIVIDUAL',confirmed:true,person:declared}});}));
  api.resolve.mockResolvedValue(resolved());api.current.mockResolvedValueOnce(latestBound());
  const button=screen.getByText('confirm-person');fireEvent.click(button);fireEvent.click(button);
  expect(api.confirm).toHaveBeenCalledTimes(1);expect(api.resolve).not.toHaveBeenCalled();
  await act(async()=>finishConfirm());await screen.findByText('signature');
  expect(api.resolve).toHaveBeenCalledTimes(1);
 });
 it('署名後に内容を変えずに確定し直したら、署名も証明書の引き当てもやり直さず明細へ戻る（2026-10-14）',async()=>{
  api.confirm.mockImplementation((_id,declared)=>Promise.resolve({...empty,declared,signed:true,selection:{kind:'INDIVIDUAL',confirmed:true,person:declared}}));
  render(<CounterTabletPage/>);
  await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
  fireEvent.click(screen.getByText('confirm-person'));
  await waitFor(()=>expect(api.step).toHaveBeenCalledWith('session-1','DETAILS',expect.any(String)));
  expect(api.resolve).not.toHaveBeenCalled();
  expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);
 });
 describe('署名し直しの案内（D 草稿 2026-10-15 ②③・大王承認）',()=>{
  const signedPerson={name:'合成 太郎',address:'証明書の住所',phone:'000-0000-0011'};
  const signedState={...empty,signed:true,declared:signedPerson,selection:{kind:'INDIVIDUAL',confirmed:true,person:signedPerson}};
  const notice=()=>screen.getByTestId('resign-notice').textContent;
  it('②-a 署名が生きている受付を開き直すと黄、電話を直すと橙（欄つき）、戻すと黄へ戻る',async()=>{
   api.get.mockResolvedValue(signedState);
   render(<CounterTabletPage/>);
   await waitFor(()=>expect(notice()).toBe('signed'));
   fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'000-0000-0022'}});
   await waitFor(()=>expect(notice()).toBe('edited:phone'));
   fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'000-0000-0011'}});
   await waitFor(()=>expect(notice()).toBe('signed'));
  });
  it('🔴 署名した後に明細→署名→確認頁へ戻ると、後端に聞き直して黄（この受付で署名した後だけ聞く）',async()=>{
   api.resolve.mockResolvedValue(resolved());
   await readyPersonal();api.current.mockResolvedValueOnce(latestBound());
   fireEvent.click(screen.getByText('confirm-person'));
   fireEvent.click(await screen.findByText('sign-current-profile'));
   await screen.findByText('details');
   const getsBefore=api.get.mock.calls.length;
   // 署名した申告＝いま画面にある申告（証件の氏名・住所、電話は空）
   api.get.mockResolvedValue({...signedState,declared:{name:'合成 太郎',address:'証明書の住所',phone:''}});
   fireEvent.click(screen.getByText('details-back'));
   await screen.findByText('signature');
   expect(screen.queryByText('resign-banner')).toBeNull();
   fireEvent.click(screen.getByText('sign-back'));
   await waitFor(()=>expect(notice()).toBe('signed'));
   expect(api.get.mock.calls.length).toBeGreaterThan(getsBefore);
  });
  it('署名していない受付（初めての確認頁）では何も出さない',async()=>{
   await readyPersonal();
   expect(notice()).toBe('none');
  });
  it('③ PC が刷った（poll が printed を運ぶ）: 灰。「この内容で進む」は確定を送らずに明細へ戻る',async()=>{
   api.get.mockResolvedValue(signedState);
   api.current.mockReset().mockResolvedValueOnce({session:{...session,printed:true},idDocument:scanned,version:'printed'}).mockImplementation(()=>new Promise(()=>{}));
   render(<CounterTabletPage/>);
   await waitFor(()=>expect(notice()).toBe('printed'));
   fireEvent.click(screen.getByText('confirm-person'));
   await waitFor(()=>expect(api.step).toHaveBeenCalledWith('session-1','DETAILS',undefined));
   expect(api.confirm).not.toHaveBeenCalled();expect(api.resolve).not.toHaveBeenCalled();
  });
  it('③ 確定が「印刷済み」で断られた: 再試行を出さず灰の帯へ',async()=>{
   api.get.mockResolvedValue(signedState);
   render(<CounterTabletPage/>);
   await waitFor(()=>expect(notice()).toBe('signed'));
   api.confirm.mockRejectedValue({isAxiosError:true,response:{status:409,data:{message:'印刷済みのため変更できません'}}});
   fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'000-0000-0022'}});
   fireEvent.click(screen.getByText('confirm-person'));
   await waitFor(()=>expect(notice()).toBe('printed'));
   expect(screen.queryByRole('alert')).toBeNull();
   expect(screen.queryByText('signature')).toBeNull();
  });
  it('②-c 直して署名が無効になった: 署名の頁に橙の帯（後端の印 signatureRevision）',async()=>{
   api.resolve.mockResolvedValue(resolved());
   const marked=latestBound();marked.session.displayJson=JSON.stringify({...JSON.parse(marked.session.displayJson),signatureRevision:{previousName:'合成 太郎',voidedAt:'2026-10-15T01:00:00'}});
   await readyPersonal();api.current.mockResolvedValueOnce(marked);
   fireEvent.click(screen.getByText('confirm-person'));
   await screen.findByText('signature');
   expect(screen.getByText('resign-banner')).toBeTruthy();
  });
  it('印の無い署名の頁には帯を出さない',async()=>{
   api.resolve.mockResolvedValue(resolved());
   await readyPersonal();api.current.mockResolvedValueOnce(latestBound());
   fireEvent.click(screen.getByText('confirm-person'));
   await screen.findByText('signature');
   expect(screen.queryByText('resign-banner')).toBeNull();
  });
 });
 it('restores a manual address/phone/age and confirms them for this visit without a scan',async()=>{
  const manual={...session,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT'})};
  api.poll.mockResolvedValue({session:manual});api.current.mockReset().mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...empty,selection:{kind:'INDIVIDUAL'},declared:{name:'手填 太郎',address:'申告住所三丁目',phone:'000-0000-0088',age:'36',registrationKind:'INDIVIDUAL'}});
  render(<CounterTabletPage/>);
  await screen.findByText('申告住所三丁目');
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0088');
  fireEvent.click(screen.getByText('confirm-person'));
  await waitFor(()=>expect(api.step).toHaveBeenCalledWith('session-1','SIGNATURE',expect.any(String)));
  const declared=JSON.parse(api.step.mock.calls.find(c=>c[1]==='SIGNATURE')![2]).declared;
  expect(declared).toMatchObject({name:'手填 太郎',address:'申告住所三丁目',phone:'000-0000-0088',age:'36'});
  expect(api.capture).not.toHaveBeenCalled();expect(api.confirm).not.toHaveBeenCalled();
 });

 it('does not autosave an empty declaration while manual restoration is slower than idle sync',async()=>{
  let restore!:(value:unknown)=>void;
  const manual={...session,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',manualSourceSessionId:'history-1'})};
  api.poll.mockResolvedValue({session:manual});api.current.mockReset().mockImplementation(()=>new Promise(()=>{}));
  api.get.mockImplementation(()=>new Promise(resolve=>{restore=resolve;}));
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.get).toHaveBeenCalled());
  await act(async()=>{await new Promise(r=>setTimeout(r,1100));});
  expect(api.save).not.toHaveBeenCalled();
  await act(async()=>{restore({...empty,selection:{kind:'INDIVIDUAL'},declared:{name:'手填 太郎',address:'保存済み申告住所',phone:'000-0000-0088',age:'36'}});});
  await screen.findByText('保存済み申告住所');
  await act(async()=>{await new Promise(r=>setTimeout(r,1100));});
  expect(api.save).toHaveBeenCalled();
  const payload=JSON.parse(api.save.mock.calls[api.save.mock.calls.length-1][1]);
  expect(payload.manualSourceSessionId).toBe('history-1');
  expect(payload.declared).toMatchObject({name:'手填 太郎',address:'保存済み申告住所',phone:'000-0000-0088',age:'36'});
 });
 it('failed manual restoration cannot autosave or confirm empty fields and offers an explicit retry',async()=>{
  const manual={...session,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT'})};
  api.poll.mockResolvedValue({session:manual});api.current.mockReset().mockImplementation(()=>new Promise(()=>{}));
  api.get.mockRejectedValue(new Error('restore 503'));
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.get).toHaveBeenCalled());
  await act(async()=>{await new Promise(r=>setTimeout(r,1100));});
  expect(api.save).not.toHaveBeenCalled();
  expect(screen.getByText('confirm-person')).toHaveProperty('disabled',true);
  expect(screen.getByRole('alert')).toBeTruthy();
  api.get.mockResolvedValue({...empty,selection:{kind:'INDIVIDUAL'},declared:{name:'再読込した合成客',address:'回復した申告住所',phone:'000-0000-0066'}});
  fireEvent.click(screen.getByRole('alert').querySelector('button')!);
  await screen.findByText('回復した申告住所');
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByText('confirm-person'));
  await waitFor(()=>expect(api.step).toHaveBeenCalledWith('session-1','SIGNATURE',expect.any(String)));
  expect(JSON.parse(api.step.mock.calls.find(c=>c[1]==='SIGNATURE')![2]).declared).toMatchObject({name:'再読込した合成客',phone:'000-0000-0066'});
 });
 it('a PC reuse change hydrates its new source despite a delayed autosave from the previous profile',async()=>{
  let pcReuse!:(value:unknown)=>void;let rejectOldSave!:(error:Error)=>void;
  const old={...session,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',manualSourceSessionId:'history-1'})};
  const fresh={...session,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',manualSourceSessionId:'history-2'})};
  api.poll.mockResolvedValue({session:old});
  api.current.mockReset().mockImplementationOnce(()=>new Promise(resolve=>{pcReuse=resolve;})).mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValueOnce({...empty,displayJson:old.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'古い申告名',address:'古い申告住所',phone:'000-0000-0011',age:'37'}})
    .mockResolvedValue({...empty,displayJson:fresh.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'今回再利用の申告名',address:'今回再利用の申告住所',phone:'000-0000-0022'}});
  api.save.mockImplementationOnce(()=>new Promise((_resolve,reject)=>{rejectOldSave=reject;})).mockResolvedValue({});
  render(<CounterTabletPage/>);await screen.findByText('古い申告住所');
  await act(async()=>{await new Promise(r=>setTimeout(r,1100));});
  expect(JSON.parse(api.save.mock.calls[0][1]).manualSourceSessionId).toBe('history-1');
  await act(async()=>{pcReuse({session:fresh,idDocument:{status:'NONE'},version:'reuse-v2'});});
  await screen.findByText('今回再利用の申告住所');
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0022');
  await act(async()=>{rejectOldSave(new Error('stale source 409'));await new Promise(r=>setTimeout(r,1100));});
  const saved=JSON.parse(api.save.mock.calls[api.save.mock.calls.length-1][1]);
  expect(saved.manualSourceSessionId).toBe('history-2');
  expect(saved.declared).not.toHaveProperty('age');
  expect(saved.declared).toMatchObject({name:'今回再利用の申告名',address:'今回再利用の申告住所',phone:'000-0000-0022'});
  fireEvent.click(screen.getByText('confirm-person'));
  await waitFor(()=>expect(api.step).toHaveBeenCalledWith('session-1','SIGNATURE',expect.any(String)));
  expect(JSON.parse(api.step.mock.calls.find(c=>c[1]==='SIGNATURE')![2]).manualSourceSessionId).toBe('history-2');
 });
 it('an ordinary signature step rejection keeps the signature face and reports a recoverable failure',async()=>{
  const manual={...session,step:'SIGNATURE',displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',manualSourceSessionId:'history-A'})};
  api.poll.mockResolvedValue({session:manual});api.current.mockReset().mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...empty,displayJson:manual.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'申告A',address:'住所A',phone:'000-0000-0011'}});
  api.step.mockImplementation((_id,next)=>next==='DETAILS'?Promise.reject(new Error('step offline')):Promise.resolve({}));
  render(<CounterTabletPage/>);await screen.findByText('住所A');fireEvent.click(screen.getByText('confirm-person'));await screen.findByText('signature');
  fireEvent.click(screen.getByText('sign-current-profile'));
  await waitFor(()=>expect(api.step).toHaveBeenCalledWith('session-1','DETAILS',expect.any(String)));
  expect(screen.queryByText('details')).toBeNull();
  expect(await screen.findByRole('alert')).toBeTruthy();
 });
 it.each(['history-A',null])('a rejected %s source signature reloads the current PC profile before fresh confirmation and signing',async source=>{
  let update!:(value:unknown)=>void;let rejectSignature!:(error:unknown)=>void;
  const a={...session,step:'SIGNATURE',displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',manualSourceSessionId:source??undefined})};
  const b={...session,step:'SIGNATURE',displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',manualSourceSessionId:'history-B'})};
  api.poll.mockResolvedValue({session:a});api.current.mockReset().mockImplementationOnce(()=>new Promise(resolve=>{update=resolve;})).mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...empty,displayJson:a.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'申告A',address:'住所A',phone:'000-0000-0011'}});
  api.signature.mockImplementationOnce(()=>new Promise((_resolve,reject)=>{rejectSignature=reject;}));
  render(<CounterTabletPage/>);await screen.findByText('住所A');fireEvent.click(screen.getByText('confirm-person'));await screen.findByText('signature');
  fireEvent.click(screen.getByText('sign-current-profile'));
  await waitFor(()=>expect(api.signature).toHaveBeenCalledTimes(1));
  // Aの署名送信が実際に始まってからPCのB変更と409を返す。輪詢とクリックの偶然の順へ依存しない。
  await act(async()=>{update({session:b,idDocument:{status:'NONE'},version:'source-B'});rejectSignature({isAxiosError:true,response:{status:409,data:{code:'COUNTER_MANUAL_SOURCE_CHANGED',message:'申告内容が変わっています'}}});});
  const alert=await screen.findByRole('alert');
  expect(api.step.mock.calls.filter(c=>c[1]==='DETAILS')).toHaveLength(0);
  expect(JSON.parse(api.signature.mock.calls[0][0].displayJson).manualSourceSessionId).toBe(source??undefined);
  api.current.mockResolvedValueOnce({session:b,idDocument:{status:'NONE'},version:'source-B'});
  api.get.mockResolvedValue({...empty,displayJson:b.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'申告B',address:'住所B',phone:'000-0000-0022'}});
  fireEvent.click(alert.querySelector('button')!);
  await screen.findByText('住所B');
  fireEvent.click(screen.getByText('confirm-person'));await screen.findByText('signature');
  fireEvent.click(screen.getByText('sign-current-profile'));
  await screen.findByText('details');
  expect(JSON.parse(api.signature.mock.calls[1][0].displayJson).manualSourceSessionId).toBe('history-B');
  expect(JSON.parse(api.step.mock.calls.filter(c=>c[1]==='DETAILS')[0][2]).manualSourceSessionId).toBe('history-B');
 });
 it('sale starts in read-only details and never loads registration, scans, saves declaration, signs or confirms',async()=>{
  const sale={...session,step:'DETAILS',displayJson:JSON.stringify({mode:'SALE',name:'合成販売先',plateNo:'1234'})};
  api.poll.mockResolvedValue({session:sale});api.current.mockReset().mockImplementation(()=>new Promise(()=>{}));
  render(<CounterTabletPage/>);await screen.findByTestId('counter-sale-details');
  expect(screen.getByTestId('counter-sale-waiting')).toBeTruthy();
  expect(screen.queryByTestId('confirmation-face')).toBeNull();expect(screen.queryByText('signature')).toBeNull();
  await act(async()=>{await new Promise(r=>setTimeout(r,1100));});
  expect(api.get).not.toHaveBeenCalled();expect(api.select).not.toHaveBeenCalled();expect(api.confirm).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();expect(api.capture).not.toHaveBeenCalled();expect(api.step).not.toHaveBeenCalled();
 });
 it('a previous purchase registration response cannot fill the next sale receipt',async()=>{
  let finishOldRegistration!:(x:unknown)=>void;let endPurchase!:(x:unknown)=>void;
  const sale={...session,id:'sale-next',step:'DETAILS',displayJson:JSON.stringify({mode:'SALE',name:'次の合成販売先',plateNo:'5678'})};
  api.poll.mockReset().mockResolvedValueOnce({session}).mockResolvedValue({session:sale});
  api.get.mockImplementation(()=>new Promise(r=>{finishOldRegistration=r;}));
  api.current.mockReset().mockImplementationOnce(()=>new Promise(r=>{endPurchase=r;})).mockImplementation(()=>new Promise(()=>{}));
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.get).toHaveBeenCalledTimes(1));
  await act(async()=>endPurchase({session:null,ended:'EXPIRED',version:'ended'}));
  await screen.findByTestId('counter-sale-details');
  await act(async()=>finishOldRegistration({...corporate,selection:{...corporate.selection,person:{name:'旧人',phone:'旧電話'}},displayJson:corporate.displayJson}));
  expect(screen.getByText('次の合成販売先')).toBeTruthy();expect(screen.queryByText('旧人')).toBeNull();
  expect(api.get).toHaveBeenCalledTimes(1);expect(api.save).not.toHaveBeenCalled();expect(api.confirm).not.toHaveBeenCalled();
 });

 it('auto-selects individual once on confirmation when PC did not specify corporate',async()=>{
  render(<CounterTabletPage/>);
  await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));
  expect(api.select).toHaveBeenCalledWith('session-1',{kind:'INDIVIDUAL'});
  expect(screen.getByTestId('kind-toggle').dataset.value).toBe('INDIVIDUAL');
  expect(screen.queryByTestId('standalone-kind')).toBeNull();
  await act(async()=>{await Promise.resolve();});
  expect(api.select).toHaveBeenCalledTimes(1);
 });
 it('auto-selects the PC corporate party and restores its private phone without an extra kind page',async()=>{
  const pcDisplay=JSON.stringify({...JSON.parse(corporate.displayJson),pcCustomerId:22});
  const pcCorporate={...session,displayJson:pcDisplay};api.get.mockResolvedValue({...empty,companies:corporate.companies,displayJson:pcDisplay});
  api.select.mockResolvedValue(corporate);api.poll.mockResolvedValue({session:pcCorporate});api.current.mockReset().mockResolvedValueOnce({session:pcCorporate,idDocument:scanned,version:'v1'}).mockImplementation(()=>new Promise(()=>{}));
  render(<CounterTabletPage/>);
  await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));
  expect(api.select).toHaveBeenCalledWith('session-1',{kind:'CORPORATE'});
  expect(screen.getByTestId('kind-toggle').dataset.value).toBe('CORPORATE');
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0011');
  expect(screen.queryByLabelText('occupation')).toBeNull();
 });
 it('keeps the confirmed-person card while corporate selection is required and blocks continuation',async()=>{
  api.select.mockImplementation((_id,p)=>Promise.resolve(p.kind==='CORPORATE'?{...empty,companies:[{id:22,name:'合成会社'}],selection:{kind:'CORPORATE',companySelectionRequired:true}}:{...empty,selection:{kind:'INDIVIDUAL'}}));
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect((screen.getByText('company-kind') as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByText('company-kind'));
  await screen.findByText('waiting-for-pc-company');
  expect(screen.getByText('合成 太郎')).toBeTruthy();
  expect((screen.getByText('confirm-person') as HTMLButtonElement).disabled).toBe(true);
  expect(api.confirm).not.toHaveBeenCalled();
 });

 it('uses the PC company and reaches signature without occupation or company data in its payload',async()=>{
  render(<CounterTabletPage/>);await waitFor(()=>expect((screen.getByText('company-kind') as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByText('company-kind'));
  expect((await screen.findByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0011');
  expect(screen.queryByLabelText('occupation')).toBeNull();
  fireEvent.click(screen.getByText('confirm-person'));
  await waitFor(()=>expect(api.confirm).toHaveBeenCalled());
  expect(api.confirm.mock.calls[0][1]).not.toHaveProperty('occupation');
  expect(api.confirm.mock.calls[0][1]).not.toHaveProperty('company');
  expect(api.confirm.mock.calls[0][1]).toMatchObject({name:'合成 太郎',address:'証明書の住所',phone:'000-0000-0011',party:'CORPORATE'});
  expect(await screen.findByText('signature')).toBeTruthy();
 });
 it('switching to individual clears company-specific private fields and never fills company phone',async()=>{
  render(<CounterTabletPage/>);await waitFor(()=>expect((screen.getByText('company-kind') as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByText('company-kind'));await waitFor(()=>expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0011'));
  fireEvent.click(await screen.findByText('individual-kind'));
  await waitFor(()=>expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe(''));
  expect(screen.queryByLabelText('occupation')).toBeNull();expect(screen.getByText('合成 太郎')).toBeTruthy();
 });
 it('restores confirmed personal fields without another company choice after remount',async()=>{
  api.get.mockResolvedValue({...corporate,selection:{...corporate.selection,confirmed:true,person:{name:'本人確認済名',address:'確認済住所',phone:'000-0000-0022',occupation:'自営業'}}});
  render(<CounterTabletPage/>);
  expect((await screen.findByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0022');
  expect(api.select).not.toHaveBeenCalled();expect(screen.getByText('本人確認済名')).toBeTruthy();expect(screen.queryByLabelText('occupation')).toBeNull();
 });
 it('an old restore response cannot overwrite a later company choice',async()=>{
  let resolveOld!:(x:unknown)=>void;api.get.mockImplementationOnce(()=>new Promise(r=>{resolveOld=r;})).mockResolvedValue({...empty,companies:corporate.companies});
  render(<CounterTabletPage/>);await waitFor(()=>expect((screen.getByText('company-kind') as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByText('company-kind'));await waitFor(()=>expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0011'));
  await act(async()=>resolveOld({...empty,selection:{kind:'INDIVIDUAL',person:{name:'旧人',phone:'old-phone',occupation:'old'}}}));
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0011');expect(screen.queryByText('旧人')).toBeNull();
 });
 it('individual choice restores only server-verified returning phone, never asks occupation',async()=>{
  api.select.mockResolvedValue({...empty,selection:{kind:'INDIVIDUAL',returningPerson:{phone:'000-0000-0066',occupation:'会社員'}}});
  render(<CounterTabletPage/>);await waitFor(()=>expect((screen.getByText('individual-kind') as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByText('individual-kind'));
  expect((await screen.findByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0066');
  expect(screen.queryByLabelText('occupation')).toBeNull();
 });
 it('keeps the PC-authorized no-document declaration route without calling scan-only registration',async()=>{
  const assisted={...session,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',name:'合成申告者'})};
  api.poll.mockResolvedValue({session:assisted});api.current.mockReset().mockImplementation(()=>new Promise(()=>{}));api.get.mockResolvedValue({...empty,selection:{kind:JSON.parse(assisted.displayJson).partyKind??'INDIVIDUAL'},displayJson:assisted.displayJson});
  render(<CounterTabletPage/>);await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));fireEvent.click(screen.getByText('confirm-person'));
  expect(await screen.findByText('signature')).toBeTruthy();expect(api.confirm).not.toHaveBeenCalled();
 });

 it('a long poll from company A cannot fill its driver phone after company B was selected',async()=>{
  // 証件を読んだ後の便（2026-10-14〜 登録の復元だけでは確認の頁へ入らない。最初の取り直しで読み取りが届く）
  let returnOld!:(x:unknown)=>void;
  api.current.mockReset().mockResolvedValueOnce({session,idDocument:scanned,version:'v0'}).mockImplementationOnce(()=>new Promise(r=>{returnOld=r;})).mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...corporate,selection:{...corporate.selection,person:{name:'合成 太郎',address:'証明書の住所',phone:'000-0000-0011',occupation:'会社員'}}});
  api.select.mockResolvedValue({...empty,selection:{kind:'CORPORATE',companyId:33},displayJson:JSON.stringify({partyKind:'CORPORATE',pcCustomerId:33,companyCheck:{state:'CONFIRMED',companyId:33},company:{name:'合成B'}})});
  render(<CounterTabletPage/>);await waitFor(()=>expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0011'));
  fireEvent.click(await screen.findByText('company-kind'));
  await waitFor(()=>expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe(''));
  await act(async()=>returnOld({session:{...session,displayJson:corporate.displayJson},idDocument:scanned,version:'old-A'}));
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('');
 });

 it('invalidates an old-company poll started while the next company selection is in flight',async()=>{
  let returnFirst!:(x:unknown)=>void;
  let returnDuringSelection!:(x:unknown)=>void;
  let finishSelection!:(x:unknown)=>void;
  // 証件を読んだ後の便（2026-10-14〜 登録の復元だけでは確認の頁へ入らない。最初の取り直しで読み取りが届く）
  api.current.mockReset()
    .mockResolvedValueOnce({session,idDocument:scanned,version:'v0'})
    .mockImplementationOnce(()=>new Promise(r=>{returnFirst=r;}))
    .mockImplementationOnce(()=>new Promise(r=>{returnDuringSelection=r;}))
    .mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...corporate,selection:{...corporate.selection,person:{name:'合成 太郎',address:'証明書の住所',phone:'000-0000-0011',occupation:'会社員'}}});
  api.select.mockImplementation(()=>new Promise(r=>{finishSelection=r;}));
  render(<CounterTabletPage/>);await waitFor(()=>expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0011'));
  fireEvent.click(await screen.findByText('company-kind'));
  await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));
  vi.useFakeTimers();
  await act(async()=>returnFirst({session:{...session,displayJson:corporate.displayJson},version:'first-A'}));
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
  expect(api.current).toHaveBeenCalledTimes(3); // This request captured the selection's in-flight epoch.（1 回目は読み取りを届けた分）
  await act(async()=>finishSelection({...empty,selection:{kind:'CORPORATE',companyId:33},displayJson:JSON.stringify({partyKind:'CORPORATE',pcCustomerId:33,companyCheck:{state:'CONFIRMED',companyId:33},company:{name:'合成B'}})}));
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('');
  await act(async()=>returnDuringSelection({session:{...session,displayJson:corporate.displayJson},idDocument:scanned,version:'during-A'}));
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('');
 });

 it.each([0,30])('same verified person keeps hand-entered phone when a later select has empty values (response delay %i ms)',async responseDelay=>{
  const selected={...empty,selection:{kind:'INDIVIDUAL',returningPerson:{customerId:31,source:'DOCUMENT'}}};
  api.select.mockImplementation(()=>new Promise(resolve=>setTimeout(()=>resolve(selected),responseDelay)));
  render(<CounterTabletPage/>);await chooseIndividual(2);
  fireEvent.change(await screen.findByLabelText('personal-phone'),{target:{value:'09011112222'}});

  await chooseIndividual(3);
  expect(api.select).toHaveBeenCalledTimes(3);
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('09011112222');
  expect(screen.queryByLabelText('occupation')).toBeNull();
 });
 it.each([0,30])('a different verified person does not inherit the previous manual phone (response delay %i ms)',async responseDelay=>{
  let call=0;api.select.mockImplementation(()=>new Promise(resolve=>{const customerId=++call===3?32:31;setTimeout(()=>resolve({...empty,selection:{kind:'INDIVIDUAL',returningPerson:{customerId}}}),responseDelay);}));
  render(<CounterTabletPage/>);await chooseIndividual(2);
  fireEvent.change(await screen.findByLabelText('personal-phone'),{target:{value:'09011112222'}});

  await chooseIndividual(3);
  expect(api.select).toHaveBeenCalledTimes(3);
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('');
  expect(screen.queryByLabelText('occupation')).toBeNull();
 });
 it('a pending selection cannot be clicked into a different person until the verified response completes',async()=>{
  let finishSame!:(x:unknown)=>void;
  const a={...empty,selection:{kind:'INDIVIDUAL',returningPerson:{customerId:31}}};const b={...empty,selection:{kind:'INDIVIDUAL',returningPerson:{customerId:32}}};
  api.select.mockResolvedValueOnce(a).mockImplementationOnce(()=>new Promise(r=>{finishSame=r;})).mockResolvedValueOnce(b);
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));await waitFor(()=>expect((screen.getByText('individual-kind') as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByText('individual-kind'));await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(2));
  fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'09011112222'}});fireEvent.click(screen.getByText('individual-kind'));
  expect(api.select).toHaveBeenCalledTimes(2);expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('09011112222');
  await act(async()=>finishSame(a));expect((screen.getByText('individual-kind') as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByText('individual-kind'));await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(3));await waitFor(()=>expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe(''));
 });
 it('a late individual A poll cannot refill A phone after the verified B selection',async()=>{
  let oldPoll!:(x:unknown)=>void;
  const a={...empty,selection:{kind:'INDIVIDUAL',returningPerson:{customerId:31}},declared:{name:'合成 A',address:'A住所',phone:'09011112222'}};
  // 証件を読んだ後の便（2026-10-14〜 登録の復元だけでは確認の頁へ入らない。最初の取り直しで読み取りが届く）
  api.get.mockResolvedValue(a);api.current.mockReset().mockResolvedValueOnce({session,idDocument:scanned,version:'v0'}).mockImplementationOnce(()=>new Promise(r=>{oldPoll=r;})).mockImplementation(()=>new Promise(()=>{}));
  api.select.mockResolvedValue({...empty,selection:{kind:'INDIVIDUAL',returningPerson:{customerId:32}}});
  render(<CounterTabletPage/>);await waitFor(()=>expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('09011112222'));
  fireEvent.click(screen.getByText('individual-kind'));await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));await waitFor(()=>expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe(''));
  await act(async()=>oldPoll({session,idDocument:{...scanned,returning:{customerId:31,phone:'09011112222'}},version:'late-A'}));
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('');expect(api.save).not.toHaveBeenCalledWith(expect.anything(),expect.stringContaining('09011112222'));
 });
 it('missing PC company never presents candidates or creates a company, but still accepts a personal phone',async()=>{
  api.select.mockImplementation((_id,p)=>Promise.resolve(p.kind==='CORPORATE'?{...empty,companies:[{id:22,name:'合成会社'}],selection:{kind:'CORPORATE',companySelectionRequired:true}}:{...empty,selection:{kind:p.kind}}));
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByText('company-kind'));await screen.findByText('waiting-for-pc-company');
  fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'09011112222'}});
  expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('09011112222');
  expect(screen.queryByText('company-22')).toBeNull();expect(screen.queryByText('new-company')).toBeNull();
  expect(api.select).toHaveBeenLastCalledWith('session-1',{kind:'CORPORATE'});
  expect(screen.getByText('confirm-person')).toHaveProperty('disabled',true);
 });

 it('does not pick a company from vehicle history without a verified PC company id',async()=>{
  const pcCorporate={...session,displayJson:JSON.stringify({partyKind:'CORPORATE'})};
  api.poll.mockResolvedValue({session:pcCorporate});api.current.mockReset().mockResolvedValueOnce({session:pcCorporate,idDocument:scanned,version:'v1'}).mockImplementation(()=>new Promise(()=>{}));
  api.select.mockResolvedValue({...empty,companies:corporate.companies,selection:{kind:'CORPORATE',companySelectionRequired:true}});
  render(<CounterTabletPage/>);await screen.findByText('waiting-for-pc-company');
  await waitFor(()=>expect(api.select).toHaveBeenCalledExactlyOnceWith('session-1',{kind:'CORPORATE'}));
  expect(screen.getByText('confirm-person')).toHaveProperty('disabled',true);
 });
 /* 🔴 2026-10-10 P0（法人の死路）: 客が「法人」を選んで会社待ちの間に PC が会社を指定したら、読み直しなしでは
    「この内容で進む」が灰色のまま残る。会社が届いたら登録の状態を読み直し、押せるようになる（証件の読み直しは不要） */
 it('re-reads the registration and enables confirmation when the PC assigns a company to a waiting corporate visitor',async()=>{
  const waiting={...session,displayJson:JSON.stringify({partyKind:'CORPORATE',pcCustomerId:null,partySelection:{kind:'CORPORATE',companySelectionRequired:true}})};
  const assigned={...session,displayJson:JSON.stringify({partyKind:'CORPORATE',pcCustomerId:22,companyCheck:{state:'CONFIRMED',companyId:22},company:{name:'合成会社'},partySelection:{kind:'CORPORATE',companyId:22}})};
  let deliverAssigned!:(x:unknown)=>void;
  api.poll.mockResolvedValue({session:waiting});
  api.current.mockReset().mockResolvedValueOnce({session:waiting,idDocument:scanned,version:'v1'})
    .mockImplementationOnce(()=>new Promise(r=>{deliverAssigned=r;})).mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...empty,selection:{kind:'CORPORATE',companySelectionRequired:true},displayJson:waiting.displayJson});
  render(<CounterTabletPage/>);await screen.findByText('waiting-for-pc-company');
  expect(screen.getByText('confirm-person')).toHaveProperty('disabled',true);
  await waitFor(()=>expect(api.current).toHaveBeenCalledTimes(2));
  const readsBefore=api.get.mock.calls.length;
  api.get.mockResolvedValue({...empty,companies:corporate.companies,selection:{kind:'CORPORATE',companyId:22},displayJson:assigned.displayJson});
  api.poll.mockResolvedValue({session:assigned});
  await act(async()=>deliverAssigned({session:assigned,idDocument:scanned,version:'v2-company'}));
  await waitFor(()=>expect(api.get.mock.calls.length).toBeGreaterThan(readsBefore));
  await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
  // 証件は読み直していない（同じ預かりのまま）
  expect(api.read).not.toHaveBeenCalled();
 });
 it('failed restore never resets an existing selection through an automatic POST',async()=>{
  api.get.mockRejectedValue(new Error('restore failed'));
  render(<CounterTabletPage/>);await screen.findByText('登録内容を保存できませんでした。もう一度お試しください。');
  expect(api.select).not.toHaveBeenCalled();expect((screen.getByText('confirm-person') as HTMLButtonElement).disabled).toBe(true);
 });
 it('a waiting corporate visitor can switch directly back to individual',async()=>{
  api.select.mockImplementation((_id,p)=>Promise.resolve(p.kind==='CORPORATE'?{...empty,selection:{kind:'CORPORATE',companySelectionRequired:true}}:{...empty,selection:{kind:p.kind}}));
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByText('company-kind'));await screen.findByText('waiting-for-pc-company');
  await waitFor(()=>expect(screen.getByText('individual-kind')).toHaveProperty('disabled',false));fireEvent.click(screen.getByText('individual-kind'));
  await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
  expect(screen.getByTestId('kind-toggle').dataset.value).toBe('INDIVIDUAL');
 });
 it('no-document corporate declaration requires a PC company and submits only the visitor',async()=>{
  const assisted={...session,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',partyKind:'CORPORATE',pcCustomerId:22,companyCheck:{state:'CONFIRMED',companyId:22},company:{name:'合成会社'},contact:{id:4,phone:'09011112222'}})};
  api.poll.mockResolvedValue({session:assisted});api.current.mockReset().mockImplementation(()=>new Promise(()=>{}));api.get.mockResolvedValue({...empty,selection:{kind:JSON.parse(assisted.displayJson).partyKind??'INDIVIDUAL'},displayJson:assisted.displayJson});
  render(<CounterTabletPage/>);await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));fireEvent.click(screen.getByText('confirm-person'));
  expect(await screen.findByText('signature')).toBeTruthy();expect(api.select).not.toHaveBeenCalled();expect(api.confirm).not.toHaveBeenCalled();
  const declared=JSON.parse(api.step.mock.calls.find(([,step])=>step==='SIGNATURE')![2]).declared;
  expect(declared.party).toBe('CORPORATE');expect(declared.contact.id).toBe(4);expect(declared).not.toHaveProperty('company');expect(declared).not.toHaveProperty('occupation');
 });

 it('rescan cannot restore the previous selection or adopt a late selection failure',async()=>{
  let rejectOld!:(e:Error)=>void;
  api.capture.mockImplementation(()=>new Promise(()=>{}));
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect((screen.getByText('company-kind') as HTMLButtonElement).disabled).toBe(false));
  api.select.mockImplementation(()=>new Promise((_r,reject)=>{rejectOld=reject;}));
  fireEvent.click(screen.getByText('company-kind'));await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByText('profile-back'));const previousGetCount=api.get.mock.calls.length;
  fireEvent.click(await screen.findByText('scan-again'));await waitFor(()=>expect(api.capture).toHaveBeenCalled());
  await act(async()=>rejectOld(new Error('old selection failed')));
  expect(api.get).toHaveBeenCalledTimes(previousGetCount);
  expect(screen.queryByText('登録内容を保存できませんでした。もう一度お試しください。')).toBeNull();
  expect(screen.queryByText('合成 太郎')).toBeNull();
 });

 it('a no-document visitor cannot manufacture a company from a name or old contact',async()=>{
  const assisted={...session,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',partyKind:'CORPORATE',company:{name:'会社名だけ',address:'旧住所'},contact:{id:4,phone:'old-phone'}})};
  api.poll.mockResolvedValue({session:assisted});api.current.mockReset().mockImplementation(()=>new Promise(()=>{}));api.get.mockResolvedValue({...empty,selection:{kind:JSON.parse(assisted.displayJson).partyKind??'INDIVIDUAL'},displayJson:assisted.displayJson});
  render(<CounterTabletPage/>);await screen.findByText('waiting-for-pc-company');
  expect(screen.getByText('confirm-person')).toHaveProperty('disabled',true);
  expect(screen.queryByText('会社名だけ')).toBeNull();expect(api.select).not.toHaveBeenCalled();expect(api.confirm).not.toHaveBeenCalled();
 });

 describe('manual fields during a document rescan',()=>{
  const person=(id:number,source: 'DOCUMENT' | 'PC_ATTACHED' | 'PLATE_ASSIST'='DOCUMENT'): CounterRegistrationState =>({companies:[],displayJson:'{}',selection:{kind:'INDIVIDUAL',returningPerson:{customerId:id,source,phone:'000-0000-0099'}}});
  const newScan={status:'DONE',intakeId:8,intakeSha256:'1'.repeat(64),name:'本次の正しい氏名',address:'本次の証明書住所',returning:{phone:'000-0000-0099',plateRegion:'歴史地域',plateClass:'599',plateKana:'あ',plateNo:'1234'}};
  async function start(next: CounterRegistrationState=person(31),clear=false, failedFirst=false){
   api.select.mockReset().mockResolvedValueOnce(person(31)).mockResolvedValue(next);
   api.capture.mockReturnValue({cropped:true,imageBase64:'AA==',mime:'image/png'});
   api.read.mockImplementation(async (p:{onUploaded:(id:number)=>void})=>{p.onUploaded(8);return newScan;});
   if(failedFirst)api.read.mockImplementationOnce(async (p:{onUploaded:(id:number)=>void})=>{p.onUploaded(9);return {status:'FAILED',intakeId:9};});
   render(<CounterTabletPage/>);
   await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
   fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:clear?'':'000-0000-0077'}});
   fireEvent.click(screen.getByText('profile-back'));
   fireEvent.click(await screen.findByText('scan-again'));
   if(failedFirst){await waitFor(()=>expect(api.read).toHaveBeenCalledTimes(1));fireEvent.click(await screen.findByText('scan-again'));}
   await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(2));
   await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
  }
  it.each([false,true])('keeps manual telephone including explicit clear=%s only after the same trusted server person',async clear=>{
   await start(person(31),clear);
   expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe(clear?'':'000-0000-0077');
   expect(screen.getByText(newScan.name)).toBeTruthy();expect(screen.getByText(newScan.address)).toBeTruthy();
   expect(screen.queryByText(scanned.name)).toBeNull();expect(screen.queryByText(scanned.address)).toBeNull();
   // 再読取でも現在の写しで本人を確定し、同じ写しのサーバ再読取後だけ署名へ進む。
   api.confirm.mockImplementation((_id,declared)=>Promise.resolve({...person(31),declared,selection:{...person(31).selection,confirmed:true,person:declared}}));
   api.resolve.mockResolvedValue({...resolved(),customerId:31,intakeId:newScan.intakeId,intakeSha256:newScan.intakeSha256});
   api.current.mockResolvedValueOnce({session:{...session,displayJson:JSON.stringify({partySelection:{kind:'INDIVIDUAL',personalCustomerId:31,confirmed:true}})},idDocument:newScan,version:'rescan-bound-v2'});
   if(clear)api.confirm.mockRejectedValueOnce(new Error('電話番号を入力してください'));
   fireEvent.click(screen.getByText('confirm-person'));
   await waitFor(()=>expect(api.confirm).toHaveBeenCalled());
   expect(api.confirm.mock.calls[api.confirm.mock.calls.length-1][1]).toMatchObject({phone:clear?'':'000-0000-0077',name:newScan.name,address:newScan.address});
   if(clear){await screen.findByRole('alert');expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('');expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);}
   if(!clear){
    await screen.findByText('signature');
    expect(api.resolve).toHaveBeenCalledWith({sessionId:'session-1',intakeId:newScan.intakeId,intakeSha256:newScan.intakeSha256,currentVisitOnly:true,declared:expect.objectContaining({phone:'000-0000-0077',name:newScan.name,address:newScan.address})});
   }
  });
  it.each([false,true])('a failed scan and retry keep the original manual snapshot, including clear=%s',async clear=>{
   await start(person(31),clear,true);
   expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe(clear?'':'000-0000-0077');
   expect(api.read).toHaveBeenCalledTimes(2);
  });
  it.each([[true,false],[false,false],[false,true]])('a failed or empty rescan followed by the PC manual route resumes autosave, captured=%s recovers=%s',async (captured,recovers)=>{
   if(recovers)api.recover.mockReturnValueOnce(true);
   let nextPoll!:(value:unknown)=>void;
   api.current.mockReset().mockResolvedValueOnce({session,idDocument:scanned,version:'v1'}).mockImplementation(()=>new Promise(resolve=>{nextPoll=resolve;}));
   api.select.mockReset().mockResolvedValue(person(31));
   api.capture.mockReturnValue(captured?{cropped:true,imageBase64:'AA==',mime:'image/png'}:null);
   api.read.mockImplementation(async (p:{onUploaded:(id:number)=>void})=>{p.onUploaded(9);return {status:'FAILED',intakeId:9};});
   render(<CounterTabletPage/>);await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
   fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'000-0000-0077'}});
   fireEvent.click(screen.getByText('profile-back'));fireEvent.click(await screen.findByText('scan-again'));
   await waitFor(()=>expect(api.read).toHaveBeenCalledTimes(captured?1:0));await screen.findByText('scan-again');
   const manual={...session,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT'})};
   api.get.mockResolvedValue({companies:[],displayJson:manual.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'今回の申告名',address:'今回の申告住所',phone:'000-0000-0044'}});
   await waitFor(()=>expect(api.current.mock.calls.length).toBeGreaterThan(1));
   const before=api.current.mock.calls.length;
   await act(async()=>{nextPoll({session:manual,idDocument:{status:'NONE'},version:'manual-v2'});await new Promise(r=>setTimeout(r,2100));});
   await waitFor(()=>expect(api.current.mock.calls.length).toBeGreaterThan(before));
   await act(async()=>nextPoll({session:manual,idDocument:{status:'NONE'},version:'manual-v2'}));
   await screen.findByText('今回の申告住所');
   expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0044');
   api.save.mockClear();
   fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'000-0000-0033'}});
   await act(async()=>{await new Promise(r=>setTimeout(r,1100));});
   expect(api.save).toHaveBeenCalled();
   expect(JSON.parse(api.save.mock.calls[api.save.mock.calls.length-1][1]).declared).toMatchObject({name:'今回の申告名',address:'今回の申告住所',phone:'000-0000-0033'});
  });
  it.each([false,true])('PC manual handover aborts old OCR and rejects its late upload, result and poll, uploaded=%s',async uploaded=>{
   let nextPoll!:(value:unknown)=>void,finishRead!:(value:unknown)=>void,lateUpload!:(id:number)=>void,signal!:AbortSignal;
   api.current.mockReset().mockResolvedValueOnce({session,idDocument:scanned,version:'v1'}).mockImplementation(()=>new Promise(resolve=>{nextPoll=resolve;}));
   api.select.mockReset().mockResolvedValue(person(31));
   api.capture.mockReturnValue({cropped:true,imageBase64:'AA==',mime:'image/png'});
   api.read.mockImplementation((p:{onUploaded:(id:number)=>void;signal:AbortSignal})=>{lateUpload=p.onUploaded;signal=p.signal;if(uploaded)lateUpload(9);return new Promise(resolve=>{finishRead=resolve;});});
   render(<CounterTabletPage/>);await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
   fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'000-0000-0077'}});
   fireEvent.click(screen.getByText('profile-back'));fireEvent.click(await screen.findByText('scan-again'));
   await waitFor(()=>expect(api.read).toHaveBeenCalledTimes(1));
   const manual={...session,displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT'})};
   api.get.mockResolvedValue({companies:[],displayJson:manual.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'今回の申告名',address:'今回の申告住所',phone:'000-0000-0044'}});
   await waitFor(()=>expect(api.current.mock.calls.length).toBeGreaterThan(1));const before=api.current.mock.calls.length;
   await act(async()=>{nextPoll({session:manual,idDocument:{status:'NONE'},version:'manual-v2'});await new Promise(r=>setTimeout(r,2100));});
   await waitFor(()=>expect(api.current.mock.calls.length).toBeGreaterThan(before));
   await act(async()=>nextPoll({session:manual,idDocument:{status:'NONE'},version:'manual-v2'}));
   await screen.findByText('今回の申告住所');expect(signal.aborted).toBe(true);
   const old={status:'DONE',intakeId:9,name:'古い証明書氏名',address:'古い証明書住所',returning:{phone:'000-0000-0099'}};
   await act(async()=>{lateUpload(9);finishRead(old);});
   await act(async()=>nextPoll({session:manual,idDocument:old,version:'late-document-v3'}));
   expect(screen.getByText('今回の申告住所')).toBeTruthy();expect(screen.queryByText('古い証明書氏名')).toBeNull();
   expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe('000-0000-0044');
   fireEvent.click(screen.getByText('confirm-person'));
   await waitFor(()=>expect(api.step).toHaveBeenCalledWith('session-1','SIGNATURE',expect.any(String)));
   expect(api.confirm).not.toHaveBeenCalled();expect(api.select).toHaveBeenCalledTimes(1);
  });
  it.each([{contactId:7,clear:false},{contactId:7,clear:true},{contactId:8,clear:false}])('corporate rescan preserves only the matched driver manual phone %j',async ({contactId,clear})=>{
   const driver=(id:number)=>({...corporate,selection:{kind:'CORPORATE',companyId:22,returningPerson:{source:'COMPANY_CONTACT',customerId:22,contactId:id,phone:'000-0000-0055'}},displayJson:JSON.stringify({partyKind:'CORPORATE',pcCustomerId:22,companyCheck:{state:'CONFIRMED',companyId:22},company:{name:'合成会社',phone:'000-0000-9999'},contact:{id,phone:'000-0000-0055'}})});
   const initial=driver(7),next=driver(contactId);const companySession={...session,displayJson:initial.displayJson};
   api.poll.mockResolvedValue({session:companySession});api.current.mockReset().mockResolvedValueOnce({session:companySession,idDocument:scanned,version:'v1'}).mockImplementation(()=>new Promise(()=>{}));
   api.select.mockReset().mockResolvedValueOnce(initial).mockResolvedValue(next);
   api.capture.mockReturnValue({cropped:true,imageBase64:'AA==',mime:'image/png'});
   api.read.mockImplementation(async (p:{onUploaded:(id:number)=>void})=>{p.onUploaded(8);return newScan;});
   render(<CounterTabletPage/>);await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
   fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:clear?'':'000-0000-0077'}});
   fireEvent.click(screen.getByText('profile-back'));fireEvent.click(await screen.findByText('scan-again'));
   await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(2));await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
   const expected=contactId===7?(clear?'':'000-0000-0077'):'000-0000-0055';
   expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).toBe(expected);
   expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).not.toBe('000-0000-9999');
   if(clear)api.confirm.mockRejectedValueOnce(new Error('電話番号を入力してください'));
   fireEvent.click(screen.getByText('confirm-person'));await waitFor(()=>expect(api.confirm).toHaveBeenCalled());
   expect(api.confirm.mock.calls[api.confirm.mock.calls.length-1][1]).toMatchObject({phone:expected,contact:{phone:expected},name:newScan.name});
   if(clear){await screen.findByRole('alert');expect(screen.queryByText('signature')).toBeNull();}
  });
  it.each([person(32),person(31,'PLATE_ASSIST'),{companies:[],displayJson:'{}',selection:{kind:'INDIVIDUAL'}} satisfies CounterRegistrationState])('does not restore private manual fields for a different or unproven person %j',async next=>{
   await start(next);
   expect((screen.getByLabelText('personal-phone') as HTMLInputElement).value).not.toBe('000-0000-0077');
   expect(screen.getByText(newScan.name)).toBeTruthy();
  });
 });
});


describe('current operator document choice version', () => {
 let choicePollDeliver: (v:unknown)=>void;
 const displayFor = (version:string) => JSON.stringify({ operatorDocumentChoiceVersion: version,
   partySelection:{kind:'INDIVIDUAL',personalCustomerId:101,confirmed:false} });
 const choiceSession = (version:string) => ({...session,displayJson:displayFor(version)});
 const registrationFor = (version:string, declared?:unknown) => ({...empty,displayJson:displayFor(version),
   selection:{kind:'INDIVIDUAL',personalCustomerId:101,confirmed:declared!=null,person:declared},declared});
 async function readyChoice(version='choice-A', initialPerson?:{name:string;phone:string}) {
   const current=choiceSession(version);api.poll.mockResolvedValue({session:current});
   api.current.mockReset().mockResolvedValueOnce({session:current,idDocument:scanned,version:'poll-A'}).mockImplementation(()=>new Promise(r=>{choicePollDeliver=r}));
   api.get.mockResolvedValue(registrationFor(version, initialPerson));
   api.select.mockImplementation((_id,p)=>Promise.resolve({...registrationFor(version),selection:{kind:p.kind,personalCustomerId:101}}));
   api.confirm.mockImplementation((_id,declared)=>Promise.resolve(registrationFor(version,declared)));
   api.resolve.mockResolvedValue({state:'EXISTING',customerId:101,documentId:201,intakeId:7,intakeSha256:scanned.intakeSha256,basis:'DOC_NO',reason:'x',candidateIds:[101]});
   render(<CounterTabletPage/>);await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
 }
 it('sends the displayed choice version through confirm→resolver→step and signs that exact display',async()=>{
   await readyChoice();
   fireEvent.click(screen.getByText('individual-kind'));await waitFor(()=>expect(api.select).toHaveBeenCalledWith('session-1',{kind:'INDIVIDUAL'},'choice-A'));
   await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
   const bound={...choiceSession('choice-A'),displayJson:JSON.stringify({operatorDocumentChoiceVersion:'choice-A',partySelection:{kind:'INDIVIDUAL',personalCustomerId:101,confirmed:true}})};
   api.current.mockResolvedValueOnce({session:bound,idDocument:scanned,version:'bound-A'});
   fireEvent.click(screen.getByText('confirm-person'));await screen.findByText('signature');
   expect(api.confirm).toHaveBeenCalledWith('session-1',expect.any(Object),'choice-A');
   expect(api.resolve).toHaveBeenCalledWith(expect.objectContaining({operatorDocumentChoiceVersion:'choice-A'}));
   expect(api.step).toHaveBeenCalledWith('session-1','SIGNATURE',expect.any(String),'choice-A');
   fireEvent.click(screen.getByText('sign-current-profile'));await waitFor(()=>expect(api.signature).toHaveBeenCalled());
   expect(JSON.parse(api.signature.mock.calls[0][0].displayJson).operatorDocumentChoiceVersion).toBe('choice-A');
   expect(api.step).toHaveBeenCalledWith('session-1','DETAILS',expect.any(String),'choice-A');
 });
 it('does not advance when resolver readback carries a different choice version in the same intake',async()=>{
   await readyChoice();
   api.current.mockResolvedValueOnce({session:{...choiceSession('choice-B'),displayJson:JSON.stringify({operatorDocumentChoiceVersion:'choice-B',partySelection:{kind:'INDIVIDUAL',personalCustomerId:101,confirmed:true}})},idDocument:scanned,version:'bound-B'});
   fireEvent.click(screen.getByText('confirm-person'));await screen.findByRole('alert');
   expect(screen.queryByText('signature')).toBeNull();expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);
 });
 async function beginConfirmedChoice() {
   await readyChoice();
   const bound={...choiceSession('choice-A'),displayJson:JSON.stringify({operatorDocumentChoiceVersion:'choice-A',partySelection:{kind:'INDIVIDUAL',personalCustomerId:101,confirmed:true}})};
   api.current.mockResolvedValueOnce({session:bound,idDocument:scanned,version:'bound-A'});
   fireEvent.click(screen.getByText('confirm-person'));
 }
 async function receiveNextChoice() {
   api.get.mockResolvedValue(registrationFor('choice-B'));
   await act(async()=>choicePollDeliver({session:choiceSession('choice-B'),idDocument:scanned,version:'poll-B'}));
   await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
 }
 it('ignores a late SIGNATURE step success after the server choice changed',async()=>{
   let finishStep!:(v:unknown)=>void;
   await readyChoice();api.step.mockImplementation((_id,next)=>next==='SIGNATURE'?new Promise(r=>{finishStep=r}):Promise.resolve({}));
   const bound={...choiceSession('choice-A'),displayJson:JSON.stringify({operatorDocumentChoiceVersion:'choice-A',partySelection:{kind:'INDIVIDUAL',personalCustomerId:101,confirmed:true}})};
   api.current.mockResolvedValueOnce({session:bound,idDocument:scanned,version:'bound-A'});fireEvent.click(screen.getByText('confirm-person'));
   await waitFor(()=>expect(finishStep).toBeTypeOf('function'));await receiveNextChoice();
   await act(async()=>finishStep({}));expect(screen.queryByText('signature')).toBeNull();
 });
 it('keeps old signed display immutable and ignores late signature success after a new choice',async()=>{
   await beginConfirmedChoice();await screen.findByText('signature');
   let finishSignature!:(v:unknown)=>void;api.signature.mockImplementationOnce(()=>new Promise(r=>{finishSignature=r}));
   fireEvent.click(screen.getByText('sign-current-profile'));await waitFor(()=>expect(finishSignature).toBeTypeOf('function'));
   expect(JSON.parse(api.signature.mock.calls[0][0].displayJson).operatorDocumentChoiceVersion).toBe('choice-A');
   await receiveNextChoice();await act(async()=>finishSignature({}));
   expect(api.step.mock.calls.filter(c=>c[1]==='DETAILS')).toHaveLength(0);
   expect(api.signature).toHaveBeenCalledTimes(1);expect(screen.queryByText('signature')).toBeNull();
 });
 it('ignores a late resolver result from the previous choice even for the same intake SHA',async()=>{
   await readyChoice();let finishResolve!:(v:unknown)=>void;api.resolve.mockImplementationOnce(()=>new Promise(r=>{finishResolve=r}));
   fireEvent.click(screen.getByText('confirm-person'));await waitFor(()=>expect(finishResolve).toBeTypeOf('function'));
   await receiveNextChoice();await act(async()=>finishResolve({state:'EXISTING',customerId:101,documentId:201,intakeId:7,intakeSha256:scanned.intakeSha256}));
   expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(0);expect(screen.queryByText('signature')).toBeNull();
 });
 it('drops a previous master-filled phone when the current server choice has no such person value',async()=>{
   await readyChoice('choice-A',{name:'合成旧客',phone:'0000000011'});
   await waitFor(()=>expect(screen.getByLabelText('personal-phone')).toHaveProperty('value','0000000011'));
   await waitFor(()=>expect(choicePollDeliver).toBeTypeOf('function'));
   api.get.mockResolvedValue(registrationFor('choice-B'));
   await act(async()=>choicePollDeliver({session:choiceSession('choice-B'),idDocument:scanned,version:'poll-B'}));
   await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
   expect(screen.getByLabelText('personal-phone')).toHaveProperty('value','');
 });
 it('keeps customer-typed phone from this same document across a PC choice version change',async()=>{
   await readyChoice();await waitFor(()=>expect(choicePollDeliver).toBeTypeOf('function'));
   fireEvent.change(screen.getByLabelText('personal-phone'),{target:{value:'0000000088'}});
   api.get.mockResolvedValue(registrationFor('choice-B'));
   await act(async()=>choicePollDeliver({session:choiceSession('choice-B'),idDocument:scanned,version:'poll-B'}));
   await waitFor(()=>expect(screen.getByText('confirm-person')).toHaveProperty('disabled',false));
   expect(screen.getByLabelText('personal-phone')).toHaveProperty('value','0000000088');
 });
 it('invalidates old same-session confirmation and restores current registration when a new server choice arrives',async()=>{
   await readyChoice();
   let finishConfirm!:(v:unknown)=>void;
   api.confirm.mockImplementationOnce(()=>new Promise(r=>{finishConfirm=r}));
   await waitFor(()=>expect(choicePollDeliver).toBeTypeOf('function'));
   const beforeRestore=api.get.mock.calls.length;
   fireEvent.click(screen.getByText('confirm-person'));await waitFor(()=>expect(api.confirm).toHaveBeenCalledTimes(1));
   api.get.mockResolvedValue(registrationFor('choice-B',{name:scanned.name,address:scanned.address,phone:'0000000099'}));
   await act(async()=>choicePollDeliver({session:choiceSession('choice-B'),idDocument:scanned,version:'poll-B'}));
   await waitFor(()=>expect(api.get).toHaveBeenCalledTimes(beforeRestore+1));
   await act(async()=>finishConfirm(registrationFor('choice-A',{name:'旧値',phone:'0000000011'})));
   expect(api.resolve).not.toHaveBeenCalled();expect(screen.queryByText('signature')).toBeNull();
   await waitFor(()=>expect(screen.getByLabelText('personal-phone')).toHaveProperty('value','0000000099'));
 });
});
describe('🔴 大王 2026-10-12（生産の受付で B2 が誤って当たり、証明書を読めなかった）: NAME_SIGN でも必ず先に証明書を読む',()=>{
 // 大王原話「只有姓名和签字，但新客户没有姓名，不要让他手输，都要扫描才有」。サーバが NAME_SIGN と判じても平板は読み取りの頁から
 const none={status:'NONE',name:null,address:null};
 const start=(identityCheck:string)=>{
  const s={...session,displayJson:JSON.stringify({identityCheck})};
  api.poll.mockResolvedValue({session:s});
  api.current.mockReset().mockResolvedValueOnce({session:s,idDocument:none,version:`ns-${identityCheck}`}).mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...empty,displayJson:s.displayJson});
  render(<CounterTabletPage/>);
 };
 it('NAME_SIGN でも読み取りの頁（確認の頁へ飛ばさない）',async()=>{
  start('NAME_SIGN');
  await screen.findByText('scanning');
  expect(screen.queryByText('confirm-person')).toBeNull();
 });
 it('対照: 厳しい側（FULL）は今までどおり読み取りの頁',async()=>{
  start('FULL');
  await screen.findByText('scanning');
  expect(screen.queryByText('confirm-person')).toBeNull();
 });
 /* 🔴 2026-10-14 本番（5,850 円・車番と車両詳細だけ入れて客名は空・PC の車番で老客が当たった便）: サーバの登録状態が
    証件なしでも selection.kind を返し、平板が登録の復元から確認の頁へ飛んだ（#764 は入口の nameSign だけ止めていた）。
    ⚠️ 上の 2 例は mock が selection:null を返すので、この飛び先を一度も通っていなかった */
 it.each(['NAME_SIGN','FULL'])('PC が客を指した便で登録状態に selection が来ても、証明書を読むまで確認の頁へ飛ばない（%s）',async identityCheck=>{
  const s={...session,displayJson:JSON.stringify({identityCheck,pcCustomerId:101,partyKind:'INDIVIDUAL',partySelection:{kind:'INDIVIDUAL',personalCustomerId:101},plateRegion:'合成',plateClass:'500',plateKana:'あ'})};
  api.poll.mockResolvedValue({session:s});
  api.current.mockReset().mockResolvedValueOnce({session:s,idDocument:none,version:`pc-${identityCheck}`}).mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...empty,displayJson:s.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'合成 太郎',address:'',phone:''}});
  render(<CounterTabletPage/>);
  await screen.findByText('scanning');
  await waitFor(()=>expect(api.get).toHaveBeenCalled());
  await act(async()=>{await Promise.resolve();await Promise.resolve();});
  expect(screen.getByText('scanning')).toBeTruthy();
  expect(screen.queryByText('confirm-person')).toBeNull();
 });
 /* 🔴 RULINGS 第 2 条「扫过→不扫」は #835 の後も変わらない: PC が老客を指し、旧い写しを採用した便（預かりが複製され OCR 済み）は
    読み取りの頁を出さず確認の頁から。小額（NAME_SIGN だった便）でも同じ */
 it.each(['NAME_SIGN','FULL'])('写しを再利用した老客は読み取りを出さず確認の頁へ（%s）',async identityCheck=>{
  const s={...session,displayJson:JSON.stringify({identityCheck,pcCustomerId:101,partyKind:'INDIVIDUAL',partySelection:{kind:'INDIVIDUAL',personalCustomerId:101},
   storedFrontAdoption:{reusedStoredDocument:true,newIntakeId:7,newIntakeVersion:scanned.intakeSha256}})};
  api.poll.mockResolvedValue({session:s});
  api.current.mockReset().mockResolvedValueOnce({session:s,idDocument:scanned,version:`reuse-${identityCheck}`}).mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...empty,displayJson:s.displayJson,selection:{kind:'INDIVIDUAL'}});
  render(<CounterTabletPage/>);
  await screen.findByTestId('confirmation-face');
  expect(screen.getByText(scanned.name)).toBeTruthy();
  expect(screen.queryByText('scanning')).toBeNull();
  expect(api.capture).not.toHaveBeenCalled();expect(api.read).not.toHaveBeenCalled();
 });
});

describe('ペンを戻しての札（D 草稿 二-1・大王 2026-10-25・A 査読 #1099 ①④）',()=>{
 async function signWith(pointerType:'pen'|'touch'){
  const manual={...session,step:'SIGNATURE',displayJson:JSON.stringify({idExitRoute:'CUSTOMER_INPUT',manualSourceSessionId:'history-A',declared:{name:'申告A',address:'住所A',phone:'000-0000-0011'}})};
  api.realSignature.mockReturnValue(true);
  const ctx={setTransform:vi.fn(),beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),quadraticCurveTo:vi.fn(),arc:vi.fn(),fill:vi.fn(),stroke:vi.fn(),clearRect:vi.fn()};
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/png;base64,synthetic-signature');
  vi.spyOn(HTMLCanvasElement.prototype,'getBoundingClientRect').mockReturnValue({left:0,top:0,width:700,height:240,right:700,bottom:240,x:0,y:0,toJSON:()=>{}});
  api.poll.mockResolvedValue({session:manual});
  api.current.mockReset().mockResolvedValueOnce({session:manual,idDocument:scanned,version:'pen-v1'}).mockImplementation(()=>new Promise(()=>{}));
  api.get.mockResolvedValue({...empty,displayJson:manual.displayJson,selection:{kind:'INDIVIDUAL'},declared:{name:'申告A',address:'住所A',phone:'000-0000-0011'}});
  render(<CounterTabletPage/>);await screen.findByText('住所A');fireEvent.click(screen.getByText('confirm-person'));
  const canvas=await screen.findByTestId('counter-sign-canvas');
  for(const [type,x,y] of [['pointerdown',50,50],['pointermove',100,80],['pointerup',100,80]] as const){
   const e=new Event(type,{bubbles:true,cancelable:true});Object.defineProperties(e,{pointerId:{value:1},clientX:{value:x},clientY:{value:y},pressure:{value:0.5},pointerType:{value:pointerType}});fireEvent(canvas,e);
  }
  // 送った後のサーバーは DETAILS を返す（SIGNATURE を返し続けると、輪詢の度に段が揺れて 8 秒の時計が掛け直される）
  api.poll.mockResolvedValue({session:{...manual,step:'DETAILS'}});
  fireEvent.click(screen.getByTestId('counter-sign-submit'));
  await screen.findByText('details');
 }
 it('🔴 指だけで書いた客には明細の頁で「ペンを戻して」を出さない（送信の合図が false なら札を立てない）',async()=>{
  await signWith('touch');
  expect(screen.queryByTestId('counter-pen-return')).toBeNull();
 });
 it('ペンで書いた客には明細の頁で出し、約 8 秒（PEN_RETURN_HINT_MS）で自分から引っ込む',async()=>{
  // 札が描かれても、8 秒の時計を掛ける effect はまだ走っていないことがある —— React はそれを読み込み時に握った
  // 本物の setImmediate で回す（偽時計の外）。描画を見た直後に偽時計を進めると、進めた後で時計が掛かり、
  // 8 秒が後ろへずれて「8.1 秒でもまだ出ている」になる（14937f81b の CI・この断言だけ偶発で赤）。
  // 本物の setImmediate を 1 手譲って effect を先に済ませ、その間に自動で進んだ分（lag）も差し引いて数える。
  const realSetImmediate=globalThis.setImmediate;
  vi.useFakeTimers({shouldAdvanceTime:true});
  await signWith('pen');
  const before=Date.now();
  await act(async()=>{await new Promise<void>(resolve=>{realSetImmediate(()=>resolve());});});
  const lag=Date.now()-before;
  expect(screen.getByTestId('counter-pen-return')).toBeTruthy();
  act(()=>{vi.advanceTimersByTime(PEN_RETURN_HINT_MS-100-lag);});
  expect(screen.getByTestId('counter-pen-return')).toBeTruthy();
  act(()=>{vi.advanceTimersByTime(lag+200);});
  expect(screen.queryByTestId('counter-pen-return')).toBeNull();
 });
});
