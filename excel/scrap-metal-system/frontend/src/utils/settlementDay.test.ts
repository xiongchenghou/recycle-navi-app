import { describe, it, expect } from 'vitest';
import {
  WEEKDAY_LABELS,
  canShiftSettlementDay,
  daysInMonth,
  daysInMonthOf,
  formatSettlementDayLabel,
  isToday,
  isTodaySettlementDay,
  monthOf,
  monthTabDays,
  parseSettlementDay,
  pickDayForMonth,
  settlementDayParts,
  shiftSettlementDay,
  firstMissingSettlementDay,
  weekday1,
} from './settlementDay';

/** 本番の「今日」に合わせた基準日（2026-09-02 水） */
const TODAY = '2026-09-02';

describe('parseSettlementDay（URL から来た文字列を開いてよい1日に丸める）', () => {
  it('実在する過去日はそのまま通す', () => {
    expect(parseSettlementDay('2026-08-06', TODAY)).toBe('2026-08-06');
  });

  it('今日そのものも通す', () => {
    expect(parseSettlementDay(TODAY, TODAY)).toBe(TODAY);
  });

  it('実在しない日は today へ丸める', () => {
    expect(parseSettlementDay('2026-02-30', TODAY)).toBe(TODAY);
    expect(parseSettlementDay('2026-13-01', TODAY)).toBe(TODAY);
    expect(parseSettlementDay('2026-00-10', TODAY)).toBe(TODAY);
    expect(parseSettlementDay('2026-04-31', TODAY)).toBe(TODAY);
  });

  it('閏年でない年の 2/29 も実在しないので today へ丸める', () => {
    expect(parseSettlementDay('2026-02-29', TODAY)).toBe(TODAY);
  });

  it('閏日（2028-02-29）は通す', () => {
    expect(parseSettlementDay('2028-02-29', '2028-03-01')).toBe('2028-02-29');
  });

  it('書式違いは today へ丸める（0 詰めを省いた形・区切り違い）', () => {
    expect(parseSettlementDay('2026-2-03', TODAY)).toBe(TODAY);
    expect(parseSettlementDay('2026/08/06', TODAY)).toBe(TODAY);
    expect(parseSettlementDay('20260806', TODAY)).toBe(TODAY);
    expect(parseSettlementDay('2026-08-06T00:00:00', TODAY)).toBe(TODAY);
  });

  it('日付でないもの・空・null・undefined は today へ丸める', () => {
    expect(parseSettlementDay('abc', TODAY)).toBe(TODAY);
    expect(parseSettlementDay('', TODAY)).toBe(TODAY);
    expect(parseSettlementDay(null, TODAY)).toBe(TODAY);
    expect(parseSettlementDay(undefined, TODAY)).toBe(TODAY);
  });

  it('未来日は today へクランプする（未来の日結は存在し得ない）', () => {
    expect(parseSettlementDay('2026-09-03', TODAY)).toBe(TODAY);
    expect(parseSettlementDay('2027-01-01', TODAY)).toBe(TODAY);
  });

  it('前後の空白は落として読む', () => {
    expect(parseSettlementDay('  2026-08-06  ', TODAY)).toBe('2026-08-06');
  });
});

