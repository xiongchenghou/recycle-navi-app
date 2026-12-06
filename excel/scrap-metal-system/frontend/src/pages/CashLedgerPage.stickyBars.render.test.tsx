// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CashLedgerPage from './CashLedgerPage';
import { cashApi } from '../api/cashManagement';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { CashLedgerEntry, DailyCashSummary } from '../types';

/**
 * 大王 2026-09-02「明細まで下げると日付が選べない・合計が見えない」への回答の配線試験。
 *
 * <p>2026-11-02 裁定 178〔仮番〕から、日付ナビと合計は表の枠の<b>顶栏</b>（表の外・表だけが滑る）に居る。
 * 文言の有無だけでなく「その要素が顶栏の中に居るか」まで見る —
 * 誰かが合計を表の下や別の帯へ動かしても文言だけのテストは緑のままになる。</p>
 */
vi.mock('../api/payLater', () => ({ payLaterApi: { summary: vi.fn(() => Promise.resolve({ data: { dueToday: 0, overdue: 0 } })) } }));

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getLedgerEntries: vi.fn(),
    getDailySummary: vi.fn(),
    getLedgerMisfiled: vi.fn(),
    getLedgerPending: vi.fn(() => Promise.resolve({ data: [] })),
    getUnconfirmedSalesPartnerPurchases: vi.fn(),
  },
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const getLedgerEntries = vi.mocked(cashApi.getLedgerEntries);
const getDailySummary = vi.mocked(cashApi.getDailySummary);
const getLedgerMisfiled = vi.mocked(cashApi.getLedgerMisfiled);
const getUnconfirmedSalesPartnerPurchases = vi.mocked(cashApi.getUnconfirmedSalesPartnerPurchases);

const entry: CashLedgerEntry = {
  id: 1,
  entryDate: '2026-08-18',
  slipId: 91,
  slipNo: 41001,
  customerName: '田中商店',
  plateNo: '品川 1234',
  amount: 12_000,
  operatorName: '熊田',
  confirmedAt: '2026-08-18T10:15:00+09:00',
  paymentMethod: 'CASH',
};

const summary: DailyCashSummary = {
  date: '2026-08-18',
  totalDeposits: 0,
  totalSlipPayments: 12_000,
  totalCashSlipPayments: 12_000,
  totalCashPayablePayments: 0,
  totalExpenses: 0,
  ledgerCount: 1,
  expectedRemaining: -12_000,
  cashCount: null,
};

async function renderAt(path: string) {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <CashLedgerPage />
      </MemoryRouter>
    );
  });
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  getLedgerEntries.mockResolvedValue({ data: [entry] } as never);
  getDailySummary.mockResolvedValue({ data: summary } as never);
  getLedgerMisfiled.mockResolvedValue({ data: [] } as never);
  getUnconfirmedSalesPartnerPurchases.mockResolvedValue({ data: [] } as never);
});

afterEach(() => cleanup());

describe('貼付き日付ナビ（大王 2026-09-02）', () => {
  it('日/月の切替ボタンは重複せず1つずつだけ存在する（PageHeader へ二重で残していない）', async () => {
    await renderAt('/ledger?date=2026-08-18');

    expect(screen.getAllByRole('button', { name: '月' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: '日' })).toHaveLength(1);
  });

  it('日付ナビは顶栏の中にあり、表の滑る領域の外にある', async () => {
    await renderAt('/ledger?date=2026-08-18');

    const dayButton = screen.getByRole('button', { name: '日' });
    expect(dayButton.closest('[data-testid="ledger-top-bar"]')).toBeTruthy();
    expect(dayButton.closest('[data-testid="ledger-book-region"]')).toBeNull();
    expect(screen.getByTestId('ledger-date-button').closest('[data-testid="ledger-top-bar"]')).toBeTruthy();
  });
});

describe('合計は顶栏の右端（大王「合計は下じゃなくて上の固定ナビに」2026-09-02）', () => {
  it('いま画面に出ている行の合計金額が顶栏に出る', async () => {
    await renderAt('/ledger?date=2026-08-18');

    const total = screen.getByTestId('ledger-total');
    expect(total.textContent).toContain('¥12,000');
    expect(total.closest('[data-testid="ledger-top-bar"]')).toBeTruthy();
    expect(total.closest('[data-testid="ledger-top-bar"]')).toBe(
      screen.getByRole('button', { name: '日' }).closest('[data-testid="ledger-top-bar"]'),
    );
  });

  it('検索で絞り込むと、合計も絞り込んだ分だけに変わり「N件中 M件」になる', async () => {
    await renderAt('/ledger?date=2026-08-18');

    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('伝票No・お名前・車番・品目'), {
        target: { value: 'ヒットしない検索語' },
      });
    });

    const total = screen.getByTestId('ledger-total');
    expect(total.textContent).toContain('¥0');
    expect(total.textContent).toContain('1件中 0件');
  });
});

describe('全画面表示中も日付ナビと合計が消えない（大王「全画面にした時にこの2つが消える」2026-09-02）', () => {
  it('全画面は同じ枠を画面いっぱいにするだけ — 日付ナビと合計は 1 つのまま全画面の中に居る', async () => {
    await renderAt('/ledger?date=2026-08-18');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '出納帳テーブルを全画面で表示' }));
    });

    const book = screen.getByTestId('ledger-book');
    expect(book.className).toContain('fixed');
    expect(screen.getAllByRole('button', { name: '日' })).toHaveLength(1);
    expect(book.contains(screen.getByRole('button', { name: '日' }))).toBe(true);
    expect(book.contains(screen.getByTestId('ledger-total'))).toBe(true);

    // Esc で戻る（上にモーダルが無いとき）
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.getByTestId('ledger-book').className).not.toContain('fixed');
  });
});
