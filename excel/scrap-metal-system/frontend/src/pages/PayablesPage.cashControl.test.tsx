// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import type { Payable, PayablePayment, PayableSummary } from '../types';
import type { CashBusinessContext } from '../types/cashControl';
import { useAuthStore } from '../stores/useAuthStore';
import shellCss from '../styles/entry-shell.css?raw';

const getPayables = vi.hoisted(() => vi.fn());
const getSummary = vi.hoisted(() => vi.fn());
const getPayments = vi.hoisted(() => vi.fn());
const createPayment = vi.hoisted(() => vi.fn());
const voidPayment = vi.hoisted(() => vi.fn());
const getStatementPdf = vi.hoisted(() => vi.fn());
const getLastTransferAccount = vi.hoisted(() => vi.fn());
const workspaceHook = vi.hoisted(() => vi.fn());
const getKey = vi.hoisted(() => vi.fn());
const markSucceeded = vi.hoisted(() => vi.fn());
const discardDraft = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
const getEvent = vi.hoisted(() => vi.fn());
const returnCash = vi.hoisted(() => vi.fn());

vi.mock('../api/payables', () => ({
  payableApi: {
    getPayables: (...args: unknown[]) => getPayables(...args),
    getSummary: (...args: unknown[]) => getSummary(...args),
    getPayments: (...args: unknown[]) => getPayments(...args),
    createPayment: (...args: unknown[]) => createPayment(...args),
    voidPayment: (...args: unknown[]) => voidPayment(...args),
    getStatementPdf: (...args: unknown[]) => getStatementPdf(...args),
    getLastTransferAccount: (...args: unknown[]) => getLastTransferAccount(...args),
  },
}));

// 未記帳の検査（最高指示 111 ④ で、返るまで頁を骨架にし・失敗は警告の場所に再確認を出す）。既定は「該当なし」
const getLedgerPending = vi.hoisted(() => vi.fn());
vi.mock('../api/cashManagement', () => ({
  cashApi: { getLedgerPending: (...args: unknown[]) => getLedgerPending(...args) },
}));

vi.mock('../hooks/useCashBusinessContext', () => ({
  useCashBusinessContext: () => workspaceHook(),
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

vi.mock('sonner', () => ({
  toast: { error: toastError, success: toastSuccess },
}));

import PayablesPage from './PayablesPage';
import { useLayoutStore } from '../stores/useLayoutStore';
import { expectUnloadBlocked } from '../components/cash/unloadGuard.probe';
import { waitForMenuOption } from '../components/ui/selectFieldTesting';

const payable: Payable = {
  id: 51,
  slipId: 501,
  slipNo: 9001,
  customerId: 7,
  customerName: '丸和金属',
  dueDate: '2026-08-30',
  amount: 1_000,
  paidAmount: 0,
  remaining: 1_000,
  status: 'UNPAID',
  overdue: false,
  slipStatus: 'PRINTED',
  slipVoided: false,
};

const newerPayable: Payable = {
  ...payable,
  id: 52,
  slipId: 502,
  slipNo: 9002,
  customerName: '新しい取引先',
};

const summary: PayableSummary = {
  unpaidCount: 1,
  unpaidAmount: 1_000,
  partialCount: 0,
  partialAmount: 0,
  overdueCount: 0,
  overdueAmount: 0,
  dueTodayCount: 1,
  dueTodayAmount: 1_000,
  detachedCount: 0,
  detachedAmount: 0,
  detachedPaidAmount: 0,
  prepaidTotal: 0,
};

const workspace: CashBusinessContext = {
  mode: 'TWO_WALLET', serverBusinessDate: '2026-08-30', pinRequired: true,
  allowedActions: ['RECORD_PAYABLE_CASH'],
};

function setWorkspace(next: CashBusinessContext = workspace) {
  workspaceHook.mockReturnValue({
    context: next,
    loading: false,
    refreshing: false,
    error: null,
    refetch: vi.fn().mockResolvedValue(true),
  });
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/payables']}>
      <PayablesPage />
    </MemoryRouter>,
  );
}

async function openManualPayment() {
  renderPage();
  fireEvent.click(screen.getByRole('button', { name: '支払登録' }));
  const dialog = await screen.findByRole('dialog', { name: '支払登録' });
  await waitForMenuOption('丸和金属');
  return dialog;
}

function fillCustomerAndAmount(dialog: HTMLElement) {
  fireEvent.change(within(dialog).getByLabelText('顧客 *'), { target: { value: '7' } });
  fireEvent.change(within(dialog).getByLabelText('支払日'), { target: { value: '2026-08-30' } });
  fireEvent.change(within(dialog).getByLabelText('金額 *'), { target: { value: '1000' } });
}

function fillCashConfirmation(dialog: HTMLElement, pin = '1234') {
  fireEvent.change(within(dialog).getByLabelText('実際に渡した金額 *'), {
    target: { value: '1000' },
  });
  fireEvent.click(within(dialog).getByRole('checkbox', { name: '現金を実際に手渡しました' }));
  fireEvent.change(within(dialog).getByLabelText('担当者PIN *'), { target: { value: pin } });
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ role: 'ADMIN', operatorName: '現金担当 太郎' });
  getPayables.mockResolvedValue({ data: [payable] });
  getSummary.mockResolvedValue({ data: summary });
  getLedgerPending.mockResolvedValue({ data: [] });
  getPayments.mockResolvedValue({ data: [] });
  getLastTransferAccount.mockResolvedValue({ data: '' });
  createPayment.mockResolvedValue({
    data: { id: 91, allocations: [{ payableId: 51, amount: 1_000 }], prepaidUsed: 0, prepaidAdded: 0 },
  });
  voidPayment.mockResolvedValue({ data: undefined });
  getKey.mockReturnValue('payable-cash-key-1');
  getEvent.mockResolvedValue({
    data: {
      eventId: 7001,
      eventType: 'PAYABLE_PAID_OUT',
      cashReturn: {
        payoutEventId: 7001,
        accountCode: 'SAFE_RESERVE',
        confirmationAmount: 1_000,
        allowedActions: ['RETURN_CASH_PAYOUT'],
      },
    },
  });
  setWorkspace();
});

