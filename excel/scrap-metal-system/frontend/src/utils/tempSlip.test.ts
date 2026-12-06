import { describe, it, expect } from 'vitest';
import { emptySlipFormItem } from '../types';
import type { SlipFormItem } from '../types';
import {
  TEMP_SLIP_MAX_ITEMS, buildTempSlipBody, canContinueFromTemp, formatNetWeight, isTempSlipRow, numOrUndefined,
  referencePrices, tempItemsToFormItems, tempSlipBlocker, tempSlipFingerprint, tempSlipStatusKind,
} from './tempSlip';

function row(over: Partial<SlipFormItem> = {}): SlipFormItem {
  return { ...emptySlipFormItem(), productName: '鉄', grossWeight: '100', ...over };
}

function tab(over: Record<string, unknown> = {}) {
  return {
    slipType: 'PURCHASE' as const, plateNo: '', customerName: '', salePriceTaxMode: 'EXCL' as const,
    taxRate: undefined as number | undefined, items: [row()], ...over,
  };
}

describe('numOrUndefined: 空と 0 を区別する入口', () => {
  it('空・空白・非数は undefined、0 は 0', () => {
    expect(numOrUndefined('')).toBeUndefined();
    expect(numOrUndefined('  ')).toBeUndefined();
    expect(numOrUndefined(undefined)).toBeUndefined();
    expect(numOrUndefined('abc')).toBeUndefined();
    expect(numOrUndefined('0')).toBe(0);
    expect(numOrUndefined('0.0')).toBe(0);
    expect(numOrUndefined('-100')).toBe(-100);
    expect(numOrUndefined('12.5')).toBe(12.5);
  });
});

describe('isTempSlipRow: 品名があり総重が 0 より大きい行だけ（単価は要らない）', () => {
  it('品名と総重があれば単価が空でも載る', () => {
    expect(isTempSlipRow(row())).toBe(true);
    expect(isTempSlipRow(row({ unitPrice: '' }))).toBe(true);
  });
  it('品名なし・総重なし・総重 0・空白だけの品名は載らない', () => {
    expect(isTempSlipRow(row({ productName: '' }))).toBe(false);
    expect(isTempSlipRow(row({ productName: '   ' }))).toBe(false);
    expect(isTempSlipRow(row({ grossWeight: '' }))).toBe(false);
    expect(isTempSlipRow(row({ grossWeight: '0' }))).toBe(false);
  });
  it('金額だけの調整行（総重なし）は載らない', () => {
    expect(isTempSlipRow(row({ grossWeight: '', amount: '-500' }))).toBe(false);
  });
});

describe('tempSlipBlocker: 押せない理由', () => {
  it('行があれば null（客先・車号・単価が空でもよい）', () => {
    expect(tempSlipBlocker([row()])).toBeNull();
    expect(tempSlipBlocker([row(), row({ productName: '' })])).toBeNull();
  });
  it('行が 1 つも無ければ NO_ITEM', () => {
    expect(tempSlipBlocker([])).toBe('NO_ITEM');
    expect(tempSlipBlocker([emptySlipFormItem(), emptySlipFormItem()])).toBe('NO_ITEM');
    expect(tempSlipBlocker([row({ grossWeight: '' })])).toBe('NO_ITEM');
  });
  it(`${TEMP_SLIP_MAX_ITEMS} 行は通り、${TEMP_SLIP_MAX_ITEMS + 1} 行目で TOO_MANY`, () => {
    const n = (k: number) => Array.from({ length: k }, () => row());
    expect(tempSlipBlocker(n(TEMP_SLIP_MAX_ITEMS))).toBeNull();
    expect(tempSlipBlocker(n(TEMP_SLIP_MAX_ITEMS + 1))).toBe('TOO_MANY');
  });
  it('正味が 0 以下になる行（皮重＝総重・ダスト率 100%・重量引＝総重・皮重が総重超）は NO_NET', () => {
    expect(tempSlipBlocker([row({ emptyWeight: '100' })])).toBe('NO_NET');
    expect(tempSlipBlocker([row({ dustRate: '100' })])).toBe('NO_NET');
    expect(tempSlipBlocker([row({ weightDeduction: '100' })])).toBe('NO_NET');
    expect(tempSlipBlocker([row({ emptyWeight: '120' })])).toBe('NO_NET');
    // 正味が小さくても正ならよい
    expect(tempSlipBlocker([row({ emptyWeight: '99.9' })])).toBeNull();
  });
});

