// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SlipItem } from '../types';
import { useLayoutStore } from '../stores/useLayoutStore';
import { SlipDetailItems, SlipDetailQuantitySummary } from './SlipDetailQuantities';

const item = (patch: Partial<SlipItem> = {}): SlipItem => ({ id: 1, lineNo: 1, productName: '銅線', grossWeight: 0, emptyWeight: 0, dustRate: 0, dustDeduction: 0, weightDeduction: 0, netWeight: 20, unitPrice: 500, amount: 10000, unit: 'kg', ...patch });
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

describe('selected-slip quantity and measurement presentation', () => {
  it('keeps mixed units independent in the summary despite a misleading stored total', () => {
    const { container } = render(<SlipDetailQuantitySummary slip={{ items: [item(), item({ id: 2, productName: 'タイヤ', unit: '本', netWeight: 3 })], totalNetWeight: 999 }} />);
    expect(container.textContent).toContain('20 kg'); expect(container.textContent).toContain('3 本');
    expect(container.textContent).not.toContain('999'); expect(container.textContent).not.toContain('23');
  });
  it('counts an empty unit as kg, never as an unknown class; still flags slips with no details', () => {
    const { rerender, container } = render(<SlipDetailQuantitySummary slip={{ items: [item({ unit: null })], totalNetWeight: 20 }} />);
    expect(container.textContent).not.toContain('単位未記録'); expect(container.textContent).toContain('20 kg');
    rerender(<SlipDetailQuantitySummary slip={{ items: [], totalNetWeight: 20 }} />);
    expect(screen.getByText('明細なし：1伝票')).toBeTruthy(); expect(container.textContent).not.toContain('20 kg');
  });
  it('preserves gross, tare, both quantity deductions, direct net and exact money in customer detail', () => {
    render(<SlipDetailItems fullMeasurements items={[item({ grossWeight: 30, emptyWeight: 2, dustRate: 25, dustDeduction: 3.5, weightDeduction: 4.5, netWeight: 19, amount: 9876 })]} />);
    const table = screen.getByRole('table');
    for (const label of ['総重量', '皮重', 'ダスト引', '重量引', '正味数量・単位']) expect(within(table).getByText(label)).toBeTruthy();
    for (const value of ['30 kg', '2 kg', '3.5 kg', '4.5 kg', '19 kg', '¥9,876']) expect(within(table).getByText(value)).toBeTruthy();
    expect(table.textContent).not.toContain('25%');
    const mobile = screen.getByRole('list'); expect(mobile.textContent).toContain('ダスト引3.5 kg'); expect(mobile.textContent).toContain('19 kg');
  });
  it('renders a monetary adjustment without adding kg to its zero measurements', () => {
    const { container } = render(<SlipDetailItems fullMeasurements items={[item({ productName: '運賃調整', netWeight: 0, unitPrice: 0, amount: -3200 })]} />);
    expect(container.textContent).toContain('¥-3,200'); expect(container.textContent).not.toContain('kg');
  });
  it('preserves tires, empty units (kg), long names and large amounts in compact ledger cards', () => {
    const name = 'タイヤ大（16インチ以上）長い品名の検証';
    render(<SlipDetailItems items={[item({ productName: name, unit: '本', netWeight: 7, amount: 999999999 }), item({ id: 2, productName: '単位なしの記録', unit: null, netWeight: 9 })]} />);
    const table = screen.getByRole('table'); expect(table.textContent).toContain('7 本'); expect(table.textContent).toContain('9 kg'); expect(table.textContent).not.toContain('正味(kg)');
    const cards = screen.getByRole('list'); expect(cards.textContent).toContain(name); expect(cards.textContent).toContain('¥999,999,999'); expect(cards.textContent).toContain('9 kg');
    expect(within(table).queryByText('総重量')).toBeNull();
  });
  it('makes an empty detail response visible', () => {
    render(<SlipDetailItems items={[]} />); expect(screen.getByText('明細がありません')).toBeTruthy();
  });
  it.each([
    ['zh-CN', '总量', '净数量与单位', '没有明细'],
    ['en-US', 'Gross quantity', 'Net quantity and unit', 'No line items'],
  ] as const)('%s translates headings while preserving product and unit snapshots', (locale, gross, net, empty) => {
    useLayoutStore.setState({ locale });
    const { rerender } = render(<SlipDetailItems fullMeasurements items={[item({ productName: '銅線', unit: '本', netWeight: 2 })]} />);
    expect(screen.getByRole('columnheader', { name: gross })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: net })).toBeTruthy();
    expect(screen.getAllByText('銅線').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2 本').length).toBeGreaterThan(0);
    rerender(<SlipDetailItems items={[]} />);
    expect(screen.getByText(empty)).toBeTruthy();
  });
});
