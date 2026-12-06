// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { DetailsFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);
const noop = () => {};
const row = { productName: '検証用銅', grossWeight: '2,200.5kg', emptyWeight: '1,200.0kg',
  dustDeduction: '50.0kg', weightDeduction: '10.5kg', netWeight: '940.0kg',
  unitPrice: '¥249.5', amount: '¥234,529' };

describe('PDF の全明細を表示する', () => {
  it('🔴 PDF に値のある項目は名前も数字も全部出す（5 列へ移しただけ・裁定 90／232〔仮番〕⑥）', () => {
    render(<DetailsFace items={[row]} total="¥234,529" onConfirm={noop} onBack={noop} />);
    const table = within(screen.getByTestId('counter-details-table'));
    expect(table.getAllByRole('columnheader').map(h => h.textContent))
      // 明細の見た目改善 C（大王 11-24）: 全行が同じ単位なら表頭に小さく添える
      .toEqual(['No.', '品名・重量の内訳', '正味 kg', '単価 円/kg・税込', '金額 税込']);
    expect(table.getAllByRole('cell').map(c => c.textContent)).toEqual([
      '1', '検証用銅総重量 2,200.5\u2009−\u2009空車重量 1,200.0\u2009−\u2009ダスト引 50.0\u2009−\u2009重量引 10.5 kg', '940.0kg', '¥249.5', '¥234,529',
    ]);
  });
  it.each([7, 12])('%i 行でも行を減らさず、紙の順を保つ', count => {
    const items = Array.from({ length: count }, (_, i) => ({ ...row, productName: `検証品${i + 1}` }));
    render(<DetailsFace items={items} total="¥234,529" onConfirm={noop} onBack={noop} />);
    const table = within(screen.getByTestId('counter-details-table'));
    expect(table.getAllByRole('row')).toHaveLength(count + 1);
    expect(table.getAllByRole('cell')).toHaveLength(count * 5);
    expect(table.getAllByTestId('counter-details-item-name').map(n => n.textContent))
      .toEqual(items.map(i => i.productName));
    // No. は 1 から通し番号
    expect(table.getAllByTestId('counter-details-row-no').map(n => n.textContent))
      .toEqual(items.map((_, i) => String(i + 1)));
    expect(table.getAllByTestId('counter-details-breakdown')).toHaveLength(count);
  });
  it('🔴 品名は切らない: 省略の class を付けず、訳名の便も日本語の原名を消さない（裁定 232〔仮番〕⑧）', () => {
    const name = '検証用の長い長い長い長い長い長い長い長い品名';
    render(<DetailsFace items={[{ ...row, productName: name }]} total="¥1" onConfirm={noop} onBack={noop} />);
    const cell = screen.getByTestId('counter-details-item-name');
    expect(cell.textContent).toBe(name);
    expect(cell.className).not.toMatch(/truncate|line-clamp/);
    expect(cell.closest('td')!.className).toContain('break-words');
  });
  it.each(['SALE', 'PURCHASE'] as const)('%s の単価・金額・税・合計の表示区分を PDF に合わせる', slipType => {
    render(<DetailsFace items={[row]} total="¥1,251" summary={{ slipType, taxRate: '8',
      taxAmount: '¥17', weightTotal: '940.0kg', subtotal: slipType === 'SALE' ? '¥1,234' : undefined }}
      onConfirm={noop} onBack={noop} />);
    // 税込／税抜は単価・金額の見出しに書く（裁定 232〔仮番〕①）。区分そのものは消さない
    expect(screen.getByTestId('counter-details-tax-note').textContent).toBe(slipType === 'SALE' ? '金額 税抜' : '金額 税込');
    expect(screen.getByRole('columnheader', { name: slipType === 'SALE' ? '単価 円/kg・税抜' : '単価 円/kg・税込' })).toBeTruthy();
    const footer = within(screen.getByTestId('counter-details-summary'));
    expect(footer.getByText('重量計')).toBeTruthy();
    expect(footer.getByText('940.0kg')).toBeTruthy();
    expect(footer.getByText(slipType === 'SALE' ? '消費税8%' : '内消費税8%')).toBeTruthy();
    expect(footer.getByText('¥17')).toBeTruthy(); // 1251 から税を取り直さない。
    expect(screen.getByText(slipType === 'SALE' ? '税込合計' : '税込額計')).toBeTruthy();
    if (slipType === 'SALE') expect(footer.getByText('¥1,234')).toBeTruthy();
    else expect(footer.queryByText('税抜合計')).toBeNull();
  });
  it('印紙代のある便も紙の「税込額計」を大きく出し、実際のお支払額は小字（裁定 152〔仮番〕）', () => {
    render(<DetailsFace items={[row]} total="¥63,950" summary={{ slipType: 'PURCHASE', taxRate: '10', taxAmount: '¥5,814' }}
      stampLine={{ stampDuty: '¥200', actualPayment: '¥63,750' }} awaitingPc onConfirm={noop} onBack={noop} />);
    expect(screen.getByTestId('counter-details-pay-label').textContent).toBe('税込額計');
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥63,950');
    expect(screen.getByTestId('counter-details-actual-payment').textContent).toBe('¥63,750');
    expect(screen.getByTestId('counter-details-confirmed').textContent).toContain('ご協力ありがとうございました');
  });
});
