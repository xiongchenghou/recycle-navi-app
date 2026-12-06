// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useNavigate } from 'react-router-dom';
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
vi.mock('../components/CustomerDetailModal', () => ({ default: ({ customerId, onCustomerUpdated, onClose }: {
  customerId: number; onCustomerUpdated: (updated: { id: number; address: string }) => void; onClose: () => void;
}) => <div role="dialog" aria-label="顧客詳細"><button onClick={() => onCustomerUpdated({ id: customerId, address: '試験住所' })}>住所保存成功</button><button onClick={onClose}>詳細を閉じる</button></div> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import CustomerManagement from './CustomerManagement';

const row = (id: number) => ({ id, name: `試験顧客${id}`, plateNo: String(8000 + id), region: '試験', address: '', lastTransactionAt: '2026-09-06T09:00:00' });
const result = (ids: number[], total = ids.length, totalPages = 1) => ({ data: { list: ids.map(row), total, totalPages } });
const deferred = () => {
  let resolve!: (value: ReturnType<typeof result>) => void;
  const promise = new Promise<ReturnType<typeof result>>(r => { resolve = r; });
  return { promise, resolve };
};

beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); }, clear: () => storage.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useCustomerSearchStore.getState().resetAll();
  api.getAllPaged.mockResolvedValue(result([90]));
  api.advancedSearchPaged.mockResolvedValue(result([1]));
  api.getRegions.mockResolvedValue({ data: [] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function BackTrigger() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>ブラウザ戻る</button>;
}
const mount = (url = '/customers?addressMissing=1') => render(
  <MemoryRouter initialEntries={[url]}><CustomerManagement /><BackTrigger /></MemoryRouter>,
);

async function click(element: HTMLElement) { await act(async () => { fireEvent.click(element); }); }
/** v10（裁定 170）: 行の操作はいつも見える「⋯」の中（hover だけの釦は無い） */
async function openRowAction(item: 'detail' | 'edit', index = 0) {
  const menus = await screen.findAllByTestId(/^customer-row-menu-\d+$/);
  await act(async () => { fireEvent.click(menus[index]); });
  await act(async () => { fireEvent.click(screen.getByTestId(`customer-row-${item}`)); });
}

describe('全期間の住所未入力を処理する', () => {
  it('ブラウザの戻るは詳細だけを閉じ、一覧の検索条件とページを維持する', async () => {
    useCustomerSearchStore.setState({ addressMissing: true, customerName: '試験', page: 2 });
    api.advancedSearchPaged.mockResolvedValue(result([21], 21, 2));
    mount('/customers');
    await screen.findAllByText('試験顧客21');
    await openRowAction('detail');
    expect(screen.getByRole('dialog', { name: '顧客詳細' })).toBeTruthy();

    await click(screen.getByRole('button', { name: 'ブラウザ戻る' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '顧客詳細' })).toBeNull());
    expect(useCustomerSearchStore.getState()).toMatchObject({
      addressMissing: true,
      customerName: '試験',
      page: 2,
    });
  });

  it('直近の入口はサーバー365日条件を送り、ブラウザで日付を計算しない', async () => {
    useCustomerSearchStore.setState({ customerName: '旧条件', page: 5, timeRange: 'custom', dateFrom: '2020-01-01' });
    mount('/customers?addressMissing=1&addressMissingRecent=1');
    await screen.findAllByText('試験顧客1');
    expect(api.advancedSearchPaged.mock.lastCall?.[0]).toEqual({ page: 1, size: 20,
      sortBy: 'lastTransactionAt', sortDir: 'desc', addressMissing: true, addressMissingRecent: true, statusCounts: true });
    expect(screen.getByRole('button', { name: '過去365日に取引あり' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('customer-address-scope').textContent).toContain('ホームの通知と同じサーバー時刻');
  });

  it('期間切替は検索を維持して1ページへ戻り、全期間では最近条件を送らない', async () => {
    useCustomerSearchStore.setState({ addressMissing: true, addressMissingRecent: true, customerName: '試験', page: 2 });
    api.advancedSearchPaged.mockResolvedValue(result([1], 40, 2));
    mount('/customers');
    await waitFor(() => expect(api.advancedSearchPaged).toHaveBeenCalled());
    await waitFor(() => expect(screen.getAllByTestId(/^customer-row-menu-\d+$/).length).toBeGreaterThan(0));
    await click(within(screen.getByRole('group', { name: '住所未入力の対象期間' })).getByRole('button', { name: '全期間' }));
    await waitFor(() => expect(api.advancedSearchPaged.mock.lastCall?.[0]).toMatchObject({ page: 1, name: '試験', addressMissing: true }));
    expect(api.advancedSearchPaged.mock.lastCall?.[0]).not.toHaveProperty('addressMissingRecent');
    await click(screen.getByRole('button', { name: '過去365日に取引あり' }));
    await waitFor(() => expect(api.advancedSearchPaged.mock.lastCall?.[0].addressMissingRecent).toBe(true));
    expect(useCustomerSearchStore.getState().customerName).toBe('試験');
  });

  it('最近範囲から切り替えた後に届く古い結果は一覧を戻さない', async () => {
    const slow = deferred();
    api.advancedSearchPaged.mockImplementation((params) => params.addressMissingRecent ? slow.promise : Promise.resolve(result([2])));
    mount('/customers?addressMissing=1&addressMissingRecent=1');
    await waitFor(() => expect(api.advancedSearchPaged).toHaveBeenCalled());
    await click(within(screen.getByRole('group', { name: '住所未入力の対象期間' })).getByRole('button', { name: '全期間' }));
    await screen.findAllByText('試験顧客2');
    await act(async () => { slow.resolve(result([1])); });
    expect(screen.queryByText('試験顧客1')).toBeNull();
    expect(useCustomerSearchStore.getState().addressMissingRecent).toBe(false);
  });

  it('最近の処理後も条件を維持して末ページを戻し、解除時は両条件を消す', async () => {
    useCustomerSearchStore.setState({ addressMissing: true, addressMissingRecent: true, page: 2 });
    api.advancedSearchPaged.mockResolvedValueOnce(result([21], 21, 2))
      .mockResolvedValueOnce(result([], 20, 1)).mockResolvedValueOnce(result([20], 20, 1));
    mount('/customers');
    await screen.findAllByText('試験顧客21');
    await openRowAction('detail');
    await click(screen.getByText('住所保存成功'));
    await waitFor(() => expect(api.advancedSearchPaged).toHaveBeenCalledTimes(3));
    expect(api.advancedSearchPaged.mock.calls.every(([params]) => params.addressMissingRecent === true)).toBe(true);
    await click(screen.getByText('詳細を閉じる'));
    await click(screen.getByRole('button', { name: '住所の条件を解除' }));
    await screen.findAllByText('試験顧客90');
    expect(useCustomerSearchStore.getState()).toMatchObject({ addressMissing: false, addressMissingRecent: false, page: 1 });
  });

  it('入口は古い条件とページを一度に解除し、最初から本物の分页検索を使う', async () => {
    useCustomerSearchStore.setState({ customerName: '前の検索', plateNo: '9999', partnerView: 'SALE', hardToTell: true, page: 8, dateFrom: '2026-09-01', timeRange: 'custom' });
    mount();
    await screen.findAllByText('試験顧客1');
    expect(api.getAllPaged).not.toHaveBeenCalled();
    expect(api.advancedSearchPaged).toHaveBeenCalledTimes(1);
    expect(api.advancedSearchPaged.mock.calls[0][0]).toEqual({ page: 1, size: 20, sortBy: 'lastTransactionAt', sortDir: 'desc', addressMissing: true, statusCounts: true });
    expect(screen.getByTestId('customer-address-scope').textContent).toContain('全期間');
    expect(useCustomerSearchStore.getState()).toMatchObject({ page: 1, addressMissing: true, customerName: '', partnerView: '' });
  });

  it('2ページ目にも住所条件を送り、サーバの同時刻ID順を崩さない', async () => {
    api.advancedSearchPaged.mockResolvedValue(result([2, 1], 120, 6));
    const { container } = mount();
    await screen.findAllByText('試験顧客2');
    const names = [...container.querySelectorAll('tbody tr')].map(e => e.textContent);
    expect(names[0]).toContain('試験顧客2');
    expect(names[1]).toContain('試験顧客1');
    await click(screen.getAllByTitle('次のページ')[0]);
    expect(api.advancedSearchPaged.mock.lastCall?.[0]).toMatchObject({ page: 2, addressMissing: true });
  });

  it('末ページの最後の人に住所を保存したら、有効なページと総数へ追いつく', async () => {
    useCustomerSearchStore.setState({ addressMissing: true, page: 2 });
    api.advancedSearchPaged.mockResolvedValueOnce(result([21], 21, 2))
      .mockResolvedValueOnce(result([], 20, 1))
      .mockResolvedValueOnce(result([20], 20, 1));
    mount('/customers');
    await screen.findAllByText('試験顧客21');
    await openRowAction('detail');
    await click(screen.getByText('住所保存成功'));
    await waitFor(() => expect(api.advancedSearchPaged).toHaveBeenCalledTimes(3));
    expect(api.advancedSearchPaged.mock.calls.map(c => c[0].page)).toEqual([2, 2, 1]);
    expect(useCustomerSearchStore.getState().page).toBe(1);
    expect(screen.getByRole('dialog', { name: '顧客詳細' })).toBeTruthy();
    await click(screen.getByText('詳細を閉じる'));
    expect(screen.queryByText('試験顧客21')).toBeNull();
    expect(screen.getAllByText('試験顧客20').length).toBeGreaterThan(0);
    expect(screen.getByText('20 件')).toBeTruthy();
  });

  it('失敗を完了ゼロ件に見せず、条件を保持して再読み込みできる', async () => {
    api.advancedSearchPaged.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(result([1]));
    mount();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('検索条件に一致する顧客がありません')).toBeNull();
    await click(screen.getByRole('button', { name: '再読み込み' }));
    await screen.findAllByText('試験顧客1');
    expect(api.advancedSearchPaged.mock.lastCall?.[0].addressMissing).toBe(true);
  });

  it('🔴 条件を変えた読み直しが失敗したら、前の行を残したまま「前回のもの」と再試行を出す', async () => {
    api.advancedSearchPaged.mockResolvedValueOnce(result([1]));
    api.getAllPaged.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(result([2]));
    mount();
    await screen.findAllByText('試験顧客1');
    expect(screen.queryByTestId('customer-list-stale')?.textContent ?? '').not.toContain('前回');
    await click(screen.getByRole('button', { name: '住所の条件を解除' }));
    await screen.findByText('最新を読めませんでした。表示は前回のものです');
    expect(screen.getAllByText('試験顧客1').length).toBeGreaterThan(0);
    await click(screen.getByRole('button', { name: '再試行' }));
    await screen.findAllByText('試験顧客2');
    expect(screen.queryByText('最新を読めませんでした。表示は前回のものです')).toBeNull();
  });

  it('解除後に届いた住所検索の遅い結果が通常一覧を上書きしない', async () => {
    const slow = deferred();
    api.advancedSearchPaged.mockReturnValue(slow.promise);
    mount();
    await waitFor(() => expect(api.advancedSearchPaged).toHaveBeenCalled());
    await click(screen.getByRole('button', { name: '住所の条件を解除' }));
    await screen.findAllByText('試験顧客90');
    await act(async () => { slow.resolve(result([1])); });
    expect(screen.queryByText('試験顧客1')).toBeNull();
    expect(screen.queryByTestId('customer-address-scope')).toBeNull();
  });

  it('入力直後に住所フィルタを変えても、400ms後の旧条件で上書きしない', async () => {
    mount('/customers');
    await screen.findAllByText('試験顧客90');
    await act(async () => { fireEvent.change(screen.getByLabelText('顧客を探す'), { target: { value: '試験' } }); });
    // 旧「住所未入力」釦は「資料の状態」の住所✕へ統合（2026-10-22）→ v10 では 2 行目「資料が欠」の住所
    await click(screen.getByTestId('customer-missing-address'));
    await waitFor(() => expect(api.advancedSearchPaged).toHaveBeenCalled());
    // 🔴 「いま数えた回数より増えたら」は**競争**になっている —— 機械が混んだ日は
    //    400ms の防抖がこの行に来る前に焼き切れ、以後もう増えないので 1500ms 待った末に
    //    `expected 2 to be greater than 2` で落ちる（CI に実際に出た文言そのもの）。
    //    ⚠️ 待ち時間を伸ばしても直らない —— 待っているのは**永久に来ないもの**だから。
    //    数えるのは相対値ではなく**絶対値**にする: 防抖が焼けた後は必ず 2 本以上ある。
    await waitFor(
      () => expect(api.advancedSearchPaged.mock.calls.length).toBeGreaterThanOrEqual(2),
      { timeout: 1500 },
    );
    for (const [params] of api.advancedSearchPaged.mock.calls) {
      expect(params).toMatchObject({ name: '試験', statusAddress: 'MISSING' });
    }
  });

  it('空の対象でも全条件クリアでき、通常一覧へ戻る', async () => {
    api.advancedSearchPaged.mockResolvedValue(result([], 0, 0));
    mount();
    await screen.findByText('検索条件に一致する顧客がありません');
    await click(screen.getByRole('button', { name: '条件をクリアして全件表示' }));
    await screen.findAllByText('試験顧客90');
    expect(useCustomerSearchStore.getState().hasActiveFilters()).toBe(false);
  });
});
