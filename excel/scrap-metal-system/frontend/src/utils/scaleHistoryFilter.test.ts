import { describe, expect, it } from 'vitest';
import {
  allChipIsPlain, applyQuickChip, carList, clearMore, moreBadge, onlyStatus, onlyStatusOn, QUICK_CHIPS, quickChipCounts, quickChipOn, TOP_STATUSES, customerOptions, cycleWeightSort, DEFAULT_CAR_SORT, DEFAULT_TIME_SORT, effectiveCond, emptyCond, eventHowText, eventList, eventsOf,
  hasCond, kindIdle, listMode, moreCount, nextSort, normalizeTrucks, parseSaved, parseTon, plateVisits, recentItems, reverseSort, serializeSaved,
  sortCars, sortEvents, statusCounts, summarize, toggleCust, toggleStatus, tonText, tripCopyText, weightIdle,
} from './scaleHistoryFilter';
import type { Cond, QuickChip, ViewKind } from './scaleHistoryFilter';
import type { ScaleHistoryRow, ScaleHistorySlipLine, ScaleHistoryTruckDay, ScaleHistoryTruckTrip } from '../api/scaleHistory';

const row = (over: Partial<ScaleHistoryRow>): ScaleHistoryRow => ({
  id: 1, kind: 'STABLE', value: 5620, tripStartedAt: '2026-11-10T10:00:00', startedAt: '2026-11-10T10:00:05', status: 'UNUSED', ...over,
});
const trip = (over: Partial<ScaleHistoryTruckTrip>): ScaleHistoryTruckTrip => ({
  plate: '1234', slipNos: [90001], slipIds: [501], direction: 'IN', tripNo: 1, tripsOfPlate: 1,
  inAt: '2026-11-10T09:00:00', gross: 12000, grossHow: 'SCALE', outAt: '2026-11-10T09:20:00', tare: 4000, tareHow: 'SCALE', net: 8000,
  customerId: 7, customerName: 'テスト商店', ...over,
});
const day = (trips: ScaleHistoryTruckTrip[], unslipped: ScaleHistoryRow[] = [], d = '2026-11-10'): ScaleHistoryTruckDay => ({ day: d, trips, unslipped });
const cond = (over: Partial<Cond>): Cond => ({ ...emptyCond(), ...over });

/** 5 種類の状態が 1 つずつ入った一日 */
const fixture = () => normalizeTrucks([day([
  trip({ slipIds: [1], slipNos: [90001], plate: '1111' }),
  trip({ slipIds: [2], slipNos: [90002], plate: '2222', mismatch: true, grossHow: 'EDITED', gross: 12500, grossReading: 12000, net: 8500, customerId: 8, customerName: '別の客', inAt: '2026-11-10T10:00:00', outAt: '2026-11-10T10:20:00' }),
  trip({ slipIds: [3], slipNos: [90003], plate: '3333', lightTare: true, usualTare: 4300, tare: 4100, net: 7900, inAt: '2026-11-10T11:00:00', outAt: '2026-11-10T11:20:00' }),
  trip({ slipIds: [4], slipNos: [90004], plate: '4444', outAt: null, tare: null, tareHow: null, net: null, gross: 3000, inAt: '2026-11-10T12:00:00' }),
  trip({ slipIds: [5], slipNos: [90005], plate: null, direction: 'OUT', gross: 20000, tare: 9000, net: 11000, inAt: '2026-11-10T13:30:00', outAt: '2026-11-10T13:00:00', customerId: null, customerName: null }),
], [row({ id: 77, value: 6100, tripStartedAt: '2026-11-10T14:00:00' })])]);

