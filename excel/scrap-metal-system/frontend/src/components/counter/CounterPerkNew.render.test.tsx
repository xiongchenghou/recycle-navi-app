// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CounterPerkNewOverlay } from './CounterPerkNew';
import type { PerkTray } from '../../api/counterPerks';
import * as voiceBus from '../../utils/counterVoiceBus';
import { perkNewVideo, resetPerkNewVideoForTest, unlockPerkNewVideo } from '../../utils/counterPerkNewVideo';
import { useLayoutStore } from '../../stores/useLayoutStore';
import {
  PERK_NEW_START, PERK_NEW_SUB_IDLE_MS, PERK_NEW_TO_REVIEW_MS, PERK_NEW_VOICE_POLL_MS, PERK_NEW_VOICE_WAIT_MS, perkNewBackToPick, perkNewChoose, perkNewSheet, perkNewShowReview, type PerkNewChoice,
} from '../../utils/counterPerkNew';

/**
 * 特典の新版（大王 2026-12-09・草稿 v2）を実際に描いて、全部の釦を押す。
 * 状態の移り方は hooks/useCounterPerk と同じ純関数をつなぐ（hook は poll・後端が要るので描画テストでは使わない）。
 */
const tray = (n: number): PerkTray => ({
  items: Array.from({ length: n }, (_, i) => ({ id: i + 1, nameJa: `見本${i + 1}`, drink: true })),
  displayMode: 'NEW',
} as unknown as PerkTray);