afterEach(cleanup);

describe('買掛金の現金事実接続', () => {
  it('最高指示 111 ④: 一覧・サマリー・未記帳の検査が揃うまで骨架、サマリーだけ失敗なら警告の場所に再確認', async () => {
    let releaseSummary: (v: unknown) => void = () => undefined;
    getSummary.mockReturnValueOnce(new Promise((_, reject) => { releaseSummary = reject; }));
    renderPage();
    await waitFor(() => expect(getPayables).toHaveBeenCalled());
    expect(screen.getByTestId('payables-top-skeleton')).toBeTruthy();
    expect(screen.getByTestId('payables-list-skeleton')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /丸和金属.*明細を見る/ })).toBeNull();
    await act(async () => { releaseSummary(new Error('offline')); });
    expect(await screen.findByRole('button', { name: /丸和金属.*明細を見る/ })).toBeTruthy();
    expect(screen.queryByTestId('payables-top-skeleton')).toBeNull();
    const failed = screen.getByTestId('payables-summary-failed');
    fireEvent.click(within(failed).getByRole('button'));
    await waitFor(() => expect(screen.queryByTestId('payables-summary-failed')).toBeNull());
    expect(screen.getByTestId('payables-notice-slot').querySelector('[data-load-notice="ok"]')).toBeTruthy();
  });

  it('一覧取得失敗を空の買掛金として見せず、再試行で一覧を復旧する', async () => {
    getPayables
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce({ data: [payable] });

    renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('買掛金データの取得に失敗しました');
    expect(screen.queryByText('買掛金はありません')).toBeNull();

    fireEvent.click(within(alert).getByRole('button', { name: '再読み込み' }));

    expect(await screen.findByRole('button', { name: /丸和金属.*明細を見る/ })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('古い成功応答が後着しても新しい絞込結果を上書きしない', async () => {
    let resolveOld!: (value: { data: Payable[] }) => void;
    let resolveNew!: (value: { data: Payable[] }) => void;
    getPayables
      .mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }))
      .mockReturnValueOnce(new Promise(resolve => { resolveNew = resolve; }));

    renderPage();
    fireEvent.change(screen.getByLabelText('期日（至）'), { target: { value: '2026-09-30' } });
    await waitFor(() => expect(getPayables).toHaveBeenCalledTimes(2));

    await act(async () => { resolveNew({ data: [newerPayable] }); });
    expect(await screen.findByRole('button', { name: /新しい取引先.*明細を見る/ })).toBeTruthy();

    await act(async () => { resolveOld({ data: [payable] }); });
    expect(screen.queryByRole('button', { name: /丸和金属.*明細を見る/ })).toBeNull();
    expect(screen.getByRole('button', { name: /新しい取引先.*明細を見る/ })).toBeTruthy();
  });

  it('古い失敗応答が後着しても新しい成功結果をエラー表示へ戻さない', async () => {
    let rejectOld!: (reason: Error) => void;
    let resolveNew!: (value: { data: Payable[] }) => void;
    getPayables
      .mockReturnValueOnce(new Promise((_, reject) => { rejectOld = reject; }))
      .mockReturnValueOnce(new Promise(resolve => { resolveNew = resolve; }));

    renderPage();
    fireEvent.change(screen.getByLabelText('期日（至）'), { target: { value: '2026-09-30' } });
    await waitFor(() => expect(getPayables).toHaveBeenCalledTimes(2));

    await act(async () => { resolveNew({ data: [newerPayable] }); });
    expect(await screen.findByRole('button', { name: /新しい取引先.*明細を見る/ })).toBeTruthy();

    await act(async () => { rejectOld(new Error('stale failure')); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: /新しい取引先.*明細を見る/ })).toBeTruthy();
  });

  it('絞込変更後の取得失敗では変更前の一覧を現在の結果として見せない', async () => {
    getPayables
      .mockResolvedValueOnce({ data: [payable] })
      .mockRejectedValueOnce(new Error('new filter failure'));

    renderPage();
    expect(await screen.findByRole('button', { name: /丸和金属.*明細を見る/ })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('期日（至）'), { target: { value: '2026-09-30' } });

    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: /丸和金属.*明細を見る/ })).toBeNull();
    expect(screen.queryByText('買掛金はありません')).toBeNull();
  });

  it('hides fixed mobile navigation while the real custom payment dialog is open and restores it after dismissal', async () => {
    const rules: string[] = [];
    postcss.parse(shellCss).walkRules(rule => {
      if (rule.selector.includes('aria-modal') && rule.selector.includes('.system-mobile-nav')) rules.push(rule.toString());
    });
    const style = document.createElement('style');
    style.textContent = `.system-mobile-nav { visibility: visible; pointer-events: auto; }\n${rules.join('\n')}`;
    document.head.append(style);
    try {
      const { container } = render(<MemoryRouter initialEntries={['/payables']}>
        <div className="system-shell">
          <main><PayablesPage /></main>
          <div className="system-mobile-nav fixed bottom-0 inset-x-0 z-50"><nav><button>Background navigation</button></nav></div>
        </div>
      </MemoryRouter>);
      const nav = container.querySelector<HTMLElement>('.system-mobile-nav')!;
      expect(getComputedStyle(nav).visibility).toBe('visible');
      fireEvent.click(await screen.findByRole('button', { name: 'この分を支払う' }));
      const dialog = await screen.findByRole('dialog', { name: '支払登録' });
      await waitForMenuOption('丸和金属');
      fireEvent.change(within(dialog).getByLabelText('銀行名 *'), { target: { value: 'みずほ銀行' } });
      // 振込先の 5 欄（V127・BOARD #42）
      fireEvent.change(within(dialog).getByLabelText('支店名 *'), { target: { value: '厚木支店' } });
      fireEvent.change(within(dialog).getByLabelText('口座番号 *（全桁）'), { target: { value: '1234567' } });
      fireEvent.change(within(dialog).getByLabelText('口座名義（カナ） *'), { target: { value: 'マルワ キンゾク' } });
      const submit = within(dialog).getByRole('button', { name: '支払登録' }) as HTMLButtonElement;
      expect(submit.disabled).toBe(false);
      expect(getComputedStyle(submit).visibility).toBe('visible');
      expect(getComputedStyle(nav).visibility).toBe('hidden');
      expect(getComputedStyle(nav).pointerEvents).toBe('none');
      expect(screen.queryByRole('button', { name: 'Background navigation' })).toBeNull();
      // CSS does not unmount the form or change its draft. Hit testing at 390 px is
      // covered separately in the real browser, rather than simulated by jsdom.
      expect((within(dialog).getByLabelText('金額 *') as HTMLInputElement).value).toBe('1000');
      fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
      expect(screen.queryByRole('dialog', { name: '支払登録' })).toBeNull();
      expect(getComputedStyle(nav).visibility).toBe('visible');
      expect(getComputedStyle(nav).pointerEvents).toBe('auto');
      expect(createPayment).not.toHaveBeenCalled();
    } finally { style.remove(); }
  });

  it('後読みのユーティリティCSSがあっても375pxでは顧客名と金額を各一段に置き、明細を開ける', async () => {
    renderPage();
    const customer = await screen.findByRole('button', { name: /丸和金属.*明細を見る/ });
    const line = customer.parentElement!;
    const designCss = Object.values(import.meta.glob('/src/styles/system-design.css', {
      query: '?raw', import: 'default', eager: true,
    }))[0] as string;
    // Real utilities load after the page stylesheet in the reproduced failure.
    const utilities = await postcss([tailwindcss({
      content: [{ raw: line.outerHTML, extension: 'html' }],
      corePlugins: { preflight: false },
    })]).process('@tailwind utilities;', { from: undefined });
    const style = document.createElement('style');
    document.head.appendChild(style);
    try {
      for (const [width, expectedDisplay] of [[1280, 'flex'], [375, 'grid']] as const) {
        const css = postcss.parse(`${designCss}\n${utilities.css}`);
        // jsdom does not evaluate media queries. Activate the actual narrow-screen
        // rules here; geometry remains a separate real-browser acceptance check.
        css.walkAtRules('media', rule => {
          if (width < 768 && rule.params.includes('(max-width: 767px)')) {
            rule.replaceWith(...(rule.nodes ?? []));
          } else {
            rule.remove();
          }
        });
        style.textContent = css.toString();
        expect(getComputedStyle(line).display).toBe(expectedDisplay);
        if (width === 375) {
          expect(getComputedStyle(customer).gridColumn).toBe('1 / -1');
          expect(getComputedStyle(customer).width).toBe('100%');
          expect(getComputedStyle(line.querySelector('.system-number')!).gridColumn).toBe('1 / -1');
          expect(within(line).getByRole('button', { name: '明細書' })).toBeTruthy();
          expect(within(line).getByRole('button', { name: 'この分を支払う' })).toBeTruthy();
        }
      }
      fireEvent.click(customer);
      expect(screen.getByRole('columnheader', { name: '伝票番号' })).toBeTruthy();
      expect(createPayment).not.toHaveBeenCalled();
    } finally {
      style.remove();
    }
  });

  it.each(['ADMIN', 'OPERATOR'] as const)('%s にサーバーが許可した現金支払を、二重金額・手渡し・PINと送る', async role => {
    useAuthStore.setState({ role });
    const dialog = await openManualPayment();
    fillCustomerAndAmount(dialog);
    fillCashConfirmation(dialog);

    expect(within(dialog).getByText('ログイン中：現金担当 太郎')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: '支払登録' }));

    await waitFor(() => expect(createPayment).toHaveBeenCalledTimes(1));
    expect(createPayment).toHaveBeenCalledWith({
      customerId: 7,
      paymentDate: '2026-08-30',
      method: 'CASH',
      bankName: undefined,
      amount: 1_000,
      note: undefined,
      usePrepaid: undefined,
      allocations: undefined,
      cashHandover: {
        confirmationAmount: 1_000,
        handoverState: 'CASH_DELIVERED',
        pin: '1234',
      },
    }, 'payable-cash-key-1');
    expect(markSucceeded).toHaveBeenCalledTimes(1);
  });

  it('OPERATOR も予定の「この分を支払う」から生きている債務だけを開ける', async () => {
    useAuthStore.setState({ role: 'OPERATOR' }); renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'この分を支払う' }));
    const dialog = await screen.findByRole('dialog', { name: '支払登録' });
    expect(within(dialog).getByDisplayValue('1000')).toBeTruthy();
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('手機の支払ボタンは無条件44pxに負けず48px下限を使う', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'この分を支払う' }));
    const dialog = await screen.findByRole('dialog', { name: '支払登録' });
    for (const label of ['キャンセル', '支払登録']) {
      const tokens = within(dialog).getByRole('button', { name: label }).className.split(/\s+/);
      expect(tokens).toContain('max-md:min-h-touch');
      expect(tokens).not.toContain('min-h-[44px]');
      expect(tokens).toContain('md:min-h-[44px]');
    }
  });

  it('同じキーの確定結果を受け取った場合、新規支払とは案内しない', async () => {
    createPayment.mockResolvedValue({ data: { id: 1, allocations: [], prepaidUsed: 0, prepaidAdded: 0, cashCommandDisposition: 'REPLAYED_SNAPSHOT' } });
    const dialog = await openManualPayment(); fillCustomerAndAmount(dialog); fillCashConfirmation(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: '支払登録' }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(expect.stringContaining('再登録はしていません')));
    expect(createPayment).toHaveBeenCalledTimes(1);
  });

  it('担当者PINが4桁でない間は現金支払を送らない', async () => {
    const dialog = await openManualPayment();
    fillCustomerAndAmount(dialog);
    fillCashConfirmation(dialog, '123');

    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: '支払登録' }).disabled)
      .toBe(true);
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('サーバーが現金支払を許可していない間は、入力が揃っても現金を登録できない', async () => {
    setWorkspace({
      ...workspace,
      allowedActions: [],
    });
    const dialog = await openManualPayment();
    fillCustomerAndAmount(dialog);
    fillCashConfirmation(dialog);

    expect(within(dialog).getByRole('alert').textContent).toContain('現金操作を記録できません');
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: '支払登録' }).disabled).toBe(true);
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('実際に渡した金額が支払金額と違う間は現金支払を送らない', async () => {
    const dialog = await openManualPayment();
    fillCustomerAndAmount(dialog);
    fireEvent.change(within(dialog).getByLabelText('実際に渡した金額 *'), {
      target: { value: '999' },
    });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '現金を実際に手渡しました' }));
    fireEvent.change(within(dialog).getByLabelText('担当者PIN *'), { target: { value: '1234' } });

    expect(within(dialog).getByRole('alert').textContent).toContain('支払金額と一致しません');
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: '支払登録' }).disabled).toBe(true);
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('支払先を変えたら前の相手に対する現金確認を引き継がない', async () => {
    getPayables.mockResolvedValue({
      data: [
        payable,
        { ...payable, id: 52, slipId: 502, customerId: 8, customerName: '東都資源' },
      ],
    });
    const dialog = await openManualPayment();
    fillCustomerAndAmount(dialog);
    fillCashConfirmation(dialog);
    discardDraft.mockClear();

    fireEvent.change(within(dialog).getByLabelText('顧客 *'), { target: { value: '8' } });

    expect(within(dialog).getByLabelText<HTMLInputElement>('実際に渡した金額 *').value).toBe('');
    expect(within(dialog).getByRole<HTMLInputElement>('checkbox', { name: '現金を実際に手渡しました' }).checked).toBe(false);
    expect(within(dialog).getByLabelText<HTMLInputElement>('担当者PIN *').value).toBe('');
    expect(discardDraft).toHaveBeenCalledTimes(1);
  });

  it('現金登録に失敗したらPINだけ消し、同じ業務入力と幂等キーで安全に再試行する', async () => {
    createPayment
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({
        data: { id: 91, allocations: [{ payableId: 51, amount: 1_000 }], prepaidUsed: 0, prepaidAdded: 0 },
      });
    const dialog = await openManualPayment();
    fillCustomerAndAmount(dialog);
    fillCashConfirmation(dialog, '2468');
    discardDraft.mockClear();

    fireEvent.click(within(dialog).getByRole('button', { name: '支払登録' }));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(within(dialog).getByLabelText<HTMLInputElement>('担当者PIN *').value).toBe('');
    expect(within(dialog).getByLabelText<HTMLInputElement>('金額 *').value).toBe('1000');
    expect(within(dialog).getByLabelText<HTMLInputElement>('実際に渡した金額 *').value).toBe('1000');
    expect(within(dialog).getByRole<HTMLInputElement>('checkbox', { name: '現金を実際に手渡しました' }).checked).toBe(true);
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: '閉じる' }).disabled).toBe(true);
    expect(within(dialog).getByRole<HTMLSelectElement>('combobox', { name: '顧客 *' }).disabled).toBe(true);
    expect(within(dialog).getByText(/送信結果を確認できません/)).toBeTruthy();
    expect(discardDraft).not.toHaveBeenCalled();
    await expectUnloadBlocked();

    fireEvent.change(within(dialog).getByLabelText('担当者PIN *'), { target: { value: '2468' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '支払登録' }));

    await waitFor(() => expect(createPayment).toHaveBeenCalledTimes(2));
    expect(createPayment.mock.calls.map((call) => call[1])).toEqual([
      'payable-cash-key-1',
      'payable-cash-key-1',
    ]);
    expect(markSucceeded).toHaveBeenCalledTimes(1);
  });

  it('振込は現金権限が無くても既存契約のまま送り、現金確認と幂等キーを混ぜない', async () => {
    setWorkspace({
      ...workspace,
      allowedActions: [],
    });
    const dialog = await openManualPayment();
    fireEvent.click(within(dialog).getByRole('button', { name: '振込' }));
    fillCustomerAndAmount(dialog);
    fireEvent.change(within(dialog).getByLabelText('銀行名 *'), { target: { value: 'みずほ銀行' } });
    // 🔴 V127（BOARD #42）: 銀行名だけでは押せない —— 振込先の 5 欄が必須
    expect((within(dialog).getByRole('button', { name: '支払登録' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('支店名 *'), { target: { value: '厚木支店' } });
    fireEvent.change(within(dialog).getByLabelText('口座番号 *（全桁）'), { target: { value: '００１２３４５' } });
    fireEvent.change(within(dialog).getByLabelText('口座名義（カナ） *'), { target: { value: 'カクウ タロウ' } });

    fireEvent.click(within(dialog).getByRole('button', { name: '支払登録' }));

    await waitFor(() => expect(createPayment).toHaveBeenCalledTimes(1));
    const call = createPayment.mock.calls[0];
    expect(call).toHaveLength(1);
    expect(call[0]).toEqual({
      customerId: 7,
      paymentDate: '2026-08-30',
      method: 'TRANSFER',
      bankName: 'みずほ銀行',
      bankBranch: '厚木支店',
      accountType: '普通',
      // 全角数字も半角へ・先頭の 0 も残す（口座番号は全桁・大王 2026-09-27）
      accountNumber: '0012345',
      accountHolder: 'カクウ タロウ',
      amount: 1_000,
      note: undefined,
      usePrepaid: undefined,
      allocations: undefined,
    });
    expect(call[0]).not.toHaveProperty('cashHandover');
    expect(getKey).not.toHaveBeenCalled();
    expect(markSucceeded).not.toHaveBeenCalled();
  });

  it('🔴 同じ客の 2 回目は前回の振込先を初期値に入れ、案内を出し、直せる（大王 2026-09-27）', async () => {
    getLastTransferAccount.mockResolvedValue({ data: {
      id: 80, customerId: 7, paymentDate: '2026-09-12', bankName: '架空銀行', bankBranch: '本店',
      accountType: '当座', accountNumber: '7654321', accountHolder: 'ゼンカイ サン',
    } });
    const dialog = await openManualPayment();
    fireEvent.click(within(dialog).getByRole('button', { name: '振込' }));
    fillCustomerAndAmount(dialog);
    await waitFor(() => expect(getLastTransferAccount).toHaveBeenCalledWith(7));
    await waitFor(() => expect((within(dialog).getByLabelText('銀行名 *') as HTMLInputElement).value).toBe('架空銀行'));
    expect(within(dialog).getByTestId('transfer-prefilled').textContent).toContain('2026-09-12');
    expect((within(dialog).getByLabelText('種別 *') as HTMLSelectElement).value).toBe('当座');
    fireEvent.change(within(dialog).getByLabelText('口座名義（カナ） *'), { target: { value: 'ナオシタ サン' } });

    fireEvent.click(within(dialog).getByRole('button', { name: '支払登録' }));
    await waitFor(() => expect(createPayment).toHaveBeenCalledTimes(1));
    expect(createPayment.mock.calls[0][0]).toMatchObject({
      bankName: '架空銀行', bankBranch: '本店', accountType: '当座', accountNumber: '7654321', accountHolder: 'ナオシタ サン',
    });
  });

  it('現金事実に接続済みの支払は固定と表示し、旧取消操作を出さない', async () => {
    const payments: PayablePayment[] = [
      {
        id: 91,
        customerId: 7,
        customerName: '現金取引先',
        paymentDate: '2026-08-30',
        method: 'CASH',
        amount: 1_000,
        operatorName: '現金担当 太郎',
        status: 'ACTIVE',
        createdAt: '2026-08-30T10:00:00+09:00',
        cashPayoutEventId: 7001,
        cashReturnEventId: null,
        cashFactImmutable: true,
      },
      {
        id: 92,
        customerId: 8,
        customerName: '振込取引先',
        paymentDate: '2026-08-30',
        method: 'TRANSFER',
        bankName: 'みずほ銀行',
        amount: 2_000,
        operatorName: '管理者',
        status: 'ACTIVE',
        createdAt: '2026-08-30T11:00:00+09:00',
        cashPayoutEventId: null,
        cashReturnEventId: null,
        cashFactImmutable: false,
      },
    ];
    getPayments.mockResolvedValue({ data: payments });
    renderPage();
    await waitFor(() => expect(getPayments).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: /支払履歴/ }));

    const cashRow = (await screen.findByText('現金取引先')).closest('tr') as HTMLTableRowElement;
    const transferRow = screen.getByText('振込取引先').closest('tr') as HTMLTableRowElement;
    expect(within(cashRow).getByText('現金記録済・固定')).toBeTruthy();
    expect(within(cashRow).queryByRole('button', { name: '取消' })).toBeNull();
    expect(within(transferRow).getByRole('button', { name: '取消' })).toBeTruthy();
    fireEvent.click(within(cashRow).getByRole('button', { name: '現金記録を確認' }));
    const returnDialog = await screen.findByRole('dialog', { name: '支払済み現金の返却' });
    await waitFor(() => expect(getEvent).toHaveBeenCalledWith(7001));
    expect(await within(returnDialog).findByText('¥1,000')).toBeTruthy();
  });

  describe('🔴 未払いの一覧が読めないとき、手動充当だけ止める（大王 11-07 問答卡）', () => {
    const submitOf = (dialog: HTMLElement) => within(dialog).getByRole<HTMLButtonElement>('button', { name: '支払登録' });
    const reason = '未払いの一覧を読めないので、手動充当では登録できません';
    // 顧客の選択肢も同じ一覧から作るので、読めないときに顧客が決まっているのは予定の「この分を支払う」から来た場合だけ
    async function openWithTargetsFailed(name = 'この分を支払う') {
      renderPage();
      const opener = await screen.findByRole('button', { name });
      getPayables.mockRejectedValueOnce(new Error('offline'));
      fireEvent.click(opener);
      const dialog = await screen.findByRole('dialog', { name: '支払登録' });
      await waitFor(() => expect(screen.queryByTestId('payables-open-targets-failed')?.textContent).toContain('未払いの一覧を読み込めませんでした'));
      return dialog;
    }
    const fillTransfer = (dialog: HTMLElement) => {
      fireEvent.change(within(dialog).getByLabelText('銀行名 *'), { target: { value: 'みずほ銀行' } });
      fireEvent.change(within(dialog).getByLabelText('支店名 *'), { target: { value: '厚木支店' } });
      fireEvent.change(within(dialog).getByLabelText('口座番号 *（全桁）'), { target: { value: '0012345' } });
      fireEvent.change(within(dialog).getByLabelText('口座名義（カナ） *'), { target: { value: 'カクウ タロウ' } });
    };

    it('🔴 手動＋読めない: 全部入れても押せず、空の充当（全額前払い）を送らない', async () => {
      const dialog = await openWithTargetsFailed();
      fillTransfer(dialog);
      fireEvent.click(within(dialog).getByLabelText('手動充当'));
      expect(within(dialog).getByText(reason)).toBeTruthy();
      expect(submitOf(dialog).disabled).toBe(true);
      fireEvent.click(submitOf(dialog));
      expect(createPayment).not.toHaveBeenCalled();
    });

    // 一覧の応答を手で返す（読み取り中を止めて見る）
    function holdNextList() {
      let resolve!: (v: unknown) => void, reject!: (e: unknown) => void;
      getPayables.mockReturnValueOnce(new Promise((res, rej) => { resolve = res; reject = rej; }));
      return { resolve, reject };
    }
    async function openWhileLoading() {
      renderPage();
      const opener = await screen.findByRole('button', { name: 'この分を支払う' });
      const held = holdNextList();
      fireEvent.click(opener);
      const dialog = await screen.findByRole('dialog', { name: '支払登録' });
      return { dialog, held };
    }
    const loading = () => screen.queryByTestId('payables-manual-targets-loading');

    it('🔴 手動＋読み取り中: 押せず、空の充当を送らない。「未払いはありません」と言わない', async () => {
      const { dialog } = await openWhileLoading();
      fillTransfer(dialog);
      expect(submitOf(dialog).disabled).toBe(false);
      fireEvent.click(within(dialog).getByLabelText('手動充当'));
      expect(loading()?.textContent).toContain('読み込み中');
      expect(within(dialog).queryByText(reason)).toBeNull();
      expect(within(dialog).queryByText('未払買掛金はありません')).toBeNull();
      expect(submitOf(dialog).disabled).toBe(true);
      fireEvent.click(submitOf(dialog));
      expect(createPayment).not.toHaveBeenCalled();
    });

    it('🔴 おまかせ＋読み取り中は止めない（大王 問答卡）', async () => {
      const { dialog } = await openWhileLoading();
      fillTransfer(dialog);
      expect(loading()).toBeNull();
      expect(submitOf(dialog).disabled).toBe(false);
    });

    it('読み取り中の出口: おまかせへ切り替えると押せて、光標は弹窗の中に残る', async () => {
      const { dialog } = await openWhileLoading();
      fillTransfer(dialog);
      fireEvent.click(within(dialog).getByLabelText('手動充当'));
      fireEvent.click(within(loading()!).getByRole('button', { name: 'おまかせ充当に切り替える' }));
      expect((within(dialog).getByLabelText('おまかせ充当（古い順）') as HTMLInputElement).checked).toBe(true);
      expect(submitOf(dialog).disabled).toBe(false);
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    it('読み終われば手動の行が出る', async () => {
      const { dialog, held } = await openWhileLoading();
      fireEvent.click(within(dialog).getByLabelText('手動充当'));
      await act(async () => { held.resolve({ data: [payable] }); });
      expect(loading()).toBeNull();
      expect(within(dialog).getByText('2026-08-30')).toBeTruthy();
    });

    it('手動のあと遅れて失敗したら理由に替わる。入力中の人の画面は送らない', async () => {
      const scrollIntoView = vi.fn();
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = scrollIntoView;
      try {
        const { dialog, held } = await openWhileLoading();
        fireEvent.click(within(dialog).getByLabelText('手動充当'));
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        await act(async () => { held.reject(new Error('offline')); });
        expect(within(dialog).getByText(reason)).toBeTruthy();
        expect(submitOf(dialog).disabled).toBe(true);
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
      } finally {
        Element.prototype.scrollIntoView = original;
      }
    });

    it('再確認の応答待ちは読み取り中と言い、止めたまま。光標は弹窗の中に残る', async () => {
      const dialog = await openWithTargetsFailed();
      fillTransfer(dialog);
      fireEvent.click(within(dialog).getByLabelText('手動充当'));
      const held = holdNextList();
      fireEvent.click(within(screen.getByTestId('payables-manual-targets-failed')).getByRole('button', { name: '再確認' }));
      expect(loading()).not.toBeNull();
      expect(within(dialog).queryByText(reason)).toBeNull();
      expect(submitOf(dialog).disabled).toBe(true);
      expect(dialog.contains(document.activeElement)).toBe(true);
      await act(async () => { held.resolve({ data: [payable] }); });
      expect(loading()).toBeNull();
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    it('前回失敗のあと開き直しても、読み取り中に「読めない」と言わない', async () => {
      const dialog = await openWithTargetsFailed();
      fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '支払登録' })).toBeNull());
      const held = holdNextList();
      fireEvent.click(screen.getByRole('button', { name: 'この分を支払う' }));
      await screen.findByRole('dialog', { name: '支払登録' });
      expect(screen.queryByTestId('payables-open-targets-failed')).toBeNull();
      await act(async () => { held.resolve({ data: [payable] }); });
    });

    it('🔴 古い応答は新しい結果を上書きしない（古い失敗が後から来ても読めたまま）', async () => {
      const { dialog, held: first } = await openWhileLoading();
      fireEvent.click(within(dialog).getByLabelText('手動充当'));
      fireEvent.click(within(dialog).getByLabelText('おまかせ充当（古い順）'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '支払登録' })).toBeNull());
      getPayables.mockResolvedValueOnce({ data: [payable] });
      fireEvent.click(screen.getByRole('button', { name: 'この分を支払う' }));
      const reopened = await screen.findByRole('dialog', { name: '支払登録' });
      fireEvent.click(within(reopened).getByLabelText('手動充当'));
      await waitFor(() => expect(within(reopened).getByText('2026-08-30')).toBeTruthy());
      await act(async () => { first.reject(new Error('offline')); });
      expect(within(reopened).queryByText(reason)).toBeNull();
      expect(within(reopened).getByText('2026-08-30')).toBeTruthy();
    });

    // 開き直して 2 本目の応答待ちにする
    async function reopenWhileLoading(dialog: HTMLElement) {
      fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '支払登録' })).toBeNull());
      const second = holdNextList();
      fireEvent.click(screen.getByRole('button', { name: 'この分を支払う' }));
      const reopened = await screen.findByRole('dialog', { name: '支払登録' });
      fireEvent.click(within(reopened).getByLabelText('手動充当'));
      return { reopened, second };
    }

    it('🔴 古い成功が後から来ても新しい一覧を空に戻さない', async () => {
      const { dialog, held: first } = await openWhileLoading();
      const { reopened, second } = await reopenWhileLoading(dialog);
      await act(async () => { second.resolve({ data: [payable] }); });
      expect(within(reopened).getByText('2026-08-30')).toBeTruthy();
      await act(async () => { first.resolve({ data: [] }); });
      expect(within(reopened).getByText('2026-08-30')).toBeTruthy();
    });

    it('🔴 古い応答が先に来ても、新しい応答を待つ間は止めたまま（空の充当を送らせない）', async () => {
      const { dialog, held: first } = await openWhileLoading();
      const { reopened, second } = await reopenWhileLoading(dialog);
      fillTransfer(reopened);
      await act(async () => { first.resolve({ data: [] }); });
      expect(loading()).not.toBeNull();
      expect(submitOf(reopened).disabled).toBe(true);
      await act(async () => { second.resolve({ data: [payable] }); });
      expect(loading()).toBeNull();
    });

    it('🔴 予定から開いた顧客は、一覧が読めなくても欄に名前が出る（空欄のまま送らせない）', async () => {
      const dialog = await openWithTargetsFailed();
      expect(within(dialog).getByText('丸和金属')).toBeTruthy();
    });

    it('🔴 手動へ切り替えたら理由と出口を見える所まで送る（狭い画面だと折り返しの下に隠れる）', async () => {
      const scrollIntoView = vi.fn();
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = scrollIntoView;
      try {
        const dialog = await openWithTargetsFailed();
        expect(scrollIntoView).not.toHaveBeenCalled();
        fireEvent.click(within(dialog).getByLabelText('手動充当'));
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
        expect((scrollIntoView.mock.instances[0] as unknown as HTMLElement).contains(screen.getByTestId('payables-manual-targets-failed'))).toBe(true);
      } finally {
        Element.prototype.scrollIntoView = original;
      }
    });

    it('🔴 顧客を選ぶ前でも手動なら理由と出口を出す（「顧客を選んで」で隠さない）', async () => {
      const dialog = await openWithTargetsFailed('支払登録');
      fireEvent.click(within(dialog).getByLabelText('手動充当'));
      expect(within(dialog).getByText(reason)).toBeTruthy();
      expect(within(dialog).getByRole('button', { name: 'おまかせ充当に切り替える' })).toBeTruthy();
      expect(screen.queryByTestId('payables-open-targets-failed')).toBeNull();
    });

    it('🔴 出口 1「再確認」: 読めれば行が戻り、手動の内訳で送れる', async () => {
      const dialog = await openWithTargetsFailed();
      fillTransfer(dialog);
      fireEvent.click(within(dialog).getByLabelText('手動充当'));
      fireEvent.click(within(within(dialog).getByTestId('payables-manual-targets-failed')).getByRole('button', { name: '再確認' }));
      const row = await within(dialog).findByLabelText('伝票 9001 への充当金額');
      expect(within(dialog).queryByText(reason)).toBeNull();
      fireEvent.change(row, { target: { value: '1000' } });
      await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
      fireEvent.click(submitOf(dialog));
      await waitFor(() => expect(createPayment).toHaveBeenCalledTimes(1));
      expect(createPayment.mock.calls[0][0].allocations).toEqual([{ payableId: payable.id, amount: 1000 }]);
    });

    it('🔴 再確認がまた失敗したら止めたまま', async () => {
      const dialog = await openWithTargetsFailed();
      fillTransfer(dialog);
      fireEvent.click(within(dialog).getByLabelText('手動充当'));
      getPayables.mockRejectedValueOnce(new Error('offline'));
      const calls = getPayables.mock.calls.length;
      fireEvent.click(within(within(dialog).getByTestId('payables-manual-targets-failed')).getByRole('button', { name: '再確認' }));
      await waitFor(() => expect(getPayables.mock.calls.length).toBe(calls + 1));
      await act(async () => { await Promise.resolve(); });
      expect(within(dialog).getByText(reason)).toBeTruthy();
      expect(submitOf(dialog).disabled).toBe(true);
    });

    it('🔴 出口 2「おまかせへ」: 手動が外れて押せ、充当の指定なしで送る', async () => {
      const dialog = await openWithTargetsFailed();
      fillTransfer(dialog);
      fireEvent.click(within(dialog).getByLabelText('手動充当'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'おまかせ充当に切り替える' }));
      expect((within(dialog).getByLabelText('おまかせ充当（古い順）') as HTMLInputElement).checked).toBe(true);
      expect(within(dialog).queryByText(reason)).toBeNull();
      await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
      fireEvent.click(submitOf(dialog));
      await waitFor(() => expect(createPayment).toHaveBeenCalledTimes(1));
      expect(createPayment.mock.calls[0][0].allocations).toBeUndefined();
    });

    it('🔴 おまかせのままなら読めなくても止めない（失敗の案内は出す）', async () => {
      const dialog = await openWithTargetsFailed();
      fillTransfer(dialog);
      await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
    });
  });

  describe('🔴 支払日の字が読めないときは金を動かさない（古い日付で送らない）', () => {
    const submitOf = (dialog: HTMLElement) => within(dialog).getByRole<HTMLButtonElement>('button', { name: '支払登録' });
    const typeDate = (dialog: HTMLElement, value: string) => {
      const field = within(dialog).getByLabelText('支払日');
      fireEvent.change(field, { target: { value } });
      fireEvent.blur(field);
    };

    it('現金: PIN まで打ってあっても押せず、直せば押せる（PIN 欄は止めない）', async () => {
      const dialog = await openManualPayment();
      fillCustomerAndAmount(dialog);
      fillCashConfirmation(dialog);
      expect(submitOf(dialog).disabled).toBe(false);

      typeDate(dialog, '2026/02/30');
      await waitFor(() => expect(submitOf(dialog).disabled).toBe(true));
      fireEvent.click(submitOf(dialog));
      expect(createPayment).not.toHaveBeenCalled();
      expect((within(dialog).getByLabelText('担当者PIN *') as HTMLInputElement).disabled).toBe(false);

      typeDate(dialog, '2026-08-30');
      await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
    });

    it('振込: 押せず、直せば押せる', async () => {
      const dialog = await openManualPayment();
      fireEvent.click(within(dialog).getByRole('button', { name: '振込' }));
      fillCustomerAndAmount(dialog);
      fireEvent.change(within(dialog).getByLabelText('銀行名 *'), { target: { value: 'みずほ銀行' } });
      fireEvent.change(within(dialog).getByLabelText('支店名 *'), { target: { value: '厚木支店' } });
      fireEvent.change(within(dialog).getByLabelText('口座番号 *（全桁）'), { target: { value: '0012345' } });
      fireEvent.change(within(dialog).getByLabelText('口座名義（カナ） *'), { target: { value: 'カクウ タロウ' } });
      expect(submitOf(dialog).disabled).toBe(false);

      typeDate(dialog, '2026/02/30');
      await waitFor(() => expect(submitOf(dialog).disabled).toBe(true));
      fireEvent.click(submitOf(dialog));
      expect(createPayment).not.toHaveBeenCalled();

      typeDate(dialog, '2026-08-30');
      await waitFor(() => expect(submitOf(dialog).disabled).toBe(false));
    });
  });
});
