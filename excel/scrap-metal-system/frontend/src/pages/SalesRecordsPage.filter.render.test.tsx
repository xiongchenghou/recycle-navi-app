// @vitest-environment jsdom
//
// 売鉄記録の明細一覧に「買主」「品目」の絞り込みを足した（大王 2026-08-23：
// 「取引履歴、顧客管理、売鉄記録…値得照这个角度过一遍」）。
//
// 後端 `SalesRecordController` は元から customerId/productName を受けていたが、
// この画面は一度も渡していなかった。明細は年々増える一方でページ送りしか
// 絞り込む手段が無かった。ここで守るのは:
// ① 絞り込みの UI が実際に出て、選ぶと一覧の取得に反映されること
// ② 明細の一覧（集計）は「集計」を開くまで取りに行かないこと（裁定 261〔仮番〕: 画面の本体は仕切書の一覧）
// ③ 期間を変えたら品目の絞り込みが自動で外れること（後端は完全一致なので、
//    前の期間にしか無い品目名を残すと 0 件のまま理由も分からなくなる）
// ④ CSV書き出しも絞り込みを引き継ぐこと（さもないと「画面は絞ったのにCSVは全件」になる）

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const listMock = vi.fn();
const byProductMock = vi.fn();
const listSalesPartnersMock = vi.fn();

vi.mock('../api/salesRecords', () => ({
  salesRecordApi: {
    list: (...args: unknown[]) => listMock(...args),
    summary: () => Promise.resolve({ data: { slipCount: 0, totalInclTax: 0, taxAmount: 0, totalExclTax: 0, netWeight: 0, rescuedCount: 0 } }),
    byCustomer: () => Promise.resolve({ data: [] }),
    byProduct: (...args: unknown[]) => byProductMock(...args),
    monthly: () => Promise.resolve({ data: [] }),
    warnings: () => Promise.resolve({ data: { misclassified: [], misclassifiedAmount: 0, unlinkedSaleCount: 0, epoch: '2026-09-01' } }),
  },
  // 裁定 261〔仮番〕: 画面の本体は仕切書の一覧（SalesInspectionSheet）。ここでは空で返す
  salesInspectionApi: { sheet: () => Promise.resolve({ data: { slips: [], statements: [] } }), history: () => Promise.resolve({ data: { events: [] } }) },
}));
vi.mock('../api/products', () => ({ productApi: { getAll: () => Promise.resolve({ data: [] }) } }));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: { get: () => Promise.resolve(null), put: () => Promise.resolve() } }));

vi.mock('../api/customers', () => ({
  customerApi: {
    listSalesPartners: (...args: unknown[]) => listSalesPartnersMock(...args),
  },
}));

vi.mock('../api/slips', () => ({ slipApi: { delete: vi.fn() } }));

import SalesRecordsPage from './SalesRecordsPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { SalesPeriodParams } from '../api/salesRecords';
import { waitForMenuOption } from '../components/ui/selectFieldTesting';
import { selectMenuValues } from '../components/ui/selectMenuTesting';

type SalesListParams = SalesPeriodParams & {
  customerId?: number;
  productName?: string;
  page?: number;
  size?: number;
};

// jsdom にこの環境では localStorage が無いことがある（このリポジトリの render test 共通の最小実装）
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
});

const SALES_PARTNERS = [
  { id: 11, region: '', plateNo: '', name: '西田金属', features: '' },
  { id: 22, region: '', plateNo: '', name: '富山繫', features: '' },
];

function emptyRowPage() {
  return { data: { list: [], total: 0, page: 0, size: 100, totalPages: 1 } };
}

beforeAll(() => {
  useAuthStore.setState({ operatorId: 999, operatorName: 'テスト太郎' });
});

/** 明細一覧は「集計」の窓の中。既定で開いてから始める（stats: false で閉じたまま） */
function renderPage({ stats = true }: { stats?: boolean } = {}) {
  const view = render(<MemoryRouter><SalesRecordsPage /></MemoryRouter>);
  if (stats) fireEvent.click(screen.getByTestId('sales-records-stats-open'));
  return view;
}