function Harness({ n = 2, reviewUrl = 'https://g.page/r/x' as string | null, muted = true, onChoose = (_c: PerkNewChoice) => {}, onShown = () => {}, onTouch = () => {}, closeSeconds = null as number | null }) {
  const [s, setS] = useState(PERK_NEW_START);
  return (
    <CounterPerkNewOverlay state={s} tray={tray(n)} reviewUrl={reviewUrl} muted={muted} closeSeconds={closeSeconds}
      onChoose={(c) => {
        onChoose(c);
        setS((p) => perkNewChoose(p, c, Date.now()));
        setTimeout(() => setS((p) => perkNewShowReview(p, c)), PERK_NEW_TO_REVIEW_MS);
      }}
      onBackToPick={() => setS(perkNewBackToPick)} onSheet={(o) => setS((p) => perkNewSheet(p, o))} onReviewShown={onShown} onTouch={onTouch} />
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  resetPerkNewVideoForTest();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.reject(new Error('jsdom')));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('特典の新版（描画）', () => {
  it('2 本＋今日は結構です・選ぶと選んだ札が大きく他は淡く・0.7 秒で口コミの面・3 秒で「見た」', () => {
    const chose = vi.fn();
    const shown = vi.fn();
    render(<Harness onChoose={chose} onShown={shown} />);
    expect(screen.getAllByTestId('counter-perk-new-item')).toHaveLength(2);
    expect(screen.getByTestId('counter-perk-new-decline')).toBeTruthy();
    expect(screen.getByTestId('counter-perk-new-close').textContent, '選ぶ前は何も書かない（2 分の無操作で閉じる＝裁定 353）・場所は残す').toBe('');

    fireEvent.click(screen.getAllByTestId('counter-perk-new-item')[1]);
    expect(chose).toHaveBeenCalledWith(2);
    expect(screen.getAllByTestId('counter-perk-new-item')[1].getAttribute('data-look')).toBe('selected');
    expect(screen.getAllByTestId('counter-perk-new-item')[0].getAttribute('data-look')).toBe('dim');
    expect(screen.queryByTestId('counter-perk-new-review')).toBeNull();

    act(() => { vi.advanceTimersByTime(PERK_NEW_TO_REVIEW_MS); });
    expect(screen.getByTestId('counter-perk-new-review')).toBeTruthy();
    expect(screen.getByTestId('counter-perk-new-qr')).toBeTruthy();
    expect(shown).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('「選び直す」で札へ戻り前の選びは光ったまま・結構ですへ替えられる', () => {
    const chose = vi.fn();
    render(<Harness onChoose={chose} />);
    fireEvent.click(screen.getAllByTestId('counter-perk-new-item')[0]);
    act(() => { vi.advanceTimersByTime(PERK_NEW_TO_REVIEW_MS); });
    fireEvent.click(screen.getByTestId('counter-perk-new-change'));
    expect(screen.getAllByTestId('counter-perk-new-item')[0].getAttribute('data-look')).toBe('selected');
    fireEvent.click(screen.getByTestId('counter-perk-new-decline'));
    expect(chose).toHaveBeenLastCalledWith('DECLINED');
    act(() => { vi.advanceTimersByTime(PERK_NEW_TO_REVIEW_MS); });
    expect(screen.getByTestId('counter-perk-new').getAttribute('data-perk-new-choice')).toBe('DECLINED');
    expect(screen.getByTestId('counter-perk-new-got').textContent).not.toContain('見本');
  });

  it('「明細を見る」で全面が退き「特典に戻る」だけ浮く・戻ると元の面', () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('counter-perk-new-see-details'));
    expect(screen.queryByTestId('counter-perk-new')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-perk-new-back-to-gift'));
    expect(screen.getByTestId('counter-perk-new')).toBeTruthy();
  });

  it('口コミの QR が無い客はお礼の文だけ', () => {
    render(<Harness reviewUrl={null} />);
    fireEvent.click(screen.getAllByTestId('counter-perk-new-item')[0]);
    act(() => { vi.advanceTimersByTime(PERK_NEW_TO_REVIEW_MS); });
    expect(screen.getByTestId('counter-perk-new-got')).toBeTruthy();
    expect(screen.queryByTestId('counter-perk-new-qr')).toBeNull();
  });

  it('1 本だけでも札は 2 枚（1 本＋結構です）・動画が流れなくても押せる', () => {
    render(<Harness n={1} />);
    expect(screen.getByTestId('counter-perk-new-cards').getAttribute('data-count')).toBe('1');
    fireEvent.click(screen.getAllByTestId('counter-perk-new-item')[0]);
    expect(screen.getAllByTestId('counter-perk-new-item')[0].getAttribute('data-look')).toBe('selected');
  });

  it('🔴 画面のどこに触れても 2 分の時計を数え直す（N2）—— 札・明細・何も無い所', () => {
    const touch = vi.fn();
    render(<Harness onTouch={touch} />);
    fireEvent.pointerDown(screen.getByTestId('counter-perk-new'));
    fireEvent.pointerDown(screen.getAllByTestId('counter-perk-new-item')[0]);
    expect(touch).toHaveBeenCalledTimes(2);
  });
});

describe('🔴 字幕は動画に付いて行く（話し終わる前に消さない・出しっぱなしにもしない）', () => {
  const subOn = () => screen.getByTestId('counter-perk-new-sub').className.includes('opacity-100');
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const video = () => screen.getByTestId('counter-perk-new-video');
  beforeEach(() => { vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve()); });

  it('流れている間は出したまま・播き終わったら消す', () => {
    render(<Harness />);
    fireEvent.playing(video());
    wait(3_800);
    expect(subOn(), '3.8 秒（話し終わり）でまだ出ている').toBe(true);
    wait(1_200);
    fireEvent.ended(video());
    expect(subOn()).toBe(false);
  });

  it('始まらない・読めない動画でも、決めた時間で消える', () => {
    render(<Harness />);
    wait(PERK_NEW_SUB_IDLE_MS - 1);
    expect(subOn()).toBe(true);
    wait(1);
    expect(subOn()).toBe(false);
  });

  it('読み込みが遅くて保険の直前に始まっても、話の途中で消えない', () => {
    render(<Harness />);
    wait(PERK_NEW_SUB_IDLE_MS - 500);
    fireEvent.playing(video());
    wait(3_800);
    expect(subOn()).toBe(true);
  });

  it('保険で消えた後に動画が始まったら、また出して播き終わりで消す', () => {
    render(<Harness />);
    wait(PERK_NEW_SUB_IDLE_MS + 5_000);
    expect(subOn()).toBe(false);
    fireEvent.playing(video());
    expect(subOn()).toBe(true);
    fireEvent.ended(video());
    expect(subOn()).toBe(false);
  });

  it('途中で何度か止まっても進んでいる間は出す・止まったきりなら消す', () => {
    render(<Harness />);
    fireEvent.playing(video());
    for (let i = 0; i < 3; i += 1) { wait(PERK_NEW_SUB_IDLE_MS - 1_000); fireEvent.timeUpdate(video()); }
    expect(subOn()).toBe(true);
    wait(PERK_NEW_SUB_IDLE_MS);
    expect(subOn()).toBe(false);
  });

  it('播き終わりの後に遅れて届いた timeupdate で字幕が戻らない', () => {
    render(<Harness />);
    fireEvent.playing(video());
    Object.defineProperty(video(), 'ended', { value: true });
    fireEvent.ended(video());
    fireEvent.timeUpdate(video());
    expect(subOn()).toBe(false);
  });
});

describe('🔴 字幕の改行と左下の一行', () => {
  const before = useLayoutStore.getState().locale;
  afterEach(() => { useLayoutStore.setState({ locale: before }); });

  it.each([
    ['ja-JP', '感謝のプレゼントです。\nお好きなお飲み物をどうぞ。'],
    ['en-US', 'A thank-you gift.\nPlease choose a drink you like.'],
    ['zh-CN', '这是感谢您的礼物，请选您喜欢的饮料。'],
  ] as const)('%s: 字幕は文の切れ目だけで改行する（語の途中で折らない）', (locale, text) => {
    useLayoutStore.setState({ locale });
    render(<Harness />);
    const sub = screen.getByTestId('counter-perk-new-sub');
    expect(sub.textContent).toBe(text);
    expect(sub.className).toContain('whitespace-pre-line');
  });

  it('選んだ後の秒読みは今まで通り出る', () => {
    render(<Harness closeSeconds={12} />);
    expect(screen.getByTestId('counter-perk-new-close').textContent).toContain('12');
  });
});

describe('🔴 先に鳴っている声（「お忘れ物」）が終わるまで、動画も字幕も待つ（2 つの声を重ねない）', () => {
  const subOn = () => screen.getByTestId('counter-perk-new-sub').className.includes('opacity-100');
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  let speaking = true;
  let play: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    speaking = true;
    vi.spyOn(voiceBus, 'counterVoiceSpeaking').mockImplementation(() => speaking);
    play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  });

  it('鳴っている間は静止画だけ・終わったらすぐ動画と字幕', () => {
    render(<Harness />);
    wait(4_000);
    expect(play).not.toHaveBeenCalled();
    expect(subOn()).toBe(false);
    speaking = false;
    wait(PERK_NEW_VOICE_POLL_MS);
    expect(play).toHaveBeenCalledTimes(1);
    expect(subOn()).toBe(true);
  });

  it('待っている間も飲み物は押せる・先に選んだら、声が終わっても動画を流さない', () => {
    const chose = vi.fn();
    render(<Harness onChoose={chose} />);
    fireEvent.click(screen.getAllByTestId('counter-perk-new-item')[0]);
    expect(chose).toHaveBeenCalledWith(1);
    speaking = false;
    wait(PERK_NEW_VOICE_WAIT_MS + 1_000);
    expect(play).not.toHaveBeenCalled();
    expect(subOn()).toBe(false);
  });

  it('終わりが分からない声でも、上限で動画を始める', () => {
    render(<Harness />);
    wait(PERK_NEW_VOICE_WAIT_MS - PERK_NEW_VOICE_POLL_MS);
    expect(play).not.toHaveBeenCalled();
    wait(PERK_NEW_VOICE_POLL_MS * 2);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('何も鳴っていなければ今までどおりすぐ始める・流れ始めてから選んでも切らない', () => {
    speaking = false;
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    render(<Harness />);
    expect(play).toHaveBeenCalledTimes(1);
    expect(subOn()).toBe(true);
    fireEvent.click(screen.getAllByTestId('counter-perk-new-item')[0]);
    wait(500);
    expect(pause).not.toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);
  });
});

