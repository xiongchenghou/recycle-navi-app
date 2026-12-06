// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ batchAction: vi.fn() }));
vi.mock('../../api/customers', () => ({ customerApi: api }));
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ locale: 'ja-JP', t: (key: string, p?: Record<string, unknown>) => (p ? `${key}|${Object.values(p).join('|')}` : key) }),
}));
import CustomerBatchActionDialog from './CustomerBatchActionDialog';

const preview = {
  action: 'DELETE', dryRun: true,
  results: [
    { id: 11, name: '消せる客', plateNo: '1', outcome: 'WOULD_DO', slips: 0, invoices: 0, idImages: 0 },
    { id: 12, name: '買掛あり', plateNo: '2', outcome: 'WOULD_DO', warnings: ['OUTSTANDING'] },
    { id: 13, name: '請求書あり', plateNo: '3', outcome: 'WOULD_DO', warnings: ['OUTSTANDING', 'INVOICES'] },
    { id: 14, name: '統合済み', plateNo: '4', outcome: 'NOT_FOUND' },
  ],
  counts: { WOULD_DO: 3, NOT_FOUND: 1 },
};

beforeEach(() => {
  vi.clearAllMocks();
  api.batchAction.mockImplementation((_a: string, _ids: number[], dryRun: boolean) =>
    Promise.resolve({ data: dryRun ? preview : { ...preview, dryRun: false, results: [{ ...preview.results[0], outcome: 'DONE' }], counts: { DONE: 1 } } }));
});
afterEach(cleanup);

describe('顧客の一括削除の確認', () => {
  it('開くと下見だけ取り、未結清・請求書の人も「消せる」に数えて注意を何人ずつ出す（大王 2026-11-02 止めない）。既定の焦点は「キャンセル」', async () => {
    render(<CustomerBatchActionDialog action="DELETE" ids={[11, 12, 13, 14]} onClose={vi.fn()} onDone={vi.fn()} />);
    expect((await screen.findByTestId('customer-batch-can')).textContent).toBe('customerBatch.dialog.can.DELETE|3');
    expect(screen.getByTestId('customer-batch-cannot').textContent).toBe('customerBatch.dialog.cannot|1');
    expect(screen.getByTestId('customer-batch-refused').textContent).toContain('統合済み');
    const warns = [...screen.getByTestId('customer-batch-warnings').querySelectorAll('li')].map(li => li.textContent);
    expect(warns).toEqual([
      'customerBatch.dialog.warnCount|2customerBatch.warn.OUTSTANDING',
      'customerBatch.dialog.warnCount|1customerBatch.warn.INVOICES',
    ]);
    expect(api.batchAction).toHaveBeenCalledTimes(1);
    expect(api.batchAction).toHaveBeenCalledWith('DELETE', [11, 12, 13, 14], true);
    expect(document.activeElement).toBe(screen.getByTestId('customer-batch-cancel'));
  });

  it('「元に戻せない」を勾選するまで削除を押せず、押すと消せる人だけを本番で送る', async () => {
    const onDone = vi.fn();
    render(<CustomerBatchActionDialog action="DELETE" ids={[11, 12, 13, 14]} onClose={vi.fn()} onDone={onDone} />);
    const confirm = await screen.findByTestId('customer-batch-confirm');
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('customer-batch-ack'));
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(api.batchAction).toHaveBeenLastCalledWith('DELETE', [11, 12, 13], false);
  });

  it('「代わりに隠す」は居ない人以外の全員を渡す', async () => {
    const onHideInstead = vi.fn();
    render(<CustomerBatchActionDialog action="DELETE" ids={[11, 12, 13, 14]} onClose={vi.fn()} onDone={vi.fn()} onHideInstead={onHideInstead} />);
    fireEvent.click(await screen.findByTestId('customer-batch-hide-instead'));
    expect(onHideInstead).toHaveBeenCalledWith([11, 12, 13]);
  });

  it('1 人だけの削除は見出しに名前、伝票・請求書・証明書画像の数と注意（人数なし）を出し、削除釦は出る', async () => {
    api.batchAction.mockResolvedValueOnce({ data: { ...preview, results: [{ ...preview.results[2], slips: 5, invoices: 2, idImages: 1 }], counts: { WOULD_DO: 1 } } });
    render(<CustomerBatchActionDialog action="DELETE" ids={[13]} singleName="請求書あり" onClose={vi.fn()} onDone={vi.fn()} />);
    expect((await screen.findByTestId('customer-batch-facts')).textContent).toBe('customerBatch.dialog.facts|5|2|1');
    expect([...screen.getByTestId('customer-batch-warnings').querySelectorAll('li')].map(li => li.textContent))
      .toEqual(['customerBatch.warn.OUTSTANDING', 'customerBatch.warn.INVOICES']);
    expect(screen.getByTestId('customer-batch-confirm')).toBeTruthy();
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('customerBatch.dialog.deleteSingleTitle|請求書あり');
  });

  it('消せる人がいなければ（居ない・失敗だけ）削除釦も注意も出さない', async () => {
    api.batchAction.mockResolvedValueOnce({ data: { ...preview, results: [preview.results[3]], counts: { NOT_FOUND: 1 } } });
    render(<CustomerBatchActionDialog action="DELETE" ids={[14]} singleName="統合済み" onClose={vi.fn()} onDone={vi.fn()} />);
    await screen.findByTestId('customer-batch-cannot');
    expect(screen.queryByTestId('customer-batch-warnings')).toBeNull();
    expect(screen.queryByTestId('customer-batch-confirm')).toBeNull();
    expect(screen.queryByTestId('customer-batch-ack')).toBeNull();
    expect(screen.getByText('customerBatch.dialog.none.DELETE')).toBeTruthy();
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('customerBatch.dialog.deleteSingleTitle|統合済み');
  });

  it('隠すは勾選なしで押せる', async () => {
    api.batchAction.mockResolvedValueOnce({ data: { action: 'HIDE', dryRun: true, results: [{ id: 11, outcome: 'WOULD_DO' }], counts: { WOULD_DO: 1 } } });
    render(<CustomerBatchActionDialog action="HIDE" ids={[11]} onClose={vi.fn()} onDone={vi.fn()} />);
    const confirm = await screen.findByTestId('customer-batch-confirm');
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId('customer-batch-ack')).toBeNull();
  });

  it('実行の失敗は先に空けた枠の中に出す（出ても下の釦が動かない・最高指示 111）', async () => {
    api.batchAction.mockImplementation((_a: string, _ids: number[], dryRun: boolean) =>
      dryRun ? Promise.resolve({ data: preview }) : Promise.reject(new Error('合成の失敗')));
    render(<CustomerBatchActionDialog action="DELETE" ids={[11, 12, 13, 14]} onClose={vi.fn()} onDone={vi.fn()} />);
    const confirm = await screen.findByTestId('customer-batch-confirm');
    const slot = screen.getByTestId('customer-batch-run-error-slot');
    expect(slot.hasAttribute('data-reserved-slot')).toBe(true);
    expect(slot.textContent).toBe('');
    fireEvent.click(screen.getByTestId('customer-batch-ack'));
    fireEvent.click(confirm);
    await waitFor(() => expect(slot.querySelector('[role="alert"]')).not.toBeNull());
    expect(slot.textContent).not.toBe('');
  });
});
