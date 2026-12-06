// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useCustomerSearchStore } from '../stores/useCustomerSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const api = vi.hoisted(() => ({ getAllPaged: vi.fn(), advancedSearchPaged: vi.fn(), getRegions: vi.fn() }));
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../components/customer/IdDocumentIntakePanel', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  // 本物と同じく「返った」を 1 回知らせる（知らせないと顧客管理が下の一覧を画かない・裁定 120）
  function IntakePanelStub({ onSettled }: { onSettled?: () => void }) {
    useEffect(() => { onSettled?.(); }, [onSettled]);
    return null;
  }
  return { default: IntakePanelStub };
});
vi.mock('../components/CustomerDetailModal', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import CustomerManagement from './CustomerManagement';
import '../components/ui/selectFieldTesting';

const result = (names = ['先頭顧客', '後尾顧客'], total = names.length, totalPages = 1) => ({ data: {
  list: names.map((name, index) => ({ id: index + 1, name, plateNo: String(index + 1), totalTransactions: 0 })), total, totalPages,
} });
const deferred = () => {
  let resolve!: (value: ReturnType<typeof result>) => void;
  const promise = new Promise<ReturnType<typeof result>>(r => { resolve = r; });
  return { promise, resolve };
};
const mount = () => render(<MemoryRouter initialEntries={['/customers']}><CustomerManagement /></MemoryRouter>);
async function click(element: HTMLElement) { await act(async () => { fireEvent.click(element); }); }
/** 既定で畳んだ列（登録日・登録番号・支払条件・特徴・本人確認）は「列」で出してから押す（裁定 170） */
async function showColumn(key: string) {
  await click(screen.getByTestId('customer-columns-menu'));
  const toggle = screen.queryByTestId(`customer-column-toggle-${key}`) as HTMLInputElement | null;
  if (toggle && !toggle.checked) await click(toggle);
  await click(screen.getByTestId('customer-columns-menu'));
}
async function loaded() { await screen.findAllByText('先頭顧客'); }

beforeEach(() => {
  vi.resetAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); }, clear: () => storage.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useCustomerSearchStore.getState().resetAll();
  api.getAllPaged.mockResolvedValue(result());
  api.advancedSearchPaged.mockResolvedValue(result());
  api.getRegions.mockResolvedValue({ data: [] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const columns = [
  ['ナンバー', 'plateNo', 'asc'], ['顧客名', 'name', 'asc'], ['地域', 'region', 'asc'],
  ['登録番号', 'invoiceRegistration', 'asc'], ['登録日', 'createdAt', 'desc'],
  ['最終取引', 'lastTransactionAt', 'desc'], ['取引数', 'totalTransactions', 'desc'],
  ['累計金額', 'totalAmount', 'desc'], ['特徴', 'features', 'asc'],
] as const;

describe('サーバ分页の並び順と操作', () => {
  it('1万人の総件数でも選択した100件だけを受け取り、数千行をDOMへ展開しない', async () => {
    const names = Array.from({ length: 100 }, (_, index) => `規模検証顧客${index + 1}`);
    useCustomerSearchStore.setState({ size: 100 });
    api.getAllPaged.mockResolvedValue(result(names, 10_000, 100));
    const { container } = mount();

    await screen.findAllByText('規模検証顧客1');
    expect(api.getAllPaged).toHaveBeenCalledWith(1, 100, 'lastTransactionAt', 'desc');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(100);
    // Desktop table and mobile cards coexist behind responsive CSS, so each page row
    // appears at most twice in the DOM. The 10,000-row total must never be expanded.
    expect(container.querySelectorAll('tbody tr, ul.md\\:hidden > li').length).toBeLessThanOrEqual(200);
    expect(screen.getAllByRole('status').some((status) => status.textContent?.includes('10,000'))).toBe(true);
    expect(screen.getAllByTitle('最後のページ').length).toBeGreaterThan(0);
    // 頁送りは表の下だけ（裁定 170）
    expect(screen.getAllByRole('textbox', { name: 'ページ番号を入力して移動' })).toHaveLength(1);
    // かな・分類・地域は「地区・期間」の畳みの中（押せば出る）
    expect(screen.queryByRole('textbox', { name: 'かな選択' })).toBeNull();
    await click(screen.getByTestId('customer-more-filters'));
    expect(screen.getByRole('textbox', { name: 'かな選択' })).toBeTruthy();
  });

  it('言語切替は画面文言だけを替え、顧客名を翻訳せず一覧を再取得しない', async () => {
    mount(); await loaded();
    const calls = api.getAllPaged.mock.calls.length;
    expect(screen.getByText('顧客管理')).toBeTruthy();

    await act(async () => { useLayoutStore.setState({ locale: 'zh-CN' }); });
    expect(screen.getByText('客户管理')).toBeTruthy();
    expect(screen.getAllByText('先頭顧客').length).toBeGreaterThan(0);
    expect(api.getAllPaged).toHaveBeenCalledTimes(calls);

    await act(async () => { useLayoutStore.setState({ locale: 'en-US' }); });
    expect(screen.getByText('Customer management')).toBeTruthy();
    expect(screen.getAllByText('先頭顧客').length).toBeGreaterThan(0);
    expect(api.getAllPaged).toHaveBeenCalledTimes(calls);
  });

  it.each(columns)('%s は列全体の方向をサーバに渡し、もう一度押すと再取得する', async (label, key, defaultDir) => {
    mount(); await loaded();
    expect(api.getAllPaged.mock.calls[0]).toEqual([1, 20, 'lastTransactionAt', 'desc']);
    // 最終取引は初期選択なので、いったん別の列に切り替える。
    if (key === 'lastTransactionAt') await click(screen.getByRole('button', { name: '顧客名で並べ替え' }));
    await showColumn(key);
    const button = screen.getByRole('button', { name: `${label}で並べ替え` });
    await click(button);
    expect(api.getAllPaged.mock.lastCall).toEqual([1, 20, key, defaultDir]);
    expect(button.closest('th')?.getAttribute('aria-sort')).toBe(defaultDir === 'asc' ? 'ascending' : 'descending');
    const calls = api.getAllPaged.mock.calls.length;
    await click(button);
    expect(api.getAllPaged).toHaveBeenCalledTimes(calls + 1);
    expect(api.getAllPaged.mock.lastCall).toEqual([1, 20, key, defaultDir === 'asc' ? 'desc' : 'asc']);
  });

  it('別ページで並べ替えたら1ページへ戻り、APIの順番を再ソートしない', async () => {
    api.getAllPaged.mockResolvedValue(result(['先頭顧客', '後尾顧客'], 40, 2));
    const { container } = mount(); await loaded();
    await click(screen.getAllByTitle('次のページ')[0]);
    expect(api.getAllPaged.mock.lastCall?.[0]).toBe(2);
    api.getAllPaged.mockResolvedValue(result(['Z先頭', 'A後尾'], 40, 2));
    await click(screen.getByRole('button', { name: '顧客名で並べ替え' }));
    expect(api.getAllPaged.mock.lastCall).toEqual([1, 20, 'name', 'asc']);
    expect([...container.querySelectorAll('tbody tr')].map(row => row.textContent)).toEqual([
      expect.stringContaining('Z先頭'), expect.stringContaining('A後尾'),
    ]);
  });

  it('読み込み中も並べ替えボタンの焦点を保ち、古い行は操作できない', async () => {
    const { container } = mount(); await loaded();
    const slow = deferred(); api.getAllPaged.mockReturnValueOnce(slow.promise);
    const button = screen.getByRole('button', { name: '顧客名で並べ替え' });
    button.focus(); await click(button);
    expect(document.activeElement).toBe(button);
    expect(container.querySelector('tbody')?.hasAttribute('inert')).toBe(true);
    expect(screen.getAllByRole('status').some(el => el.textContent === '更新中…')).toBe(true);
    await act(async () => { slow.resolve(result()); });
    expect(document.activeElement).toBe(button);
    expect(container.querySelector('tbody')?.hasAttribute('inert')).toBe(false);
  });

  it('前の並べ替え応答が遅れても最新方向の結果を上書きしない', async () => {
    mount(); await loaded();
    const slow = deferred(); api.getAllPaged.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(result(['最新降順']));
    const button = screen.getByRole('button', { name: '顧客名で並べ替え' });
    await click(button); await click(button);
    await screen.findAllByText('最新降順');
    await act(async () => { slow.resolve(result(['遅い昇順'])); });
    expect(screen.queryByText('遅い昇順')).toBeNull();
    expect(button.closest('th')?.getAttribute('aria-sort')).toBe('descending');
  });

  it('1ページしかない手機にも並べ替え入口がある', async () => {
    mount(); await loaded();
    await act(async () => { fireEvent.change(screen.getByLabelText('並び順'), { target: { value: 'totalAmount' } }); });
    expect(api.getAllPaged.mock.lastCall).toEqual([1, 20, 'totalAmount', 'desc']);
    await click(screen.getByRole('button', { name: '降順 ↓' }));
    expect(api.getAllPaged.mock.lastCall).toEqual([1, 20, 'totalAmount', 'asc']);
  });

  it('サーバが対応しない複合列には並べ替えを装う入口を出さない', async () => {
    mount(); await loaded();
    expect(screen.queryByRole('button', { name: '区分で並べ替え' })).toBeNull();
    expect(screen.getByRole('button', { name: '区分列を移動' })).toBeTruthy();
    await act(async () => { useCustomerSearchStore.getState().setPartnerView('SALE'); });
    expect(screen.queryByRole('button', { name: '回収条件で並べ替え' })).toBeNull();
    expect(screen.queryByRole('button', { name: '販売税率で並べ替え' })).toBeNull();
    expect(screen.getByRole('button', { name: '回収条件列を移動' })).toBeTruthy();
  });

  it('条件ありのAPIにも方向と条件を送り、直接一致・旧名一致の返却順を保つ', async () => {
    useCustomerSearchStore.setState({ customerName: '旧社名', addressMissing: true, partnerView: 'PURCHASE' });
    api.advancedSearchPaged.mockResolvedValue({ data: { list: [
      { id: 2, name: 'Z直接一致', plateNo: '20' },
      { id: 1, name: 'A旧名一致', plateNo: '1', matchedFormerIdentity: true, formerName: '旧社名' },
    ], total: 2, totalPages: 1 } });
    const { container } = mount(); await screen.findAllByText('Z直接一致');
    await showColumn('invoiceRegistration');
    await click(screen.getByRole('button', { name: '登録番号で並べ替え' }));
    expect(api.advancedSearchPaged.mock.lastCall?.[0]).toEqual({ page: 1, size: 20, sortBy: 'invoiceRegistration', sortDir: 'asc', name: '旧社名', addressMissing: true, isSalesPartner: false, statusCounts: true });
    expect(container.querySelector('tbody tr')?.textContent).toContain('Z直接一致');
  });

  it('見分けがつかない客は、それまでの昇順に引きずられず取引数の多い順', async () => {
    mount(); await loaded();
    await click(screen.getByRole('button', { name: '顧客名で並べ替え' }));
    await click(screen.getByRole('button', { name: /見分けがつかない/ }));
    expect(api.advancedSearchPaged.mock.lastCall?.[0]).toMatchObject({ sortBy: 'totalTransactions', sortDir: 'desc', hardToTell: true });
  });

  it('月結顧客だけをサーバで絞り、PC表と手機カードに支払条件を表示する', async () => {
    api.advancedSearchPaged.mockResolvedValue({ data: { list: [{
      id: 31, name: '月結試験会社', plateNo: '3100', totalTransactions: 8,
      defaultPaymentMethod: 'MONTHLY', closingDay: 31, paymentDay: 1,
    }], total: 1, totalPages: 1 } });
    mount(); await loaded();

    const filter = screen.getByRole('button', { name: '月結顧客' });
    await click(filter);
    await screen.findAllByText('月結試験会社');

    expect(filter.getAttribute('aria-pressed')).toBe('true');
    expect(api.advancedSearchPaged.mock.lastCall?.[0]).toEqual({
      page: 1, size: 20, sortBy: 'lastTransactionAt', sortDir: 'desc', defaultPaymentMethod: 'MONTHLY', statusCounts: true,
    });
    expect(screen.getAllByText('月結').length).toBeGreaterThan(0);
    // 支払条件の列は既定で畳み、名前の後ろの札「月結」の hover に条件の全文（裁定 170）
    const chip = document.querySelector('[data-chip="monthly"]');
    expect(chip?.getAttribute('title')).toContain('月末締／翌月1日支払');
    await showColumn('purchaseTerms');
    expect(screen.getByRole('button', { name: '支払条件列を移動' })).toBeTruthy();
    expect(screen.getAllByText('月末締／翌月1日支払').length).toBeGreaterThan(0);

    await click(filter);
    await waitFor(() => expect(api.getAllPaged.mock.calls.length).toBeGreaterThan(1));
    expect(useCustomerSearchStore.getState().monthlyPaymentOnly).toBe(false);
  });

  it('条件クリアは全条件・ページを戻し、直前の入力タイマーを残さない', async () => {
    mount(); await loaded();
    await click(screen.getByRole('button', { name: '顧客名で並べ替え' }));
    vi.useFakeTimers();
    await act(async () => { fireEvent.change(screen.getByLabelText('顧客を探す'), { target: { value: '入力途中' } }); });
    await click(screen.getByRole('button', { name: 'クリア' }));
    const calls = api.getAllPaged.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(api.getAllPaged).toHaveBeenCalledTimes(calls);
    expect(api.advancedSearchPaged).not.toHaveBeenCalled();
    expect(api.getAllPaged.mock.lastCall).toEqual([1, 20, 'name', 'asc']);
    expect(useCustomerSearchStore.getState().hasActiveFilters()).toBe(false);
  });

  it('全フィルタと末ページからクリアしても条件が残らない', async () => {
    useCustomerSearchStore.setState({ customerName: '旧名', plateNo: '1234', region: '横浜', plateClass: '100', plateKana: 'あ', timeRange: 'custom', dateFrom: '2026-01-01', dateTo: '2026-09-06', page: 4, size: 100, partnerView: 'SALE', hardToTell: true, addressMissing: true, monthlyPaymentOnly: true });
    api.advancedSearchPaged.mockResolvedValue(result(['先頭顧客'], 400, 4));
    mount(); await loaded();
    await click(screen.getByRole('button', { name: 'クリア' }));
    await waitFor(() => expect(api.getAllPaged).toHaveBeenCalled());
    expect(useCustomerSearchStore.getState()).toMatchObject({ customerName: '', plateNo: '', region: '', plateClass: '', plateKana: '', timeRange: 'all', dateFrom: '', dateTo: '', page: 1, size: 20, partnerView: '', hardToTell: false, addressMissing: false, monthlyPaymentOnly: false });
  });
});
