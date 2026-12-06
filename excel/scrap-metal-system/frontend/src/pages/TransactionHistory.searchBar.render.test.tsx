// @vitest-environment jsdom
//
// 取引履歴の新しい検索バーと統計条（裁定 189〔仮番〕・草稿 3LusefTmAUmjFpBR5P5Pkj）。
// 守るのは: 札の × で本当に外れる／統計条を押すと一覧と同じ条件になる／0 件の出口は押すまで広げない／
// URL に載る・URL から戻る／Enter で 1 件なら開く／キーボードで一覧へ降りて戻れる。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { Slip } from '../types';
import type { SlipSearchSummary } from '../utils/historySearchBar';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const searchPaged = vi.hoisted(() => vi.fn());
const searchSummary = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const customerKnown = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({
  slipApi: { searchPaged, searchSummary, getById, customerKnown, auditLogs: vi.fn().mockResolvedValue({ data: [] }),
             photoThumbs: vi.fn().mockResolvedValue({ data: [] }) },
}));
vi.mock('../api/customers', () => ({
  customerApi: { photoThumbs: vi.fn().mockResolvedValue({ data: [] }), updatePhoto: vi.fn(),
                 getDetail: vi.fn().mockRejectedValue(new Error('n/a')),
                 getTransactions: vi.fn().mockResolvedValue({ data: { list: [], total: 0 } }) },
}));
vi.mock('../api/statistics', () => ({
  operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [{ id: 1, name: '佐藤' }] }) },
  statsApi: {},
}));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
const cashReturnOutcome = vi.hoisted(() => vi.fn());
vi.mock('../components/cash/CashReturnDialog', () => ({
  default: ({ onCompleted }: { onCompleted: () => Promise<void> }) => (
    <button
      type="button"
      data-testid="stub-cash-return"
      onClick={() => { onCompleted().then(() => cashReturnOutcome('ok'), (e: Error) => cashReturnOutcome(e.message)); }}
    />
  ),
}));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

const slip: Slip = {
  id: 1, slipNo: 90037, transactionDate: '2026-09-16T09:00:00+09:00',
  customerName: '山田商店', plateNo: '1234', region: '', operatorName: '佐藤', remarks: '',
  printedAt: null, ledgerConfirmedAt: null, totalNetWeight: 100, totalAmount: 30000,
  taxAmount: 2727, slipType: 'PURCHASE', status: 'SAVED', paymentMethod: 'CASH',
  customerId: 7, customerHasPhoto: false, items: [],
};
const second: Slip = { ...slip, id: 2, slipNo: 90038, customerName: '鈴木商店' };

const rows = (list: unknown[], total = list.length) => ({ data: { list, total, totalPages: total ? 1 : 0, page: 1, size: 20 } });
const summary: { data: SlipSearchSummary } = { data: {
  total: 5, voidCount: 1, testCount: 0,
  purchase: { count: 4, amount: 40000, savedCount: 1, savedAmount: 1000, netKg: 20, netHon: 0 },
  sale: { count: 1, amount: 5000, unconfirmedCount: 0, netKg: 0, netHon: 0 },
  status: { SAVED: 1, PRINTED: 3, VOID: 1 },
  payment: { CASH: { count: 3, amount: 30000 }, MONTHLY: { count: 2, amount: 15000 } },
  idEvidence: { NONE: 2 },
  noReception: 0, copperUnpresented: 0, firstVisitCount: 0, missingDetailSlips: 0, otherUnitRows: 0,
  operators: [{ name: '佐藤', count: 5 }], candidatesTruncated: false,
} };

const box = () => screen.getByTestId('history-search-input') as HTMLInputElement;

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.search}</output>;
}
const mount = async (entry = '/history') => {
  render(<MemoryRouter initialEntries={[entry]}><TransactionHistory /><Where /></MemoryRouter>);
  await screen.findAllByText('山田商店');
};
const lastList = () => searchPaged.mock.calls.filter(([p]) => p.size !== 1).at(-1)![0];

