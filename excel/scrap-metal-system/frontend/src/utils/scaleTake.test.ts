import { describe, expect, it } from 'vitest';
import type { ScaleBoth, ScaleOne } from '../api/scale';
import {
  fieldTakeFontPx, fieldTakeSlots, floorToStep, formatScaleKg, scaleCanFill, scaleFieldOfCol, scaleKeySource,
  scaleLiveOn, scaleReadingView, scaleRecentErrorKey, scaleSourcesFor, scaleTakeErrorKey, scaleValueText,
  slipTookFromScale,
} from './scaleTake';

const off: ScaleOne = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };
const live = (o: Partial<ScaleOne> = {}): ScaleOne =>
  ({ enabled: true, connected: true, value: 128.3, stable: true, seq: 5, taken: false, ageMs: 100, step: 0.5, ...o });
const both = (small: ScaleOne, truck: ScaleOne): ScaleBoth => ({ token: 't', small, truck });

describe('開関 OFF は何もしない', () => {
  it('両方 OFF・未取得なら OFF', () => {
    expect(scaleLiveOn(both(off, off))).toBe(false);
    expect(scaleLiveOn(null)).toBe(false);
    expect(scaleLiveOn(both(live(), off))).toBe(true);
    expect(scaleLiveOn(both(off, live()))).toBe(true);
  });
  it('OFF の秤は欄に並ばない', () => {
    expect(scaleSourcesFor('gross', both(off, off))).toEqual([]);
    expect(scaleSourcesFor('gross', both(live(), off))).toEqual(['small']);
    expect(scaleSourcesFor('gross', both(live(), live()))).toEqual(['small', 'truck']);
    expect(scaleReadingView(off)).toEqual({ kind: 'hidden' });
  });
});

describe('F9 の割り当て', () => {
  it('F9＝小秤・Shift+F9＝大秤', () => {
    expect(scaleKeySource({ key: 'F9', shiftKey: false })).toBe('small');
    expect(scaleKeySource({ key: 'F9', shiftKey: true })).toBe('truck');
  });
  it('IME 変換中は奪わない（keyCode 229 も）', () => {
    expect(scaleKeySource({ key: 'F9', shiftKey: false, isComposing: true })).toBeNull();
    expect(scaleKeySource({ key: 'Process', shiftKey: false, keyCode: 229 })).toBeNull();
    expect(scaleKeySource({ key: 'F9', shiftKey: false, keyCode: 229 })).toBeNull();
  });
  it('他のキー・Ctrl/Alt/⌘ 付きは秤ではない', () => {
    expect(scaleKeySource({ key: 'F8', shiftKey: false })).toBeNull();
    expect(scaleKeySource({ key: 'F9', shiftKey: false, ctrlKey: true })).toBeNull();
    expect(scaleKeySource({ key: 'F9', shiftKey: false, altKey: true })).toBeNull();
    expect(scaleKeySource({ key: 'F9', shiftKey: false, metaKey: true })).toBeNull();
  });
  it('総重量(1)・皮重(2) だけ。小秤は皮重へ入れない', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(scaleFieldOfCol)).toEqual([null, 'gross', 'tare', null, null, null, null]);
    expect(scaleCanFill('small', 'gross')).toBe(true);
    expect(scaleCanFill('small', 'tare')).toBe(false);
    expect(scaleCanFill('truck', 'tare')).toBe(true);
    expect(scaleSourcesFor('tare', both(live(), live()))).toEqual(['truck']);
    expect(scaleSourcesFor(null, both(live(), live()))).toEqual([]);
  });
});

describe('見せる数＝入る数', () => {
  it('後端と同じく単位で切り下げる（四捨五入しない）', () => {
    expect(floorToStep(128.3, 0.5)).toBe(128);
    expect(floorToStep(128.5, 0.5)).toBe(128.5);
    expect(floorToStep(128.99, 0.5)).toBe(128.5);
    expect(floorToStep(12345, 10)).toBe(12340);
    expect(floorToStep(0.3, 0.1)).toBe(0.3); // 0.3/0.1=2.9999… で 0.2 に落とさない
    expect(floorToStep(12.7, 1)).toBe(12);
  });
  it('札は切り下げた値を出す', () => {
    expect(scaleReadingView(live({ value: 128.3 }))).toEqual({ kind: 'ready', value: 128, text: '128', seq: 5 });
    expect(scaleReadingView(live({ value: 12345, step: 10 }))).toMatchObject({ kind: 'ready', text: '12,340' });
  });
  it('3 桁区切り・小数は要るときだけ', () => {
    expect(formatScaleKg(12340)).toBe('12,340');
    expect(formatScaleKg(128.5)).toBe('128.5');
    expect(formatScaleKg(0)).toBe('0');
    expect(scaleValueText(128.5)).toBe('128.5');
    expect(scaleValueText(12340)).toBe('12340');
  });
});