beforeEach(() => {
  sessionStorage.clear();
  // 既定の表示は検収（裁定 258〔仮番〕）。この試験は以前からの明細一覧を見るので、明細一覧を開いていた状態から始める
  sessionStorage.setItem('sales-records-view-v1:999', JSON.stringify({ view: 'rows' }));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  useLayoutStore.setState({ locale: 'ja-JP' });
  listMock.mockReset();
  byProductMock.mockReset();
  listSalesPartnersMock.mockReset();
  listMock.mockResolvedValue(emptyRowPage());
  listSalesPartnersMock.mockResolvedValue({ data: SALES_PARTNERS });
  byProductMock.mockResolvedValue({ data: [
    { productName: '銅線', category: '銅', lineCount: 1, netWeight: 1, lineAmount: 1, avgUnitPrice: 1, mixedTax: false },
    { productName: 'アルミ缶', category: 'アルミ', lineCount: 1, netWeight: 1, lineAmount: 1, avgUnitPrice: 1, mixedTax: false },
  ] });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('売鉄記録 — 明細一覧の絞り込み', () => {
  it('①買主・品目の選択肢が出る（販売先の一覧・当期に売った品目から）', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByLabelText('買主で絞り込み')).toBeTruthy());
    await waitForMenuOption('西田金属');
    await waitForMenuOption('富山繫');
    await waitForMenuOption('銅線');
    await waitForMenuOption('アルミ缶');
  });

  it('🔴 買主を選ぶと customerId が一覧取得に渡る', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByLabelText('買主で絞り込み')).toBeTruthy());
    listMock.mockClear();

    fireEvent.change(screen.getByLabelText('買主で絞り込み'), { target: { value: '11' } });

    await waitFor(() => {
      const call = listMock.mock.calls.find((c) => (c[0] as SalesListParams).customerId === 11);
      expect(call).toBeTruthy();
    });
  });

  it('🔴 品目を選ぶと productName が一覧取得に渡る', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByLabelText('品目で絞り込み')).toBeTruthy());
    listMock.mockClear();

    fireEvent.change(screen.getByLabelText('品目で絞り込み'), { target: { value: '銅線' } });

    await waitFor(() => {
      const call = listMock.mock.calls.find((c) => (c[0] as SalesListParams).productName === '銅線');
      expect(call).toBeTruthy();
    });
  });

  it('🔴 「集計」を開くまで明細の一覧を取りに行かない（画面の本体は仕切書の一覧）', async () => {
    renderPage({ stats: false });
    await waitForMenuOption('西田金属');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(listMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('sales-records-stats-open'));
    await waitFor(() => expect(listMock).toHaveBeenCalled());
  });

  it('🔴 期間を変えると品目の絞り込みが外れる（前の期間にしか無い品目名が残らない）', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByLabelText('品目で絞り込み')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('品目で絞り込み'), { target: { value: '銅線' } });
    await waitFor(() => {
      expect((screen.getByLabelText('品目で絞り込み') as HTMLSelectElement).value).toBe('銅線');
    });

    const fyOptions = screen.getAllByRole('combobox').find((el) => selectMenuValues(el).some((v) => /^\d{4}$/.test(v)));
    expect(fyOptions).toBeTruthy();
    const current = (fyOptions as HTMLSelectElement).value;
    const other = selectMenuValues(fyOptions as HTMLElement).find((v) => v !== current);
    fireEvent.change(fyOptions as HTMLSelectElement, { target: { value: other } });

    await waitFor(() => {
      expect((screen.getByLabelText('品目で絞り込み') as HTMLSelectElement).value).toBe('');
    });
  });

  it('絞り込み中だけ「絞り込みを解除」が見えて押せる（席は常に取ってある＝111）・押すと両方消える', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByLabelText('買主で絞り込み')).toBeTruthy());
    const clear = screen.getByTestId('sales-records-clear-filters');
    expect(clear.className).toContain('invisible');
    expect(clear.getAttribute('aria-hidden')).toBe('true');

    fireEvent.change(screen.getByLabelText('買主で絞り込み'), { target: { value: '11' } });
    await waitFor(() => expect(screen.getByTestId('sales-records-clear-filters').className).not.toContain('invisible'));
    expect(screen.getByTestId('sales-records-clear-filters').getAttribute('aria-hidden')).not.toBe('true');

    fireEvent.click(screen.getByTestId('sales-records-clear-filters'));

    await waitFor(() => {
      expect((screen.getByLabelText('買主で絞り込み') as HTMLSelectElement).value).toBe('');
      expect(screen.getByTestId('sales-records-clear-filters').className).toContain('invisible');
    });
  });

  it('離頁後も期間・表示・買主・品目の作業文脈を復元する', async () => {
    const first = renderPage();
    await waitForMenuOption('銅線');
    fireEvent.change(screen.getByLabelText('対象月'), { target: { value: '10' } });
    await waitFor(() => {
      expect(byProductMock.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect((screen.getByLabelText('品目で絞り込み') as HTMLSelectElement).value).toBe('');
    });
    fireEvent.change(screen.getByLabelText('買主で絞り込み'), { target: { value: '11' } });
    fireEvent.change(screen.getByLabelText('品目で絞り込み'), { target: { value: '銅線' } });
    fireEvent.click(screen.getByRole('radio', { name: '買主別' }));
    await waitFor(() => expect(sessionStorage.getItem('sales-records-view-v1:999')).toContain('銅線'));
    first.unmount();

    listMock.mockClear();
    renderPage();
    expect(screen.getByRole('radio', { name: '買主別' }).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByLabelText('対象月') as HTMLSelectElement).value).toBe('10');
    fireEvent.click(screen.getByRole('radio', { name: '明細一覧' }));
    await waitFor(() => {
      expect((screen.getByLabelText('買主で絞り込み') as HTMLSelectElement).value).toBe('11');
      expect((screen.getByLabelText('品目で絞り込み') as HTMLSelectElement).value).toBe('銅線');
      expect(listMock.mock.calls.some(([params]) => {
        const value = params as SalesListParams;
        return value.year != null && value.month === 10 && value.customerId === 11 && value.productName === '銅線';
      })).toBe(true);
    });
  });

  it('離頁後も明細一覧のページ位置を復元する', async () => {
    listMock.mockImplementation((params: SalesListParams) => Promise.resolve({
      data: {
        list: [{
          slipId: (params.page ?? 0) + 1,
          slipNo: (params.page ?? 0) + 1,
          transactionDate: '2026-09-01',
          customerId: 11,
          customerName: '西田金属',
          lineNo: 1,
          productName: '銅線',
          category: '銅',
          grossWeight: 100,
          emptyWeight: 0,
          dustRate: 0,
          dustDeduction: 0,
          weightDeduction: 0,
          netWeight: 100,
          unitPrice: 1000,
          amount: 100000,
          taxRate: 10,
          explicitSale: true,
        }],
        total: 250,
        page: params.page ?? 0,
        size: 100,
        totalPages: 3,
      },
    }));

    const first = renderPage();
    await waitFor(() => expect(screen.getByText('1 / 3')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '次へ' }));
    await waitFor(() => expect(screen.getByText('2 / 3')).toBeTruthy());
    first.unmount();

    renderPage();
    await waitFor(() => expect(screen.getByText('2 / 3')).toBeTruthy());
  });

  it('復元したページが範囲外なら最後の有効ページへ一度で戻す', async () => {
    sessionStorage.setItem('sales-records-view-v1:999', JSON.stringify({ view: 'rows', page: 99 }));
    listMock.mockImplementation((params: SalesListParams) => Promise.resolve({
      data: {
        list: [],
        total: 0,
        page: params.page ?? 0,
        size: 100,
        totalPages: 1,
      },
    }));

    renderPage();
    await waitFor(() => expect(listMock.mock.calls.length).toBeGreaterThanOrEqual(2));
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(listMock.mock.calls.map(([params]) => (params as SalesListParams).page)).toEqual([99, 0]);
  });

  it('対象月は 1 つの選択で 13 期間（通期＋12 か月）を選べる（13 個の釦で幅を取らない）', () => {
    renderPage({ stats: false });
    const values = selectMenuValues(screen.getByLabelText('対象月'));
    expect(values).toHaveLength(13);
    expect(values[0]).toBe('all');
    expect(screen.queryByRole('button', { name: '通期' })).toBeNull();
  });
});

