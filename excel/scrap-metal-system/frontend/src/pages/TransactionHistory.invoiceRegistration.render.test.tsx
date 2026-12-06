// @vitest-environment jsdom
//
// 取引履歴の伝票詳細「この客の今」— 登録番号の入力欄。
//
// なぜ要るか: 以前この欄は **打鍵のたびに 800ms の防抖で顧客更新 API を投げていた**。
// 後端が形を検証するようになった今、`T1` `T12` … と打つ途中の値が毎回 400 で返り、
// 一息つくたびにエラートーストが出る。打鍵では投げず、**blur と Enter のときだけ**
// 正規化・検証を通ってから投げること、不正なら投げないことを実際に描いて確かめる。
//
// ⚠️ 顧客名の欄は**従来どおり打鍵ごとの防抖保存**。ここを一緒に変えていないことも見る。

import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';

const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const auditLogs = vi.hoisted(() => vi.fn());
const getDetail = vi.hoisted(() => vi.fn());
const getTransactions = vi.hoisted(() => vi.fn());
const updateCustomer = vi.hoisted(() => vi.fn());

vi.mock('../api/slips', () => ({
  slipApi: {
    searchPaged: (...args: unknown[]) => searchPaged(...args),
    getById: (...args: unknown[]) => getById(...args),
    auditLogs: (...args: unknown[]) => auditLogs(...args),
  },
}));

vi.mock('../api/cashControl', () => ({
  cashControlApi: { getEvent: vi.fn(), returnCash: vi.fn() },
}));

vi.mock('../hooks/useCashCommandKey', () => ({
  useCashCommandKey: () => ({ getKey: vi.fn(), markSucceeded: vi.fn(), discardDraft: vi.fn() }),
}));

vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));

vi.mock('../api/customers', () => ({
  customerApi: {
    getDetail: (...args: unknown[]) => getDetail(...args),
    getTransactions: (...args: unknown[]) => getTransactions(...args),
    update: (...args: unknown[]) => updateCustomer(...args),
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

// picker 本体は T5 のテストが見ている。ここで見たいのは受け取り側なので殻に差し替える。
// Escape を自分で処理しないのが要点 — 宿主側の守衛が要るかどうかを確かめられる。
vi.mock('../components/customer/InvoiceRegistrationPicker', () => ({
  default: ({
    onPick,
  }: {
    onPick: (n: string, meta: { source: 'manual'; status: unknown }) => void;
  }) => (
    <div data-testid="picker-stub">
      <button type="button" onClick={() => onPick('T2876543210987', { source: 'manual', status: {} })}>
        stub-pick
      </button>
    </div>
  ),
}));

import TransactionHistory from './TransactionHistory';
import { useLayoutStore } from '../stores/useLayoutStore';
import { toast } from 'sonner';

const slip: Slip = {
  id: 91,
  slipNo: 10_091,
  transactionDate: '2026-08-30T10:15:00+09:00',
  customerId: 42,
  customerName: '丸和金属',
  plateNo: '1234',
  region: '千葉',
  operatorName: '現金担当 太郎',
  remarks: '',
  totalNetWeight: 10,
  totalAmount: 1_800,
  taxAmount: 164,
  slipType: 'PURCHASE',
  status: 'PRINTED',
  paymentType: 'CASH',
  paymentMethod: 'CASH',
  printedAt: '2026-08-30T10:16:00+09:00',
  ledgerConfirmedAt: null,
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

function customerDetail(invoiceRegistration: string) {
  return {
    data: {
      id: 42,
      name: '丸和金属',
      plateNo: '1234',
      region: '千葉',
      plateRegion: '千葉',
      plateClass: '300',
      plateKana: 'く',
      features: '',
      invoiceRegistration,
      photo: null,
      createdAt: null,
    },
  };
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  vi.useRealTimers();
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '現金担当 太郎' });
  useSlipSearchStore.getState().resetAll();
  searchPaged.mockResolvedValue({
    data: { list: [slip], total: 1, totalPages: 1, page: 1, size: 20 },
  });
  getById.mockResolvedValue({ data: slip });
  auditLogs.mockResolvedValue({ data: [] });
  getDetail.mockResolvedValue(customerDetail(''));
  getTransactions.mockResolvedValue({ data: { list: [], total: 0 } });
  updateCustomer.mockResolvedValue({ data: {} });
});

afterEach(cleanup);

/** 伝票詳細を開いて「この客の今」まで出す */
async function openSlipDetail(invoiceRegistration = '') {
  getDetail.mockResolvedValue(customerDetail(invoiceRegistration));
  render(
    <MemoryRouter initialEntries={['/history']}>
      <TransactionHistory />
    </MemoryRouter>,
  );
  const detailButtons = await screen.findAllByTitle('詳細');
  await act(async () => {
    fireEvent.click(detailButtons[0]);
  });
  await screen.findByRole('dialog', { name: '伝票詳細 No.10091' });
  return (await screen.findByLabelText('登録番号（インボイス）')) as HTMLInputElement;
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    fireEvent.change(input, { target: { value } });
  });
}

