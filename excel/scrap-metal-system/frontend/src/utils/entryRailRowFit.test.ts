import { describe, expect, it } from 'vitest';
import { ENTRY_RAIL_ROW_FIT_DEFAULT, entryRailGomiSlotFace, entryRailRowFit } from './entryRail';

// 器の高さ＝見出し 46 ＋ 本体。本地 1920×1009 の実測は器 636・見出し 46（11-21）
describe('entryRailRowFit（明細の行の高さ・D 稿 v2「甲」）', () => {
  it('柜台 1920×1009: ゴミの席を取り、残りを 8 段で割る。端数は合計行へ（白を残さない）', () => {
    const fit = entryRailRowFit(636, 46);
    expect(fit).toEqual({ rowPx: 64, totalPx: 68, gomiSlot: true, capped: false, fillPx: 0 });
    // 見出し＋ゴミ＋7 行＋合計 がちょうど器の高さ
    expect(46 + 74 + 7 * fit.rowPx + fit.totalPx).toBe(636);
  });

  it('端数は 8px 未満だけ合計行へ。割り切れれば合計行も同じ高さ', () => {
    expect(entryRailRowFit(46 + 74 + 8 * 70, 46)).toMatchObject({ rowPx: 70, totalPx: 70, capped: false });
    expect(entryRailRowFit(46 + 74 + 8 * 70 + 7, 46)).toMatchObject({ rowPx: 70, totalPx: 77 });
  });

  it('低い画面（ゴミの席が入らない）は席を取らず、行は 62 を下回らない（表の中で送る）', () => {
    const fit = entryRailRowFit(46 + 8 * 63 + 3, 46);
    expect(fit.gomiSlot).toBe(false);
    expect(fit.rowPx).toBe(63);
    expect(entryRailRowFit(300, 46)).toMatchObject({ rowPx: 62, totalPx: 62, gomiSlot: false, capped: false });
  });

  it('ちょうどゴミの席が入る高さで席を取る（境界）', () => {
    expect(entryRailRowFit(46 + 74 + 8 * 62, 46)).toMatchObject({ gomiSlot: true, rowPx: 62, totalPx: 62 });
    // 1px 足りなければ席を取らず、その分は行へ回す（席の無い画面は表の中で送る）
    expect(entryRailRowFit(46 + 74 + 8 * 62 - 1, 46)).toMatchObject({ gomiSlot: false, rowPx: 71 });
  });

  it('高い画面は 84 で止め、札を中身の高さにする（下は頁の灰の地）', () => {
    const fit = entryRailRowFit(900, 46);
    expect(fit).toEqual({ rowPx: 84, totalPx: 84, gomiSlot: true, capped: true, fillPx: 46 + 74 + 8 * 84 });
  });

  it('止めた後の測り直し（器＝fillPx）でも capped のまま＝往復しない', () => {
    const first = entryRailRowFit(900, 46);
    expect(entryRailRowFit(first.fillPx, 46)).toEqual(first);
  });

  it('見出しの小数は切り上げる（表が器より 1px 高くならない）', () => {
    const fit = entryRailRowFit(636, 45.58);
    expect(46 + 74 + 7 * fit.rowPx + fit.totalPx).toBeLessThanOrEqual(636);
    expect(fit.totalPx).toBe(68);
  });

  it('測れない（0・NaN）ときは今までの形', () => {
    expect(entryRailRowFit(0, 46)).toBe(ENTRY_RAIL_ROW_FIT_DEFAULT);
    expect(entryRailRowFit(Number.NaN, 46)).toBe(ENTRY_RAIL_ROW_FIT_DEFAULT);
  });
});

describe('entryRailGomiSlotFace（ゴミ行の席）', () => {
  const room = { gomiSlot: true }, tight = { gomiSlot: false };
  it('打てる買取でゴミが無い → 「なし」＋足し方', () => {
    expect(entryRailGomiSlotFace(room, { allowed: true, lineCount: 0, locked: false })).toBe('slot-hint');
  });
  it('本物のゴミ行があれば席には何も出さない（ゴミ行がそこに入る）', () => {
    expect(entryRailGomiSlotFace(room, { allowed: true, lineCount: 1, locked: false })).toBe('none');
  });
  it('印刷後・販売は「なし」だけ。販売でも席は残す（行の高さを買取と揃える）', () => {
    expect(entryRailGomiSlotFace(room, { allowed: true, lineCount: 0, locked: true })).toBe('slot');
    expect(entryRailGomiSlotFace(room, { allowed: false, lineCount: 0, locked: false })).toBe('slot');
  });
  it('低い画面は席を取らない', () => {
    expect(entryRailGomiSlotFace(tight, { allowed: true, lineCount: 0, locked: false })).toBe('none');
    expect(entryRailGomiSlotFace(tight, { allowed: false, lineCount: 0, locked: true })).toBe('none');
  });
});
