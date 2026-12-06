// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MobileSlipItemCard from './MobileSlipItemCard';
import { useLayoutStore } from '../stores/useLayoutStore';
import { emptySlipFormItem } from '../types';

const item = { ...emptySlipFormItem(), productName: 'タイヤ', grossWeight: '25', emptyWeight: '5',
  netWeight: '20', unitPrice: '-300', amount: '-6000', weightDeduction: '0' };
const callbacks = () => ({ onUpdate: vi.fn(), onClear: vi.fn(), onOpenProductSelector: vi.fn(), onProductNameInput: vi.fn(), guardEdit: () => true });
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

describe('count-unit labels on the real mobile item card', () => {
  it.each([
    ['ja-JP', '数量（本）', '単価（¥/本）', '皮重（本）', 'ダスト引（本）', '重量引（本）'],
    ['zh-CN', '数量（本）', '单价（¥/本）', '皮重（本）', '杂质扣除（本）', '扣重（本）'],
    ['en-US', 'Quantity（本）', 'Unit price (¥/本)', 'Tare (本)', 'Dust deduction (本)', 'Weight deduction (本)'],
  ] as const)('keeps quantity, price, tare and both deductions in the same unit in %s', (locale, gross, price, tare, dust, deduct) => {
    useLayoutStore.setState({ locale });
    const c = callbacks();
    const { container, rerender } = render(<MobileSlipItemCard item={item} index={6} active isLocked={false} detailOpen productUnit="本" {...c} />);
    expect((screen.getByRole('textbox', { name: gross }) as HTMLInputElement).value).toBe('25');
    expect((screen.getByRole('textbox', { name: price }) as HTMLInputElement).value).toBe('-300');
    expect((screen.getByRole('textbox', { name: tare }) as HTMLInputElement).value).toBe('5');
    expect(screen.getByRole('textbox', { name: dust }).title).toContain('本');
    expect(screen.getByRole('textbox', { name: deduct })).toBeTruthy();
    expect(container.textContent).toContain('20 本');
    expect(container.textContent).not.toContain('kg');
    expect(c.onUpdate).not.toHaveBeenCalled();

    rerender(<MobileSlipItemCard item={item} index={6} active isLocked={false} expanded={false} productUnit="本" {...c} />);
    expect(screen.getByRole('button').textContent).toContain(`${tare} 5`);
    expect(screen.getByRole('button').textContent).toContain('20 本');
    expect(screen.getByRole('button').textContent).not.toContain('kg');
  });

  it('keeps the existing kg labels when no product unit is available', () => {
    render(<MobileSlipItemCard item={item} index={0} active isLocked={false} detailOpen {...callbacks()} />);
    expect(screen.getByRole('textbox', { name: '総重量（kg）' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: '単価（¥/kg）' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: '重量引（kg）' })).toBeTruthy();
  });

  it.each(['OTHER_METAL', 'UNCLASSIFIED'] as const)(
    'keeps mobile detail entry free of material choices for %s', classification => {
      const c = callbacks();
      render(<MobileSlipItemCard item={{
        ...item, taxMaterialClassification: classification, taxMaterialClassificationSource: 'PRODUCT_DEFAULT',
      }} index={0} active isLocked={false} detailOpen {...c} />);
      expect(screen.queryByRole('combobox', { name: '税務上の材質区分' })).toBeNull();
      expect(screen.queryByPlaceholderText('実際の成分・用途などを入力')).toBeNull();
      expect(screen.getByRole('textbox', { name: '総重量（kg）' })).toBeTruthy();
      expect(screen.getByRole('textbox', { name: '重量引（kg）' })).toBeTruthy();
      expect(c.onUpdate).not.toHaveBeenCalled();
    },
  );

  it('retains full long-unit labels and the original controls and values', () => {
    const c = callbacks();
    render(<MobileSlipItemCard item={item} index={0} active isLocked={false} detailOpen productUnit="梱包ケース" {...c} />);
    expect((screen.getByRole('textbox', { name: '数量（梱包ケース）' }) as HTMLInputElement).value).toBe('25');
    expect((screen.getByRole('textbox', { name: '単価（¥/梱包ケース）' }) as HTMLInputElement).value).toBe('-300');
    expect(screen.getByRole('textbox', { name: 'ダスト引（梱包ケース）' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '選択' })).toBeTruthy();
    expect(c.onUpdate).not.toHaveBeenCalled();
  });
  it('販売の税込の単価が空なら前回税抜価の税込換算をヒントに出す。行ごとの抜/込の札は無い（整単化 2026-10-05）', () => {
    const c = callbacks();
    render(<MobileSlipItemCard item={{ ...item, unitPrice: '', priceTaxMode: 'INCL' }} index={0}
      active isLocked={false} isSaleSlip priceTaxEditable taxRate={10} salePriceRefs={new Map([['タイヤ', 500]])} {...c} />);
    expect(screen.getByText(/税込換算 ¥550.00/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /単価区分を/ })).toBeNull();
    expect(c.onUpdate).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox', { name: '単価（¥/kg）' }) as HTMLInputElement).value).toBe('');
  });
  it('税抜の伝票ではヒントを出さない', () => {
    render(<MobileSlipItemCard item={{ ...item, unitPrice: '', priceTaxMode: 'EXCL' }} index={0}
      active isLocked={false} isSaleSlip priceTaxEditable taxRate={10} salePriceRefs={new Map([['タイヤ', 500]])} {...callbacks()} />);
    expect(screen.queryByText(/税込換算/)).toBeNull();
  });

});