describe('この客の今: 登録番号は打鍵では保存しない', () => {
  it('打鍵しただけでは顧客更新を1回も投げない（防抖の待ち時間を過ぎても）', async () => {
    const input = await openSlipDetail('');
    await type(input, 'T1');
    await type(input, 'T12');
    await type(input, 'T9234567890123');
    // 旧実装の防抖は 800ms。実時間で余裕をもって越えてもなお 0 回であること
    await new Promise((r) => setTimeout(r, 1000));
    expect(updateCustomer).not.toHaveBeenCalled();
    // 打った字は画面に残っている（state に入っている）
    expect(input.value).toBe('T9234567890123');
  });

  it('blur したとき不正なら投げずに赤字を出す', async () => {
    const input = await openSlipDetail('');
    await type(input, 'T92345678901234');
    await act(async () => {
      fireEvent.blur(input);
    });
    expect(updateCustomer).not.toHaveBeenCalled();
    expect(await screen.findByText('「T」+13桁の数字で入力してください')).toBeTruthy();
  });

  it('Enter で妥当ならちょうど1回だけ投げる（全角も正規化して）', async () => {
    const input = await openSlipDetail('');
    await type(input, 'Ｔ９２３４５６７８９０１２３');
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    await waitFor(() => expect(updateCustomer).toHaveBeenCalledTimes(1));
    expect(updateCustomer).toHaveBeenCalledWith(42, { invoiceRegistration: 'T9234567890123' });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('登録番号を保存しました'));
    // 正規化した形が入力欄にも書き戻る
    await waitFor(() => expect(input.value).toBe('T9234567890123'));
  });

  it('blur で妥当ならちょうど1回だけ投げる', async () => {
    const input = await openSlipDetail('');
    await type(input, 'T9234567890123');
    await act(async () => {
      fireEvent.blur(input);
    });
    await waitFor(() => expect(updateCustomer).toHaveBeenCalledTimes(1));
    expect(updateCustomer).toHaveBeenCalledWith(42, { invoiceRegistration: 'T9234567890123' });
  });

  it('値が変わっていなければ投げない', async () => {
    const input = await openSlipDetail('T9234567890123');
    await act(async () => {
      fireEvent.blur(input);
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(updateCustomer).not.toHaveBeenCalled();
  });

  // 陽性対照 — 「この画面では何をしても update が飛ばない」から上の 0 回が通っている、
  // という取り違えを潰す。顧客名の欄は今も打鍵ごとの防抖保存で、確かに飛ぶ。
  it('陽性対照: 顧客名の欄は打鍵だけで保存が飛ぶ（従来どおり）', async () => {
    await openSlipDetail('');
    const nameInput = screen.getByLabelText('顧客名') as HTMLInputElement;
    await type(nameInput, '丸和金属株式会社');
    await waitFor(() => expect(updateCustomer).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(updateCustomer).toHaveBeenCalledWith(42, { name: '丸和金属株式会社' });
  });
});

describe('この客の今: 国税庁の picker', () => {
  async function openPicker() {
    await openSlipDetail('');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '国税庁で探す' }));
    });
    await screen.findByTestId('picker-stub');
  }

  it('picker から受けた番号を保存して画面へ書き戻す', async () => {
    await openPicker();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stub-pick' }));
    });
    await waitFor(() => expect(updateCustomer).toHaveBeenCalledTimes(1));
    expect(updateCustomer).toHaveBeenCalledWith(42, { invoiceRegistration: 'T2876543210987' });
    await waitFor(() =>
      expect((screen.getByLabelText('登録番号（インボイス）') as HTMLInputElement).value).toBe(
        'T2876543210987',
      ),
    );
  });

  it('picker が開いている間の Escape で伝票詳細は閉じない', async () => {
    await openPicker();
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();
    expect(screen.getByTestId('picker-stub')).toBeTruthy();
  });

  // 陽性対照 — picker を開いていなければ同じ Escape で確かに閉じる
  it('陽性対照: picker が開いていなければ Escape で伝票詳細が閉じる', async () => {
    await openSlipDetail('');
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '伝票詳細 No.10091' })).toBeNull(),
    );
  });
});
