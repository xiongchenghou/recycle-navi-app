// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { PettyCashEntry, PettyCashMonth } from '../api/cashManagement';

/**
 * 小口現金 —— <b>入金（資金補充）の訂正・削除に権限の門を置かない</b>ことの守衛。
 *
 * <p>大王の裁定 2026-09-02「谁都可以，直接没有什么权限不权限」は
 * <b>現金日結と小口現金の両方</b>に掛かっている。初回の実装で現金日結側だけが開き、
 * 小口現金は行操作列そのものを isAdmin で隠していたので、後端を開けても
 * OPERATOR からは到達できなかった（査読 2026-09-02）。</p>
 *
 * <p>2026-09-06 の明示裁定で支出の訂正・削除も ADMIN・OPERATOR 両方へ開放。
 * 不変の現金事実は cashControl テストが引き続き保護する。</p>
 */

const getPettyCashMonth = vi.fn();
const getAccountOptions = vi.fn();
const deleteExpense = vi.hoisted(() => vi.fn());
const updateExpense = vi.hoisted(() => vi.fn());

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getPettyCashMonth: (...a: unknown[]) => getPettyCashMonth(...a),
    addExpense: vi.fn(),
    updateExpense: (...a: unknown[]) => updateExpense(...a),
    updateDeposit: vi.fn(),
    deleteExpense,
    deleteDeposit: vi.fn(),
  },
}));
vi.mock('../api/expenseAccounts', () => ({
  expenseAccountApi: {
    getAccountOptions: (...a: unknown[]) => getAccountOptions(...a),
    assignAccount: vi.fn(),
  },
}));
vi.mock('../hooks/useCashBusinessContext', () => ({
  useCashBusinessContext: () => ({
    context: { mode: 'TWO_WALLET', serverBusinessDate: '2026-09-06', pinRequired: true, allowedActions: ['RECORD_PETTY_EXPENSE', 'CORRECT_PETTY_EXPENSE', 'DELETE_PETTY_EXPENSE'] },
    loading: false,
    refreshing: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

import PettyCashPage from './PettyCashPage';

const refill: PettyCashEntry = {
  date: '2026-09-01', kind: 'REFILL', amount: 50000, accountId: null, accountName: null,
  description: '補充', balance: 50000, sourceId: 11, categoryId: null, categoryName: null,
};
const expense: PettyCashEntry = {
  date: '2026-09-02', kind: 'EXPENSE', amount: 1200, accountId: 3, accountName: '飲料代',
  description: '飲み物', balance: 48800, sourceId: 22, categoryId: null, categoryName: null,
};

const month: PettyCashMonth = {
  year: 2026, month: 9, openingBalance: 0, totalRefill: 50000, totalExpense: 1200,
  closingBalance: 48800, entries: [refill, expense], byAccount: { 飲料代: 1200 },
};

async function renderPage() {
  await act(async () => {
    render(<MemoryRouter initialEntries={['/petty-cash']}><PettyCashPage /></MemoryRouter>);
  });
}

/** その行（金額で引く）の中の操作ボタンの名前。集計カード側の同額に当たらないよう表の中だけ見る */
function actionsOfRowContaining(text: string): string[] {
  const row = screen.getAllByText(text)
    .map((el) => el.closest('tr'))
    .find((tr): tr is HTMLTableRowElement => tr !== null);
  if (!row) throw new Error(`表の行が見つからない: ${text}`);
  return within(row).queryAllByRole('button').map((b) => (b.textContent ?? '').trim());
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({
    token: 't', operatorId: 7, operatorName: '四本松誠', role: 'ADMIN',
    mustChangePassword: false, isAuthenticated: true, hasPin: true,
    pinExpired: false, canResetOthersPin: false,
  });
  vi.clearAllMocks();
  getPettyCashMonth.mockResolvedValue({ data: month });
  getAccountOptions.mockResolvedValue({ data: [] });
});

afterEach(cleanup);

describe('PettyCashPage — 入金（資金補充）の訂正・削除に権限の門は無い', () => {
  it.each(['ADMIN', 'OPERATOR'] as const)('%s でも資金補充の行に 編集・削除 が出る', async (role) => {
    useAuthStore.setState({ role });
    await renderPage();
    await waitFor(() => expect(getPettyCashMonth).toHaveBeenCalled());

    await waitFor(() => expect(actionsOfRowContaining('¥50,000')).toContain('編集'));
    expect(actionsOfRowContaining('¥50,000')).toContain('削除');
  });

  it('支出の訂正・削除は ADMIN と OPERATOR の両方へ出す（2026-09-06 明示裁定）', async () => {
    await renderPage();
    await waitFor(() => expect(getPettyCashMonth).toHaveBeenCalled());
    await waitFor(() => expect(actionsOfRowContaining('¥1,200')).toContain('編集'));

    cleanup();
    useAuthStore.setState({ role: 'OPERATOR' });
    await renderPage();
    await waitFor(() => expect(getPettyCashMonth).toHaveBeenCalled());
    await waitFor(() => expect(actionsOfRowContaining('¥50,000')).toContain('編集'));

    expect(actionsOfRowContaining('¥1,200')).toContain('編集');
    expect(actionsOfRowContaining('¥1,200')).toContain('削除');
  });

  it('削除はページ内確認で内容を示し、取消では送らず、確定の連打でも一度だけ送る', async () => {
    let resolveDelete!: () => void;
    deleteExpense.mockReturnValueOnce(new Promise<void>((resolve) => { resolveDelete = resolve; }));
    await renderPage();
    await screen.findByText('飲み物');

    const expenseRow = screen.getByText('飲み物').closest('tr')!;
    fireEvent.click(within(expenseRow).getByRole('button', { name: '削除' }));
    let dialog = screen.getByRole('dialog', { name: '帳簿の記録を削除' });
    expect(dialog.textContent).toContain('9/2 の支出 ¥1,200');
    fireEvent.click(within(dialog).getByRole('button', { name: '戻る' }));
    expect(deleteExpense).not.toHaveBeenCalled();

    fireEvent.click(within(expenseRow).getByRole('button', { name: '削除' }));
    dialog = screen.getByRole('dialog', { name: '帳簿の記録を削除' });
    const confirm = within(dialog).getByRole('button', { name: '削除する' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(deleteExpense).toHaveBeenCalledTimes(1);
    expect(deleteExpense).toHaveBeenCalledWith(22, '四本松誠');

    await act(async () => { resolveDelete(); });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '帳簿の記録を削除' })).toBeNull());
  });

  it('中文からEnglishへ即時切替しても科目の業務名を変えず、帳簿を再取得しない', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    await renderPage();

    expect(await screen.findByRole('heading', { name: '小口现金' })).toBeTruthy();
    expect(screen.getByText('按科目汇总')).toBeTruthy();
    expect(screen.getByText('飲料代')).toBeTruthy();
    expect(getPettyCashMonth).toHaveBeenCalledTimes(1);

    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(await screen.findByRole('heading', { name: 'Petty cash' })).toBeTruthy();
    expect(screen.getByText('By account')).toBeTruthy();
    expect(screen.getByText('飲料代')).toBeTruthy();
    expect(getPettyCashMonth).toHaveBeenCalledTimes(1);
  });
});

describe('PettyCashPage — 領収書日（P1）', () => {
  const withReceipt: PettyCashEntry = { ...expense, sourceId: 31, receiptDate: '2026-08-28' };
  const onlyDated: PettyCashMonth = { ...month, entries: [refill, withReceipt, { ...expense, sourceId: 32, amount: 300, description: '日付なし' }] };

  function rowOf(text: string) {
    return screen.getAllByText(text).map((el) => el.closest('tr')).find((tr): tr is HTMLTableRowElement => tr !== null)!;
  }

  it('領収書日のある行にだけ「領収書 M/D」が付く（付款日の列とは別）', async () => {
    getPettyCashMonth.mockResolvedValue({ data: onlyDated });
    await renderPage();
    await waitFor(() => expect(screen.getAllByTestId('petty-receipt-date')).toHaveLength(1));
    expect(within(rowOf('¥1,200')).getByTestId('petty-receipt-date').textContent).toBe('領収書 8/28');
    expect(within(rowOf('¥300')).queryByTestId('petty-receipt-date')).toBeNull();
  });

  it('訂正の欄は行の領収書日から始まり、そのまま保存すれば同じ値を送る／空にすれば null で消す／変えれば置き換える', async () => {
    getPettyCashMonth.mockResolvedValue({ data: onlyDated });
    updateExpense.mockResolvedValue({ data: {} });
    await renderPage();
    await waitFor(() => expect(screen.getAllByTestId('petty-receipt-date')).toHaveLength(1));
    const edit = async () => {
      fireEvent.click(within(rowOf('¥1,200')).getByRole('button', { name: '編集' }));
      return await screen.findByTestId('petty-edit-receipt-date') as HTMLInputElement;
    };
    const save = async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
      await waitFor(() => expect(updateExpense).toHaveBeenCalled());
    };
    let input = await edit();
    expect(input.value).toBe('2026/08/28');
    await save();
    expect(updateExpense.mock.calls[0][1].receiptDate).toBe('2026-08-28');

    updateExpense.mockClear();
    await waitFor(() => expect(screen.queryByTestId('petty-edit-receipt-date')).toBeNull());
    input = await edit();
    fireEvent.change(input, { target: { value: '' } });
    await save();
    expect(updateExpense.mock.calls[0][1].receiptDate).toBeNull();

    updateExpense.mockClear();
    await waitFor(() => expect(screen.queryByTestId('petty-edit-receipt-date')).toBeNull());
    input = await edit();
    fireEvent.change(input, { target: { value: '2026-08-30' } });
    await save();
    expect(updateExpense.mock.calls[0][1].receiptDate).toBe('2026-08-30');
  });
});

