import { describe, expect, it } from 'vitest';
import {
  canOpenTestShift, dispatchCandidates, dispatchConfirmKey, isCautionDispatchDevice, isNewDispatchDevice, normalizeJoinCode,
  resolveDispatchDevice, shiftClock, splitTodayShifts, type ShiftForDispatch,
} from './counterShift';

type D = ShiftForDispatch['devices'][number];
const live = (devices: D[]): ShiftForDispatch => ({ mode: 'LIVE', devices });
const test = (devices: D[]): ShiftForDispatch => ({ mode: 'TEST', devices });
const saved = (deviceId: string | null, terminalId: string | null = null) => ({ deviceId, terminalId });

describe('resolveDispatchDevice — この PC の「iPad へ渡す」の送り先（BOARD #66）', () => {
  it('回が 1 つも無ければ送り先は無い（今日の受付がまだ始まっていない）', () => {
    expect(resolveDispatchDevice([], null)).toBeNull();
    expect(resolveDispatchDevice([live([])], null)).toBeNull();
  });

  it('🔴 この PC がまだ選んでいなければ、1 台しか居なくても自分では選ばない（大王 2026-10-19 草稿 v1）', () => {
    expect(resolveDispatchDevice([live([{ id: 'a' }])], null)).toBeNull();
    expect(resolveDispatchDevice([live([{ id: 'a' }])], saved(null))).toBeNull();
  });

  it('🔴 自分のテストの回に iPad が居れば、営業より先にそちらへ（テスト中に本物の iPad へ送らない）', () => {
    expect(resolveDispatchDevice([live([{ id: 'a' }]), test([{ id: 't' }])], saved('t'))).toEqual({ deviceId: 't', testMode: true, terminalId: null });
    // 営業の平板を選んだままでも、テストの回に平板が居る間は営業の平板へ送らない（選び直させる）
    expect(resolveDispatchDevice([live([{ id: 'a' }]), test([{ id: 't' }])], saved('a'))).toBeNull();
  });

  it('テストの回を開いただけで iPad がまだ入っていなければ、営業の iPad を見る', () => {
    expect(resolveDispatchDevice([live([{ id: 'a' }]), test([])], saved('a'))).toEqual({ deviceId: 'a', testMode: false, terminalId: null });
  });

  it('この PC で選んだ iPad がその回に居ればそれ（何台でも入れる・Q3）', () => {
    expect(resolveDispatchDevice([live([{ id: 'a' }, { id: 'b' }])], saved('b'))?.deviceId).toBe('b');
  });

  it('🔴 選んだ平板の行が変わっても（翌日・入り直し）、同じ登録端末ならその平板（大王 10-19「PC は送り先を覚える」）', () => {
    const r = resolveDispatchDevice([live([
      { id: 'other', registeredTerminalId: 'term-b', joinedAt: '2026-10-19T08:00:00' },
      { id: 'today-old', registeredTerminalId: 'term-a', joinedAt: '2026-10-19T08:01:00' },
      { id: 'today-new', registeredTerminalId: 'term-a', joinedAt: '2026-10-19T08:05:00' },
    ])], saved('yesterday', 'term-a'));
    expect(r).toEqual({ deviceId: 'today-new', testMode: false, terminalId: 'term-a' });
  });

  it('選んだ iPad も登録端末も今日の回に居なければ（昨日の iPad・今日だけの端末）、送り先は無い —— いちばん最近の平板へ勝手に送らない', () => {
    const r = resolveDispatchDevice([live([
      { id: 'a', lastSeenAt: '2026-09-27T08:00:00', registeredTerminalId: 'term-c' },
      { id: 'b', lastSeenAt: '2026-09-27T08:05:00', todayOnly: true },
    ])], saved('yesterday', 'term-a'));
    expect(r).toBeNull();
    // 今日だけの端末は登録端末を持たない —— 翌日は行が消えるので覚えていても当たらない
    expect(resolveDispatchDevice([live([{ id: 'b', todayOnly: true }])], saved('yesterday', null))).toBeNull();
  });
});

