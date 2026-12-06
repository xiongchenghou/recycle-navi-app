import { describe, expect, it } from 'vitest';
import { counterDetailsRevision, counterDisplayItems, parseCounterDisplay } from './counterTablet';

const input = {
  productName: '検証用銅', unit: 'kg', grossWeight: '2200.5', emptyWeight: '1200',
  dustDeduction: '50', weightDeduction: '10.5', netWeight: '940', unitPrice: '249.5', amount: '234529',
};

describe('PC → display_json → iPad: PDF の明細を落とさない', () => {
  it('8 列の値を送受信し、保存金額は重量×単価で再計算しない', () => {
    const [row] = parseCounterDisplay(JSON.stringify({ items: counterDisplayItems([input]) })).items!;
    expect(row).toEqual({ productName: '検証用銅', grossWeight: '2,200.5kg', emptyWeight: '1,200.0kg',
      dustDeduction: '50.0kg', weightDeduction: '10.5kg', netWeight: '940.0kg',
      unitPrice: '¥249.5', amount: '¥234,529' });
    expect(row.amount).not.toBe('¥234,530'); // 940 × 249.5。保存された値を優先する。
  });
  it.each(['grossWeight', 'emptyWeight', 'dustDeduction', 'weightDeduction'] as const)(
    '%s だけ変わっても旧確認の印を無効にする', key => {
      expect(counterDetailsRevision([{ ...input, [key]: '1' }], 234529, ''))
        .not.toBe(counterDetailsRevision([input], 234529, ''));
    });
  it('ダスト率ではなく、実際に保存されたダスト引を表示する', () => {
    const [row] = counterDisplayItems([{ ...input, dustRate: '5' } as typeof input]);
    expect(row.dustDeduction).toBe('50.0kg');
  });
  it('正味だけの旧行に総重量を捏造せず、ゼロは PDF と同じ空欄', () => {
    const [row] = counterDisplayItems([{ productName: '旧行', netWeight: '3', unit: '本',
      grossWeight: '', emptyWeight: '0', dustDeduction: '0', weightDeduction: '', unitPrice: '0', amount: 0 }]);
    expect(row.grossWeight).toBeUndefined();
    expect(row.emptyWeight).toBeUndefined();
    expect(row.dustDeduction).toBeUndefined();
    expect(row.netWeight).toBe('3.0本');
    expect(row.unitPrice).toBeUndefined();
    expect(row.amount).toBeUndefined();
  });
  it('新しい重量列にも文字列の白名単を適用し、住所などを通さない', () => {
    const [row] = parseCounterDisplay(JSON.stringify({ items: [{ productName: '検証用',
      grossWeight: ' 1.0kg ', emptyWeight: { leaked: true }, dustDeduction: 4,
      weightDeduction: '2.0kg', address: '秘密', phone: '秘密' }] })).items!;
    expect(row.grossWeight).toBe('1.0kg');
    expect(row.weightDeduction).toBe('2.0kg');
    expect(row.emptyWeight).toBeUndefined();
    expect(row.dustDeduction).toBeUndefined();
    expect(row).not.toHaveProperty('address');
    expect(row).not.toHaveProperty('phone');
  });
  it('税率・税額・重量計・税抜小計を受け取り、未知の鍵は捨てる', () => {
    const summary = { slipType: 'SALE', taxRate: '8', taxAmount: '¥17', weightTotal: '940.0kg', subtotal: '¥1,234' };
    expect(parseCounterDisplay(JSON.stringify({ summary: { ...summary, address: '秘密' } })).summary).toEqual(summary);
    expect(parseCounterDisplay(JSON.stringify({ summary: { slipType: 'SALE', taxAmount: 17 } })).summary?.taxAmount).toBeUndefined();
  });
  it.each(['slipType', 'taxRate', 'taxAmount', 'weightTotal', 'subtotal'])(
    '合計・明細が同じでも %s の変更は旧確認を無効にする', key => {
      const summary = { slipType: 'SALE' as const, taxRate: '8', taxAmount: '¥17', weightTotal: '940.0kg', subtotal: '¥1,234' };
      expect(counterDetailsRevision([input], 1251, '', undefined, summary))
        .not.toBe(counterDetailsRevision([input], 1251, '', undefined, { ...summary, [key]: 'changed' }));
    });
  it('続き伝票の区切り・各枚の金額を変えた便は旧確認と同じ印にしない', () => {
    const slips = [{ seq: 1, itemCount: 1, total: '¥1' }, { seq: 2, itemCount: 1, total: '¥2' }];
    expect(counterDetailsRevision([input, input], 3, '', undefined, undefined, slips))
      .not.toBe(counterDetailsRevision([input, input], 3, '', undefined, undefined, slips.map(s => ({ ...s, total: '¥3' }))));
  });
});
