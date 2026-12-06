import { describe, expect, it } from 'vitest';
import {
  birthYearPage, boundViolation, dayCellState, initialPanelMonth, isCompleteDayText, isCompleteMonthText, isCompleteTimeText,
  monthLayout, parseDayText, parseMonthText, parseTimeText, placeFloating, rangeAfterPick, rangeAfterTyped,
  stepDayText, stepMonthText, stepTimeText, yearPageStart, yearSubLabel,
} from './dateInput';
import { warekiYearLabel } from './birthDatePicker';

const TODAY = '2026-11-05';

describe('parseDayText', () => {
  it.each([
    ['2026/11/03', '2026-11-03'],
    ['2026-11-03', '2026-11-03'],
    ['2026.11.3', '2026-11-03'],
    ['20261103', '2026-11-03'],
    ['2026年11月3日', '2026-11-03'],
    ['11/3', '2026-11-03'],
    ['1103', '2026-11-03'],
    ['11月3日', '2026-11-03'],
    ['２０２６／１１／０３', '2026-11-03'],
    ['S50.3.12', '1975-03-12'],
    ['s50.3.12', '1975-03-12'],
    ['Ｓ５０．３．１２', '1975-03-12'],
    ['昭和50年3月12日', '1975-03-12'],
    ['H1.1.8', '1989-01-08'],
    ['S64.1.7', '1989-01-07'],
    ['H31.4.30', '2019-04-30'],
    ['R元.5.1', '2019-05-01'],
    ['令和元年5月1日', '2019-05-01'],
    ['R8.11.3', '2026-11-03'],
    ['T15.12.1', '1926-12-01'],
    ['M45.7.1', '1912-07-01'],
  ])('%s → %s', (raw, want) => {
    expect(parseDayText(raw, TODAY)).toBe(want);
  });

  it.each(['', '  ', 'abc', '2026/13/45', '2026/02/30', '13/1', '2026', 'S70.1.1', 'H32.1.1', 'T16.1.1', 'M46.1.1', 'S0.1.1', '1800/01/01', '2300/01/01'])(
    '読めない: %s', (raw) => { expect(parseDayText(raw, TODAY)).toBeNull(); },
  );

  it('うるう年の 2/29', () => {
    expect(parseDayText('2028/2/29', TODAY)).toBe('2028-02-29');
    expect(parseDayText('2/29', TODAY)).toBeNull();
  });
});

describe('parseMonthText', () => {
  it.each([['2026/11', '2026-11'], ['202611', '2026-11'], ['2026年11月', '2026-11'], ['2026-1', '2026-01'], ['２０２６／１１', '2026-11']])(
    '%s → %s', (raw, want) => { expect(parseMonthText(raw)).toBe(want); },
  );
  it.each(['', '2026/13', '2026/0', '202613', '26/11'])('読めない: %s', (raw) => { expect(parseMonthText(raw)).toBeNull(); });
});

describe('parseTimeText', () => {
  it.each([['14:30', '14:30'], ['1430', '14:30'], ['930', '09:30'], ['9', '09:00'], ['14時30分', '14:30'], ['１４：３０', '14:30']])(
    '%s → %s', (raw, want) => { expect(parseTimeText(raw)).toBe(want); },
  );
  it.each(['', '24:00', '12:60', '2500', 'abc'])('読めない: %s', (raw) => { expect(parseTimeText(raw)).toBeNull(); });
});

describe('打っている途中に確定してよいか', () => {
  it('続きがあり得る形は確定しない', () => {
    expect(isCompleteDayText('11/3')).toBe(false);
    expect(isCompleteDayText('2026/11/3')).toBe(false);
    expect(isCompleteDayText('R8.11.3')).toBe(false);
    expect(isCompleteMonthText('2026/1')).toBe(false);
    expect(isCompleteTimeText('14')).toBe(false);
  });
  it('最後まで打った形は確定する', () => {
    expect(isCompleteDayText('20261103')).toBe(true);
    expect(isCompleteDayText('2026/11/03')).toBe(true);
    expect(isCompleteDayText('2026-11-03')).toBe(true);
    expect(isCompleteDayText('S50.3.12')).toBe(true);
    expect(isCompleteMonthText('202611')).toBe(true);
    expect(isCompleteTimeText('1430')).toBe(true);
  });
});

describe('boundViolation', () => {
  it('上限・下限・範囲内', () => {
    expect(boundViolation('2026-11-06', undefined, TODAY)).toEqual({ kind: 'max', limit: TODAY });
    expect(boundViolation('2026-09-30', '2026-10-01')).toEqual({ kind: 'min', limit: '2026-10-01' });
    expect(boundViolation(TODAY, TODAY, TODAY)).toBeNull();
  });
  it('月の値は min/max を月へ切って比べる', () => {
    expect(boundViolation('2026-11', undefined, '2026-11-30')).toBeNull();
    expect(boundViolation('2026-12', undefined, '2026-11-30')).toEqual({ kind: 'max', limit: '2026-11' });
  });
});