describe('🔴 声の許し（iOS）: 押した時に許しを取った同じ要素を載せて鳴らす', () => {
  const flush = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });
  /** iOS の真似: 手勢の中で play() した要素だけ、後で声つきで鳴らせる */
  let gesture = false;
  const allowed = new WeakSet<HTMLMediaElement>();
  const heard: { el: HTMLMediaElement; muted: boolean; ok: boolean }[] = [];
  beforeEach(() => {
    gesture = false;
    heard.length = 0;
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      if (gesture) allowed.add(this);
      const ok = this.muted || allowed.has(this);
      heard.push({ el: this, muted: this.muted, ok });
      return ok ? Promise.resolve() : Promise.reject(new DOMException('', 'NotAllowedError'));
    });
  });
  const press = async () => { gesture = true; unlockPerkNewVideo(); gesture = false; await flush(); };

  it('許しを取ってあれば、手勢の外でも声つきで始まる・取る時は無音', async () => {
    await press();
    expect(heard).toEqual([{ el: perkNewVideo(), muted: true, ok: true }]);
    render(<Harness muted={false} />);
    await flush();
    expect(screen.getByTestId('counter-perk-new-video')).toBe(perkNewVideo());
    expect(heard.slice(1).map((h) => [h.muted, h.ok])).toEqual([[false, true]]);
    expect(perkNewVideo().muted).toBe(false);
  });

  it('対照: 許しが無ければ声つきは拒まれ、無音＋字幕で流れる', async () => {
    render(<Harness muted={false} />);
    await flush();
    expect(heard.map((h) => [h.muted, h.ok])).toEqual([[false, false], [true, true]]);
    expect(screen.getByTestId('counter-perk-new-video').parentElement!.className).toContain('opacity-100');
    expect(screen.getByTestId('counter-perk-new-sub').className).toContain('opacity-100');
  });

  it('客が全静なら、許しがあっても無音', async () => {
    await press();
    render(<Harness muted />);
    await flush();
    expect(heard.every((h) => h.muted)).toBe(true);
  });

  it('「明細を見る」で外したら止めて黙らせ頭へ戻す・戻ると声つきで頭から', async () => {
    await press();
    render(<Harness muted={false} />);
    await flush();
    const el = perkNewVideo();
    el.currentTime = 3;
    fireEvent.click(screen.getByTestId('counter-perk-new-see-details'));
    expect([el.isConnected, el.muted, el.currentTime]).toEqual([false, true, 0]);
    fireEvent.click(screen.getByTestId('counter-perk-new-back-to-gift'));
    await flush();
    expect([el.isConnected, el.muted]).toEqual([true, false]);
  });
});
