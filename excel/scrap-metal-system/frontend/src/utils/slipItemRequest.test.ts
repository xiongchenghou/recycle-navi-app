import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { toSlipItemRequest } from './slipItemRequest';

const row = (patch: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), productName: '鉄', grossWeight: '5620', emptyWeight: '2380', unitPrice: '30', ...patch });
const buy = { slipType: 'PURCHASE' as const, legacySaleInternalTax: false };

describe('toSlipItemRequest（保存する経路の共通の明細）', () => {
  it('大秤の出所を載せる（「保存して閉じる」で落ちていた・#1515 Codex 指摘）', () => {
    const req = toSlipItemRequest(row({ scaleMarks: { gross: { kind: 'scale', source: 'truck', seq: 3, value: 5620, takeId: 41 } }, scaleWas: { tare: 2400 } }), buy);
    expect(req).toMatchObject({ grossScaleSource: 'TRUCK', grossScaleValue: 5620, grossScaleTakeId: 41, tareScaleSource: 'TRUCK', tareScaleValue: 2400 });
  });
  it('出所の無い行も 6 列とも null を明示（更新で旧い出所を残さない）', () => {
    const req = toSlipItemRequest(row({}), buy);
    expect([req.grossScaleSource, req.grossScaleValue, req.grossScaleTakeId, req.tareScaleSource, req.tareScaleValue, req.tareScaleTakeId]).toEqual([null, null, null, null, null, null]);
  });
  it('itemId は渡したときだけ・空欄の率は 0・金額は通常行で送らない', () => {
    expect(toSlipItemRequest(row({}), buy, 7).itemId).toBe(7);
    const req = toSlipItemRequest(row({ dustRate: '' }), buy);
    expect('itemId' in req).toBe(false);
    expect(req.dustRate).toBe(0);
    expect('amount' in req).toBe(false);
  });
  it('販売は行の税別・買取と旧い内税の販売は EXCL', () => {
    expect(toSlipItemRequest(row({ priceTaxMode: 'INCL' }), { slipType: 'SALE', legacySaleInternalTax: false }).priceTaxMode).toBe('INCL');
    expect(toSlipItemRequest(row({ priceTaxMode: 'INCL' }), { slipType: 'SALE', legacySaleInternalTax: true }).priceTaxMode).toBe('EXCL');
    expect(toSlipItemRequest(row({ priceTaxMode: 'INCL' }), buy).priceTaxMode).toBe('EXCL');
  });
});
