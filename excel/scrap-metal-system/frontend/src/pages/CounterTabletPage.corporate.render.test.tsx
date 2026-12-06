// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const api=vi.hoisted(()=>({companyCheck:vi.fn(),poll:vi.fn(),current:vi.fn(),get:vi.fn(),select:vi.fn(),confirm:vi.fn(),step:vi.fn(),save:vi.fn(),capture:vi.fn()}));
vi.mock('../api/counterAgent',async original=>({...await original<object>(),getCounterCredential:()=> 'synthetic-key',getCounterDeviceName:()=> '合成法人受付',getCounterShiftMode:()=> 'TEST',pollCounterSession:api.poll,fetchCurrentCounterSession:api.current,getCounterRegistration:api.get,selectCounterRegistration:api.select,confirmCounterRegistration:api.confirm,markCounterStep:api.step,saveCounterDeclared:api.save,postCounterCompanyCheck:api.companyCheck}));
vi.mock('../hooks/useCounterScanner',()=>({useCounterScanner:()=>({videoRef:{current:null},camera:'READY',streamVerdict:null,capture:api.capture,open:vi.fn()})}));
vi.mock('../utils/counterArrivalVoice',()=>({unlockCounterVoice:vi.fn()}));
vi.mock('../hooks/useMeasuredBox',()=>({useMeasuredBox:()=>[()=>{}, {width:880,height:400}]}));
vi.mock('../stores/useCompanySettingsStore',()=>({useCompanySettingsStore:(select:(x:unknown)=>unknown)=>select({fetch:()=>Promise.resolve(),settings:{companyName:'合成会社'}})}));
// Keep the actual ProfileFace, phone keyboard, validation and buttons; only the signature drawing is outside this test.
vi.mock('../components/counter/CounterFaces',async original=>({...await original<object>(),SignatureFace:({onBack}:{onBack?:()=>void})=> <div data-testid="corporate-signature">signature<button data-testid="corporate-signature-back" onClick={onBack}>back</button></div>}));
import CounterTabletPage from './CounterTabletPage';
const company={name:'合成法人 株式会社',phone:'045-000-9999'};
// 🔴 10-19 会社名の確認（草稿 v2）: 既定は客が会社名を確かめ終えた受付。会社名の面そのものは unconfirmed で通す
const unconfirmed={mode:'PURCHASE',partyKind:'CORPORATE',pcCustomerId:22,company,plateNo:'1234',plateRegion:'相模',plateClass:'300',plateKana:'わ'};
const display={...unconfirmed,companyCheck:{state:'CONFIRMED',companyId:22}};
const receipt={id:'corporate-session',plateNo:'1234',step:'PROFILE',status:'IN_PROGRESS',displayJson:JSON.stringify(display)};
const scan={status:'DONE',intakeId:7,name:'合成 運転者',address:'証明書住所一丁目'};
const selectedOf=(shown:object)=>({companies:[{id:22,...company}],selection:{kind:'CORPORATE' as const,companyId:22,company},displayJson:JSON.stringify(shown)});
const selected=selectedOf(display);
function setup(initial=receipt,shown:object=display){
 const selected=selectedOf(shown);
 api.companyCheck.mockResolvedValue(undefined);api.poll.mockResolvedValue({session:initial});api.current.mockReset().mockResolvedValueOnce({session:initial,idDocument:scan,version:'v1'}).mockImplementation(()=>new Promise(()=>{}));
 api.get.mockResolvedValue({...selected,selection:null});api.select.mockResolvedValue(selected);api.confirm.mockImplementation((_id,declared)=>Promise.resolve({...selected,declared,selection:{...selected.selection,confirmed:true}}));api.step.mockResolvedValue({});api.save.mockResolvedValue({});
}
beforeEach(()=>{for(const f of Object.values(api))f.mockReset();setup();});afterEach(cleanup);
// 会社名の確認・登録形式の選択（select）が返るまで確認頁の入力釦は灰色（registrationBusy）。高負荷の CI では
// 「確認済み」の札が先に出て select が後から返るので、押せるようになってから鍵盤を開く（10-27 #1158/#1159 の偶発红）
async function fillPhoneWhenEditable(value:string){await waitFor(()=>expect(screen.getByTestId('counter-row-phone-edit')).toHaveProperty('disabled',false));fillPhone(value);}
function fillPhone(value:string){fireEvent.click(screen.getByTestId('counter-row-phone-edit'));for(const n of value)fireEvent.click(screen.getByTestId(`counter-phone-key-${n}`));fireEvent.click(screen.getByTestId('counter-phone-done'));}
describe('PC company and scanned driver remain separate through confirmation',()=>{
 it('restores the server PC company context after upload cleared the old party and continues with the driver and current car',async()=>{
  setup({...receipt,displayJson:JSON.stringify({mode:'PURCHASE',pcCustomerId:22,plateNo:'1234',plateRegion:'相模',plateClass:'300',plateKana:'わ'})});
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));
  expect(api.select).toHaveBeenCalledWith(receipt.id,{kind:'CORPORATE'});
  expect(screen.getByTestId('counter-company-summary').textContent).toContain(company.name);
  expect(screen.getByTestId('counter-row-name').textContent).toContain(scan.name);
  expect(screen.getByTestId('counter-row-address').textContent).toContain(scan.address);
  await fillPhoneWhenEditable('09012345678');
  await waitFor(()=>expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',false));
  fireEvent.click(screen.getByTestId('counter-profile-ok'));await screen.findByTestId('corporate-signature');
  expect(api.confirm.mock.calls[api.confirm.mock.calls.length-1][1]).toMatchObject({name:scan.name,address:scan.address,phone:'090-1234-5678',party:'CORPORATE',contact:{name:scan.name,phone:'090-1234-5678'}});
  expect(api.step).toHaveBeenCalledWith(receipt.id,'SIGNATURE',expect.any(String));
 });
 it('shows the company telephone independently and does not use it to fill the unknown driver telephone',async()=>{
  setup({...receipt,displayJson:JSON.stringify(unconfirmed)},unconfirmed);
  render(<CounterTabletPage/>);
  // 会社名の面が先（個人の確認頁＝登録形式の選択はまだ始まらない）。会社の電話は会社名の面に出る（個人の確認頁の電話とは別）
  expect((await screen.findByTestId('counter-company-check-phone')).textContent).toContain(company.phone);
  fireEvent.click(screen.getByTestId('counter-company-yes'));
  await waitFor(()=>expect(api.companyCheck).toHaveBeenCalledWith(receipt.id,'CONFIRM',company.name,undefined));
  await screen.findByTestId('counter-company-confirmed');await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId('counter-row-phone').textContent).not.toContain(company.phone);
  // 🔴 大王 10-11: 明細がまだ判らない便は本人確認が要る扱い —— 担当者本人の電話は必須（赤い枠・進む釦は灰色）。会社の電話では埋めない
  expect(screen.getByTestId('counter-row-phone').getAttribute('data-fix')).toBe('yes');
  expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',true);
  await fillPhoneWhenEditable('09012345678');expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',false);
 });
 it('cannot bypass a missing server PC company by completing driver details or presenting a company name',async()=>{
  const unassigned={...receipt,displayJson:JSON.stringify({...display,pcCustomerId:null})};setup(unassigned);
  api.get.mockResolvedValue({companies:[],selection:null,displayJson:unassigned.displayJson});
  api.select.mockResolvedValue({companies:[],selection:{kind:'CORPORATE',companySelectionRequired:true},displayJson:unassigned.displayJson});
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.select).toHaveBeenCalledTimes(1));await fillPhoneWhenEditable('09012345678');
  expect(screen.queryByTestId('counter-company-summary')).toBeNull();
  expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled',true);
  fireEvent.click(screen.getByTestId('counter-profile-ok'));expect(api.confirm).not.toHaveBeenCalled();expect(api.step.mock.calls.some(c=>c[1]==='SIGNATURE')).toBe(false);
 });
 it('edits the company contact telephone without overwriting the driver or changing the PC company',async()=>{
  setup({...receipt,displayJson:JSON.stringify(unconfirmed)},unconfirmed);
  render(<CounterTabletPage/>);
  fireEvent.click(await screen.findByTestId('counter-company-check-phone-edit'));
  expect(api.select).not.toHaveBeenCalled();
  for(let i=0;i<10;i++)fireEvent.click(screen.getByTestId('counter-phone-key-back'));
  for(const n of '0451234567')fireEvent.click(screen.getByTestId(`counter-phone-key-${n}`));
  fireEvent.click(screen.getByTestId('counter-phone-done'));
  expect(screen.getByTestId('counter-company-check-phone').textContent).toContain('045-123-4567');
  fireEvent.click(screen.getByTestId('counter-company-yes'));await screen.findByTestId('counter-company-confirmed');
  await fillPhoneWhenEditable('09012345678');
  expect(screen.getByTestId('counter-row-phone').textContent).toContain('090-1234-5678');
  fireEvent.click(screen.getByTestId('counter-profile-ok'));await screen.findByTestId('corporate-signature');
  expect(api.confirm.mock.calls[api.confirm.mock.calls.length-1][1]).toMatchObject({phone:'090-1234-5678',companyPhoneEdited:true,company:{phone:'045-123-4567'}});
  expect(api.confirm.mock.calls[api.confirm.mock.calls.length-1][1].company).not.toHaveProperty('name');
 });
 it('keeps newer PC details and plate after an older registration GET returns in the same receipt',async()=>{
  const oldDisplay={...display,total:'¥100',items:[{productName:'合成旧明細',amount:'¥100'}],plateSync:{rev:1,who:{plateRegion:'OPERATOR',plateClass:'OPERATOR',plateKana:'OPERATOR'}}};
  const newDisplay={...oldDisplay,total:'¥200',items:[{productName:'合成最新明細',amount:'¥200'}],plateRegion:'横浜',plateClass:'500',plateKana:'あ',plateSync:{rev:2,who:{plateRegion:'OPERATOR',plateClass:'OPERATOR',plateKana:'OPERATOR'}}};
  const initial={...receipt,step:'DETAILS',displayJson:JSON.stringify(oldDisplay)};
  const latest={...initial,displayJson:JSON.stringify(newDisplay)};
  setup(initial);
  let registrationDone!:(value:unknown)=>void,firstPoll!:(value:unknown)=>void,repeatPoll!:(value:unknown)=>void;
  api.get.mockImplementation(()=>new Promise(resolve=>{registrationDone=resolve;}));
  api.current.mockReset().mockImplementationOnce(()=>new Promise(resolve=>{firstPoll=resolve;}))
    .mockImplementationOnce(()=>new Promise(resolve=>{repeatPoll=resolve;})).mockImplementation(()=>new Promise(()=>{}));
  render(<CounterTabletPage/>);await waitFor(()=>expect(api.get).toHaveBeenCalled());await waitFor(()=>expect(api.current).toHaveBeenCalledTimes(1));
  await act(async()=>{firstPoll({session:latest,idDocument:{status:'NONE'},version:'new-display'});});
  await screen.findByText('合成最新明細');expect(screen.getByTestId('counter-details-total').textContent).toBe('¥200');
  await act(async()=>{registrationDone({...selected,selection:null,displayJson:initial.displayJson});});
  await waitFor(()=>expect(api.current).toHaveBeenCalledTimes(2));
  await act(async()=>{repeatPoll({session:latest,idDocument:{status:'NONE'},version:'new-display'});});
  expect(screen.getByText('合成最新明細')).toBeTruthy();expect(screen.queryByText('合成旧明細')).toBeNull();
  expect(screen.getByTestId('counter-details-total').textContent).toBe('¥200');
  fireEvent.click(screen.getByTestId('counter-details-back'));await screen.findByTestId('corporate-signature');
  fireEvent.click(screen.getByTestId('corporate-signature-back'));
  await waitFor(()=>expect(screen.getByTestId('counter-row-plate-value').textContent).toContain('横浜'));
  expect(screen.getByTestId('counter-row-plate-value').textContent).toContain('500');
  expect(screen.getByTestId('counter-row-plate-value').textContent).toContain('あ');
 });

});