beforeEach(() => {
  vi.clearAllMocks();
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 17, operatorName: '佐藤' });
  useSlipSearchStore.getState().resetAll();
  searchPaged.mockResolvedValue(rows([slip, second]));
  searchSummary.mockResolvedValue(summary);
  getById.mockResolvedValue({ data: slip });
  customerKnown.mockResolvedValue({ data: { known: false } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('札', () => {
  it('打った語の種類が札になり、× で箱の語からその分だけ外れる', async () => {
    await mount();
    fireEvent.change(box(), { target: { value: '1234 山田' } });
    expect(within(screen.getByTestId('history-chip-plate')).getByText('1234')).toBeTruthy();
    expect(within(screen.getByTestId('history-chip-name')).getByText('山田')).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('history-chip-plate')).getByRole('button'));
    expect(box().value).toBe('山田');
    await waitFor(() => expect(lastList()).not.toHaveProperty('plateNo'));
    expect(lastList().customerName).toBe('山田');
  });

  it('全部クリアで既定（今日・条件なし）へ戻り、例の文が出る', async () => {
    await mount();
    fireEvent.change(box(), { target: { value: '山田' } });
    fireEvent.click(screen.getByTestId('history-clear-all'));
    expect(box().value).toBe('');
    expect(screen.getByTestId('history-chip-row').textContent).toContain('例：8570');
    expect(screen.queryByTestId('history-clear-all')).toBeNull();
  });
});

describe('期間の指定', () => {
  it('開始と終了が逆なら入れ替えて探し、入れ替えたと知らせる', async () => {
    const info = vi.spyOn(toast, 'info');
    await mount();
    fireEvent.click(screen.getByTestId('history-period-custom'));
    fireEvent.change(screen.getByTestId('history-date-from'), { target: { value: '2026-10-20' } });
    fireEvent.change(screen.getByTestId('history-date-to'), { target: { value: '2026-10-05' } });
    fireEvent.click(screen.getByTestId('history-date-apply'));
    await waitFor(() => expect(useSlipSearchStore.getState().dateFrom).toBe('2026-10-05'));
    expect(useSlipSearchStore.getState().dateTo).toBe('2026-10-20');
    expect(info).toHaveBeenCalledTimes(1);
    info.mockRestore();
  });
});

describe('統計条', () => {
  it('押すと一覧が同じ条件になり、もう一度で外れる', async () => {
    await mount();
    const noId = await screen.findByTestId('history-stat-id:NONE');
    expect(noId.textContent).toContain('2');
    fireEvent.click(noId);
    await waitFor(() => expect(lastList().idEvidence).toBe('NONE'));
    await waitFor(() => expect(searchSummary.mock.lastCall![0].idEvidence).toBe('NONE'));
    expect(screen.getByTestId('history-stat-id:NONE').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('history-stat-id:NONE'));
    await waitFor(() => expect(lastList()).not.toHaveProperty('idEvidence'));
    // 本人確認なしが連れてきた「仕入・数える」も一緒に外れる（外した後に他の数字を押して件数が合わなくならない）
    expect(lastList()).not.toHaveProperty('slipType');
    expect(lastList()).not.toHaveProperty('counted');
  });

  it('全 N 件は一覧の件数、0 の項目は押せない', async () => {
    searchPaged.mockResolvedValue(rows([slip, second], 25));
    searchSummary.mockResolvedValue({ data: { ...summary.data, idEvidence: {} } });
    await mount();
    expect(screen.getByTestId('history-stats-total').textContent).toContain('25');
    await waitFor(() => expect((screen.getByTestId('history-stat-id:NONE') as HTMLButtonElement).disabled).toBe(true));
  });
});

describe('全 N 件は嘘をつかない', () => {
  it('読み込み中と読み込み失敗では 0 件と言わない', async () => {
    let fail: (e: Error) => void = () => {};
    searchPaged.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /></MemoryRouter>);
    expect(screen.getByTestId('history-stats-total').textContent).not.toContain('0');
    await act(async () => { fail(new Error('down')); });
    expect(screen.getByTestId('history-stats-total').textContent).not.toContain('0');
  });
});

