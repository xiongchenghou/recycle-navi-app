import { describe, expect, it } from 'vitest';
import type { ScaleHistoryCam } from '../api/scaleHistory';
import { camDigits, camFullText, camHasPlate, camLabel, camOnlyRows, camPlateParts, camSourceTag, camSwapped, diffCam, shownTripCam, tripCam } from './scaleCamPlate';
import { camDiffCount, carList, emptyCond, eventList, eventsOf, moreCount, normalizeTrucks, parseSaved, effectiveCond } from './scaleHistoryFilter';

const cam = (state: ScaleHistoryCam['state'], plateNo?: string, over: Partial<ScaleHistoryCam> = {}): ScaleHistoryCam => ({ state, plateNo, ...over });

describe('camLabel（カメラが見た車の札）', () => {
  it('6 つの状態をそれぞれの札へ。NONE・無しは出さない', () => {
    expect(camLabel(cam('SOLID', '1234'))).toMatchObject({ key: 'scaleHistory.cam.plate', params: { p: '1234' }, tone: 'solid' });
    expect(camLabel(cam('WEAK', '0567'))).toMatchObject({ key: 'scaleHistory.cam.weak', params: { p: '567' }, tone: 'weak' });
    expect(camLabel(cam('UNPLATED'))).toMatchObject({ key: 'scaleHistory.cam.unplated', tone: 'muted' });
    expect(camLabel(cam('UNREAD'))).toMatchObject({ key: 'scaleHistory.cam.unread', tone: 'muted' });
    expect(camLabel(cam('AMBIGUOUS'))).toMatchObject({ key: 'scaleHistory.cam.ambiguous', tone: 'warn' });
    expect(camLabel(cam('NONE'))).toBeNull();
    expect(camLabel(null)).toBeNull();
    expect(camLabel(undefined)).toBeNull();
  });

  it('番号の無い SOLID・WEAK は出さない（空の「📷」を出さない）', () => {
    expect(camLabel(cam('SOLID'))).toBeNull();
    expect(camLabel(cam('WEAK', '・・'))).toBeNull();
  });
});

describe('camDigits（後端 ScaleHistoryQueryService.digits と同じ口径）', () => {
  it('数字だけ・先頭の 0 を落とす・全部 0 なら 0 を 1 つ残す', () => {
    expect(camDigits('0123')).toBe('123');
    expect(camDigits('・123')).toBe('123');
    expect(camDigits('12-34')).toBe('1234');
    expect(camDigits('0000')).toBe('0');
    expect(camDigits(null)).toBe('');
  });
});

describe('camFullText（詳細の 1 行）', () => {
  it('地域・分類・かなが在れば前に付ける。弱い読みは ? を付ける', () => {
    expect(camFullText(cam('SOLID', '1234', { region: '品川', classNo: '100', kana: 'あ' }))).toBe('品川 100 あ 1234');
    expect(camFullText(cam('SOLID', '1234'))).toBe('1234');
    expect(camFullText(cam('WEAK', '1234', { region: '品川' }))).toBe('品川 1234 ?');
    expect(camFullText(cam('UNPLATED'))).toBeNull();
    expect(camFullText(null)).toBeNull();
  });
  it('読み違い・板なし・待読・進場なしは番号や地名が付いていても出さない（SOLID・WEAK だけ）', () => {
    for (const st of ['AMBIGUOUS', 'UNPLATED', 'UNREAD', 'NONE'] as const) {
      expect(camFullText(cam(st, '1234', { region: '品川', classNo: '100', kana: 'あ' }))).toBeNull();
    }
  });
});

describe('tripCam・camSwapped', () => {
  it('確かな方を取る（同じなら総重量）。NONE は無いのと同じ', () => {
    expect(tripCam(cam('UNREAD'), cam('SOLID', '1'))?.plateNo).toBe('1');
    expect(tripCam(cam('SOLID', '1'), cam('SOLID', '2'))?.plateNo).toBe('1');
    expect(tripCam(cam('WEAK', '1'), cam('UNPLATED'))?.plateNo).toBe('1');
    expect(tripCam(cam('NONE'), null)).toBeNull();
    expect(tripCam(null, cam('NONE'))).toBeNull();
    expect(tripCam(cam('NONE'), cam('UNREAD'))?.state).toBe('UNREAD');
  });

  it('総重量と空車が両方 2 台一致で番号が違うときだけ「別の車」', () => {
    expect(camSwapped(cam('SOLID', '1234'), cam('SOLID', '5678'))).toBe(true);
    expect(camSwapped(cam('SOLID', '0123'), cam('SOLID', '123'))).toBe(false);
    expect(camSwapped(cam('SOLID', '1234'), cam('WEAK', '5678'))).toBe(false);
    expect(camSwapped(cam('SOLID', '1234'), null)).toBe(false);
  });
});

