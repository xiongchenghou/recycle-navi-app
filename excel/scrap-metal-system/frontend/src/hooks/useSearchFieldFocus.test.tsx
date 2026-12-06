// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSearchFieldFocus } from './useSearchFieldFocus';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); });

describe('useSearchFieldFocus', () => {
  it('欄に入ると開く', () => {
    const { result } = renderHook(() => useSearchFieldFocus());
    expect(result.current.focused).toBe(false);
    act(() => result.current.open());
    expect(result.current.focused).toBe(true);
  });

  it('離れてから猶予が過ぎると閉じる（候補をクリックで選ぶ間は開いたまま）', () => {
    const { result } = renderHook(() => useSearchFieldFocus(250));
    act(() => result.current.open());
    act(() => result.current.closeAfterDelay());
    act(() => { vi.advanceTimersByTime(249); });
    expect(result.current.focused).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.focused).toBe(false);
  });

  /**
   * 本番で「入力しても画面が反応しない」を起こしていた競合。
   * 猶予の中で戻ってきたのに、前の予約が生き残って閉じてしまっていた。
   */
  it('猶予の中で戻ってきたら、前の予約では閉じない', () => {
    const { result } = renderHook(() => useSearchFieldFocus(250));
    act(() => result.current.open());
    act(() => result.current.closeAfterDelay());   // t=0   離れる
    act(() => { vi.advanceTimersByTime(100); });
    act(() => result.current.open());              // t=100 戻る
    act(() => { vi.advanceTimersByTime(150); });   // t=250 前の予約の満了時刻
    expect(result.current.focused).toBe(true);
    act(() => { vi.advanceTimersByTime(1000); });  // その後も勝手に閉じない
    expect(result.current.focused).toBe(true);
  });

  it('行き来を繰り返しても、最後の離脱だけが効く', () => {
    const { result } = renderHook(() => useSearchFieldFocus(250));
    act(() => result.current.open());
    for (let i = 0; i < 5; i++) {
      act(() => result.current.closeAfterDelay());
      act(() => { vi.advanceTimersByTime(60); });
      act(() => result.current.open());
    }
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.focused).toBe(true);
  });

  it('猶予の満了時に keepOpen が true なら閉じない（候補の行内編集中）', () => {
    const { result } = renderHook(() => useSearchFieldFocus(250));
    act(() => result.current.open());
    act(() => result.current.closeAfterDelay(() => true));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.focused).toBe(true);
  });

  it('keepOpen は予約時ではなく満了時に評価する', () => {
    let editing = true;
    const { result } = renderHook(() => useSearchFieldFocus(250));
    act(() => result.current.open());
    act(() => result.current.closeAfterDelay(() => editing));
    editing = false;                                // 猶予の間に編集を終えた
    act(() => { vi.advanceTimersByTime(250); });
    expect(result.current.focused).toBe(false);
  });

  it('close() は予約も取り消して即座に閉じる', () => {
    const { result } = renderHook(() => useSearchFieldFocus(250));
    act(() => result.current.open());
    act(() => result.current.close());
    expect(result.current.focused).toBe(false);
    act(() => result.current.open());               // 取り消し済みなので開いたまま
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.focused).toBe(true);
  });

  it('アンマウント後にタイマーが発火しても状態を触らない', () => {
    const { result, unmount } = renderHook(() => useSearchFieldFocus(250));
    act(() => result.current.open());
    act(() => result.current.closeAfterDelay());
    unmount();
    expect(() => { vi.advanceTimersByTime(1000); }).not.toThrow();
  });
});
