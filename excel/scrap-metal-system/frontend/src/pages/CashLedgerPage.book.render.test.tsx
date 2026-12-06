// @vitest-environment jsdom
/**
 * 出納帳 /ledger 改版（裁定 178〔仮番〕・D 草稿 v1 9oG66zCEwsogZi1jHbaca5）の配線試験。
 *
 * <p>大王の卡: ① 草稿どおり ② 担当者列は既定で畳み「列 ▾」で出す ③ 見出し 1 行 ④ 裁定 111／120・原生控件なし
 * ⑤ 旧機能は 1 つも落とさない。ここでは「列 ▾」「↺ 並び順」「品目でも探せる」「月のグループ行」
 * 「差引残高が読めないときの —」「⋯ の作廃の理由」「芯片は揃うまで確認中…」を固定する。</p>
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { cashApi } from '../api/cashManagement';
import { payLaterApi } from '../api/payLater';
import type { CashLedgerEntry, DailyCashSummary } from '../types';
import CashLedgerPage from './CashLedgerPage';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { parseLedgerBookColumns, LEDGER_BOOK_COLUMNS_KEY } from '../components/cash/LedgerBook';

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getLedgerEntries: vi.fn(),
    getDailySummary: vi.fn(),
    getDeposits: vi.fn(() => Promise.resolve({ data: [] })),
    getLedgerDailyTotals: vi.fn(() => Promise.resolve({ data: [] })),
    getLedgerProductSummary: vi.fn(() => Promise.resolve({ data: [] })),
    getLedgerQuantitySummary: vi.fn(() => Promise.resolve({ data: { quantityBreakdown: { quantities: [], unknownUnitRows: 0, missingDetailSlips: 0 }, unitAverages: [], excludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: 0 } } })),
    getLedgerMisfiled: vi.fn(),
    getLedgerPending: vi.fn(),
    getUnconfirmedSalesPartnerPurchases: vi.fn(),
    getLedgerBundles: vi.fn(() => Promise.resolve({ data: [] })),
    cancelLedgerEntry: vi.fn(),
  },
}));
vi.mock('../api/payLater', () => ({ payLaterApi: { summary: vi.fn() } }));
vi.mock('../api/slips', () => ({ slipApi: { searchPaged: vi.fn(() => Promise.resolve({ data: { total: 0, page: 0, size: 200, totalPages: 0, list: [] } })) } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

function row(o: Partial<CashLedgerEntry>): CashLedgerEntry {
  return {
    id: 1, entryDate: '2026-03-10', slipId: 900, slipNo: 40001, customerName: '田中', plateNo: '1234',
    amount: 10_000, operatorName: '塚田', confirmedAt: '2026-03-10T09:00:00+09:00', paymentMethod: 'CASH',
    ...o,
  } as CashLedgerEntry;
}
const ROWS = [
  row({ id: 1, slipNo: 40001, customerName: '田中', amount: 10_000, itemSummary: '銅線 12kg' } as Partial<CashLedgerEntry>),
  row({ id: 2, slipNo: 40002, customerName: '鈴木', amount: 30_000, entryDate: '2026-03-11', confirmedAt: '2026-03-11T10:00:00+09:00', itemSummary: '鉄くず 500kg' } as Partial<CashLedgerEntry>),
];
const summary = {
  date: '2026-03-10', totalDeposits: 0, totalSlipPayments: 40_000, totalCashSlipPayments: 40_000,
  totalCashPayablePayments: 0, totalExpenses: 0, ledgerCount: 2, expectedRemaining: -40_000, cashCount: null,
} as DailyCashSummary;

let storage: Map<string, string>;
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR' });
  vi.clearAllMocks();
  storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
    clear: () => storage.clear(),
  });
  vi.mocked(cashApi.getLedgerEntries).mockResolvedValue({ data: ROWS } as never);
  vi.mocked(cashApi.getDailySummary).mockResolvedValue({ data: summary } as never);
  vi.mocked(cashApi.getLedgerMisfiled).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getLedgerPending).mockResolvedValue({ data: [] } as never);
  vi.mocked(cashApi.getUnconfirmedSalesPartnerPurchases).mockResolvedValue({ data: [] } as never);
  vi.mocked(payLaterApi.summary).mockResolvedValue({ data: { dueToday: 0, overdue: 0 } } as never);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function renderAt(path: string) {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <CashLedgerPage />
      </MemoryRouter>
    );
  });
}
const headTexts = () =>
  [...screen.getByTestId('ledger-book-table').querySelectorAll('thead th')].map((th) => th.textContent ?? '');

describe('列 ▾（大王 卡②: 担当者は既定で畳む・この PC だけに覚える）', () => {
  it('既定では 担当者・支払・日付 の列は無く、「列 ▾」で 担当者 を出すと見出しに出て、次に開いても出たまま', async () => {
    await renderAt('/ledger?ym=2026-03');
    expect(headTexts().some((h) => h.startsWith('担当者'))).toBe(false);
    expect(headTexts().some((h) => h.startsWith('支払'))).toBe(false);

    fireEvent.click(screen.getByTestId('ledger-columns-button'));
    const item = screen.getByTestId('ledger-col-operator');
    expect(item.getAttribute('aria-checked')).toBe('false');
    expect(item.querySelector('input')).toBeNull(); // 原生の checkbox は使わない
    fireEvent.click(item);
    expect(headTexts().some((h) => h.startsWith('担当者'))).toBe(true);
    expect(JSON.parse(storage.get(LEDGER_BOOK_COLUMNS_KEY)!).operator).toBe(true);

    cleanup();
    await renderAt('/ledger?ym=2026-03');
    expect(headTexts().some((h) => h.startsWith('担当者'))).toBe(true);
  });

  it('日付の列は月表示だけで選べる（日表示では灰色）', async () => {
    await renderAt('/ledger?date=2026-03-10');
    fireEvent.click(screen.getByTestId('ledger-columns-button'));
    expect((screen.getByTestId('ledger-col-date') as HTMLButtonElement).disabled).toBe(true);
  });

  it('壊れた記憶はすべて畳む', () => {
    const closed = { payment: false, operator: false, date: false };
    expect(parseLedgerBookColumns(null)).toEqual(closed);
    expect(parseLedgerBookColumns('{oops')).toEqual(closed);
    expect(parseLedgerBookColumns('{"operator":"yes"}')).toEqual(closed);
    expect(parseLedgerBookColumns('{"operator":true}')).toEqual({ ...closed, operator: true });
  });
});

describe('↺ 並び順（常設・既定のときは灰色 — 出入りで道具栏を動かさない・裁定 111）', () => {
  it('既定では押せない → 金額の見出しで並べ替えると押せる → 押すと既定へ戻り再び押せない', async () => {
    await renderAt('/ledger?ym=2026-03');
    const reset = screen.getByTestId('ledger-reset-sort') as HTMLButtonElement;
    expect(reset.disabled).toBe(true);
    const amountHead = [...screen.getByTestId('ledger-book-table').querySelectorAll('thead th')].find((th) => th.textContent?.startsWith('貸方金額'))!;
    fireEvent.click(amountHead);
    expect((screen.getByTestId('ledger-reset-sort') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId('ledger-reset-sort'));
    expect((screen.getByTestId('ledger-reset-sort') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('検索（伝票No・お名前・車番・品目）と差引残高', () => {
  it('品目でも探せる。探している間は差引残高の見出しに「 —」が付き、列の数字は — になる', async () => {
    await renderAt('/ledger?ym=2026-03');
    expect(screen.getByTestId('ledger-running-head').textContent).toBe('差引残高');
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('伝票No・お名前・車番・品目'), { target: { value: '鉄くず' } });
    });
    expect(screen.queryByText('40001')).toBeNull();
    expect(screen.getByText('40002')).toBeTruthy();
    expect(screen.getByTestId('ledger-running-head').textContent).toBe('差引残高 —');
    expect(screen.getByTestId('ledger-total').textContent).toContain('2件中 1件');
  });
});

describe('月表示のグループ行', () => {
  it('日ごとに「M/D（曜）N件 ¥合計」の行が入る', async () => {
    await renderAt('/ledger?ym=2026-03');
    const groups = screen.getAllByTestId('ledger-date-group').map((g) => g.textContent ?? '');
    expect(groups).toHaveLength(2);
    // 既定の並び（時刻の新しい順）では新しい日が上
    expect(groups[0]).toContain('3/11（水）');
    expect(groups[0]).toContain('¥30,000');
    expect(groups[1]).toContain('3/10（火）');
    expect(groups[1]).toContain('1件');
    expect(groups[1]).toContain('¥10,000');
  });

  it('日表示にはグループ行は無い', async () => {
    vi.mocked(cashApi.getLedgerEntries).mockResolvedValue({ data: [ROWS[0]] } as never);
    await renderAt('/ledger?date=2026-03-10');
    expect(screen.queryAllByTestId('ledger-date-group')).toHaveLength(0);
    expect(screen.getByText('40001')).toBeTruthy();
  });
});

describe('行の ⋯（外す・作廃・伝票を見る）', () => {
  it('作廃できない人には理由を一行で言う（灰色の釦だけにしない）', async () => {
    await renderAt('/ledger?ym=2026-03');
    const tr = screen.getByText('40001').closest('tr')!;
    fireEvent.click(within(tr).getByRole('button', { name: 'この行の操作' }));
    expect(screen.getByTestId('ledger-row-action-note').textContent).toContain('作廃は管理者だけ');
    expect(screen.getByRole('menuitem', { name: '伝票を見る' })).toBeTruthy();
  });

  it('⋯ は浮き層の小菜单を開く（行を挿し込まない・裁定 111）。同じ ⋯／外側／Esc で閉じる', async () => {
    await renderAt('/ledger?ym=2026-03');
    const rowsBefore = screen.getByTestId('ledger-book-table').querySelectorAll('tbody tr').length;
    const tr = screen.getByText('40001').closest('tr')!;
    const more = within(tr).getByRole('button', { name: 'この行の操作' });
    fireEvent.click(more);
    const menu = screen.getByRole('menu', { name: 'この行の操作' });
    expect(menu.style.position).toBe('fixed');
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['出納帳から外す', '伝票ごと作廃', '伝票を見る']);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    // 表の行数は変わらない —— 下の行は 1px も動かない
    expect(screen.getByTestId('ledger-book-table').querySelectorAll('tbody tr').length).toBe(rowsBefore);
    fireEvent.click(more);
    expect(screen.queryByRole('menu', { name: 'この行の操作' })).toBeNull();

    fireEvent.click(more);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu', { name: 'この行の操作' })).toBeNull();

    fireEvent.click(more);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'この行の操作' })).toBeNull();
  });

  it('浮き層の中を押しても閉じず、行の展開も起きない。行そのものを押せば従来どおり下に展開する', async () => {
    await renderAt('/ledger?ym=2026-03');
    const rowsBefore = screen.getByTestId('ledger-book-table').querySelectorAll('tbody tr').length;
    const tr = screen.getByText('40001').closest('tr')!;
    fireEvent.click(within(tr).getByRole('button', { name: 'この行の操作' }));
    const menu = screen.getByRole('menu', { name: 'この行の操作' });
    fireEvent.mouseDown(menu);
    fireEvent.click(menu);
    expect(screen.getByRole('menu', { name: 'この行の操作' })).toBeTruthy();
    expect(screen.getByTestId('ledger-book-table').querySelectorAll('tbody tr').length).toBe(rowsBefore);

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(tr);
    expect(screen.getByTestId('ledger-book-table').querySelectorAll('tbody tr').length).toBe(rowsBefore + 1);
    expect(screen.queryByRole('menu', { name: 'この行の操作' })).toBeNull();
  });

  it('浮き層から開いた確認の窓は浮き層の外（body 直下）に出し、窓を押しても浮き層は閉じない', async () => {
    await renderAt('/ledger?ym=2026-03');
    const tr = screen.getByText('40001').closest('tr')!;
    fireEvent.click(within(tr).getByRole('button', { name: 'この行の操作' }));
    fireEvent.click(within(screen.getByRole('menu', { name: 'この行の操作' })).getByRole('menuitem', { name: '出納帳から外す' }));
    const ask = screen.getByTestId('remove-ask');
    expect(ask.closest('[data-testid="ledger-row-menu"]')).toBeNull();
    fireEvent.mouseDown(ask);
    expect(screen.getByRole('menu', { name: 'この行の操作' })).toBeTruthy();
  });

  it('確認の窓が開いている間はスクロール・窓の大きさ変更で浮き層を閉じず（閉じると入力中の理由ごと窓が消える）、Esc は窓だけを閉じる', async () => {
    await renderAt('/ledger?ym=2026-03');
    const tr = screen.getByText('40001').closest('tr')!;
    fireEvent.click(within(tr).getByRole('button', { name: 'この行の操作' }));
    fireEvent.click(within(screen.getByRole('menu', { name: 'この行の操作' })).getByRole('menuitem', { name: '出納帳から外す' }));
    fireEvent.click(within(screen.getByTestId('remove-ask')).getAllByRole('button')[0]);
    fireEvent.change(screen.getByTestId('ledger-cancel-reason'), { target: { value: '金額を打ち間違えたので外す' } });

    await act(async () => { fireEvent.scroll(window); });
    await act(async () => { fireEvent(window, new Event('resize')); });
    expect(screen.getByRole('menu', { name: 'この行の操作' })).toBeTruthy();
    expect((screen.getByTestId('ledger-cancel-reason') as HTMLTextAreaElement).value).toBe('金額を打ち間違えたので外す');

    // Esc は窓が受け取って窓だけ閉じる —— 浮き層は残る（もう一度 Esc で浮き層）
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.queryByTestId('ledger-cancel-reason')).toBeNull();
    expect(screen.getByRole('menu', { name: 'この行の操作' })).toBeTruthy();
  });

  it('窓が無ければ、表のスクロールや窓の大きさ変更で閉じる（fixed の浮き層をずれた所に残さない）', async () => {
    await renderAt('/ledger?ym=2026-03');
    const tr = screen.getByText('40001').closest('tr')!;
    const more = within(tr).getByRole('button', { name: 'この行の操作' });
    fireEvent.click(more);
    await act(async () => { fireEvent.scroll(screen.getByTestId('ledger-book-table')); });
    expect(screen.queryByRole('menu', { name: 'この行の操作' })).toBeNull();

    fireEvent.click(more);
    await act(async () => { fireEvent(window, new Event('resize')); });
    expect(screen.queryByRole('menu', { name: 'この行の操作' })).toBeNull();
  });

  it('外し終えたら浮き層は閉じる', async () => {
    vi.mocked(cashApi.cancelLedgerEntry).mockResolvedValue({ data: {} } as never);
    await renderAt('/ledger?ym=2026-03');
    const tr = screen.getByText('40001').closest('tr')!;
    fireEvent.click(within(tr).getByRole('button', { name: 'この行の操作' }));
    fireEvent.click(within(screen.getByRole('menu', { name: 'この行の操作' })).getByRole('menuitem', { name: '出納帳から外す' }));
    fireEvent.click(within(screen.getByTestId('remove-ask')).getAllByRole('button')[0]);
    fireEvent.change(screen.getByTestId('ledger-cancel-reason'), { target: { value: '金額を打ち間違えたので外す' } });
    await act(async () => { fireEvent.click(screen.getByTestId('ledger-cancel-confirm')); });
    expect(cashApi.cancelLedgerEntry).toHaveBeenCalledWith(1, '金額を打ち間違えたので外す');
    expect(screen.queryByRole('menu', { name: 'この行の操作' })).toBeNull();
  });

  it('下に余地が無い行では上へ開く', async () => {
    await renderAt('/ledger?ym=2026-03');
    const tr = screen.getByText('40001').closest('tr')!;
    const more = within(tr).getByRole('button', { name: 'この行の操作' });
    const h = window.innerHeight;
    more.getBoundingClientRect = () => ({ top: h - 40, bottom: h - 12, left: 900, right: 928, width: 28, height: 28, x: 900, y: h - 40, toJSON: () => ({}) }) as DOMRect;
    fireEvent.click(more);
    const menu = screen.getByRole('menu', { name: 'この行の操作' });
    expect(menu.style.bottom).not.toBe('');
    expect(menu.style.top).toBe('');
  });
});

describe('芯片は全部揃ってから一度で出す（裁定 120）', () => {
  it('未記入の取得が返るまでは「確認中…」だけ、返ったら芯片が出る', async () => {
    let resolvePending: (v: unknown) => void = () => undefined;
    vi.mocked(cashApi.getLedgerPending).mockImplementation(() => new Promise((r) => { resolvePending = r; }) as never);
    await renderAt('/ledger?date=2026-03-10');
    expect(screen.getByTestId('ledger-chips-checking')).toBeTruthy();
    expect(screen.queryByTestId('ledger-strip-formula')).toBeNull();
    await act(async () => { resolvePending({ data: [] }); });
    expect(screen.queryByTestId('ledger-chips-checking')).toBeNull();
    expect(screen.getByTestId('ledger-strip-formula')).toBeTruthy();
  });

  it('読込み中は表の位置に骨架、件数・合計は — （前の期間の数字を出さない）', async () => {
    vi.mocked(cashApi.getLedgerEntries).mockImplementation(() => new Promise(() => undefined) as never);
    await renderAt('/ledger?date=2026-03-10');
    expect(screen.getByTestId('ledger-book-skeleton')).toBeTruthy();
    expect(screen.getByTestId('ledger-total').textContent).toContain('記入 —');
  });

  it('記入がまだ無い日は、その旨と次にどうするかを言う', async () => {
    vi.mocked(cashApi.getLedgerEntries).mockResolvedValue({ data: [] } as never);
    await renderAt('/ledger?date=2026-03-10');
    expect(screen.getByText('この日の記入はまだありません')).toBeTruthy();
  });
});

describe('期間を替えた直後は書き出さない（前の期間の行に新しい期間の名前を付けない）', () => {
  it('前の日を読み込み中は 明細／合計／統計 CSV が押せず「読み込み中」と言う', async () => {
    await renderAt('/ledger?date=2026-03-10');
    vi.mocked(cashApi.getLedgerEntries).mockImplementation(() => new Promise(() => undefined) as never);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '前の日' })); });
    await act(async () => { fireEvent.click(screen.getByTestId('ledger-export-button')); });
    for (const key of ['detail', 'summary', 'stats']) {
      const item = screen.getByTestId(`ledger-export-${key}`) as HTMLButtonElement;
      expect(item.disabled, key).toBe(true);
      expect(item.textContent, key).toContain('読み込み中は書き出せません');
    }
  });

  it('読み終われば明細 CSV は押せる', async () => {
    await renderAt('/ledger?date=2026-03-10');
    await act(async () => { fireEvent.click(screen.getByTestId('ledger-export-button')); });
    expect((screen.getByTestId('ledger-export-detail') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('札の列は切り捨てず横に送れる（溢れた最後尾の札にも手が届く）', () => {
  it('溢れていれば縦ホイールで横へ送り、右／左に影が出る', async () => {
    await renderAt('/ledger?date=2026-03-10');
    const chips = screen.getByTestId('ledger-chips');
    expect(chips.className).toContain('overflow-x-auto');
    Object.defineProperty(chips, 'scrollWidth', { configurable: true, value: 900 });
    Object.defineProperty(chips, 'clientWidth', { configurable: true, value: 300 });
    await act(async () => { chips.dispatchEvent(new Event('scroll')); });
    expect(screen.getByTestId('ledger-chips-more-right')).toBeTruthy();
    expect(screen.queryByTestId('ledger-chips-more-left')).toBeNull();
    await act(async () => {
      chips.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, cancelable: true }));
      chips.dispatchEvent(new Event('scroll'));
    });
    expect(chips.scrollLeft).toBe(120);
    expect(screen.getByTestId('ledger-chips-more-left')).toBeTruthy();
  });
});

describe('差引残高の格（裁定 179: 現金だけ・読めないときは —）', () => {
  const cells = () => screen.getAllByTestId('ledger-running-cell').map((c) => c.textContent);
  it('時刻順・検索なしなら現金の行に数字、非現金の行は —。検索すると全部 —', async () => {
    vi.mocked(cashApi.getLedgerEntries).mockResolvedValue({
      data: [...ROWS, row({ id: 3, slipNo: 40003, customerName: '月結商店', amount: 5_000, paymentMethod: 'MONTHLY', confirmedAt: '2026-03-10T11:00:00+09:00' } as Partial<CashLedgerEntry>)],
    } as never);
    await renderAt('/ledger?date=2026-03-10');
    const byNo = (no: string) => screen.getByText(no).closest('tr')!.querySelector('[data-testid="ledger-running-cell"]')!.textContent;
    expect(byNo('40001')).toMatch(/¥/);
    expect(byNo('40003')).toBe('—');
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('伝票No・お名前・車番・品目'), { target: { value: '4000' } });
    });
    expect(cells().every((c) => c === '—')).toBe(true);
  });
});

describe('読み込みの失敗と再読み込み（裁定 120）', () => {
  it('期間を替えて失敗したら前の期間の行は残さず赤い枠。再読み込みを押すと骨架へ戻る', async () => {
    await renderAt('/ledger?date=2026-03-10');
    expect(screen.getByText('40001')).toBeTruthy();
    vi.mocked(cashApi.getLedgerEntries).mockRejectedValue(new Error('net'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '前の日' })); });
    expect(screen.getByTestId('ledger-book-error')).toBeTruthy();
    expect(screen.queryByText('40001')).toBeNull();
    vi.mocked(cashApi.getLedgerEntries).mockImplementation(() => new Promise(() => undefined) as never);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '再読み込み' })); });
    expect(screen.queryByTestId('ledger-book-error')).toBeNull();
    expect(screen.getByTestId('ledger-book-skeleton')).toBeTruthy();
  });
});

describe('浮層・菜单の閉じ方（全画面中も・モーダルには譲る）', () => {
  it('全画面中も 列 ▾ は外を押せば閉じる', async () => {
    await renderAt('/ledger?date=2026-03-10');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '出納帳テーブルを全画面で表示' })); });
    await act(async () => { fireEvent.click(screen.getByTestId('ledger-columns-button')); });
    expect(screen.getByTestId('ledger-col-operator')).toBeTruthy();
    await act(async () => { fireEvent.mouseDown(screen.getByTestId('ledger-book-table')); });
    expect(screen.queryByTestId('ledger-col-operator')).toBeNull();
  });

  it('上にモーダルが開いていれば、その中を押しても Esc を押しても菜单は閉じない（モーダルに譲る）', async () => {
    await renderAt('/ledger?date=2026-03-10');
    await act(async () => { fireEvent.click(screen.getByTestId('ledger-columns-button')); });
    const backdrop = document.createElement('div');
    backdrop.setAttribute('role', 'presentation');
    backdrop.className = 'fixed inset-0 bg-black/40';
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    await act(async () => { fireEvent.mouseDown(dialog); });
    expect(screen.getByTestId('ledger-col-operator')).toBeTruthy();
    // 遮罩（dialog の外の黒い層）を押しても、閉じるのはモーダルの役目 — 菜单は閉じない
    await act(async () => { fireEvent.mouseDown(backdrop); });
    expect(screen.getByTestId('ledger-col-operator')).toBeTruthy();
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.getByTestId('ledger-col-operator')).toBeTruthy();
    backdrop.remove();
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.queryByTestId('ledger-col-operator')).toBeNull();
  });
});