describe('shiftSettlementDay（前日／翌日）', () => {
  it('月の途中は素直に ±1 日', () => {
    expect(shiftSettlementDay('2026-08-06', 1)).toBe('2026-08-07');
    expect(shiftSettlementDay('2026-08-06', -1)).toBe('2026-08-05');
  });

  it('月をまたぐ（大の月 31 日 → 翌月 1 日）', () => {
    expect(shiftSettlementDay('2026-08-31', 1)).toBe('2026-09-01');
    expect(shiftSettlementDay('2026-09-01', -1)).toBe('2026-08-31');
  });

  it('月をまたぐ（小の月 30 日）', () => {
    expect(shiftSettlementDay('2026-04-30', 1)).toBe('2026-05-01');
    expect(shiftSettlementDay('2026-05-01', -1)).toBe('2026-04-30');
  });

  it('年をまたぐ', () => {
    expect(shiftSettlementDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftSettlementDay('2027-01-01', -1)).toBe('2026-12-31');
  });

  it('2 月（平年は 28 日で終わる）', () => {
    expect(shiftSettlementDay('2026-02-28', 1)).toBe('2026-03-01');
    expect(shiftSettlementDay('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('2 月（閏年は 29 日が挟まる）', () => {
    expect(shiftSettlementDay('2028-02-28', 1)).toBe('2028-02-29');
    expect(shiftSettlementDay('2028-02-29', 1)).toBe('2028-03-01');
    expect(shiftSettlementDay('2028-03-01', -1)).toBe('2028-02-29');
  });

  it('読めない日付はそのまま返す（画面に Invalid Date を出さない）', () => {
    expect(shiftSettlementDay('2026-02-30', 1)).toBe('2026-02-30');
    expect(shiftSettlementDay('', 1)).toBe('');
  });

  it('暦そのものと一致する（2 年ぶんを 1 日ずつ Date と突き合わせる）', () => {
    let cursor = '2026-01-01';
    const probe = new Date(2026, 0, 1);
    for (let i = 0; i < 730; i++) {
      probe.setDate(probe.getDate() + 1);
      const expected = `${probe.getFullYear()}-${String(probe.getMonth() + 1).padStart(2, '0')}-${String(probe.getDate()).padStart(2, '0')}`;
      cursor = shiftSettlementDay(cursor, 1);
      expect(cursor).toBe(expected);
    }
    // 戻りも同じ道を通る
    for (let i = 0; i < 730; i++) {
      probe.setDate(probe.getDate() - 1);
      const expected = `${probe.getFullYear()}-${String(probe.getMonth() + 1).padStart(2, '0')}-${String(probe.getDate()).padStart(2, '0')}`;
      cursor = shiftSettlementDay(cursor, -1);
      expect(cursor).toBe(expected);
    }
    expect(cursor).toBe('2026-01-01');
  });
});

describe('firstMissingSettlementDay（締め忘れの再開日）', () => {
  it('繰越元の翌日を返し、月境界も越える', () => {
    expect(firstMissingSettlementDay('2026-08-31', '2026-09-03')).toBe('2026-09-01');
  });

  it('表示日の直前が繰越元なら欠落なし', () => {
    expect(firstMissingSettlementDay('2026-09-07', '2026-09-08')).toBeNull();
  });

  it('壊れた日付では誘導を作らない', () => {
    expect(firstMissingSettlementDay('2026-02-30', '2026-09-08')).toBeNull();
    expect(firstMissingSettlementDay(null, '2026-09-08')).toBeNull();
  });
});

describe('canShiftSettlementDay（未来へは送らない）', () => {
  it('today から +1 は false', () => {
    expect(canShiftSettlementDay(TODAY, 1, TODAY)).toBe(false);
  });

  it('today から -1 は true', () => {
    expect(canShiftSettlementDay(TODAY, -1, TODAY)).toBe(true);
  });

  it('過去日からの +1 は true（今日に着くところまで送れる）', () => {
    expect(canShiftSettlementDay('2026-09-01', 1, TODAY)).toBe(true);
    expect(canShiftSettlementDay('2026-08-06', 1, TODAY)).toBe(true);
  });

  it('月をまたぐ +1 も判定できる', () => {
    expect(canShiftSettlementDay('2026-08-31', 1, TODAY)).toBe(true);
    expect(canShiftSettlementDay('2026-08-31', 1, '2026-08-31')).toBe(false);
  });

  it('過去へはいくらでも送れる', () => {
    expect(canShiftSettlementDay('2020-01-01', -1, TODAY)).toBe(true);
  });
});

describe('isTodaySettlementDay', () => {
  it('同じ日だけ true', () => {
    expect(isTodaySettlementDay(TODAY, TODAY)).toBe(true);
    expect(isTodaySettlementDay('2026-09-01', TODAY)).toBe(false);
    expect(isTodaySettlementDay('', TODAY)).toBe(false);
  });

  it('isToday は同じ実装の別名', () => {
    expect(isToday).toBe(isTodaySettlementDay);
  });
});

describe('monthOf / daysInMonthOf / daysInMonth', () => {
  it('monthOf は日から月を取り出す', () => {
    expect(monthOf('2026-08-06')).toBe('2026-08');
    expect(monthOf('2026-08')).toBe('2026-08');
    expect(monthOf('2026-02-30')).toBe('');
    expect(monthOf('abc')).toBe('');
  });

  it('daysInMonth は 2 月・大の月・小の月・閏年を正しく返す', () => {
    expect(daysInMonth(2026, 1)).toBe(31);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2000, 2)).toBe(29); // 400 で割り切れる年は閏年
    expect(daysInMonth(2100, 2)).toBe(28); // 100 で割り切れる年は閏年でない
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
    expect(daysInMonth(2026, 13)).toBe(0);
    expect(daysInMonth(2026, 0)).toBe(0);
  });

  it('daysInMonthOf は日でも月でも受ける', () => {
    expect(daysInMonthOf('2026-02-10')).toBe(28);
    expect(daysInMonthOf('2028-02')).toBe(29);
    expect(daysInMonthOf('2026-04')).toBe(30);
    expect(daysInMonthOf('2026-01-01')).toBe(31);
    expect(daysInMonthOf('abc')).toBe(0);
  });
});