describe('初めの 1 回', () => {
  it('URL の条件で初めから問い合わせる（今日で 1 回聞いてから取り直さない）', async () => {
    await mount('/history?q=1234&period=month');
    const first = searchPaged.mock.calls[0][0];
    expect(first.plateNo).toBe('1234');
    expect(first.dateFrom).toBe(useSlipSearchStore.getState().dateFrom);
    expect(first.dateFrom.slice(8)).toBe('01');
  });
});

describe('＋条件', () => {
  it('選ぶ間に件数が出て、押すと同じ条件で一覧が出る', async () => {
    await mount();
    fireEvent.click(screen.getByTestId('history-conditions-button'));
    searchPaged.mockResolvedValue(rows([slip], 7));
    fireEvent.click(within(screen.getByTestId('history-cond-pay')).getByRole('button', { name: '月結' }));
    const apply = screen.getByTestId('history-cond-apply');
    await waitFor(() => expect(apply.textContent).toContain('7 件'));
    expect(searchPaged.mock.lastCall![0]).toMatchObject({ paymentMethod: 'MONTHLY', size: 1 });
    expect(lastList()).not.toHaveProperty('paymentMethod');
    fireEvent.click(apply);
    await waitFor(() => expect(lastList().paymentMethod).toBe('MONTHLY'));
    expect(screen.queryByTestId('history-conditions-popover')).toBeNull();
    expect(screen.getByTestId('history-chip-pay')).toBeTruthy();
  });

  it('入力者は完全一致の operator で送る', async () => {
    await mount();
    fireEvent.click(screen.getByTestId('history-conditions-button'));
    fireEvent.click(within(await screen.findByTestId('history-cond-operator')).getByRole('button', { name: '佐藤' }));
    fireEvent.click(screen.getByTestId('history-cond-apply'));
    await waitFor(() => expect(lastList().operator).toBe('佐藤'));
    expect(lastList()).not.toHaveProperty('operatorName');
    // 統計条に出ない条件は、畳んでいても数で分かる
    expect(screen.getByTestId('history-conditions-button').textContent).toContain('1');
  });

  it('金額の幅を決めたら箱の金額は退く', async () => {
    await mount();
    fireEvent.change(box(), { target: { value: '山田 ¥12,000' } });
    fireEvent.click(screen.getByTestId('history-conditions-button'));
    fireEvent.change(screen.getByTestId('history-cond-min'), { target: { value: '１０００' } });
    fireEvent.click(screen.getByTestId('history-cond-apply'));
    await waitFor(() => expect(box().value).toBe('山田'));
    await waitFor(() => expect(lastList()).toMatchObject({ amountMin: 1000, customerName: '山田' }));
    expect(lastList()).not.toHaveProperty('amountMax');
  });

  it('開いたまま箱の語を変えたら、押した先と同じ条件で数え直す', async () => {
    await mount();
    searchPaged.mockResolvedValue(rows([slip], 7));
    fireEvent.click(screen.getByTestId('history-conditions-button'));
    const apply = screen.getByTestId('history-cond-apply');
    await waitFor(() => expect(apply.textContent).toContain('7 件'));
    searchPaged.mockResolvedValue(rows([slip], 3));
    fireEvent.change(box(), { target: { value: '山田' } });
    await waitFor(() => expect(apply.textContent).toContain('3 件'), { timeout: 2000 });
    expect(searchPaged.mock.calls.filter(([p]) => p.size === 1).at(-1)![0].customerName).toBe('山田');
  });
});

// 出口は 400ms（一覧の debounce）＋300ms（確認の待ち）の後に出る。既定の 1 秒だと負荷が高いとき届かない
const EXIT_WAIT = { timeout: 5000 };