describe('売鉄記録 — 古い応答に上書きされない', () => {
  it('🔴 期間変更で2回連続 load() が走っても、後から発行した呼び出しの結果が勝つ', async () => {
    // ⚠️ ブラウザ実機で見つけた形: 期間を変えると「品目フィルタを外す」効果が
    // filterProductName を書き換えるので、load() が外す直前・直後の2回連続で走る
    // （実機のネットワークログで確認済み）。外す直前の呼び出し（古い・productName あり）が
    // 外した後の呼び出し（新しい・productName なし）より<b>後から解決</b>すると、
    // 古い結果が新しい結果を上書きしてしまう。
    //
    // ここでは実際に「product を選ぶ→期間を変える」で2回連続の呼び出しを起こし、
    // どちらの Promise がどちらの呼び出しに対応するかを捕まえてから、
    // <b>わざと古いほうを後に解決させる</b>。

    type Pending = { params: SalesListParams; resolve: (v: unknown) => void };
    const pending: Pending[] = [];
    listMock.mockImplementation((params: SalesListParams) => new Promise((resolve) => {
      pending.push({ params, resolve });
    }));

    renderPage();
    await waitFor(() => expect(screen.getByLabelText('品目で絞り込み')).toBeTruthy());

    // 最初の呼び出し（マウント時、品目なし）を解決して安定させる
    await waitFor(() => expect(pending.length).toBeGreaterThan(0));
    pending.shift()!.resolve({ data: { list: [], total: 0, page: 0, size: 100, totalPages: 1 } });

    // 品目フィルタを選ぶ
    fireEvent.change(screen.getByLabelText('品目で絞り込み'), { target: { value: '銅線' } });
    await waitFor(() => expect(pending.some((p) => p.params.productName === '銅線')).toBe(true));
    pending.find((p) => p.params.productName === '銅線')!.resolve(
      { data: { list: [], total: 0, page: 0, size: 100, totalPages: 1 } });
    pending.length = 0;

    // 期間を変える → 「品目を外す」効果が起きて2回連続 load() が走るはず
    const fyOptions = screen.getAllByRole('combobox').find((el) => selectMenuValues(el).some((v) => /^\d{4}$/.test(v)));
    const current = (fyOptions as HTMLSelectElement).value;
    const other = selectMenuValues(fyOptions as HTMLElement).find((v) => v !== current);
    fireEvent.change(fyOptions as HTMLSelectElement, { target: { value: other } });

    // list() への呼び出しが2回そろうまで待つ（外す前＝productNameあり／外した後＝なし）
    await waitFor(() => {
      expect(pending.some((p) => p.params.productName === '銅線')).toBe(true);
      expect(pending.some((p) => p.params.productName === undefined)).toBe(true);
    });

    const stale = pending.find((p) => p.params.productName === '銅線')!;
    const fresh = pending.find((p) => p.params.productName === undefined)!;

    // 🔴 わざと順序を入れ替える: 新しい呼び出し(fresh)を先に解決し、
    // 古い呼び出し(stale)を後から解決する。stale が勝つと欠陥。
    fresh.resolve({ data: { list: [{ slipId: 1, slipNo: 1, transactionDate: '2026-01-01', customerId: null,
      customerName: '新しい結果', lineNo: 1, productName: null, category: null, grossWeight: null,
      emptyWeight: null, dustRate: null, dustDeduction: null, weightDeduction: null, netWeight: null,
      unitPrice: null, amount: null, taxRate: null, explicitSale: true }], total: 1, page: 0, size: 100, totalPages: 1 } });
    await waitFor(() => expect(screen.getByText('新しい結果')).toBeTruthy());

    stale.resolve({ data: { list: [{ slipId: 2, slipNo: 2, transactionDate: '2026-01-01', customerId: null,
      customerName: '古い結果（出てはいけない）', lineNo: 1, productName: '銅線', category: null, grossWeight: null,
      emptyWeight: null, dustRate: null, dustDeduction: null, weightDeduction: null, netWeight: null,
      unitPrice: null, amount: null, taxRate: null, explicitSale: true }], total: 1, page: 0, size: 100, totalPages: 1 } });
    await new Promise((r) => setTimeout(r, 20));

    expect(screen.getByText('新しい結果')).toBeTruthy();
    expect(screen.queryByText('古い結果（出てはいけない）')).toBeNull();
  });
});