describe('dispatchConfirmKey / isNewDispatchDevice — 初めて送る確認は 1 台につき 1 回', () => {
  it('🔴 登録端末は端末の id で覚える（翌日に行が変わっても確認し直さない）', () => {
    expect(dispatchConfirmKey({ id: 'row-1', registeredTerminalId: 'term-a' })).toBe('term-a');
    expect(dispatchConfirmKey({ deviceId: 'row-2', terminalId: 'term-a' })).toBe('term-a');
    expect(isNewDispatchDevice(dispatchConfirmKey({ id: 'row-2', registeredTerminalId: 'term-a' }), ['term-a'])).toBe(false);
  });
  it('今日だけの端末は行の id で覚える（翌日は別の端末として確認する）', () => {
    expect(dispatchConfirmKey({ id: 'row-9', registeredTerminalId: null })).toBe('row-9');
    expect(dispatchConfirmKey({ deviceId: 'row-9' })).toBe('row-9');
    expect(isNewDispatchDevice('row-9', ['term-a'])).toBe(true);
  });
});

describe('isCautionDispatchDevice — 黄色の重い確かめ', () => {
  it('別のネットワーク・今日だけの端末は黄色、登録端末の同じネットワークは通常', () => {
    expect(isCautionDispatchDevice({ network: 'OTHER' })).toBe(true);
    expect(isCautionDispatchDevice({ network: 'SAME', todayOnly: true })).toBe(true);
    expect(isCautionDispatchDevice({ network: 'SAME', todayOnly: false })).toBe(false);
    expect(isCautionDispatchDevice({ network: 'UNKNOWN' })).toBe(false);
  });
});

describe('dispatchCandidates — 選ぶ枠に並べる平板', () => {
  it('テストの回に平板が居ればそちらだけ、居なければ営業の回', () => {
    expect(dispatchCandidates([live([{ id: 'a' }]), test([{ id: 't' }])])).toEqual({ testMode: true, devices: [{ id: 't' }] });
    expect(dispatchCandidates([live([{ id: 'a' }]), test([])])).toEqual({ testMode: false, devices: [{ id: 'a' }] });
  });
  it('回が無い・平板が居なければ null', () => {
    expect(dispatchCandidates([])).toBeNull();
    expect(dispatchCandidates([live([])])).toBeNull();
  });
});

describe('normalizeJoinCode — 今日のコードの入力', () => {
  it('数字だけを 6 桁まで拾う（空白・全角も受ける）', () => {
    expect(normalizeJoinCode('482 913')).toBe('482913');
    expect(normalizeJoinCode('４８２９１３')).toBe('482913');
    expect(normalizeJoinCode('4829134')).toBe('482913');
    expect(normalizeJoinCode('ab1')).toBe('1');
  });
});

describe('splitTodayShifts / shiftClock', () => {
  it('営業とテストを分ける。無ければ null', () => {
    const r = splitTodayShifts([{ mode: 'TEST' as const, id: 't' }, { mode: 'LIVE' as const, id: 'l' }]);
    expect(r.live?.id).toBe('l');
    expect(r.test?.id).toBe('t');
    expect(splitTodayShifts([])).toEqual({ live: null, test: null });
  });
  it('時刻は HH:mm。読めなければ空', () => {
    expect(shiftClock('2026-09-27T08:02:31.5')).toBe('08:02');
    expect(shiftClock(null)).toBe('');
    expect(shiftClock('garbage')).toBe('');
  });
});

describe('canOpenTestShift（権限監査 F5・テストの回を開くのは管理者だけ）', () => {
  it('ADMIN だけ true', () => {
    expect(canOpenTestShift('ADMIN')).toBe(true);
    expect(canOpenTestShift('OPERATOR')).toBe(false);
    expect(canOpenTestShift(null)).toBe(false);
    expect(canOpenTestShift(undefined)).toBe(false);
  });
});
