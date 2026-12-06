// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { idDocumentApi } from '../api/idDocuments';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer, PlateHistoryCar } from '../types';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); }, clear: () => values.clear() } });
  }
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
});
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 9 });
  vi.spyOn(customerApi, 'listContacts').mockResolvedValue({ data: [] } as never);
  vi.spyOn(idDocumentApi, 'getSideImage').mockRejectedValue(new Error('none'));
  vi.mocked(toast).mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const car = (plateNo: string, over: Partial<PlateHistoryCar> = {}): PlateHistoryCar => ({
  plateNo, plateRegion: '', plateClass: '', plateKana: '', lastUsedAt: '2026-11-02', useCount: 2, ...over,
});
const customer = (over: Partial<Customer>) => ({ id: 1, name: '合成車客', plateNo: '4298', region: '', features: '',
  plateRegion: '横浜', plateClass: '100', plateKana: 'あ', ...over }) as Customer;
function show(c: Customer, typedPlateNo = '') {
  const onSelect = vi.fn();
  render(<MemoryRouter><CustomerSearchDropdown results={[c]} onSelect={onSelect} visible loading={false}
    counterTestMode={false} typedPlateNo={typedPlateNo} /></MemoryRouter>);
  return { onSelect };
}
const two = [car('4298', { plateRegion: '横浜', plateClass: '100', plateKana: 'あ', registered: true }), car('2026', { plateRegion: '品川', plateClass: '300', plateKana: 'さ' })];

