// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import { useCustomerSearchStore } from '../stores/useCustomerSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

/**
 * 顧客一覧 v10（裁定 170〔仮番〕・大王 2026-11-01）: 検索欄 1 つ・Enter で 1 人なら詳細・「/」で検索欄・
 * 行の「⋯」から開単・「列」は人ごとに覚える。
 */
const api = vi.hoisted(() => ({ getAllPaged: vi.fn(), advancedSearchPaged: vi.fn(), getRegions: vi.fn(), listHidden: vi.fn(), batchAction: vi.fn() }));
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../components/customer/IdDocumentIntakePanel', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  function IntakePanelStub({ onSettled }: { onSettled?: () => void }) {
    useEffect(() => { onSettled?.(); }, [onSettled]);
    return null;
  }
  return { default: IntakePanelStub };
});
vi.mock('../components/CustomerDetailModal', () => ({
  default: ({ customerId }: { customerId: number }) => <div data-testid="detail-stub" data-id={customerId} />,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import CustomerManagement from './CustomerManagement';

const rows = [
  { id: 1, name: '山田 太郎', plateNo: '1001' },
  { id: 2, name: '佐々木', plateNo: '1002' },
  { id: 3, name: '鈴木', plateNo: '1003' },
];
const page = (list: typeof rows) => ({ data: { list, total: list.length, totalPages: 1, hiddenCount: 0 } });

beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); }, clear: () => storage.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', loginCode: 'clerk1' });
  useCustomerSearchStore.getState().resetAll();
  api.getAllPaged.mockResolvedValue(page(rows));
  api.advancedSearchPaged.mockResolvedValue(page(rows));
  api.getRegions.mockResolvedValue({ data: [] });
  api.listHidden.mockResolvedValue({ data: { list: [], total: 0, totalPages: 0 } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useAuthStore.setState({ role: null, loginCode: null }); });

const mount = () => render(
  <MemoryRouter initialEntries={['/customers']}>
    <Routes>
      <Route path="/customers" element={<CustomerManagement />} />
      <Route path="/new-slip" element={<div data-testid="new-slip-page" />} />
    </Routes>
  </MemoryRouter>,
);
async function click(element: HTMLElement) { await act(async () => { fireEvent.click(element); }); }
const query = () => screen.getByTestId('customer-query') as HTMLInputElement;
async function type(value: string) { await act(async () => { fireEvent.change(query(), { target: { value } }); }); }
const lastSearch = () => api.advancedSearchPaged.mock.calls.at(-1)?.[0] as Record<string, unknown> | undefined;

describe('「+N」（裁定 192）', () => {
  const cars = [
    { plateNo: '1001', plateRegion: '足立', plateClass: '300', plateKana: 'ら', lastUsedAt: '2026-11-02', useCount: 12, registered: true },
    { plateNo: '2026', plateRegion: '品川', plateClass: '500', plateKana: 'あ', lastUsedAt: '2026-10-28', useCount: 8 },
    { plateNo: '3003', plateRegion: '', plateClass: '', plateKana: '', lastUsedAt: '2026-10-21', useCount: 1 },
  ];
  const mountWith = async (list: unknown[]) => {
    api.getAllPaged.mockResolvedValue(page(list as typeof rows));
    mount();
    await screen.findByTestId(`customer-row-${(list[0] as { id: number }).id}`);
  };

  it('押すと只読の窓に全部の車・日付・回数。詳細も档案の修正も開かず、Escape は窓だけ閉じる', async () => {
    await mountWith([{ id: 1, name: '山田 太郎', plateNo: '1001', plateHistory: cars, plateHistoryTotal: 3 }]);
    await click(screen.getByTestId('customer-more-cars-1'));
    const panel = screen.getByTestId('customer-cars-panel');
    expect(panel.textContent).toContain('山田 太郎');
    expect(screen.getAllByTestId('customer-car-item')).toHaveLength(3);
    expect(screen.getAllByTestId('customer-car-item')[1].textContent).toContain('20-26');
    expect(screen.getAllByTestId('customer-car-item')[1].textContent).toContain('10/28');
    // 裁定 193: 档案の車（1001）にも印を出さない
    expect(screen.getAllByTestId('customer-car-item')[0].textContent).toContain('10-01');
    expect(screen.getAllByTestId('customer-car-item')[0].textContent).not.toContain('登');
    expect(screen.queryByTestId('detail-stub')).toBeNull();
    expect(panel.querySelector('button')).toBeNull();
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.queryByTestId('customer-cars-panel')).toBeNull();
    expect(screen.getByTestId('customer-row-1')).toBeTruthy();
  });

  it('档案の 1 台だけ・調べていない・車号で探した行には出ない。0 号の客は開いた車の台数', async () => {
    await mountWith([
      { id: 1, name: '一台', plateNo: '1001', plateHistory: [cars[0]], plateHistoryTotal: 1 },
      { id: 2, name: '未調査', plateNo: '1002' },
      { id: 3, name: '車号で', plateNo: '4298', slipPlateNo: '2026', plateHistory: cars, plateHistoryTotal: 3 },
      { id: 4, name: '徒歩', plateNo: '0', plateHistory: cars.slice(1), plateHistoryTotal: 2 },
      { id: 5, name: '档案の車で探した', plateNo: '1005', slipPlateNo: '1005', plateHistory: cars, plateHistoryTotal: 3 },
    ]);
    expect(screen.queryByTestId('customer-more-cars-1')).toBeNull();
    expect(screen.queryByTestId('customer-more-cars-2')).toBeNull();
    expect(screen.queryByTestId('customer-more-cars-3')).toBeNull();
    expect(screen.queryByTestId('customer-more-cars-5')).toBeNull();
    expect(screen.getByTestId('customer-more-cars-4').textContent).toBe('+2');
  });

  it('50 台で切ったときは総数と切った旨を出す', async () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ ...cars[1], plateNo: String(1000 + i) }));
    await mountWith([{ id: 1, name: '運送', plateNo: '1001', plateHistory: many, plateHistoryTotal: 53 }]);
    expect(screen.getByTestId('customer-more-cars-1').textContent).toBe('+52');
    await click(screen.getByTestId('customer-more-cars-1'));
    expect(screen.getByTestId('customer-cars-panel').textContent).toContain('53');
    expect(screen.getByTestId('customer-cars-panel').textContent).toContain('50');
  });
});

