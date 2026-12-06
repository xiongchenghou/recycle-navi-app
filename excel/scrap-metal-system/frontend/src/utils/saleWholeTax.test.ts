import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type PriceTaxMode } from '../types';
import { saleTaxHeader, wholeSaleTaxModeOf, wholeSaleTaxState, withWholeSaleTaxMode } from './saleWholeTax';

const row = (name: string, mode?: PriceTaxMode) => ({ ...emptySlipFormItem(), productName: name, unitPrice: '40', priceTaxMode: mode });
const blank = (mode?: PriceTaxMode) => ({ ...emptySlipFormItem(), priceTaxMode: mode });

describe('販売の整単税別（2026-10-05）', () => {
  it('中身のある行が全部同じならその値。空行の値は見ない', () => {
    expect(wholeSaleTaxState([row('鉄', 'INCL'), row('銅', 'INCL'), blank('EXCL')])).toBe('INCL');
    expect(wholeSaleTaxState([row('鉄', 'EXCL'), blank('INCL')])).toBe('EXCL');
  });
  it('中身のある行に税抜と税込が両方あれば MIXED（旧画面の行ごと抜/込で作られた伝票）', () => {
    expect(wholeSaleTaxState([row('鉄', 'EXCL'), row('銅', 'INCL')])).toBe('MIXED');
  });
  it('未指定の行は税抜として読む。中身が 1 行も無ければ既定値', () => {
    expect(wholeSaleTaxState([row('鉄')])).toBe('EXCL');
    expect(wholeSaleTaxState([blank(), blank()], 'INCL')).toBe('INCL');
  });
  it('読み込み時のタブの値: 整単ならその値、混在なら既定（勝手にどちらかへ寄せない）', () => {
    expect(wholeSaleTaxModeOf([row('鉄', 'INCL')])).toBe('INCL');
    expect(wholeSaleTaxModeOf([row('鉄', 'EXCL'), row('銅', 'INCL')])).toBe('EXCL');
  });
  it('保存の頭字段: 販売で混在していなければ送る。混在・仕入・旧内税は送らない', () => {
    const sale = { slipType: 'SALE', salePriceTaxMode: 'INCL' as const, items: [row('鉄', 'INCL'), blank('INCL')] };
    expect(saleTaxHeader(sale)).toBe('INCL');
    expect(saleTaxHeader({ ...sale, items: [row('鉄', 'EXCL'), row('銅', 'INCL')] })).toBeUndefined();
    expect(saleTaxHeader({ ...sale, slipType: 'PURCHASE' })).toBeUndefined();
    expect(saleTaxHeader({ ...sale, legacySaleInternalTax: true })).toBeUndefined();
    expect(saleTaxHeader({ ...sale, items: [blank(), blank()] })).toBe('INCL');
  });

  /*
   * 独立検証（2026-10-06・1.2）で、この関数の「空行を整単に合わせる」を外しても全試験が緑のままだった。
   * 保存結果は別の層が補うので画面の金額は崩れないが、空行の値が EXCL のまま残ると
   * 税込の伝票で新しく打った行だけ税抜になる「新しい混在」の芽になる。ここで直接固定する。
   */
  describe('withWholeSaleTaxMode: 読み込み後の空行は整単の値に合わせる', () => {
    it('税込の伝票では、空行（既定の EXCL で来ても）が INCL になる。中身のある行は触らない', () => {
      const tab = { salePriceTaxMode: 'EXCL' as PriceTaxMode, items: [row('鉄', 'INCL'), row('銅', 'INCL'), blank('EXCL'), blank(undefined)] };
      const next = withWholeSaleTaxMode(tab);
      expect(next.salePriceTaxMode).toBe('INCL');
      expect(next.items.map(i => i.priceTaxMode)).toEqual(['INCL', 'INCL', 'INCL', 'INCL']);
      expect(next.items[0]).toBe(tab.items[0]);
    });
    it('税抜の伝票では、税込で来た空行も EXCL に戻る', () => {
      const next = withWholeSaleTaxMode({ salePriceTaxMode: 'INCL' as PriceTaxMode, items: [row('鉄', 'EXCL'), blank('INCL')] });
      expect(next.salePriceTaxMode).toBe('EXCL');
      expect(next.items.map(i => i.priceTaxMode)).toEqual(['EXCL', 'EXCL']);
    });
    it('混在（旧伝票）は中身のある行の値を書き換えず、空行はタブの既定に合わせる', () => {
      const tab = { salePriceTaxMode: 'EXCL' as PriceTaxMode, items: [row('鉄', 'EXCL'), row('銅', 'INCL'), blank('INCL')] };
      const next = withWholeSaleTaxMode(tab);
      expect(next.items.map(i => i.priceTaxMode)).toEqual(['EXCL', 'INCL', 'EXCL']);
    });
    it('中身が 1 行も無ければタブの既定がそのまま整単の値になる', () => {
      const next = withWholeSaleTaxMode({ salePriceTaxMode: 'INCL' as PriceTaxMode, items: [blank('EXCL'), blank('EXCL')] });
      expect(next.salePriceTaxMode).toBe('INCL');
      expect(next.items.map(i => i.priceTaxMode)).toEqual(['INCL', 'INCL']);
    });
  });
});