describe('「カメラの車番が違う」の絞り込み', () => {
  const days = [{
    day: '2026-11-24',
    trips: [
      { plate: '1111', slipIds: [1], slipNos: [90001], inAt: '2026-11-24T09:00:00', gross: 12000, outAt: '2026-11-24T09:20:00', tare: 4000, net: 8000,
        grossCam: cam('SOLID', '1111'), tareCam: cam('SOLID', '1111'), plateDiff: false },
      { plate: '2222', slipIds: [2], slipNos: [90002], inAt: '2026-11-24T10:00:00', gross: 9000, outAt: '2026-11-24T10:20:00', tare: 3000, net: 6000,
        grossCam: cam('SOLID', '9999'), tareCam: cam('UNREAD'), plateDiff: true },
      { plate: '3333', slipIds: [3], slipNos: [90003], inAt: '2026-11-24T11:00:00', gross: 8000, outAt: '2026-11-24T11:20:00', tare: 3000, net: 5000 },
    ],
    unslipped: [{ id: 77, kind: 'STABLE' as const, value: 6100, tripStartedAt: '2026-11-24T14:00:00', startedAt: '2026-11-24T14:00:05', status: 'UNUSED' as const, cam: cam('SOLID', '4444') }],
  }];

  it('後端の plateDiff と cam を趟へ写す（届かない古い後端では false・null）', () => {
    const { trips } = normalizeTrucks(days);
    expect(trips.map((t) => t.plateDiff)).toEqual([false, true, false]);
    expect(trips[1].grossCam?.plateNo).toBe('9999');
    expect(trips[2].grossCam).toBeNull();
    expect(trips[2].tareCam).toBeNull();
  });

  it('違う趟だけ残す。伝票の無い読みは外れる。数は状態以外の条件を掛けた後', () => {
    const { trips, rows } = normalizeTrucks(days);
    const c = { ...emptyCond(), cam: 'diff' as const };
    expect(carList(trips, rows, c).items.map((it) => (it.type === 'trip' ? it.trip.plate : 'row'))).toEqual(['2222']);
    expect(carList(trips, rows, c).loose).toBe(0);
    expect(eventList(eventsOf(trips, rows), c).map((e) => e.trip?.plate)).toEqual(['2222', '2222']);
    expect(camDiffCount(trips, emptyCond(), 'car')).toBe(1);
    expect(camDiffCount(trips, emptyCond(), 'time')).toBe(2);
    expect(camDiffCount(trips, { ...emptyCond(), rd: 'out' }, 'car')).toBe(0);
    expect(moreCount(c)).toBe(1);
    expect(effectiveCond(c, 'car')).toBe(true);
  });

  it('保存から戻す：diff だけ通し、知らない値・古い保存（cam 無し）は all', () => {
    expect(parseSaved(JSON.stringify({ cond: { cam: 'diff' } })).saved.cond.cam).toBe('diff');
    expect(parseSaved(JSON.stringify({ cond: { cam: 'zzz' } })).saved.cond.cam).toBe('all');
    expect(parseSaved(JSON.stringify({ cond: { st: ['ok'] } })).saved.cond.cam).toBe('all');
  });
});

describe('diffCam / shownTripCam（車番が違う趟は根拠の読数を出す）', () => {
  it('総重量は伝票と同じ・空車だけ違う → 空車の読数を出す（同じ等級でも総重量を選ばない）', () => {
    const g = cam('SOLID', '1234'); const w = cam('SOLID', '5678');
    expect(diffCam('1234', g, w)).toBe(w);
    expect(shownTripCam('1234', g, w)).toBe(w);
  });
  it('両方違えば総重量・違わなければ tripCam のまま', () => {
    const g = cam('SOLID', '1111'); const w = cam('SOLID', '2222');
    expect(shownTripCam('9999', g, w)).toBe(g);
    expect(shownTripCam('1234', cam('SOLID', '1234'), cam('WEAK', '5678'))?.plateNo).toBe('1234');
  });
  it('後端と同じ口径：0 や「・」は数字で比べる・WEAK は根拠にしない・伝票の車番が空なら null', () => {
    expect(diffCam('0123', cam('SOLID', '・123'), null)).toBeNull();
    expect(diffCam('1234', cam('WEAK', '5678'), null)).toBeNull();
    expect(diffCam(null, cam('SOLID', '5678'), null)).toBeNull();
    expect(diffCam('', cam('SOLID', '5678'), null)).toBeNull();
  });
});