describe('0 件の出口', () => {
  it('押すまで広げない。絞りを外す・テストも出す・品目で探す・金額で探す', async () => {
    await mount();
    searchPaged.mockImplementation(async (p) => {
      if (p.size !== 1) return rows([]);
      if (p.dateFrom === '2020-01-01') return rows([], 3);
      if (p.itemName) return rows([], 4);
      if (!p.excludeTest) return rows([], 6);
      if (!p.paymentMethod) return rows([], 5);
      return rows([]);
    });
    fireEvent.change(box(), { target: { value: '鉄くず' } });
    fireEvent.click(screen.getByTestId('history-conditions-button'));
    fireEvent.click(within(screen.getByTestId('history-cond-pay')).getByRole('button', { name: '現金' }));
    fireEvent.click(screen.getByTestId('history-cond-apply'));
    const exits = await screen.findByTestId('history-zero-exits', {}, EXIT_WAIT);
    await within(exits).findByRole('button', { name: /全期間なら 3 件/ }, EXIT_WAIT);
    within(exits).getByRole('button', { name: /絞り込みを外すと 5 件/ });
    within(exits).getByRole('button', { name: /テストの伝票も出すと 6 件/ });
    expect(useSlipSearchStore.getState().timeRange).toBe('today');

    fireEvent.click(within(exits).getByRole('button', { name: /品目「鉄くず」で探す 4 件/ }));
    await waitFor(() => expect(lastList()).toMatchObject({ itemName: '鉄くず', paymentMethod: 'CASH' }));
    expect(lastList()).not.toHaveProperty('customerName');
    expect(box().value).toBe('');
  });

  it('伝票番号として 0 件なら金額として探せる', async () => {
    await mount();
    searchPaged.mockImplementation(async (p) => {
      if (p.size !== 1) return rows([]);
      return p.amountMin === 12000 ? rows([], 2) : rows([]);
    });
    fireEvent.change(box(), { target: { value: '12000' } });
    fireEvent.click(await screen.findByRole('button', { name: /金額 ¥12,000 で探す 2 件/ }, EXIT_WAIT));
    await waitFor(() => expect(box().value).toBe('¥12000'));
    await waitFor(() => expect(lastList()).toMatchObject({ amountMin: 12000, amountMax: 12000 }));
  });

  it('箱の金額＋絞り込みで 0 件：絞りを外す数字は箱の金額を残して数え、押した先の一覧と同じ', async () => {
    await mount();
    searchPaged.mockImplementation(async (p) => {
      if (p.size !== 1) return rows([]);
      if (p.paymentMethod) return rows([]);
      return p.amountMin === 12000 ? rows([], 2) : rows([], 9);
    });
    fireEvent.change(box(), { target: { value: '¥12000' } });
    fireEvent.click(screen.getByTestId('history-conditions-button'));
    fireEvent.click(within(screen.getByTestId('history-cond-pay')).getByRole('button', { name: '現金' }));
    fireEvent.click(screen.getByTestId('history-cond-apply'));
    const exit = await screen.findByRole('button', { name: /絞り込みを外すと 2 件/ }, EXIT_WAIT);
    fireEvent.click(exit);
    await waitFor(() => expect(lastList()).not.toHaveProperty('paymentMethod'));
    expect(lastList()).toMatchObject({ amountMin: 12000, amountMax: 12000 });
  });

  it('絞りを外す：品目と金額の幅も外して数え、押した先の一覧と同じ', async () => {
    await mount();
    searchPaged.mockImplementation(async (p) => {
      if (p.size !== 1) return rows([]);
      return p.itemName || p.amountMin !== undefined || p.amountMax !== undefined ? rows([]) : rows([], 5);
    });
    fireEvent.change(box(), { target: { value: '山田' } });
    act(() => { useSlipSearchStore.getState().setConditions({ itemName: '銅', filterAmountMin: 100, filterAmountMax: 200 }); });
    fireEvent.click(await screen.findByRole('button', { name: /絞り込みを外すと 5 件/ }, EXIT_WAIT));
    await waitFor(() => expect(lastList()).not.toHaveProperty('itemName'));
    expect(lastList()).not.toHaveProperty('amountMin');
    expect(lastList()).not.toHaveProperty('amountMax');
    expect(lastList().customerName).toBe('山田');
  });

  it('品目として探す：名前を外して数える（押した先の一覧と同じ）', async () => {
    await mount();
    searchPaged.mockImplementation(async (p) => {
      if (p.size !== 1) return rows([]);
      return p.itemName === '鉄くず' && !p.customerName ? rows([], 4) : rows([]);
    });
    fireEvent.change(box(), { target: { value: '鉄くず' } });
    await screen.findByRole('button', { name: /品目「鉄くず」で探す 4 件/ }, EXIT_WAIT);
  });

  it('金額として探す：名前・車号は残し、数字と押した先の一覧が同じ条件', async () => {
    await mount();
    searchPaged.mockImplementation(async (p) => {
      if (p.size !== 1) return rows([]);
      return p.amountMin === 12000 && p.customerName === '山田' && p.plateNo === '1234' ? rows([], 2) : rows([]);
    });
    fireEvent.change(box(), { target: { value: '山田 1234 12000' } });
    fireEvent.click(await screen.findByRole('button', { name: /金額 ¥12,000 で探す 2 件/ }, EXIT_WAIT));
    await waitFor(() => expect(box().value).toBe('山田 1234 ¥12000'));
    await waitFor(() => expect(lastList()).toMatchObject({ customerName: '山田', plateNo: '1234', amountMin: 12000 }));
    expect(lastList()).not.toHaveProperty('slipNoFrom');
  });
});

