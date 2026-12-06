// @vitest-environment jsdom
// 🔴 10-19 会社名の確認（草稿 v2 https://claude.ai/artifact/6VzvtQxvLgrxkwPmjZk9E3 ・大王「照 v2 做」）:
// 法人の受付は個人の確認頁より先に会社名の面。「はい」→確認頁／「違います」→係員待ち／「直す」→対照→主档へ。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const api=vi.hoisted(()=>({companyCheck:vi.fn(),poll:vi.fn(),current:vi.fn(),get:vi.fn(),select:vi.fn(),confirm:vi.fn(),step:vi.fn(),save:vi.fn(),capture:vi.fn()}));
vi.mock('../api/counterAgent',async original=>({...await original<object>(),getCounterCredential:()=> 'synthetic-key',getCounterDeviceName:()=> '合成法人受付',getCounterShiftMode:()=> 'TEST',pollCounterSession:api.poll,fetchCurrentCounterSession:api.current,getCounterRegistration:api.get,selectCounterRegistration:api.select,confirmCounterRegistration:api.confirm,markCounterStep:api.step,saveCounterDeclared:api.save,postCounterCompanyCheck:api.companyCheck}));
vi.mock('../hooks/useCounterScanner',()=>({useCounterScanner:()=>({videoRef:{current:null},camera:'READY',streamVerdict:null,capture:api.capture,open:vi.fn()})}));
vi.mock('../utils/counterArrivalVoice',()=>({unlockCounterVoice:vi.fn()}));
vi.mock('../hooks/useMeasuredBox',()=>({useMeasuredBox:()=>[()=>{}, {width:880,height:400}]}));
vi.mock('../stores/useCompanySettingsStore',()=>({useCompanySettingsStore:(select:(x:unknown)=>unknown)=>select({fetch:()=>Promise.resolve(),settings:{companyName:'合成会社'}})}));
vi.mock('../components/counter/CounterFaces',async original=>({...await original<object>(),SignatureFace:()=> <div data-testid="company-signature">signature</div>}));
import CounterTabletPage from './CounterTabletPage';
const company={name:'株式会社合成青本',phone:'045-000-9999'};
const display={mode:'PURCHASE',partyKind:'CORPORATE',pcCustomerId:22,company,plateNo:'1234'};
const receipt={id:'company-session',plateNo:'1234',step:'PROFILE',status:'IN_PROGRESS',displayJson:JSON.stringify(display)};
const scan={status:'DONE',intakeId:7,name:'合成 運転者',address:'証明書住所一丁目'};
const selected={companies:[{id:22,...company}],selection:{kind:'CORPORATE',companyId:22,company},displayJson:JSON.stringify(display)};
let nextPoll:(value:unknown)=>void;
function setup(initial:object=receipt){
 api.companyCheck.mockResolvedValue(undefined);api.poll.mockResolvedValue({session:initial});
 api.current.mockReset().mockResolvedValueOnce({session:initial,idDocument:scan,version:'v1'})
  .mockImplementationOnce(()=>new Promise(r=>{nextPoll=r;})).mockImplementation(()=>new Promise(()=>{}));
 api.get.mockResolvedValue({...selected,selection:null});api.select.mockResolvedValue(selected);api.step.mockResolvedValue({});api.save.mockResolvedValue({});
}
beforeEach(()=>{for(const f of Object.values(api))f.mockReset();setup();});afterEach(cleanup);

