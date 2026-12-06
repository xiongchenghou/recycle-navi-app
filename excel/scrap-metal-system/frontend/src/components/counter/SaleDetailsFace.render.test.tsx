// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SaleDetailsFace } from './SaleDetailsFace';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { CounterDisplay } from '../../utils/counterTablet';
afterEach(cleanup);
function show(display: CounterDisplay) { useLayoutStore.setState({ locale: 'ja-JP' }); return render(<SaleDetailsFace display={display} />); }
/** 操作できる物は灰色の「確定する」だけ（canConfirm を渡さない＝押させない）。入力・署名は無い（/evolve C1: 釦は隠さず灰色＋理由） */
function expectOnlyGreyConfirm(container: HTMLElement) {
  expect(container.querySelector('input, canvas')).toBeNull();
  const buttons = [...container.querySelectorAll('button')];
  expect(buttons.map(b => [b.getAttribute('data-testid'), b.disabled])).toEqual([['counter-sale-ok', true]]);
}
describe('販売iPadは送られた明細の読み取り専用', () => {
  it('空明細は入力待ちを示し、零円完了・確認・署名・印紙を出さない', () => {
    const { container } = show({ mode: 'SALE', name: '合成販売先', plateNo: '1234', total: '¥0' });
    expect(screen.getByTestId('counter-sale-waiting')).toBeTruthy();
    expect(screen.queryByTestId('counter-sale-totals')).toBeNull();
    expectOnlyGreyConfirm(container);
    expect(container.textContent).not.toContain('印紙');
  });
  it('🔴 計量票だけ: 総重量・空車重量・ダスト引・重量引・正味を出し、単価・金額・税・合計は出さない（大王 2026-10-28）', () => {
    const { container } = show({ mode: 'SALE', name: '本人名', company: { name: '合成会社' },
      plateNo: '1234', plateRegion: '湘南', plateClass: '400', plateKana: 'あ', taxRate: 10,
      subtotal: '¥44,500', tax: '¥4,450', total: '¥48,950', stampDuty: '¥200', items: [
        { productName: '合成鉄', grossWeight: '8,000 kg', emptyWeight: '7,000 kg', weightDeduction: '10 kg', netWeight: '990 kg', unitPrice: '¥44', amount: '¥44,000', priceTaxMode: 'EXCL' },
        { productName: '合成銅', grossWeight: '1 kg', netWeight: '1 kg', unitPrice: '¥550', amount: '¥550', priceTaxMode: 'INCL' },
      ] });
    expect(screen.getByText('合成会社')).toBeTruthy(); expect(screen.queryByText('本人名')).toBeNull();
    expect(screen.getByTestId('counter-sale-plate').textContent).toBe('湘南 400 あ 1234');
    const head = screen.getAllByRole('columnheader').map(h => h.textContent);
    expect(head).toEqual(['品名', '総重量', '空車重量', 'ダスト引', '重量引', '正味']);
    const row = screen.getAllByRole('row')[1].textContent ?? '';
    for (const w of ['8,000 kg', '7,000 kg', '10 kg', '990 kg']) expect(row).toContain(w);
    const text = container.textContent ?? '';
    for (const money of ['¥', '単価', '金額', '消費税', '合計', '抜', '込']) expect(text).not.toContain(money);
    expect(screen.queryByTestId('counter-sale-totals')).toBeNull();
    expect(screen.queryByTestId('counter-sale-tax-note')).toBeNull();
    expectOnlyGreyConfirm(container); expect(text).not.toContain('印紙');
  });
  it('長い品名や多行は内部スクロール', () => {
    show({ mode: 'SALE', items: Array.from({length: 12}, (_,i) => ({ productName: `長い合成品名${i}`, netWeight: '1 kg', amount: '¥1' })), total: '¥12' });
    expect(screen.getByTestId('counter-sale-table').className).toContain('overflow-auto');
    expect(screen.getAllByRole('row')).toHaveLength(13);
  });
});
