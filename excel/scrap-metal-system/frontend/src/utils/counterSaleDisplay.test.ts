import { describe, expect, it } from 'vitest';
import { counterDetailsRevision, counterDisplayItems, parseCounterDisplay } from './counterTablet';
import { counterAutoCollect, counterPrintWouldStrandSignature } from './counterAutoCollect';
import { counterIdThumb, counterSignatureStranded, customerConfirmedDetailsRevision, resolveCounterStripFace } from './counterStrip';
import type { CounterSession } from '../api/counter';
import { emptySlipFormItem, type SlipTabState } from '../types';
import { useSlipTabStore } from '../stores/useSlipTabStore';
describe('販売表示契約は本人確認の契約と分離する', () => {
  it('SALEと税・原単価区分を白名単で読み、住所電話や未知モードを拾わない', () => {
    const display = parseCounterDisplay(JSON.stringify({ mode: 'SALE', subtotal: '¥44,500', tax:'¥4,450', taxRate: 10,
      address: '出してはいけない', phone:'秘密', total:'¥48,950', items:[{ productName:'合成品', unitPrice:'¥550', amount:'¥550', priceTaxMode:'INCL' }] }));
    expect(display).toMatchObject({ mode:'SALE', subtotal:'¥44,500', tax:'¥4,450', taxRate:10, items:[{unitPrice:'¥550', priceTaxMode:'INCL'}] });
    expect(display).not.toHaveProperty('address'); expect(display).not.toHaveProperty('phone');
    expect(parseCounterDisplay('{"mode":"UNKNOWN","tax":"¥1"}').mode).toBeUndefined();
    expect(parseCounterDisplay('{"total":"¥100"}').tax).toBeUndefined();
  });
  it('販売だけ原区分を付け、仕入の既存明細を変えない', () => {
    const row = {...emptySlipFormItem(), productName:'合成品', unitPrice:'550', netWeight:'1', amount:'550',priceTaxMode:'INCL' as const};
    expect(counterDisplayItems([row],true)[0]).toMatchObject({unitPrice:'¥550',priceTaxMode:'INCL'});
    expect(counterDisplayItems([row])[0]).not.toHaveProperty('priceTaxMode');
    expect(counterDisplayItems([{...row,unitPrice:'12.75'}],true)[0].unitPrice).toBe('¥12.75');
    // main9cda PdfService.fYenは小数単価を維持する。旧枝の整数化期待だけを同版PDF契約へ揃える。
    expect(counterDisplayItems([{...row,unitPrice:'12.75'}])[0].unitPrice).toBe('¥12.75');
  });
  it('販売は不正な旧署名時刻やCOMPLETEDが混ざっても自動収下・署名門を通さない', () => {
    const tab = {...useSlipTabStore.getState().tabs[0], id:'tab', slipType:'SALE'} as SlipTabState;
    const session:CounterSession = {id:'receipt',pcTabKey:'tab',mode:'SALE',status:'COMPLETED',signedAt:'synthetic'};
    expect(counterAutoCollect(session,tab)).toBe('NONE');
    expect(counterPrintWouldStrandSignature(session,'tab')).toBe(false);
    expect(counterSignatureStranded(session,88)).toBe(false);
    const purchase = {...session,mode:'PURCHASE' as const};
    expect(counterPrintWouldStrandSignature(purchase,'tab')).toBe(true);
    expect(counterSignatureStranded(purchase,88)).toBe(true);
  });
  it('原単価区分・税率・税が変わると明細の版も変わり、販売に確認済の印を作らない', () => {
    const row = {...emptySlipFormItem(), productName:'合成品', unitPrice:'550', netWeight:'1', amount:'550',priceTaxMode:'INCL' as const};
    const sale = {mode:'SALE' as const, taxRate:10, tax:'¥50',subtotal:'¥500'};
    const rev = counterDetailsRevision([row],550,'',undefined,sale);
    expect(counterDetailsRevision([{...row,priceTaxMode:'EXCL'}],550,'',undefined,sale)).not.toBe(rev);
    expect(counterDetailsRevision([row],550,'',undefined,{...sale,taxRate:8,tax:'¥41'})).not.toBe(rev);
    const session:CounterSession={id:'sale',mode:'SALE',status:'COMPLETED',detailsConfirmedAt:'synthetic',signedAt:'synthetic',intakeId:8,details:{rev,confirmedRev:rev,total:550,confirmedTotal:550}};
    expect(customerConfirmedDetailsRevision(session)).toBeNull();expect(counterIdThumb(session,'sale')).toBeNull();
    expect(customerConfirmedDetailsRevision({...session,mode:'PURCHASE'})).toBe(rev);
  });
  it('実際の販売出紙終了と自然期限切れを区別する',()=>{
    expect(resolveCounterStripFace({id:'sale',mode:'SALE',status:'EXPIRED',step:'DONE',cancelReason:'SALE_PRINTED'})?.titleKey).toBe('counterStrip.salePrinted');
    expect(resolveCounterStripFace({id:'sale',mode:'SALE',status:'EXPIRED',step:'DETAILS'})?.titleKey).toBe('counterStrip.expired');
  });
});