describe('PettyCashPage — 支出の勾選合計（P2）', () => {
  const expense2: PettyCashEntry = {
    date: '2026-09-03', kind: 'EXPENSE', amount: 800, accountId: 3, accountName: '飲料代',
    description: '文房具', balance: 48000, sourceId: 23, categoryId: null, categoryName: null,
  };
  const withTwo: PettyCashMonth = { ...month, totalExpense: 2000, closingBalance: 48000, entries: [refill, expense, expense2] };

  it('支出行にだけチェックが付き、補充行には付かない', async () => {
    getPettyCashMonth.mockResolvedValue({ data: withTwo });
    await renderPage();
    await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(2));
  });

  it('選ぶと件数と合計が出て、月のまとめ（総支出）は変わらない', async () => {
    getPettyCashMonth.mockResolvedValue({ data: withTwo });
    await renderPage();
    const boxes = await waitFor(() => { const b = screen.getAllByRole('checkbox'); expect(b).toHaveLength(2); return b; });
    fireEvent.click(boxes[1]);
    const bar = screen.getByTestId('petty-selection-bar');
    expect(bar.textContent).toContain('1');
    expect(bar.textContent).toContain('¥800');
    fireEvent.click(screen.getByTestId('petty-select-all'));
    expect(screen.getByTestId('petty-selection-bar').textContent).toContain('¥2,000');
    expect(screen.getByTestId('petty-selection-bar').textContent).not.toContain('50,000');
    fireEvent.click(screen.getByTestId('petty-select-clear'));
    expect(screen.queryByTestId('petty-select-clear')).toBeNull();
  });

  it('月を替えると選択は空になる', async () => {
    getPettyCashMonth.mockResolvedValue({ data: withTwo });
    await renderPage();
    const boxes = await waitFor(() => { const b = screen.getAllByRole('checkbox'); expect(b).toHaveLength(2); return b; });
    fireEvent.click(boxes[0]);
    expect(screen.getByTestId('petty-select-clear')).toBeTruthy();
    fireEvent.click(screen.getByLabelText("前の月"));
    // 読み込み中は行が無く選択も 0 件に見えるので、再取得が終わって行が戻ってから確かめる
    await waitFor(() => expect(getPettyCashMonth).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(2));
    expect(screen.queryByTestId('petty-select-clear')).toBeNull();
  });
});

