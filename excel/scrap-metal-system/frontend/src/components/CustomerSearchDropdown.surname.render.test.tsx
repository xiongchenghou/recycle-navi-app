// @vitest-environment jsdom
//
// 拼音候補行のキーボード操作。以前は姓氏候補が**マウスでしか選べなかった**
// （highlightIdx が customer 行しか索引していなかったため）。
// 「-1=筛選框, 0..s-1=拼音候補行, s..=customer 行」という新しい索引の意味を、
// ↓/↑/Enter の実際の遷移で確かめる。

import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, cleanup, act, screen } from '@testing-library/react';
import { createRef } from 'react';
import CustomerSearchDropdown, { type CustomerSearchDropdownHandle } from './CustomerSearchDropdown';
import type { Customer } from '../types';

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => [...store.keys()][i] ?? null,
        get length() {
          return store.size;
        },
      },
    });
  }
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  // jsdom は scrollIntoView を実装しない。navigateDown/Up が呼ぶので無いと例外で落ちる
  // (既存の2本の描画テストは一度もナビゲーションしないのでこれまで踏んでいなかった)。
  if (typeof Element.prototype.scrollIntoView === 'undefined') {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(cleanup);

function customer(over: Partial<Customer> = {}): Customer {
  return {
    id: 1,
    region: '',
    plateNo: '8',
    name: '佐藤',
    features: '',
    totalTransactions: 1,
    totalAmount: 0,
    lastTransactionAt: '2026-08-02T09:00:00',
    ...over,
  } as Customer;
}

const SURNAME_HITS = [{ kanji: '四本松', kana: 'しほんまつ', pinyin: 'sibensong' }];

describe('拼音候補行 — 表示', () => {
  it('customer が0件でも surnameHits があれば開く。漢字・かな・拼音の3段が出る', () => {
    render(
      <CustomerSearchDropdown
        results={[]}
        onSelect={vi.fn()}
        visible
        loading={false}
        surnameHits={SURNAME_HITS}
        onPickSurname={vi.fn()}
      />
    );
    expect(screen.getByText('四本松')).toBeTruthy();
    expect(screen.getByText('しほんまつ')).toBeTruthy();
    expect(screen.getByText('sibensong')).toBeTruthy();
  });
});

describe('拼音候補行 — キーボード操作', () => {
  it('↓1回で先頭の姓氏候補が選ばれ、Enterで onPickSurname が呼ばれる', () => {
    const onPickSurname = vi.fn();
    const ref = createRef<CustomerSearchDropdownHandle>();
    render(
      <CustomerSearchDropdown
        ref={ref}
        results={[]}
        onSelect={vi.fn()}
        visible
        loading={false}
        surnameHits={SURNAME_HITS}
        onPickSurname={onPickSurname}
      />
    );
    act(() => ref.current!.navigateDown());
    act(() => ref.current!.selectHighlighted());
    expect(onPickSurname).toHaveBeenCalledWith('四本松', 'しほんまつ');
  });

  it('姓氏候補2件 + customer1件: ↓3回で customer 行に届く(オフセットが正しい)', () => {
    const twoHits = [
      { kanji: '四本松', kana: 'しほんまつ', pinyin: 'sibensong' },
      { kanji: '渡辺', kana: 'わたなべ', pinyin: 'dubian' },
    ];
    const onSelect = vi.fn();
    const target = customer({ id: 42, name: '山田' });
    const ref = createRef<CustomerSearchDropdownHandle>();
    render(
      <CustomerSearchDropdown
        ref={ref}
        results={[target]}
        onSelect={onSelect}
        visible
        loading={false}
        surnameHits={twoHits}
        onPickSurname={vi.fn()}
      />
    );
    // -1(筛選框は6件未満なので出ない) → 0(姓氏1) → 1(姓氏2) → 2(customer)
    act(() => ref.current!.navigateDown());
    act(() => ref.current!.navigateDown());
    act(() => ref.current!.navigateDown());

    // 描画側: customer 行(「山田」を含む行 = className に "group" を持つ内側div)に
    // 実際にハイライトの class が付いているか。selectHighlighted() は filteredResultsRef を
    // 直接 index 参照するので、この描画側の検証をしないと absIdx のズレを検出できない。
    // ⚠️ 部分一致(`.toContain`)だと `hover:bg-blue-500/10` にも `bg-blue-500/10` という
    // 部分文字列が現れてしまい、ハイライト無しでも常に真になる — classList の完全一致で見る。
    const customerRow = screen.getByText('山田').closest('.group');
    expect(customerRow).not.toBeNull();
    expect(customerRow!.classList.contains('bg-blue-500/10')).toBe(true);

    act(() => ref.current!.selectHighlighted());
    expect(onSelect).toHaveBeenCalledWith(target);
  });

  it('先頭(idx=0の姓氏行)から↑すると onExitTop が呼ばれる', async () => {
    // navigateUp の exit 通知は setTimeout(…, 0) 越し(scrollHighlightIntoView と対称にするため)。
    const onExitTop = vi.fn();
    const ref = createRef<CustomerSearchDropdownHandle>();
    render(
      <CustomerSearchDropdown
        ref={ref}
        results={[]}
        onSelect={vi.fn()}
        visible
        loading={false}
        surnameHits={SURNAME_HITS}
        onPickSurname={vi.fn()}
        onExitTop={onExitTop}
      />
    );
    act(() => ref.current!.navigateDown()); // idx=0 (姓氏候補)
    act(() => ref.current!.navigateUp());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(onExitTop).toHaveBeenCalled();
  });
});
