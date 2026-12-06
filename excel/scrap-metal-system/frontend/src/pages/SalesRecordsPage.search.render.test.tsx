// @vitest-environment jsdom
//
// 売鉄記録の検索（第 3 便 F）のうち、頁が持つ判断だけを見る:
// ① 打った字は読んでから一覧へ渡す（読みが同じ間は読み直さない）
// ② 探している間は右端の席が「○月に戻す」へ差し替わる（席の幅・高さは同じ・111）
// ③ 件数は「いま探している物」の答えが返ってから言う（前の検索の数を見せない）
// ④ 戻すと、選んでいた年度・月・買主・品目はそのまま
// 一覧（SalesInspectionSheet）は差し替えて、受け取った引数だけを見る（一覧の中は SalesInspectionSheet.render.test の持ち場）

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { LedgerSearch } from '../utils/saleLedgerSearch';

interface SheetProps {
  period: unknown; customerId: number | null; productName: string | null; search?: LedgerSearch | null;
  onSearchInfo?: (info: { key: string; shown: number; truncated: boolean; more?: number; failed?: boolean }) => void;
  onPageAction?: (id: 'stats' | 'csv' | 'search') => void;
}
const sheetProps: SheetProps[] = [];
let sheetMounts = 0;

vi.mock('../components/sales/SalesInspectionSheet', async () => {
  const React = await import('react');
  function SheetStub(props: SheetProps) {
    sheetProps.push(props);
    React.useEffect(() => { sheetMounts++; }, []);
    return React.createElement('div', { 'data-testid': 'sheet-stub' });
  }
  return { default: SheetStub };
});
vi.mock('../api/salesRecords', () => ({
  salesRecordApi: {
    list: () => Promise.resolve({ data: { list: [], total: 0, page: 0, size: 100, totalPages: 1 } }),
    summary: () => Promise.resolve({ data: { slipCount: 0, totalInclTax: 0, taxAmount: 0, totalExclTax: 0, netWeight: 0, rescuedCount: 0 } }),
    byCustomer: () => Promise.resolve({ data: [] }),
    byProduct: () => Promise.resolve({ data: [] }),
    monthly: () => Promise.resolve({ data: [] }),
    warnings: () => Promise.resolve({ data: { misclassified: [], misclassifiedAmount: 0, unlinkedSaleCount: 0, epoch: '2026-09-01' } }),
  },
}));
// 買主の候補（買主を替える場面で選べるように 2 社）
vi.mock('../api/customers', () => ({ customerApi: { listSalesPartners: () => Promise.resolve({ data: [{ id: 11, name: '架空商会A' }, { id: 12, name: '架空商会B' }] }) } }));
vi.mock('../api/slips', () => ({ slipApi: { delete: vi.fn() } }));

import SalesRecordsPage from './SalesRecordsPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => [...store.keys()][i] ?? null,
        get length() { return store.size; },
      },
    });
  }
  useAuthStore.setState({ operatorId: 999, operatorName: 'テスト太郎' });
});

