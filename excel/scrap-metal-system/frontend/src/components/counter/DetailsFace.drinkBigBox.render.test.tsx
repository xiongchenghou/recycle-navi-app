// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DetailsFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { CounterDrinkNotice } from '../../utils/counterDrinkPerk';

/** 飲み物の大枠（D 草稿 U8wR34VKshqgwM7biU4EWP・大王 2026-10-26） */
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));

let play: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  useLayoutStore.setState({ locale: 'ja-JP' });
  play = vi.fn(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play as unknown as () => Promise<void>);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const ITEMS = [{ productName: '上銅', netWeight: '12.4', unitPrice: '1500', amount: '18600' }];
const CASH: CounterDrinkNotice = { pay: 'CASH', cue: 'p17_drink_cash', textKey: 'counterTablet.details.drinkCash' };
const SLIP: CounterDrinkNotice = { pay: 'SLIP', cue: 'p17_drink_slip', textKey: 'counterTablet.details.drinkSlip' };
const props = { items: ITEMS as never, total: '¥18,600', onConfirm: vi.fn(), onBack: vi.fn() };

describe('正中の大枠', () => {
  it('英語だけ 1 行目を小さくして 1 行に収める（折り返すと「伝票とお金」の行が枠の外へ切れる）', () => {
    const sizeOf = (locale: 'ja-JP' | 'zh-CN' | 'en-US') => {
      useLayoutStore.setState({ locale });
      render(<DetailsFace {...props} awaitingPc drinkNotice={CASH} drinkBigBox onDrinkBigBoxClosed={() => {}} />);
      const size = screen.getByTestId('counter-drink-big-line1').style.fontSize;
      cleanup();
      return size;
    };
    expect(sizeOf('ja-JP')).toBe('38px');
    expect(sizeOf('zh-CN')).toBe('38px');
    expect(sizeOf('en-US')).toBe('31px');
  });

  it('776×640 の枠に 640×480 の無音・自動・その場再生の動画、2 行の大字は声と同じ言葉', () => {
    render(<DetailsFace {...props} awaitingPc drinkNotice={CASH} drinkBigBox onDrinkBigBoxClosed={() => {}} />);
    const box = screen.getByTestId('counter-drink-big-box');
    expect(box.className).toContain('w-[776px]');
    expect(box.className).toContain('h-[640px]');
    const video = screen.getByTestId('counter-drink-big-video') as HTMLVideoElement;
    expect(video.className).toContain('w-[640px]');
    expect(video.className).toContain('h-[480px]');
    expect(video.muted).toBe(true);
    expect(video.autoplay).toBe(true);
    expect(video.hasAttribute('playsinline')).toBe(true);
    expect(video.loop).toBe(false);
    expect(video.getAttribute('src')).toBe('/counter-drink-big.mp4');
    // 自動再生を拒まれたら 1 コマ目
    expect(video.getAttribute('poster')).toBe('/counter-drink-big-poster.jpg');
    expect(play).toHaveBeenCalled();
    const line1 = screen.getByTestId('counter-drink-big-line1').textContent;
    const line2 = screen.getByTestId('counter-drink-big-line2').textContent;
    expect(line1).toBe('うしろのお飲み物を、どうぞ。');
    expect(line2).toBe('その間に伝票とお金をご用意します。');
    // 帯（＝声）と一字も違えない
    expect(`${line1}${line2}`).toBe('うしろのお飲み物を、どうぞ。その間に伝票とお金をご用意します。');
  });

  it('現金以外は「伝票」だけ・3 言語とも帯と同じ言葉', () => {
    for (const [locale, band] of [
      ['ja-JP', 'うしろのお飲み物を、どうぞ。その間に伝票をご用意します。'],
      ['zh-CN', '请拿身后的饮料。这期间我们会准备好订单。'],
      ['en-US', 'Please grab a drink from behind you. Meanwhile, we\'ll get your slip ready.'],
    ] as const) {
      useLayoutStore.setState({ locale });
      render(<DetailsFace {...props} awaitingPc drinkNotice={SLIP} drinkBigBox onDrinkBigBoxClosed={() => {}} />);
      const l1 = screen.getByTestId('counter-drink-big-line1').textContent ?? '';
      const l2 = screen.getByTestId('counter-drink-big-line2').textContent ?? '';
      expect([`${l1}${l2}`, `${l1} ${l2}`]).toContain(band);
      expect(screen.getByTestId('counter-details-drink-text').textContent).toBe(band);
      cleanup();
    }
  });

  it('🔴 後ろの明細は同じ DOM のまま（暗くするだけ・裁定 111）。帯の文は大枠の間だけ透明', () => {
    const view = render(<DetailsFace {...props} awaitingPc drinkNotice={CASH} />);
    const table = screen.getByTestId('counter-details-table');
    const band = screen.getByTestId('counter-details-drink');
    expect(screen.getByTestId('counter-details-drink-text').dataset.quiet).toBe('false');
    view.rerender(<DetailsFace {...props} awaitingPc drinkNotice={CASH} drinkBigBox onDrinkBigBoxClosed={() => {}} />);
    expect(screen.getByTestId('counter-details-table')).toBe(table);
    expect(screen.getByTestId('counter-details-drink')).toBe(band);
    expect(screen.getByTestId('counter-drink-big').className).toContain('fixed inset-0');
    expect(screen.getByTestId('counter-details-drink-text').dataset.quiet).toBe('true');
    expect(screen.getByTestId('counter-details-drink-text').className).toContain('opacity-0');
  });

  it('約 8 秒で 0.5 秒かけて縮み、縮み終えたら閉じる', () => {
    const onClosed = vi.fn();
    render(<DetailsFace {...props} awaitingPc drinkNotice={CASH} drinkBigBox onDrinkBigBoxClosed={onClosed} />);
    act(() => { vi.advanceTimersByTime(7_999); });
    expect(screen.getByTestId('counter-drink-big').dataset.phase).toBe('open');
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByTestId('counter-drink-big').dataset.phase).toBe('shrinking');
    expect(screen.getByTestId('counter-drink-big-box').style.transform).not.toBe('');
    expect(onClosed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(500); });
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('大王 A: 枠のどこを押してもすぐ縮む（動画を止める）・暗い層を押しても縮まない', () => {
    const onClosed = vi.fn();
    const pause = vi.mocked(HTMLMediaElement.prototype.pause);
    render(<DetailsFace {...props} awaitingPc drinkNotice={CASH} drinkBigBox onDrinkBigBoxClosed={onClosed} />);
    fireEvent.click(screen.getByTestId('counter-drink-big-dim'));
    expect(screen.getByTestId('counter-drink-big').dataset.phase).toBe('open');
    act(() => { vi.advanceTimersByTime(1_000); });
    fireEvent.click(screen.getByTestId('counter-drink-big-line1'));
    expect(screen.getByTestId('counter-drink-big').dataset.phase).toBe('shrinking');
    expect(pause).toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(500); });
    expect(onClosed).toHaveBeenCalledTimes(1);
    // 8 秒の時計が後から鳴っても二度は閉じない
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('陽性対照: 大枠の印が無ければ帯だけ（再読み込み・つなぎ直しの後）・確定前は出さない', () => {
    const view = render(<DetailsFace {...props} awaitingPc drinkNotice={CASH} />);
    expect(screen.queryByTestId('counter-drink-big')).toBeNull();
    expect(screen.getByTestId('counter-details-drink')).toBeTruthy();
    view.rerender(<DetailsFace {...props} awaitingPc={false} drinkNotice={CASH} drinkBigBox />);
    expect(screen.queryByTestId('counter-drink-big')).toBeNull();
    view.rerender(<DetailsFace {...props} awaitingPc drinkNotice={null} drinkBigBox />);
    expect(screen.queryByTestId('counter-drink-big')).toBeNull();
  });
});