describe('検索欄 1 つ（裁定 170）', () => {
  it('🔴 消す × は 1 つだけ: type="search" の原生 × を隠し、自前の × で消せる（大王 2026-11-04「××」）', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    expect(query().type).toBe('search');   // 手機の鍵盤の「検索」と Esc で消す動きは残す
    expect(query().className).toContain('[&::-webkit-search-cancel-button]:hidden');

    await type('山田');
    await click(screen.getByRole('button', { name: /検索語を消す|清空搜索词|Clear search/ }));
    expect(query().value).toBe('');
  });

  it('数字だけ 4 桁まで（全角も）は車号、5 桁以上・氏名は name で引く', async () => {
    mount();
    await screen.findAllByText('山田 太郎');

    await type('１００２');
    await waitFor(() => expect(lastSearch()?.plateNo).toBe('1002'));
    expect(lastSearch()?.name).toBeUndefined();

    await type('12345');   // 5 桁は車号ではない（電話の一部ではなく name 扱い）
    await waitFor(() => expect(lastSearch()?.name).toBe('12345'));
    expect(lastSearch()?.plateNo).toBeUndefined();

    await type('09012345678');
    await waitFor(() => expect(lastSearch()?.name).toBe('09012345678'));
    expect(lastSearch()?.plateNo).toBeUndefined();

    await type('山田');
    await waitFor(() => expect(lastSearch()?.name).toBe('山田'));
  });

  it('Enter: 1 人だけなら詳細を開く・何人もいれば開かない', async () => {
    mount();
    await screen.findAllByText('山田 太郎');

    await type('鈴木');
    await act(async () => { fireEvent.keyDown(query(), { key: 'Enter' }); });
    await waitFor(() => expect(lastSearch()?.name).toBe('鈴木'));
    expect(screen.queryByTestId('detail-stub')).toBeNull();

    api.advancedSearchPaged.mockResolvedValue(page([rows[1]]));
    await type('佐々木');
    await act(async () => { fireEvent.keyDown(query(), { key: 'Enter' }); });
    const detail = await screen.findByTestId('detail-stub');
    expect(detail.getAttribute('data-id')).toBe('2');
  });

  it('🔴 車号で探した行は車牌に探した車号（档案の車号は出さない・大王 2026-11-04）', async () => {
    api.advancedSearchPaged.mockResolvedValue(page([
      { ...rows[0], plateNo: '4298', slipPlateNo: '2026', slipPlateRegion: '湘南' } as typeof rows[number],
    ]));
    mount();
    await screen.findAllByText('山田 太郎');
    await type('2026');
    await waitFor(() => expect(lastSearch()?.plateNo).toBe('2026'));
    const lines = await screen.findAllByTestId('customer-plate-line');
    expect(lines.length).toBeGreaterThan(0);
    await waitFor(() => expect(lines.every(l => l.textContent?.replace(/-/g, '').includes('2026'))).toBe(true));
    expect(document.body.textContent?.replace(/-/g, '')).not.toContain('4298');
  });

  it('🔴 車号で探した行は地域も探した車のもの（档案の車の地名を流用しない・PC の列と手機のカードの両方）', async () => {
    api.advancedSearchPaged.mockResolvedValue(page([
      { ...rows[0], plateNo: '4298', region: '八王子', plateRegion: '八王子', slipPlateNo: '2026', slipPlateRegion: '湘南' } as typeof rows[number],
    ]));
    mount();
    await screen.findAllByText('山田 太郎');
    await type('2026');
    await waitFor(() => expect(document.body.textContent).toContain('湘南'));
    expect(document.body.textContent).not.toContain('八王子');
  });

  it('🔴 探した車に地名が無ければ地域は空（档案の地名で埋めない）', async () => {
    api.advancedSearchPaged.mockResolvedValue(page([
      { ...rows[0], plateNo: '4298', region: '八王子', plateRegion: '八王子', slipPlateNo: '2026' } as typeof rows[number],
    ]));
    mount();
    await screen.findAllByText('山田 太郎');
    await type('2026');
    await waitFor(() => expect(screen.getAllByTestId('customer-plate-line')[0].textContent?.replace(/-/g, '')).toContain('2026'));
    expect(document.body.textContent).not.toContain('八王子');
  });

  it('陽性対照: 普通の行の地域は今まで通り档案の地名', async () => {
    api.getAllPaged.mockResolvedValue(page([{ ...rows[0], region: '八王子' } as typeof rows[number]]));
    mount();
    await screen.findAllByText('山田 太郎');
    expect(document.body.textContent).toContain('八王子');
  });

  it('🔴 档案と違う車号を出している行は、車牌を押しても档案の編集を開かない（直すのは档案の車なので、押した車と食い違う）', async () => {
    api.advancedSearchPaged.mockResolvedValue(page([
      { ...rows[0], plateNo: '4298', slipPlateNo: '2026' } as typeof rows[number],
    ]));
    mount();
    await screen.findAllByText('山田 太郎');
    await type('2026');
    await waitFor(() => expect(lastSearch()?.plateNo).toBe('2026'));
    await waitFor(() => expect(screen.getAllByTestId('customer-plate-line')[0].textContent?.replace(/-/g, '')).toContain('2026'));
    expect(screen.getAllByTestId('customer-plate-line')[0].closest('[role="button"]')).toBeNull();
  });

  it('陽性対照: 档案の車号を出している行は、今まで通り車牌を押して直せる', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    expect(screen.getAllByTestId('customer-plate-line')[0].closest('[role="button"]')).not.toBeNull();
  });

  it('「/」で検索欄へ。入力中の欄では奪わない', async () => {
    mount();
    await screen.findAllByText('山田 太郎');
    expect(document.activeElement).not.toBe(query());
    await act(async () => { fireEvent.keyDown(document.body, { key: '/' }); });
    expect(document.activeElement).toBe(query());
  });
});

