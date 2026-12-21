import { describe, expect, it } from 'vitest';
import {
  addDays, dayCheck, parseScaleQuery, purgeCover, rangeCount, rangeDays, retentionMonths, rowLook, searchPlan, timelineHours,
  takeModeKey, takeModeSuffix, toggleLadder, trustState, isTrustWarn, writeBlockedBy, widerRange, withGaps, mergeSearchPages, searchPages,
  CLOCK_SKEW_SHOWN_MS, HEAVY_KG, weighShown, foldPlain, dateButton, HEAD_RANGE_KEYS, MORE_RANGE_KEYS, RANGE_KEYS } from './scaleHistoryQuery';
import type { ScaleHistoryRow, ScaleHistoryTrust } from '../api/scaleHistory';

const row = (over: Partial<ScaleHistoryRow>): ScaleHistoryRow => ({
  id: 1, kind: 'STABLE', value: 5620, tripStartedAt: '2026-11-07T10:00:00', startedAt: '2026-11-07T10:00:05', status: 'UNUSED', ...over,
});

describe('purgeCover', () => {
  const r = (from: string | null, to: string) => ({ from, to });
  it('消した範囲に掛からなければ none', () => {
    expect(purgeCover([], '2026-10-19', '2026-10-19')).toBe('none');
    expect(purgeCover(undefined, '2026-10-19', '2026-10-19')).toBe('none');
    expect(purgeCover([r('2026-10-01', '2026-10-05')], '2026-10-06', '2026-10-07')).toBe('none');
  });
  it('1 日でも範囲の中なら all（7 日より前でも）', () => {
    expect(purgeCover([r('2026-10-19', '2026-10-19')], '2026-10-19', '2026-10-19')).toBe('all');
  });
  it('一部だけなら some', () => {
    expect(purgeCover([r('2026-10-19', '2026-10-19')], '2026-10-18', '2026-10-20')).toBe('some');
    expect(purgeCover([r('2026-10-18', '2026-10-18'), r('2026-10-20', '2026-10-20')], '2026-10-18', '2026-10-20')).toBe('some');
  });
  it('続いた 2 回の削除で全部覆えば all', () => {
    expect(purgeCover([r('2026-10-20', '2026-10-20'), r('2026-10-18', '2026-10-19')], '2026-10-18', '2026-10-20')).toBe('all');
  });
  it('始まりのない削除（保存期限）はそれより前を全部', () => {
    expect(purgeCover([r(null, '2026-01-31')], '2025-05-01', '2025-05-02')).toBe('all');
    expect(purgeCover([r(null, '2026-01-31')], '2026-01-31', '2026-02-01')).toBe('some');
  });
});

describe('parseScaleQuery', () => {
  it('6 桁は伝票・5 桁は重量・1〜4 桁はどちらにも読める', () => {
    expect(parseScaleQuery('102783').slip).toBe(102783);
    expect(parseScaleQuery('12345').exact).toBe(12345);
    const a = parseScaleQuery('1234');
    expect(a.amb).toBe(1234);
    expect(a.exact).toBeNull();
  });
  it('全角と句読点を揃える', () => {
    expect(parseScaleQuery('５，６２０').exact).toBe(5620);
    expect(parseScaleQuery('5620kg').exact).toBe(5620);
    expect(parseScaleQuery('５ｔ').min).toBe(5000);
  });
  it('t 台と範囲と時間帯', () => {
    expect(parseScaleQuery('5t')).toMatchObject({ min: 5000, max: 5999 });
    expect(parseScaleQuery('10〜11t')).toMatchObject({ min: 10000, max: 11999 });
    expect(parseScaleQuery('12t〜')).toMatchObject({ min: 12000, max: null });
    expect(parseScaleQuery('〜1t')).toMatchObject({ min: 0, max: 999 });
    expect(parseScaleQuery('5000-6000')).toMatchObject({ min: 5000, max: 6000 });
    expect(parseScaleQuery('10時').hour).toBe(10);
    expect(parseScaleQuery('25時').bad).toEqual(['25時']);
  });
  it('車番の印', () => {
    expect(parseScaleQuery('車1234').plate).toBe(1234);
    expect(parseScaleQuery('车号12').plate).toBe(12);
  });
  it('読めない語は読めないと言う', () => {
    expect(parseScaleQuery('abc').bad).toEqual(['abc']);
  });
});

