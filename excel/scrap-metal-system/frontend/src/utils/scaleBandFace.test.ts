import { describe, expect, it } from 'vitest';
import {
  SCALE_JUST_LEFT_WINDOW_MS, SCALE_TAKEN_GREEN_MS, scaleBandTone, scaleGhostFontPx, scaleGhostShown, scaleLeftRemaining,
  scaleMeterBlinks, scaleMeterTone, scaleSteps,
  scaleBandAction, scaleBandPillKey, scaleBandPressable, scaleNoticeQuiet, scaleQuietLine, scaleWaitRemaining,
} from './scaleBandFace';
import { RESERVE_TIMEOUT_MS } from './scaleTruckEntry';

describe('秤台条の色（裁定 238）', () => {
  it('状態ごとの段', () => {
    expect(scaleBandTone('ready', false)).toBe('ready');
    expect(scaleBandTone('moving', false)).toBe('wait');
    expect(scaleBandTone('reserved', false)).toBe('wait');
    expect(scaleBandTone('taken', false)).toBe('taken');
    expect(scaleBandTone('offline', false)).toBe('offline');
    expect(scaleBandTone('stepUnset', false)).toBe('offline');
    expect(scaleBandTone('zero', false)).toBe('idle');
    expect(scaleBandTone('noRow', false)).toBe('idle');
  });
  it('断りの一言が出ている間は琥珀の notice（入れられる青に見せない）', () => {
    expect(scaleBandTone('ready', true)).toBe('notice');
  });
});

describe('二回計量の進み具合', () => {
  it('買取: 総重量が次 → 皮重・正味は後', () => {
    expect(scaleSteps({ grossWeight: '', emptyWeight: '' }, false, 'gross')).toEqual([
      { field: 'gross', state: 'now' }, { field: 'tare', state: 'todo' }, { field: 'net', state: 'todo' },
    ]);
  });
  it('買取: 総重量が入って皮重が次', () => {
    expect(scaleSteps({ grossWeight: '7590', emptyWeight: '' }, false, 'tare')).toEqual([
      { field: 'gross', state: 'done' }, { field: 'tare', state: 'now' }, { field: 'net', state: 'todo' },
    ]);
  });
  it('販売は皮重が先', () => {
    expect(scaleSteps({ grossWeight: '', emptyWeight: '' }, true, 'tare').map(s => s.field)).toEqual(['tare', 'gross', 'net']);
  });
  it('0 は空と数える・行き先が無ければ何も出さない', () => {
    expect(scaleSteps({ grossWeight: '0', emptyWeight: '0.0' }, false, 'gross')[0].state).toBe('now');
    expect(scaleSteps(undefined, false, 'gross')).toEqual([]);
    expect(scaleSteps({ grossWeight: '1' }, false, null)).toEqual([]);
  });
});

describe('格の中の預填', () => {
  const base = { kind: 'ready' as const, hasNotice: false, cellValue: '', hasText: true };
  it('入れられる・揺れ・予約で空の格なら出す', () => {
    expect(scaleGhostShown(base)).toBe(true);
    expect(scaleGhostShown({ ...base, kind: 'moving' })).toBe(true);
    expect(scaleGhostShown({ ...base, kind: 'reserved' })).toBe(true);
    expect(scaleGhostShown({ ...base, cellValue: '0' })).toBe(true);
  });
  it('人の値が入っている・断りの一言・0 や未接続・取り入れ済みでは出さない', () => {
    expect(scaleGhostShown({ ...base, cellValue: '5620' })).toBe(false);
    expect(scaleGhostShown({ ...base, hasNotice: true })).toBe(false);
    expect(scaleGhostShown({ ...base, kind: 'zero' })).toBe(false);
    expect(scaleGhostShown({ ...base, kind: 'offline' })).toBe(false);
    expect(scaleGhostShown({ ...base, kind: 'taken' })).toBe(false);
    expect(scaleGhostShown({ ...base, hasText: false })).toBe(false);
  });
});

