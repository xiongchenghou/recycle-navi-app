import { describe, expect, it } from 'vitest';
import { asksToEndFieldWorkOnClose, isReturnedFieldTab, loadParked, officeCloseFieldWork, parkFieldWork, parkedOutcomeOf, unparkFieldWork } from './fieldParked';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
const base = { lifecycle: 'open', returned: null, lastReturn: null, printed: null, deleted: null } as const;
const ret = { returnId: 'r', returnedAtMs: 1 };
const ended = (endedKind: string) => ({ returnId: 'r', returnedAtMs: 1, endedKind, endedAtMs: 2 });

describe('戻したまま閉じる札（大王 10-24 問答卡「关时问一句」）', () => {
  it('閉じるときに聞くのは、戻してあり・消されておらず・刷っていない札だけ', () => {
    const f = { workId: 'w', shiftId: 's' };
    expect(isReturnedFieldTab({ fieldWork: { ...f, returnedAt: 5 } })).toBe(true);
    expect(isReturnedFieldTab({ fieldWork: { ...f, returnedAt: null } })).toBe(false);
    expect(isReturnedFieldTab({ fieldWork: { ...f } })).toBe(false);
    expect(isReturnedFieldTab({ fieldWork: { ...f, returnedAt: 5, discardedAt: 6 } })).toBe(false);
    expect(isReturnedFieldTab({ fieldWork: { ...f, returnedAt: 5, printedAt: 6 } })).toBe(false);
    expect(isReturnedFieldTab({ fieldWork: { ...f, returnedAt: 5 }, slipStatus: 'PRINTED' })).toBe(false);
    expect(isReturnedFieldTab({})).toBe(false);
    expect(isReturnedFieldTab(null)).toBe(false);
  });

  it('普通の外場の札を閉じるとき聞くのは、戻しておらず・消されておらず・刷っておらず・伝票を保存していない札だけ（裁定 145〔仮番〕）', () => {
    const f = { workId: 'w', shiftId: 's' };
    expect(asksToEndFieldWorkOnClose({ fieldWork: { ...f } })).toBe(true);
    expect(asksToEndFieldWorkOnClose({ fieldWork: { ...f, returnedAt: null }, savedSlipId: null })).toBe(true);
    expect(asksToEndFieldWorkOnClose({ fieldWork: { ...f, returnedAt: 5 } })).toBe(false);
    // PC から回した来場をもう一度外場へ回した札（裁定 147〔仮番〕）は 128 の一問に乗らないので、ここで聞く（黙って閉じない）
    expect(isReturnedFieldTab({ fieldWork: { ...f, origin: 'PC' as const, returnedAt: 5 } })).toBe(false);
    expect(asksToEndFieldWorkOnClose({ fieldWork: { ...f, origin: 'PC' as const, returnedAt: 5 } })).toBe(true);
    expect(asksToEndFieldWorkOnClose({ fieldWork: { ...f, discardedAt: 6 } })).toBe(false);
    expect(asksToEndFieldWorkOnClose({ fieldWork: { ...f, printedAt: 6 } })).toBe(false);
    expect(asksToEndFieldWorkOnClose({ fieldWork: { ...f }, slipStatus: 'PRINTED' })).toBe(false);
    expect(asksToEndFieldWorkOnClose({ fieldWork: { ...f }, savedSlipId: 12 })).toBe(false);
    expect(asksToEndFieldWorkOnClose({})).toBe(false);
    expect(asksToEndFieldWorkOnClose(null)).toBe(false);
  });

  it('覚える・忘れる・2 日で忘れる・壊れた値は捨てる', () => {
    const s = memory();
    parkFieldWork({ workId: 'a', shiftId: 's', plateNo: '125', at: 1000 }, s);
    parkFieldWork({ workId: 'b', shiftId: 's', plateNo: '7', at: 2000 }, s);
    expect(Object.keys(loadParked(s, 3000))).toEqual(['a', 'b']);
    unparkFieldWork('a', s, 3000);
    expect(Object.keys(loadParked(s, 3000))).toEqual(['b']);
    expect(loadParked(s, 2000 + 2 * 24 * 3600_000)).toEqual({});
    s.setItem('field-parked/1', '{"x":{"workId":"y","shiftId":"s","plateNo":"1","at":1}}');
    expect(loadParked(s, 2)).toEqual({});
    s.setItem('field-parked/1', 'not json');
    expect(loadParked(s, 2)).toEqual({});
  });

  it('今の姿: 直し中は待つ・送り直したら開く・外場が消したら知らせる・それ以外の終わりは黙って忘れる', () => {
    expect(parkedOutcomeOf({ ...base, returned: ret })).toBe('wait');
    expect(parkedOutcomeOf({ ...base, lastReturn: ended('RESENT') })).toBe('resent');
    expect(parkedOutcomeOf({ ...base, lastReturn: ended('CANCELLED') })).toBe('gone');
    expect(parkedOutcomeOf({ ...base })).toBe('gone');
    expect(parkedOutcomeOf({ ...base, lifecycle: 'final', returned: ret, deleted: { kind: 'FIELD', atMs: 3, by: 'DT3' } })).toBe('deleted');
    expect(parkedOutcomeOf({ ...base, lifecycle: 'final', deleted: { kind: 'OFFICE', atMs: 3, by: '佐藤' } })).toBe('gone');
    expect(parkedOutcomeOf({ ...base, lifecycle: 'final', deleted: { kind: 'ADMIN', atMs: 3, by: '鈴木' } })).toBe('gone');
    expect(parkedOutcomeOf({ ...base, lifecycle: 'final' })).toBe('gone');
    expect(parkedOutcomeOf({ ...base, printed: { slipId: 1, slipNo: 2, printedAtMs: 3 } })).toBe('gone');
  });

  it('「この来場を終わらせる」の結果を 4 つに分ける', async () => {
    const fail = (code?: string) => ({ officeClose: async () => { throw { response: { data: { error: { code } } } }; } });
    expect(await officeCloseFieldWork('d', 'w', { officeClose: async () => ({}) as never })).toBe('ended');
    expect(await officeCloseFieldWork('d', 'w', fail('ALREADY_FINAL'))).toBe('ended');
    expect(await officeCloseFieldWork('d', 'w', fail('WORK_HAS_ASSOCIATIONS'))).toBe('hasSlip');
    expect(await officeCloseFieldWork('d', 'w', fail('NOT_RETURNED'))).toBe('notReturned');
    expect(await officeCloseFieldWork('d', 'w', fail())).toBe('failed');
    // 戻した札の口は open を付けない（後端が開いた戻しを確かめる）・普通の札の口だけ open=true（裁定 145〔仮番〕）
    const seen: unknown[][] = [];
    const spy = { officeClose: async (...args: unknown[]) => { seen.push(args); return {} as never; } };
    await officeCloseFieldWork('d', 'w', spy);
    await officeCloseFieldWork('d', 'w', spy, true);
    expect(seen).toEqual([['d', 'w'], ['d', 'w', true]]);
  });
});
