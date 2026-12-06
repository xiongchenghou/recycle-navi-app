import { describe, expect, it } from 'vitest';
import { emptySlipFormItem } from '../types';
import { calculateLine } from './calculation';
import { loadSeen, mergeFieldReadings, readingValuesOf, sameValue, saveSeen } from './fieldOrderTabs';

const value = (over = {}) => ({ productId: '7', productName: '鉄くず', gross: '85.2', tare: '5.2', dustRate: '5', deduction: '3.2', ...over });
const initial = () => [emptySlipFormItem()];
const master = () => '99';

describe('FIELD five original values in PC order tabs', () => {
  it('imports the recorded tare/rate, independent deduction and PC net, without current master or prices', () => {
    const row = mergeFieldReadings(initial(), [{ readingId: 'r1', ...value() }], master).items[0];
    expect(row).toMatchObject({ grossWeight: '85.2', emptyWeight: '5.2', dustRate: '5', weightDeduction: '3.2', unitPrice: '', amount: '' });
    expect(row).toMatchObject({ dustDeduction: '4', netWeight: '72.8' });
    expect(calculateLine(Number(row.grossWeight), Number(row.emptyWeight), Number(row.dustRate), Number(row.weightDeduction), 0).netWeight).toBe(72.8);
  });
  it('updates untouched fields, while preserving PC changes to tare/rate and financial fields', () => {
    const prev = value();
    const rows = mergeFieldReadings(initial(), [{ readingId: 'r1', ...prev }], master).items;
    rows[0] = { ...rows[0], emptyWeight: '8', dustRate: '9', unitPrice: '100', amount: '500' };
    const result = mergeFieldReadings(rows, [{ readingId: 'r1', ...value({ gross: '100', tare: '6', dustRate: '7', deduction: '4' }), prev }], master);
    expect(result.items[0]).toMatchObject({ grossWeight: '100', emptyWeight: '8', dustRate: '9', weightDeduction: '4', unitPrice: '100', amount: '7970' });   // 手で直した単価は残り、金額は新しい正味に追随する（PC の自動計算と同じ・5円取整）
    expect(result.conflicts).toBe(1);
    expect(result.items[0]).toMatchObject({ dustDeduction: '8.28', netWeight: '79.72' });
  });
  it('product changes cannot overwrite the captured rate from FIELD with the latest master rate', () => {
    const prev = value();
    const rows = mergeFieldReadings(initial(), [{ readingId: 'r1', ...prev }], master).items;
    const result = mergeFieldReadings(rows, [{ readingId: 'r1', ...value({ productId: '8', productName: '銅', tare: '1', dustRate: '2' }), prev }], master);
    expect(result.items[0]).toMatchObject({ productName: '銅', emptyWeight: '1', dustRate: '2' });
    expect(result.conflicts).toBe(0);
  });
  it('old source records import zero tare/rate without inventing a current master default', () => {
    const row = mergeFieldReadings(initial(), [{ readingId: 'r1', productId: '7', productName: '鉄くず', gross: '12', deduction: '2' }], master).items[0];
    expect(row).toMatchObject({ emptyWeight: '0', dustRate: '0', grossWeight: '12', weightDeduction: '2' });
  });
  it('reading snapshots and the seen store preserve captured originals through refresh', () => {
    const snapshot = { readingSources: [{ readingId: 'r1', sourceStatus: 'AUTHORITATIVE', recordedSource: { productId: '7', grossDecimal: '85.20', tareDecimal: '5.20', dustRateDecimal: '5.0000', deductionDecimal: '3.20', measurementVersion: 2 } }] } as never;
    const current = readingValuesOf(snapshot, () => '鉄くず').get('r1')!;
    expect(current).toEqual(value());
    let saved = '';
    saveSeen({ w1: { epoch: 1, seq: 3, readings: { r1: current }, at: 123 } }, { setItem: (_k, v) => { saved = v; } });
    const restored = loadSeen({ getItem: () => saved }).w1.readings.r1;
    expect(restored).toEqual(current);
    expect(sameValue(restored, value({ tare: '6' }))).toBe(false);
    expect(sameValue(restored, value({ dustRate: '6' }))).toBe(false);
  });
  it('does not overwrite a partly entered empty row containing an operator-selected rate', () => {
    const rows = [{ ...emptySlipFormItem(), dustRate: '6' }];
    const result = mergeFieldReadings(rows, [{ readingId: 'r1', ...value() }], master);
    expect(result.items).toHaveLength(2);
    expect(result.items[0].dustRate).toBe('6');
  });
});
