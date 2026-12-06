// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import SearchHistoryDropdown from './SearchHistoryDropdown';
import { useLayoutStore } from '../stores/useLayoutStore';

const KEY = 'search-history-i18n-test';

beforeAll(() => {
  if (!globalThis.localStorage) {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, String(value)),
        removeItem: (key: string) => void values.delete(key),
        clear: () => values.clear(),
        key: (index: number) => [...values.keys()][index] ?? null,
        get length() { return values.size; },
      },
    });
  }
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(KEY, JSON.stringify(['四本松商店']));
  useLayoutStore.setState({ locale: 'zh-CN' });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('SearchHistoryDropdown i18n', () => {
  it('言語を切り替えても履歴データを翻訳せず、操作文言だけを更新する', () => {
    const onClose = vi.fn();
    render(
      <SearchHistoryDropdown
        storageKey={KEY}
        visible
        onSelect={vi.fn()}
        onClose={onClose}
      />
    );

    expect(screen.getByRole('listbox', { name: '搜索历史' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '从历史中删除“四本松商店”' })).toBeTruthy();
    expect(screen.getByText('四本松商店')).toBeTruthy();

    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(screen.getByRole('listbox', { name: 'Search history' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove “四本松商店” from history' })).toBeTruthy();
    expect(screen.getByText('四本松商店')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search history' }));
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
