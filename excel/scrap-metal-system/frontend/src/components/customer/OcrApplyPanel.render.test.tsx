// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
const api = vi.hoisted(() => ({getOcr: vi.fn(), applyOcr: vi.fn(), markOcrReviewed: vi.fn(), transcribeAsDeclared: vi.fn()}));
vi.mock('../../api/idDocuments', () => ({idDocumentApi: api}));
vi.mock('sonner', () => ({toast: {success: vi.fn(), warning: vi.fn(), error: vi.fn()}}));
import OcrApplyPanel from './OcrApplyPanel';
import { useLayoutStore } from '../../stores/useLayoutStore';
const fields = {name:'架空 太郎', address:'架空県テスト町1', birthDate:'1980-01-02', docNo:'000000000001'};
const result = {ocrStatus:'DONE', extractedAt:'2026-10-03T01:00:00', fields};
beforeEach(() => {
  vi.useFakeTimers();
  useLayoutStore.setState({locale:'zh-CN'});
  Object.values(api).forEach(fn => fn.mockReset());
  api.getOcr.mockResolvedValue({data:result});
  api.applyOcr.mockResolvedValue({data:undefined});
  api.markOcrReviewed.mockResolvedValue({data:undefined});
  api.transcribeAsDeclared.mockResolvedValue({data:undefined});
});
afterEach(() => {cleanup(); vi.useRealTimers(); vi.restoreAllMocks();});
async function mount(over: Record<string, unknown> = {}) {
  const onFinished=vi.fn(),onApplied=vi.fn();
  const props={customerId:1,side:'FRONT' as const,customerName:fields.name,current:fields,startedAt:Date.now(),onApplied,onFinished,...over};
  const view=render(<OcrApplyPanel {...props}/>);
  await act(async () => {await Promise.resolve();});
  return {...view,props,onFinished,onApplied};
}
async function click(element: HTMLElement) {await act(async () => {fireEvent.click(element);});}
async function poll(ms=2000) {await act(async () => {await vi.advanceTimersByTimeAsync(ms);});}
function boxes() {return screen.getAllByRole('checkbox') as HTMLInputElement[];}
describe('法人の司機の写し（Q-20261009-05 F9）', () => {
  it('読み取り・反映・確認はその司機の写しを名指しし、会社の主档への転記は出さない', async () => {
    await mount({contactId:42, customerName:'架空 次郎'});
    expect(api.getOcr).toHaveBeenCalledWith(1,'FRONT',42);
    expect(screen.queryByTestId('ocr-transcribe')).toBeNull();
    await click(boxes()[0]);
    await click(screen.getByRole('button',{name:'将所选项目存入证件存档'}));
    expect(api.applyOcr).toHaveBeenCalledWith(1,'FRONT',{name:fields.name},42);
  });
  it('「无需更新」も司機の写しだけに印を付ける', async () => {
    await mount({contactId:42});
    await click(screen.getByRole('button',{name:'已核对，无需更新'}));
    expect(api.markOcrReviewed).toHaveBeenCalledWith(1,'FRONT',false,42);
  });
  it('対照: 担当者なし（個人・会社そのもの）は転記を出す', async () => {
    await mount();
    expect(screen.getByTestId('ocr-transcribe')).toBeTruthy();
  });
});

