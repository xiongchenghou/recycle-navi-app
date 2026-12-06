// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { CashManagerOverview } from '../types/cashControl';
import { useAuthStore } from '../stores/useAuthStore';

const overviewHook = vi.hoisted(() => vi.fn());

vi.mock('../hooks/useCashManagerOverview', () => ({
  useCashManagerOverview: () => overviewHook(),
}));

import CashOverviewPage from './CashOverviewPage';
import { useLayoutStore } from '../stores/useLayoutStore';

const refetch = vi.fn<() => Promise<void>>();

type ManagerOverviewHookState = {
  overview: CashManagerOverview | null;
  loading: boolean;
  refreshing: boolean;
  error: unknown | null;
  refetch: () => Promise<void>;
};

const managerOverview: CashManagerOverview = {
  workspace: {
    serverBusinessDate: '2026-08-31',
    operationalHorizon: '2026-08-01',
    primaryTask: {
      type: 'CUSTODY_PENDING',
      label: '現物箱Aの交接を確認してください',
      explanation: '受取担当者の確認を待っています。',
      target: {
        kind: 'CUSTODY_HANDOVER',
        accountCode: 'PURCHASE_DRAWER',
        handoverId: 'handover-31',
      },
      urgency: 'BLOCKING',
      primaryAction: 'CONFIRM_CUSTODY',
    },
    globalAllowedActions: ['RECORD_EXTERNAL_CASH_IN', 'TRANSFER_FROM_SAFE'],
    accounts: [
      {
        accountCode: 'PETTY_CASH',
        readiness: 'READY',
        currentPeriod: {
          periodId: 33,
          periodStart: '2026-08-31',
          periodEnd: '2026-08-31',
          state: 'OPEN',
        },
        currentCustodian: { operatorId: 8, loginCode: 'petty-8', name: '佐藤 花子' },
        nextTask: 'START_COUNT',
        allowedActions: ['START_COUNT', 'INITIATE_CUSTODY'],
        availableBalance: 142_360,
        restrictedBalance: 0,
        controlledTotal: 142_360,
      },
      {
        accountCode: 'SAFE_RESERVE',
        readiness: 'READY',
        nextTask: 'READY',
        allowedActions: ['VIEW_ENVELOPE', 'UNKNOWN_ACTION' as never],
        availableBalance: 4_010_000,
        restrictedBalance: 80_000,
        controlledTotal: 4_090_000,
        variance: { varianceCaseId: 701, kind: 'OVERAGE', state: 'ENVELOPE_SEALED' },
      },
      {
        accountCode: 'PURCHASE_DRAWER',
        readiness: 'READY',
        currentCustodian: { operatorId: 7, loginCode: 'buyer-7', name: '田中 一郎' },
        pendingCustody: {
          handoverId: 'handover-31',
          outgoing: { operatorId: 7, loginCode: 'buyer-7', name: '田中 一郎' },
          incoming: { operatorId: 9, loginCode: 'buyer-9', name: '鈴木 次郎' },
          initiatedAt: '2026-08-31T17:40:00+09:00',
        },
        nextTask: 'CUSTODY_PENDING',
        allowedActions: ['CONFIRM_CUSTODY', 'EMERGENCY_CUSTODY_TAKEOVER'],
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
  },
  anomalies: [
    { code: 'CUSTODY_PENDING', severity: 'WARNING', accountCode: 'PURCHASE_DRAWER', detectedAt: '2026-08-31T17:58:00+09:00' },
    { code: 'VARIANCE_OPEN', severity: 'CRITICAL', accountCode: 'PETTY_CASH', detectedAt: '2026-08-31T17:59:00+09:00' },
  ],
  envelopes: [
    {
      envelopeId: 81,
      varianceCaseId: 701,
      sealNo: 'SEAL-0081',
      amount: 80_000,
      currentState: 'SEALED',
      sealedBy: { operatorId: 3, loginCode: 'admin-3', name: '管理 三郎' },
      sealedAt: '2026-08-30T19:00:00+09:00',
    },
  ],
  recentEvents: [
    { eventId: 1002, eventType: 'TRANSFER', accountCode: 'PETTY_CASH', signedAmount: 50_000, occurredAt: '2026-08-31T16:00:00+09:00' },
  ],
  varianceQueue: [
    { varianceCaseId: 702, kind: 'SHORTAGE', state: 'OPEN' },
    { varianceCaseId: 701, kind: 'OVERAGE', state: 'ENVELOPE_SEALED' },
  ],
  varianceQueueTruncated: true,
};

function setHook(overrides: Partial<ManagerOverviewHookState> = {}) {
  overviewHook.mockReturnValue({ ...baseHook(), ...overrides });
}

function baseHook(): ManagerOverviewHookState {
  return {
    overview: managerOverview,
    loading: false,
    refreshing: false,
    error: null,
    refetch,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/cash/overview']}>
      <CashOverviewPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ operatorId: 3, operatorName: '管理 三郎', role: 'ADMIN' });
  refetch.mockResolvedValue();
  setHook();
});

