// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';

const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const auditLogs = vi.hoisted(() => vi.fn());
const getEvent = vi.hoisted(() => vi.fn());
const returnCash = vi.hoisted(() => vi.fn());
const getKey = vi.hoisted(() => vi.fn(() => 'slip-return-key-1'));
const markSucceeded = vi.hoisted(() => vi.fn());
const discardDraft = vi.hoisted(() => vi.fn());

vi.mock('../api/slips', () => ({
  slipApi: {
    searchPaged: (...args: unknown[]) => searchPaged(...args),
    getById: (...args: unknown[]) => getById(...args),
    auditLogs: (...args: unknown[]) => auditLogs(...args),
  },
}));

vi.mock('../api/cashControl', () => ({
  cashControlApi: {
    getEvent: (...args: unknown[]) => getEvent(...args),
    returnCash: (...args: unknown[]) => returnCash(...args),
  },
}));

vi.mock('../hooks/useCashCommandKey', () => ({
  useCashCommandKey: () => ({ getKey, markSucceeded, discardDraft }),
}));

vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));

vi.mock('../api/customers', () => ({
  customerApi: {
    getDetail: vi.fn(),
    getTransactions: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock('../api/statistics', () => ({
  operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) },
}));

vi.mock('../api/printTasks', () => ({
  printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) },
}));

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import TransactionHistory, { cashPayoutFactForSlip } from './TransactionHistory';
import { useLayoutStore } from '../stores/useLayoutStore';

const slip: Slip = {
  id: 91,
  slipNo: 10_091,
  transactionDate: '2026-08-30T10:15:00+09:00',
  customerName: '丸和金属',
  plateNo: '1234',
  region: '千葉',
  operatorName: '現金担当 太郎',
  remarks: '',
  totalNetWeight: 10,
  totalAmount: 1_800,
  taxAmount: 164,
  slipType: 'PURCHASE',
  status: 'LEDGER_CONFIRMED',
  paymentType: 'CASH',
  paymentMethod: 'CASH',
  printedAt: '2026-08-30T10:16:00+09:00',
  ledgerConfirmedAt: '2026-08-30T10:17:00+09:00',
  cashPayoutEventId: 501,
  cashReturnEventId: null,
  cashFactImmutable: true,
  items: [{
    id: 1,
    lineNo: 1,
    productName: '雑線',
    grossWeight: 10,
    emptyWeight: 0,
    dustRate: 0,
    dustDeduction: 0,
    weightDeduction: 0,
    netWeight: 10,
    unitPrice: 180,
    amount: 1_800,
  }],
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <TransactionHistory />
    </MemoryRouter>,
  );
}

async function openSlipDetail() {
  renderPage();
  const detailButtons = await screen.findAllByTitle('詳細');
  fireEvent.click(detailButtons[0]);
  return screen.findByRole('dialog', { name: '伝票詳細 No.10091' });
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '現金担当 太郎' });
  useSlipSearchStore.getState().resetAll();
  searchPaged.mockResolvedValue({
    data: { list: [slip], total: 1, totalPages: 1, page: 1, size: 20 },
  });
  getById.mockResolvedValue({ data: slip });
  auditLogs.mockResolvedValue({ data: [] });
  getEvent.mockResolvedValue({
    data: {
      eventId: 501,
      eventType: 'SLIP_PAID_OUT',
      cashReturn: {
        payoutEventId: 501,
        accountCode: 'COUNTER_CASH',
        confirmationAmount: 1_800,
        allowedActions: ['RETURN_CASH_PAYOUT'],
      },
    },
  });
  returnCash.mockResolvedValue({ data: { eventId: 601 } });
});

afterEach(cleanup);

describe('取引履歴の現金返却入口', () => {
  it('仕入・現金・固定・有効な支払イベントが全部そろった伝票だけを対象にする', () => {
    expect(cashPayoutFactForSlip(slip)).toEqual({ payoutEventId: 501, returnEventId: null });
    expect(cashPayoutFactForSlip({ ...slip, slipType: 'SALE' })).toBeNull();
    expect(cashPayoutFactForSlip({ ...slip, paymentMethod: 'TRANSFER' })).toBeNull();
    expect(cashPayoutFactForSlip({ ...slip, cashFactImmutable: false })).toBeNull();
    expect(cashPayoutFactForSlip({ ...slip, cashPayoutEventId: 0 })).toBeNull();
  });

  it('固定状態から現金記録を開き、Escape は最前面だけを閉じる', async () => {
    await openSlipDetail();

    expect(screen.getByText('現金記録済・固定')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '現金記録を確認' }));
    expect(await screen.findByRole('dialog', { name: '支払済み現金の返却' })).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '支払済み現金の返却' })).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();
  });

  it('返却実行中のEscapeで底の詳細も返却画面も閉じず、成功後に伝票と一覧を取り直す', async () => {
    let finishReturn!: () => void;
    returnCash.mockReturnValueOnce(new Promise((resolve) => {
      finishReturn = () => resolve({ data: { eventId: 601 } });
    }));
    const refreshedSlip = { ...slip, cashReturnEventId: 601 };
    getById
      .mockResolvedValueOnce({ data: slip })
      .mockResolvedValueOnce({ data: refreshedSlip });

    await openSlipDetail();
    fireEvent.click(screen.getByRole('button', { name: '現金記録を確認' }));
    await screen.findByLabelText('実際に戻った金額');
    fireEvent.change(screen.getByLabelText('実際に戻った金額'), { target: { value: '1800' } });
    fireEvent.change(screen.getByLabelText('返却理由'), { target: { value: '伝票取消のため' } });
    fireEvent.change(screen.getByLabelText('担当者PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: '現金返却を記録' }));
    await waitFor(() => expect(returnCash).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: '支払済み現金の返却' })).toBeTruthy();
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();

    finishReturn();

    await waitFor(() => expect(getById).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(searchPaged).toHaveBeenCalledTimes(2));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '支払済み現金の返却' })).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();
    expect(screen.getByText('返却記録済み #601')).toBeTruthy();
  });
});