describe('searchPlan', () => {
  it('読めない語だけなら何も探さない', () => {
    expect(searchPlan(parseScaleQuery('abc'), 'both', 'all', null)).toMatchObject({ plate: null, weight: null, slipNo: null });
  });
  it('「1234 5t」は車番 1234 と重量 5t。1,234 kg ちょうどを探さない', () => {
    const plan = searchPlan(parseScaleQuery('1234 5t'), 'both', 'all', null);
    expect(plan.plate).toBe(1234);
    expect(plan.weight?.exact).toBeUndefined();
    expect(plan.weight?.min).toBe(5000);
  });
  it('曖昧な数字は両方を探す', () => {
    const plan = searchPlan(parseScaleQuery('1234'), 'both', 'all', null);
    expect(plan.plate).toBe(1234);
    expect(plan.weight?.exact).toBe(1234);
  });
  it('読み方を決めれば片方だけ', () => {
    expect(searchPlan(parseScaleQuery('1234'), 'plate', 'all', null)).toMatchObject({ plate: 1234, weight: null });
    const w = searchPlan(parseScaleQuery('1234'), 'weight', 'all', null);
    expect(w.plate).toBeNull();
    expect(w.weight?.exact).toBe(1234);
  });
  it('未使用だけを見るときは伝票の節を出さない', () => {
    expect(searchPlan(parseScaleQuery('1234'), 'both', 'unused', null).plate).toBeNull();
  });
  it('番号だけなら日付を移す・語が他にあれば移さない', () => {
    expect(searchPlan(parseScaleQuery('102783'), 'both', 'all', null).slipOnly).toBe(true);
    expect(searchPlan(parseScaleQuery('102783 5t'), 'both', 'all', null).slipOnly).toBe(false);
  });
  it('時間軸の選択は打った時間より優先', () => {
    const w = searchPlan(parseScaleQuery('10時'), 'both', 'all', [13, 14]).weight;
    expect(w).toMatchObject({ hourFrom: 13, hourTo: 14 });
  });
});

describe('範囲', () => {
  const today = '2026-11-07';
  it('各範囲の日付', () => {
    expect(rangeDays('yest', today, null)).toEqual(['2026-11-06', '2026-11-06']);
    expect(rangeDays('7', today, null)).toEqual(['2026-11-01', today]);
    expect(rangeDays('30', today, null)).toEqual(['2026-10-09', today]);
    expect(rangeDays('pick', today, { from: '2026-10-01', to: '2026-10-02' })).toEqual(['2026-10-01', '2026-10-02']);
  });
  it('月をまたぐ', () => {
    expect(addDays('2026-11-01', -1)).toBe('2026-10-31');
  });
  it('0 件の出口は見つかる一番狭い範囲で今の範囲は出さない', () => {
    const counts = { '2026-10-20': 3 };
    expect(rangeCount(counts, '2026-10-01', '2026-10-31')).toBe(3);
    expect(widerRange(counts, 'today', today)).toEqual({ key: '30', count: 3 });
    expect(widerRange(counts, '30', today)).toEqual({ key: 'all', count: 3 });
    expect(widerRange({}, 'today', today)).toBeNull();
  });
});

describe('toggleLadder', () => {
  it('差し替え・もう一度で外す・他の語は残す', () => {
    expect(toggleLadder('1234', '5t')).toBe('1234 5t');
    expect(toggleLadder('1234 5t', '6t')).toBe('1234 6t');
    expect(toggleLadder('1234 5t', '5t')).toBe('1234');
    expect(toggleLadder('12t〜', '〜1t')).toBe('〜1t');
  });
});