afterEach(cleanup);

describe('現金管理サマリー', () => {
  it('初回取得中は管理数値を捏造せず読み込み状態を示す', () => {
    setHook({ overview: null, loading: true });

    renderPage();

    expect(screen.getByRole('heading', { name: '現金管理サマリー' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '現金管理サマリーを読み込み中' })).toBeTruthy();
    expect(screen.queryByText('¥0')).toBeNull();
  });

  it('初回取得に失敗したら再試行だけを提示し、空の管理データを表示しない', () => {
    setHook({ overview: null, loading: false, error: new Error('offline') });

    renderPage();

    expect(screen.getByRole('alert').textContent).toContain('現金管理データを取得できませんでした');
    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('list', { name: '3つの現金口座' })).toBeNull();
  });

  it('問題・3口座・現金手渡し待ちをサーバー配列の順序どおりに表示する', () => {
    renderPage();

    expect(screen.getAllByText('業務日 2026年8月31日')).toHaveLength(2);
    expect(screen.getByText('閲覧中 管理 三郎')).toBeTruthy();
    expect(screen.getByText('帳簿上の現金合計').parentElement?.textContent)
      .toContain('¥6,432,360');

    const anomalyItems = within(screen.getByRole('list', { name: '要対応・問題キュー' }))
      .getAllByRole('listitem');
    expect(anomalyItems.map((item) => item.textContent)).toEqual([
      expect.stringContaining('担当引継ぎが完了していません'),
      expect.stringContaining('未解決の現金差額があります'),
    ]);
    expect(screen.queryByText('CUSTODY_PENDING')).toBeNull();
    expect(screen.queryByText('VARIANCE_OPEN')).toBeNull();
    expect(screen.getByText('注意')).toBeTruthy();
    expect(screen.getByText('至急確認')).toBeTruthy();
    expect(anomalyItems[0].textContent).toContain('担当引継ぎが完了していません');
    expect(anomalyItems[1].textContent).toContain('未解決の現金差額があります');

    const globalActions = within(screen.getByRole('list', {
      name: '管理画面のサーバー許可操作',
    })).getAllByRole('listitem');
    expect(globalActions.map((item) => item.textContent)).toEqual([
      '銀行・別財布から入れる',
      '金庫から現金箱へ移す',
    ]);

    const accountItems = within(screen.getByRole('list', { name: '3つの現金口座' }))
      .getAllByTestId('cash-account-summary');
    expect(accountItems.map((item) => within(item).getByRole('heading', { level: 3 }).textContent)).toEqual([
      '小口現金箱（現物箱B）',
      '金庫・予備現金',
      '買取現金箱（現物箱A）',
    ]);
    expect(accountItems[1].textContent).toContain('使用可能残高（帳簿）¥4,010,000');
    expect(accountItems[1].textContent).toContain('封印中・使用制限¥80,000');
    expect(accountItems[0].textContent).toContain('状態操作可能');
    expect(accountItems[0].textContent).toContain('締め期間業務中');
    expect(accountItems[2].textContent).toContain('渡す担当：田中 一郎');
    expect(accountItems[2].textContent).toContain('受ける担当：鈴木 次郎');

    const actionItems = within(within(accountItems[0]).getByRole('list', {
      name: '小口現金箱（現物箱B）のサーバー許可操作',
    })).getAllByRole('listitem');
    expect(actionItems.map((item) => item.textContent)).toEqual(['点検を開始', '担当を引き継ぐ']);
    expect(within(accountItems[0]).queryByRole('button')).toBeNull();
    expect(within(accountItems[1]).getByText('操作内容を表示できません（更新が必要）')).toBeTruthy();
    expect(screen.queryByText('UNKNOWN_ACTION')).toBeNull();

    const orderItems = within(screen.getByRole('list', { name: '現金手渡し待ち' }))
      .getAllByRole('listitem');
    expect(orderItems.map((item) => within(item).getByRole('heading', { level: 3 }).textContent)).toEqual([
      '伝票 9002',
      '伝票 9001',
    ]);
    expect(orderItems[0].textContent).toContain('品川 500 あ 12-34');
    expect(orderItems[0].textContent).toContain('印刷済み・手渡し待ち');
    expect(screen.getByText('金庫から現金箱へ移動')).toBeTruthy();
    expect(screen.getByText('全4件（表示は先頭2件）')).toBeTruthy();
  });

  it('一時精算済み差額は日結完了と後日確認を分け、調査先を示す', () => {
    setHook({
      overview: {
        ...managerOverview,
        anomalies: [{
          code: 'VARIANCE_TEMP_SETTLED',
          severity: 'WARNING',
          accountCode: 'PURCHASE_DRAWER',
          detectedAt: '2026-08-31T19:00:00+09:00',
        }],
        varianceQueue: [{ varianceCaseId: 703, kind: 'SHORTAGE', state: 'TEMP_SETTLED' }],
      },
    });

    renderPage();

    expect(screen.getByText('日結済み・差額の後日確認が残っています')).toBeTruthy();
    expect(screen.getByText(/今日の日結は完了しています/)).toBeTruthy();
    expect(screen.getByRole('link', { name: '出納帳で履歴を確認' }).getAttribute('href'))
      .toBe('/ledger');
    expect(screen.getByText('日結済み・後日確認')).toBeTruthy();
  });

  it('更新失敗時は旧データを残し、手動更新の状態と48px操作領域を示す', () => {
    setHook({ error: new Error('refresh failed') });

    renderPage();

    expect(screen.getByRole('alert').textContent).toContain('前回取得した内容を表示しています');
    expect(screen.getByText('¥6,432,360')).toBeTruthy();
    const refresh = screen.getByRole('button', { name: '最新情報に更新' });
    expect(refresh.className).toContain('min-h-12');
    fireEvent.click(refresh);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('空配列と管理総額の秘匿をそのまま伝え、履歴は出納帳へ案内する', () => {
    setHook({
      overview: {
        ...managerOverview,
        workspace: {
          ...managerOverview.workspace,
          accounts: [],
          outstandingCashOrders: [],
          outstandingCashOrderCount: 0,
          outstandingCashOrdersTruncated: false,
          companyControlledCashTotal: undefined,
          controlledTotalRedacted: true,
        },
        anomalies: [],
        envelopes: [],
        recentEvents: [],
        varianceQueue: [],
        varianceQueueTruncated: false,
      },
    });

    renderPage();

    expect(screen.getByText('点検中のため非表示')).toBeTruthy();
    expect(screen.getByText('現在、管理者の確認が必要な問題はありません')).toBeTruthy();
    expect(screen.getByText('口座情報はありません')).toBeTruthy();
    expect(screen.getByText('現金手渡し待ちはありません')).toBeTruthy();
    expect(screen.getByRole('link', { name: '出納帳で全履歴を見る' }).getAttribute('href')).toBe('/ledger');
  });

  it('再取得中は操作を無効にして連打させない', () => {
    setHook({ refreshing: true });

    renderPage();

    const refresh = screen.getByRole('button', { name: '更新中' }) as HTMLButtonElement;
    expect(refresh.disabled).toBe(true);
    fireEvent.click(refresh);
    expect(refetch).not.toHaveBeenCalled();
  });
});