describe('↑↓ の増減', () => {
  it('光標のいる区切りだけ動く', () => {
    expect(stepDayText('2026/11/05', 2, 1, TODAY)).toEqual({ value: '2027-11-05', selection: [0, 4] });
    expect(stepDayText('2026/11/05', 6, -1, TODAY)).toEqual({ value: '2026-10-05', selection: [5, 7] });
    expect(stepDayText('2026/11/05', 9, 1, TODAY)).toEqual({ value: '2026-11-06', selection: [8, 10] });
  });
  it('月末を跨いでも在り得ない日にならない', () => {
    expect(stepDayText('2026/01/31', 6, 1, TODAY).value).toBe('2026-02-28');
    expect(stepDayText('2026/11/30', 9, 1, TODAY).value).toBe('2026-11-01');
  });
  it('空や読めない字なら今日から', () => {
    expect(stepDayText('', 0, 1, TODAY).value).toBe(TODAY);
    expect(stepMonthText('', 0, 1, TODAY).value).toBe('2026-11');
    expect(stepTimeText('', 0, 1, '10:30').value).toBe('10:30');
  });
  it('月と時刻', () => {
    expect(stepMonthText('2026/12', 6, 1, TODAY).value).toBe('2026-01');
    expect(stepTimeText('23:59', 4, 1, '10:30').value).toBe('23:00');
    expect(stepTimeText('23:59', 1, 1, '10:30').value).toBe('00:59');
  });
});

describe('期間', () => {
  it('打って逆転しそうなら反対の端を押す（交換しない）', () => {
    expect(rangeAfterTyped({ from: '2026-09-01', to: '2026-09-30' }, 'from', '2026-10-01')).toEqual({ from: '2026-10-01', to: '2026-10-01' });
    expect(rangeAfterTyped({ from: '2026-09-10', to: '2026-09-30' }, 'to', '2026-09-01')).toEqual({ from: '2026-09-01', to: '2026-09-01' });
    expect(rangeAfterTyped({ from: '2026-09-01', to: '' }, 'to', '2026-09-30')).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    expect(rangeAfterTyped({ from: '2026-09-01', to: '2026-09-30' }, 'from', '')).toEqual({ from: '', to: '2026-09-30' });
  });
  it('日歴で押す: 開始→終了。終了が前なら交換', () => {
    expect(rangeAfterPick({ from: '2026-09-01', to: '2026-09-30' }, 'from', '2026-10-15')).toEqual({ range: { from: '2026-10-15', to: '' }, next: 'to' });
    expect(rangeAfterPick({ from: '2026-10-15', to: '' }, 'to', '2026-10-03')).toEqual({ range: { from: '2026-10-03', to: '2026-10-15' }, next: null });
    expect(rangeAfterPick({ from: '2026-10-03', to: '' }, 'to', '2026-10-15')).toEqual({ range: { from: '2026-10-03', to: '2026-10-15' }, next: null });
    expect(rangeAfterPick({ from: '', to: '' }, 'to', '2026-10-15')).toEqual({ range: { from: '2026-10-15', to: '2026-10-15' }, next: null });
  });
});

describe('日歴の 1 マス', () => {
  it('範囲の外は押せない', () => {
    expect(dayCellState('2026-11-06', { today: TODAY, max: TODAY }).disabled).toBe(true);
    expect(dayCellState('2026-09-30', { today: TODAY, min: '2026-10-01' }).disabled).toBe(true);
    expect(dayCellState(TODAY, { today: TODAY, max: TODAY, min: TODAY }).disabled).toBe(false);
  });
  it('単日の選択と今日', () => {
    const s = dayCellState(TODAY, { today: TODAY, selected: TODAY });
    expect(s).toMatchObject({ selected: true, today: true, inRange: false });
  });
  it('期間の帯と両端', () => {
    const range = { from: '2026-10-03', to: '2026-10-15' };
    expect(dayCellState('2026-10-03', { today: TODAY, range })).toMatchObject({ selected: true, edgeStart: true, edgeEnd: false });
    expect(dayCellState('2026-10-15', { today: TODAY, range })).toMatchObject({ selected: true, edgeEnd: true });
    expect(dayCellState('2026-10-10', { today: TODAY, range })).toMatchObject({ selected: false, inRange: true });
    expect(dayCellState('2026-10-16', { today: TODAY, range })).toMatchObject({ selected: false, inRange: false });
  });
  it('開始だけ選んだら鼠标の位置まで予告の帯（前へ戻っても）', () => {
    const range = { from: '2026-10-15', to: '' };
    expect(dayCellState('2026-10-20', { today: TODAY, range, hover: '2026-10-25' }).inRange).toBe(true);
    expect(dayCellState('2026-10-10', { today: TODAY, range, hover: '2026-10-03' }).inRange).toBe(true);
    expect(dayCellState('2026-10-03', { today: TODAY, range, hover: '2026-10-03' }).edgeStart).toBe(true);
    expect(dayCellState('2026-10-15', { today: TODAY, range, hover: '2026-10-03' }).edgeEnd).toBe(true);
  });
  it('同じ日の期間は帯も角丸の切り替えも出さない', () => {
    const range = { from: '2026-10-15', to: '2026-10-15' };
    expect(dayCellState('2026-10-15', { today: TODAY, range })).toMatchObject({ selected: true, edgeStart: false, edgeEnd: false, inRange: false });
  });
});