describe('buildTempSlipBody: 発行リクエストの本文', () => {
  it('品名・総重だけの本文。客先・車号は填めたときだけ・前後の空白は落とす', () => {
    const b = buildTempSlipBody(tab(), 'k1');
    expect(b).toEqual({ clientRequestId: 'k1', slipType: 'PURCHASE', items: [{ productName: '鉄', grossWeight: 100 }] });
    const c = buildTempSlipBody(tab({ customerName: ' 山田商会 ', plateNo: ' 1234 ' }), 'k1');
    expect(c.customerName).toBe('山田商会');
    expect(c.plateNo).toBe('1234');
  });

  it('🔴 単価が空なら項目ごと付けない／0 は 0 として付ける（空と 0 は別物）', () => {
    const blank = buildTempSlipBody(tab({ items: [row({ unitPrice: '' })] }), 'k');
    expect('unitPrice' in blank.items[0]).toBe(false);
    const zero = buildTempSlipBody(tab({ items: [row({ unitPrice: '0' })] }), 'k');
    expect(zero.items[0].unitPrice).toBe(0);
    const negative = buildTempSlipBody(tab({ items: [row({ unitPrice: '-100' })] }), 'k');
    expect(negative.items[0].unitPrice).toBe(-100);
  });

  it('皮重・ダスト率・重量引・単位は填めたときだけ付ける', () => {
    const b = buildTempSlipBody(tab({ items: [row({ emptyWeight: '10', dustRate: '5', weightDeduction: '1.5', unit: 'kg' })] }), 'k');
    expect(b.items[0]).toEqual({ productName: '鉄', grossWeight: 100, emptyWeight: 10, dustRate: 5, weightDeduction: 1.5, unit: 'kg' });
  });

  it('🔴 金額・正味・行ごとの税区分は本文に載せない（サーバーが計算する）', () => {
    const b = buildTempSlipBody(tab({
      slipType: 'SALE',
      items: [row({ unitPrice: '35', amount: '3500', netWeight: '100', priceTaxMode: 'INCL', dustDeduction: '5' })],
    }), 'k');
    const keys = Object.keys(b.items[0]);
    expect(keys).not.toContain('amount');
    expect(keys).not.toContain('netWeight');
    expect(keys).not.toContain('priceTaxMode');
    expect(keys).not.toContain('dustDeduction');
  });

  it('販売は整単の税区分と税率を付ける。仕入は付けない', () => {
    const sale = buildTempSlipBody(tab({ slipType: 'SALE', salePriceTaxMode: 'INCL', taxRate: 8 }), 'k');
    expect(sale.salePriceTaxMode).toBe('INCL');
    expect(sale.taxRate).toBe(8);
    const saleDefault = buildTempSlipBody(tab({ slipType: 'SALE' }), 'k');
    expect(saleDefault.salePriceTaxMode).toBe('EXCL');
    expect('taxRate' in saleDefault).toBe(false);
    const purchase = buildTempSlipBody(tab({ slipType: 'PURCHASE', salePriceTaxMode: 'INCL', taxRate: 8 }), 'k');
    expect('salePriceTaxMode' in purchase).toBe(false);
    expect('taxRate' in purchase).toBe(false);
  });

  it('載せる行だけを送る（品名や総重の無い行は落とす）・順序は保つ', () => {
    const b = buildTempSlipBody(tab({
      items: [row({ productName: '鉄' }), emptySlipFormItem(), row({ productName: '銅', grossWeight: '15.2' })],
    }), 'k');
    expect(b.items.map(i => i.productName)).toEqual(['鉄', '銅']);
    expect(b.items[1].grossWeight).toBe(15.2);
  });
});

