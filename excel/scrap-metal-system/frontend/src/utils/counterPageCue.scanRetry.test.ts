import { describe, expect, it } from 'vitest';
import { counterPageCue, type CounterPageCueInput } from './counterPageCue';
import { COUNTER_PAGE_CUE_REPEATS, CUES } from './counterPageVoice';
import { COUNTER_FAMILIAR_KEEP_CUES } from './counterVoiceFamiliar';
import { scanFrameMessage } from './counterScanFace';
import { SCAN_FAIL_STAFF_COUNT } from './counterTabletNotice';

/**
 * 読み取りの頁の 2 句（大王 11-11 問答卡「要配音」・配音窓 #598414 の録音）:
 * 読めなかった 3 回目から p05_third、カメラを試し直してもまだ使えない p07_again。
 * 画面の 1 行（scanFrameMessage）と同じ数・同じ印で替わる。熟客も言う（p05／p07 と同じ「係員が来る」案内）。
 */
const scan = (over: Partial<CounterPageCueInput> = {}): CounterPageCueInput => ({
  face: 'serving', sale: false, saleSigning: false, quick: false, step: 'PROFILE', profilePage: 'scan', idFace: 'SCAN',
  scanPhase: 'IDLE', camera: 'READY', noIdSent: false, takeBackApplies: false, ...over,
});

describe('読めなかった 3 回目から p05_third', () => {
  it('🔴 1・2 回目は p05、3 回目から p05_third（画面の retryThird と同じ境目）', () => {
    for (let n = 0; n <= SCAN_FAIL_STAFF_COUNT + 2; n += 1) {
      const cue = counterPageCue(scan({ scanPhase: 'RETRY', scanRetryCount: n }));
      const screenThird = scanFrameMessage({ camera: 'READY', phase: 'RETRY', testMode: false, retryCount: n })?.key === 'counterTablet.scan.retryThird';
      expect(cue, String(n)).toBe(screenThird ? 'p05_third' : 'p05');
    }
    expect(counterPageCue(scan({ scanPhase: 'RETRY', scanRetryCount: SCAN_FAIL_STAFF_COUNT }))).toBe('p05_third');
    expect(counterPageCue(scan({ scanPhase: 'RETRY' }))).toBe('p05');
  });
  it('数が多くても読み取り中・置く前は今までどおり', () => {
    expect(counterPageCue(scan({ scanPhase: 'READING', scanRetryCount: 5 }))).toBe('p04');
    expect(counterPageCue(scan({ scanPhase: 'IDLE', scanRetryCount: 5 }))).toBe('p03');
  });
  it('3 回目以降も読めなかったたびに言い直す（p05 と同じ）', () => {
    expect(COUNTER_PAGE_CUE_REPEATS.has('p05_third')).toBe(true);
  });
});

describe('試し直してもカメラが使えない p07_again', () => {
  it('🔴 試し直した後だけ p07_again・前は p07', () => {
    for (const camera of ['DENIED', 'UNAVAILABLE'] as const) {
      expect(counterPageCue(scan({ camera }))).toBe('p07');
      expect(counterPageCue(scan({ camera, cameraRetried: true }))).toBe('p07_again');
    }
    expect(counterPageCue(scan({ streamVerdict: 'PORTRAIT', cameraRetried: true }))).toBe('p07_again');
  });
  it('カメラが戻れば印が残っていても p07_again を言わない', () => {
    expect(counterPageCue(scan({ cameraRetried: true }))).toBe('p03');
  });
});

describe('熟客も言う・録音が在る', () => {
  it('🔴 熟練モードでも 2 句とも鳴る（係員が来る案内）', () => {
    for (const c of ['p05', 'p07', 'p05_third', 'p07_again']) expect(COUNTER_FAMILIAR_KEEP_CUES.has(c), c).toBe(true);
  });
  it('日英の録音と字がある', () => {
    for (const c of ['p05_third', 'p07_again'] as const) {
      expect(CUES[c].ja.url).toBeTruthy();
      expect(CUES[c].en.url).toBeTruthy();
    }
  });
});