describe('monthTabDays（日タブ帯の中身）', () => {
  it('その月の 1 日から末日まで並べる', () => {
    const feb = monthTabDays('2026-02', TODAY);
    expect(feb).toHaveLength(28);
    expect(feb[0].date).toBe('2026-02-01');
    expect(feb[27].date).toBe('2026-02-28');

    expect(monthTabDays('2028-02', '2028-09-02')).toHaveLength(29);
    expect(monthTabDays('2026-04', TODAY)).toHaveLength(30);
    expect(monthTabDays('2026-08', TODAY)).toHaveLength(31);
  });

  it('当月は today までが有効で、それ以降は isFuture', () => {
    const tabs = monthTabDays('2026-09', TODAY);
    expect(tabs).toHaveLength(30);
    expect(tabs[0].isFuture).toBe(false); // 9/1
    expect(tabs[1].isFuture).toBe(false); // 9/2 = today
    expect(tabs[1].isToday).toBe(true);
    expect(tabs[2].isFuture).toBe(true); // 9/3
    expect(tabs.filter((t) => t.isFuture)).toHaveLength(28);
    expect(tabs.filter((t) => t.isToday)).toHaveLength(1);
  });

  it('過去の月は 1 枚も未来にならない', () => {
    const tabs = monthTabDays('2026-08', TODAY);
    expect(tabs.some((t) => t.isFuture)).toBe(false);
    expect(tabs.some((t) => t.isToday)).toBe(false);
  });

  it('未来の月は全部 isFuture', () => {
    const tabs = monthTabDays('2026-10', TODAY);
    expect(tabs.every((t) => t.isFuture)).toBe(true);
  });

  it('曜日は自前配列から取る（ICU に依存しない）', () => {
    const tabs = monthTabDays('2026-08', TODAY);
    // 2026-08-01 は土曜
    expect(tabs[0].weekday).toBe(6);
    expect(tabs[0].weekdayLabel).toBe('土');
    // 2026-08-31 は月曜
    expect(tabs[30].weekday).toBe(1);
    expect(tabs[30].weekdayLabel).toBe('月');
    expect(tabs.every((t) => WEEKDAY_LABELS.includes(t.weekdayLabel as (typeof WEEKDAY_LABELS)[number]))).toBe(true);
  });

  it('曜日番号が暦と一致する（Date.getDay と突き合わせ・ICU は介さない）', () => {
    for (const ym of ['2026-01', '2026-02', '2028-02', '2026-08', '2026-12']) {
      for (const tab of monthTabDays(ym, TODAY)) {
        const [y, m, d] = tab.date.split('-').map(Number);
        expect(tab.weekday, tab.date).toBe(new Date(y, m - 1, d).getDay());
      }
    }
  });

  it('動きの印は集合から引く（Set でも配列でも受ける・渡さなければ全部 false）', () => {
    const withSet = monthTabDays('2026-09', TODAY, new Set(['2026-09-01']));
    expect(withSet[0].hasActivity).toBe(true);
    expect(withSet[1].hasActivity).toBe(false);

    const withArray = monthTabDays('2026-09', TODAY, ['2026-09-02']);
    expect(withArray[0].hasActivity).toBe(false);
    expect(withArray[1].hasActivity).toBe(true);

    expect(monthTabDays('2026-09', TODAY).every((t) => !t.hasActivity)).toBe(true);
    expect(monthTabDays('2026-09', TODAY, null).every((t) => !t.hasActivity)).toBe(true);
  });

  it('読めない月は空配列（描画側のループが空になるだけ）', () => {
    expect(monthTabDays('2026-13', TODAY)).toEqual([]);
    expect(monthTabDays('abc', TODAY)).toEqual([]);
    expect(monthTabDays('', TODAY)).toEqual([]);
  });
});

