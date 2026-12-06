// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import CashLedgerPage from './CashLedgerPage';
import { cashApi } from '../api/cashManagement';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 日/月切替スイッチの配線試験。
 *
 * <p>純関数（{@code ledgerRange.test.ts}）は「date と ym が両方在れば date が勝つ」
 * 「単日は dateTo を返さない」を固定しているが、それが<b>この画面に正しく
 * 繋がっているか</b>は別問題 — 配線を間違えても純関数のテストは全部緑のまま通る。
 * ここで固定するのはその配線だけ。</p>
 */

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getLedgerEntries: vi.fn(),
    getDailySummary: vi.fn(),
    // 統計区の「売りが出納帳に入っています」「印刷済み・相手は売り先」は畳んでいても
    // 発火する（2026-08-22）。部分モックのままだと undefined 呼び出しで同期例外になり、
    // この画面ごと落ちる
    getLedgerMisfiled: vi.fn(),
    // pending は 2026-09-01 から専用端点（マウント時に常時取得するので resolve する既定が要る）
    getLedgerPending: vi.fn(() => Promise.resolve({ data: [] })),
    getUnconfirmedSalesPartnerPurchases: vi.fn(),
  },
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const getLedgerEntries = vi.mocked(cashApi.getLedgerEntries);
const getDailySummary = vi.mocked(cashApi.getDailySummary);
const getLedgerMisfiled = vi.mocked(cashApi.getLedgerMisfiled);
const getUnconfirmedSalesPartnerPurchases = vi.mocked(cashApi.getUnconfirmedSalesPartnerPurchases);

/** MemoryRouter は window.location を更新しない。現在地を画面へ書き出して読む */
function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-probe" data-search={loc.search} />;
}

function currentSearch(): string {
  return screen.getByTestId('location-probe').getAttribute('data-search') ?? '';
}

async function renderAt(path: string) {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <LocationProbe />
        <CashLedgerPage />
      </MemoryRouter>
    );
  });
}

beforeEach(() => {
  // このテストが見ているのは<b>配線</b>（データの流れ）であって文言ではないので、
  // 表示言語を日本語に固定して断言をそのまま残す。既定は中文（大王の指示 2026-09-01）なので、
  // 明示しないと日本語の断言が全部落ちる。
  // ついでにこれは<b>「日本語を選べば三言語化の前とまったく同じ画面が出る」ことの実測</b>にもなっている。
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  getLedgerEntries.mockResolvedValue({ data: [] } as never);
  getDailySummary.mockResolvedValue({ data: null } as never);
  getLedgerMisfiled.mockResolvedValue({ data: [] } as never);
  getUnconfirmedSalesPartnerPurchases.mockResolvedValue({ data: [] } as never);
});

afterEach(() => cleanup());

describe('前提: 画面が描けている', () => {
  it('見出し「出納帳」が出る', async () => {
    await renderAt('/ledger?ym=2026-03');
    expect(screen.getByText('出納帳')).toBeTruthy();
  });

  it('言語切替で見出しを更新し、同じ帳簿を取り直さない', async () => {
    await renderAt('/ledger?ym=2026-03');
    const ledgerLoads = getLedgerEntries.mock.calls.length;
    const summaryLoads = getDailySummary.mock.calls.length;

    act(() => useLayoutStore.setState({ locale: 'zh-CN' }));
    expect(screen.getByRole('heading', { name: '出纳账' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '月' })).toBeTruthy();
    expect(getLedgerEntries).toHaveBeenCalledTimes(ledgerLoads);
    expect(getDailySummary).toHaveBeenCalledTimes(summaryLoads);
  });
});