describe('camOnlyRows（車番で探したとき、カメラだけが見た読数）', () => {
  const row = (id: number, plate?: string) => ({ id, kind: 'STABLE' as const, value: 5000, tripStartedAt: '2026-11-24T10:00:00', startedAt: '2026-11-24T10:00:05', status: 'USED' as const, plate });
  const cell = (readingId: number | null) => ({ value: 5000, how: 'SCALE' as const, readingId });
  const line = (g: number | null, w: number | null) => ({ slipId: 1, slipNo: 90001, at: '2026-11-24T10:00:00', lineNo: 1, gross: cell(g), tare: cell(w) });
  it('伝票の行が使った読数・伝票の車番が同じ読数・重複は外し、残りは順のまま', () => {
    const got = camOnlyRows([row(1, '2222'), row(2, '9876'), row(3, '0123'), row(4), row(4), row(5, '2222')], [line(1, null)], 123);
    expect(got.map((r) => r.id)).toEqual([2, 4, 5]);
    expect(camOnlyRows([row(9, '2222')], [line(null, 9)], 9876)).toEqual([]);
  });
});

describe('车牌（摄像头读的）列（裁定 347〔仮番〕・D 稿 HAU5）', () => {
  it('読めた要素だけ並べる・欠けは null・番号は打たれた形のまま（0083）', () => {
    expect(camPlateParts(cam('SOLID', '8888', { region: '湘南', classNo: '430', kana: 'な' })))
      .toEqual({ region: '湘南', classNo: '430', kana: 'な', no: '8888', weak: false });
    expect(camPlateParts(cam('SOLID', '0083'))).toEqual({ region: null, classNo: null, kana: null, no: '0083', weak: false });
    expect(camPlateParts(cam('WEAK', undefined, { region: ' 相模 ', kana: '' }))).toEqual({ region: '相模', classNo: null, kana: null, no: null, weak: true });
  });
  it('何も読めていない・読み違い・板なし・待読・進場なしは要素を出さない', () => {
    expect(camPlateParts(cam('SOLID', '  '))).toBeNull();
    for (const st of ['AMBIGUOUS', 'UNPLATED', 'UNREAD', 'NONE'] as const) expect(camPlateParts(cam(st, '1234'))).toBeNull();
    expect(camPlateParts(null)).toBeNull();
  });
  it('挂かった＝要素がある・または読み違い', () => {
    expect(camHasPlate(cam('SOLID', '1'))).toBe(true);
    expect(camHasPlate(cam('AMBIGUOUS'))).toBe(true);
    expect(camHasPlate(cam('SOLID'))).toBe(false);
    expect(camHasPlate(cam('UNREAD'))).toBe(false);
    expect(camHasPlate(undefined)).toBe(false);
  });
  it('待読・板なし・進場なしは要素が付いていても挂かっていない（硬约束 d は SOLID・WEAK・読み違いだけ）', () => {
    for (const st of ['UNREAD', 'UNPLATED', 'NONE'] as const) {
      expect(camHasPlate(cam(st, '1234', { region: '湘南', classNo: '430', kana: 'な' }))).toBe(false);
    }
  });
  it('F8 は青の「F8」・来場の自動と先読みは「自動」・source が無い／挂かっていなければ札なし', () => {
    expect(camSourceTag(cam('SOLID', '8888', { source: 'F8' }))).toBe('f8');
    expect(camSourceTag(cam('WEAK', '8888', { source: 'PREFETCH' }))).toBe('auto');
    expect(camSourceTag(cam('SOLID', '8888', { source: 'YARD' }))).toBe('auto');
    expect(camSourceTag(cam('AMBIGUOUS', undefined, { source: 'F8' }))).toBe('f8');
    expect(camSourceTag(cam('SOLID', '8888'))).toBeNull();
    expect(camSourceTag(cam('UNREAD', undefined, { source: 'YARD' }))).toBeNull();
    expect(camSourceTag(cam('SOLID', undefined, { source: 'F8' }))).toBeNull();
  });
});
