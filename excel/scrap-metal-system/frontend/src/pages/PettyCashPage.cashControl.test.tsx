// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError } from 'axios';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';

const getPettyCashMonth = vi.hoisted(() => vi.fn());
const addExpense = vi.hoisted(() => vi.fn());
const addDeposit = vi.hoisted(() => vi.fn());
const quickCreate = vi.hoisted(() => vi.fn());
const getAccountOptions = vi.hoisted(() => vi.fn());
const workspaceHook = vi.hoisted(() => vi.fn());
const accountSelectCalls = vi.hoisted(() => vi.fn());
const getEvent = vi.hoisted(() => vi.fn());
const returnCash = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: vi.fn() } }));

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getPettyCashMonth: (...args: unknown[]) => getPettyCashMonth(...args),
    addExpense: (...args: unknown[]) => addExpense(...args),
    addDeposit: (...args: unknown[]) => addDeposit(...args),
    updateExpense: vi.fn(),
    updateDeposit: vi.fn(),
    deleteExpense: vi.fn(),
    deleteDeposit: vi.fn(),
  },
}));

vi.mock('../api/expenseAccounts', () => ({
  expenseAccountApi: {
    getAccountOptions: (...args: unknown[]) => getAccountOptions(...args),
    assignAccount: vi.fn(),
    quickCreate: (...args: unknown[]) => quickCreate(...args),
  },
}));

vi.mock('../api/cashControl', () => ({
  cashControlApi: {
    getEvent: (...args: unknown[]) => getEvent(...args),
    returnCash: (...args: unknown[]) => returnCash(...args),
  },
}));

vi.mock('../hooks/useCashBusinessContext', () => ({
  useCashBusinessContext: () => workspaceHook(),
}));

vi.mock('../components/expense/AccountSelect', () => ({
  default: ({ value, onChange, ariaLabel, disabled }: {
    value: number | '';
    onChange: (value: number | '') => void;
    ariaLabel: string;
    disabled?: boolean;
  }) => (
    <select
      aria-label={ariaLabel}
      value={value}
      disabled={disabled}
      onChange={(event) => {
        accountSelectCalls(event.target.value);
        onChange(event.target.value === '' ? '' : Number(event.target.value));
      }}
    >
      <option value="">未選択</option>
      <option value="11">F01 工場用品</option>
      <option value="21">F03 清掃用品</option>
      <option value="22">V02 既存の高速道路代</option>
    </select>
  ),
}));

import PettyCashPage from './PettyCashPage';
import { useLayoutStore } from '../stores/useLayoutStore';

const refetch = vi.fn<() => Promise<boolean>>();

const monthData = {
  year: 2026,
  month: 8,
  openingBalance: 30_000,
  totalRefill: 20_000,
  totalExpense: 1_800,
  closingBalance: 48_200,
  entries: [{
    date: '2026-08-30',
    kind: 'EXPENSE' as const,
    amount: 1_800,
    accountId: 11,
    accountName: '工場用品',
    description: '作業手袋',
    balance: 48_200,
    sourceId: 91,
    cashPayoutEventId: 501,
    cashFactImmutable: true,
  }],
  byAccount: { 工場用品: 1_800 },
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/petty-cash']}>
      <PettyCashPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  refetch.mockResolvedValue(true);
  getPettyCashMonth.mockResolvedValue({ data: monthData });
  getAccountOptions.mockResolvedValue({
    data: [{ id: 11, code: 'F01', name: '工場用品', majorCategory: '経費' }],
  });
  getEvent.mockResolvedValue({
    data: {
      eventId: 501,
      eventType: 'PETTY_EXPENSE_PAID_OUT',
      cashReturn: {
        payoutEventId: 501,
        accountCode: 'PETTY_CASH',
        confirmationAmount: 1_800,
        allowedActions: ['RETURN_CASH_PAYOUT'],
      },
    },
  });
  workspaceHook.mockReturnValue({
    context: { mode: 'TWO_WALLET', serverBusinessDate: '2026-08-31', pinRequired: true,
      allowedActions: ['RECORD_PETTY_EXPENSE', 'CORRECT_PETTY_EXPENSE', 'DELETE_PETTY_EXPENSE'],
    },
    loading: false,
    refreshing: false,
    error: null,
    refetch,
  });
  useAuthStore.setState({ role: 'ADMIN', operatorName: '管理者' });
});

afterEach(cleanup);