describe('行', () => {
  it('取消の伝票は状態より優先', () => {
    expect(rowLook({ status: 'USED', slipVoid: true }).key).toBe('void');
    expect(rowLook({ status: 'UNUSED' }).warn).toBe(true);
    expect(rowLook({ status: 'PEAK' }).muted).toBe(true);
  });
  it('ここに入れるを押せない理由', () => {
    expect(writeBlockedBy(row({ kind: 'PEAK', status: 'PEAK' }))).toBe('peak');
    expect(writeBlockedBy(row({ status: 'USED' }))).toBe('used');
    expect(writeBlockedBy(row({ status: 'TAKEN_UNSAVED' }))).toBe('used');
    expect(writeBlockedBy(row({ value: 0 }))).toBe('zero');
    expect(writeBlockedBy(row({ status: 'GUESS' }))).toBeNull();
    expect(writeBlockedBy(row({ status: 'SAME_TRIP' }))).toBeNull();
  });
  it('切れていた時間を時刻の位置へ差し込む', () => {
    const a = row({ id: 2, tripStartedAt: '2026-11-07T14:00:00' });
    const b = row({ id: 1, tripStartedAt: '2026-11-07T09:00:00' });
    const gap = { from: '2026-11-07T10:00:00', to: '2026-11-07T10:30:00', minutes: 30 };
    expect(withGaps([a, b], [gap]).map((x) => x.type)).toEqual(['row', 'gap', 'row']);
    const early = { from: '2026-11-07T08:00:00', to: '2026-11-07T08:30:00', minutes: 30 };
    expect(withGaps([a], [early]).map((x) => x.type)).toEqual(['row', 'gap']);
  });
  it('時間軸は外れた記録があれば広げる', () => {
    expect(timelineHours([])).toEqual([6, 20]);
    expect(timelineHours([row({ tripStartedAt: '2026-11-07T22:10:00' }), row({ tripStartedAt: '2026-11-07T04:00:00' })])).toEqual([4, 23]);
  });
});

describe('trustState', () => {
  const base = (over: Partial<ScaleHistoryTrust>): ScaleHistoryTrust => ({
    today: '2026-11-07', pending: 0, agentKnown: true,
    days: [{ day: '2026-11-07', serverCount: 86, agentCount: 86, agentRows: 86, gaps: [] }], ...over,
  });
  it('全部そろえば一致', () => {
    expect(trustState(base({}), false)).toMatchObject({ kind: 'ok', today: 86 });
  });
  it('記録機を知らないうちは一致と言わない', () => {
    expect(trustState(base({ agentKnown: false }), false).kind).toBe('serverOnly');
  });
  it('同期が止まれば未確認（件数で安心させない）', () => {
    expect(trustState(base({ syncStale: true, lastSync: '2026-11-07T10:59:00' }), false)).toEqual({ kind: 'stale', lastSync: '2026-11-07T10:59:00' });
  });
  it('未送信は差より先に言う', () => {
    const t = base({ pending: 3, days: [{ day: '2026-11-07', serverCount: 84, agentCount: 87, agentRows: 87 }] });
    expect(trustState(t, false)).toMatchObject({ kind: 'unsent', pending: 3 });
  });
  it('差・時計', () => {
    expect(trustState(base({ days: [{ day: '2026-11-07', serverCount: 84, agentCount: 86, agentRows: 84 }] }), false)).toEqual({ kind: 'diff', agent: 86, server: 84 });
    expect(trustState(base({ skewMs: -12000 }), false)).toMatchObject({ kind: 'clock', skewSeconds: 12 });
  });
  it('時計のずれは 10 秒を超えたときだけ言う（裁定 347〔仮番〕・D 稿 HAU5）', () => {
    expect(CLOCK_SKEW_SHOWN_MS).toBe(10_000);
    expect(trustState(base({ skewMs: 3000 }), false).kind).toBe('ok');
    expect(trustState(base({ skewMs: -10_000 }), false).kind).toBe('ok');
    expect(trustState(base({ skewMs: 10_001 }), false)).toMatchObject({ kind: 'clock', skewSeconds: 10 });
    expect(trustState(base({ skewMs: -45_000 }), false)).toMatchObject({ kind: 'clock', skewSeconds: 45 });
  });
  it('空のまま 0 に戻らない: 頭の行で言う・記録そのものの警告が先', () => {
    const empty = { emptyMin: 12, liveValue: 30 };
    expect(trustState(base(empty), false)).toEqual({ kind: 'notZero', today: 86, value: 30, minutes: 12 });
    expect(trustState(base({ ...empty, agentKnown: false }), false).kind).toBe('notZero');
    expect(trustState(base({ ...empty, pending: 3 }), false).kind).toBe('unsent');
    expect(trustState(base({ emptyMin: null, liveValue: 30 }), false).kind).toBe('ok');
    expect(isTrustWarn(trustState(base(empty), false))).toBe(true);
  });
  it('読み込み中と失敗', () => {
    expect(trustState(null, false).kind).toBe('loading');
    expect(trustState(base({}), true).kind).toBe('error');
  });
  it('日ごとの突き合わせ', () => {
    expect(dayCheck({ agentRows: 3 })).toBe('unknown');
    expect(dayCheck({ agentRows: 3, agentCount: 3 })).toBe('ok');
    expect(dayCheck({ agentRows: 3, agentCount: 4 })).toBe('diff');
    expect(dayCheck({ agentRows: 3, agentCount: 4, purged: true })).toBe('purged');
  });
});

