// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Customer, Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

const slipApi = vi.hoisted(() => ({ searchPaged: vi.fn(), getById: vi.fn(), auditLogs: vi.fn(), photoThumbs: vi.fn() }));
const customerApi = vi.hoisted(() => ({ getById: vi.fn(), searchByPlateExact: vi.fn(), getDetail: vi.fn(), getTransactions: vi.fn(), update: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock('../api/slips', () => ({ slipApi }));
vi.mock('../api/customers', () => ({ customerApi }));
vi.mock('sonner', () => ({ toast }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) } }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

const A: Customer = { id: 1, name: '青葉', plateNo: '1234', region: '相模', plateRegion: '相模', plateClass: '400', plateKana: 'あ', features: '', invoiceRegistration: 'T1111111111111' };
const B: Customer = { ...A, id: 2, name: '北斗', plateClass: '500', plateKana: 'い', invoiceRegistration: 'T2222222222222' };
const original: Slip = { id: 92, slipNo: 10992, customerId: 2, customerName: B.name, plateNo: '1234', region: '相模',
  transactionDate: '2026-09-06T10:00:00', operatorName: '担当', remarks: '', printedAt: null, ledgerConfirmedAt: null,
  totalNetWeight: 10, totalAmount: 10000, taxAmount: 909, status: 'SAVED', slipType: 'PURCHASE', items: [{
    id: 501, lineNo: 1, productId: 8, productName: '銅', grossWeight: 12, emptyWeight: 2,
    dustRate: 0, dustDeduction: 0, weightDeduction: 0, netWeight: 10, unitPrice: 1000,
    amount: 10000, unit: 'kg',
  }] };

function show(slips: Slip[] = [original]) {
  slipApi.searchPaged.mockResolvedValue({ data: { list: slips, total: slips.length, totalPages: 1, page: 1, size: 20 } });
  return render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /></MemoryRouter>);
}
beforeEach(() => {
  vi.clearAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 7, operatorName: '担当' });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  useSlipSearchStore.getState().resetAll(); useSlipTabStore.getState().closeAllTabs();
  slipApi.getById.mockResolvedValue({ data: original }); slipApi.auditLogs.mockResolvedValue({ data: [] });
  slipApi.photoThumbs.mockResolvedValue({ data: [] }); customerApi.getById.mockResolvedValue({ data: B });
  customerApi.searchByPlateExact.mockResolvedValue({ data: [A, B] });
  customerApi.getDetail.mockResolvedValue({ data: B }); customerApi.getTransactions.mockResolvedValue({ data: { list: [] } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

// 裁定 260〔仮番〕取引履歴の伝票詳細を大きい窓・二段へ（大王 2026-11-11 問答卡「照这版做」）
describe('slip detail large two-column window (ruling 260)', () => {
  it('says in one line when the timeline could not be loaded instead of silently hiding it', async () => {
    slipApi.auditLogs.mockRejectedValue(new Error('down'));
    show(); fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
    const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
    expect((await within(dialog).findByTestId('history-detail-timeline-failed')).textContent).toContain('経過を読み込めませんでした');
    // 伝票の中身は出ている
    expect(within(dialog).getAllByText('銅').length).toBeGreaterThan(0);
  });

  it('folds vehicle features & photos into one row and opens the existing inputs on click', async () => {
    show(); fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
    const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
    const toggle = await within(dialog).findByTestId('history-detail-extras-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('未登録');
    expect(within(dialog).queryByPlaceholderText('点選に無い特徴はここへ（例：荷台に赤いロープ）')).toBeNull();
    fireEvent.click(toggle);
    expect(within(dialog).getByPlaceholderText('点選に無い特徴はここへ（例：荷台に赤いロープ）')).toBeTruthy();
  });

  /* 🔴 大王 2026-11-11「点击 PDF 生成 PDF 这个功能，就是现在是失效的」。黙って落とすだけで画面に何も起きなかった。
     押した瞬間（読み込みを待つ前）にタブを取り、読み終えたらそこへ PDF を流す */
  it('PDF opens a tab synchronously on click and shows the PDF there (not a silent download)', async () => {
    slipApi.getById.mockResolvedValue({ data: { ...original, status: 'PRINTED' } });
    let resolvePdf: (v: unknown) => void = () => {};
    (slipApi as unknown as { downloadPdf: ReturnType<typeof vi.fn> }).downloadPdf =
      vi.fn(() => new Promise((r) => { resolvePdf = r; }));
    const shown: string[] = [];
    const tab = { closed: false, opener: {}, document: document.implementation.createHTMLDocument(''),
      location: { set href(v: string) { shown.push(v); } }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockImplementation((() => tab as unknown as Window) as typeof window.open);
    URL.createObjectURL = vi.fn(() => 'blob:pdf');
    URL.revokeObjectURL = vi.fn();
    try {
      show([{ ...original, status: 'PRINTED' }]); fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
      const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
      fireEvent.click(await within(dialog).findByRole('button', { name: 'PDF' }));
      expect(open).toHaveBeenCalledTimes(1);            // 押した瞬間（PDF はまだ届いていない）
      expect(open.mock.calls[0][2]).toBeUndefined();   // noopener を付けると仕様で null が返る
      resolvePdf({ data: new Uint8Array([0x25, 0x50]), headers: {} });
      await vi.waitFor(() => expect(shown).toEqual(['blob:pdf']));
      expect(toast.error).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });

  it('PDF falls back to a download with a one-line notice when the tab is blocked', async () => {
    slipApi.getById.mockResolvedValue({ data: { ...original, status: 'PRINTED' } });
    (slipApi as unknown as { downloadPdf: ReturnType<typeof vi.fn> }).downloadPdf =
      vi.fn().mockResolvedValue({ data: new Uint8Array([0x25, 0x50]), headers: {} });
    const open = vi.spyOn(window, 'open').mockImplementation((() => null) as typeof window.open);
    URL.createObjectURL = vi.fn(() => 'blob:pdf');
    URL.revokeObjectURL = vi.fn();
    try {
      show([{ ...original, status: 'PRINTED' }]); fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
      const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
      fireEvent.click(await within(dialog).findByRole('button', { name: 'PDF' }));
      await vi.waitFor(() => expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('ダウンロードしました')));
    } finally {
      open.mockRestore();
    }
  });

  // 🔴 コピーに失敗したのに詳細まで閉じていた（何を見ていたかも失う）。閉じるのは新しい伝票へ移るときだけ
  it('keeps the detail open when copy cannot pick the customer', async () => {
    customerApi.searchByPlateExact.mockResolvedValue({ data: [] });
    customerApi.getById.mockRejectedValue(new Error('gone'));
    slipApi.getById.mockResolvedValue({ data: { ...original, customerId: undefined } });
    show([{ ...original, customerId: undefined }]); fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
    const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'コピー' }));
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.queryByRole('dialog', { name: '伝票詳細 No.10992' })).not.toBeNull();
  });

  // v2: 当時の記録は主役の段に、今の顧客情報との違いは「何が・どう」まで 1 行で
  it('shows the recorded name and plate in the hero and spells out what differs from the file', async () => {
    customerApi.getDetail.mockResolvedValue({ data: { ...B, plateNo: '5678' } });
    show(); fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
    const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
    const hero = within(dialog).getByTestId('history-detail-hero');
    expect(hero.textContent).toContain('北斗');
    expect(within(hero).getByTestId('history-detail-hero-total').textContent).toContain('10,000');
    expect((await within(dialog).findByTestId('history-detail-diff-pill')).textContent).toContain('車');
    // 「どう違うか」は主役の段の固定 24px の行の中（下へ帯を差し込まない・裁定 111）
    const detail = within(hero).getByTestId('history-detail-diff-detail');
    expect(detail.textContent).toContain('この伝票 相模 1234');
    expect(detail.textContent).toContain('顧客情報 相模 500 い 5678');
    expect(within(dialog).queryByTestId('history-detail-diff-strip')).toBeNull();
  });

  it('says the slip has no customer in the hero when none is linked', async () => {
    slipApi.getById.mockResolvedValue({ data: { ...original, customerId: undefined } });
    show([{ ...original, customerId: undefined }]); fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
    const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
    expect(within(dialog).getByTestId('history-detail-hero').textContent).toContain('この伝票は顧客に紐付いていません');
    expect(within(dialog).queryByTestId('history-detail-diff-strip')).toBeNull();
  });

  it('retries the timeline in place after it failed', async () => {
    slipApi.auditLogs.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({
      data: [{ id: 1, slipId: 92, action: 'PRINT', operatorName: '四本松', createdAt: '2026-09-06T10:05:00' }],
    });
    show(); fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
    const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
    fireEvent.click(await within(dialog).findByTestId('history-detail-timeline-retry'));
    expect(await within(dialog).findByText(/四本松/)).toBeTruthy();
    expect(within(dialog).queryByTestId('history-detail-timeline-failed')).toBeNull();
    expect(slipApi.auditLogs).toHaveBeenCalledTimes(2);
  });

  it('keeps every footer action and Print stays the first button of the footer', async () => {
    slipApi.getById.mockResolvedValue({ data: { ...original, status: 'PRINTED' } });
    show([{ ...original, status: 'PRINTED' }]); fireEvent.click((await screen.findAllByTitle('詳細'))[0]);
    const dialog = await screen.findByRole('dialog', { name: '伝票詳細 No.10992' });
    await within(dialog).findByTestId('history-detail-extras-toggle');
    const buttons = within(dialog).getAllByRole('button').map((b) => b.textContent?.trim());
    const printAt = buttons.indexOf('印刷');
    expect(printAt).toBeGreaterThan(-1);
    for (const label of ['PDF', 'コピー', '編集', '作廃']) expect(buttons).toContain(label);
    expect(buttons.indexOf('作廃')).toBeGreaterThan(printAt);
  });
});