describe('手で入力（止めない）', () => {
  it('切断・不安定・単位未決定・負', () => {
    expect(scaleReadingView(live({ connected: false, value: null }))).toEqual({ kind: 'manual', why: 'offline' });
    expect(scaleReadingView(live({ stable: false }))).toEqual({ kind: 'manual', why: 'unstable' });
    expect(scaleReadingView(live({ step: null }))).toEqual({ kind: 'manual', why: 'stepUnset' });
    expect(scaleReadingView(live({ value: -2 }))).toEqual({ kind: 'manual', why: 'negative' });
  });
  it('取り入れ済みは薄く見せて押させない', () => {
    expect(scaleReadingView(live({ taken: true }))).toEqual({ kind: 'taken', value: 128, text: '128' });
  });
  it('断られた理由の一言', () => {
    expect(scaleTakeErrorKey('OK')).toBeNull();
    expect(scaleTakeErrorKey('MOVED')).toBe('scale.err.unstable');
    expect(scaleTakeErrorKey('STALE')).toBe('scale.err.offline');
    expect(scaleTakeErrorKey('TAKEN')).toBe('scale.err.taken');
    expect(scaleTakeErrorKey('STEP_UNSET')).toBe('scale.err.stepUnset');
    expect(scaleTakeErrorKey('something')).toBe('scale.err.failed');
  });
  it('直前・揺れの値の断り（第 1・2 条）: 同じ号でも言うことが違う', () => {
    expect(scaleRecentErrorKey('JUST_LEFT', 'MOVED')).toBe('scale.err.recentGone');
    expect(scaleRecentErrorKey('JUST_LEFT', 'STALE')).toBe('scale.err.recentGone');
    expect(scaleRecentErrorKey('JUST_LEFT', 'TAKEN')).toBe('scale.err.taken');
    expect(scaleRecentErrorKey('UNSTABLE', 'MOVED')).toBe('scale.err.swingChanged');
    expect(scaleRecentErrorKey('UNSTABLE', 'UNSTABLE')).toBe('scale.err.swingChanged');
    expect(scaleRecentErrorKey('UNSTABLE', 'OFFLINE')).toBe('scale.err.offline');
    expect(scaleRecentErrorKey('UNSTABLE', 'OK')).toBeNull();
  });
});

describe('外場の「↓」', () => {
  it('6 桁・小数つきでも字を縮めて桁を消さない（96px に収まる）', () => {
    for (const text of ['128', '12,340', '123,456', '12,340.5', '1,234,567.5']) {
      const px = fieldTakeFontPx(text);
      expect(text.length * 0.62 * px + 8, text).toBeLessThanOrEqual(96);
      expect(px).toBeGreaterThanOrEqual(10);
    }
    expect(fieldTakeFontPx('123,456')).toBe(20);
    expect(fieldTakeFontPx('12,340.5')).toBeLessThanOrEqual(18);
  });
  it('枡の数は鍵盤を開いたときの欄で決まる', () => {
    const b = both(live(), live());
    expect(fieldTakeSlots('gross', b)).toEqual(['small', 'truck']);
    expect(fieldTakeSlots('tare', b)).toEqual(['truck']);
    expect(fieldTakeSlots('dustRate', b)).toEqual([]);
    expect(fieldTakeSlots('deduction', b)).toEqual([]);
    expect(fieldTakeSlots('gross', both(off, off))).toEqual([]);
  });
});

describe('slipTookFromScale（保存後に結べなかったとき知らせるか・監査 08-swallow P3）', () => {
  const mark = { kind: 'scale' as const, source: 'truck' as const, seq: 1, value: 5620 };
  it('総重量・皮重のどちらかを秤から取り入れた行があれば true', () => {
    expect(slipTookFromScale([{}, { scaleMarks: { gross: mark } }])).toBe(true);
    expect(slipTookFromScale([{ scaleMarks: { tare: mark } }])).toBe(true);
  });
  it('取り入れた後に手で直した行（scaleWas の数）も true', () => {
    expect(slipTookFromScale([{ scaleWas: { gross: 5620 } }])).toBe(true);
    expect(slipTookFromScale([{ scaleWas: { tare: 2400 } }])).toBe(true);
  });
  it('秤を使っていない・複写だけ（元の行が数える）は false', () => {
    expect(slipTookFromScale([])).toBe(false);
    expect(slipTookFromScale([{}, { scaleMarks: {} }])).toBe(false);
    expect(slipTookFromScale([{ scaleMarks: { tare: { kind: 'copy', value: 2400 } } }, { scaleWas: { tare: 'copy' } }])).toBe(false);
  });
});

describe('変異で見つけた抜け（2026-11-18・測った変異が生き残った所）', () => {
  it('単位が 0 や負でも「単位未決定」で手打ちへ（0 で割って Infinity を見せない）', () => {
    expect(scaleReadingView(live({ step: 0 }))).toEqual({ kind: 'manual', why: 'stepUnset' });
    expect(scaleReadingView(live({ step: -0.5 }))).toEqual({ kind: 'manual', why: 'stepUnset' });
  });
  it('7 字までは 20px・8 字からは 18px が上限（枡が広くても）', () => {
    expect(fieldTakeFontPx('1,234.5', 200)).toBe(20);
    expect(fieldTakeFontPx('12,340.5', 200)).toBe(18);
  });
  it('どれだけ長くても 10px より小さくしない', () => {
    expect(fieldTakeFontPx('12,345,678,901.5')).toBe(10);
  });
});