describe('retentionMonths', () => {
  it('年は 12 倍・範囲外は null', () => {
    expect(retentionMonths('3', 'year')).toBe(36);
    expect(retentionMonths('6', 'month')).toBe(6);
    expect(retentionMonths('0', 'month')).toBeNull();
    expect(retentionMonths('101', 'year')).toBeNull();
    expect(retentionMonths('x', 'year')).toBeNull();
  });
});

describe('searchPages（サーバの上限 500 を超えて読む）', () => {
  it('500 までは 1 回', () => {
    expect(searchPages(200)).toEqual([{ offset: 0, limit: 200 }]);
    expect(searchPages(500)).toEqual([{ offset: 0, limit: 500 }]);
  });
  it('500 を超えたら offset で続きを読む', () => {
    expect(searchPages(700)).toEqual([{ offset: 0, limit: 500 }, { offset: 500, limit: 200 }]);
  });
});

describe('mergeSearchPages', () => {
  const row = (id: number) => ({ id }) as never;
  it('行は順に繋ぎ、件数と日ごとの数は最初の頁のまま', () => {
    const a = { rows: [row(1)], total: 3, nearRows: [row(9)], nearTotal: 2, all: 5, byDay: [] } as never;
    const b = { rows: [row(2)], total: 3, nearRows: [row(8)], nearTotal: 2, all: 5, byDay: [] } as never;
    const m = mergeSearchPages([a, b]);
    expect(m.rows.map((r) => r.id)).toEqual([1, 2]);
    expect((m.nearRows ?? []).map((r) => r.id)).toEqual([9, 8]);
    expect(m.total).toBe(3);
  });
  it('1 頁ならそのまま', () => {
    const a = { rows: [row(1)], total: 1 } as never;
    expect(mergeSearchPages([a])).toBe(a);
  });
});