describe('OCR review choices and explicit save effects', () => {
  it('keeps a selected conflict through repeated reads of the same OCR version', async () => {
    await mount({customerName:'架空 次郎'});
    await click(boxes()[0]);
    expect(boxes()[0].checked).toBe(true);
    await poll(6000);
    expect(boxes()[0].checked).toBe(true);
  });
  it('keeps a manually unchecked fill through repeated reads', async () => {
    await mount({current:{}});
    await click(boxes()[1]);
    expect(boxes()[1].checked).toBe(false);
    await poll();
    expect(boxes()[1].checked).toBe(false);
  });
  it('initializes choices when the OCR extraction version changes', async () => {
    await mount({customerName:'架空 次郎'});
    await click(boxes()[0]);
    api.getOcr.mockResolvedValue({data:{...result,extractedAt:'2026-10-03T01:01:00'}});
    await poll();
    expect(boxes()[0].checked).toBe(false);
  });
  it('initializes choices when the OCR contents change without a timestamp', async () => {
    api.getOcr.mockResolvedValue({data:{...result,extractedAt:undefined}});
    await mount({customerName:'架空 次郎'});
    await click(boxes()[0]);
    api.getOcr.mockResolvedValue({data:{...result,extractedAt:undefined,fields:{...fields,name:'架空 花子'}}});
    await poll();
    expect(boxes()[0].checked).toBe(false);
    expect(screen.getByText('架空 花子')).toBeTruthy();
  });
  it('does not dismiss a completed review when the pending wait limit expires', async () => {
    const {onFinished}=await mount({customerName:'架空 次郎'});
    await click(boxes()[0]);
    await poll(48000);
    expect(onFinished).not.toHaveBeenCalled();
    expect(boxes()[0].checked).toBe(true);
  });
  it('explains equal fields while keeping them disabled and makes review-only explicit', async () => {
    const {onFinished}=await mount();
    expect(boxes().every(box => box.disabled && !box.checked)).toBe(true);
    expect(screen.getAllByText('与现有记录一致，无需更新')).toHaveLength(4);
    expect((screen.getByRole('button',{name:'将所选项目存入证件存档'}) as HTMLButtonElement).disabled).toBe(true);
    await click(screen.getByRole('button',{name:'已核对，无需更新'}));
    expect(api.markOcrReviewed).toHaveBeenCalledWith(1,'FRONT',false,undefined);
    expect(api.applyOcr).not.toHaveBeenCalled();
    expect(api.transcribeAsDeclared).not.toHaveBeenCalled();
    expect(onFinished).toHaveBeenCalledWith('idDoc.ocr.reviewed');
  });
  it('archives only selected fields without writing customer information', async () => {
    await mount({customerName:'架空 次郎'});
    await click(boxes()[0]);
    await poll();
    await click(screen.getByRole('button',{name:'将所选项目存入证件存档'}));
    expect(api.applyOcr).toHaveBeenCalledWith(1,'FRONT',{name:fields.name},undefined);
    expect(api.transcribeAsDeclared).not.toHaveBeenCalled();
    expect(api.markOcrReviewed).not.toHaveBeenCalled();
  });
  it('only transcribes the selected declared fields after consent', async () => {
    const native=vi.spyOn(window,'confirm');
    await mount({customerName:'架空 次郎',current:{...fields,address:'架空県別町'}});
    await click(boxes()[0]); await click(boxes()[1]);
    await click(screen.getByRole('button',{name:'作为客户申告写入客户信息'}));
    expect(native).not.toHaveBeenCalled();
    expect(api.applyOcr).not.toHaveBeenCalled();
    await click(screen.getByRole('button',{name:'已取得同意，记录'}));
    expect(api.applyOcr).toHaveBeenCalledWith(1,'FRONT',{name:fields.name,address:fields.address});
    expect(api.transcribeAsDeclared).toHaveBeenCalledWith(1,{takeName:true,takeAddress:true,takeBirthDate:false});
  });
  it('does not write anything when customer consent is declined', async () => {
    await mount({customerName:'架空 次郎'});
    await click(boxes()[0]);
    await click(screen.getByRole('button',{name:'作为客户申告写入客户信息'}));
    await click(screen.getByRole('button',{name:'取消'}));
    expect(api.applyOcr).not.toHaveBeenCalled();
    expect(api.transcribeAsDeclared).not.toHaveBeenCalled();
  });
  it('retains choices and allows retry after an archive save fails', async () => {
    api.applyOcr.mockRejectedValueOnce(new Error('synthetic failure'));
    const {onFinished}=await mount({customerName:'架空 次郎'});
    await click(boxes()[0]);
    await click(screen.getByRole('button',{name:'将所选项目存入证件存档'}));
    await poll();
    expect(onFinished).not.toHaveBeenCalled();
    expect(boxes()[0].checked).toBe(true);
    await click(screen.getByRole('button',{name:'将所选项目存入证件存档'}));
    expect(api.applyOcr).toHaveBeenCalledTimes(2);
    expect(onFinished).toHaveBeenCalledWith('idDoc.ocr.applied');
  });
  it('cannot transcribe when only the document number is selected', async () => {
    await mount({current:{...fields,docNo:'000000000002'}});
    await click(boxes()[3]);
    expect((screen.getByRole('button',{name:'作为客户申告写入客户信息'}) as HTMLButtonElement).disabled).toBe(true);
    await click(screen.getByRole('button',{name:'将所选项目存入证件存档'}));
    expect(api.applyOcr).toHaveBeenCalledWith(1,'FRONT',{docNo:fields.docNo},undefined);
    expect(api.transcribeAsDeclared).not.toHaveBeenCalled();
  });
  it('does not mark invalid selected data as reviewed when there is nothing valid to save', async () => {
    api.getOcr.mockResolvedValue({data:{...result,fields:{...fields,birthDate:'1980-02-31'}}});
    const {onFinished}=await mount({current:{...fields,birthDate:null}});
    await click(screen.getByRole('button',{name:'将所选项目存入证件存档'}));
    expect(api.applyOcr).not.toHaveBeenCalled();
    expect(api.markOcrReviewed).not.toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
  });
  it('keeps the review open when recording no changes fails', async () => {
    api.markOcrReviewed.mockRejectedValueOnce(new Error('synthetic failure'));
    const {onFinished}=await mount();
    await click(screen.getByRole('button',{name:'已核对，无需更新'}));
    expect(onFinished).not.toHaveBeenCalled();
    expect((screen.getByRole('button',{name:'已核对，无需更新'}) as HTMLButtonElement).disabled).toBe(false);
  });
  it('ignores a late response for a previously selected customer', async () => {
    let resolveOld!: (value: unknown) => void;
    api.getOcr.mockReturnValueOnce(new Promise(resolve => {resolveOld=resolve;}));
    const {rerender,props}=await mount();
    rerender(<OcrApplyPanel {...props} customerId={2} customerName="架空 花子" startedAt={Date.now()+1} />);
    await act(async () => {await Promise.resolve();});
    expect(screen.getByText('架空 太郎')).toBeTruthy();
    await act(async () => {resolveOld({data:{...result,fields:{...fields,name:'旧客户の遅着'}}});});
    expect(screen.queryByText('旧客户の遅着')).toBeNull();
    expect(screen.getByText('架空 太郎')).toBeTruthy();
  });

  it('recompares a newly entered reference and does not retain an automatic fill selection for a conflict', async () => {
    const {rerender,props}=await mount({current:{...fields,address:null}});
    expect(boxes()[1].checked).toBe(true);
    rerender(<OcrApplyPanel {...props} current={{...fields,address:'手入力の新住所'}} />);
    expect(boxes()[1].checked).toBe(false);
    await poll();
    expect(screen.getByText('当前：手入力の新住所')).toBeTruthy();
    expect(boxes()[1].checked).toBe(false);
    expect(boxes()[1].disabled).toBe(false);
  });
  it('recompares a now matching reference and disables the field', async () => {
    const {rerender,props}=await mount({current:{...fields,address:null}});
    expect(boxes()[1].checked).toBe(true);
    rerender(<OcrApplyPanel {...props} current={fields} />);
    await poll();
    expect(boxes()[1].checked).toBe(false);
    expect(boxes()[1].disabled).toBe(true);
  });
  it('preserves an explicit choice while updating the displayed current reference', async () => {
    const {rerender,props}=await mount({customerName:'架空 次郎'});
    await click(boxes()[0]);
    rerender(<OcrApplyPanel {...props} customerName="手入力の新姓名" />);
    await poll();
    expect(screen.getByText('当前：手入力の新姓名')).toBeTruthy();
    expect(boxes()[0].checked).toBe(true);
  });
  it('preserves an explicit rejection when the current reference becomes conflicting', async () => {
    const {rerender,props}=await mount({current:{...fields,address:null}});
    await click(boxes()[1]);
    rerender(<OcrApplyPanel {...props} current={{...fields,address:'手入力の新住所'}} />);
    expect(boxes()[1].checked).toBe(false);
    await poll();
    expect(screen.getByText('当前：手入力の新住所')).toBeTruthy();
    expect(boxes()[1].checked).toBe(false);
  });
  it('clears old explicit choices for a new extraction version', async () => {
    await mount({current:{...fields,address:null}});
    await click(boxes()[1]);
    expect(boxes()[1].checked).toBe(false);
    api.getOcr.mockResolvedValue({data:{...result,extractedAt:'2026-10-03T01:02:00'}});
    await poll();
    expect(boxes()[1].checked).toBe(true);
  });

});