describe('行の「⋯」（いつも見える・裁定 170）', () => {
  it('「この人で開単」は名前と車号を伝票入力へ渡して開く（事務員にも出す）', async () => {
    const prefill = vi.fn();
    useSlipTabStore.setState({ prefillCustomer: prefill });
    mount();
    await screen.findAllByText('山田 太郎');
    // hover しなくても釦は在る
    expect(screen.getAllByTestId(/^customer-row-menu-\d+$/)).toHaveLength(3);
    await click(screen.getByTestId('customer-row-menu-2'));
    await click(screen.getByTestId('customer-row-open-slip'));
    expect(prefill).toHaveBeenCalledWith('佐々木', '1002');
    expect(await screen.findByTestId('new-slip-page')).toBeTruthy();
  });
});

describe('「列」は人ごとに覚える', () => {
  it('畳んだ列を出すと、開き直しても出たまま。別の人は既定のまま', async () => {
    const first = mount();
    await screen.findAllByText('山田 太郎');
    await click(screen.getByTestId('customer-columns-menu'));
    const toggle = screen.getByTestId('customer-column-toggle-createdAt') as HTMLInputElement;
    expect(toggle.checked).toBe(false);   // 既定は畳む
    await click(toggle);
    expect((screen.getByTestId('customer-column-toggle-createdAt') as HTMLInputElement).checked).toBe(true);
    first.unmount();

    mount();
    await screen.findAllByText('山田 太郎');
    await click(screen.getByTestId('customer-columns-menu'));
    expect((screen.getByTestId('customer-column-toggle-createdAt') as HTMLInputElement).checked).toBe(true);
    cleanup();

    useAuthStore.setState({ loginCode: 'clerk2' });
    mount();
    await screen.findAllByText('山田 太郎');
    await click(screen.getByTestId('customer-columns-menu'));
    expect((screen.getByTestId('customer-column-toggle-createdAt') as HTMLInputElement).checked).toBe(false);
  });
});