describe('normalizeTrucks', () => {
  it('入荷は総重量が先、出荷は空車が先に乗る', () => {
    const { trips } = fixture();
    expect(trips[0].a.role).toBe('gross');
    expect(trips[0].b.role).toBe('tare');
    expect(trips[4].out).toBe(true);
    expect(trips[4].a).toMatchObject({ role: 'tare', kg: 9000, at: '2026-11-10T13:00:00' });
    expect(trips[4].b).toMatchObject({ role: 'gross', kg: 20000, at: '2026-11-10T13:30:00' });
    expect(trips[4].at).toBe('2026-11-10T13:00:00');
  });

  it('状態は 合わない > 空車が軽い > 空車待ち > 一致 の順で 1 つに決める', () => {
    const { trips, rows } = fixture();
    expect(trips.map((t) => t.status)).toEqual(['ok', 'diff', 'light', 'wait', 'ok']);
    expect(rows.map((r) => r.id)).toEqual([77]);
    const both = normalizeTrucks([day([trip({ mismatch: true, tareHow: 'EDITED', tareReading: 4200, lightTare: true, usualTare: 4300 })])]).trips[0];
    expect(both.status).toBe('diff');
    expect(both.diff).toEqual({ role: 'tare', slip: 4000, scale: 4200 });
  });

  it('合わないの中身は直した格と秤の値。空車が軽いは差を持つ', () => {
    const { trips } = fixture();
    expect(trips[1].diff).toEqual({ role: 'gross', slip: 12500, scale: 12000 });
    expect(trips[2].lightBy).toBe(200);
    expect(trips[0].lightBy).toBeNull();
  });

  it('車番 0・空は plate なし。伝票 id が無くても鍵は重ならない', () => {
    const { trips } = normalizeTrucks([day([trip({ plate: '', slipIds: [] }), trip({ plate: null, slipIds: undefined })])]);
    expect(trips.map((t) => t.plate)).toEqual([null, null]);
    expect(new Set(trips.map((t) => t.key)).size).toBe(2);
  });

  it('欠けた応答でも落ちない', () => {
    expect(normalizeTrucks(undefined)).toEqual({ trips: [], rows: [] });
    const { trips } = normalizeTrucks([{ day: '2026-11-10', trips: [{}] }]);
    expect(trips[0]).toMatchObject({ plate: null, tripNo: 1, status: 'ok', gross: null, net: null, customerKey: null });
  });
});

describe('条件', () => {
  it('状態は決まった順で持つ。もう一度押すと外れる', () => {
    let c = toggleStatus(emptyCond(), 'wait');
    c = toggleStatus(c, 'diff');
    expect(c.st).toEqual(['diff', 'wait']);
    expect(toggleStatus(c, 'diff').st).toEqual(['wait']);
  });

  it('「絞り込み N」は状態を数えない。「この中を解除」は状態を残す', () => {
    const c = cond({ st: ['diff'], cust: ['c7', 'c8'], wlo: 5000, rd: 'out', kind: 'tare' });
    expect(moreCount(c)).toBe(5);
    expect(hasCond(c)).toBe(true);
    expect(clearMore(c)).toEqual(cond({ st: ['diff'] }));
    expect(hasCond(emptyCond())).toBe(false);
    expect(toggleCust(toggleCust(emptyCond(), 'c7'), 'c7').cust).toEqual([]);
  });

  it('効かない条件: 正味の重さは時刻順で、どの読みは車ごとで効かない', () => {
    const w = cond({ wb: 'net', wlo: 5000 });
    expect(weightIdle(w, 'time')).toBe(true);
    expect(weightIdle(w, 'car')).toBe(false);
    expect(weightIdle(cond({ wb: 'gross', wlo: 5000 }), 'time')).toBe(false);
    const k = cond({ kind: 'tare' });
    expect(kindIdle(k, 'car')).toBe(true);
    expect(kindIdle(k, 'time')).toBe(false);
    expect(effectiveCond(w, 'time')).toBe(false);
    expect(effectiveCond(k, 'car')).toBe(false);
    expect(effectiveCond(k, 'time')).toBe(true);
  });

  it('t の入力を kg へ。全角・小数・末尾の t を受ける', () => {
    expect(parseTon('5')).toBe(5000);
    expect(parseTon(' ５.５ ')).toBe(5500);
    expect(parseTon('10t')).toBe(10000);
    expect(parseTon('')).toBeNull();
    expect(parseTon('-1')).toBeNull();
    expect(parseTon('abc')).toBeNull();
    expect(tonText(5500)).toBe('5.5');
    expect(tonText(null)).toBe('');
  });
});