describe('確かさの頭の 1 行（A 指摘）', () => {
  const base = (over: object) => ({
    today: '2026-11-07', recordStart: '2026-11-01', syncStale: false, pending: 0, agentKnown: true, connected: true,
    days: [{ day: '2026-11-07', serverCount: 3, agentCount: 1, agentRows: 1, gaps: [] }], ...over,
  }) as never;
  it('同期が止まっていれば未送信の数より先にそれを言う', () => {
    expect(trustState(base({ syncStale: true, pending: 3 }), false).kind).toBe('stale');
  });
  it('切替の日: サーバーが記録した行は比べない', () => {
    expect(trustState(base({}), false).kind).toBe('ok');
  });
  it('消した日は回数が残っていても違うと言わない', () => {
    const t = base({ days: [{ day: '2026-11-07', serverCount: 0, agentCount: 5, agentRows: 0, purged: true, gaps: [] }] });
    expect(trustState(t, false).kind).toBe('ok');
  });
  it('「切れ目なし」は今も繋がっているときだけ', () => {
    expect(trustState(base({}), false)).toMatchObject({ linkedNow: true });
    expect(trustState(base({ connected: false }), false)).toMatchObject({ linkedNow: false });
  });
});

describe('takeModeKey（C2b）', () => {
  it('直前・揺れだけ字を持つ。安定・空・未知は何も出さない', () => {
    expect(takeModeKey('JUST_LEFT')).toBe('scaleHistory.take.justLeft');
    expect(takeModeKey('UNSTABLE')).toBe('scaleHistory.take.unstable');
    expect(takeModeKey(null)).toBeNull();
    expect(takeModeKey(undefined)).toBeNull();
    expect(takeModeKey('STABLE' as never)).toBeNull();
  });
  it('takeModeSuffix: 札の後ろに「 · 一言」を足す。安定・空は何も足さない', () => {
    const t = (k: string) => `<${k}>`;
    expect(takeModeSuffix('UNSTABLE', t)).toBe(' · <scaleHistory.take.unstable>');
    expect(takeModeSuffix('JUST_LEFT', t)).toBe(' · <scaleHistory.take.justLeft>');
    expect(takeModeSuffix(null, t)).toBe('');
    expect(takeModeSuffix(undefined, t)).toBe('');
  });
});

describe('weighShown（按时间で畳まずに出す読数・裁定 347〔仮番〕）', () => {
  it('停稳の 700kg 以上だけ出す・同じ回の別の値は畳む', () => {
    expect(HEAVY_KG).toBe(700);
    expect(weighShown(row({ value: 700 }))).toBe(true);
    expect(weighShown(row({ value: 699.9 }))).toBe(false);
    expect(weighShown(row({ value: 70 }))).toBe(false);
    expect(weighShown(row({ value: 5620, status: 'SAME_TRIP' }))).toBe(false);
    expect(weighShown(row({ kind: 'PEAK', value: 5620, status: 'PEAK' }))).toBe(false);
  });
  it('硬约束 b: 伝票が採った読数は軽くても・揺れ中でも出す', () => {
    expect(weighShown(row({ value: 80, slipId: 9, slipNo: 104693, status: 'USED' }))).toBe(true);
    expect(weighShown(row({ value: 80, slipNo: 104693 }))).toBe(true);
    expect(weighShown(row({ kind: 'PEAK', value: 1040, status: 'PEAK', takeMode: 'UNSTABLE' }))).toBe(true);
    expect(weighShown(row({ value: 300, takeMode: 'JUST_LEFT' }))).toBe(true);
    for (const st of ['USED', 'EDITED', 'TAKEN_UNSAVED', 'GUESS'] as const) expect(weighShown(row({ value: 50, status: st }))).toBe(true);
  });
  it('硬约束 d: 車牌が挂かった読数は同じ回の別の値でも出す。待読・進場なし・板なしは挂かっていない', () => {
    expect(weighShown(row({ status: 'SAME_TRIP', cam: { state: 'SOLID', plateNo: '8888', source: 'F8' } }))).toBe(true);
    expect(weighShown(row({ status: 'SAME_TRIP', cam: { state: 'WEAK', region: '湘南', source: 'F8' } }))).toBe(true);
    expect(weighShown(row({ status: 'SAME_TRIP', cam: { state: 'AMBIGUOUS' } }))).toBe(true);
    expect(weighShown(row({ status: 'SAME_TRIP', cam: { state: 'UNREAD' } }))).toBe(false);
    expect(weighShown(row({ status: 'SAME_TRIP', cam: { state: 'NONE' } }))).toBe(false);
    expect(weighShown(row({ status: 'SAME_TRIP', cam: { state: 'UNPLATED' } }))).toBe(false);
  });
});