describe('一覧の車号を押す（裁定 233）', () => {
  const list = [{ id: 1, name: '山田 太郎', plateNo: '1001', region: '品川', plateRegion: '品川', plateClass: '300', plateKana: 'あ' }];
  const openPlate = async () => {
    api.getAllPaged.mockResolvedValue(page(list as typeof rows));
    mount();
    const trigger = await screen.findByTitle('クリックして車牌を編集');
    await click(trigger);
    return screen.getByTestId('plate-detail-modal');
  };
  beforeEach(() => { (api as unknown as { update: ReturnType<typeof vi.fn> }).update = vi.fn().mockResolvedValue({ data: {} }); });
  const update = () => (api as unknown as { update: ReturnType<typeof vi.fn> }).update;

  it('大きい窓が開き番号へ焦点。行の詳細は開かない', async () => {
    await openPlate();
    expect(screen.queryByTestId('detail-stub')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('plate-detail-modal-no')));
  });
  it('番号を直して保存すると 1 回だけ書く（name は送らない・地名は 2 列）', async () => {
    await openPlate();
    fireEvent.change(screen.getByTestId('plate-detail-modal-no'), { target: { value: '2002' } });
    expect(update()).not.toHaveBeenCalled();
    await click(screen.getByTestId('plate-detail-modal-save'));
    await waitFor(() => expect(update()).toHaveBeenCalledTimes(1));
    expect(update().mock.calls[0]).toEqual([1, { region: '品川', plateRegion: '品川', plateClass: '300', plateKana: 'あ', plateNo: '2002' }]);
    await waitFor(() => expect(screen.queryByTestId('plate-detail-modal')).toBeNull());
  });
  it('取消は書かない', async () => {
    await openPlate();
    fireEvent.change(screen.getByTestId('plate-detail-modal-no'), { target: { value: '2002' } });
    await click(screen.getByTestId('plate-detail-modal-cancel'));
    expect(update()).not.toHaveBeenCalled();
    expect(screen.queryByTestId('plate-detail-modal')).toBeNull();
  });
});