describe('車ごとの一覧', () => {
  it('条件なしは全部の車。伝票の無い読みは行に出さず件数だけ', () => {
    const { trips, rows } = fixture();
    const l = carList(trips, rows, emptyCond());
    expect(l.items.map((i) => i.key)).toEqual(['t:2026-11-10:1', 't:2026-11-10:2', 't:2026-11-10:3', 't:2026-11-10:4', 't:2026-11-10:5']);
    expect(l.loose).toBe(1);
  });

  it('未開単を選ぶと伝票の無い読みが行になる。他の状態だけなら出ない', () => {
    const { trips, rows } = fixture();
    expect(carList(trips, rows, cond({ st: ['noslip'] })).items.map((i) => i.key)).toEqual(['r:77']);
    const d = carList(trips, rows, cond({ st: ['diff', 'noslip'] }));
    expect(d.items.map((i) => i.key)).toEqual(['t:2026-11-10:2', 'r:77']);
    expect(d.loose).toBe(0);
    expect(carList(trips, rows, cond({ st: ['diff'] })).items.map((i) => i.key)).toEqual(['t:2026-11-10:2']);
  });

  it('重さは両端を含む。物差しは総重量か正味', () => {
    const { trips, rows } = fixture();
    expect(carList(trips, rows, cond({ wlo: 12000, whi: 12500 })).items.map((i) => i.key)).toEqual(['t:2026-11-10:1', 't:2026-11-10:2', 't:2026-11-10:3']);
    expect(carList(trips, rows, cond({ wb: 'net', wlo: 8500 })).items.map((i) => i.key)).toEqual(['t:2026-11-10:2', 't:2026-11-10:5']);
    // 正味の無い車（空車待ち）と伝票の無い読みは正味の条件で外れる
    expect(carList(trips, rows, cond({ wb: 'net', whi: 99999 })).loose).toBe(0);
    expect(carList(trips, rows, cond({ wb: 'net', whi: 99999 })).items.some((i) => i.key === 't:2026-11-10:4')).toBe(false);
  });

  it('客・向きを掛けると伝票の無い読みは外れる', () => {
    const { trips, rows } = fixture();
    expect(carList(trips, rows, cond({ cust: ['c8'] }))).toEqual({ items: [expect.objectContaining({ key: 't:2026-11-10:2' })], loose: 0 });
    expect(carList(trips, rows, cond({ rd: 'out' })).items.map((i) => i.key)).toEqual(['t:2026-11-10:5']);
    expect(carList(trips, rows, cond({ rd: 'in', st: ['noslip'] })).items).toEqual([]);
  });

  it('「どの読み」は車ごとでは効かない（黙って 0 件にしない）', () => {
    const { trips, rows } = fixture();
    expect(carList(trips, rows, cond({ kind: 'tare' })).items).toHaveLength(5);
  });
});

describe('時刻順（条件つき）', () => {
  it('車の 1 回 = 乗った回数ぶんの行。値の無い側は行にしない', () => {
    const { trips, rows } = fixture();
    const ev = eventsOf(trips, rows);
    expect(ev).toHaveLength(2 + 2 + 2 + 1 + 2 + 1);
    expect(ev.filter((e) => e.trip?.plate === '4444').map((e) => e.role)).toEqual(['gross']);
    expect(ev.find((e) => e.key === 'r:77')).toMatchObject({ status: 'noslip', role: null, kg: 6100 });
  });

  it('どの読み・重さは 1 行ずつに掛かる。正味の重さは効かない', () => {
    const { trips, rows } = fixture();
    const ev = eventsOf(trips, rows);
    expect(eventList(ev, cond({ kind: 'tare' })).map((e) => e.kg)).toEqual([4000, 4000, 4100, 9000]);
    expect(eventList(ev, cond({ wlo: 9000, whi: 12000 })).map((e) => e.kg)).toEqual([12000, 12000, 9000]);
    expect(eventList(ev, cond({ wb: 'net', wlo: 999999 }))).toHaveLength(ev.length);
    expect(eventList(ev, cond({ st: ['noslip'] })).map((e) => e.key)).toEqual(['r:77']);
  });
});

describe('5 つの釦の数', () => {
  it('状態以外の条件を掛けた後で数える（選んだ状態では減らない）', () => {
    const { trips, rows } = fixture();
    expect(statusCounts(trips, rows, emptyCond(), 'car')).toEqual({ diff: 1, noslip: 1, light: 1, wait: 1, ok: 2 });
    expect(statusCounts(trips, rows, cond({ st: ['diff'] }), 'car')).toEqual({ diff: 1, noslip: 1, light: 1, wait: 1, ok: 2 });
    expect(statusCounts(trips, rows, cond({ rd: 'out' }), 'car')).toEqual({ diff: 0, noslip: 0, light: 0, wait: 0, ok: 1 });
    expect(statusCounts(trips, rows, emptyCond(), 'time')).toEqual({ diff: 2, noslip: 1, light: 2, wait: 1, ok: 4 });
  });
});

