import { describe, expect, it } from 'vitest';
import type { PlateLook } from '../api/plateLook';
import { LOOK_PIC_H, LOOK_PIC_W, LOOK_WINDOW_H, LOOK_WINDOW_W, lookClock, lookRunning, lookWindowPos, plateLookView, shouldLookOnScalePress, type LookSlip } from './plateLook';

// 「看车牌」の小窓（大王 2026-11-25・草稿 8mPJ6PHR4LGMuya7x5AJ21）。車番はすべて架空。
// 守るのは「人が押すまで書かない」「打ってある格は替える時以外に変えない」「読めない格は当てない」。

const empty: LookSlip = { plateNo: '', region: '', classNo: '', kana: '' };
const cams = (a = '1234', b: string | null = '1234') => [
  { channel: 2, primary: true, image: 1, plateNo: a },
  { channel: 6, primary: false, image: 1, plateNo: b },
];
const full = (over: Partial<PlateLook> = {}): PlateLook => ({
  id: 'L1', state: 'FULL', takenAt: '2026-11-27T10:15:30', plateNo: '12-34', region: '品川', classNo: '300', kana: 'あ', cameras: cams(), ...over,
});

describe('plateLookView', () => {
  it('空の伝票へ四要素 → 四つとも書く・「两台一致」', () => {
    const v = plateLookView(full(), empty);
    expect(v.mode).toBe('fill');
    expect(v.canFill).toBe(true);
    expect(v.write).toEqual({ plateNo: '1234', region: '品川', classNo: '300', kana: 'あ' });
    expect(v.message.key).toBe('ui.yard.look.msg.both');
    expect(v.action.key).toBe('ui.yard.look.fill');
  });

  it('読めなかった欄は書かない・空けたまま（当てない）', () => {
    const v = plateLookView(full({ state: 'PART', kana: null }), empty);
    expect(v.write).toEqual({ plateNo: '1234', region: '品川', classNo: '300' });
    expect('kana' in v.write).toBe(false);
    expect(v.missing).toEqual(['kana']);
    expect(v.cells.find((c) => c.key === 'kana')?.state).toBe('miss');
    expect(v.action.key).toBe('ui.yard.look.fillPart');
  });

  it('同じ車号が打ってある → 空いている詳細だけ・打ってある詳細が違えば赤で知らせて変えない', () => {
    const v = plateLookView(full(), { plateNo: '1234', region: '', classNo: '301', kana: '' });
    expect(v.mode).toBe('detail');
    expect(v.write).toEqual({ region: '品川', kana: 'あ' });
    expect(v.cells.find((c) => c.key === 'classNo')?.state).toBe('diff');
    expect(v.message.key).toBe('ui.yard.look.msg.detailClash');
    expect(v.tone).toBe('bad');
  });

  it('全部同じなら入れる物が無い（押せない）', () => {
    const v = plateLookView(full(), { plateNo: '1234', region: '品川', classNo: '300', kana: 'あ' });
    expect(v.canFill).toBe(false);
    expect(v.message.key).toBe('ui.yard.look.msg.same');
  });

  it('別の車号が打ってある → 「車号を替える」で四つとも替える（読めない詳細は空にする＝前の車を残さない）', () => {
    const v = plateLookView(full({ kana: null }), { plateNo: '5678', region: '横浜', classNo: '500', kana: 'さ' });
    expect(v.mode).toBe('change');
    expect(v.write).toEqual({ plateNo: '1234', region: '品川', classNo: '300', kana: '' });
    expect(v.action).toEqual({ key: 'ui.yard.look.change', vars: { car: '1234' } });
    expect(v.message).toEqual({ key: 'ui.yard.look.msg.other', vars: { mine: '5678', car: '1234' } });
  });

  it('決められない・写っていない・フォークリフト・つながらない・上限・止めた → 何も書けない', () => {
    for (const state of ['UNSURE', 'NONE', 'FORKLIFT', 'OFFLINE', 'LIMIT', 'STOPPED'] as const) {
      const v = plateLookView(full({ state, plateNo: null }), empty);
      expect(v.canFill, state).toBe(false);
      expect(v.write, state).toEqual({});
    }
    expect(plateLookView(full({ state: 'OFFLINE', plateNo: null }), empty).tone).toBe('bad');
    // フォークリフトは「決められない（警告）」ではなく、落ち着いた色で「ナンバーなし」と言い切る
    const fl = plateLookView(full({ state: 'FORKLIFT', plateNo: null }), empty);
    expect(fl.message).toEqual({ key: 'ui.yard.look.msg.forklift' });
    expect(fl.tone).toBe('mut');
  });

  it('読んでいる間は書けない・途中の値は待ちの色で見せる', () => {
    expect(plateLookView(null, empty).message.key).toBe('ui.yard.look.msg.start');
    const v = plateLookView(full({ state: 'READING', region: null, classNo: null, kana: null }), empty);
    expect(v.canFill).toBe(false);
    expect(v.message).toEqual({ key: 'ui.yard.look.msg.reading', vars: { channels: '2・6' } });
    expect(v.cells.find((c) => c.key === 'plateNo')).toEqual({ key: 'plateNo', value: '1234', state: 'wait' });
  });

  it('1 台だけ・補助は別の車 → 黄で知らせる（書けるが図を見てもらう）', () => {
    expect(plateLookView(full({ single: true }), empty).message.key).toBe('ui.yard.look.msg.single');
    const split = plateLookView(full({ state: 'SPLIT', cameras: cams('1234', '9999') }), empty);
    expect(split.message).toEqual({ key: 'ui.yard.look.msg.split', vars: { channel: 6 } });
    expect(split.canFill).toBe(true);
  });
});

