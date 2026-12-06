import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUES, playCounterPageCue, resetCounterPageVoiceForTest, unlockCounterPageVoice } from './counterPageVoice';
import { playCounterTakeBackCue, unlockCounterTakeBackVoice } from './counterTakeBackVoice';
import { resetCounterVoiceBusForTest } from './counterVoiceBus';

/**
 * 🔴 iOS Safari を真似た要素で、錠外しが<b>客に聞こえない</b>ことを数える（大王 2026-10-18
 * 「生产上的ocr配音极其混乱，同时有 2-3组不同的配音」）。
 *
 * <p>iOS では {@code HTMLMediaElement.volume} が<b>書けない</b>（代入は無視され、読むと常に 1）。
 * 旧版は「音量 0 で一瞬鳴らす」で錠を外していたので、本番の iPad では最初の一触で
 * 録音 5 本（頁 1・取り忘れ 4）が<b>全部、満音量で同時に</b>鳴り、しかも「音量 0 のときだけ止める」
 * 後始末は音量が 1 と読めるので<b>止めなかった</b>。頁を読み込み直すたびに繰り返していた。
 * 書けるのは {@code muted} だけ。</p>
 */

const made: IosAudio[] = [];
class IosAudio {
  src: string;
  muted = false;
  currentTime = 0;
  paused = true;
  audiblePlays: string[] = [];
  constructor(src = '') { this.src = src; made.push(this); }
  get volume() { return 1; }
  set volume(_v: number) { /* iOS は無視する */ }
  getAttribute(name: string) { return name === 'src' ? this.src : null; }
  play() {
    this.paused = false;
    if (!this.muted) this.audiblePlays.push(this.src);
    return Promise.resolve();
  }
  pause() { this.paused = true; }
}

const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
const audible = () => made.flatMap((a) => a.audiblePlays);

beforeEach(() => {
  made.length = 0;
  resetCounterVoiceBusForTest();
  resetCounterPageVoiceForTest();
  vi.stubGlobal('Audio', IosAudio);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('iOS（音量が書けない）での錠外し', () => {
  it('🔴 最初の一触では何も聞こえない（録音を満音量で鳴らさない）', async () => {
    unlockCounterTakeBackVoice();
    unlockCounterPageVoice();
    await flush();
    expect(audible()).toEqual([]);
  });

  it('🔴 錠外しの後、鳴り続けている要素が残らない', async () => {
    unlockCounterTakeBackVoice();
    unlockCounterPageVoice();
    await flush();
    expect(made.filter((a) => !a.paused)).toEqual([]);
    expect(made.every((a) => !a.muted)).toBe(true);   // 次の本物の声が無音にならない
  });

  it('🔴 OCR の録音の要素は 1 個だけ（頁と取り忘れが別々に鳴って重ならない）', () => {
    unlockCounterTakeBackVoice();
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja');
    playCounterTakeBackCue('takeBack', undefined, undefined, 'en');
    expect(made).toHaveLength(1);
  });

  it('陽性対照: 錠外しの直後に頁の声を鳴らせば 1 本だけ聞こえ、後始末がそれを止めない', async () => {
    unlockCounterTakeBackVoice();
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja');
    await flush();
    expect(audible()).toEqual([CUES.p03.ja.url]);
    expect(made.filter((a) => !a.paused)).toHaveLength(1);
  });
});