beforeEach(() => {
  sessionStorage.clear();
  // 2026 年度の 11 月・買主 11 を選んでいた状態から始める
  sessionStorage.setItem('sales-records-view-v1:999', JSON.stringify({ fiscalYear: 2026, month: 11, customerId: 11 }));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  useLayoutStore.setState({ locale: 'ja-JP' });
  sheetProps.length = 0;
  sheetMounts = 0;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const last = () => sheetProps[sheetProps.length - 1];
const box = () => screen.getByTestId('sales-records-search') as HTMLInputElement;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const seat = () => screen.getByTestId('sales-records-bar-status');
const statusEl = () => screen.getByTestId('sales-records-search-status');
const status = () => statusEl().textContent;
const label = () => screen.queryByTestId('sales-records-search-label');

describe('売鉄記録 — 検索（頁の判断）', () => {
  it('① 打ち終わりを待ってから、読んだ物を一覧へ渡す。探している間は右端の席が「11 月に戻す」へ差し替わる', async () => {
    render(<MemoryRouter><SalesRecordsPage /></MemoryRouter>);
    await waitFor(() => expect(sheetMounts).toBe(1));
    expect(last().search ?? null).toBeNull();
    const seatClass = seat().className;
    expect(seat().textContent).toBe('2026/11');
    expect(status()).toBe('');
    expect(label()?.textContent).toBe('検索');
    const rowClass = statusEl().parentElement!.className;

    type('539759');
    // 打った直後はまだ探さない（1 字ごとに全期間を探さない）
    expect(last().search ?? null).toBeNull();
    await waitFor(() => expect(last().search).toEqual({ raw: '539759', amount: { lo: 539759, hi: 539759 }, slipNo: 539759, plate: null, text: null }));
    // 一覧は作り直す（前の期間の表を検索の結果として見せない）
    await waitFor(() => expect(sheetMounts).toBe(2));
    // 右端の席: 幅・高さの指定は同じまま、中身だけ「11 月に戻す」
    expect(seat().className).toBe(seatClass);
    expect(seat().textContent).toBe('11 月に戻す');
    // 見出しの行: 探している間は「検索」の 2 字を一言へ差し替える（行そのものは同じ＝高さを決めてある）
    expect(label()).toBeNull();
    expect(statusEl().parentElement!.className).toBe(rowClass);
    expect(rowClass).toContain('h-5');
    // 選んでいた買主はそのまま一覧へ渡っている（黙って条件を変えない）
    expect(last().customerId).toBe(11);
    expect(last().period).toEqual({ year: 2026, month: 11 });
  });

  it('② 件数は、いま探している物の答えが返ってから言う。前の検索の数は見せない', async () => {
    render(<MemoryRouter><SalesRecordsPage /></MemoryRouter>);
    type('53万');
    await waitFor(() => expect(last().search?.amount).toEqual({ lo: 530000, hi: 539999 }));
    expect(status()).toBe('全期間で探しています…');
    // 答えの鍵は「読み＋探す範囲」（買主 11 を選んでいる）
    const key = JSON.stringify({ amountLo: 530000, amountHi: 539999, customerId: 11 });
    act(() => last().onSearchInfo?.({ key, shown: 3, truncated: false }));
    expect(status()).toBe('全期間で探しています・3 件');
    // 上限で切ったときは、並べていない組の数も言う（黙って切らない）
    act(() => last().onSearchInfo?.({ key, shown: 200, truncated: true, more: 37 }));
    // 席は 224px。短く書いて数を必ず見せ、全文は title に置く
    expect(status()).toBe('全期間・200 件＋他 37 件');
    expect(statusEl().title).toBe('全期間で探しています。新しい 200 件だけ出しています（他 37 件は出していません。金額や番号を足して絞ってください）');
    // 読めなかったときは「0 件」と言わない
    act(() => last().onSearchInfo?.({ key, shown: 0, truncated: false, failed: true }));
    expect(status()).toBe('読み込み失敗（0 件ではない）');
    expect(statusEl().title).toBe('読み込めませんでした（0 件という意味ではありません）。下の「再読み込み」でもう一度探せます');
    act(() => last().onSearchInfo?.({ key, shown: 0, truncated: false }));
    expect(status()).toBe('全期間で探しています・0 件');

    // 別の物を探し始めたら、前の「200 件」を新しい検索の数として出さない
    type('No.100512');
    await waitFor(() => expect(last().search?.slipNo).toBe(100512));
    expect(status()).toBe('全期間で探しています…');
  });

  it('③ 読みが同じなら作り直さない（「¥539,759」→「539759円」）。Enter は待たずに探す', async () => {
    render(<MemoryRouter><SalesRecordsPage /></MemoryRouter>);
    await waitFor(() => expect(sheetMounts).toBe(1));
    type('¥539,759');
    fireEvent.keyDown(box(), { key: 'Enter' });
    // Enter の直後（待ち時間なし）に渡っている
    expect(last().search?.amount).toEqual({ lo: 539759, hi: 539759 });
    await waitFor(() => expect(sheetMounts).toBe(2));
    const before = last().search;
    type('539759円');
    await new Promise(r => setTimeout(r, 500));
    expect(last().search).toBe(before);
    expect(sheetMounts).toBe(2);
  });

  it('④ 「11 月に戻す」で検索だけを外す。年度・月・買主はそのまま・欄も空に戻る', async () => {
    render(<MemoryRouter><SalesRecordsPage /></MemoryRouter>);
    type('アルミ');
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(last().search?.text).toBe('アルミ'));
    fireEvent.click(screen.getByTestId('sales-records-search-back'));
    await waitFor(() => expect(last().search ?? null).toBeNull());
    expect(box().value).toBe('');
    expect(seat().textContent).toBe('2026/11');
    expect(status()).toBe('');
    expect(label()?.textContent).toBe('検索');
    expect(last().customerId).toBe(11);
    expect(last().period).toEqual({ year: 2026, month: 11 });
    expect(screen.queryByTestId('sales-records-search-back')).toBeNull();
  });

  it('⑤ 通期を見ていたときは「FY2026 に戻す」', async () => {
    sessionStorage.setItem('sales-records-view-v1:999', JSON.stringify({ fiscalYear: 2026, month: null }));
    render(<MemoryRouter><SalesRecordsPage /></MemoryRouter>);
    type('5678');
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(seat().textContent).toBe('FY2026 に戻す'));
    // 4 桁までの数字は車番＋金額（伝票番号としては探さない）
    expect(last().search).toMatchObject({ amount: { lo: 5678, hi: 5678 }, plate: '5678', slipNo: null });
  });

  it('⑦ 探している間に買主を替えたら、その範囲で探し直す: 一覧を作り直し、前の範囲の件数は見せない', async () => {
    render(<MemoryRouter><SalesRecordsPage /></MemoryRouter>);
    await waitFor(() => expect(sheetMounts).toBe(1));
    type('53万');
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(sheetMounts).toBe(2));
    const key11 = JSON.stringify({ amountLo: 530000, amountHi: 539999, customerId: 11 });
    act(() => last().onSearchInfo?.({ key: key11, shown: 3, truncated: false }));
    expect(status()).toBe('全期間で探しています・3 件');

    // 買主を 11 → 12 へ
    fireEvent.click(screen.getByRole('combobox', { name: '買主で絞り込み' }));
    fireEvent.click(await screen.findByRole('option', { name: '架空商会B' }));
    await waitFor(() => expect(sheetMounts).toBe(3));
    expect(last().customerId).toBe(12);
    // 検索はそのまま（打った字・読みは変えない）。件数は新しい範囲の答えが返るまで言わない
    expect(last().search?.amount).toEqual({ lo: 530000, hi: 539999 });
    expect(box().value).toBe('53万');
    expect(status()).toBe('全期間で探しています…');
    // 前の範囲（買主 11）の答えが遅れて届いても、今の件数としては出さない
    act(() => last().onSearchInfo?.({ key: key11, shown: 3, truncated: false }));
    expect(status()).toBe('全期間で探しています…');
    act(() => last().onSearchInfo?.({ key: JSON.stringify({ amountLo: 530000, amountHi: 539999, customerId: 12 }), shown: 9, truncated: false }));
    expect(status()).toBe('全期間で探しています・9 件');
  });

  it('⑥ 快捷键の「検索欄へ」（一覧から呼ばれる）で検索欄へ移り、打ってある字を選ぶ', async () => {
    render(<MemoryRouter><SalesRecordsPage /></MemoryRouter>);
    await waitFor(() => expect(sheetMounts).toBe(1));
    type('アルミ');
    expect(document.activeElement).not.toBe(box());
    act(() => last().onPageAction?.('search'));
    expect(document.activeElement).toBe(box());
    expect([box().selectionStart, box().selectionEnd]).toEqual([0, 3]);
  });
});