describe('補助', () => {
  it('lookRunning は READING だけ', () => {
    expect(lookRunning(full({ state: 'READING' }))).toBe(true);
    expect(lookRunning(full())).toBe(false);
    expect(lookRunning(null)).toBe(false);
  });
  it('lookClock', () => {
    expect(lookClock('2026-11-27T10:15:30.123')).toBe('10:15:30');
    expect(lookClock(null)).toBe('');
  });
});

describe('lookWindowPos（画面に固定・何も押し下げない）', () => {
  const rect = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top }) as DOMRect;
  const screen = { width: 1920, height: 965 };
  it('右の柱: 柱の左隣・明細 1 行目の下', () => {
    expect(lookWindowPos({ rail: rect(1490, 60, 420, 880), row: rect(300, 200, 1100, 40) }, screen))
      .toEqual({ left: 1490 - 14 - LOOK_WINDOW_W, top: 246 });
  });
  it('元の配置: 釦の右端に揃えて下', () => {
    expect(lookWindowPos({ button: rect(1000, 300, 100, 28) }, screen)).toEqual({ left: 1100 - LOOK_WINDOW_W, top: 334 });
  });
  it('絵の枠は 16:9（NVR 4K）で 2 枚並べて窓に収まる（大王 2026-12-04「两张都完整显示」）', () => {
    expect(LOOK_PIC_W * 9).toBe(LOOK_PIC_H * 16);
    expect(LOOK_WINDOW_W).toBe(608);
    expect(LOOK_WINDOW_H).toBe(330);
  });
  it('画面の外へはみ出さない', () => {
    const p = lookWindowPos({ plate: rect(1800, 940, 100, 20) }, screen);
    expect(p.left).toBe(1920 - LOOK_WINDOW_W - 8);
    expect(p.top).toBe(965 - LOOK_WINDOW_H - 8);
  });
});

describe('shouldLookOnScalePress（F8／F9 で看车牌も押す）', () => {
  const base = { active: true, buttonReady: true, plateNo: '', lookOpen: false, scaleReadEnabled: false };
  it('車号が空で釦が押せる → 押す', () => { expect(shouldLookOnScalePress(base)).toBe(true); });
  it('車号が入っている → 押さない（空白だけは空とみなす）', () => {
    expect(shouldLookOnScalePress({ ...base, plateNo: '1234' })).toBe(false);
    expect(shouldLookOnScalePress({ ...base, plateNo: '  ' })).toBe(true);
  });
  it('釦が無い・押せない（使えない／鍵の掛かった伝票）→ 押さない', () => {
    expect(shouldLookOnScalePress({ ...base, buttonReady: false })).toBe(false);
  });
  it('表に出ていない画面・手機 → 押さない', () => { expect(shouldLookOnScalePress({ ...base, active: false })).toBe(false); });
  it('小窓が開いている → 押し直さない（読み中を捨てない）', () => { expect(shouldLookOnScalePress({ ...base, lookOpen: true })).toBe(false); });
  it('来車の自動読み取りが入っている → 押さない（二重に撮らない）', () => {
    expect(shouldLookOnScalePress({ ...base, scaleReadEnabled: true })).toBe(false);
  });
});