describe('筛选条の 3 つの釦・頂上の数（裁定 347〔仮番〕）', () => {
  /** カメラの車番が違う趟が 2 つ（入荷・出荷）・合わない 1 つ・伝票の無い読み 2 つ */
  const cam = () => normalizeTrucks([day([
    trip({ slipIds: [1], slipNos: [90001], plate: '1111', plateDiff: true }),
    trip({ slipIds: [2], slipNos: [90002], plate: '2222', mismatch: true, grossHow: 'EDITED', gross: 12500, grossReading: 12000, net: 8500, inAt: '2026-11-10T10:00:00', outAt: '2026-11-10T10:20:00' }),
    trip({ slipIds: [3], slipNos: [90003], plate: '3333', lightTare: true, usualTare: 4300, tare: 4100, net: 7900, inAt: '2026-11-10T11:00:00', outAt: '2026-11-10T11:20:00' }),
    trip({ slipIds: [5], slipNos: [90005], plate: null, direction: 'OUT', gross: 20000, tare: 9000, net: 11000, inAt: '2026-11-10T13:30:00', outAt: '2026-11-10T13:00:00', customerId: 8, customerName: '別の客', plateDiff: true }),
  ], [row({ id: 77, value: 6100, tripStartedAt: '2026-11-10T14:00:00' }), row({ id: 78, value: 15000, tripStartedAt: '2026-11-10T15:00:00' })])]);
  /** 釦 k だけが点いた状態（いま何が点いていても、押し直しで外れないように一度全部へ戻してから押す） */
  const pick = (c: Cond, k: QuickChip): Cond => applyQuickChip(applyQuickChip(c, 'all'), k);

  it('点いている釦: 状態・カメラが釦 1 つで言えないときはどれも点けない', () => {
    expect(quickChipOn(emptyCond())).toBe('all');
    expect(quickChipOn(cond({ cust: ['c7'], rd: 'out', wlo: 5000 }))).toBe('all');
    expect(quickChipOn(cond({ st: ['noslip'] }))).toBe('noslip');
    expect(quickChipOn(cond({ cam: 'diff' }))).toBe('camdiff');
    expect(quickChipOn(cond({ st: ['diff'] }))).toBeNull();
    expect(quickChipOn(cond({ st: ['noslip', 'wait'] }))).toBeNull();
    expect(quickChipOn(cond({ st: ['noslip'], cam: 'diff' }))).toBeNull();
  });

  it('釦を押す: 点いている釦をもう一度で全部へ。客・重さ・向き・どの読みは残す', () => {
    const more = cond({ cust: ['c7'], wlo: 5000, rd: 'in', kind: 'tare' });
    const n = applyQuickChip(more, 'noslip');
    expect(n).toEqual({ ...more, st: ['noslip'], cam: 'all' });
    expect(applyQuickChip(n, 'noslip')).toEqual(more);
    expect(applyQuickChip(n, 'camdiff')).toEqual({ ...more, st: [], cam: 'diff' });
    expect(applyQuickChip(cond({ st: ['diff', 'wait'], cam: 'diff' }), 'all')).toEqual(emptyCond());
  });

  it('頂上の数: その状態だけ。もう一度で全部。カメラの絞りは外す', () => {
    expect(TOP_STATUSES).toEqual(['diff', 'light']);
    const d = onlyStatus(cond({ cam: 'diff', rd: 'out' }), 'diff');
    expect(d).toEqual(cond({ st: ['diff'], rd: 'out' }));
    expect(onlyStatusOn(d, 'diff')).toBe(true);
    expect(onlyStatusOn(d, 'light')).toBe(false);
    expect(onlyStatus(d, 'diff')).toEqual(cond({ rd: 'out' }));
    expect(onlyStatus(d, 'light').st).toEqual(['light']);
    expect(onlyStatusOn(cond({ st: ['diff', 'light'] }), 'diff')).toBe(false);
  });

  it('「更多」の数は釦・頂上の数で見えている物を数えない', () => {
    expect(moreBadge(emptyCond())).toBe(0);
    expect(moreBadge(cond({ st: ['noslip'] }))).toBe(0);
    expect(moreBadge(cond({ cam: 'diff', rd: 'out' }))).toBe(1);
    expect(moreBadge(cond({ st: ['diff'] }))).toBe(0);
    expect(moreBadge(cond({ st: ['light'], cust: ['c7'] }))).toBe(1);
    expect(moreBadge(cond({ st: ['wait'] }))).toBe(1);
    expect(moreBadge(cond({ st: ['diff', 'wait'], cam: 'diff', cust: ['c7'], wlo: 5000 }))).toBe(5);
  });

  it('釦の数＝押したら一覧に出る行数（車ごと・時刻順・他の条件つき・どの釦が点いていても）', () => {
    const { trips, rows } = cam();
    const ev = eventsOf(trips, rows);
    const extras = [emptyCond(), cond({ rd: 'out' }), cond({ wlo: 10000 }), cond({ cust: ['c8'] }), cond({ st: ['diff'] }), cond({ cam: 'diff' }),
      cond({ wb: 'net', wlo: 8000 }), cond({ kind: 'tare' })];
    let checked = 0;
    for (const view of ['car', 'time'] as ViewKind[]) {
      for (const extra of extras) {
        const counts = quickChipCounts(trips, rows, extra, view);
        for (const k of QUICK_CHIPS) {
          const c = pick(extra, k);
          const shown = view === 'car' ? carList(trips, rows, c).items.length : eventList(ev, c).length;
          expect({ view, extra, k, n: counts[k] }).toEqual({ view, extra, k, n: shown });
          checked += 1;
        }
      }
    }
    expect(checked).toBe(2 * extras.length * QUICK_CHIPS.length);
    // 中身も確かめる（数が全部 0 で揃っているだけ、を防ぐ）
    expect(quickChipCounts(trips, rows, emptyCond(), 'car')).toEqual({ all: 4, noslip: 2, camdiff: 2 });
    expect(quickChipCounts(trips, rows, emptyCond(), 'time')).toEqual({ all: 10, noslip: 2, camdiff: 4 });
    expect(quickChipCounts(trips, rows, cond({ rd: 'out' }), 'car')).toEqual({ all: 1, noslip: 0, camdiff: 1 });
  });

  it('車ごとの「全部」に車にまとまらない読みは入らない（下の一言の件数のほう）', () => {
    const { trips, rows } = cam();
    expect(carList(trips, rows, emptyCond()).loose).toBe(2);
    expect(quickChipCounts(trips, rows, emptyCond(), 'car').all).toBe(trips.length);
  });

  it('時刻順で他に条件が無いと「全部」は読数そのままの一覧（数は画面が畳んだ後で数える）', () => {
    const sorts = [DEFAULT_TIME_SORT, { k: 'w', d: -1 } as const];
    const conds = [emptyCond(), cond({ st: ['diff'] }), cond({ cam: 'diff' }), cond({ rd: 'out' }), cond({ cust: ['c7'] }), cond({ kind: 'gross' })];
    for (const view of ['car', 'time'] as ViewKind[]) {
      for (const sort of sorts) {
        for (const c of conds) {
          const plain = listMode({ searching: false, view, cond: applyQuickChip(c, 'all'), sort }) === 'plain';
          expect({ view, sort, c, plain: allChipIsPlain(view, c, sort) }).toEqual({ view, sort, c, plain });
        }
      }
    }
    expect(allChipIsPlain('time', cond({ st: ['diff'], cam: 'diff' }), DEFAULT_TIME_SORT)).toBe(true);
    expect(allChipIsPlain('time', cond({ rd: 'out' }), DEFAULT_TIME_SORT)).toBe(false);
    expect(allChipIsPlain('car', emptyCond(), DEFAULT_TIME_SORT)).toBe(false);
  });
});