describe('★配線: 日モードは dateTo を絶対に渡さない', () => {
  it('URL に ?date= が在れば、getDailySummary は第2引数(dateTo)を渡さない', async () => {
    await renderAt('/ledger?date=2026-08-18');

    expect(getDailySummary).toHaveBeenCalledWith('2026-08-18', undefined);
    expect(getLedgerEntries).toHaveBeenCalledWith('2026-08-18', undefined);
  });

  it('URL に ?ym= が在れば、getDailySummary は dateFrom/dateTo の両方を渡す', async () => {
    await renderAt('/ledger?ym=2026-03');

    expect(getDailySummary).toHaveBeenCalledWith('2026-03-01', '2026-03-31');
    expect(getLedgerEntries).toHaveBeenCalledWith('2026-03-01', '2026-03-31');
  });

  it('「日」を押すと、以後の再取得で dateTo が付かなくなる', async () => {
    await renderAt('/ledger?ym=2026-03');
    vi.clearAllMocks();
    getLedgerEntries.mockResolvedValue({ data: [] } as never);
    getDailySummary.mockResolvedValue({ data: null } as never);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '日' }));
    });

    expect(getDailySummary).toHaveBeenCalledTimes(1);
    const [, dateTo] = getDailySummary.mock.calls[0];
    expect(dateTo).toBeUndefined();
  });

  it('「月」へ戻すと、再び dateFrom/dateTo の両方が渡る', async () => {
    await renderAt('/ledger?date=2026-08-18');
    vi.clearAllMocks();
    getLedgerEntries.mockResolvedValue({ data: [] } as never);
    getDailySummary.mockResolvedValue({ data: null } as never);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '月' }));
    });

    // 月へ切替後は「その日が属する月」を開く（toLedgerMonth）— 8/18 なら8月まるごと
    const [dateFrom, dateTo] = getDailySummary.mock.calls[0];
    expect(dateFrom).toBe('2026-08-01');
    expect(dateTo).toBe('2026-08-31');
  });
});

describe('★配線: URL の date/ym は互いに排他する', () => {
  it('date で開いた後は URL に ym が残らない', async () => {
    await renderAt('/ledger?date=2026-08-18');
    expect(currentSearch()).not.toContain('ym=');
    expect(currentSearch()).toContain('date=2026-08-18');
  });

  it('ym で開いた後は URL に date が残らない', async () => {
    await renderAt('/ledger?ym=2026-03');
    expect(currentSearch()).not.toContain('date=');
    expect(currentSearch()).toContain('ym=2026-03');
  });

  it('月モードへ切替えた後は URL に date が残らない（前後どちらのキーも残さない）', async () => {
    await renderAt('/ledger?date=2026-08-18');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '月' }));
    });
    expect(currentSearch()).not.toContain('date=');
    expect(currentSearch()).toContain('ym=2026-08');
  });

  it('日モードへ切替えた後は URL に ym が残らない', async () => {
    await renderAt('/ledger?ym=2026-03');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '日' }));
    });
    expect(currentSearch()).not.toContain('ym=');
    expect(currentSearch()).toContain('date=');
  });
});

describe('★配線: 日付ボタン（原生の date/month 入力は使わない・裁定 178）', () => {
  it('月モードは「2026年3月」、日モードは「8月18日（火）」と出る', async () => {
    await renderAt('/ledger?ym=2026-03');
    expect(screen.getByTestId('ledger-date-button').textContent).toContain('2026年3月');
    cleanup();
    await renderAt('/ledger?date=2026-08-18');
    expect(screen.getByTestId('ledger-date-button').textContent).toContain('8月18日（火）');
  });

  it('原生の date / month 入力は画面に無い', async () => {
    await renderAt('/ledger?date=2026-08-18');
    expect(document.querySelector('input[type="date"], input[type="month"]')).toBeNull();
    cleanup();
    await renderAt('/ledger?ym=2026-03');
    expect(document.querySelector('input[type="date"], input[type="month"]')).toBeNull();
  });

  it('日歴で 5 日を押すと、その日の帳簿を取りに行き URL も ?date= になる', async () => {
    await renderAt('/ledger?date=2026-08-18');
    await act(async () => {
      fireEvent.click(screen.getByTestId('ledger-date-button'));
    });
    const pop = screen.getByTestId('ledger-date-popover');
    await act(async () => {
      fireEvent.click(within(pop).getByRole('button', { name: '5' }));
    });
    expect(screen.queryByTestId('ledger-date-popover')).toBeNull();
    expect(currentSearch()).toBe('?date=2026-08-05');
    expect(getDailySummary).toHaveBeenLastCalledWith('2026-08-05', undefined);
    expect(screen.getByTestId('ledger-date-button').textContent).toContain('8月5日（水）');
  });

  it('月の盤で 1月 を押すと、その月の帳簿を取りに行く', async () => {
    await renderAt('/ledger?ym=2026-03');
    await act(async () => {
      fireEvent.click(screen.getByTestId('ledger-date-button'));
    });
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('ledger-date-popover')).getByRole('button', { name: '1月' }));
    });
    expect(currentSearch()).toBe('?ym=2026-01');
    expect(getDailySummary).toHaveBeenLastCalledWith('2026-01-01', '2026-01-31');
  });
});