describe('本地窓の実機指摘（11-07）', () => {
  it('入れた直後の緑は 3 秒だけ。過ぎたら灰', () => {
    expect(scaleBandTone('taken', false, 0)).toBe('taken');
    expect(scaleBandTone('taken', false, SCALE_TAKEN_GREEN_MS - 1)).toBe('taken');
    expect(scaleBandTone('taken', false, SCALE_TAKEN_GREEN_MS)).toBe('idle');
  });
  it('預填の字は格に収まる大きさ（94px の格に 12,340 → 20px 未満・広い格は 20px）', () => {
    const px = scaleGhostFontPx(94, '12,340');
    expect(px).toBeLessThan(20);
    expect(6 * 0.62 * px).toBeLessThanOrEqual(94 - 36 - 8);
    expect(scaleGhostFontPx(152, '12,340')).toBe(20);
    expect(scaleGhostFontPx(40, '12,340')).toBe(11);
  });
});

describe('大秤データ活用 第 1・2 条の見た目', () => {
  it('直前は自分の段（破線の青・「直前」）・揺れは琥珀のまま', () => {
    expect(scaleBandTone('justLeft', false)).toBe('recent');
    expect(scaleBandTone('swing', false)).toBe('wait');
    expect(scaleBandTone('justLeft', true)).toBe('notice');
  });
  it('直前・揺れでも空の格に預填を出す', () => {
    expect(scaleGhostShown({ kind: 'justLeft', hasNotice: false, cellValue: '', hasText: true })).toBe(true);
    expect(scaleGhostShown({ kind: 'swing', hasNotice: false, cellValue: '', hasText: true })).toBe(true);
    expect(scaleGhostShown({ kind: 'justLeft', hasNotice: false, cellValue: '4380', hasText: true })).toBe(false);
  });
});

describe('scaleMeterTone（新しい配置の大秤メーター・大王 11-18「甲：第 2 稿原样」）', () => {
  it('数字の色: 安定＝緑・揺れ/予約/ゆれ＝琥珀・入れた＝白（3 秒過ぎたら落ち着いた色）・降りた直後＝青・空＝暗い 0・未接続＝灰', () => {
    expect(scaleMeterTone('ready', false)).toBe('ready');
    expect(scaleMeterTone('noRow', false)).toBe('ready');
    expect(scaleMeterTone('moving', false)).toBe('moving');
    expect(scaleMeterTone('swing', false)).toBe('moving');
    expect(scaleMeterTone('reserved', false)).toBe('moving');
    expect(scaleMeterTone('taken', false, 0)).toBe('taken');
    expect(scaleMeterTone('taken', false, 2999)).toBe('taken');
    expect(scaleMeterTone('taken', false, 3000)).toBe('settled');
    expect(scaleMeterTone('justLeft', false)).toBe('left');
    expect(scaleMeterTone('zero', false)).toBe('zero');
    expect(scaleMeterTone('offline', false)).toBe('none');
    expect(scaleMeterTone('stepUnset', false)).toBe('none');
    expect(scaleMeterTone('ready', true)).toBe('notice');
  });

  it('灯の点滅は揺れている間だけ（数字は点滅させない）', () => {
    expect(['moving', 'swing', 'reserved'].every(k => scaleMeterBlinks(k as never))).toBe(true);
    expect(['ready', 'taken', 'justLeft', 'zero', 'offline', 'noRow'].some(k => scaleMeterBlinks(k as never))).toBe(false);
  });

  it('直前の安定値の残りの帯は 60 秒で 1→0。時刻が無い・窓の外は 0', () => {
    expect(SCALE_JUST_LEFT_WINDOW_MS).toBe(60_000);
    expect(scaleLeftRemaining(0, 60_000)).toBe(1);
    expect(scaleLeftRemaining(15_000, 60_000)).toBe(0.75);
    expect(scaleLeftRemaining(60_000, 60_000)).toBe(0);
    expect(scaleLeftRemaining(90_000, 60_000)).toBe(0);
    expect(scaleLeftRemaining(null, 60_000)).toBe(0);
    expect(scaleLeftRemaining(-5_000, 60_000)).toBe(1);
  });
});