describe('小口現金のV60現金事実接続', () => {
  it('最高指示 111 ④: 帳簿が返るまで頁の形の骨架、業務状態の読み直しは同じ場所で「確認中」→「問題なし」', async () => {
    let release: (v: unknown) => void = () => undefined;
    getPettyCashMonth.mockReturnValueOnce(new Promise(r => { release = r; }));
    const view = renderPage();
    expect(screen.getByTestId('petty-book-skeleton')).toBeTruthy();
    expect(screen.getByTestId('petty-entry-skeleton')).toBeTruthy();
    expect(screen.queryByText('作業手袋')).toBeNull();
    release({ data: monthData });
    await screen.findByText('作業手袋');
    expect(screen.queryByTestId('petty-entry-skeleton')).toBeNull();
    const slot = screen.getByTestId('petty-context-slot');
    expect(slot.querySelector('[data-load-notice="ok"]')).toBeTruthy();
    // 窓へ戻ったときの読み直し: 同じ枠の中で「確認中」に置き換わる（入力行は動かない）
    workspaceHook.mockReturnValue({ ...workspaceHook(), refreshing: true });
    view.rerender(<MemoryRouter initialEntries={['/petty-cash']}><PettyCashPage /></MemoryRouter>);
    expect(screen.getByTestId('petty-context-slot').querySelector('[data-load-notice="checking"]')).toBeTruthy();
    expect(screen.getByText('作業手袋')).toBeTruthy();
  });

  it('帳簿読込失敗をゼロ円や空帳簿と表示せず、再読込で復旧する', async () => {
    getPettyCashMonth.mockRejectedValueOnce(new Error('offline'));
    renderPage();
    await screen.findByText('帳簿を読み込めませんでした。残高は確認できていません。');
    expect(screen.queryByText(/の記録はまだありません/)).toBeNull();
    expect(screen.queryByText('残高 ¥0')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '帳簿を再読み込み' }));
    await screen.findByText('作業手袋');
    expect(screen.getByText('残高 ¥48,200')).toBeTruthy();
  });

  it.each(['1.5', '-50', '1e3', '9007199254740992', '12,34'])('支出の貼付金額 %s を別の整数に変換せず止める', async value => {
    renderPage(); await screen.findByText('作業手袋');
    fireEvent.change(screen.getByLabelText('金額'), { target: { value } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '支出を記録する' }));
    expect(addExpense).not.toHaveBeenCalled();
    expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe(value);
  });

  it('🔴 領収書日の字が読めないときは、摘要欄の Enter でも記帳しない（釦を通らない経路）', async () => {
    renderPage();
    await screen.findByText('作業手袋');
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '900' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    const receipt = screen.getByLabelText('領収書日（任意）');
    fireEvent.change(receipt, { target: { value: '2026/02/30' } });
    fireEvent.blur(receipt);
    await waitFor(() => expect((screen.getByRole('button', { name: '¥900 を記録する' }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.keyDown(screen.getByLabelText('摘要（任意）'), { key: 'Enter' });
    await Promise.resolve();
    expect(addExpense).not.toHaveBeenCalled();
  });

  it('🔴 領収書日は任意で送り（付款日とは別）、送らなければキー自体を付けない。記録後は空に戻る', async () => {
    addExpense.mockResolvedValue({ data: { id: 92, cashCommandDisposition: 'CREATED' } });
    renderPage(); await screen.findByText('作業手袋');
    const receipt = screen.getByLabelText('領収書日（任意）') as HTMLInputElement;
    expect(receipt.value).toBe('');
    // 領収書日なし → payload に receiptDate は無い
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '500' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '¥500 を記録する' }));
    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(1));
    expect('receiptDate' in addExpense.mock.calls[0][0]).toBe(false);
    // 領収書日あり → 付款日（業務日）はそのまま、receiptDate だけ別に載る
    await waitFor(() => expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe(''));
    fireEvent.change(screen.getByLabelText('領収書日（任意）'), { target: { value: '2026-08-20' } });
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '900' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(2));
    expect(addExpense.mock.calls[1][0]).toMatchObject({ date: '2026-08-31', receiptDate: '2026-08-20', amount: 900 });
    await waitFor(() => expect((screen.getByLabelText('領収書日（任意）') as HTMLInputElement).value).toBe(''));
  });

  it('領収書日つきで結果不明になった再送は、同じ中身（領収書日を含む）・同じキーで送る', async () => {
    addExpense.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ data: { id: 93, cashCommandDisposition: 'REPLAYED_SNAPSHOT' } });
    renderPage(); await screen.findByText('作業手袋');
    fireEvent.change(screen.getByLabelText('領収書日（任意）'), { target: { value: '2026-08-21' } });
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '700' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '¥700 を記録する' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('送信結果を確認できません'));
    fireEvent.click(screen.getByRole('button', { name: '¥700 を記録する' }));
    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(2));
    expect(addExpense.mock.calls[1][0]).toEqual(addExpense.mock.calls[0][0]);
    expect(addExpense.mock.calls[1][0].receiptDate).toBe('2026-08-21');
    expect(addExpense.mock.calls[1][1]).toBe(addExpense.mock.calls[0][1]);
  });

  it('確定済み支出の読込失敗後は GET だけで復旧し、POST を繰り返さない', async () => {
    addExpense.mockResolvedValue({ data: { id: 92, cashCommandDisposition: 'CREATED' } });
    refetch.mockResolvedValueOnce(false).mockResolvedValue(true);
    renderPage(); await screen.findByText('作業手袋');
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '900' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
    const recover = await screen.findByRole('button', { name: '記録済みの支出を確認' });
    expect((screen.getByLabelText('金額') as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(recover);
    await waitFor(() => expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe(''));
    expect(addExpense).toHaveBeenCalledTimes(1);
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  // 上の例が CI と全量実行でだけ `expected '900' to be ''` で落ちていた正体。
  // 記録後の再読込が年月を動かすと、その年月に依存する読込 effect が再走して
  // **同じ月をもう一度 GET** し、その採番（bookRequest）が、進行中の
  // 「記録済みの支出を確認」の読込を stale 扱いにして false を返させる。
  // 復旧は黙って早期 return し、金額欄が '900' のまま固まる。
  // どちらが先に着地するかはスケジューラ次第なので、同じコードが緑にも赤にもなる。
  // 取り直しが起きないことを直接押さえる（症状ではなく採番の巻き添えを止める）。
  it('別の月を見ている間に記録しても、同じ月の帳簿を二度取りに行かない', async () => {
    addExpense.mockResolvedValue({ data: { id: 92, cashCommandDisposition: 'CREATED' } });
    refetch.mockResolvedValueOnce(false).mockResolvedValue(true);
    renderPage(); await screen.findByText('作業手袋');

    // 過去の月を開いたまま今日の経費を入れる（実勢の操作）。
    // 記録後の再読込が業務日の月（2026-08）へ戻すので、年月が必ず変わる
    fireEvent.change(screen.getByLabelText('表示する年月'), { target: { value: '2026-07' } });
    await waitFor(() => expect(getPettyCashMonth).toHaveBeenLastCalledWith(2026, 7));
    const beforeRecord = getPettyCashMonth.mock.calls.length;

    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '900' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
    fireEvent.click(await screen.findByRole('button', { name: '記録済みの支出を確認' }));
    await waitFor(() => expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe(''));

    // 記録後の再読込と、確認の再読込の 2 回だけ。3 回目が飛んでいたら
    // 年月の変化で effect が取り直しており、上の巻き添えが再発している
    expect(getPettyCashMonth.mock.calls.slice(beforeRecord)).toEqual([[2026, 8], [2026, 8]]);
  });

  // 上の二度取り回避を「離脱時に bookRequest を増やす」で作ると、StrictMode の
  // 二度マウントで一度目の読込が無効化されたまま二度目が省かれ、
  // 開発時だけ帳簿が永久に空になる。空にならないことを押さえる
  it('StrictMode の二度マウントでも帳簿を一度だけ読み、空にならない', async () => {
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/petty-cash']}>
          <PettyCashPage />
        </MemoryRouter>
      </StrictMode>,
    );
    await screen.findByText('作業手袋');
    expect(getPettyCashMonth).toHaveBeenCalledTimes(1);
  });

  it('結果不明の再試行は業務日が進んでも最初の業務内容とキーを維持する', async () => {
    addExpense.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ data: { id: 92, cashCommandDisposition: 'REPLAYED_SNAPSHOT' } });
    const view = renderPage(); await screen.findByText('作業手袋');
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '900' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('送信結果を確認できません'));
    const oldHook = workspaceHook.mock.results[workspaceHook.mock.results.length - 1].value;
    workspaceHook.mockReturnValue({ ...oldHook, context: { ...oldHook.context, serverBusinessDate: '2026-09-01' } });
    view.rerender(<MemoryRouter><PettyCashPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(2));
    expect(addExpense.mock.calls[1][0]).toEqual(addExpense.mock.calls[0][0]);
    expect(addExpense.mock.calls[1][0].date).toBe('2026-08-31');
    expect(addExpense.mock.calls[1][1]).toBe(addExpense.mock.calls[0][1]);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(expect.stringContaining('再登録はしていません')));
  });

  it('🔴 0 時を跨いだ画面で日付が断られたら（#548 の 409）、業務日を読み直し、入力を残し、新しいキーで今日の分として出し直せる', async () => {
    addExpense.mockRejectedValueOnce(new AxiosError('conflict', 'ERR_BAD_REQUEST', undefined, undefined,
      { status: 409, statusText: 'Conflict', headers: {}, config: {} as never,
        data: { code: 'CASH_BACKDATE_NOT_ALLOWED', message: '過去の日付への記録は現在できません' } }))
      .mockResolvedValue({ data: { id: 96, cashCommandDisposition: 'CREATED' } });
    const view = renderPage(); await screen.findByText('作業手袋');
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '900' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    fireEvent.change(screen.getByLabelText('摘要（任意）'), { target: { value: '夜の分' } });
    // 断られた後に読み直すと、業務日は翌日になっている
    const oldHook = workspaceHook.mock.results[workspaceHook.mock.results.length - 1].value;
    refetch.mockImplementation(async () => {
      workspaceHook.mockReturnValue({ ...oldHook, context: { ...oldHook.context, serverBusinessDate: '2026-09-01' } });
      return true;
    });
    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('日付が変わったため'));
    expect(refetch).toHaveBeenCalled();
    view.rerender(<MemoryRouter><PettyCashPage /></MemoryRouter>);
    // 入力は残る・鍵はかからない
    expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe('900');
    expect((screen.getByLabelText('摘要（任意）') as HTMLInputElement).value).toBe('夜の分');
    expect((screen.getByLabelText('金額') as HTMLInputElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /記録する/ }));
    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(2));
    expect(addExpense.mock.calls[0][0].date).toBe('2026-08-31');
    expect(addExpense.mock.calls[1][0]).toMatchObject({ date: '2026-09-01', amount: 900, accountId: 11, description: '夜の分' });
    // 中身が変わるので同じキーは使わない（使うと冪等の衝突になる）
    expect(addExpense.mock.calls[1][1]).not.toBe(addExpense.mock.calls[0][1]);
  });

  const dateRejected = () => new AxiosError('conflict', 'ERR_BAD_REQUEST', undefined, undefined,
    { status: 409, statusText: 'Conflict', headers: {}, config: {} as never,
      data: { code: 'CASH_BACKDATE_NOT_ALLOWED', message: '過去の日付への記録は現在できません' } });

  it('🔴 結果不明の状態から再試行して日付で断られたら、結果不明の施錠を解いて入力を直せる状態へ戻す（A の変異 W2）', async () => {
    addExpense.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(dateRejected())
      .mockResolvedValue({ data: { id: 97, cashCommandDisposition: 'CREATED' } });
    const view = renderPage(); await screen.findByText('作業手袋');
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '900' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
    // 1 回目: 結果不明 → 金額欄は施錠される
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('送信結果を確認できません'));
    expect((screen.getByLabelText('金額') as HTMLInputElement).disabled).toBe(true);

    // 同じ内容で再試行 → 今度は日付で断られる（0 時を跨いだ）
    const oldHook = workspaceHook.mock.results[workspaceHook.mock.results.length - 1].value;
    refetch.mockImplementation(async () => {
      workspaceHook.mockReturnValue({ ...oldHook, context: { ...oldHook.context, serverBusinessDate: '2026-09-01' } });
      return true;
    });
    fireEvent.click(screen.getByRole('button', { name: /記録する/ }));
    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('日付が変わったため'));
    view.rerender(<MemoryRouter><PettyCashPage /></MemoryRouter>);

    // 結果不明の知らせも施錠も残っていない。金額を直せる
    expect(screen.queryByText(/送信結果を確認できません/)).toBeNull();
    const amount = screen.getByLabelText('金額') as HTMLInputElement;
    expect(amount.disabled).toBe(false);
    fireEvent.change(amount, { target: { value: '950' } });
    fireEvent.click(screen.getByRole('button', { name: '¥950 を記録する' }));
    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(3));
    // 直した金額と読み直した業務日で、1・2 回目とは別の内容として出し直す（古い待発内容を使い回さない）
    expect(addExpense.mock.calls[2][0]).toMatchObject({ date: '2026-09-01', amount: 950, accountId: 11 });
    expect(addExpense.mock.calls[2][1]).not.toBe(addExpense.mock.calls[1][1]);
  });

  it('日付で断られて業務日を読み直せなかったときは、成功のときと別の文言（画面を開き直す）を出す（A の変異 W5）', async () => {
    addExpense.mockRejectedValueOnce(dateRejected());
    refetch.mockResolvedValue(false);
    renderPage(); await screen.findByText('作業手袋');
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '900' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('画面を開き直して'));
    expect(screen.getByRole('alert').textContent).not.toContain('業務日を今日に読み直しました');
    expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe('900');
  });

  it('日付以外の 409（冪等の衝突など）は従来どおりの「記録できませんでした」で、業務日は読み直さない', async () => {
    addExpense.mockRejectedValueOnce(new AxiosError('conflict', 'ERR_BAD_REQUEST', undefined, undefined,
      { status: 409, statusText: 'Conflict', headers: {}, config: {} as never,
        data: { code: 'CASH_IDEMPOTENCY_CONFLICT', message: '同じキーで別の内容です' } }));
    renderPage(); await screen.findByText('作業手袋');
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '900' } });
    fireEvent.change(screen.getAllByLabelText('科目').slice(-1)[0], { target: { value: '11' } });
    const before = refetch.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: /もう一度/ })).toBeTruthy());
    expect(screen.queryByText(/日付が変わったため/)).toBeNull();
    expect(refetch.mock.calls.length).toBe(before);
  });

  it('二財布の資金補充を同じ帳簿内で入力でき、存在しない金庫移動へ送らない', async () => {
    renderPage();

    await screen.findByText('作業手袋');
    // V6: 補充は底の入力条の「補充」切替の中にある（支出が既定）
    fireEvent.click(screen.getByRole('button', { name: '補充' }));
    expect(screen.getByLabelText('補充金額（円）')).toBeTruthy();
    expect(screen.getByRole('button', { name: '補充を記録する' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '今日の現金業務で補充する' })).toBeNull();
    expect(screen.getByText(/買取用の現金残高には影響しません/)).toBeTruthy();
  });

  it.each(['ADMIN', 'OPERATOR'] as const)('%s はサーバー業務日・科目・金額・摘要だけを現金支出命令へ送る（PIN は送らない）', async role => {
    useAuthStore.setState({ role });
    addExpense.mockResolvedValue({ data: { id: 92 } });
    renderPage();
    await screen.findByText('作業手袋');

    expect(screen.getByText('ログイン中：管理者')).toBeTruthy();

    expect((screen.getByLabelText('日付') as HTMLInputElement).value).toBe('2026/08/31');
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '1200' } });
    const accountFields = screen.getAllByLabelText('科目');
    fireEvent.change(accountFields[accountFields.length - 1], { target: { value: '11' } });
    fireEvent.change(screen.getByLabelText('摘要（任意）'), { target: { value: '梱包資材' } });
    fireEvent.click(screen.getByRole('button', { name: '¥1,200 を記録する' }));

    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(1));
    const [request, key] = addExpense.mock.calls[0];
    expect(request).toEqual({
      date: '2026-08-31',
      accountId: 11,
      amount: 1_200,
      description: '梱包資材',
    });
    expect(request).not.toHaveProperty('operatorName');
    expect(request).not.toHaveProperty('pin');
    expect(key).toEqual(expect.any(String));
    await waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
  });

  it('🔴 小口現金の支出に PIN の入力欄は無く、PIN 無しで記録できる（大王 2026-10-03）', async () => {
    addExpense.mockResolvedValue({ data: { id: 92 } });
    renderPage();
    await screen.findByText('作業手袋');
    expect(screen.queryByLabelText('担当者PIN')).toBeNull();
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '1200' } });
    const accountFields = screen.getAllByLabelText('科目');
    fireEvent.change(accountFields[accountFields.length - 1], { target: { value: '11' } });

    expect(screen.getByRole<HTMLButtonElement>('button', { name: '¥1,200 を記録する' }).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '¥1,200 を記録する' }));
    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(1));
    expect(addExpense.mock.calls[0][0]).not.toHaveProperty('pin');
  });

  it('失败后保留业务草稿，并以同一幂等键重试', async () => {
    addExpense.mockRejectedValue(new Error('network'));
    renderPage();
    await screen.findByText('作業手袋');

    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '900' } });
    const accountFields = screen.getAllByLabelText('科目');
    fireEvent.change(accountFields[accountFields.length - 1], { target: { value: '11' } });
    fireEvent.change(screen.getByLabelText('摘要（任意）'), { target: { value: '清掃用品' } });
    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));

    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(1));
    expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe('900');
    expect((screen.getByLabelText('摘要（任意）') as HTMLInputElement).value).toBe('清掃用品');
    expect((screen.getByLabelText('金額') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('送信結果を確認できません');
    await waitFor(() => {
      const beforeUnload = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(beforeUnload);
      expect(beforeUnload.defaultPrevented).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
    await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(2));
    expect(addExpense.mock.calls[1][1]).toBe(addExpense.mock.calls[0][1]);
  });

  it('服务器未授权时输入和提交均锁定', async () => {
    workspaceHook.mockReturnValue({
      context: { mode: 'CASH_CONTROL', serverBusinessDate: '2026-08-31', pinRequired: true, allowedActions: [] },
      loading: false,
      refreshing: false,
      error: null,
      refetch,
    });
    renderPage();
    await screen.findByText('作業手袋');

    expect(screen.getByRole('status').textContent).toContain('記録できません');
    expect((screen.getByLabelText('金額') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '支出を記録する' }) as HTMLButtonElement).disabled).toBe(true);
    expect(addExpense).not.toHaveBeenCalled();
  });

  it('不可变现金事实只读显示，不再暴露旧编辑和删除入口', async () => {
    renderPage();
    const row = (await screen.findByText('作業手袋')).closest('tr');
    expect(row).not.toBeNull();
    expect(within(row!).getByText('現金記録済・固定')).toBeTruthy();
    expect(within(row!).queryByRole('button', { name: '編集' })).toBeNull();
    expect(within(row!).queryByRole('button', { name: '削除' })).toBeNull();
    fireEvent.click(within(row!).getByRole('button', { name: '現金記録を確認' }));
    const returnDialog = await screen.findByRole('dialog', { name: '支払済み現金の返却' });
    await waitFor(() => expect(getEvent).toHaveBeenCalledWith(501));
    expect(await within(returnDialog).findByText('¥1,800')).toBeTruthy();
  });

  describe('V6 底の入力条（2026-10-04 大王承認）', () => {
    const fillExpense = (amount: string) => {
      fireEvent.change(screen.getByLabelText('金額'), { target: { value: amount } });
      const accountFields = screen.getAllByLabelText('科目');
      fireEvent.change(accountFields[accountFields.length - 1], { target: { value: '11' } });
      fireEvent.change(screen.getByLabelText('摘要（任意）'), { target: { value: '梱包資材' } });
    };
    const reject400 = () => new AxiosError('bad', 'ERR_BAD_REQUEST', undefined, undefined,
      { status: 400, statusText: 'Bad Request', headers: {}, config: {} as never, data: { message: 'PINが違います' } });

    it('入力条は帳簿の外・画面の底にあり、帳簿は全幅の 1 枚（右の細い列に押し込まない）', async () => {
      renderPage();
      const row = (await screen.findByText('作業手袋')).closest('tr')!;
      const bar = document.querySelector('[data-petty-entry-bar]')!;
      expect(bar).not.toBeNull();
      expect(bar.contains(row)).toBe(false);
      expect(within(bar as HTMLElement).getByLabelText('金額')).toBeTruthy();
      // 帳簿の表と入力条が同じ「3 列の格子」に居ない
      expect(row.closest('[class*="lg:grid-cols-3"]')).toBeNull();
    });

    it('支出が既定。補充へ切り替えても、支出に打った下書きは消えない（両方描画したまま隠す）', async () => {
      renderPage();
      await screen.findByText('作業手袋');
      expect(screen.getByRole('button', { name: '支出' }).getAttribute('aria-pressed')).toBe('true');
      fillExpense('900');

      fireEvent.click(screen.getByRole('button', { name: '補充' }));
      expect(screen.getByRole('button', { name: '補充' }).getAttribute('aria-pressed')).toBe('true');
      fireEvent.change(screen.getByLabelText('補充金額（円）'), { target: { value: '5000' } });

      fireEvent.click(screen.getByRole('button', { name: '支出' }));
      expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe('900');
      fireEvent.click(screen.getByRole('button', { name: '補充' }));
      expect((screen.getByLabelText('補充金額（円）') as HTMLInputElement).value).toBe('5000');
    });

    it('🔴 補充の送信結果が不明なまま支出へ切り替えても、補充の「確認待ち」が残り、印で知らせる（二重送信を防ぐ）', async () => {
      addDeposit.mockRejectedValue(new Error('network'));
      renderPage();
      await screen.findByText('作業手袋');
      fireEvent.click(screen.getByRole('button', { name: '補充' }));
      fireEvent.change(screen.getByLabelText('補充金額（円）'), { target: { value: '5000' } });
      fireEvent.click(screen.getByRole('button', { name: '補充を記録する' }));
      await waitFor(() => expect(addDeposit).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByRole('button', { name: '支出' }));
      // 補充の切替に「確認が必要」の印が出ている
      expect(within(screen.getByRole('button', { name: /補充/ })).getByLabelText('確認が必要な記録があります')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /補充/ }));
      // 戻ると「確認待ち」のまま。送信ボタンは出ていない
      expect(screen.queryByRole('button', { name: '補充を記録する' })).toBeNull();
      expect(addDeposit).toHaveBeenCalledTimes(1);
    });

    it('補充が成功して帳簿も更新できたあとは、「確認が必要」の印を出し続けない（本物の警告を埋もれさせない）', async () => {
      addDeposit.mockResolvedValue({ data: { id: 5 } });
      renderPage();
      await screen.findByText('作業手袋');
      fireEvent.click(screen.getByRole('button', { name: '補充' }));
      fireEvent.change(screen.getByLabelText('補充金額（円）'), { target: { value: '5000' } });
      fireEvent.click(screen.getByRole('button', { name: '補充を記録する' }));
      await screen.findByText(/の補充 ¥5,000 を記録しました/);

      fireEvent.click(screen.getByRole('button', { name: '支出' }));
      expect(screen.queryByLabelText('確認が必要な記録があります')).toBeNull();
    });

    it('🔴 補充を記録できたが帳簿を読み直せなかったとき、支出へ切り替えても補充の切替に印が残る（読み直すまで確認待ち）', async () => {
      addDeposit.mockResolvedValue({ data: { id: 5 } });
      renderPage();
      await screen.findByText('作業手袋');
      fireEvent.click(screen.getByRole('button', { name: '補充' }));
      fireEvent.change(screen.getByLabelText('補充金額（円）'), { target: { value: '5000' } });
      // 記録（POST）は通るが、そのあとの帳簿の読み直しが失敗する
      getPettyCashMonth.mockRejectedValue(new Error('read failed'));
      fireEvent.click(screen.getByRole('button', { name: '補充を記録する' }));
      await waitFor(() => expect(addDeposit).toHaveBeenCalledTimes(1));
      await screen.findByText(/の補充 ¥5,000 を記録しました/);

      fireEvent.click(screen.getByRole('button', { name: '支出' }));
      expect(within(screen.getByRole('button', { name: /補充/ })).getByLabelText('確認が必要な記録があります')).toBeTruthy();
      expect(within(screen.getByRole('button', { name: '支出' })).queryByLabelText('確認が必要な記録があります')).toBeNull();
    });

    it('🔴 支出を記録できたが帳簿・業務状態を読み直せなかったとき、補充へ切り替えても支出の切替に印が残る', async () => {
      addExpense.mockResolvedValue({ data: { id: 92, cashCommandDisposition: 'CREATED' } });
      refetch.mockResolvedValue(false);
      renderPage();
      await screen.findByText('作業手袋');
      fillExpense('900');
      fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
      await screen.findByRole('button', { name: '記録済みの支出を確認' });

      fireEvent.click(screen.getByRole('button', { name: '補充' }));
      expect(within(screen.getByRole('button', { name: /支出/ })).getByLabelText('確認が必要な記録があります')).toBeTruthy();
      expect(within(screen.getByRole('button', { name: '補充' })).queryByLabelText('確認が必要な記録があります')).toBeNull();
    });

    it('🔴 その場で科目を足す: 既存の大分類を選び名前だけ打つと、作った科目が選ばれ、金額と摘要は残る（V6・大王 2026-10-05）', async () => {
      quickCreate.mockResolvedValue({ data: { created: true, account: { id: 21, code: 'F03', name: '清掃用品', majorCategory: '経費' } } });
      renderPage();
      await screen.findByText('作業手袋');
      fireEvent.change(screen.getByLabelText('金額'), { target: { value: '700' } });
      fireEvent.change(screen.getByLabelText('摘要（任意）'), { target: { value: '床用' } });

      fireEvent.click(screen.getByRole('button', { name: '＋ 新科目' }));
      const dialog = await screen.findByRole('dialog', { name: '新しい科目を足す' });
      fireEvent.change(within(dialog).getByLabelText('科目名'), { target: { value: '清掃用品' } });
      fireEvent.click(within(dialog).getByRole('button', { name: '作って選ぶ' }));

      await waitFor(() => expect(quickCreate).toHaveBeenCalledWith({ name: '清掃用品', majorCategory: '経費' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '新しい科目を足す' })).toBeNull());
      const f = screen.getAllByLabelText('科目');
      expect((f[f.length - 1] as HTMLSelectElement).value).toBe('21');
      expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe('700');
      expect((screen.getByLabelText('摘要（任意）') as HTMLInputElement).value).toBe('床用');
      // 選ばれた科目のまま、PIN 無しで記録できる
      addExpense.mockResolvedValue({ data: { id: 93 } });
      fireEvent.click(screen.getByRole('button', { name: '¥700 を記録する' }));
      await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(1));
      expect(addExpense.mock.calls[0][0]).toMatchObject({ accountId: 21, amount: 700 });
    });

    it('🔴 同名の科目が既にあれば作られず、既存が選ばれて知らされる（重複を作らない）', async () => {
      quickCreate.mockResolvedValue({ data: { created: false, account: { id: 22, code: 'V02', name: '既存の高速道路代', majorCategory: '車両・交通' } } });
      renderPage();
      await screen.findByText('作業手袋');
      fireEvent.click(screen.getByRole('button', { name: '＋ 新科目' }));
      const dialog = await screen.findByRole('dialog', { name: '新しい科目を足す' });
      fireEvent.change(within(dialog).getByLabelText('科目名'), { target: { value: 'ETC' } });
      fireEvent.click(within(dialog).getByRole('button', { name: '作って選ぶ' }));

      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(expect.stringContaining('それを使います')));
      const f = screen.getAllByLabelText('科目');
      expect((f[f.length - 1] as HTMLSelectElement).value).toBe('22');
    });

    it('作れなかったとき（権限・無効科目と同名など）は弾窓に理由を出し、閉じず、科目は選ばれない', async () => {
      quickCreate.mockRejectedValue(new AxiosError('conflict', 'ERR_BAD_REQUEST', undefined, undefined,
        { status: 409, statusText: 'Conflict', headers: {}, config: {} as never, data: { message: '同じ名前の科目「飲料代」は無効にされています' } }));
      renderPage();
      await screen.findByText('作業手袋');
      fireEvent.click(screen.getByRole('button', { name: '＋ 新科目' }));
      const dialog = await screen.findByRole('dialog', { name: '新しい科目を足す' });
      fireEvent.change(within(dialog).getByLabelText('科目名'), { target: { value: '飲料' } });
      fireEvent.click(within(dialog).getByRole('button', { name: '作って選ぶ' }));

      expect((await within(dialog).findByRole('alert')).textContent).toContain('無効にされています');
      expect(screen.getByRole('dialog', { name: '新しい科目を足す' })).toBeTruthy();
      const f = screen.getAllByLabelText('科目');
      expect((f[f.length - 1] as HTMLSelectElement).value).toBe('');
    });

    it('🔴 科目の作成が通信中は支出を送れない。送ってしまうと遅れて届いた科目が選択を差し替え、冪等キーが変わって二重計上になり得る（Codex 査読 P1-2）', async () => {
      let resolveCreate: (v: unknown) => void = () => {};
      quickCreate.mockReturnValue(new Promise((resolve) => { resolveCreate = resolve; }));
      addExpense.mockResolvedValue({ data: { id: 95 } });
      renderPage();
      await screen.findByText('作業手袋');
      fillExpense('900');

      fireEvent.click(screen.getByRole('button', { name: '＋ 新科目' }));
      const dialog = await screen.findByRole('dialog', { name: '新しい科目を足す' });
      fireEvent.change(within(dialog).getByLabelText('科目名'), { target: { value: '遅れて届く科目' } });
      fireEvent.click(within(dialog).getByRole('button', { name: '作って選ぶ' }));
      await waitFor(() => expect(quickCreate).toHaveBeenCalledTimes(1));

      // 通信中: 記録釦は押せず、Enter でも送られない
      const submit = screen.getByRole('button', { name: '¥900 を記録する' }) as HTMLButtonElement;
      expect(submit.disabled).toBe(true);
      fireEvent.click(submit);
      fireEvent.keyDown(screen.getByLabelText('摘要（任意）'), { key: 'Enter' });
      expect(addExpense).not.toHaveBeenCalled();

      // 科目の応答が届いたら選ばれ、そこから記録できる（同じ支出の中身が途中で変わらない）
      resolveCreate({ data: { created: true, account: { id: 31, code: 'F09', name: '遅れて届く科目', majorCategory: '経費' } } });
      // 科目の応答が届いたら、記録釦が使えるようになる
      await waitFor(() => expect((screen.getByRole('button', { name: '¥900 を記録する' }) as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
      await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(1));
      expect(addExpense.mock.calls[0][0]).toMatchObject({ accountId: 31, amount: 900 });
    });

    it('🔴 科目の作成に応答が無いとき（時間切れ）は、弾窓に出口を出して busy を解き、入力と支出の記録釦を使える状態へ戻す（A の指摘・拦住したら出口）', async () => {
      quickCreate.mockRejectedValueOnce(Object.assign(new AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED'), { response: undefined }));
      quickCreate.mockResolvedValueOnce({ data: { created: false, account: { id: 21, code: 'F03', name: '清掃用品', majorCategory: '経費' } } });
      renderPage();
      await screen.findByText('作業手袋');
      fillExpense('900');
      fireEvent.click(screen.getByRole('button', { name: '＋ 新科目' }));
      const dialog = await screen.findByRole('dialog', { name: '新しい科目を足す' });
      fireEvent.change(within(dialog).getByLabelText('科目名'), { target: { value: '清掃用品' } });
      fireEvent.click(within(dialog).getByRole('button', { name: '作って選ぶ' }));

      // 応答なし: 理由と出口が出る。弾窓は閉じず、名前は残り、押し直せる
      expect((await within(dialog).findByRole('alert')).textContent).toContain('応答がありませんでした');
      expect((within(dialog).getByLabelText('科目名') as HTMLInputElement).value).toBe('清掃用品');
      expect((within(dialog).getByRole('button', { name: '作って選ぶ' }) as HTMLButtonElement).disabled).toBe(false);
      // quickBusy が解けている: 支出の記録釦が使える（永久に固まらない）
      expect((screen.getByRole('button', { name: '¥900 を記録する' }) as HTMLButtonElement).disabled).toBe(false);

      // もう一度押すと（同名は既存を使う）選ばれる
      fireEvent.click(within(dialog).getByRole('button', { name: '作って選ぶ' }));
      await waitFor(() => expect(quickCreate).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '新しい科目を足す' })).toBeNull());
      expect(toastSuccess).toHaveBeenCalledWith(expect.stringContaining('それを使います'));
    });

    it('確定した失敗（4xx）は金額・科目・摘要を残し、釦が「もう一度記録する」になる。直すと知らせは消える', async () => {
      addExpense.mockRejectedValue(reject400());
      renderPage();
      await screen.findByText('作業手袋');
      fillExpense('900');
      fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));

      const notice = await screen.findByRole('alert');
      expect(notice.textContent).toContain('記録できませんでした');
      expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe('900');
      expect((screen.getByLabelText('摘要（任意）') as HTMLInputElement).value).toBe('梱包資材');
      // 通信結果不明（入力をロックする別の状態）とは違い、入力は触れる
      expect((screen.getByLabelText('金額') as HTMLInputElement).disabled).toBe(false);
      expect(screen.getByRole('button', { name: 'もう一度記録する' })).toBeTruthy();

      fireEvent.change(screen.getByLabelText('金額'), { target: { value: '950' } });
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('button', { name: '¥950 を記録する' })).toBeTruthy();
    });

    it('🔴 連続入力を切っているとき、記録済みの確認（GET だけの復旧）でも科目が空へ戻る。POST は 1 回のまま', async () => {
      addExpense.mockResolvedValue({ data: { id: 92, cashCommandDisposition: 'CREATED' } });
      refetch.mockResolvedValueOnce(false).mockResolvedValue(true);
      const store = new Map<string, string>([['pettyCash.continuousEntry', '0']]);
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
      });
      renderPage();
      await screen.findByText('作業手袋');
      expect((screen.getByRole('switch', { name: '連続入力' }) as HTMLInputElement).checked).toBe(false);
      fillExpense('900');
      fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
      const recover = await screen.findByRole('button', { name: '記録済みの支出を確認' });
      const account = () => { const f = screen.getAllByLabelText('科目'); return f[f.length - 1] as HTMLSelectElement; };
      expect(account().value).toBe('11');   // 復旧前は記録した内容のまま（ロック中）

      fireEvent.click(recover);
      await waitFor(() => expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe(''));
      expect(account().value).toBe('');
      expect(addExpense).toHaveBeenCalledTimes(1);
      Reflect.deleteProperty(window, 'localStorage');
    });

    it('連続入力が入のとき、記録済みの確認のあとも科目は残る（従来どおり）', async () => {
      addExpense.mockResolvedValue({ data: { id: 92, cashCommandDisposition: 'CREATED' } });
      refetch.mockResolvedValueOnce(false).mockResolvedValue(true);
      renderPage();
      await screen.findByText('作業手袋');
      fillExpense('900');
      fireEvent.click(screen.getByRole('button', { name: '¥900 を記録する' }));
      fireEvent.click(await screen.findByRole('button', { name: '記録済みの支出を確認' }));
      await waitFor(() => expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe(''));
      const f = screen.getAllByLabelText('科目');
      expect((f[f.length - 1] as HTMLSelectElement).value).toBe('11');
    });

    it('連続入力が入（既定）なら記録後も科目を残し、切ると科目が空に戻る', async () => {
      addExpense.mockResolvedValue({ data: { id: 92 } });
      // jsdom 30 には localStorage が無い（このリポジトリの既知の癖）。置き換えて、切替が保存されることも見る
      const store = new Map<string, string>();
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
      });
      renderPage();
      await screen.findByText('作業手袋');
      const toggle = screen.getByRole('switch', { name: '連続入力' }) as HTMLInputElement;
      expect(toggle.checked).toBe(true);

      fillExpense('1200');
      fireEvent.click(screen.getByRole('button', { name: '¥1,200 を記録する' }));
      await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(1));
      await waitFor(() => expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe(''));
      const account = () => { const f = screen.getAllByLabelText('科目'); return f[f.length - 1] as HTMLSelectElement; };
      expect(account().value).toBe('11');

      fireEvent.click(toggle);
      expect((screen.getByRole('switch', { name: '連続入力' }) as HTMLInputElement).checked).toBe(false);
      expect(store.get('pettyCash.continuousEntry')).toBe('0');
      fillExpense('800');
      fireEvent.click(screen.getByRole('button', { name: '¥800 を記録する' }));
      await waitFor(() => expect(addExpense).toHaveBeenCalledTimes(2));
      await waitFor(() => expect((screen.getByLabelText('金額') as HTMLInputElement).value).toBe(''));
      expect(account().value).toBe('');
      Reflect.deleteProperty(window, 'localStorage');
    });
  });
});
