// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer } from '../types';

/**
 * 開単の候補から直接: 顧客詳細（右から）・まとめる（大王 2026-10-12 問答卡「照这个做」・草图 L6KJ8GUapx8aFymLtnVQk9）
 */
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
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  (Element.prototype as { scrollTo?: unknown }).scrollTo = vi.fn();
});

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 9 });
  vi.spyOn(customerApi, 'listContacts').mockResolvedValue({ data: [] } as never);
  vi.spyOn(customerApi, 'getDetail').mockReturnValue(new Promise(() => {}) as never);
  vi.spyOn(customerApi, 'getTransactions').mockReturnValue(new Promise(() => {}) as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const surnameOnly = { id: 1, name: '合成', plateNo: '13', region: '', visitCount12m: 81 } as Customer;
const fullName = { id: 2, name: '合成 海斗', plateNo: '13', region: '', visitCount12m: 3 } as Customer;
const other = { id: 3, name: '別人 和貴', plateNo: '7', region: '' } as Customer;

function show(results: Customer[] = [surnameOnly, fullName, other]) {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  render(<MemoryRouter><CustomerSearchDropdown results={results} onSelect={onSelect} onClose={onClose}
    visible loading={false} counterTestMode={false} /></MemoryRouter>);
  return { onSelect, onClose };
}

describe('候補から直接 詳細・まとめる', () => {
  it('🔴「詳細」は顧客詳細を右から出し、客は選ばない（書きかけの伝票はそのまま）', () => {
    const { onSelect } = show();
    fireEvent.mouseDown(screen.getAllByTestId('candidate-open-detail')[2]);
    const dialog = document.querySelector('[role="dialog"][data-presentation="drawer"]');
    expect(dialog).not.toBeNull();
    expect(customerApi.getDetail).toHaveBeenCalledWith(3);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('🔴 詳細の中を押しても候補一覧は閉じない（閉じると詳細ごと消える）', () => {
    const { onClose } = show();
    fireEvent.mouseDown(screen.getAllByTestId('candidate-open-detail')[0]);
    const dialog = document.querySelector('[role="dialog"][data-presentation="drawer"]') as HTMLElement;
    fireEvent.mouseDown(dialog);
    fireEvent.mouseDown(document.body);
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"][data-presentation="drawer"]')).not.toBeNull();
  });

  it('🔴 同じ車号の 姓だけ／全名 に「同じ方？」が付き、関係の無い客には付かない', () => {
    show();
    const chips = screen.getAllByTestId('candidate-same-person');
    expect(chips).toHaveLength(2);
    expect(chips[0].textContent).toContain('合成 海斗');
    expect(chips[1].textContent).toContain('合成');
  });

  it('「まとめる」は管理員だけ（操作員には目印だけ見える）', () => {
    show();
    expect(screen.queryAllByTestId('candidate-merge')).toHaveLength(0);
    cleanup();
    useAuthStore.setState({ role: 'ADMIN', operatorId: 1 });
    show();
    expect(screen.getAllByTestId('candidate-merge')).toHaveLength(2);
  });

  it('🔴「まとめる」は合併向導を二人入れた状態で開く（残す方＝来店の多い方）', () => {
    useAuthStore.setState({ role: 'ADMIN', operatorId: 1 });
    const { onSelect } = show();
    fireEvent.mouseDown(screen.getAllByTestId('candidate-merge')[1]);
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
    const wizard = dialogs.find((d) => d.textContent?.includes('合成 海斗') && d.textContent?.includes('合成'));
    expect(wizard).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
  });
});