describe('foldPlain（按时间の一覧を畳む・画面だけ）', () => {
  const gap = { from: '2026-11-07T12:00:00', to: '2026-11-07T12:40:00', minutes: 40 };
  const items = withGaps([
    row({ id: 5, value: 8200, tripStartedAt: '2026-11-07T14:00:00' }),
    row({ id: 4, value: 60, tripStartedAt: '2026-11-07T13:59:00' }),
    row({ id: 3, value: 80, slipNo: 104693, status: 'USED', tripStartedAt: '2026-11-07T13:00:00' }),
    row({ id: 2, value: 5100, status: 'SAME_TRIP', tripStartedAt: '2026-11-07T11:00:00' }),
    row({ id: 1, kind: 'PEAK', value: 9000, status: 'PEAK', tripStartedAt: '2026-11-07T10:00:00' }),
  ], [gap]);

  it('畳む: 停稳の真称重・伝票が採った読数・切れていた時間だけ残す。数は畳んだ／隠した読数', () => {
    const f = foldPlain(items, false);
    expect(f.items.map((x) => (x.type === 'gap' ? 'gap' : x.row.id))).toEqual([5, 3, 'gap']);
    expect(f.shown).toBe(2);
    expect(f.hidden).toBe(3);
    expect(f.dim.size).toBe(0);
  });

  it('「显示」: 全部出し、隠れていた読数だけ薄くする。数は変わらない', () => {
    const f = foldPlain(items, true);
    expect(f.items.map((x) => (x.type === 'gap' ? 'gap' : x.row.id))).toEqual([5, 4, 3, 'gap', 2, 1]);
    expect([...f.dim].sort()).toEqual([1, 2, 4]);
    expect({ shown: f.shown, hidden: f.hidden }).toEqual({ shown: 2, hidden: 3 });
  });

  it('空・切れ目だけでも落ちない', () => {
    expect(foldPlain([], false)).toEqual({ items: [], dim: new Set(), shown: 0, hidden: 0 });
    expect(foldPlain(withGaps([], [gap]), false).items).toHaveLength(1);
  });
});

describe('dateButton（頭の「日期 ▾」・裁定 347〔仮番〕）', () => {
  it('今天・昨天は頭の釦。日期 ▾ は消灯のまま', () => {
    expect(HEAD_RANGE_KEYS).toEqual(['today', 'yest']);
    expect(dateButton('today', null, null)).toEqual({ kind: 'idle' });
    expect(dateButton('yest', null, null)).toEqual({ kind: 'idle' });
  });
  it('7 天・30 天・全部は ▾ の中。選んだらその名前で灯す（範囲は 1 つも削らない）', () => {
    expect([...HEAD_RANGE_KEYS, ...MORE_RANGE_KEYS].sort()).toEqual([...RANGE_KEYS].sort());
    expect(dateButton('7', null, null)).toEqual({ kind: 'range', key: '7' });
    expect(dateButton('30', null, null)).toEqual({ kind: 'range', key: '30' });
    expect(dateButton('all', null, null)).toEqual({ kind: 'range', key: 'all' });
  });
  it('日を選んだ・伝票番号で日へ飛んだ', () => {
    expect(dateButton('pick', { from: '2026-12-01', to: '2026-12-03' }, null)).toEqual({ kind: 'pick', from: '2026-12-01', to: '2026-12-03' });
    expect(dateButton('pick', null, null)).toEqual({ kind: 'idle' });
    expect(dateButton('today', null, '2026-11-30')).toEqual({ kind: 'jump', day: '2026-11-30' });
  });
});