describe('統計条と一覧のテスト伝票', () => {
  const lastSummary = () => searchSummary.mock.calls.at(-1)![0];

  it('既定は集計も一覧もテストを除く', async () => {
    await mount();
    await waitFor(() => expect(searchSummary).toHaveBeenCalled());
    expect(lastSummary().excludeTest).toBe(true);
    expect(lastList().excludeTest).toBe(true);
  });

  it('「テストも出す」では集計も含める（一覧と同じ母数）', async () => {
    await mount('/history?period=month&test=1');
    await waitFor(() => expect(searchSummary).toHaveBeenCalled());
    expect(lastSummary().excludeTest).toBe(false);
    expect(lastList()).not.toHaveProperty('excludeTest');
  });

  it('伝票番号を名指ししたときも集計は一覧と同じ（テストの伝票でも見つける）', async () => {
    await mount('/history?q=90037&period=month');
    await waitFor(() => expect(searchSummary).toHaveBeenCalled());
    expect(lastSummary()).toMatchObject({ slipNoFrom: 90037, excludeTest: false });
  });
});

describe('URL', () => {
  it('今の条件と同じ URL で戻ったら頁を保つ（編集から returnTo で戻る）', async () => {
    const store = useSlipSearchStore.getState();
    store.setSearchQuery('山田');
    store.setTimeRange('month');
    store.setPage(3);
    await mount('/history?q=%E5%B1%B1%E7%94%B0&period=month');
    await waitFor(() => expect(lastList()).toMatchObject({ customerName: '山田', page: 3 }));
    expect(useSlipSearchStore.getState().page).toBe(3);
  });

  it('違う条件の URL で来たら置き換えて 1 頁目から', async () => {
    const store = useSlipSearchStore.getState();
    store.setSearchQuery('山田');
    store.setTimeRange('month');
    store.setPage(3);
    await mount('/history?q=%E9%88%B4%E6%9C%A8&period=month');
    await waitFor(() => expect(lastList()).toMatchObject({ customerName: '鈴木', page: 1 }));
  });

  it('層が開いている間は URL を書かず、閉じてから書く（戻るで閉じる印を消さない）', async () => {
    await mount();
    fireEvent.click(screen.getByTestId('history-conditions-button'));
    act(() => { useSlipSearchStore.getState().setConditions({ status: 'SAVED' }); });
    await new Promise((r) => setTimeout(r, 500));
    expect(screen.getByTestId('where').textContent).not.toContain('status=');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('status=SAVED'), { timeout: 2000 });
  });

  it('条件が載り、queue は消さない', async () => {
    await mount('/history?queue=open');
    fireEvent.change(box(), { target: { value: '山田' } });
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('q='));
    const search = new URLSearchParams(screen.getByTestId('where').textContent!);
    expect(search.get('q')).toBe('山田');
    expect(search.get('period')).toBe('today');
    expect(search.get('queue')).toBe('open');
  });

  it('URL から条件を戻す（リンクで渡せる・再読込で消えない）', async () => {
    await mount('/history?q=1234&period=month&pay=MONTHLY&id=NONE&test=1');
    await waitFor(() => expect(lastList()).toMatchObject({ plateNo: '1234', paymentMethod: 'MONTHLY', idEvidence: 'NONE' }));
    expect(lastList()).not.toHaveProperty('excludeTest');
    expect(useSlipSearchStore.getState().timeRange).toBe('month');
    expect(box().value).toBe('1234');
  });

  it('税理士報告などの古い ?q= は全期間で開く', async () => {
    await mount('/history?q=90037');
    await waitFor(() => expect(lastList()).toMatchObject({ slipNoFrom: 90037, dateFrom: '2020-01-01' }));
  });

  it('条件の無い URL では今の条件を消さない', async () => {
    useSlipSearchStore.getState().setSearchQuery('山田');
    await mount('/history');
    expect(useSlipSearchStore.getState().searchQuery).toBe('山田');
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('q='));
  });
});