describe('pickDayForMonth（月を変えたときに選ばれる日）', () => {
  it('当月なら today', () => {
    expect(pickDayForMonth('2026-09', TODAY)).toBe(TODAY);
  });

  it('他の月ならその月の末日（読みかけの月が 1 日に飛ばない）', () => {
    expect(pickDayForMonth('2026-08', TODAY)).toBe('2026-08-31');
    expect(pickDayForMonth('2026-04', TODAY)).toBe('2026-04-30');
    expect(pickDayForMonth('2026-02', TODAY)).toBe('2026-02-28');
    expect(pickDayForMonth('2028-02', '2028-09-02')).toBe('2028-02-29');
  });

  it('未来の月を渡されたら today へクランプする', () => {
    expect(pickDayForMonth('2026-10', TODAY)).toBe(TODAY);
    expect(pickDayForMonth('2027-01', TODAY)).toBe(TODAY);
  });

  it('読めない月は today', () => {
    expect(pickDayForMonth('2026-13', TODAY)).toBe(TODAY);
    expect(pickDayForMonth('', TODAY)).toBe(TODAY);
  });
});

describe('formatSettlementDayLabel / settlementDayParts / weekday1', () => {
  it('表紙行の日付（括弧は全角）', () => {
    expect(formatSettlementDayLabel('2026-08-06')).toBe('2026年8月6日（木）');
    expect(formatSettlementDayLabel('2026-09-02')).toBe('2026年9月2日（水）');
    expect(formatSettlementDayLabel('2028-02-29')).toBe('2028年2月29日（火）');
  });

  it('読めない日付はそのまま返す', () => {
    expect(formatSettlementDayLabel('2026-02-30')).toBe('2026-02-30');
    expect(formatSettlementDayLabel('')).toBe('');
  });

  it('部品でも取り出せる（文言の組み立てを画面側で選べる）', () => {
    expect(settlementDayParts('2026-08-06')).toEqual({
      year: 2026,
      month: 8,
      day: 6,
      weekday: 4,
      weekdayLabel: '木',
    });
    expect(settlementDayParts('2026-02-30')).toBeNull();
  });

  it('weekday1 は曜日 1 文字', () => {
    expect(weekday1('2026-08-01')).toBe('土');
    expect(weekday1('2026-08-02')).toBe('日');
    expect(weekday1('abc')).toBe('');
  });

  it('曜日配列は日曜始まりの 7 文字', () => {
    expect(WEEKDAY_LABELS).toEqual(['日', '月', '火', '水', '木', '金', '土']);
  });
});
