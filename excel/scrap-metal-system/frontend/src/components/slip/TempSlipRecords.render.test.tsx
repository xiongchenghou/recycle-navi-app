// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { TempSlipView } from '../../api/tempSlips';

const get = vi.fn();
const print = vi.fn();
const printPdfBlob = vi.fn(async () => {});
const toastError = vi.fn();
vi.mock('../../api/tempSlips', () => ({
  tempSlipApi: { get: (...a: unknown[]) => get(...a), print: (...a: unknown[]) => print(...a) },
}));
vi.mock('../../utils/printPdf', () => ({ printPdfBlob: (...a: unknown[]) => printPdfBlob(...(a as [])) }));
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));

import TempSlipRecords from './TempSlipRecords';

function rec(over: Partial<TempSlipView> = {}): TempSlipView {
  return {
    id: 1, tempNo: 42, tempNoLabel: '仮No. 0042', status: 'ISSUED', slipType: 'PURCHASE', itemSummary: '鉄 他1件',
    totalWeight: 135.7, priceComplete: false, issuedAt: '2026-10-05T14:32:00', printCount: 1, ...over,
  };
}

const rows = [
  rec(),
  rec({ id: 2, tempNo: 41, tempNoLabel: '仮No. 0041', itemSummary: 'アルミ 8kg', totalWeight: 8, issuedAt: '2026-10-05T11:10:00' }),
  rec({ id: 3, tempNo: 40, tempNoLabel: '仮No. 0040', status: 'CONVERTED', convertedSlipId: 9, itemSummary: '鉄 220.3kg',
    totalWeight: 220.3, issuedAt: '2026-10-04T16:45:00' }),
];

function mount(over: Partial<React.ComponentProps<typeof TempSlipRecords>> = {}) {
  const onContinue = vi.fn();
  const onClose = vi.fn();
  render(<TempSlipRecords rows={rows} loading={false} failed={false} onContinue={onContinue} onClose={onClose} {...over} />);
  return { onContinue, onClose };
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  get.mockReset(); print.mockReset(); printPdfBlob.mockClear(); toastError.mockClear();
  print.mockResolvedValue({ data: new Blob(['%PDF']) });
});
afterEach(cleanup);

describe('仮一時記録の一覧', () => {
  it('草稿どおりの列と値: 仮No.・日時・品目摘要・正味重量・ステータス', () => {
    mount();
    const text = screen.getByTestId('temp-slip-records').textContent ?? '';
    for (const h of ['仮No.', '日時', '品目摘要', '正味重量', 'ステータス']) expect(text).toContain(h);
    const first = within(screen.getAllByTestId('temp-slip-row')[0]).getByText('仮No. 0042').closest('[data-testid="temp-slip-row"]')!;
    expect(first.textContent).toContain('10/05 14:32');
    expect(first.textContent).toContain('鉄 他1件');
    expect(first.textContent).toContain('135.7kg');
    expect(first.textContent).toContain('未転記');
    expect(screen.getAllByTestId('temp-slip-row')[2].textContent).toContain('転記済');
  });

  it('「正式開単へ続ける →」は未転記の行だけ（転記済みには出ない）', () => {
    mount();
    const buttons = screen.getAllByTestId('temp-slip-continue');
    expect(buttons).toHaveLength(2);
    expect(within(screen.getAllByTestId('temp-slip-row')[2]).queryByTestId('temp-slip-continue')).toBeNull();
  });

  it('続ける: 詳細（冻結した行）を取ってから渡し、弾窓を閉じる', async () => {
    const detail = rec({ items: [{ productName: '鉄', grossWeight: 10, netWeight: 10, unitPrice: 35 }] });
    get.mockResolvedValue({ data: detail });
    const { onContinue, onClose } = mount();
    fireEvent.click(screen.getAllByTestId('temp-slip-continue')[0]);
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith(detail));
    expect(get).toHaveBeenCalledWith(1);
    expect(onClose).toHaveBeenCalled();
  });

  it('続ける: 詳細が取れなかったら知らせ、開かず・閉じない', async () => {
    get.mockRejectedValue(new Error('x'));
    const { onContinue, onClose } = mount();
    fireEvent.click(screen.getAllByTestId('temp-slip-continue')[0]);
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(onContinue).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('🔴 開く直前に後端の「いまの状態」を見る: 一覧は未転記でも、詳細が転記済み／作廃なら開かず・閉じず・知らせ、一覧を取り直す', async () => {
    for (const status of ['CONVERTED', 'VOID'] as const) {
      cleanup(); toastError.mockClear(); get.mockReset();
      get.mockResolvedValue({ data: rec({ status, items: [{ productName: '鉄', grossWeight: 10, netWeight: 10 }] }) });
      const onChanged = vi.fn();
      const { onContinue, onClose } = mount({ onChanged });
      // 一覧の上では未転記（＝「続ける」が出ている）。後端だけが先に変わっている状態
      fireEvent.click(screen.getAllByTestId('temp-slip-continue')[0]);
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1), { timeout: 2000 });
      expect(String(toastError.mock.calls[0][0])).toContain('転記済み');
      expect(onContinue, status).not.toHaveBeenCalled();
      expect(onClose, status).not.toHaveBeenCalled();
      expect(onChanged, status).toHaveBeenCalledTimes(1);
    }
  });

  it('陽性対照: 詳細も未転記のままなら開く（上の試験が「何でも拒否」になっていない）', async () => {
    get.mockResolvedValue({ data: rec({ status: 'ISSUED', items: [{ productName: '鉄', grossWeight: 10, netWeight: 10 }] }) });
    const onChanged = vi.fn();
    const { onContinue } = mount({ onChanged });
    fireEvent.click(screen.getAllByTestId('temp-slip-continue')[0]);
    await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('再印刷: 同じ紙を印刷する（未転記にも転記済みにも出る）', async () => {
    mount();
    const reprints = screen.getAllByTestId('temp-slip-reprint');
    expect(reprints).toHaveLength(3);
    fireEvent.click(reprints[2]);
    await waitFor(() => expect(printPdfBlob).toHaveBeenCalledTimes(1));
    expect(print).toHaveBeenCalledWith(3);
    expect((printPdfBlob.mock.calls[0] as unknown[])[1]).toBe('一時計量票_0040');
  });

  it('再印刷に失敗したら知らせる', async () => {
    print.mockRejectedValue(new Error('x'));
    mount();
    fireEvent.click(screen.getAllByTestId('temp-slip-reprint')[0]);
    await waitFor(() => expect(toastError).toHaveBeenCalled());
  });

  it('読み込み中・失敗・空を、それぞれ言う（空の表を黙って出さない）', () => {
    const { rerender } = render(<TempSlipRecords rows={[]} loading failed={false} onContinue={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText('読み込み中…')).toBeTruthy();
    rerender(<TempSlipRecords rows={[]} loading={false} failed onContinue={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('alert').textContent).toContain('読み込めませんでした');
    rerender(<TempSlipRecords rows={[]} loading={false} failed={false} onContinue={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText('仮一時記録はありません。')).toBeTruthy();
  });
});