describe('tempSlipFingerprint: 同じ内容は同じ指紋（鍵は含めない）', () => {
  it('鍵が違っても内容が同じなら同じ・内容が違えば違う', () => {
    const a = buildTempSlipBody(tab(), 'k1');
    const b = buildTempSlipBody(tab(), 'k2');
    expect(tempSlipFingerprint(a)).toBe(tempSlipFingerprint(b));
    expect(tempSlipFingerprint(a)).not.toBe(tempSlipFingerprint(buildTempSlipBody(tab({ items: [row({ grossWeight: '101' })] }), 'k1')));
  });
  it('🔴 単価の空と 0 は別の指紋', () => {
    const blank = buildTempSlipBody(tab({ items: [row({ unitPrice: '' })] }), 'k');
    const zero = buildTempSlipBody(tab({ items: [row({ unitPrice: '0' })] }), 'k');
    expect(tempSlipFingerprint(blank)).not.toBe(tempSlipFingerprint(zero));
  });
  it('整単の税区分・税率の違いも別の指紋', () => {
    const excl = buildTempSlipBody(tab({ slipType: 'SALE', salePriceTaxMode: 'EXCL' }), 'k');
    const incl = buildTempSlipBody(tab({ slipType: 'SALE', salePriceTaxMode: 'INCL' }), 'k');
    expect(tempSlipFingerprint(excl)).not.toBe(tempSlipFingerprint(incl));
  });
});

describe('記録一覧の判断', () => {
  it('状態バッジの区分と「続ける」を出す条件（未転記だけ）', () => {
    expect(tempSlipStatusKind('ISSUED')).toBe('pending');
    expect(tempSlipStatusKind('CONVERTED')).toBe('converted');
    expect(tempSlipStatusKind('VOID')).toBe('void');
    expect(canContinueFromTemp({ status: 'ISSUED' })).toBe(true);
    expect(canContinueFromTemp({ status: 'CONVERTED' })).toBe(false);
    expect(canContinueFromTemp({ status: 'VOID' })).toBe(false);
  });
  it('正味重量の表示: 小数 2 位まで・末尾の 0 は落とす・桁区切り', () => {
    expect(formatNetWeight(135.7)).toBe('135.7kg');
    expect(formatNetWeight(8)).toBe('8kg');
    expect(formatNetWeight(1234.5)).toBe('1,234.5kg');
    expect(formatNetWeight(0.1 + 0.2)).toBe('0.3kg');
  });
});

describe('正式開単へ続ける', () => {
  const items = [
    { productName: '鉄', grossWeight: 120.5, emptyWeight: 10, dustRate: 5, weightDeduction: 0, netWeight: 100, unitPrice: 35, amount: 3500, unit: 'kg' },
    { productName: '銅', grossWeight: 15.2, netWeight: 15.2, unitPrice: 0, amount: 0 },
    { productName: 'アルミ', grossWeight: 8, netWeight: 8 },
  ];

  it('🔴 単価は開単の欄へ入れない（空のまま）。品名・総重・皮重・ダスト率・単位は写す', () => {
    const rows = tempItemsToFormItems(items);
    expect(rows.map(r => r.productName)).toEqual(['鉄', '銅', 'アルミ']);
    expect(rows.every(r => r.unitPrice === '')).toBe(true);
    expect(rows.every(r => r.amount === '')).toBe(true);
    expect(rows[0].grossWeight).toBe('120.5');
    expect(rows[0].emptyWeight).toBe('10');
    expect(rows[0].dustRate).toBe('5');
    expect(rows[0].unit).toBe('kg');
    // 0 の控除は空欄にする（開単の入力欄に「0」を残さない）
    expect(rows[0].weightDeduction).toBe('');
  });

  it('「仮条の単価（参考）」: 単価 0 は 0・単価が空の行は null', () => {
    expect(referencePrices(items)).toEqual([
      { name: '鉄', price: 35 }, { name: '銅', price: 0 }, { name: 'アルミ', price: null },
    ]);
  });
});