describe('PettyCashPage — 現金外の振込手数料（裁定 275）', () => {
  it('入金日の位置に灰色の注記行で出す・残高は「—」・操作も選択も無い・帳簿の行の残高はそのまま', async () => {
    getPettyCashMonth.mockResolvedValue({ data: {
      ...month,
      transferFees: [{ date: '2026-09-01', amount: 660, paymentId: 7, slipNo: 100201, buyerName: '大和金属' }],
      totalTransferFee: 660,
    } });
    await renderPage();
    await waitFor(() => expect(screen.getByText('振込手数料（大和金属・No.100201）')).toBeTruthy());

    const rows = Array.from(document.querySelectorAll('tbody > tr[data-petty-entry]'));
    const feeIndex = rows.findIndex((r) => r.hasAttribute('data-petty-transfer-fee'));
    expect(rows.map((r) => r.querySelector('[data-petty-primary]')?.textContent)).toEqual(
      ['前月繰越', '補充', '現金外振込手数料（大和金属・No.100201）', '飲み物'],
    );
    const feeRow = rows[feeIndex] as HTMLTableRowElement;
    expect(feeRow.querySelector('[data-petty-balance]')?.textContent).toBe('—');
    expect(within(feeRow).queryAllByRole('button')).toHaveLength(0);
    expect(within(feeRow).queryAllByRole('checkbox')).toHaveLength(0);
    expect(rows[3].querySelector('[data-petty-balance]')?.textContent).toBe('¥48,800');
    expect(screen.getByTestId('petty-transfer-fee-total').textContent).toBe('現金外の支払手数料 ¥660（残高に入れない）');
  });

  it('現金の支出が無い月でも手数料の合計は出す（科目別の欄ごと隠さない）', async () => {
    getPettyCashMonth.mockResolvedValue({ data: {
      ...month, totalExpense: 0, closingBalance: 50000, entries: [refill], byAccount: {},
      transferFees: [{ date: '2026-09-03', amount: 440, paymentId: 8, slipNo: 100203, buyerName: '大和金属' }],
      totalTransferFee: 440,
    } });
    await renderPage();
    await waitFor(() => expect(screen.getByTestId('petty-transfer-fee-total').textContent).toBe('現金外の支払手数料 ¥440（残高に入れない）'));
  });

  it('手数料が無い月は注記も合計も出さない', async () => {
    await renderPage();
    await waitFor(() => expect(screen.getByText('飲み物')).toBeTruthy());
    expect(document.querySelectorAll('tr[data-petty-transfer-fee]')).toHaveLength(0);
    expect(screen.queryByTestId('petty-transfer-fee-total')).toBeNull();
  });
});
