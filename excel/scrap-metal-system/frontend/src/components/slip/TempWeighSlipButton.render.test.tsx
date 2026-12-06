// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { emptySlipFormItem } from '../../types';
import type { SlipFormItem, SlipTabState } from '../../types';

const issue = vi.fn();
const print = vi.fn();
const printPdfBlob = vi.fn(async () => {});
const toastError = vi.fn();
vi.mock('../../api/tempSlips', () => ({
  tempSlipApi: { issue: (...a: unknown[]) => issue(...a), print: (...a: unknown[]) => print(...a) },
}));
vi.mock('../../utils/printPdf', () => ({ printPdfBlob: (...a: unknown[]) => printPdfBlob(...(a as [])) }));
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));

import TempWeighSlipButton from './TempWeighSlipButton';

function item(over: Partial<SlipFormItem> = {}): SlipFormItem {
  return { ...emptySlipFormItem(), ...over };
}

function tab(items: SlipFormItem[], over: Record<string, unknown> = {}): SlipTabState {
  return {
    slipType: 'PURCHASE', plateNo: '', customerName: '', salePriceTaxMode: 'EXCL', taxRate: undefined, items, ...over,
  } as unknown as SlipTabState;
}

const iron = () => item({ productName: '鉄', grossWeight: '120.5', unitPrice: '35' });

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  issue.mockReset(); print.mockReset(); printPdfBlob.mockClear(); toastError.mockClear();
  issue.mockResolvedValue({ data: { id: 7, tempNo: 42, tempNoLabel: '仮No. 0042', replay: false } });
  print.mockResolvedValue({ data: new Blob(['%PDF']) });
});
afterEach(cleanup);

const btn = () => screen.getByTestId('btn-temp-weigh-slip') as HTMLButtonElement;

describe('仮一時印刷の釦: 押せる条件', () => {
  it('品目が 1 行も無ければ押せない。理由が title に出る', () => {
    render(<TempWeighSlipButton tab={tab([emptySlipFormItem(), emptySlipFormItem()])} />);
    expect(btn().disabled).toBe(true);
    expect(btn().title).toContain('品目');
  });

  it('品名と総重がある行が 1 つあれば、客先・車号・単価が空でも押せる', () => {
    render(<TempWeighSlipButton tab={tab([item({ productName: '鉄', grossWeight: '5' })])} />);
    expect(btn().disabled).toBe(false);
    expect(btn().textContent).toContain('仮一時印刷');
  });

  it('正味が 0 以下になる行・行数超過は押せない（理由が違う）', () => {
    const { rerender } = render(<TempWeighSlipButton tab={tab([item({ productName: '鉄', grossWeight: '10', emptyWeight: '10' })])} />);
    expect(btn().disabled).toBe(true);
    expect(btn().title).toContain('正味');
    rerender(<TempWeighSlipButton tab={tab(Array.from({ length: 11 }, () => iron()))} />);
    expect(btn().disabled).toBe(true);
    expect(btn().title).toContain('10');
  });
});