describe('並べ替え', () => {
  it('時刻・重さは最初の一押しで大きい方が上、車番は小さい方が上。もう一度で逆', () => {
    expect(nextSort(DEFAULT_CAR_SORT, 'net')).toEqual({ k: 'net', d: -1 });
    expect(nextSort({ k: 'net', d: -1 }, 'net')).toEqual({ k: 'net', d: 1 });
    expect(nextSort(DEFAULT_CAR_SORT, 'plate')).toEqual({ k: 'plate', d: 1 });
    expect(reverseSort(DEFAULT_TIME_SORT)).toEqual({ k: 'tm', d: 1 });
  });

  it('重さの快捷键は 降ろした → 総重量 → 空車 と回る', () => {
    expect(cycleWeightSort(DEFAULT_CAR_SORT)).toEqual({ k: 'net', d: -1 });
    expect(cycleWeightSort({ k: 'net', d: 1 })).toEqual({ k: 'gross', d: -1 });
    expect(cycleWeightSort({ k: 'gross', d: -1 })).toEqual({ k: 'tare', d: -1 });
    expect(cycleWeightSort({ k: 'tare', d: -1 })).toEqual({ k: 'net', d: -1 });
  });

  it('空は向きに関わらず末尾', () => {
    const { trips, rows } = fixture();
    const items = carList(trips, rows, emptyCond()).items;
    const nets = (d: 1 | -1) => sortCars(items, { k: 'net', d }).map((i) => (i.type === 'trip' ? i.trip.net : null));
    expect(nets(-1)).toEqual([11000, 8500, 8000, 7900, null]);
    expect(nets(1)).toEqual([7900, 8000, 8500, 11000, null]);
    const plates = sortCars(items, { k: 'plate', d: 1 }).map((i) => (i.type === 'trip' ? i.trip.plate : null));
    expect(plates).toEqual(['1111', '2222', '3333', '4444', null]);
  });

  it('既定は来た時刻の新しい順。同じ値は新しい方が上', () => {
    const { trips, rows } = fixture();
    const items = carList(trips, rows, cond({ st: ['diff', 'noslip', 'light', 'wait', 'ok'] })).items;
    expect(sortCars(items, DEFAULT_CAR_SORT).map((i) => i.key)).toEqual(['r:77', 't:2026-11-10:5', 't:2026-11-10:4', 't:2026-11-10:3', 't:2026-11-10:2', 't:2026-11-10:1']);
    // 総重量 12,000 が 2 台: 新しい 3333 が先
    const g = sortCars(items, { k: 'gross', d: -1 }).filter((i) => i.type === 'trip' && i.trip.gross === 12000).map((i) => i.key);
    expect(g).toEqual(['t:2026-11-10:3', 't:2026-11-10:1']);
    expect(sortCars(items, { k: 'use', d: 1 }).map((i) => (i.type === 'trip' ? i.trip.status : 'noslip'))).toEqual(['diff', 'light', 'noslip', 'wait', 'ok', 'ok']);
  });

  it('時刻順の行も同じ規則', () => {
    const { trips, rows } = fixture();
    const ev = eventsOf(trips, rows);
    expect(sortEvents(ev, DEFAULT_TIME_SORT)[0].key).toBe('r:77');
    expect(sortEvents(ev, { k: 'w', d: -1 }).map((e) => e.kg).slice(0, 3)).toEqual([20000, 12500, 12000]);
    const last = sortEvents(ev, { k: 'slip', d: 1 }).at(-1);
    expect(last?.key).toBe('r:77');
  });
});

