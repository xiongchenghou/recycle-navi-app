// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useCustomerSearchStore } from '../stores/useCustomerSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const api = vi.hoisted(() => ({ getAllPaged: vi.fn(), advancedSearchPaged: vi.fn(), getRegions: vi.fn(), idThumbs: vi.fn() }));
const docApi = vi.hoisted(() => ({ getSideImage: vi.fn() }));
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../api/idDocuments', () => ({ idDocumentApi: docApi }));
vi.mock('../components/customer/IdDocumentIntakePanel', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  // 本物と同じく「返った」を 1 回知らせる（知らせないと顧客管理が下の一覧を画かない・裁定 120）
  function IntakePanelStub({ onSettled }: { onSettled?: () => void }) {
    useEffect(() => { onSettled?.(); }, [onSettled]);
    return null;
  }
  return { default: IntakePanelStub };
});
vi.mock('../components/CustomerDetailModal', () => ({ default: ({ customerId, onCustomerUpdated, onIdDocumentsChanged }: {
  customerId: number; onCustomerUpdated: (u: { id: number; phone: string }) => void; onIdDocumentsChanged?: () => void;
}) => <div role="dialog" aria-label="顧客詳細">
  <button onClick={() => onCustomerUpdated({ id: customerId, phone: '0901234' })}>電話保存成功</button>
  <button onClick={() => onIdDocumentsChanged?.()}>証明書追加成功</button>
</div> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import CustomerManagement from './CustomerManagement';
import { __clearCustomerIdThumbCacheForTest } from '../hooks/useCustomerIdThumbs';

const counts = {
  idImage: { has: 1200, missing: 7800 },
  name: { full: 5000, surnameOnly: 3000, unsure: 1000 },
  address: { has: 8000, missing: 1000 },
  phone: { has: 3000, missing: 6000 },
};
const rows = [
  { id: 1, name: '山田 太郎', plateNo: '1001', dataStatus: { idImageCount: 2, name: 'FULL', address: true, phone: false } },
  { id: 2, name: '株式会社', plateNo: '1002', dataStatus: { idImageCount: 0, name: 'CORPORATE', address: false, phone: true } },
  { id: 3, name: '佐々木', plateNo: '1003', dataStatus: { idImageCount: 0, name: 'UNSURE', address: false, phone: false } },
];
const result = () => ({ data: { list: rows, total: 2, totalPages: 1, statusCounts: counts } });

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
  api.getAllPaged.mockResolvedValue(result());
  api.advancedSearchPaged.mockResolvedValue(result());
  api.getRegions.mockResolvedValue({ data: [] });
  api.idThumbs.mockResolvedValue({ data: [{ customerId: 1, documentId: 91, thumbMime: 'image/jpeg', thumbBase64: 'AAAA' }] });
  docApi.getSideImage.mockResolvedValue({ data: { mime: 'image/jpeg', imageBase64: 'BBBB' } });
  __clearCustomerIdThumbCacheForTest();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const mount = () => render(<MemoryRouter initialEntries={['/customers']}><CustomerManagement /></MemoryRouter>);
async function click(element: HTMLElement) { await act(async () => { fireEvent.click(element); }); }
const group = (field: string) => within(screen.getByTestId(`data-status-${field}`));
/** 資料の状態の全部の選択肢は「地区・期間」の畳みの中（裁定 170）。2 行目の 4 釦は「欠」だけの近道 */
async function openPanel() { await click(screen.getByTestId('customer-more-filters')); }

describe('顧客管理「資料の状態」（2026-10-22）', () => {
  it('既定一覧でも各選択肢に後端の人数を出し、行の最左に 4 つの印を出す（法人は「法人」・画像は枚数）', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    await openPanel();
    expect(group('idImage').getByRole('button', { name: /画像なし/ }).textContent).toContain('7,800');
    expect(group('name').getByRole('button', { name: /姓だけ/ }).textContent).toContain('3,000');
    expect(group('name').getByRole('button', { name: /不確定/ }).textContent).toContain('1,000');
    expect(group('name').getByRole('button', { name: /全名/ }).textContent).toContain('5,000');
    expect(group('phone').getByRole('button', { name: /電話あり/ }).textContent).toContain('3,000');

    const table = screen.getByRole('table');
    const firstRow = within(table).getAllByRole('row')[1];
    const firstCell = within(firstRow).getAllByRole('cell')[0];
    const marks = within(firstCell).getByTestId('data-status-marks');
    expect([...marks.children].map((m) => `${m.getAttribute('data-field')}:${m.getAttribute('data-tone')}`))
      .toEqual(['idImage:ok', 'name:ok', 'address:ok', 'phone:missing']);
    // 1 行に 4 つの点「証 名 住 電」。詳細は読み上げの文と hover の札
    expect(marks.textContent).toBe('証名住電');
    expect(marks.getAttribute('aria-label')).toBe('証明書画像: あり（2枚） / 氏名: 全名 / 住所: あり / 電話: なし');
    const corp = within(within(table).getAllByRole('row')[2]).getByTestId('data-status-marks');
    expect(corp.getAttribute('aria-label')).toContain('氏名: 法人');
    expect(corp.getAttribute('aria-label')).toContain('証明書画像: なし');
    const unsure = within(within(table).getAllByRole('row')[3]).getByTestId('data-status-marks');
    expect(unsure.querySelector('[data-field="name"]')?.getAttribute('data-tone')).toBe('unsure');
    expect(unsure.getAttribute('aria-label')).toContain('氏名: 不確定');
    expect(screen.queryByTestId('data-status-tip')).toBeNull();
    await act(async () => { fireEvent.mouseEnter(marks.parentElement!); });
    const tip = screen.getByTestId('data-status-tip');
    expect(tip.textContent).toContain('電話なし');
    await act(async () => { fireEvent.mouseLeave(marks.parentElement!); });
    expect(screen.queryByTestId('data-status-tip')).toBeNull();
    // 旧「本人確認 未取得のみ」「住所未入力」の釦は状態条へ統合して出さない
    expect(screen.queryByRole('button', { name: /本人確認 未取得のみ/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '住所未入力' })).toBeNull();
  });

  it('押した項目は検索経路へ送り（氏名は口径 A の 3 段）、叠加でき、同じ釦をもう一度押すと外れて既定一覧へ戻る', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    await openPanel();
    await click(group('idImage').getByRole('button', { name: /画像なし/ }));
    await waitFor(() => expect(api.advancedSearchPaged.mock.lastCall?.[0]).toEqual({
      page: 1, size: 20, sortBy: 'lastTransactionAt', sortDir: 'desc', statusIdImage: 'MISSING', statusCounts: true,
    }));
    await click(group('name').getByRole('button', { name: /姓だけ/ }));
    await waitFor(() => expect(api.advancedSearchPaged.mock.lastCall?.[0]).toMatchObject({
      statusIdImage: 'MISSING', statusName: 'SURNAME_ONLY', statusCounts: true,
    }));
    await click(group('name').getByRole('button', { name: /不確定/ }));
    await waitFor(() => expect(api.advancedSearchPaged.mock.lastCall?.[0]).toMatchObject({ statusName: 'UNSURE' }));
    await click(group('name').getByRole('button', { name: /姓だけ/ }));
    expect(group('name').getByRole('button', { name: /姓だけ/ }).getAttribute('aria-pressed')).toBe('true');

    await click(group('name').getByRole('button', { name: /姓だけ/ }));
    const before = api.getAllPaged.mock.calls.length;
    await click(group('idImage').getByRole('button', { name: /画像なし/ }));
    await waitFor(() => expect(api.getAllPaged.mock.calls.length).toBeGreaterThan(before));
    await waitFor(() => expect(group('idImage').getByRole('button', { name: /全部/ }).getAttribute('aria-pressed')).toBe('true'));
    expect(api.getAllPaged.mock.lastCall).toEqual([1, 20, 'lastTransactionAt', 'desc']);
  });

  it('詳細で資料を補ったら・証明書を足したら、同じ条件で一覧と人数を取り直す（印が古いまま残らない）', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    await openPanel();
    await click(group('phone').getByRole('button', { name: /電話なし/ }));
    await waitFor(() => expect(api.advancedSearchPaged).toHaveBeenCalledTimes(1));
    await click(within(screen.getByRole('table')).getAllByRole('row')[1]);
    await click(await screen.findByRole('button', { name: '電話保存成功' }));
    await waitFor(() => expect(api.advancedSearchPaged).toHaveBeenCalledTimes(2));
    await click(screen.getByRole('button', { name: '証明書追加成功' }));
    await waitFor(() => expect(api.advancedSearchPaged).toHaveBeenCalledTimes(3));
    expect(api.advancedSearchPaged.mock.lastCall?.[0]).toMatchObject({ statusPhone: 'MISSING', statusCounts: true });
  });

  it('別ページで絞ったら 1 ページへ戻り、条件クリアで資料の状態も外れる', async () => {
    useCustomerSearchStore.setState({ page: 3 });
    mount();
    await screen.findAllByText('山田 太郎');
    await openPanel();
    await click(group('phone').getByRole('button', { name: /電話なし/ }));
    await waitFor(() => expect(api.advancedSearchPaged.mock.lastCall?.[0]).toMatchObject({ page: 1, statusPhone: 'MISSING' }));
    expect(useCustomerSearchStore.getState().hasActiveFilters()).toBe(true);
    await click(screen.getByRole('button', { name: /条件クリア|クリア/ }));
    expect(useCustomerSearchStore.getState().dataStatus).toEqual({});
    expect(useCustomerSearchStore.getState().hasActiveFilters()).toBe(false);
  });

  it('証明書列：画像を持つ客だけ頁ごとに 1 回まとめて引き、無い客は空。押すと拡大（詳細は開かない）', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    const table = screen.getByRole('table');
    const thumb = await within(table).findByTestId('customer-list-id-thumb');
    expect(thumb.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
    // 画像を持つのは 1 だけ（idImageCount 0 の 2・3 は問い合わせない）
    expect(api.idThumbs).toHaveBeenCalledTimes(1);
    expect(api.idThumbs.mock.calls[0][0]).toEqual([1]);
    expect(within(within(table).getAllByRole('row')[2]).getByTestId('customer-list-id-empty')).toBeTruthy();
    // 特徴写真の格はもう出さない
    expect(within(table).queryAllByTestId('customer-list-id-cell')).toHaveLength(1);

    await click(within(table).getByTestId('customer-list-id-cell'));
    expect(screen.queryByRole('dialog', { name: '顧客詳細' })).toBeNull();
    const zoom = await screen.findByTestId('customer-list-id-zoom-image');
    expect(zoom.getAttribute('src')).toBe('data:image/jpeg;base64,BBBB');
    expect(docApi.getSideImage.mock.calls[0].slice(0, 3)).toEqual([1, 'FRONT', undefined]);
    await click(screen.getByRole('button', { name: '顧客詳細を開く' }));
    expect(await screen.findByRole('dialog', { name: '顧客詳細' })).toBeTruthy();
    expect(screen.queryByTestId('customer-list-id-zoom')).toBeNull();
  });

  it('取り直し（保存後の refreshTick）では控えから出し、同じ頁の監査を水増ししない', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    await within(screen.getByRole('table')).findByTestId('customer-list-id-thumb');
    await click(within(screen.getByRole('table')).getAllByRole('row')[1]);
    await click(await screen.findByRole('button', { name: '電話保存成功' }));
    await waitFor(() => expect(api.getAllPaged.mock.calls.length).toBeGreaterThan(1));
    expect(api.idThumbs).toHaveBeenCalledTimes(1);
    // 証明書を足した顧客だけは控えを捨てて引き直す
    await click(screen.getByRole('button', { name: '証明書追加成功' }));
    await waitFor(() => expect(api.idThumbs).toHaveBeenCalledTimes(2));
    expect(api.idThumbs.mock.calls[1][0]).toEqual([1]);
  });
});