describe('仮一時印刷の釦: 押したあと', () => {
  it('発行 → 印刷 → 「印刷しました（仮No. 0042）」。本文に金額・正味・行ごとの税区分は載らず、単価は空/0 を区別して送る', async () => {
    render(<TempWeighSlipButton tab={tab([
      iron(), item({ productName: '銅', grossWeight: '15.2', unitPrice: '0' }), item({ productName: 'アルミ', grossWeight: '8' }),
    ], { customerName: '山田商会', plateNo: '1234' })} />);
    fireEvent.click(btn());
    await waitFor(() => expect(screen.getByTestId('temp-weigh-slip-issued')).toBeTruthy());
    expect(screen.getByTestId('temp-weigh-slip-issued').textContent).toContain('印刷しました（仮No. 0042）');
    const body = issue.mock.calls[0][0] as { items: Array<Record<string, unknown>>; customerName: string; plateNo: string };
    expect(body.customerName).toBe('山田商会');
    expect(body.plateNo).toBe('1234');
    expect(body.items[0]).toEqual({ productName: '鉄', grossWeight: 120.5, unitPrice: 35 });
    expect(body.items[1].unitPrice).toBe(0);
    expect('unitPrice' in body.items[2]).toBe(false);
    for (const row of body.items) {
      expect(Object.keys(row)).not.toContain('amount');
      expect(Object.keys(row)).not.toContain('netWeight');
    }
    expect(print).toHaveBeenCalledWith(7);
    expect(printPdfBlob).toHaveBeenCalledTimes(1);
    expect((printPdfBlob.mock.calls[0] as unknown[])[1]).toBe('一時計量票_0042');
  });

  it('🔴 同じ内容を押し直したら同じ鍵（サーバーが元の番号を返す）。内容を変えたら別の鍵', async () => {
    const t1 = tab([iron()]);
    const { rerender } = render(<TempWeighSlipButton tab={t1} />);
    fireEvent.click(btn());
    await waitFor(() => expect(printPdfBlob).toHaveBeenCalledTimes(1));
    fireEvent.click(btn());
    await waitFor(() => expect(printPdfBlob).toHaveBeenCalledTimes(2));
    const k1 = (issue.mock.calls[0][0] as { clientRequestId: string }).clientRequestId;
    const k2 = (issue.mock.calls[1][0] as { clientRequestId: string }).clientRequestId;
    expect(k2).toBe(k1);
    rerender(<TempWeighSlipButton tab={tab([item({ productName: '鉄', grossWeight: '120.6', unitPrice: '35' })])} />);
    fireEvent.click(btn());
    await waitFor(() => expect(printPdfBlob).toHaveBeenCalledTimes(3));
    expect((issue.mock.calls[2][0] as { clientRequestId: string }).clientRequestId).not.toBe(k1);
  });

  it('🔴 印刷中の二重押しは 1 回だけ発行する', async () => {
    let release: () => void = () => {};
    issue.mockImplementation(() => new Promise(resolve => {
      release = () => resolve({ data: { id: 7, tempNo: 42, tempNoLabel: '仮No. 0042', replay: false } });
    }));
    render(<TempWeighSlipButton tab={tab([iron()])} />);
    fireEvent.click(btn());
    fireEvent.click(btn());
    fireEvent.click(btn());
    expect(issue).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
    await waitFor(() => expect(printPdfBlob).toHaveBeenCalledTimes(1));
  });

  it('内容を変えると「印刷しました」は消える（その紙は今の内容ではない）', async () => {
    const { rerender } = render(<TempWeighSlipButton tab={tab([iron()])} />);
    fireEvent.click(btn());
    await waitFor(() => expect(screen.queryByTestId('temp-weigh-slip-issued')).toBeTruthy());
    rerender(<TempWeighSlipButton tab={tab([item({ productName: '鉄', grossWeight: '999', unitPrice: '35' })])} />);
    expect(screen.queryByTestId('temp-weigh-slip-issued')).toBeNull();
  });

  it('発行に失敗したら「印刷しました」を出さず、エラーを言う。印刷は始めない', async () => {
    issue.mockRejectedValue(new Error('boom'));
    render(<TempWeighSlipButton tab={tab([iron()])} />);
    fireEvent.click(btn());
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(screen.queryByTestId('temp-weigh-slip-issued')).toBeNull();
    expect(print).not.toHaveBeenCalled();
    expect(printPdfBlob).not.toHaveBeenCalled();
    expect(btn().disabled).toBe(false);
  });

  it('番号は取れたが PDF が取れなかったら、番号つきで知らせ、「印刷しました」は出さない（もう一度押せる）', async () => {
    print.mockRejectedValue(new Error('pdf'));
    render(<TempWeighSlipButton tab={tab([iron()])} />);
    fireEvent.click(btn());
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(String(toastError.mock.calls[0][0])).toContain('仮No. 0042');
    expect(screen.queryByTestId('temp-weigh-slip-issued')).toBeNull();
    expect(btn().disabled).toBe(false);
  });

  it('販売は整単の税区分と税率を送る。仕入は送らない', async () => {
    render(<TempWeighSlipButton tab={tab([iron()], { slipType: 'SALE', salePriceTaxMode: 'INCL', taxRate: 8 })} />);
    fireEvent.click(btn());
    await waitFor(() => expect(issue).toHaveBeenCalled());
    const body = issue.mock.calls[0][0] as Record<string, unknown>;
    expect(body.slipType).toBe('SALE');
    expect(body.salePriceTaxMode).toBe('INCL');
    expect(body.taxRate).toBe(8);
  });

  it('タブ（store）には何も書かない: 渡した tab オブジェクトは変わらない', async () => {
    const t = tab([iron()]);
    const before = JSON.stringify(t);
    render(<TempWeighSlipButton tab={t} />);
    fireEvent.click(btn());
    await waitFor(() => expect(printPdfBlob).toHaveBeenCalled());
    expect(JSON.stringify(t)).toBe(before);
  });
});