describe('どの一覧を出すか', () => {
  const base = { searching: false, view: 'car' as const, cond: emptyCond(), sort: DEFAULT_TIME_SORT };
  it('検索中は今までの検索の一覧。条件なしの時刻順は今までの一覧', () => {
    expect(listMode({ ...base, searching: true })).toBe('search');
    expect(listMode(base)).toBe('car');
    expect(listMode({ ...base, view: 'time' })).toBe('plain');
    expect(listMode({ ...base, view: 'time', cond: cond({ st: ['diff'] }) })).toBe('events');
    expect(listMode({ ...base, view: 'time', sort: { k: 'w', d: -1 } })).toBe('events');
  });
});

describe('客の候補・小結・最近', () => {
  it('客は回数の多い順。空白・全角半角を無視して探す', () => {
    const { trips } = normalizeTrucks([day([
      trip({ slipIds: [1] }), trip({ slipIds: [2] }), trip({ slipIds: [3], customerId: 8, customerName: 'ＡＢＣ 金属' }), trip({ slipIds: [4], customerId: null }),
    ])]);
    expect(customerOptions(trips, '')).toEqual([{ key: 'c7', name: 'テスト商店', trips: 2 }, { key: 'c8', name: 'ＡＢＣ 金属', trips: 1 }]);
    expect(customerOptions(trips, 'abc金').map((o) => o.key)).toEqual(['c8']);
  });

  it('小結: 計量の回数・台数・入荷と出荷の合計を分ける', () => {
    const { trips, rows } = fixture();
    expect(summarize(trips, rows)).toEqual({ weighs: 10, cars: 5, inKg: 8000 + 8500 + 7900, outKg: 11000, diff: 1, light: 1, wait: 1, noslip: 1 });
  });

  it('最近 30 分: どちらかの計量が入っていれば載る', () => {
    const { trips, rows } = fixture();
    expect(recentItems(trips, rows, '2026-11-10T14:10:00').map((i) => i.key)).toEqual(['r:77']);
    // ちょうど 30 分前は入る
    expect(recentItems(trips, rows, '2026-11-10T14:00:00').map((i) => i.key)).toEqual(['r:77', 't:2026-11-10:5']);
    expect(recentItems(trips, rows, '2026-11-10T18:00:00')).toEqual([]);
  });
});

