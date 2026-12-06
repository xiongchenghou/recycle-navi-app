// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto, createHash } from 'node:crypto';
import { useLayoutStore } from '../../stores/useLayoutStore';
const api=vi.hoisted(()=>({get:vi.fn(),retry:vi.fn(),copy:vi.fn()}));
vi.mock('../../api/idDocuments',async original=>({...await original<object>(),idDocumentIntakeApi:{getOcr:api.get,retryOcr:api.retry}}));
vi.mock('../../hooks/useCounterIdThumb',()=>({useCounterIdThumb:(id:number|null)=>id==null?null:`data:image/png;base64,${btoa(`SYNTHETIC${id}`)}`}));
import CustomerIdThumb from './CustomerIdThumb';
const result={intakeId:7,sha256:createHash('sha256').update('SYNTHETIC7').digest('hex'),ocrStatus:'DONE',fields:{name:'合成 コピー姓名',address:'合成読取住所',birthDate:'1970-01-01',docType:'運転免許証',docNo:'123456789012'}};
beforeEach(()=>{vi.stubGlobal('crypto',webcrypto);useLayoutStore.setState({locale:'ja-JP'});for(const f of Object.values(api))f.mockReset();api.get.mockResolvedValue({data:result});api.copy.mockResolvedValue(undefined);vi.stubGlobal('navigator',{clipboard:{writeText:api.copy}});});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers();});
describe('current intake OCR text in the clicked document viewer',()=>{
 it('opens the current image and existing OCR immediately, copies the full name without applying it to a customer or slip',async()=>{
  render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="synthetic-session"/>);expect(api.get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('customer-id-thumb'));
  expect(screen.getByTestId('customer-id-large')).toHaveProperty('src',`data:image/png;base64,${btoa('SYNTHETIC7')}`);
  await screen.findByDisplayValue(result.fields.name);expect(api.get).toHaveBeenCalledWith(7,{sessionId:'synthetic-session',expectedSha256:result.sha256});expect(api.retry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('intake-ocr-copy-name'));await waitFor(()=>expect(api.copy).toHaveBeenCalledWith(result.fields.name));
  expect(screen.getByTestId('intake-ocr-no-raw-text')).toBeTruthy();
  expect(screen.queryByText('顧客情報に反映')).toBeNull();
 });
 it('starts the existing pipeline once for a skipped current image and reuses an already pending job on reopen',async()=>{
  api.get.mockResolvedValueOnce({data:{...result,ocrStatus:'SKIPPED',fields:undefined}}).mockResolvedValue({data:{...result,ocrStatus:'PENDING',fields:undefined}});
  api.retry.mockResolvedValue({data:{...result,ocrStatus:'PENDING',fields:undefined}});
  render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="synthetic-session"/>);fireEvent.click(screen.getByTestId('customer-id-thumb'));
  await waitFor(()=>expect(api.retry).toHaveBeenCalledExactlyOnceWith(7,{sessionId:'synthetic-session',expectedSha256:result.sha256}));
  fireEvent.click(screen.getByRole('button',{name:/閉じる/}));fireEvent.click(screen.getByTestId('customer-id-thumb'));
  await waitFor(()=>expect(api.get).toHaveBeenCalledTimes(2));expect(api.retry).toHaveBeenCalledTimes(1);
 });
 it('closes on another intake and ignores a delayed prior-person OCR result',async()=>{
  let finish!:(x:unknown)=>void;api.get.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="synthetic-session"/>);fireEvent.click(screen.getByTestId('customer-id-thumb'));await waitFor(()=>expect(api.get).toHaveBeenCalled());
  view.rerender(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:8}} sessionId="synthetic-session"/>);
  expect(screen.queryByTestId('customer-id-large')).toBeNull();
  await act(async()=>{finish({data:result});});expect(screen.queryByDisplayValue(result.fields.name)).toBeNull();
  api.get.mockResolvedValue({data:{...result,intakeId:8,sha256:createHash('sha256').update('SYNTHETIC8').digest('hex'),fields:{name:'合成 新姓名'}}});fireEvent.click(screen.getByTestId('customer-id-thumb'));
  await screen.findByDisplayValue('合成 新姓名');expect(screen.queryByDisplayValue(result.fields.name)).toBeNull();
 });
 it('shows a recoverable load error and retries the same image without substituting a master document',async()=>{
  api.get.mockRejectedValueOnce(new Error('synthetic503'));render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="synthetic-session"/>);fireEvent.click(screen.getByTestId('customer-id-thumb'));
  await screen.findByTestId('intake-ocr-error');fireEvent.click(screen.getByTestId('intake-ocr-retry'));
  await screen.findByDisplayValue(result.fields.name);expect(api.get).toHaveBeenCalledTimes(2);expect(api.retry).not.toHaveBeenCalled();
 });
 it('rejects OCR from another image even when the intake ID is unchanged',async()=>{
  api.get.mockResolvedValue({data:{...result,sha256:'wrong-image-sha'}});
  render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="synthetic-session"/>);
  fireEvent.click(screen.getByTestId('customer-id-thumb'));
  await screen.findByTestId('intake-ocr-error');
  expect(screen.queryByDisplayValue(result.fields.name)).toBeNull();expect(api.retry).not.toHaveBeenCalled();
 });
 it('closes on a changed reception even with the same image',async()=>{
  const view=render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="synthetic-session"/>);
  fireEvent.click(screen.getByTestId('customer-id-thumb'));await screen.findByDisplayValue(result.fields.name);
  view.rerender(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="other-session"/>);
  expect(screen.queryByTestId('customer-id-large')).toBeNull();
  fireEvent.click(screen.getByTestId('customer-id-thumb'));await screen.findByDisplayValue(result.fields.name);
  expect(api.get).toHaveBeenLastCalledWith(7,{sessionId:'other-session',expectedSha256:result.sha256});
 });
 it('keeps failed recognition explicit and queues a retry only after the operator clicks',async()=>{
  api.get.mockResolvedValue({data:{...result,ocrStatus:'FAILED',fields:undefined,error:'synthetic recognition failure'}});
  api.retry.mockResolvedValue({data:{...result,ocrStatus:'PENDING',fields:undefined}});
  render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="synthetic-session"/>);
  fireEvent.click(screen.getByTestId('customer-id-thumb'));await screen.findByText('synthetic recognition failure');
  expect(api.retry).not.toHaveBeenCalled();fireEvent.click(screen.getByTestId('intake-ocr-retry'));
  await waitFor(()=>expect(api.retry).toHaveBeenCalledExactlyOnceWith(7,{sessionId:'synthetic-session',expectedSha256:result.sha256}));
 });
 it('allows manual selection when clipboard permission fails',async()=>{
  api.copy.mockRejectedValue(new Error('denied'));
  render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="synthetic-session"/>);
  fireEvent.click(screen.getByTestId('customer-id-thumb'));const input=await screen.findByDisplayValue(result.fields.name);
  fireEvent.click(screen.getByTestId('intake-ocr-copy-name'));await screen.findByText('コピーできませんでした。文字欄を選択してコピーしてください。');
  expect(input).toHaveProperty('readOnly',true);expect(input).not.toHaveProperty('disabled',true);
 });
 it('does not call an OCR endpoint without a confirmed reception',async()=>{
  render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}}/>);fireEvent.click(screen.getByTestId('customer-id-thumb'));
  await screen.findByText('この伝票の受付を確認できないため、読み取り結果は表示できません。');
  expect(api.get).not.toHaveBeenCalled();expect(api.retry).not.toHaveBeenCalled();
 });

 it('polls a pending job until current fields arrive without creating another job',async()=>{
  api.get.mockResolvedValueOnce({data:{...result,ocrStatus:'PENDING',fields:undefined}}).mockResolvedValue({data:result});
  render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="synthetic-session"/>);
  fireEvent.click(screen.getByTestId('customer-id-thumb'));
  await screen.findByText('証明書を読み取り中です…');
  await screen.findByDisplayValue(result.fields.name,{}, {timeout:4000});
  expect(api.get).toHaveBeenCalledTimes(2);expect(api.retry).not.toHaveBeenCalled();
 });

 it('refreshes a pending result without forcing another paid recognition',async()=>{
  api.get.mockResolvedValueOnce({data:{...result,ocrStatus:'PENDING',fields:undefined}}).mockResolvedValue({data:result});
  render(<CustomerIdThumb thumb={{kind:'IMAGE',intakeId:7}} sessionId="synthetic-session"/>);
  fireEvent.click(screen.getByTestId('customer-id-thumb'));await screen.findByTestId('intake-ocr-refresh');
  fireEvent.click(screen.getByTestId('intake-ocr-refresh'));await screen.findByDisplayValue(result.fields.name);
  expect(api.get).toHaveBeenCalledTimes(2);expect(api.retry).not.toHaveBeenCalled();
 });

});
