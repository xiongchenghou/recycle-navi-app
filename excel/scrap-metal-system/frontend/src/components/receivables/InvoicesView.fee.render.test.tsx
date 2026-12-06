// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import InvoicesView from './InvoicesView';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { Invoice, InvoiceShipment } from '../../types';

/**
 * 請求書の内訳（出荷 1 件）の「入金」「手数料」の 2 行（#1648・裁定 275）を画面で。
 * 分ける計算（splitInvoicePaid）には試験があったが、画面がその結果を使っているか・0 の行を出さないかは
 * 誰も見ておらず、締まった額をそのまま「入金」に出しても通っていた（変異検査 2026-11-18）。
 * 「入金」が通帳より多く見えると、事務員が通帳と合わずに探し回る。
 */
const invoice: Invoice = {
  id: 9, invoiceNo: 'INV-202610-0009', customerId: 1, customerName: '請求テスト買主', status: 'PAID', notes: '',
  createdAt: '2026-11-01T10:00:00', updatedAt: '2026-11-01T10:00:00', totalAmount: 150500, paidAmount: 150500, shipmentCount: 4,
};
const ship = (id: number, paidAmount: number, feeAmount?: number): InvoiceShipment => ({
  id, shipmentNo: `S-${id}`, shipmentDate: '2026-10-20', status: 'paid', totalInclTax: paidAmount, paidAmount, feeAmount, slipId: null,
});
const rows: InvoiceShipment[] = [
  ship(1, 110000, 660),   // 手数料で締めた: 入金 109,340 ＋ 手数料 660
  ship(2, 40000, 0),      // 手数料なし: 入金だけ
  ship(3, 500, 500),      // 全額を手数料で締めた: 手数料だけ
  ship(4, 0, 0),          // 未入金: どちらも出さない
];

vi.mock('../../api/invoices', () => ({
  invoiceApi: {
    listIssued: vi.fn(async () => ({ data: [invoice] })),
    shipments: vi.fn(async () => ({ data: rows })),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function linesOf(cell: HTMLElement): string[] {
  return Array.from(cell.querySelectorAll('span.block')).map(s => (s.textContent ?? '').replace(/\s+/g, ' ').trim());
}

describe('InvoicesView: 内訳の入金と手数料', () => {
  it('入金は締まった額から手数料を引いた額・手数料は別の行・0 の行は出さない', async () => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    render(<InvoicesView />);
    fireEvent.click(await screen.findByRole('button', { name: /INV-202610-0009/ }));
    await waitFor(() => expect(screen.getAllByTestId('invoice-shipment-paid')).toHaveLength(4));
    const cells = screen.getAllByTestId('invoice-shipment-paid');
    expect(linesOf(cells[0])).toEqual(['入金 ¥109,340', '手数料 ¥660']);
    expect(linesOf(cells[1])).toEqual(['入金 ¥40,000']);
    expect(linesOf(cells[2])).toEqual(['手数料 ¥500']);
    expect(linesOf(cells[3])).toEqual([]);
  });
});