describe('写し', () => {
  it('日本語の一段。客の名前は入れない', () => {
    const { trips } = fixture();
    expect(tripCopyText(trips[0])).toBe('11/10(火) 大秤の記録\n車番 1111 伝票 90001\n入 09:00 総重量 12,000 kg\n出 09:20 空車 4,000 kg\n降ろした 8,000 kg\n※秤の自動読み取り');
    expect(tripCopyText(trips[0])).not.toContain('テスト商店');
  });

  it('出荷は空車が先・「積んだ」。空車待ちは — と --:--。複数回・拆単', () => {
    const { trips } = fixture();
    expect(tripCopyText(trips[4])).toBe('11/10(火) 大秤の記録\n車番 — 伝票 90005\n入 13:00 空車 9,000 kg\n出 13:30 積んだ後 20,000 kg\n積んだ 11,000 kg\n※秤の自動読み取り');
    expect(tripCopyText(trips[3])).toContain('出 --:-- 空車 —');
    expect(tripCopyText(trips[3])).not.toContain('降ろした');
    const two = normalizeTrucks([day([trip({ tripNo: 2, tripsOfPlate: 2, slipNos: [90001, 90002] })])]).trips[0];
    expect(tripCopyText(two)).toContain('車番 1234（第2回） 伝票 90001・90002');
  });
});

describe('保存', () => {
  it('往復で同じ。条件か並び順が残っていれば「前回の続き」', () => {
    const saved = { view: 'time' as const, cond: cond({ st: ['diff'], cust: ['c7'], wb: 'net', wlo: 5000, rd: 'out', kind: 'tare' }), sc: { k: 'net' as const, d: -1 as const }, stt: DEFAULT_TIME_SORT };
    expect(parseSaved(serializeSaved(saved))).toEqual({ saved, restored: true });
    expect(parseSaved(serializeSaved({ ...saved, cond: emptyCond(), sc: DEFAULT_CAR_SORT })).restored).toBe(false);
    expect(parseSaved(serializeSaved({ ...saved, cond: emptyCond() })).restored).toBe(true);
  });

  it('壊れた値・知らない値は既定へ。客は id の鍵だけ通す', () => {
    expect(parseSaved(null)).toEqual({ saved: { view: 'car', cond: emptyCond(), sc: DEFAULT_CAR_SORT, stt: DEFAULT_TIME_SORT }, restored: false });
    expect(parseSaved('{oops').restored).toBe(false);
    expect(parseSaved('null').saved.view).toBe('car');
    const p = parseSaved(JSON.stringify({ view: 'x', cond: { st: ['ok', 'zzz', 'diff'], cust: ['c12', 'テスト商店', 5], wb: 'q', wlo: -1, whi: 'a', rd: 'up', kind: 'net' }, sc: { k: 'zzz', d: 1 }, stt: { k: 'w', d: 2 } }));
    expect(p.saved).toEqual({ view: 'car', cond: cond({ st: ['diff', 'ok'], cust: ['c12'] }), sc: DEFAULT_CAR_SORT, stt: DEFAULT_TIME_SORT });
  });
});