describe('月の並び', () => {
  it('いつも 6 段 42 マス', () => {
    for (const [y, m] of [[2026, 11], [2026, 2], [2015, 2], [2026, 8]] as const) {
      const l = monthLayout(y, m);
      expect(l.leading + l.days + l.trailing).toBe(42);
      expect(l.trailing).toBeGreaterThanOrEqual(0);
    }
    expect(monthLayout(2026, 11)).toEqual({ leading: 0, days: 30, trailing: 12 });
  });
});

describe('開いたときの位置', () => {
  it('選択があれば選択の月', () => {
    expect(initialPanelMonth({ selected: '2026-03-12', isRange: false, narrow: false, today: TODAY })).toEqual({ y: 2026, m: 3 });
  });
  it('選択の無い期間は今月が右に来るよう先月から・狭い幅は今月', () => {
    expect(initialPanelMonth({ selected: '', isRange: true, narrow: false, today: TODAY })).toEqual({ y: 2026, m: 10 });
    expect(initialPanelMonth({ selected: '', isRange: true, narrow: true, today: TODAY })).toEqual({ y: 2026, m: 11 });
    expect(initialPanelMonth({ selected: '', isRange: true, narrow: false, today: '2026-01-05' })).toEqual({ y: 2025, m: 12 });
  });
  it('範囲の外の値は範囲の端へ寄せる', () => {
    expect(initialPanelMonth({ selected: '', isRange: false, narrow: false, today: TODAY, max: '2026-03-31' })).toEqual({ y: 2026, m: 3 });
    expect(initialPanelMonth({ selected: '', isRange: false, narrow: false, today: TODAY, min: '2027-02-01' })).toEqual({ y: 2027, m: 2 });
  });
  it('月の値も読める', () => {
    expect(initialPanelMonth({ selected: '2026-03', isRange: false, narrow: false, today: TODAY })).toEqual({ y: 2026, m: 3 });
  });
});

describe('年盤', () => {
  it('生年月日は 1968–1979 から（2026 年）', () => {
    expect(birthYearPage(TODAY)).toBe(1968);
    expect(yearPageStart(1975)).toBe(1968);
    expect(yearPageStart(1980)).toBe(1980);
  });
  it('小字は和暦・英語では出さない', () => {
    expect(yearSubLabel(1975, 'ja-JP')).toBe('昭和50');
    expect(yearSubLabel(1975, 'zh-CN')).toBe('昭和50');
    expect(yearSubLabel(1975, 'en-US')).toBe('');
  });
  it('改元の年は新しい年号の元年', () => {
    expect(warekiYearLabel(1926)).toBe('昭和元');
    expect(warekiYearLabel(1989)).toBe('平成元');
    expect(warekiYearLabel(2019)).toBe('令和元');
    expect(warekiYearLabel(2026)).toBe('令和8');
    expect(warekiYearLabel(1912)).toBe('大正元');
    expect(warekiYearLabel(1868)).toBe('明治元');
  });
});

describe('placeFloating', () => {
  const vp = { width: 1280, height: 800 };
  const size = { width: 272, height: 340 };
  it('下に入れば下', () => {
    expect(placeFloating({ left: 100, top: 100, bottom: 136 }, size, vp)).toEqual({ left: 100, top: 140 });
  });
  it('下に入らず上の方が広ければ上', () => {
    expect(placeFloating({ left: 100, top: 700, bottom: 736 }, size, vp)).toEqual({ left: 100, top: 356 });
  });
  it('右の端からはみ出さない', () => {
    expect(placeFloating({ left: 1200, top: 100, bottom: 136 }, size, vp).left).toBe(1000);
  });
  it('狭い窓の左端', () => {
    expect(placeFloating({ left: 2, top: 100, bottom: 136 }, { width: 500, height: 340 }, { width: 400, height: 800 }).left).toBe(8);
  });
  it('どちらにも入らなければ広い方で高さを詰める', () => {
    const p = placeFloating({ left: 10, top: 150, bottom: 186 }, { width: 272, height: 340 }, { width: 400, height: 500 });
    expect(p).toEqual({ left: 10, top: 190, maxHeight: 302 });
  });
});
