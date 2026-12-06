// @vitest-environment jsdom
/**
 * 出納帳 /ledger（大王 2026-10-09 D 草稿承認）:
 *  ① 期間の無い入口は「日＝今日（JST の業務日）」。明示した ym/date の深いリンクはそのまま。
 *  ② 後日払いの横幅・式の帯・未記入一覧・統計は顶栏の芯片に畳み、押した物だけ表の上に浮かせて開く
 *     （2026-11-02 裁定 178〔仮番〕：40px の摘要条を顶栏へ統合・開閉は記憶しない・表は 1px も動かない＝裁定 111）。
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { cashApi } from '../api/cashManagement';
import { payLaterApi } from '../api/payLater';
import { slipApi } from '../api/slips';
import type { CashLedgerEntry, DailyCashSummary } from '../types';
import CashLedgerPage from './CashLedgerPage';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getLedgerEntries: vi.fn(),
    getDailySummary: vi.fn(),
    getDeposits: vi.fn(),
    getLedgerDailyTotals: vi.fn(),
    getLedgerProductSummary: vi.fn(),
    getLedgerQuantitySummary: vi.fn(() => Promise.resolve({ data: { quantityBreakdown: { quantities: [], unknownUnitRows: 0, missingDetailSlips: 0 }, unitAverages: [], excludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: 0 } } })),
    getLedgerMisfiled: vi.fn(),
    getLedgerPending: vi.fn(),
    getUnconfirmedSalesPartnerPurchases: vi.fn(),
  },
}));
vi.mock('../api/payLater', () => ({ payLaterApi: { summary: vi.fn() } }));
vi.mock('../api/slips', () => ({ slipApi: { searchPaged: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const entry: CashLedgerEntry = {
  id: 7, entryDate: '2026-10-09', slipId: 91, slipNo: 41001, customerName: '田中商店', plateNo: '品川 1234',
  amount: 12_000, operatorName: '熊田', confirmedAt: '2026-10-09T10:15:00+09:00', paymentMethod: 'CASH',
};
const summary: DailyCashSummary = {
  date: '2026-10-09', totalDeposits: 0, totalSlipPayments: 12_000, totalCashSlipPayments: 12_000,
  totalCashPayablePayments: 0, totalExpenses: 0, ledgerCount: 1, expectedRemaining: -12_000, cashCount: null,
} as DailyCashSummary;
const pendingSlip = {
  id: 501, slipNo: 50231, customerName: '山田商会', plateNo: '0001', totalAmount: 38_200,
  status: 'PRINTED', slipType: 'PURCHASE', printedAt: '2026-10-07T16:42:00+09:00',
};

function Probe() {
  const l = useLocation();
  return <output data-testid="loc">{`${l.pathname}${l.search}`}</output>;
}
async function renderAt(path: string) {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <Probe />
        <Routes>
          <Route path="/ledger" element={<CashLedgerPage />} />
          <Route path="/pay-later" element={<div>未払い一覧ページ</div>} />
        </Routes>
      </MemoryRouter>
    );
  });
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
    clear: () => storage.clear(),
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-09T03:00:00+09:00')); // JST 3 時 = UTC では前日 18 時
  vi.mocked(cashApi.getLedgerEntries).mockResolvedValue({ data: [entry] } as never);
  vi.mocked(cashApi.getDailySummary).mockResolvedValue({ data: summary } as never);
  vi.mocked(cashApi.getDeposits).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerDailyTotals).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerProductSummary).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerMisfiled).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerPending).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getUnconfirmedSalesPartnerPurchases).mockResolvedValue({ data: [] } as never);
  vi.mocked(payLaterApi.summary).mockResolvedValue({ data: { dueToday: 0, overdue: 0 } } as never);
  vi.mocked(slipApi.searchPaged).mockResolvedValue({ data: { total: 0, page: 0, size: 200, totalPages: 0, list: [] } } as never);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('① 入口は「日＝今日（JST）」', () => {
  it('期間の無い /ledger は今日の単日で取りに行く（dateTo を付けない）。URL にも今日が書き戻る', async () => {
    await renderAt('/ledger');
    expect(cashApi.getLedgerEntries).toHaveBeenCalledWith('2026-10-09', undefined);
    expect(cashApi.getDailySummary).toHaveBeenCalledWith('2026-10-09', undefined);
    expect(screen.getByTestId('loc').textContent).toBe('/ledger?date=2026-10-09');
    expect(screen.getByRole('button', { name: '日' }).getAttribute('aria-pressed')).toBe('true');
  });
  it('🔴 月を明示した深いリンク（?ym=）は月のまま・日へ書き換えない', async () => {
    await renderAt('/ledger?ym=2026-08');
    expect(cashApi.getLedgerEntries).toHaveBeenCalledWith('2026-08-01', '2026-08-31');
    expect(screen.getByTestId('loc').textContent).toBe('/ledger?ym=2026-08');
  });
  it('日を明示した深いリンクもそのまま', async () => {
    await renderAt('/ledger?date=2026-08-18');
    expect(cashApi.getLedgerEntries).toHaveBeenCalledWith('2026-08-18', undefined);
  });
});

describe('② 摘要条（40px 1 行・押した物だけ原位展開）', () => {
  it('入口では表が見え、横幅・式の帯・統計は畳まれている（旧 PayLaterBanner の縦積みは無い）', async () => {
    vi.mocked(payLaterApi.summary).mockResolvedValue({ data: { dueToday: 1, overdue: 2 } } as never);
    await renderAt('/ledger');
    const top = screen.getByTestId('ledger-top-bar');
    expect(top.className).toContain('h-12');
    expect(screen.getByText('41001')).toBeTruthy(); // 表
    expect(screen.queryByTestId('pay-later-banner')).toBeNull(); // 旧横幅は無い
    expect(screen.queryByText('繰 越')).toBeNull(); // 式の帯は畳む
    expect(screen.queryByTestId('ledger-overlay')).toBeNull();
    // 顶栏の中に 後日払い／算式／未記入／統計 が居る（機能は落ちていない）
    expect(top.textContent).toContain('後日払い');
    expect(top.textContent).toContain('期限切れ 2 件');
    expect(top.contains(screen.getByTestId('ledger-strip-formula'))).toBe(true);
    expect(top.contains(screen.getByTestId('ledger-strip-pending'))).toBe(true);
    expect(top.contains(screen.getByTestId('ledger-strip-stats'))).toBe(true);
    // 件数があるときだけ出る後日払いは、常設の芯片より後ろ（出入りで左が動かない・裁定 111）
    const chips = screen.getByTestId('ledger-chips');
    const order = [...chips.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid'));
    expect(order.indexOf('ledger-strip-paylater')).toBeGreaterThan(order.indexOf('ledger-strip-stats'));
  });

  it('後日払いチップは未払い一覧へ（旧横幅と同じ行き先）。0 件なら出ない', async () => {
    vi.mocked(payLaterApi.summary).mockResolvedValue({ data: { dueToday: 0, overdue: 3 } } as never);
    await renderAt('/ledger');
    await act(async () => { fireEvent.click(screen.getByTestId('ledger-strip-paylater')); });
    expect(screen.getByText('未払い一覧ページ')).toBeTruthy();
    cleanup();
    vi.mocked(payLaterApi.summary).mockResolvedValue({ data: { dueToday: 0, overdue: 0 } } as never);
    await renderAt('/ledger');
    expect(screen.queryByTestId('ledger-strip-paylater')).toBeNull();
  });

  it('算式チップを押すと式の帯と説明句が表の上に浮いて開き、もう一度で閉じる（表の位置は変わらない）', async () => {
    await renderAt('/ledger');
    const chip = screen.getByTestId('ledger-strip-formula');
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    const overlay = screen.getByTestId('ledger-overlay');
    expect(overlay.className).toContain('absolute'); // 浮層＝表を押し下げない
    expect(overlay.contains(screen.getByTestId('ledger-strip-formula-panel'))).toBe(true);
    expect(screen.getByText('繰 越')).toBeTruthy();
    expect(screen.getByText(/この統計は出納帳に記入済み/)).toBeTruthy();
    fireEvent.click(chip);
    expect(screen.queryByTestId('ledger-strip-formula-panel')).toBeNull();
  });

  it('浮層は外側を押すか Esc で閉じる。開閉は記憶しない（次に入ると畳んだまま）', async () => {
    await renderAt('/ledger');
    fireEvent.click(screen.getByTestId('ledger-strip-formula'));
    expect(screen.getByTestId('ledger-overlay')).toBeTruthy();
    fireEvent.mouseDown(screen.getByText('41001'));
    expect(screen.queryByTestId('ledger-overlay')).toBeNull();
    fireEvent.click(screen.getByTestId('ledger-strip-formula'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('ledger-overlay')).toBeNull();
    fireEvent.click(screen.getByTestId('ledger-strip-formula'));
    cleanup();
    await renderAt('/ledger');
    expect(screen.queryByTestId('ledger-overlay')).toBeNull();
  });

  it('未記入が 1 件以上: 赤いチップ（件数）→ 押すと一覧が開き、行は取引履歴へ。0 件は緑「未記入なし ✓」で押せない', async () => {
    vi.mocked(cashApi.getLedgerPending).mockResolvedValue({ data: [pendingSlip] } as never);
    await renderAt('/ledger');
    const chip = screen.getByTestId('ledger-strip-pending');
    expect(chip.textContent).toContain('未記入 1');
    expect(screen.queryByText('山田商会')).toBeNull();
    fireEvent.click(chip);
    expect(screen.getByText('山田商会')).toBeTruthy();
    cleanup();
    vi.mocked(cashApi.getLedgerPending).mockResolvedValue({ data: [] } as never);
    await renderAt('/ledger');
    const none = screen.getByTestId('ledger-strip-pending');
    expect(none.textContent).toContain('未記入なし');
    expect(none.tagName).toBe('SPAN');
  });

  it('統計チップを押すと統計区（現金は足りているか／商売はどうか）が開き、統計 CSV は「書き出し ▾」から出せる', async () => {
    await renderAt('/ledger');
    expect(screen.queryByText('商売はどうか')).toBeNull();
    // 統計を開く前は「統計 CSV」は押せない（理由つき）
    fireEvent.click(screen.getByTestId('ledger-export-button'));
    expect((screen.getByTestId('ledger-export-stats') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('ledger-strip-stats'));
    expect(screen.queryByTestId('ledger-export-stats')).toBeNull(); // 浮層を開けばメニューは閉じる
    expect(screen.getByText('商売はどうか')).toBeTruthy();
    expect(screen.getByText('現金は足りているか')).toBeTruthy();
    fireEvent.click(screen.getByText('商売はどうか'));
    fireEvent.click(screen.getByTestId('ledger-export-button'));
    expect((screen.getByTestId('ledger-export-stats') as HTMLButtonElement).disabled).toBe(false);
  });

  it('🔴 要確認の警告（売りが出納帳に入っている／相手は売り先）は摘要条のチップに畳むだけで、件数があるうちは消えない', async () => {
    vi.mocked(cashApi.getLedgerMisfiled).mockResolvedValue({ data: [{
      entryId: 11, entryDate: '2026-08-13', slipId: 7, slipNo: 39979, customerName: '富山繫', amount: 282_920,
      paymentMethod: 'CASH', slipType: 'SALE', slipVersion: 3, customerSalesPartner: true, reason: 'SALE_IN_LEDGER',
    }] } as never);
    vi.mocked(cashApi.getUnconfirmedSalesPartnerPurchases).mockResolvedValue({ data: [{
      slipId: 8, slipNo: 43265, customerName: '北村金属', amount: 21_721_700, paymentMethod: 'CASH',
      printedAt: '2026-04-30 10:00:00', slipVersion: 2,
    }] } as never);
    await renderAt('/ledger');
    const mis = screen.getByTestId('ledger-strip-misfiled');
    const unc = screen.getByTestId('ledger-strip-unconfirmed');
    expect(mis.textContent).toContain('売りが出納帳に入っています 1');
    expect(unc.textContent).toContain('印刷済み・相手は売り先・まだ買いのまま 1');
    expect(screen.queryByText('富山繫')).toBeNull(); // 畳んでいる間は表を押し下げない
    fireEvent.click(mis);
    expect(screen.getByText('富山繫')).toBeTruthy();
    fireEvent.click(unc);
    expect(screen.getByText('北村金属')).toBeTruthy();
  });

  it('未記入の行に Excel／Web の札が付く（後端の fromExcel）。言わない古い応答には付けない', async () => {
    vi.mocked(cashApi.getLedgerPending).mockResolvedValue({ data: [
      { ...pendingSlip, id: 501, slipNo: 50231, customerName: '山田商会', fromExcel: true },
      { ...pendingSlip, id: 502, slipNo: 100288, customerName: '鈴木商店', fromExcel: false },
      { ...pendingSlip, id: 503, slipNo: 100291, customerName: '高橋', fromExcel: undefined },
    ] } as never);
    await renderAt('/ledger');
    fireEvent.click(screen.getByTestId('ledger-strip-pending'));
    const tags = screen.getAllByTestId('pending-source').map((e) => e.textContent);
    expect(tags.sort()).toEqual(['Excel', 'Web']); // 3 行目（undefined）は札なし
  });
});
