// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { CashAccountTask, CashAllowedAction, CashWorkspace } from '../types/cashControl';
import { useAuthStore } from '../stores/useAuthStore';

const workspaceHook = vi.hoisted(() => vi.fn());
const submitCountAttempt = vi.hoisted(() => vi.fn());
const startCount = vi.hoisted(() => vi.fn());
const confirmCustody = vi.hoisted(() => vi.fn());
const handoverOrderCash = vi.hoisted(() => vi.fn());
const startBaseline = vi.hoisted(() => vi.fn());
const getAdjudication = vi.hoisted(() => vi.fn());
const adjudicate = vi.hoisted(() => vi.fn());
const transfer = vi.hoisted(() => vi.fn());
const externalCash = vi.hoisted(() => vi.fn());
const reopen = vi.hoisted(() => vi.fn());
const getVarianceSettlementContext = vi.hoisted(() => vi.fn());
const settleVariance = vi.hoisted(() => vi.fn());
const getSafeFinalizeContext = vi.hoisted(() => vi.fn());
const finalizeSafe = vi.hoisted(() => vi.fn());
const settleSafeSpotCount = vi.hoisted(() => vi.fn());
const getOperators = vi.hoisted(() => vi.fn());

vi.mock('../hooks/useCashWorkspace', () => ({
  useCashWorkspace: () => workspaceHook(),
}));

vi.mock('../api/cashControl', () => ({
  cashControlApi: {
    startCount: (...args: unknown[]) => startCount(...args),
    submitCountAttempt: (...args: unknown[]) => submitCountAttempt(...args),
    confirmCustody: (...args: unknown[]) => confirmCustody(...args),
    handoverOrderCash: (...args: unknown[]) => handoverOrderCash(...args),
    startBaseline: (...args: unknown[]) => startBaseline(...args),
    getAdjudication: (...args: unknown[]) => getAdjudication(...args),
    adjudicate: (...args: unknown[]) => adjudicate(...args),
    transfer: (...args: unknown[]) => transfer(...args),
    externalCash: (...args: unknown[]) => externalCash(...args),
    reopen: (...args: unknown[]) => reopen(...args),
    getVarianceSettlementContext: (...args: unknown[]) => getVarianceSettlementContext(...args),
    settleVariance: (...args: unknown[]) => settleVariance(...args),
    getSafeFinalizeContext: (...args: unknown[]) => getSafeFinalizeContext(...args),
    finalizeSafe: (...args: unknown[]) => finalizeSafe(...args),
    settleSafeSpotCount: (...args: unknown[]) => settleSafeSpotCount(...args),
  },
}));

vi.mock('../api/statistics', () => ({
  operatorApi: {
    getAll: (...args: unknown[]) => getOperators(...args),
  },
}));

import CashWorkspacePage from './CashWorkspacePage';
import { useLayoutStore } from '../stores/useLayoutStore';

const refetch = vi.fn<() => Promise<boolean>>();

type WorkspaceHookState = {
  workspace: CashWorkspace | null;
  loading: boolean;
  refreshing: boolean;
  error: unknown | null;
  refetch: () => Promise<boolean>;
};

