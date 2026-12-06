// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer } from '../types';

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); },
      removeItem: (k: string) => { values.delete(k); }, clear: () => values.clear() } });
  }
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  (Element.prototype as { scrollTo?: unknown }).scrollTo = vi.fn();
});
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 9 });
  vi.spyOn(customerApi, 'listContacts').mockResolvedValue({ data: [] } as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const unknown = { id: 1, name: '未登録の客', plateNo: '3', region: '' } as Customer;
const other = { id: 2, name: '相模の客', plateNo: '3', region: '', plateRegion: '相模' } as Customer;
const hit = { id: 3, name: '湘南の客', plateNo: '3', region: '', plateRegion: '湘南' } as Customer;

function show(region: string, onPlateFilterChange = vi.fn(), selectedCustomerId?: number) {
  render(<CustomerSearchDropdown results={[unknown, other, hit]} onSelect={vi.fn()} visible loading={false} selectedCustomerId={selectedCustomerId}
    counterTestMode={false} plateFilter={{ plateNo: '3', plateRegion: region }} onPlateFilterChange={onPlateFilterChange} />);
  return { onPlateFilterChange };
}
const names = () => Array.from(document.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label') ?? '')
  .filter((n) => /の客/.test(n));

describe('候補の「車牌で絞る」（大王 2026-10-13 問答卡・草図 WVs79ovhrw3YKdA9xTKJEF）', () => {
  it('🔴 地名を入れると 一致 → 未登録 の順、違う客は畳まれ、押すと出る', () => {
    show('湘南');
    expect(screen.getByTestId('candidate-plate-filter')).toBeTruthy();
    expect(screen.getByTestId('candidate-plate-match')).toBeTruthy();
    expect(screen.queryByText('相模の客')).toBeNull();
    const order = names();
    expect(order.findIndex((n) => n.includes('湘南の客'))).toBeLessThan(order.findIndex((n) => n.includes('未登録の客')));
    expect(screen.getByTestId('candidate-plate-filter-count').textContent).toContain('一致 1');
    fireEvent.click(screen.getByTestId('candidate-plate-mismatch-open'));
    expect(screen.getByText('相模の客')).toBeTruthy();
    expect(screen.getByTestId('candidate-plate-mismatch')).toBeTruthy();
  });

  it('🔴 選択中の客は 未登録 の段でも一番上（一致の客より上）', () => {
    show('湘南', vi.fn(), 1);
    expect(names()[0]).toContain('未登録の客');
  });

  it('何も入れていなければ並びも件数も変えない（未登録の老客を消さない）', () => {
    show('');
    expect(screen.getByText('相模の客')).toBeTruthy();
    expect(screen.queryByTestId('candidate-plate-mismatch-open')).toBeNull();
    expect(screen.queryByTestId('candidate-plate-filter-count')).toBeNull();
  });
});