/** 大王 2026-10-08「全部一致なら弾窓を出さない・差異だけ・ボタンは 2 つ」（伝票画面の簡素な面） */
describe('simple mode (slip screen)', () => {
  it('🔴 all fields identical: nothing to choose, so no panel — the review is recorded automatically', async () => {
    const { onFinished } = await mount({ simple: true });
    expect(api.markOcrReviewed).toHaveBeenCalledWith(1, 'FRONT', true, undefined);
    expect(screen.queryByTestId('ocr-apply-panel')).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(onFinished).toHaveBeenCalledWith('idDoc.ocr.reviewedAuto');
    expect(api.applyOcr).not.toHaveBeenCalled();
  });

  it('the normal (non-simple) panel still shows even when everything matches (other entrances unchanged)', async () => {
    await mount();
    expect(screen.getByTestId('ocr-apply-panel')).toBeTruthy();
    expect(api.markOcrReviewed).not.toHaveBeenCalled();
  });

  it('🔴 if the automatic record fails, the operator still gets a button (the mark never vanishes silently)', async () => {
    api.markOcrReviewed.mockRejectedValueOnce(new Error('offline'));
    await mount({ simple: true });
    expect(screen.getByTestId('ocr-apply-panel')).toBeTruthy();
    await click(screen.getByTestId('ocr-simple-keep'));
    expect(api.markOcrReviewed).toHaveBeenCalledTimes(2);
  });

  it('🔴 with a difference: only the differing rows are shown, selected by default, and there are exactly two buttons', async () => {
    await mount({ simple: true, current: { ...fields, address: '別の古い住所' } });
    expect(boxes()).toHaveLength(1);
    expect(boxes()[0].checked).toBe(true);
    expect(screen.getByTestId('ocr-simple-apply').textContent).toBe('采用并继续');
    expect(screen.getByTestId('ocr-simple-keep').textContent).toBe('不更新，继续');
    expect(screen.queryByTestId('ocr-transcribe')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(api.markOcrReviewed).not.toHaveBeenCalled();
  });

  it('adopting sends only the differing item (the archive copy) and finishes', async () => {
    const { onFinished } = await mount({ simple: true, current: { ...fields, address: '別の古い住所' } });
    await click(screen.getByTestId('ocr-simple-apply'));
    expect(api.applyOcr).toHaveBeenCalledWith(1, 'FRONT', { address: fields.address }, undefined);
    expect(onFinished).toHaveBeenCalledWith('idDoc.ocr.applied');
  });

  it('"keep as is" records the review without sending anything', async () => {
    const { onFinished } = await mount({ simple: true, current: { ...fields, address: '別の古い住所' } });
    await click(screen.getByTestId('ocr-simple-keep'));
    expect(api.applyOcr).not.toHaveBeenCalled();
    expect(api.markOcrReviewed).toHaveBeenCalledWith(1, 'FRONT', false, undefined);
    expect(onFinished).toHaveBeenCalledWith('idDoc.ocr.reviewed');
  });
});
