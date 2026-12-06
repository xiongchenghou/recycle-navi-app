// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer } from '../types';

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => { values.set(key, value); },
        removeItem: (key: string) => { values.delete(key); },
        clear: () => values.clear(),
      },
    });
  }
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: null, operatorId: null });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// 大王 2026-11-08 の報告（生産）: 車号 8000・湘南 402 ち で候補 9 件、絞り込みに「402」と打つと
// 電話か住所に 402 を持つ会社だけが残り、カードに「湘南 402 ち」と出ている客が消えた。名前・番号は合成
const candidates = [
  { id: 1, name: '合成 伝票の車', plateNo: '1234', region: '', features: '', plateRegion: '足立', plateClass: '300', plateKana: 'あ',
    slipPlateNo: '8000', slipPlateRegion: '湘南', slipPlateClass: '402', slipPlateKana: 'ち', totalTransactions: 3, totalAmount: 1000 },
  { id: 2, name: '合成 電話の会社', plateNo: '8000', region: '', features: '', phone: '0466-40-2000', corporate: true,
    totalTransactions: 1, totalAmount: 1000 },
  { id: 3, name: '合成 別の車', plateNo: '8000', region: '', features: '', plateRegion: '品川', plateClass: '500', plateKana: 'さ',
    totalTransactions: 1, totalAmount: 1000 },
] as Customer[];

function show() {
  render(<CustomerSearchDropdown results={candidates} totalCount={candidates.length}
    typedPlateNo="8000" priorityPlateNo="8000" searchKey={1} visible loading={false}
    onSelect={vi.fn()} onCustomerUpdated={vi.fn()} onCustomerDeleted={vi.fn()} onNewCustomer={vi.fn()} />);
  const input = screen.getByPlaceholderText('名前・電話・住所・品目・車牌で絞り込み（空白で複数）...') as HTMLInputElement;
  act(() => input.focus());
  return (q: string) => fireEvent.change(input, { target: { value: q } });
}

describe('🔴 候補の絞り込みで車牌詳細を探せる（大王 2026-11-08）', () => {
  it('母数: 絞り込む前は 3 件とも出ている', () => {
    show();
    for (const name of ['合成 伝票の車', '合成 電話の会社', '合成 別の車']) expect(screen.getByText(name)).toBeTruthy();
  });
  it('「402」で、カードに湘南 402 ち と出ている客が残る（電話に 402 がある会社も残る）', () => {
    show()('402');
    expect(screen.getByText('合成 伝票の車')).toBeTruthy();
    expect(screen.getByText('合成 電話の会社')).toBeTruthy();
    expect(screen.queryByText('合成 別の車')).toBeNull();
  });
  it('「湘南402ち」と続けて打てば、その車の客だけが残る', () => {
    show()('湘南402ち');
    expect(screen.getByText('合成 伝票の車')).toBeTruthy();
    expect(screen.queryByText('合成 電話の会社')).toBeNull();
    expect(screen.queryByText('合成 別の車')).toBeNull();
  });
});