describe('画面を離れたあと', () => {
  it('打ってすぐ離れたら、待っていた検索は飛ばない', async () => {
    await mount();
    fireEvent.change(box(), { target: { value: '山田' } });
    cleanup();
    const before = searchPaged.mock.calls.length;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 500)); });
    expect(searchPaged.mock.calls.length).toBe(before);
  });
});

describe('範囲を超えたページ', () => {
  const page = (list: unknown[], total: number, totalPages: number) =>
    ({ data: { list, total, totalPages, page: 1, size: 20 } });

  it('行が減って最後のページより先に居たら、最後のページへ戻る（全 N 件なのに空のまま残らない）', async () => {
    searchPaged.mockImplementation(async (p: { page: number }) =>
      (p.page > 2 ? page([], 21, 2) : page([slip, second], 21, 2)));
    useSlipSearchStore.getState().setPage(3);
    await mount();
    expect(lastList().page).toBe(2);
    expect(useSlipSearchStore.getState().page).toBe(2);
  });

  it('現金の記録のあとで範囲を超えても「一覧の更新に失敗」と言わない（一覧は取れている）', async () => {
    const cashSlip = { ...slip, cashFactImmutable: true, cashPayoutEventId: 55 };
    let shrunk = false;
    searchPaged.mockImplementation(async (p: { page: number }) => {
      if (!shrunk) return page([cashSlip], 21, 2);
      return p.page > 1 ? page([], 20, 1) : page([cashSlip], 20, 1);
    });
    getById.mockResolvedValue({ data: cashSlip });
    useSlipSearchStore.getState().setPage(2);
    await mount();
    fireEvent.keyDown(document.querySelector<HTMLElement>('[data-history-row]')!, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: '現金記録を確認' }));
    const done = await screen.findByTestId('stub-cash-return');
    shrunk = true;
    fireEvent.click(done);
    await waitFor(() => expect(cashReturnOutcome).toHaveBeenCalled());
    expect(cashReturnOutcome).toHaveBeenCalledWith('ok');
    await waitFor(() => expect(useSlipSearchStore.getState().page).toBe(1));
  });

  it('範囲の中なら空でも動かさない（取り直しを繰り返さない）', async () => {
    searchPaged.mockResolvedValue(page([], 21, 5));
    useSlipSearchStore.getState().setPage(3);
    render(<MemoryRouter initialEntries={['/history']}><TransactionHistory /><Where /></MemoryRouter>);
    await waitFor(() => expect(searchPaged.mock.calls.filter(([p]) => p.size !== 1).length).toBeGreaterThan(0));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    expect(useSlipSearchStore.getState().page).toBe(3);
    expect(searchPaged.mock.calls.filter(([p]) => p.size !== 1).length).toBe(1);
  });
});

