// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CounterReviewAskCard, CounterReviewCorner } from './CounterReviewAsk';
import * as ux from '../../hooks/useCounterUx';
import { REVIEW_SHOWN_AFTER_MS } from '../../utils/counterReviewAsk';

/**
 * 裁定 280〔仮番〕: 「見た」は札が画面に載っている間だけ数える（Codex #1662 の指摘）。
 * 親の条件が真でも、拆単の次の人の面などで札が描かれない便がある —— そのとき客の 1 回を消費しない。
 */
describe('CounterReviewAskCard の「見た」の数え方', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); });
  const url = 'https://search.google.com/local/writereview?placeid=TEST';

  it('載って 3 秒居続けたら 1 回だけ数える', () => {
    vi.useFakeTimers();
    const onShown = vi.fn();
    render(<CounterReviewAskCard url={url} narrow={false} onShown={onShown} />);
    act(() => { vi.advanceTimersByTime(REVIEW_SHOWN_AFTER_MS - 1); });
    expect(onShown).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onShown).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(REVIEW_SHOWN_AFTER_MS * 3); });
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it('3 秒より前に外れたら数えない', () => {
    vi.useFakeTimers();
    const onShown = vi.fn();
    const { unmount } = render(<CounterReviewAskCard url={url} narrow={false} onShown={onShown} />);
    act(() => { vi.advanceTimersByTime(REVIEW_SHOWN_AFTER_MS - 1); });
    unmount();
    act(() => { vi.advanceTimersByTime(REVIEW_SHOWN_AFTER_MS * 2); });
    expect(onShown).not.toHaveBeenCalled();
  });

});

/** 大王 11-19 問答卡: 印刷した後も大きい QR を残す（完了の画面で開いたまま）・とじた後も角から開き直せる */
describe('CounterReviewCorner（完了の画面の角）', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  const url = 'https://search.google.com/local/writereview?placeid=TEST';

  it('🔴 openAtStart: 入った時から大きい QR が開いていて、親へ「開いている」を伝える。「出した」には数えない', () => {
    const track = vi.spyOn(ux, 'trackCounterUx').mockImplementation(() => undefined);
    const onOpenChange = vi.fn();
    render(<CounterReviewCorner url={url} openAtStart onOpenChange={onOpenChange} />);
    expect(screen.getByTestId('counter-review-big')).toBeTruthy();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(track).not.toHaveBeenCalledWith('TAP', 'review-small-shown');
  });

  it('🔴 とじた後も角が残り、押せば大きい QR へ戻れる', () => {
    vi.spyOn(ux, 'trackCounterUx').mockImplementation(() => undefined);
    const onOpenChange = vi.fn();
    render(<CounterReviewCorner url={url} openAtStart onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByTestId('counter-review-big-close'));
    expect(screen.queryByTestId('counter-review-big')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByTestId('counter-review-small'));
    expect(screen.getByTestId('counter-review-big')).toBeTruthy();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
  });

  it('openAtStart なし: 角だけで始まり「出した」を 1 回数える・親へ「開いている」を言わない', () => {
    const track = vi.spyOn(ux, 'trackCounterUx').mockImplementation(() => undefined);
    const onOpenChange = vi.fn();
    render(<CounterReviewCorner url={url} onOpenChange={onOpenChange} />);
    expect(screen.queryByTestId('counter-review-big')).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith('TAP', 'review-small-shown');
  });
});