describe('大秤が小秤の単・別のタブを乱さない帯の見た目（大王 2026-12-05 D 稿 7BtAJkyZ）', () => {
  it('色: ① 軽い値・③ 別のタブの車は灰（催さない）・① 車待ちは予約と同じ段・③④ の案内は琥珀', () => {
    expect(scaleBandTone('light', false)).toBe('idle');
    expect(scaleBandTone('other', false)).toBe('idle');
    expect(scaleBandTone('waitTruck', false)).toBe('wait');
    expect(scaleBandTone('otherHint', false)).toBe('notice');
    expect(scaleBandTone('impossible', false)).toBe('notice');
    expect(scaleBandTone('again', false)).toBe('notice');
  });
  it('メーター: 軽い値・別のタブは灰の数字・車待ちは wait・案内は琥珀', () => {
    expect(scaleMeterTone('light', false)).toBe('same');
    expect(scaleMeterTone('other', false)).toBe('same');
    expect(scaleMeterTone('waitTruck', false)).toBe('wait');
    for (const kind of ['otherHint', 'impossible', 'again'] as const) expect(scaleMeterTone(kind, false)).toBe('notice');
    // 断りの一言が出ていれば段どおり
    expect(scaleMeterTone('light', true)).toBe('notice');
  });
  it('札の字: 車待ちだけ「車待ち」・断りの一言の間は段どおり', () => {
    expect(scaleBandPillKey('waitTruck', 'wait')).toBe('truckWait');
    expect(scaleBandPillKey('waitTruck', 'notice')).toBe('notice');
    expect(scaleBandPillKey('moving', 'wait')).toBe('wait');
    expect(scaleBandPillKey('light', 'idle')).toBe('idle');
  });
  it('灯の点滅: 車を待っている間も点滅・軽い値は点滅しない', () => {
    expect(scaleMeterBlinks('waitTruck')).toBe(true);
    expect(scaleMeterBlinks('light')).toBe(false);
    expect(scaleMeterBlinks('other')).toBe(false);
  });
  it('押せる見た目: ③ は行き先が無くても（タブへ移る）・①④ は行き先がある時だけ・空の秤や取込済は押せない', () => {
    expect(scaleBandPressable('other', false)).toBe(true);
    expect(scaleBandPressable('ready', false)).toBe(true);
    for (const kind of ['light', 'waitTruck', 'otherHint', 'impossible', 'again', 'moving', 'justLeft', 'swing', 'sameWeigh'] as const) {
      expect(scaleBandPressable(kind, true), kind).toBe(true);
      expect(scaleBandPressable(kind, false), kind).toBe(false);
    }
    for (const kind of ['zero', 'taken', 'reserved', 'offline', 'hidden', 'stepUnset', 'noRow'] as const) {
      expect(scaleBandPressable(kind, true), kind).toBe(false);
    }
  });
  it('右の釦: ①③④ の 1 回目は灰の枠（押せるが催さない）・2 回目は今までの塗った釦', () => {
    expect(scaleBandAction('light', true, false)).toEqual({ key: 'waitBtn', weight: 'secondary', kbd: true });
    expect(scaleBandAction('light', false, false)).toBeNull();
    expect(scaleBandAction('other', false, false)).toEqual({ key: 'goTab', weight: 'secondary', kbd: false });
    expect(scaleBandAction('impossible', true, false)).toEqual({ key: 'take', weight: 'secondary', kbd: true });
    expect(scaleBandAction('otherHint', true, false)).toEqual({ key: 'take', weight: 'primary', kbd: true });
    expect(scaleBandAction('again', true, false)).toEqual({ key: 'take', weight: 'primary', kbd: true });
  });
  it('右の釦: 車待ちは今の値をそのまま入れられる時だけ「650 を入れる」', () => {
    expect(scaleBandAction('waitTruck', true, false, true)).toEqual({ key: 'useLight', weight: 'secondary', kbd: true });
    expect(scaleBandAction('waitTruck', true, false, false)).toBeNull();
  });
  it('右の釦: 今までの帯は今までどおり・断りの一言の間は出さない', () => {
    expect(scaleBandAction('ready', true, false)).toEqual({ key: 'take', weight: 'primary', kbd: true });
    expect(scaleBandAction('moving', true, false)).toEqual({ key: 'takeWhenStable', weight: 'primary', kbd: true });
    expect(scaleBandAction('reserved', true, false)).toEqual({ key: 'escCancel', weight: 'primary', kbd: false });
    expect(scaleBandAction('swing', false, false)).toBeNull();
    expect(scaleBandAction('zero', true, false)).toBeNull();
    expect(scaleBandAction('ready', true, true)).toBeNull();
    expect(scaleBandAction('light', true, true)).toBeNull();
  });
  it('一言: 灰の帯は行き先を言わない（催さない）・次に押すと入る帯だけ「→ 1 行目の総重量」', () => {
    expect(scaleQuietLine({ kind: 'light', text: '650' })).toEqual({ key: 'light', params: { w: '650' }, withTo: false });
    expect(scaleQuietLine({ kind: 'other', owner: { tabId: 'a', label: '304' } })).toEqual({ key: 'other', params: { tab: '304' }, withTo: false });
    expect(scaleQuietLine({ kind: 'otherHint', owner: { tabId: 'a', label: '304' } })).toEqual({ key: 'otherHint', params: { tab: '304' }, withTo: true });
    expect(scaleQuietLine({ kind: 'waitTruck', leftSec: 14 })).toEqual({ key: 'waitTruck', params: { sec: 14 }, withTo: true });
    expect(scaleQuietLine({ kind: 'again' })).toEqual({ key: 'again', params: {}, withTo: true });
  });
  it('一言: ④ は比べた側で「重すぎる／軽すぎる」', () => {
    expect(scaleQuietLine({ kind: 'impossible', bound: { field: 'gross', text: '3,560' } })).toEqual({ key: 'tooHeavy', params: { g: '3,560' }, withTo: true });
    expect(scaleQuietLine({ kind: 'impossible', bound: { field: 'tare', text: '14,040' } })).toEqual({ key: 'tooLight', params: { g: '14,040' }, withTo: true });
    expect(scaleQuietLine({ kind: 'impossible' })).toBeNull();
  });
  it('一言: 今までの帯は null（今までの一言）', () => {
    for (const kind of ['ready', 'moving', 'zero', 'taken', 'sameWeigh', 'reserved'] as const) expect(scaleQuietLine({ kind })).toBeNull();
  });
  it('20 秒待っても車が来なかった知らせは琥珀にしない（静かに元へ戻る）', () => {
    expect(scaleNoticeQuiet('scale.wait.timeout')).toBe(true);
    expect(scaleNoticeQuiet('scale.reserve.timeout')).toBe(false);
    expect(scaleNoticeQuiet(null)).toBe(false);
  });
  it('車待ちの残りの帯: 20 秒で空になる', () => {
    expect(scaleWaitRemaining(20, RESERVE_TIMEOUT_MS)).toBe(1);
    expect(scaleWaitRemaining(10, RESERVE_TIMEOUT_MS)).toBe(0.5);
    expect(scaleWaitRemaining(0, RESERVE_TIMEOUT_MS)).toBe(0);
    expect(scaleWaitRemaining(30, RESERVE_TIMEOUT_MS)).toBe(1);
    expect(scaleWaitRemaining(null, RESERVE_TIMEOUT_MS)).toBe(0);
    expect(scaleWaitRemaining(5, 0)).toBe(0);
  });
});
