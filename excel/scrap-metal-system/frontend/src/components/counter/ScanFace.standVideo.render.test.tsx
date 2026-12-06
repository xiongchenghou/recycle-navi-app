// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScanFace } from './CounterFaces';
import { translate } from '../../i18n';
import { useLayoutStore } from '../../stores/useLayoutStore';

/* P03 開場動画（D 開場動画 v3・大王 10-26 商用「まだ証明書を画面に押し当てる客がいる」） */
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock('../../hooks/usePrefersReducedMotion', () => ({ usePrefersReducedMotion: () => motion.reduced }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 900, height: 500 }] }));

let play: ReturnType<typeof vi.fn>;
beforeEach(() => {
  motion.reduced = false;
  useLayoutStore.setState({ locale: 'ja-JP' });
  play = vi.fn(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play as unknown as () => Promise<void>);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const base = { phase: 'IDLE' as const, camera: 'READY' as const, testMode: false, onRead: () => {} };
const player = () => screen.getByTestId('counter-stand-video-player') as HTMLVideoElement;
function seek(seconds: number) {
  const el = player();
  Object.defineProperty(el, 'currentTime', { configurable: true, writable: true, value: seconds });
  fireEvent.timeUpdate(el);
}

describe('入った時', () => {
  it('取景枠の中に無音・自動・その場再生の動画。破線は隠し、取景は黒地の動画が覆うだけ（隠さない・本番 10-27）', () => {
    render(<ScanFace {...base} />);
    const video = screen.getByTestId('counter-stand-video');
    expect(video.parentElement?.dataset.testid).toBe('counter-scan-frame');
    const el = player();
    expect(el.muted).toBe(true);
    expect(el.autoplay).toBe(true);
    expect(el.hasAttribute('playsinline')).toBe(true);
    expect(el.getAttribute('src')).toBe('/counter-p03-guide.mp4');
    expect(screen.getByTestId('counter-scan-video').className).not.toContain('invisible');
    expect(screen.getByTestId('counter-card-guide').className).toContain('invisible');
    expect(screen.getByText('証明書を左の台に置いてください')).toBeTruthy();
  });

  it('字幕は 0 / 1.3 / 3.0 秒で切り替わり、今の段のチップだけ青', () => {
    render(<ScanFace {...base} />);
    const caption = () => screen.getByTestId('counter-stand-video-caption').textContent;
    const on = () => screen.getByTestId('counter-stand-video').querySelector('[data-on="true"]')?.textContent;
    expect(caption()).toBe('お財布から 証明書を出す');
    expect(on()).toBe('① 出す');
    seek(1.35);
    expect(caption()).toBe('左の台の 赤い矢印のところへ');
    expect(on()).toBe('② 置く');
    seek(3.1);
    expect(caption()).toBe('下の青いボタンを押す');
    expect(on()).toBe('③ 押す');
  });
});

describe('「読み取る」', () => {
  it('動画の間も常に出ていて押せる。③ から脈打つ', () => {
    render(<ScanFace {...base} />);
    const read = screen.getByTestId('counter-scan-read') as HTMLButtonElement;
    expect(read.disabled).toBe(false);
    expect(read.dataset.pulse).toBeUndefined();
    seek(3.0);
    expect(read.dataset.pulse).toBe('true');
    expect(read.className).toContain('counter-stand-video-pulse');
  });

  it('押した瞬間に動画を外して読み取りへ（段が移るのを待たない・撮るのは新しいコマが来てから＝本番 10-27）・取景が戻る', async () => {
    const onRead = vi.fn();
    render(<ScanFace {...base} onRead={onRead} />);
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    await act(async () => { await new Promise(r => setTimeout(r, 700)); });
    expect(onRead).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    expect(screen.getByTestId('counter-scan-video').className).not.toContain('invisible');
    expect(screen.getByTestId('counter-scan-read').dataset.pulse).toBeUndefined();
  });
});

describe('🔴 1.5 倍で 1 遍だけ（大王 10-28「太慢了…一直重播」・10-27 の「押すまで繰り返す」を覆す）', () => {
  it('1.5 倍で流す', () => {
    render(<ScanFace {...base} />);
    expect(player().playbackRate).toBe(1.5);
    expect(player().defaultPlaybackRate).toBe(1.5);
  });

  it('最後まで見たら流し直さず外して取景へ戻し、「読み取る」は脈打ち続ける（自動では読まない）', () => {
    const onRead = vi.fn();
    render(<ScanFace {...base} onRead={onRead} />);
    seek(6.8);
    fireEvent.ended(player());
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    expect(screen.getByTestId('counter-scan-video').className).not.toContain('invisible');
    expect(screen.getByTestId('counter-card-guide').className).not.toContain('invisible');
    expect(screen.getByTestId('counter-scan-read').dataset.pulse).toBe('true');
    expect(onRead).not.toHaveBeenCalled();
  });

  it('見終えた後に読めなかったら置き直しの頁でもう 1 遍。押せば脈は止む', () => {
    const { rerender } = render(<ScanFace {...base} />);
    fireEvent.ended(player());
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    rerender(<ScanFace {...base} phase="READING" />);
    expect(screen.getByTestId('counter-scan-read').dataset.pulse).toBeUndefined();
    rerender(<ScanFace {...base} phase="RETRY" />);
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
    expect(player().playbackRate).toBe(1.5);
  });
});

describe('🔴 スキップ = 出口 ①（10-26 三つの出口・大王 10-27 実機「点 Skip 也不终止、不回到证件扫描页面」）', () => {
  it('右上「スキップ ›」で動画を止めて外し、取景（読み取りの画面）へ戻す。「読み取る」は押させない（自動で読まない）', () => {
    const pause = vi.mocked(HTMLMediaElement.prototype.pause);
    const onRead = vi.fn();
    render(<ScanFace {...base} onRead={onRead} />);
    const skip = screen.getByTestId('counter-stand-video-skip');
    expect(skip.textContent).toBe('スキップ ›');
    expect(skip.className).toContain('h-10');
    expect(skip.className).toContain('right-3 top-3');
    fireEvent.click(skip);
    expect(pause).toHaveBeenCalled();
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    expect(screen.getByTestId('counter-scan-video').className).not.toContain('invisible');
    expect(screen.getByTestId('counter-card-guide').className).not.toContain('invisible');
    expect(screen.getByTestId('counter-scan-read').dataset.pulse).toBeUndefined();
    expect(onRead).not.toHaveBeenCalled();
  });

  it('動画のどこを押しても同じく取景へ戻る（途中の段でも）', () => {
    render(<ScanFace {...base} />);
    seek(2);
    fireEvent.click(screen.getByTestId('counter-stand-video-tap'));
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    expect(screen.getByTestId('counter-scan-video').className).not.toContain('invisible');
  });

  it('スキップした後に読めなかったら、置き直しの頁でまた流す', () => {
    const { rerender } = render(<ScanFace {...base} />);
    fireEvent.click(screen.getByTestId('counter-stand-video-skip'));
    rerender(<ScanFace {...base} phase="READING" />);
    rerender(<ScanFace {...base} phase="RETRY" />);
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
    expect(screen.getByTestId('counter-stand-video-skip')).toBeTruthy();
  });

  it('3 言語', () => {
    for (const [locale, skip] of [['zh-CN', '跳过 ›'], ['en-US', 'Skip ›']] as const) {
      useLayoutStore.setState({ locale });
      render(<ScanFace {...base} />);
      const button = screen.getByTestId('counter-stand-video-skip');
      expect(button.textContent).toBe(skip);
      fireEvent.click(button);
      expect(screen.queryByTestId('counter-stand-video')).toBeNull();
      cleanup();
    }
  });
});

describe('読めなかった回', () => {
  it('置き直しの頁で頭から流し直す（上に「もう一度」）。読み取り中は出さない', () => {
    const { rerender } = render(<ScanFace {...base} />);
    seek(2.5);
    rerender(<ScanFace {...base} phase="READING" />);
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    rerender(<ScanFace {...base} phase="RETRY" />);
    expect(screen.getByTestId('counter-stand-video-retry').textContent).toBe(translate('ja-JP', 'counterTablet.scan.retry'));
    expect(screen.getByTestId('counter-stand-video-caption').textContent).toBe('お財布から 証明書を出す');
  });

  it('🔴 3 回目からは動画の上の帯も「係員がご案内します…」（枠の札と同じ句・裁定 268。11-12 実測で帯だけ旧句だった）', () => {
    for (const [count, key] of [[1, 'counterTablet.scan.retry'], [2, 'counterTablet.scan.retry'], [3, 'counterTablet.scan.retryThird'], [4, 'counterTablet.scan.retryThird']] as const) {
      const { rerender } = render(<ScanFace {...base} />);
      rerender(<ScanFace {...base} phase="READING" retryCount={count} />);
      rerender(<ScanFace {...base} phase="RETRY" retryCount={count} />);
      expect(screen.getByTestId('counter-stand-video-retry').textContent).toBe(translate('ja-JP', key));
      cleanup();
    }
  });

  it('上の帯の行は右に「スキップ ›」の席を常に空ける（席は出し入れで変えない・裁定 111）', () => {
    const { rerender } = render(<ScanFace {...base} />);
    const pad = () => screen.getByTestId('counter-stand-video-top').className.split(/\s+/).filter(c => c.startsWith('pr-'));
    expect(pad()).toEqual(['pr-[9.5rem]']);
    rerender(<ScanFace {...base} phase="READING" retryCount={3} />);
    rerender(<ScanFace {...base} phase="RETRY" retryCount={3} />);
    expect(pad()).toEqual(['pr-[9.5rem]']);
  });

  it('🔴 案内の間は下の札を invisible で場所だけ残し（裁定 111）、「読み取る」を押せば札が戻る（A 査読 #1099 ② を動画へ移す）', () => {
    // 札（「もう一度置いてください」）が出るのは読めなかった便 —— 案内と札が同じ枠に重なる唯一の段
    const { rerender } = render(<ScanFace {...base} />);
    rerender(<ScanFace {...base} phase="READING" />);
    rerender(<ScanFace {...base} phase="RETRY" />);
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
    expect(screen.getByTestId('counter-scan-message').className.split(/\s+/)).toContain('invisible');
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    expect(screen.getByTestId('counter-scan-message').className.split(/\s+/)).not.toContain('invisible');
  });

  it('🔴 読み取り中に案内を捨てる: 読み取りから置き待ちへ戻っても、入った時の動画を流し直さない（A 査読 #1099 ③ を動画へ移す）', () => {
    const { rerender } = render(<ScanFace {...base} />);
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
    rerender(<ScanFace {...base} phase="READING" />);
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    rerender(<ScanFace {...base} phase="IDLE" />);
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
  });

  it('押した後に失敗しても流し直す', () => {
    const { rerender } = render(<ScanFace {...base} />);
    fireEvent.click(screen.getByTestId('counter-scan-read'));
    rerender(<ScanFace {...base} phase="READING" />);
    rerender(<ScanFace {...base} phase="RETRY" />);
    expect(screen.getByTestId('counter-stand-video')).toBeTruthy();
  });
});

describe('🔴 黒い箱にしない', () => {
  it('自動再生を拒まれたら 1 コマ目＋再生釦、押せば再生', async () => {
    play.mockImplementationOnce(() => Promise.reject(new Error('NotAllowedError')));
    render(<ScanFace {...base} />);
    await act(async () => { await Promise.resolve(); });
    expect(player().getAttribute('poster')).toBe('/counter-p03-guide-poster.jpg');
    fireEvent.click(screen.getByTestId('counter-stand-video-play'));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('counter-stand-video-play')).toBeNull();
  });

  it('動きを減らす端末は静止図＋字幕 3 段（動画は置かない）', () => {
    motion.reduced = true;
    render(<ScanFace {...base} />);
    expect(screen.queryByTestId('counter-stand-video-player')).toBeNull();
    expect(screen.getByTestId('counter-stand-video-still').getAttribute('src')).toBe('/counter-p03-guide-still.jpg');
    const steps = screen.getByTestId('counter-stand-video-steps').textContent ?? '';
    for (const s of ['お財布から 証明書を出す', '左の台の 赤い矢印のところへ', '下の青いボタンを押す']) expect(steps).toContain(s);
  });
});

describe('出さない便', () => {
  it('カメラが動いていない・縦向きでは出さない', () => {
    const { rerender } = render(<ScanFace {...base} camera="DENIED" />);
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    rerender(<ScanFace {...base} streamVerdict="PORTRAIT" />);
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
  });
});

describe('熟客（familiarQuiet・大王 10-28 v10）', () => {
  it('🔴 入った時も読めなかった時も動画・静止図を出さない。破線の枠は見え、「読み取る」は押せる', () => {
    const { rerender } = render(<ScanFace {...base} familiarQuiet />);
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    expect(screen.getByTestId('counter-card-guide').className).not.toContain('invisible');
    expect((screen.getByTestId('counter-scan-read') as HTMLButtonElement).disabled).toBe(false);
    rerender(<ScanFace {...base} phase="READING" familiarQuiet />);
    rerender(<ScanFace {...base} phase="RETRY" familiarQuiet />);
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
    motion.reduced = true;
    rerender(<ScanFace {...base} phase="IDLE" familiarQuiet />);
    expect(screen.queryByTestId('counter-stand-video')).toBeNull();
  });
});