describe('plateVisits（車番の履歴）', () => {
  const line = (slipNo: number, at: string, gross: number, tare: number, over: Partial<ScaleHistorySlipLine> = {}): ScaleHistorySlipLine => ({
    slipId: slipNo, slipNo, at, lineNo: 1, gross: { value: gross, how: 'SCALE' }, tare: { value: tare, how: 'SCALE' }, ...over,
  });
  it('新しい順・作廃と重さ 0 の行は外す・正味を出す', () => {
    const v = plateVisits([
      line(1, '2026-11-01T10:00:00', 12000, 4000),
      line(2, '2026-11-03T10:00:00', 11000, 4100),
      line(3, '2026-11-02T10:00:00', 0, 0),
      line(4, '2026-11-04T10:00:00', 9000, 4000, { isVoid: true }),
    ]);
    expect(v.visits.map((x) => x.slipNo)).toEqual([2, 1]);
    expect(v.visits[0].net).toBe(6900);
    expect(v.usual).toBeNull();
    expect(v.samples).toBe(2);
  });
  it('3 回以上で中央値・100 kg 以上軽い回に印', () => {
    const v = plateVisits([
      line(1, '2026-11-01T10:00:00', 12000, 4000),
      line(2, '2026-11-02T10:00:00', 12000, 4200),
      line(3, '2026-11-03T10:00:00', 12000, 4100),
      line(4, '2026-11-04T10:00:00', 12000, 4000),
    ]);
    expect(v.usual).toBe(4050);
    expect(v.visits.map((x) => x.light)).toEqual([false, false, false, false]);
    const w = plateVisits([...[1, 2, 3].map((i) => line(i, `2026-11-0${i}T10:00:00`, 12000, 4100)), line(9, '2026-11-09T10:00:00', 12000, 4000)]);
    expect(w.usual).toBe(4100);
    expect(w.visits[0].light).toBe(true);
    expect(w.visits[1].light).toBe(false);
  });
  it('明細が何行あっても 1 回・総重量は最初の行、空車は最後の行（3 明細で「3 回以上」にしない）', () => {
    const v = plateVisits([
      line(1, '2026-11-01T10:00:00', 12000, 9000, { lineNo: 1 }),
      line(1, '2026-11-01T10:00:00', 9000, 6000, { lineNo: 2 }),
      line(1, '2026-11-01T10:00:00', 6000, 4000, { lineNo: 3 }),
    ]);
    expect(v.visits).toHaveLength(1);
    expect(v.visits[0]).toMatchObject({ gross: 12000, tare: 4000, net: 8000, slipNos: [1] });
    expect(v.samples).toBe(1);
    expect(v.usual).toBeNull();
  });
  it('拆単（同じ日・同じ最初の総重量）は 1 趟・空車は最後の伝票の空車', () => {
    const v = plateVisits([
      line(1, '2026-11-01T10:00:00', 12000, 7000),
      line(2, '2026-11-01T10:05:00', 12000, 4000),
      line(3, '2026-11-02T10:00:00', 12000, 4100),
    ]);
    expect(v.visits.map((x) => x.slipNos)).toEqual([[3], [1, 2]]);
    expect(v.visits[1]).toMatchObject({ slipNo: 1, tare: 4000, net: 8000 });
    expect(v.samples).toBe(2);
  });
  it('空車が無い行は正味も印も無し', () => {
    const v = plateVisits([line(1, '2026-11-01T10:00:00', 12000, 0)]);
    expect(v.visits[0]).toMatchObject({ tare: null, net: null, light: false });
  });
});

describe('取り入れ方（C2b）', () => {
  it('車ごとの格と時刻順の出来事に取り入れ方が乗る。出荷は先に乗った空車が a', () => {
    const { trips, rows } = normalizeTrucks([day([
      trip({ slipIds: [1], grossTakeMode: 'JUST_LEFT' }),
      trip({ slipIds: [2], direction: 'OUT', tareTakeMode: 'UNSTABLE', inAt: '2026-11-10T10:30:00', outAt: '2026-11-10T10:00:00' }),
    ], [row({ id: 9, takeMode: 'UNSTABLE' })])]);
    expect(trips[0].a).toMatchObject({ role: 'gross', mode: 'JUST_LEFT' });
    expect(trips[0].b.mode).toBeNull();
    expect(trips[1].a).toMatchObject({ role: 'tare', mode: 'UNSTABLE' });
    const ev = eventsOf(trips, rows);
    expect(ev.map((e) => [e.key, e.mode])).toEqual([
      ['t:' + trips[0].key + ':gross', 'JUST_LEFT'], ['t:' + trips[0].key + ':tare', null],
      ['t:' + trips[1].key + ':tare', 'UNSTABLE'], ['t:' + trips[1].key + ':gross', null],
      ['r:9', 'UNSTABLE'],
    ]);
  });

  it('時刻順の札: どの格・状態に取り入れ方を足す（状態のある行は状態が先）', () => {
    const t = (k: string) => `<${k}>`;
    expect(eventHowText({ role: 'gross', status: 'ok', mode: 'JUST_LEFT' }, t)).toBe('<scaleHistory.ev2.gross> · <scaleHistory.take.justLeft>');
    expect(eventHowText({ role: 'tare', status: 'diff', mode: 'UNSTABLE' }, t))
      .toBe('<scaleHistory.st.row.diff> · <scaleHistory.ev2.tare> · <scaleHistory.take.unstable>');
    expect(eventHowText({ role: null, status: 'noslip', mode: null }, t)).toBe('<scaleHistory.st.row.noslip> · <scaleHistory.car.noslipText>');
    expect(eventHowText({ role: 'gross', status: 'wait' }, t)).toBe('<scaleHistory.ev2.gross>');
  });
});