describe('＋条件の数字', () => {
  it('幅を入れると箱の金額は退く数字になる（押した先の一覧と同じ）', async () => {
    await mount();
    fireEvent.change(box(), { target: { value: '¥12000' } });
    fireEvent.click(screen.getByTestId('history-conditions-button'));
    fireEvent.change(screen.getByTestId('history-cond-min'), { target: { value: '500' } });
    await waitFor(() => expect(searchPaged.mock.calls.filter(([p]) => p.size === 1).at(-1)?.[0]).toMatchObject({ amountMin: 500 }));
  });
});

describe('0 件の出口を調べる回数', () => {
  // 本物の通信と同じく一覧に時間を掛ける（読み込み中の描画を挟む）
  const listBy = (hit: string) => async (p: { size?: number; customerName?: string }) => {
    if (p.size !== 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
    return p.size !== 1 && p.customerName === hit ? rows([slip]) : rows([]);
  };
  const allPeriodProbes = (name: string) => searchPaged.mock.calls
    .filter(([p]) => p.size === 1 && p.dateFrom === '2020-01-01' && p.customerName === name).length;

  it('0 件のあとに打った語が当たれば、その語の出口は調べない', async () => {
    await mount();
    searchPaged.mockImplementation(listBy('山田'));
    fireEvent.change(box(), { target: { value: '無い人' } });
    await waitFor(() => expect(allPeriodProbes('無い人')).toBe(1), EXIT_WAIT);
    fireEvent.change(box(), { target: { value: '山田' } });
    await screen.findAllByText('山田商店', {}, EXIT_WAIT);
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    expect(searchPaged.mock.calls.filter(([p]) => p.size === 1 && p.customerName === '山田')).toEqual([]);
  });

  it('0 件から別の語でまた 0 件なら、その語を 1 回だけ調べる', async () => {
    await mount();
    searchPaged.mockImplementation(listBy('山田'));
    fireEvent.change(box(), { target: { value: '無い人' } });
    await waitFor(() => expect(allPeriodProbes('無い人')).toBe(1), EXIT_WAIT);
    fireEvent.change(box(), { target: { value: '居ない人' } });
    await waitFor(() => expect(allPeriodProbes('居ない人')).toBeGreaterThan(0), EXIT_WAIT);
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    expect(allPeriodProbes('居ない人')).toBe(1);
  });
});

describe('上のページ送り', () => {
  it('1 ページでも出す（打つたびに出し入れすると表が 61px 上下する・裁定 111）', async () => {
    await mount();
    expect(screen.getByTestId('history-pagination-top')).toBeTruthy();
    searchPaged.mockResolvedValue(rows([slip]));
    fireEvent.change(box(), { target: { value: '山田' } });
    await waitFor(() => expect(lastList().customerName).toBe('山田'));
    expect(screen.getByTestId('history-pagination-top')).toBeTruthy();
  });
});

describe('キーボード', () => {
  it('伝票が開いている間は箱の Enter で探さない', async () => {
    await mount();
    searchPaged.mockResolvedValue(rows([slip]));
    fireEvent.change(box(), { target: { value: '90037' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await screen.findByRole('dialog', { name: /90037/ });
    searchPaged.mockClear();
    fireEvent.keyDown(box(), { key: 'Enter' });
    await new Promise((r) => setTimeout(r, 30));
    expect(searchPaged).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: /90037/ })).toBeTruthy();
  });

  it('伝票が画面に出たその瞬間の Enter でも探さない（層の登記に隙間を作らない）', async () => {
    await mount();
    searchPaged.mockResolvedValue(rows([slip]));
    const input = box();
    fireEvent.change(input, { target: { value: '90037' } });
    // 描画が確定した直後（受動 effect より前）に打つ。待ち時間に頼らず、毎回この隙間を踏む
    let pressed = false;
    const observer = new MutationObserver(() => {
      if (pressed || !screen.queryByRole('dialog', { name: /90037/ })) return;
      pressed = true;
      searchPaged.mockClear();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    observer.observe(document.body, { childList: true, subtree: true });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByRole('dialog', { name: /90037/ });
    observer.disconnect();
    expect(pressed).toBe(true);
    expect(searchPaged).not.toHaveBeenCalled();
  });

  it('＋条件が開いていても箱の Enter は探す（下書きは閉じない）', async () => {
    await mount();
    fireEvent.click(screen.getByTestId('history-conditions-button'));
    searchPaged.mockClear();
    fireEvent.change(box(), { target: { value: '山田' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(searchPaged.mock.calls.filter(([p]) => p.size !== 1).length).toBeGreaterThan(0));
    expect(JSON.parse(localStorage.getItem('search_history_slips:17')!)).toEqual(['山田']);
    expect(screen.getByTestId('history-conditions-popover')).toBeTruthy();
  });

  it('Enter：1 件だけなら開き、最近の検索へ残す', async () => {
    await mount();
    searchPaged.mockResolvedValue(rows([slip]));
    fireEvent.change(box(), { target: { value: '90037' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await screen.findByRole('dialog', { name: /90037/ });
    expect(JSON.parse(localStorage.getItem('search_history_slips:17')!)).toEqual(['90037']);
  });

  it('Enter：2 件以上なら開かない', async () => {
    await mount();
    fireEvent.change(box(), { target: { value: '山田' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(lastList().customerName).toBe('山田'));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('「/」で箱へ、↓で一覧へ、一覧の先頭で↑すると箱へ戻る', async () => {
    await mount();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(box());
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    const rowsNow = document.querySelectorAll<HTMLElement>('[data-history-row]');
    expect(rowsNow.length).toBe(2);
    expect(document.activeElement).toBe(rowsNow[0]);
    fireEvent.keyDown(rowsNow[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rowsNow[1]);
    fireEvent.keyDown(rowsNow[1], { key: 'ArrowUp' });
    fireEvent.keyDown(rowsNow[0], { key: 'ArrowUp' });
    expect(document.activeElement).toBe(box());
  });

  it('Esc：最近の検索を閉じ、次に語を消す', async () => {
    await mount();
    localStorage.setItem('search_history_slips:17', JSON.stringify(['山田', '1234']));
    fireEvent.click(box());
    const recent = screen.getByTestId('history-recent');
    expect(within(recent).getAllByRole('option').length).toBe(2);
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(screen.queryByTestId('history-recent')).toBeNull();
    fireEvent.change(box(), { target: { value: '山田' } });
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box().value).toBe('');
  });

  it('Enter で開いた伝票：焦点を箱に残さず、Esc は語を消さず伝票を閉じる', async () => {
    await mount();
    searchPaged.mockResolvedValue(rows([slip]));
    fireEvent.change(box(), { target: { value: '90037' } });
    box().focus();
    fireEvent.keyDown(box(), { key: 'Enter' });
    await screen.findByRole('dialog', { name: /90037/ });
    expect(document.activeElement).not.toBe(box());
    // 焦点が箱に戻っていても（押した場所に関係なく）奥の語は消さない
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box().value).toBe('90037');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /90037/ })).toBeNull());
    expect(box().value).toBe('90037');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box().value).toBe('');
  });

  it('最近の検索は人ごと（他の人の語は出ない）', async () => {
    await mount();
    localStorage.setItem('search_history_slips:99', JSON.stringify(['他の人の語']));
    fireEvent.click(box());
    expect(screen.queryByTestId('history-recent')).toBeNull();
  });
});
