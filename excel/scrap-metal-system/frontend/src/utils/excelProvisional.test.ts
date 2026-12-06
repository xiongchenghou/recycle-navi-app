import { describe, expect, it } from 'vitest';
import { excelProvisionalLabel } from './excelProvisional';

const t = (key: string, params?: Record<string, string | number>) =>
  key === 'history.detail.excelProvisional' ? `Excel 仮番：${params?.no}` : key === 'history.detail.excelProvisionalConflict' ? '要確認' : key;

describe('excelProvisionalLabel — 伝票詳細の「Excel 仮番」', () => {
  it('仮番の無い伝票には何も出さない', () => {
    expect(excelProvisionalLabel({}, t)).toBeNull();
    expect(excelProvisionalLabel({ excelProvisionalNo: null }, t)).toBeNull();
    expect(excelProvisionalLabel({ excelProvisionalNo: '  ' }, t)).toBeNull();
  });

  it('仮番を出す', () => {
    expect(excelProvisionalLabel({ excelProvisionalNo: '仮-K7Q2M9-001' }, t))
      .toEqual({ text: 'Excel 仮番：仮-K7Q2M9-001', conflict: null });
  });

  it('撞号（同じ仮番の伝票が他にも在る）なら要確認を添える', () => {
    expect(excelProvisionalLabel({ excelProvisionalNo: '仮-K7Q2M9-001', excelProvisionalConflict: true }, t))
      .toEqual({ text: 'Excel 仮番：仮-K7Q2M9-001', conflict: '要確認' });
  });
});
