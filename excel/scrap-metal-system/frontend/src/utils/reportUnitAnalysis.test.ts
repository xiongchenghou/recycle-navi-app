import { describe, expect, it } from 'vitest';
import { recordedKg, reportRangeError } from './reportUnitAnalysis';
const q = (quantities: { unit: string; quantity: number }[], unknownUnitRows = 0, missingDetailSlips = 0) => ({ quantities, unknownUnitRows, missingDetailSlips });
describe('copper known kg series', () => {
  it('uses only recorded kg while preserving a partial known subset', () => {
    expect(recordedKg(q([{ unit: 'kg', quantity: 100 }, { unit: '本', quantity: 20 }], 3))).toBe(100);
  });
  it.each([undefined, q([], 0, 1)])('does not invent zero kg when only missing-detail information is available', value => {
    expect(recordedKg(value)).toBeNull();
  });
  it('distinguishes confirmed non-kg activity (本) from kg', () => {
    expect(recordedKg(q([{ unit: '本', quantity: 2 }]))).toBe(0);
    expect(recordedKg(q([{ unit: 'KG', quantity: 4 }]))).toBe(0);
  });
  it('keeps explicit zero and negative kg adjustments as recorded', () => {
    expect(recordedKg(q([{ unit: 'kg', quantity: 0 }], 2))).toBe(0);
    expect(recordedKg(q([{ unit: 'kg', quantity: -10 }]))).toBe(-10);
  });
});
describe('report range input', () => {
  it.each([['2026-09-01','2026-09-30'], ['2024-02-29','2024-02-29']])('accepts complete valid dates %s..%s', (from, to) => {
    expect(reportRangeError(from, to)).toBeNull();
  });
  it.each([['','2026-09-30'],['2026-09-01',''],['2026-09-30','2026-09-01'],['2026-02-29','2026-03-01'],['2026-9-01','2026-09-30'],['2026-13-01','2026-13-02']])('rejects incomplete, invalid or reversed dates %s..%s', (from, to) => {
    expect(reportRangeError(from, to)).not.toBeNull();
  });
});

// 首页改版 P3（D 稿 DWEqpf2Bcgwf6Q75UatJiv「品目差額の下拉を分段按钮に」）
import { unitPickerKind, UNIT_SEGMENTED_MAX } from './reportUnitAnalysis';
describe('unitPickerKind — 比較する単位の控件', () => {
  it('単位が無ければ出さない', () => {
    expect(unitPickerKind(0)).toBe('none');
  });
  it('1〜5 個は分段（一押しで選べる）', () => {
    expect(UNIT_SEGMENTED_MAX).toBe(5);
    for (const n of [1, 2, 3, 4, 5]) expect(unitPickerKind(n)).toBe('segmented');
  });
  it('6 個以上だけ下拉に残す（分段が横にはみ出さない）', () => {
    expect(unitPickerKind(6)).toBe('menu');
    expect(unitPickerKind(12)).toBe('menu');
  });
});