const workspace: CashWorkspace = {
  serverBusinessDate: '2026-08-31',
  operationalHorizon: '2026-08-01',
  primaryTask: {
    type: 'START_COUNT',
    label: '現物箱Aを空欄から点検してください',
    explanation: '注文現金の引渡しが完了しました。箱の現物だけを見て数えます。',
    target: { kind: 'ACCOUNT', accountCode: 'PURCHASE_DRAWER' },
    urgency: 'ACTION_REQUIRED',
    primaryAction: 'START_COUNT',
  },
  globalAllowedActions: ['RECORD_EXTERNAL_CASH_IN', 'TRANSFER_FROM_SAFE'],
  accounts: [
    {
      accountCode: 'PETTY_CASH',
      readiness: 'READY',
      currentCustodian: { operatorId: 8, loginCode: 'petty-8', name: '佐藤 花子' },
      nextTask: 'READY',
      allowedActions: ['RECORD_PETTY_EXPENSE', 'START_COUNT'],
      availableBalance: 142_360,
      restrictedBalance: 0,
      controlledTotal: 142_360,
    },
    {
      accountCode: 'SAFE_RESERVE',
      readiness: 'READY',
      nextTask: 'READY',
      allowedActions: ['TRANSFER_FROM_SAFE'],
      availableBalance: 4_010_000,
      restrictedBalance: 80_000,
      controlledTotal: 4_090_000,
    },
    {
      accountCode: 'PURCHASE_DRAWER',
      readiness: 'READY',
      currentCustodian: { operatorId: 7, loginCode: 'buyer-7', name: '田中 一郎' },
      nextTask: 'START_COUNT',
      allowedActions: ['INITIATE_CUSTODY', 'START_COUNT'],
      availableBalance: 2_200_000,
      restrictedBalance: 0,
      controlledTotal: 2_200_000,
    },
  ],
  outstandingCashOrders: [
    {
      slipId: 902,
      slipVersion: 4,
      slipNo: '9002',
      transactionDate: '2026-08-31',
      customerName: '丸和金属',
      fullPlate: '品川 500 あ 12-34',
      paymentMethod: 'CASH',
      status: 'PRINTED',
      amount: 280_000,
      allowedActions: ['HANDOVER_ORDER_CASH'],
    },
    {
      slipId: 901,
      slipVersion: 2,
      slipNo: '9001',
      transactionDate: '2026-08-31',
      customerName: '個人客',
      fullPlate: '横浜 330 さ 56-78',
      paymentMethod: 'CASH',
      status: 'PRINTED',
      amount: 15_500,
      allowedActions: [],
    },
  ],
  outstandingCashOrderCount: 4,
  outstandingCashOrdersTruncated: true,
  companyControlledCashTotal: 6_432_360,
  controlledTotalRedacted: false,
  canManageFunds: true,
};

function baseHook(): WorkspaceHookState {
  return {
    workspace,
    loading: false,
    refreshing: false,
    error: null,
    refetch,
  };
}

function setHook(overrides: Partial<WorkspaceHookState> = {}) {
  workspaceHook.mockReturnValue({ ...baseHook(), ...overrides });
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/cash']}>
      <CashWorkspacePage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  refetch.mockResolvedValue(true);
  getOperators.mockResolvedValue({ data: [
    { id: 7, name: '田中 一郎' },
    { id: 8, name: '佐藤 花子' },
  ] });
  getAdjudication.mockResolvedValue({
    data: {
      sessionId: 'session-admin-31',
      attempts: [1, 2, 3].map((attemptNo) => ({
        attemptId: 100 + attemptNo,
        attemptNo,
        denominations: {
          yen10000: attemptNo,
          yen5000: 0,
          yen1000: 0,
          yen500: 0,
          yen100: 0,
          yen50: 0,
          yen10: 0,
          yen5: 0,
          yen1: 0,
        },
        total: attemptNo * 10_000,
      })),
      allowedActions: ['ADJUDICATE_COUNT'],
    },
  });
  getVarianceSettlementContext.mockResolvedValue({
    data: {
      sessionId: 'variance-session-31',
      accountCode: 'PURCHASE_DRAWER',
      varianceKind: 'SHORTAGE',
      expectedTotal: 120_000,
      actualTotal: 119_000,
      absoluteVariance: 1_000,
      acceptedDenominations: {
        yen10000: 11,
        yen5000: 1,
        yen1000: 4,
        yen500: 0,
        yen100: 0,
        yen50: 0,
        yen10: 0,
        yen5: 0,
        yen1: 0,
      },
      currentCustodian: { operatorId: 7, loginCode: 'buyer-7', name: '田中 一郎' },
      allowedActions: ['SETTLE_VARIANCE'],
    },
  });
  getSafeFinalizeContext.mockResolvedValue({
    data: {
      sessionId: 'safe-session-31',
      accountCode: 'SAFE_RESERVE',
      closeMode: 'NO_VARIANCE',
      nextReviewRequired: false,
      eligibleEnvelopes: [
        { envelopeId: 71, sealNo: 'SAFE-202608-01', amount: 1_000_000 },
      ],
      allowedActions: ['APPROVE_SAFE_CLOSE'],
    },
  });
  setHook();
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  useAuthStore.setState({ operatorId: 17, operatorName: '現金担当 太郎' });
});

