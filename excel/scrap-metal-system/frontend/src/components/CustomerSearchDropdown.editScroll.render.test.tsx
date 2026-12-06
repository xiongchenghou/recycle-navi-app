// @vitest-environment jsdom
/**
 * 候補の顧客行で「編集」を開いた 100ms 後の滚り（CustomerSearchDropdown の編集欄の ref）。
 * jsdom の要素には scrollTo が無く、テストが 100ms より長くかかった CI の便だけ「Uncaught TypeError: scrollTo is not a function」で
 * Errors 1 になり、無関係な PR を赤くしていた（2026-11-13 #1617 shard 4）。偽の時計で 100ms を必ず踏ませて固定する。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { idDocumentApi } from '../api/idDocuments';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer } from '../types';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));
vi.mock('../hooks/usePlateSuggestions', () => ({ usePlateSuggestions: () => ({ regions: [], classes: [], kanas: [], loading: false }) }));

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
  vi.spyOn(customerApi, 'searchByPlateExact').mockResolvedValue({ data: [] } as never);
  vi.spyOn(idDocumentApi, 'getSideImage').mockRejectedValue(new Error('none'));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

const customer = (over: Partial<Customer> = {}) => ({ id: 1, name: '見本太郎', plateNo: '333', region: '', features: '',
  plateRegion: '品川', plateClass: '300', plateKana: 'あ', ...over }) as Customer;

function Host({ c, typed, onSelect, onContinue, onEditing, sales, onHostKey }: { c: Customer; typed: string; onHostKey?: () => void;
  onSelect: (c: Customer, intent?: unknown) => void; onContinue?: (c: Customer, intent?: unknown) => void; onEditing?: (v: boolean) => void; sales?: boolean }) {
  const anchor = useRef<HTMLInputElement>(null);
  return <MemoryRouter><div role="presentation" onKeyDown={onHostKey}>
    <input ref={anchor} data-testid="search-field" defaultValue={typed} />
    <CustomerSearchDropdown anchorRef={anchor} results={[c]} totalCount={1} hasMore={false} visible enabled loading={false} empty={false} error={false}
      searchLabel={typed} searchKey={1} typedPlateNo={typed} onSelect={onSelect} onSelectAndContinue={onContinue} onClose={vi.fn()} onLoadMore={vi.fn()}
      onRetry={vi.fn()} onEditingChange={onEditing} salesMode={sales} counterTestMode={false} />
  </div></MemoryRouter>;
}
function show(c: Customer, typed = '', extra: { onContinue?: (c: Customer, intent?: unknown) => void; onEditing?: (v: boolean) => void; sales?: boolean; onHostKey?: () => void } = {}) {
  const onSelect = vi.fn();
  render(<Host c={c} typed={typed} onSelect={onSelect} {...extra} />);
  return { onSelect };
}
const editBtn = () => screen.getByTitle('顧客情報を編集（名前・車号・特徴・写真）');
const proto = HTMLElement.prototype as unknown as { scrollTo?: unknown };
let had: PropertyDescriptor | undefined;
beforeEach(() => { had = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo'); });
afterEach(() => {
  if (had) Object.defineProperty(HTMLElement.prototype, 'scrollTo', had); else delete proto.scrollTo;
});

describe('編集欄を開いた 100ms 後の滚り', () => {
  it('🔴 要素に scrollTo が無い環境でも落ちない（100ms 後に投げない）', () => {
    vi.useFakeTimers();
    delete proto.scrollTo;
    expect(typeof (document.createElement('div') as unknown as { scrollTo?: unknown }).scrollTo).not.toBe('function');
    show(customer({ features: '白い軽' }), '333');
    fireEvent.mouseDown(editBtn());
    expect(screen.getByDisplayValue('白い軽')).toBeTruthy();
    expect(() => { act(() => { vi.advanceTimersByTime(150); }); }).not.toThrow();
  });

  it('scrollTo が在れば今までどおり編集欄の上端へ滚らせる（行為は変えない）', () => {
    vi.useFakeTimers();
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: scrollTo });
    show(customer({ features: '白い軽' }), '333');
    fireEvent.mouseDown(editBtn());
    expect(scrollTo).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(150); });
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo.mock.calls[0][0]).toMatchObject({ top: expect.any(Number), behavior: 'smooth' });
  });

  it('🔴 100ms の間に打って描き直しても滚りは消えない・1 回だけ（ref の付け替えで予約を落とさない）', () => {
    vi.useFakeTimers();
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: scrollTo });
    show(customer({ features: '白い軽' }), '333');
    fireEvent.mouseDown(editBtn());
    act(() => { vi.advanceTimersByTime(50); });
    fireEvent.change(screen.getByDisplayValue('白い軽'), { target: { value: '白い軽・右' } });
    fireEvent.change(screen.getByDisplayValue('白い軽・右'), { target: { value: '白い軽・右に傷' } });
    act(() => { vi.advanceTimersByTime(300); });
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('🔴 滚った後に打って描き直しても、もう一度は滚らない（1 回だけ・A 審査 C5）', () => {
    vi.useFakeTimers();
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: scrollTo });
    show(customer({ features: '白い軽' }), '333');
    fireEvent.mouseDown(editBtn());
    act(() => { vi.advanceTimersByTime(150); });
    expect(scrollTo).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByDisplayValue('白い軽'), { target: { value: '白い軽・右' } });
    fireEvent.change(screen.getByDisplayValue('白い軽・右'), { target: { value: '白い軽・右に傷' } });
    act(() => { vi.advanceTimersByTime(300); });
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('🔴 100ms より前に閉じたら（卸载）その timer は片付ける', () => {
    vi.useFakeTimers();
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: scrollTo });
    show(customer({ features: '白い軽' }), '333');
    const before = vi.getTimerCount();
    fireEvent.mouseDown(editBtn());
    const opened = vi.getTimerCount();
    expect(opened).toBeGreaterThan(before);
    cleanup();
    expect(vi.getTimerCount()).toBeLessThan(opened);
    act(() => { vi.advanceTimersByTime(150); });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