describe('名前で探した候補に客が開いた車を添える（大王 2026-11-04 問答卡）', () => {
  it('車を押す＝客とこの車を選ぶ（chosenCar の印つき）。行の他の所は押さない限り動かない', () => {
    const { onSelect } = show(customer({ plateHistory: two, plateHistoryTotal: 2 }));
    const cars = screen.getAllByTestId('candidate-car');
    expect(cars).toHaveLength(2);
    fireEvent.mouseDown(cars[1]);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(cars[1]);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ id: 1, plateNo: '2026', plateRegion: '品川', plateClass: '300', plateKana: 'さ' });
    expect(onSelect.mock.calls[0][1]).toEqual({ chosenCar: true, historyCar: true });
  });

  it('🔴 裁定 204: 档案の車を押したときは履歴の車の印を付けない（完了で档案へ書く口径のまま）', () => {
    const { onSelect } = show(customer({ plateHistory: two, plateHistoryTotal: 2 }));
    fireEvent.click(screen.getAllByTestId('candidate-car')[0]);
    expect(onSelect.mock.calls[0][1]).toEqual({ chosenCar: true, historyCar: false });
  });

  it('🔴 裁定 193: 档案の車にも印を出さない（2026 が未登録に見えるので大王が撤去）', () => {
    show(customer({ plateHistory: two, plateHistoryTotal: 2 }));
    const cars = screen.getAllByTestId('candidate-car');
    expect(cars[0].textContent).toContain('42-98');
    expect(cars[0].textContent).not.toContain('登');
    expect(cars[0].querySelector('.cand-car__reg')).toBeNull();
  });

  it('車号だけの車は前の档案の詳細を付けない（「詳細なし」と出す）', () => {
    const { onSelect } = show(customer({ plateHistory: [two[0], car('7777')], plateHistoryTotal: 2 }));
    expect(screen.getByText('詳細なし')).toBeTruthy();
    fireEvent.click(screen.getAllByTestId('candidate-car')[1]);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ plateNo: '7777', plateRegion: '', plateClass: '', plateKana: '' });
  });

  it('打ってあった別の車号を替えたら一度だけ知らせる・同じ車号や空なら知らせない', () => {
    show(customer({ plateHistory: two, plateHistoryTotal: 2 }), '0099');
    fireEvent.click(screen.getAllByTestId('candidate-car')[0]);
    expect(toast).toHaveBeenCalledTimes(1);
    cleanup(); vi.mocked(toast).mockClear();
    show(customer({ plateHistory: two, plateHistoryTotal: 2 }), '2026');
    fireEvent.click(screen.getAllByTestId('candidate-car')[0]);
    expect(toast).not.toHaveBeenCalled();
    cleanup();
    show(customer({ plateHistory: two, plateHistoryTotal: 2 }), '');
    fireEvent.click(screen.getAllByTestId('candidate-car')[0]);
    expect(toast).not.toHaveBeenCalled();
  });

  it('いま打ってある車が先頭で蓝', () => {
    show(customer({ plateHistory: two, plateHistoryTotal: 2 }), '2026');
    const first = screen.getAllByTestId('candidate-car')[0];
    expect(first.textContent).toContain('20-26');
    expect(first.querySelector('.cand-car--on')).toBeTruthy();
    expect(screen.getAllByTestId('candidate-car')[1].querySelector('.cand-car--on')).toBeNull();
  });

  it('陽性対照: 調べていない経路（plateHistory なし）は今までの車牌', () => {
    show(customer({}));
    expect(screen.queryByTestId('candidate-cars')).toBeNull();
    expect(screen.getByTestId('candidate-plate').textContent).toContain('42-98');
  });

  it('4 台以上は 2 台＋全部 N 台。窓で選べて、窓の余白を押しても客は選ばれない', () => {
    const cars = [car('1'), car('2'), car('3'), car('4')];
    const { onSelect } = show(customer({ plateHistory: cars, plateHistoryTotal: 4 }));
    expect(screen.getAllByTestId('candidate-car')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('candidate-cars-all'));
    expect(onSelect).not.toHaveBeenCalled();
    const panel = screen.getByTestId('candidate-car-panel');
    fireEvent.mouseDown(panel);
    fireEvent.click(panel);
    expect(onSelect).not.toHaveBeenCalled();
    const items = within(panel).getAllByTestId('candidate-car-panel-item');
    expect(items).toHaveLength(4);
    expect(items[0].textContent).toContain('11/02');
    expect(items[0].textContent).toContain('2回');
    fireEvent.click(items[3]);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ plateNo: '4' });
    expect(screen.queryByTestId('candidate-car-panel')).toBeNull();
  });

  describe('🔴 裁定 192: 窓の外を押すと窓だけ閉じる', () => {
    const many = [car('1'), car('2'), car('3'), car('4')];
    function showTwo() {
      const onSelect = vi.fn();
      const { container } = render(<MemoryRouter><CustomerSearchDropdown
        results={[customer({ plateHistory: many, plateHistoryTotal: 4 }),
          customer({ id: 2, name: '別の客', plateHistory: [car('8'), car('9')], plateHistoryTotal: 2 })]}
        onSelect={onSelect} visible loading={false} counterTestMode={false} /></MemoryRouter>);
      fireEvent.click(screen.getAllByTestId('candidate-cars-all')[0]);
      const rows = container.querySelectorAll<HTMLElement>('.customer-candidate-row');
      return { onSelect, rows };
    }

    it('別の客の行を押しても選ばれない。窓は閉じ、次に押せば選べる', () => {
      const { onSelect, rows } = showTwo();
      fireEvent.mouseDown(rows[1]);
      fireEvent.click(rows[1]);
      expect(onSelect).not.toHaveBeenCalled();
      expect(screen.queryByTestId('candidate-car-panel')).toBeNull();
      fireEvent.mouseDown(rows[1]);
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect.mock.calls[0][0]).toMatchObject({ id: 2 });
    });

    it('本行の名前を押しても選ばれない', () => {
      const { onSelect, rows } = showTwo();
      fireEvent.mouseDown(rows[0]);
      fireEvent.click(rows[0]);
      expect(onSelect).not.toHaveBeenCalled();
      expect(screen.queryByTestId('candidate-car-panel')).toBeNull();
    });

    it('別の客の車を押しても選ばれない（車は click で選ぶので click も止める）', () => {
      const { onSelect, rows } = showTwo();
      const other = within(rows[1]).getAllByTestId('candidate-car')[0];
      fireEvent.mouseDown(other);
      fireEvent.click(other);
      expect(onSelect).not.toHaveBeenCalled();
      expect(screen.queryByTestId('candidate-car-panel')).toBeNull();
      fireEvent.mouseDown(other);
      fireEvent.click(other);
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect.mock.calls[0][1]).toEqual({ chosenCar: true, historyCar: true });
    });

    it('陽性対照: 候補の外（他の欄・他の釦）は窓を閉じ、押した物の働きは止めない', () => {
      const { onSelect } = showTwo();
      const outside = document.createElement('button');
      document.body.appendChild(outside);
      const clicked = vi.fn();
      outside.addEventListener('click', clicked);
      const notPrevented = fireEvent.mouseDown(outside);
      fireEvent.click(outside);
      outside.remove();
      expect(notPrevented).toBe(true);
      expect(clicked).toHaveBeenCalledTimes(1);
      expect(onSelect).not.toHaveBeenCalled();
      expect(screen.queryByTestId('candidate-car-panel')).toBeNull();
    });
  });

  it('Esc は窓だけ閉じて候補は残す', () => {
    const onClose = vi.fn();
    render(<MemoryRouter><CustomerSearchDropdown results={[customer({ plateHistory: [car('1'), car('2'), car('3'), car('4')], plateHistoryTotal: 4 })]}
      onSelect={vi.fn()} onClose={onClose} visible enabled loading={false} counterTestMode={false} /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('candidate-cars-all'));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('candidate-car-panel')).toBeNull();
    expect(screen.getByTestId('candidate-cars')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('13 台からは探す欄が出て、数字で絞れる', () => {
    const cars = Array.from({ length: 13 }, (_, i) => car(String(1000 + i)));
    show(customer({ plateHistory: cars, plateHistoryTotal: 13 }));
    fireEvent.click(screen.getByTestId('candidate-cars-all'));
    fireEvent.change(screen.getByTestId('candidate-car-search'), { target: { value: '1012' } });
    expect(screen.getAllByTestId('candidate-car-panel-item')).toHaveLength(1);
  });
});