afterEach(cleanup);

describe('現金日結ワークスペース', () => {
  it('初回取得中は現金額を捏造せず、接続中であることを示す', () => {
    setHook({ workspace: null, loading: true });

    renderPage();

    expect(screen.getByRole('heading', { name: '今日の現金業務' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '今日の現金業務を読み込み中' })).toBeTruthy();
    expect(screen.getByText('サーバー接続中')).toBeTruthy();
    expect(screen.queryByText('¥0')).toBeNull();
  });

  it('初回取得に失敗したら再読込だけを示し、空の口座や金額を表示しない', () => {
    setHook({ workspace: null, loading: false, error: new Error('offline') });

    renderPage();

    expect(screen.getByRole('alert').textContent).toContain('現金日結データを取得できませんでした');
    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('list', { name: '3つの現金口座' })).toBeNull();
    expect(screen.queryByText(/¥/)).toBeNull();
  });

  it('サーバー業務日・操作員・唯一の主要タスク・口座と注文を受信順で表示する', () => {
    renderPage();

    expect(screen.getByText('業務日 2026年8月31日')).toBeTruthy();
    expect(screen.getByText('操作員 現金担当 太郎')).toBeTruthy();
    expect(screen.getByText('サーバー接続済み')).toBeTruthy();
    const helpLink = screen.getByRole('link', { name: '使い方' });
    expect(helpLink.getAttribute('href')).toBe('#cash-help');
    const help = screen.getByText('初めての方へ').closest('details') as HTMLDetailsElement;
    expect(help.open).toBe(false);
    fireEvent.click(helpLink);
    expect(help.open).toBe(true);
    expect(screen.getAllByRole('heading', { name: workspace.primaryTask.label })).toHaveLength(1);
    expect(screen.getByText(workspace.primaryTask.explanation)).toBeTruthy();

    expect(screen.getByText('3口座・2つの現物箱')).toBeTruthy();
    expect(screen.getByText('銀行・別財布（口座外）')).toBeTruthy();
    expect(screen.getByText('金庫・予備現金')).toBeTruthy();
    expect(screen.getByText('現物箱A・買取現金箱')).toBeTruthy();
    expect(screen.getByText('現物箱B・小口現金箱')).toBeTruthy();
    expect(screen.getByText('¥6,432,360')).toBeTruthy();

    const accountCards = within(screen.getByRole('list', { name: '3つの現金口座' }))
      .getAllByTestId('cash-workspace-account');
    expect(accountCards.map((card) => within(card).getByRole('heading', { level: 3 }).textContent))
      .toEqual(['小口現金箱', '金庫・予備現金', '買取現金箱']);
    expect(within(accountCards[0]).queryByRole('button')).toBeNull();

    const orderItems = within(screen.getByRole('list', { name: '現金手渡し待ちの注文' }))
      .getAllByRole('listitem');
    expect(orderItems.map((item) => within(item).getByRole('heading', { level: 3 }).textContent))
      .toEqual(['伝票 9002', '伝票 9001']);
    expect(orderItems[0].textContent).toContain('丸和金属');
    expect(orderItems[0].textContent).toContain('品川 500 あ 12-34');
    expect(orderItems[0].textContent).toContain('¥280,000');
    expect(screen.getByText('全4件のうち2件を表示')).toBeTruthy();

    expect(screen.getByRole('link', { name: '出納帳' }).getAttribute('href')).toBe('/ledger');
    expect(screen.getByRole('link', { name: '小口現金' }).getAttribute('href')).toBe('/petty-cash');
    expect(screen.getByRole('link', { name: '買掛金' }).getAttribute('href')).toBe('/payables');

    expect(document.body.textContent).not.toMatch(/朝の準備|日中の入出金|夜の締め|2千円|7秒|自動確定/);
  });

  it('サーバーが総額を秘匿したら会社総額・3口座・待ち注文の金額を再計算せず隠す', () => {
    setHook({
      workspace: {
        ...workspace,
        companyControlledCashTotal: undefined,
        controlledTotalRedacted: true,
      },
    });

    renderPage();

    expect(screen.getAllByText('点検中のため非表示')).toHaveLength(3);
    expect(screen.getAllByText('点検受理後に表示')).toHaveLength(3);
    expect(screen.queryByText('¥6,432,360')).toBeNull();
    expect(screen.queryByText('¥4,090,000')).toBeNull();
    expect(screen.queryByText('¥280,000')).toBeNull();
    expect(screen.queryByText('¥15,500')).toBeNull();
    expect(document.body.textContent).not.toContain('¥');
  });

  it('点検開始が記録された瞬間に、再取得が失敗しても古い金額を画面から消す', async () => {
    startCount.mockResolvedValue({
      data: {
        sessionId: 'session-local-redaction',
        nextTask: 'SUBMIT_COUNT',
        allowedActions: ['SUBMIT_COUNT'],
      },
    });
    refetch.mockResolvedValue(false);

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '点検を開始' }));
    const dialog = screen.getByRole('dialog', { name: '現金の点検' });
    fireEvent.click(within(dialog).getByRole('button', { name: '空の状態から点検を始める' }));

    await waitFor(() => expect(startCount).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
    expect(within(dialog).getAllByRole('textbox')).toHaveLength(9);
    expect(within(dialog).getByRole('alert').textContent)
      .toContain('点検は開始されましたが、画面を更新できませんでした');
    expect(document.body.textContent).not.toContain('¥');
    expect(screen.queryByText('¥280,000')).toBeNull();
    expect(screen.queryByText('¥15,500')).toBeNull();
  });

  it('主要タスクが点検開始なら48px操作から盲検点検ダイアログを開く', () => {
    renderPage();

    const start = screen.getByRole('button', { name: '点検を開始' });
    expect(start.className).toContain('min-h-12');
    fireEvent.click(start);

    expect(screen.getByRole('dialog', { name: '現金の点検' })).toBeTruthy();
    expect(screen.getByText('買取現金箱（現物箱A）を点検します')).toBeTruthy();
    expect(screen.getByText(/9金種を空欄から入力/)).toBeTruthy();
    expect(screen.queryByText('2千円')).toBeNull();
  });

  it('点検送信が完了したらサーバーのワークスペースを読み直す', async () => {
    submitCountAttempt.mockResolvedValue({
      data: {
        sessionId: 'session-31',
        closeVersionId: 71,
        nextTask: 'CLOSED',
        allowedActions: [],
      },
    });
    setHook({
      workspace: {
        ...workspace,
        primaryTask: {
          type: 'SUBMIT_COUNT',
          label: '現物箱Aの点検結果を送信してください',
          explanation: '空欄から9金種を入力します。',
          target: {
            kind: 'COUNT_SESSION',
            accountCode: 'PURCHASE_DRAWER',
            countSessionId: 'session-31',
          },
          urgency: 'ACTION_REQUIRED',
          primaryAction: 'SUBMIT_COUNT',
        },
      },
    });

    renderPage();

    fireEvent.click(screen.getByRole('button', { name: '点検結果を送信' }));
    const dialog = screen.getByRole('dialog', { name: '現金の点検' });
    within(dialog).getAllByRole('textbox').forEach((input) => {
      fireEvent.change(input, { target: { value: '0' } });
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '点検結果を送信' }));

    await waitFor(() => expect(submitCountAttempt).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
  });

  it('主要タスクが引継ぎ待ちなら対象IDを照合して受取を確認する', async () => {
    confirmCustody.mockResolvedValue({ data: { state: 'CONFIRMED' } });
    useAuthStore.setState({ operatorId: 9, operatorName: '高橋 次郎' });
    const pendingAccount: CashAccountTask = {
      ...workspace.accounts[2],
      nextTask: 'CUSTODY_PENDING',
      allowedActions: ['CONFIRM_CUSTODY'],
      pendingCustody: {
        handoverId: 'handover-31',
        outgoing: { operatorId: 7, loginCode: 'buyer-7', name: '田中 一郎' },
        incoming: { operatorId: 9, loginCode: 'buyer-9', name: '高橋 次郎' },
        initiatedAt: '2026-08-31T09:10:00Z',
      },
    };
    setHook({
      workspace: {
        ...workspace,
        primaryTask: {
          type: 'CUSTODY_PENDING',
          label: '買取現金箱の引継ぎを確認してください',
          explanation: '受取担当者がPINで確認します。',
          target: {
            kind: 'CUSTODY_HANDOVER',
            accountCode: 'PURCHASE_DRAWER',
            handoverId: 'handover-31',
          },
          urgency: 'ACTION_REQUIRED',
          primaryAction: 'CONFIRM_CUSTODY',
        },
        accounts: [workspace.accounts[0], workspace.accounts[1], pendingAccount],
      },
    });

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '引継ぎを受ける' }));
    const dialog = screen.getByRole('dialog', { name: '引継ぎの受取確認' });
    expect(dialog.textContent).toContain('渡す担当：田中 一郎');
    expect(dialog.textContent).toContain('受ける担当：高橋 次郎');
    fireEvent.change(within(dialog).getByLabelText('受取担当者のPIN'), {
      target: { value: '1234' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '受取を確認' }));

    await waitFor(() => expect(confirmCustody).toHaveBeenCalledWith(
      'handover-31',
      { pin: '1234' },
      expect.any(String),
    ));
    await waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
  });

  it('主要タスクが注文現金交付なら対象の伝票版を照合して明示的な交付画面を開く', () => {
    setHook({
      workspace: {
        ...workspace,
        primaryTask: {
          type: 'CASH_HANDOVER_OUTSTANDING',
          label: '伝票9002の現金を手渡してください',
          explanation: '実際の手渡し後に記録します。',
          target: { kind: 'CASH_ORDER', slipId: 902, slipVersion: 4 },
          urgency: 'BLOCKING',
          primaryAction: 'HANDOVER_ORDER_CASH',
        },
      },
    });

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '買取代金を手渡す' }));

    const dialog = screen.getByRole('dialog', { name: '買取代金の手渡し' });
    expect(dialog.textContent).toContain('9002');
    expect(dialog.textContent).toContain('丸和金属');
    expect(dialog.textContent).toContain('品川 500 あ 12-34');
    expect(dialog.textContent).toContain('¥280,000');
  });

  it('注文タスクの伝票版が一覧と一致しなければ操作を出さない', () => {
    setHook({
      workspace: {
        ...workspace,
        primaryTask: {
          type: 'CASH_HANDOVER_OUTSTANDING',
          label: '現金交付対象を確認してください',
          explanation: '最新情報を取得してください。',
          target: { kind: 'CASH_ORDER', slipId: 902, slipVersion: 99 },
          urgency: 'BLOCKING',
          primaryAction: 'HANDOVER_ORDER_CASH',
        },
      },
    });

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '買取代金を手渡す' }));
    expect(screen.queryByRole('dialog', { name: '買取代金の手渡し' })).toBeNull();
  });

  it('運用開始タスクは金額を入力させず担当者と理由を確認する画面を開く', async () => {
    setHook({
      workspace: {
        ...workspace,
        operationalHorizon: undefined,
        primaryTask: {
          type: 'UNINITIALIZED',
          label: '現金管理の運用開始が必要です',
          explanation: '月末かつVBA停止後に開始します。',
          target: { kind: 'WORKSPACE' },
          urgency: 'BLOCKING',
          primaryAction: 'START_BASELINE',
        },
      },
    });

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '運用開始の基準を設定' }));

    const dialog = screen.getByRole('dialog', { name: '現金管理の運用開始' });
    await waitFor(() => expect(getOperators).toHaveBeenCalledTimes(1));
    expect(dialog.textContent).toContain('現物箱Aと現物箱Bの最初の担当者');
    expect(within(dialog).queryByText(/金種.*入力/)).toBeTruthy();
    expect(within(dialog).queryByRole('textbox', { name: /金額/ })).toBeNull();
  });

  it('三回不一致の主要タスクは対象セッションを固定して管理者裁定を開く', async () => {
    setHook({
      workspace: {
        ...workspace,
        primaryTask: {
          type: 'ADMIN_ADJUDICATION_REQUIRED',
          label: '現物箱Aの3回点検を確認してください',
          explanation: '管理者がサーバー保存済みの3候補から選びます。',
          target: {
            kind: 'COUNT_SESSION',
            accountCode: 'PURCHASE_DRAWER',
            countSessionId: 'session-admin-31',
          },
          urgency: 'BLOCKING',
          primaryAction: 'VIEW_COUNT_ADJUDICATION',
        },
      },
    });

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '点検結果を管理者が確認' }));

    expect(screen.getByRole('dialog', { name: '3回点検の管理者裁定' })).toBeTruthy();
    await waitFor(() => expect(getAdjudication).toHaveBeenCalledWith('session-admin-31'));
    expect(await screen.findByLabelText('1回目の点検結果を選ぶ')).toBeTruthy();
    expect(document.body.textContent).not.toContain('2,000円');
  });

  it('差額精算の主要タスクは対象セッションを固定してサーバー精算情報を開く', async () => {
    setHook({
      workspace: {
        ...workspace,
        primaryTask: {
          type: 'VARIANCE_SETTLEMENT_REQUIRED',
          label: '買取現金箱の差額を精算してください',
          explanation: '管理者が現物の不足を補填します。',
          target: {
            kind: 'COUNT_SESSION',
            accountCode: 'PURCHASE_DRAWER',
            countSessionId: 'variance-session-31',
          },
          urgency: 'BLOCKING',
          primaryAction: 'SETTLE_VARIANCE',
        },
      },
    });

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '差異を処理' }));

    expect(screen.getByRole('dialog', { name: '現金差額の精算' })).toBeTruthy();
    await waitFor(() => expect(getVarianceSettlementContext).toHaveBeenCalledWith('variance-session-31'));
    expect(await screen.findByText('不足')).toBeTruthy();
  });

  it('SAFE管理者承認の主要タスクは対象セッションを固定してサーバー封印一覧を開く', async () => {
    setHook({
      workspace: {
        ...workspace,
        primaryTask: {
          type: 'SAFE_ADMIN_APPROVAL_REQUIRED',
          label: '金庫の月末確定を管理者が承認してください',
          explanation: '点検開始時に固定した封印現金を現物照合します。',
          target: {
            kind: 'COUNT_SESSION',
            accountCode: 'SAFE_RESERVE',
            countSessionId: 'safe-session-31',
          },
          urgency: 'BLOCKING',
          primaryAction: 'APPROVE_SAFE_CLOSE',
        },
      },
    });

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '金庫締めを承認' }));

    expect(screen.getByRole('dialog', { name: 'SAFE月末確定' })).toBeTruthy();
    await waitFor(() => expect(getSafeFinalizeContext).toHaveBeenCalledWith('safe-session-31'));
    expect(await screen.findByText('SAFE-202608-01')).toBeTruthy();
  });

  it('服务器が対象口座に許可したときだけ金庫から現物箱への9金種移動を開く', () => {
    const purchase = {
      ...workspace.accounts[2],
      allowedActions: ['INITIATE_CUSTODY', 'START_COUNT', 'TRANSFER_FROM_SAFE'] as CashAllowedAction[],
    };
    setHook({
      workspace: {
        ...workspace,
        accounts: [workspace.accounts[0], workspace.accounts[1], purchase],
      },
    });

    renderPage();
    const purchaseCard = screen.getAllByTestId('cash-workspace-account')[2];
    fireEvent.click(within(purchaseCard).getByRole('button', { name: '金庫から現金箱へ移す' }));

    const dialog = screen.getByRole('dialog', { name: '金庫から現金箱へ移す' });
    expect(dialog.textContent).toContain('金庫・予備現金');
    expect(dialog.textContent).toContain('買取現金箱（現物箱A）');
    expect(within(dialog).getAllByRole('textbox')).toHaveLength(10);
    expect(dialog.textContent).not.toMatch(/2千円|2,000円/);
  });

  // V72 実査。大王の裁定 2026-09-01「盘点以后就要立刻输入新现金数」——
  // 月末を待たずに金庫を数えられること、そしてそれが「今日やること」の顔をしないこと。
  it('金庫はサーバーが許可したとき、今日やることでなくてもカードから数え始められる', () => {
    const safe = {
      ...workspace.accounts[1],
      allowedActions: ['START_COUNT', 'TRANSFER_FROM_SAFE'] as CashAllowedAction[],
    };
    setHook({
      workspace: {
        ...workspace,
        accounts: [workspace.accounts[0], safe, workspace.accounts[2]],
      },
    });

    renderPage();
    const safeCard = screen.getAllByTestId('cash-workspace-account')[1];
    fireEvent.click(within(safeCard).getByRole('button', { name: '点検を開始' }));

    const dialog = screen.getByRole('dialog', { name: '現金の点検' });
    expect(dialog.textContent).toContain('金庫・予備現金');
  });

  it('現物箱のカードには点検ボタンを出さない（主要タスクが順番に数えさせるので二重になる）', () => {
    const petty = {
      ...workspace.accounts[0],
      allowedActions: ['RECORD_PETTY_EXPENSE', 'START_COUNT'] as CashAllowedAction[],
    };
    setHook({
      workspace: {
        ...workspace,
        accounts: [petty, workspace.accounts[1], workspace.accounts[2]],
      },
    });

    renderPage();
    const pettyCard = screen.getAllByTestId('cash-workspace-account')[0];
    expect(within(pettyCard).queryByRole('button', { name: '点検を開始' })).toBeNull();
  });

  // ブラウザ実測で踏んだ穴（2026-09-01）。後端は SETTLE_SAFE_SPOT_COUNT を出していたのに、
  // 主要タスクが現金手渡しだったので画面のどこにもボタンが無く、数え終えた金庫が
  // COUNTING のまま誰にも確定できなかった＝その間ずっと金庫の収付が止まる。
  it('主要タスクが金庫以外でも、数え終えた金庫はカードから確定できる', () => {
    const safe: CashAccountTask = {
      ...workspace.accounts[1],
      nextTask: 'SAFE_ADMIN_APPROVAL_REQUIRED',
      allowedActions: ['SETTLE_SAFE_SPOT_COUNT'] as CashAllowedAction[],
      activeCountSession: {
        sessionId: 'spot-session-77',
        attemptCount: 2,
        nextTask: 'SAFE_ADMIN_APPROVAL_REQUIRED',
        allowedActions: ['SETTLE_SAFE_SPOT_COUNT'] as CashAllowedAction[],
      },
    };
    setHook({
      workspace: {
        ...workspace,
        // 主要タスクは金庫を向いていない（現金手渡しが先に立つ実際の状態）
        accounts: [workspace.accounts[0], safe, workspace.accounts[2]],
      },
    });

    renderPage();
    const safeCard = screen.getAllByTestId('cash-workspace-account')[1];
    fireEvent.click(within(safeCard).getByRole('button', { name: '実査を確定する' }));

    expect(screen.getByRole('dialog', { name: '金庫の実査を確定' })).toBeTruthy();
  });

  it('月中に数え終えた金庫は実査として確定でき、月末確定の画面は開かない', () => {
    setHook({
      workspace: {
        ...workspace,
        primaryTask: {
          type: 'SAFE_ADMIN_APPROVAL_REQUIRED',
          label: '金庫・予備現金の実査を確定してください',
          explanation: '数えた金額で帳簿を更新します。月次の締めは行いません。',
          target: {
            kind: 'COUNT_SESSION',
            accountCode: 'SAFE_RESERVE',
            countSessionId: 'spot-session-42',
          },
          urgency: 'ACTION_REQUIRED',
          primaryAction: 'SETTLE_SAFE_SPOT_COUNT',
        },
      },
    });

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '実査を確定する' }));

    expect(screen.getByRole('dialog', { name: '金庫の実査を確定' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'SAFE月末確定' })).toBeNull();
    expect(getSafeFinalizeContext).not.toHaveBeenCalled();
  });

  it('締め済み口座にサーバーが許可したときだけ確定版を固定して再開画面を開く', () => {
    const closedPurchase: CashAccountTask = {
      ...workspace.accounts[2],
      nextTask: 'CLOSED',
      allowedActions: ['REOPEN_CLOSE'],
      activeClose: {
        closeVersionId: 731,
        revision: 2,
        state: 'CLOSED',
        closedAt: '2026-08-31T12:00:00Z',
      },
    };
    setHook({
      workspace: {
        ...workspace,
        accounts: [workspace.accounts[0], workspace.accounts[1], closedPurchase],
      },
    });

    renderPage();
    const purchaseCard = screen.getAllByTestId('cash-workspace-account')[2];
    fireEvent.click(within(purchaseCard).getByRole('button', { name: '締めを再開' }));

    const dialog = screen.getByRole('dialog', { name: '締め済み期間を再開' });
    expect(dialog.textContent).toContain('買取現金箱（現物箱A）');
    expect(dialog.textContent).toContain('確定版 #731');
    expect(dialog.textContent).toContain('再点検と再締めが必要');
  });

  it('既存業務画面で行う主要操作は、黙って消さず明確なリンクを出す', () => {
    setHook({
      workspace: {
        ...workspace,
        primaryTask: {
          type: 'READY',
          label: '小口経費を記録してください',
          explanation: '小口現金画面で経費内容を入力します。',
          target: { kind: 'ACCOUNT', accountCode: 'PETTY_CASH' },
          urgency: 'ACTION_REQUIRED',
          primaryAction: 'RECORD_PETTY_EXPENSE',
        },
      },
    });

    renderPage();

    expect(screen.getByRole('heading', { name: '小口経費を記録してください' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '小口経費を記録' }).getAttribute('href'))
      .toBe('/petty-cash');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('三つの現金口座がそろわない応答は書込を止め、明確な阻断理由を表示する', () => {
    setHook({
      workspace: {
        ...workspace,
        accounts: workspace.accounts.slice(0, 2),
      },
    });

    renderPage();

    expect(screen.getByRole('alert').textContent).toContain('三つの現金口座を確認できません');
    const primaryAction = screen.getByRole('button', { name: '点検を開始' }) as HTMLButtonElement;
    expect(primaryAction.disabled).toBe(true);
    expect(screen.queryByRole('list', { name: '3つの現金口座' })).toBeNull();
  });

  it('更新失敗時は旧データを残し、接続注意と手動更新を表示する', () => {
    setHook({ error: new Error('refresh failed') });

    renderPage();

    expect(screen.getByRole('alert').textContent).toContain('前回取得した内容を表示しています');
    expect(screen.getByText('サーバー接続要確認')).toBeTruthy();
    expect(screen.getByText('¥6,432,360')).toBeTruthy();
    const disabledAction = screen.getByRole('button', { name: '点検を開始' }) as HTMLButtonElement;
    expect(disabledAction.disabled).toBe(true);
    expect(screen.getByText('最新状態を確認できません。再読み込み後に操作できます。')).toBeTruthy();
    const refresh = screen.getByRole('button', { name: '最新情報に更新' });
    expect(refresh.className).toContain('min-h-12');
    fireEvent.click(refresh);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('再取得中は更新操作を無効にして連打させない', () => {
    setHook({ refreshing: true });

    renderPage();

    const refresh = screen.getByRole('button', { name: '更新中' }) as HTMLButtonElement;
    expect(refresh.disabled).toBe(true);
    fireEvent.click(refresh);
    expect(refetch).not.toHaveBeenCalled();
  });
});