describe('会社名の確認が個人の確認より先', ()=>{
 it('最初に会社名の面・「はい、次へ」で CONFIRM を送ってから個人の確認頁へ', async()=>{
  render(<CounterTabletPage/>);
  const face=await screen.findByTestId('counter-company-check');
  expect(face.dataset.face).toBe('confirm');
  expect(screen.getByTestId('counter-company-name').textContent).toContain(company.name);
  expect(screen.queryByTestId('counter-row-name')).toBeNull();expect(api.select).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('counter-company-yes'));
  await waitFor(()=>expect(api.companyCheck).toHaveBeenCalledWith(receipt.id,'CONFIRM',company.name,undefined));
  expect((await screen.findByTestId('counter-company-confirmed')).textContent).toBeTruthy();
  expect(screen.getByTestId('counter-row-name').textContent).toContain(scan.name);
  expect(screen.queryByTestId('counter-company-check')).toBeNull();
 });
 it('送信に失敗しても営業は止めない（手元で門を閉じて確認頁へ）', async()=>{
  api.companyCheck.mockRejectedValue(new Error('offline'));
  render(<CounterTabletPage/>);fireEvent.click(await screen.findByTestId('counter-company-yes'));
  await screen.findByTestId('counter-row-name');expect(screen.queryByTestId('counter-company-check')).toBeNull();
 });
 it('「違います」→ DISPUTE を送り、サーバの DISPUTED で係員待ちの面', async()=>{
  render(<CounterTabletPage/>);fireEvent.click(await screen.findByTestId('counter-company-not-correct'));
  await waitFor(()=>expect(api.companyCheck).toHaveBeenCalledWith(receipt.id,'DISPUTE',company.name,undefined));
  await act(async()=>{nextPoll({session:{...receipt,displayJson:JSON.stringify({...display,companyCheck:{state:'DISPUTED',companyId:22}})},idDocument:scan,version:'v2'});});
  expect((await screen.findByTestId('counter-company-wait-name')).textContent).toContain(company.name);
  expect(screen.queryByTestId('counter-row-name')).toBeNull();
 });
 it('係員が直した後（PENDING・staffFixed）はもう一度の面に「係員が直しました」', async()=>{
  setup({...receipt,displayJson:JSON.stringify({...display,companyCheck:{state:'PENDING',companyId:22,staffFixed:true}})});
  render(<CounterTabletPage/>);
  expect((await screen.findByTestId('counter-company-check')).dataset.face).toBe('again');
  expect(screen.getByTestId('counter-company-staff-fixed')).toBeTruthy();
 });
 it('自分で直す→対照（直した字に印）→「この名前で次へ」で EDIT を新しい名前つきで送る', async()=>{
  render(<CounterTabletPage/>);fireEvent.click(await screen.findByTestId('counter-company-fix-self'));
  fireEvent.change(screen.getByTestId('counter-company-edit-input'),{target:{value:'株式会社合成青木'}});
  fireEvent.click(screen.getByTestId('counter-company-edit-check'));
  expect(screen.getByTestId('counter-company-compare-before').textContent).toContain('本');
  expect(screen.getByTestId('counter-company-compare-after').textContent).toContain('木');
  expect(api.companyCheck).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('counter-company-preview-yes'));
  await waitFor(()=>expect(api.companyCheck).toHaveBeenCalledWith(receipt.id,'EDIT',company.name,'株式会社合成青木'));
  await screen.findByTestId('counter-row-name');
 });
 it('法人格の一键は付け替える（二重にしない）・名前が変わらなければ「確認」は「はい」と同じ', async()=>{
  render(<CounterTabletPage/>);fireEvent.click(await screen.findByTestId('counter-company-fix-self'));
  const input=screen.getByTestId('counter-company-edit-input') as HTMLInputElement;
  fireEvent.click(screen.getByTestId('counter-company-pos-end'));expect(input.value).toBe('合成青本株式会社');
  fireEvent.click(screen.getByTestId('counter-company-pos-front'));expect(input.value).toBe(company.name);
  fireEvent.click(screen.getByTestId('counter-company-edit-check'));
  await waitFor(()=>expect(api.companyCheck).toHaveBeenCalledWith(receipt.id,'CONFIRM',company.name,undefined));
 });
 it('法人快速も会社名の面が先・「はい」で署名へ', async()=>{
  const quick={id:'quick-company',step:'SIGNATURE',receptionMode:'CORPORATE_QUICK',displayJson:JSON.stringify({partyKind:'CORPORATE',company:{name:'合成快速株式会社'},plateNo:'1847'})};
  setup(quick);render(<CounterTabletPage/>);
  expect((await screen.findByTestId('counter-company-name')).textContent).toContain('合成快速株式会社');
  expect(screen.queryByTestId('company-signature')).toBeNull();
  fireEvent.click(screen.getByTestId('counter-company-yes'));
  await screen.findByTestId('company-signature');
  expect(api.companyCheck).toHaveBeenCalledWith('quick-company','CONFIRM','合成快速株式会社',undefined);
 });
 it('司機の直接署名も会社名の面が先・「はい」の後に 1 度だけ署名へ進む', async()=>{
  const stamp={customerId:22,contactId:21,newIntakeId:99,driverName:'合成 司機',companyName:company.name,driverVersion:'v1',adoptedAt:'2026-10-19T10:00:00'};
  setup({...receipt,displayJson:JSON.stringify({...display,driverDirectSign:stamp})});
  render(<CounterTabletPage/>);await screen.findByTestId('counter-company-check');
  await act(async()=>{await Promise.resolve();});
  expect(api.step.mock.calls.some(c=>c[1]==='SIGNATURE')).toBe(false);
  fireEvent.click(screen.getByTestId('counter-company-yes'));
  await waitFor(()=>expect(api.step.mock.calls.filter(c=>c[1]==='SIGNATURE')).toHaveLength(1));
 });
 it('個人の受付・販売には出ない', async()=>{
  setup({...receipt,displayJson:JSON.stringify({...display,partyKind:'INDIVIDUAL'})});
  render(<CounterTabletPage/>);await screen.findByTestId('counter-row-name');
  expect(screen.queryByTestId('counter-company-check')).toBeNull();
 });
});
