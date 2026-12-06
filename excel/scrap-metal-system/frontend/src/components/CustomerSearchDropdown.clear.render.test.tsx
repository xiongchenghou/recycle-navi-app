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

const customers = ['検証客A', '検証客B', '検証客C', '検証客D', '検証客E', '検証客F'].map(
  (name, index) => ({
    id: index + 1, name, plateNo: '8888', region: '', features: '',
    plateRegion: '横浜', plateClass: '100', plateKana: 'あ',
    totalTransactions: 1, totalAmount: 1000,
  } as Customer),
);

function show() {
  const callbacks = {
    onSelect: vi.fn(), onCustomerUpdated: vi.fn(), onCustomerDeleted: vi.fn(),
    onNewCustomer: vi.fn(), onSubmit: vi.fn((event) => event.preventDefault()),
  };
  const view = (results: Customer[]) => <form onSubmit={callbacks.onSubmit}>
    <input aria-label="現在の顧客" defaultValue="検証客A" />
    <input aria-label="現在の車号" defaultValue="8888" />
    <CustomerSearchDropdown results={results} totalCount={results.length}
      selectedCustomerId={1} typedPlateNo="8888" priorityPlateNo="8888"
      searchKey={1} visible loading={false} {...callbacks} />
  </form>;
  const rendered = render(view(customers));
  const input = screen.getByPlaceholderText('名前・電話・住所・品目・車牌で絞り込み（空白で複数）...') as HTMLInputElement;
  act(() => input.focus());
  fireEvent.change(input, { target: { value: '436' } });
  expect(screen.queryByText('検証客B')).toBeNull();
  // Use the existing visible × so the old code fails on behavior, not its missing label.
  const clear = input.parentElement!.querySelector('button')!;
  return { input, clear, callbacks, rerender: (results: Customer[]) => rendered.rerender(view(results)) };
}

describe('候補一覧の絞り込みだけを消す ×', () => {
  it('pointerdown の既定動作が抑止されても click で消え、全候補と入力フォーカスを戻す', () => {
    const { input, clear } = show();
    // Browsers suppress compatibility mousedown after a cancelled pointerdown.
    fireEvent.pointerDown(clear, { pointerType: 'mouse', isPrimary: true });
    fireEvent.pointerUp(clear, { pointerType: 'mouse', isPrimary: true });
    fireEvent.click(clear);
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    for (const customer of customers) expect(screen.getByText(customer.name)).toBeTruthy();
    expect(screen.getByText('6件')).toBeTruthy();
    fireEvent.change(input, { target: { value: '検証客B' } });
    expect(input.value).toBe('検証客B');
    expect(screen.getByText('検証客B')).toBeTruthy();
  });

  it('click だけの起動でも現在の顧客・車号を保持し、選択・更新・削除・新規登録・送信しない', () => {
    const { input, clear, callbacks } = show();
    fireEvent.click(clear);
    expect(input.value).toBe('');
    expect((screen.getByLabelText('現在の顧客') as HTMLInputElement).value).toBe('検証客A');
    expect((screen.getByLabelText('現在の車号') as HTMLInputElement).value).toBe('8888');
    for (const callback of Object.values(callbacks)) expect(callback).not.toHaveBeenCalled();
    expect(clear.getAttribute('type')).toBe('button');
    expect(clear.getAttribute('aria-label')).toBe('クリア');
  });

  it('清空後に候補の後続ページが届いても 436 の絞り込みへ戻らない', () => {
    const { input, clear, rerender } = show();
    fireEvent.click(clear);
    const extra = { ...customers[0], id: 7, name: '検証客G' };
    rerender([...customers, extra]);
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    for (const customer of [...customers, extra]) expect(screen.getByText(customer.name)).toBeTruthy();
    expect(screen.getByText('7件')).toBeTruthy();
  });
});
