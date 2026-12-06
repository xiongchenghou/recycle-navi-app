import { describe, expect, it } from 'vitest';
import {
  carryOverOpening, countedMiscountHints, openingFollowUp, cashDayNav, cashInputsLocked, cashLoadFailure, cashMonthStrip, countedForView, dateForMonth, httpStatusOf, isIsoDate,
  calcBarFigures, clockTime, isLegacyReenter, isWriteRetired, liveSettleBlocked, resolveCashDate, settlePrecheck, shiftDate, stampStep,
} from './cashDailyPage';
import { computeCashDaily, emptyCounts } from './cashDaily';
import type { CashClosed } from '../types/cashDaily';

const TODAY = '2026-10-15';

describe('日付の移動（旧日結 ②③）', () => {
  it('URL の日付: 正しくて今日以前ならそれ、壊れている・実在しない・未来なら今日', () => {
    expect(resolveCashDate('2026-10-01', TODAY)).toBe('2026-10-01');
    expect(resolveCashDate('2026-10-16', TODAY)).toBe(TODAY);
    expect(resolveCashDate('2026-02-30', TODAY)).toBe(TODAY);
    expect(resolveCashDate('abc', TODAY)).toBe(TODAY);
    expect(resolveCashDate(null, TODAY)).toBe(TODAY);
    expect(isIsoDate('2024-02-29')).toBe(true);
  });

  it('前日・翌日は月と年をまたぐ。今日の翌日は無い・今日なら isToday', () => {
    expect(shiftDate('2026-01-01', -1)).toBe('2025-12-31');
    expect(shiftDate('2026-02-28', 1)).toBe('2026-03-01');
    expect(cashDayNav('2026-09-30', TODAY)).toEqual({ prev: '2026-09-29', next: '2026-10-01', isToday: false, isPast: true });
    expect(cashDayNav(TODAY, TODAY)).toEqual({ prev: '2026-10-14', next: null, isToday: true, isPast: false });
  });

  it('日付条は選んだ日の月の全日。未来日・今日・選んだ日・曜日', () => {
    const strip = cashMonthStrip('2026-10-03', TODAY);
    expect(strip).toHaveLength(31);
    expect(strip[0]).toMatchObject({ date: '2026-10-01', weekday: 4, future: false, selected: false });
    expect(strip[2].selected).toBe(true);
    expect(strip[14]).toMatchObject({ today: true, future: false });
    expect(strip[15].future).toBe(true);
    expect(cashMonthStrip('2026-02-10', TODAY)).toHaveLength(28);
  });

  it('月を選ぶ: 今月以降は今日、過去の月はその月の末日', () => {
    expect(dateForMonth('2026-10', TODAY)).toBe(TODAY);
    expect(dateForMonth('2026-11', TODAY)).toBe(TODAY);
    expect(dateForMonth('2026-09', TODAY)).toBe('2026-09-30');
    expect(dateForMonth('2024-02', TODAY)).toBe('2024-02-29');
    expect(dateForMonth('', TODAY)).toBe(TODAY);
  });
});

describe('読み書きの門（旧日結 ①⑭）', () => {
  it('409 は「盲点検中で見せられない」警告、他は失敗。410 は書き込み退役', () => {
    expect(httpStatusOf({ response: { status: 409 } })).toBe(409);
    expect(httpStatusOf(new Error('x'))).toBeNull();
    expect(cashLoadFailure({ response: { status: 409 } })).toBe('read-blocked');
    expect(cashLoadFailure({ response: { status: 500 } })).toBe('error');
    expect(cashLoadFailure(new Error('network'))).toBe('error');
    expect(isWriteRetired({ response: { status: 410 } })).toBe(true);
    expect(isWriteRetired({ response: { status: 409 } })).toBe(false);
  });

  it('🔴 退役なら全部止める。決算済みでも ①② は直せる（v3）・④ は入れ直し中だけ開ける', () => {
    const closed = { closedAt: '2026-10-14T18:00:00', closedBy: 'x', countedTotal: 1, formulaVersion: 2 } as CashClosed;
    expect(cashInputsLocked(null, false, false)).toEqual({ opening: false, counted: false });
    expect(cashInputsLocked(closed, false, false)).toEqual({ opening: false, counted: true });
    expect(cashInputsLocked(closed, true, false)).toEqual({ opening: false, counted: false });
    expect(cashInputsLocked(null, false, true)).toEqual({ opening: true, counted: true });
  });
});

describe('決算の前提と決算済みの表示（旧日結 ⑫⑬）', () => {
  it('数えた合計が 0 以下なら決算させない', () => {
    expect(settlePrecheck(0)).toBe('counted-empty');
    expect(settlePrecheck(-1)).toBe('counted-empty');
    expect(settlePrecheck(1)).toBeNull();
  });

  it('🔴 決算済みの日は ④ に保存された枚数を出す（草稿は決算で消えるので、草稿を出すと空になる）', () => {
    const draft = emptyCounts();
    const closed = {
      closedAt: '2026-10-14T18:00:00', closedBy: 'x', countedTotal: 15000, formulaVersion: 2,
      denominations: { yen10000: 1, yen5000: 1, yen1000: 0, yen500: 0, yen100: 0, yen50: 0, yen10: 0, yen5: 0, yen1: 0 },
    } as CashClosed;
    expect(countedForView(closed, false, draft).slice(0, 2)).toEqual([1, 1]);
    expect(countedForView(closed, true, [0, 0, 3, 0, 0, 0, 0, 0, 0])[2]).toBe(3);
    expect(countedForView(null, false, draft)).toBe(draft);
    expect(countedForView({ ...closed, denominations: undefined }, false, draft)).toEqual(emptyCounts());
  });
});

describe('計算条の数字と決算の門（#867 Codex P1・#875）', () => {
  // 決算の後に出納帳が 1 件（¥8,000）増えた日。今の式だと expected が 8,000 下がり差額が +8,000 に見える
  const live = computeCashDaily({ init: [3, 0, 0, 0, 0, 0, 0, 0, 0], top: [2, 0, 0, 0, 0, 0, 0, 0, 0], spent: 18000, counted: [3, 0, 0, 0, 0, 0, 0, 0, 0] });
  const closed = {
    closedAt: '2026-10-14T18:00:00', closedBy: 'x', countedTotal: 30000, formulaVersion: 2,
    components: { opening: 30000, midDeposits: 20000, purchaseSpent: 10000, expected: 40000, difference: -10000 },
  } as CashClosed;
  const v2 = { formulaVersion: 2 as const, expectedRemaining: 32000 };

  it('🔴 決算済み（入れ直し中でない）は保存した組成項で出し、今の式で描き直さない', () => {
    expect(live.difference).toBe(-2000);
    const f = calcBarFigures(closed, false, live, v2);
    expect([f.initTotal, f.topTotal, f.spent, f.expected, f.countedTotal, f.difference]).toEqual([30000, 20000, 10000, 40000, 30000, -10000]);
    expect(f.status).toBe('short');
  });

  it('新式の日の入れ直し・未決算は今の式', () => {
    expect(calcBarFigures(closed, true, live, v2)).toBe(live);
    expect(calcBarFigures(null, false, live, v2)).toBe(live);
  });

  it('旧式の行は保存の無い項（null）だけ今の値で埋める。expected・差額は記録どおり', () => {
    const v1 = { ...closed, formulaVersion: 1, components: { opening: 30000, midDeposits: null, purchaseSpent: null, expected: 41000, difference: -11000 } } as unknown as CashClosed;
    const f = calcBarFigures(v1, false, live, { formulaVersion: 1, expectedRemaining: 41000 });
    expect([f.initTotal, f.topTotal, f.spent, f.expected, f.difference]).toEqual([30000, 20000, 18000, 41000, -11000]);
  });

  it('🔴 旧式で決算した日の入れ直しは、サーバの旧式 expected で差額を出す（新式で組み直さない）', () => {
    const v1 = { ...closed, formulaVersion: 1 } as CashClosed;
    const f = calcBarFigures(v1, true, live, { formulaVersion: 1, expectedRemaining: 30000 });
    expect([f.expected, f.countedTotal, f.difference, f.status]).toEqual([30000, 30000, 0, 'balanced']);
  });

  it('🔴 決算の門: 新式が動いていない日は止める。旧式で決算した日の入れ直しだけ通す。見本は止めない', () => {
    const v1 = { ...closed, formulaVersion: 1 } as CashClosed;
    expect(liveSettleBlocked(true, v2, null, false)).toBe(false);
    expect(liveSettleBlocked(true, { formulaVersion: 1 }, null, false)).toBe(true);
    expect(liveSettleBlocked(true, { formulaVersion: 1 }, v1, false)).toBe(true);
    expect(liveSettleBlocked(true, { formulaVersion: 1 }, v1, true)).toBe(false);
    expect(liveSettleBlocked(true, null, null, false)).toBe(true);
    expect(liveSettleBlocked(false, { formulaVersion: 1 }, null, false)).toBe(false);
    // v3（伝票合計・印紙代は決算時に取り出す）も新式として通す（2026-10-18）
    expect(liveSettleBlocked(true, { formulaVersion: 3 }, null, false)).toBe(false);
  });

  it('🔴 v3: 決算の後に修正がある日は今の数字で計算し直す（④ は保存値のまま）。修正が無ければ決算時の値', () => {
    const changed = { ...v2, postCloseChanges: { count: 1, lastAt: '2026-10-14T19:00:00' } };
    const f = calcBarFigures(closed, false, live, changed);
    expect([f.initTotal, f.topTotal, f.spent, f.expected, f.countedTotal, f.difference]).toEqual([30000, 20000, 18000, 32000, 30000, -2000]);
    // 修正 0 件（ただの再読込）は決算時の値のまま
    const same = calcBarFigures(closed, false, live, { ...v2, postCloseChanges: { count: 0, lastAt: null } });
    expect([same.expected, same.difference]).toEqual([40000, -10000]);
  });

  it('🔴 Q: 旧式（v1）で決算し何も直していない日は決算時の値。直した日はサーバの旧式 expected で計算し直す', () => {
    const v1 = { ...closed, formulaVersion: 1, components: { opening: 30000, midDeposits: null, purchaseSpent: null, expected: 41000, difference: -11000 } } as unknown as CashClosed;
    const none = calcBarFigures(v1, false, live, { formulaVersion: 1, expectedRemaining: 41000, postCloseChanges: { count: 0, lastAt: null } });
    expect([none.expected, none.countedTotal, none.difference]).toEqual([41000, 30000, -11000]);
    const edited = calcBarFigures(v1, false, live, { formulaVersion: 1, expectedRemaining: 36000, postCloseChanges: { count: 2, lastAt: '2026-10-14T19:00:00' } });
    expect([edited.expected, edited.countedTotal, edited.difference]).toEqual([36000, 30000, -6000]);
  });

  it('旧式日の入れ直しと見なすのは、記録が旧式で、サーバもその日を旧式で読んでいるときだけ', () => {
    const v1 = { ...closed, formulaVersion: 1 } as CashClosed;
    expect(isLegacyReenter(v1, true, { formulaVersion: 1 })).toBe(true);
    expect(isLegacyReenter(v1, true, { formulaVersion: 2 })).toBe(false);   // サーバが新式で読む日は新式の expected
    expect(isLegacyReenter(v1, true, null)).toBe(false);
    expect(isLegacyReenter(v1, false, { formulaVersion: 1 })).toBe(false);
    expect(isLegacyReenter(closed, true, { formulaVersion: 1 })).toBe(false);
    const f = calcBarFigures(v1, true, live, { formulaVersion: 2, expectedRemaining: 99999 });
    expect(f).toBe(live);
  });
});

describe('時刻の表示', () => {
  it('契約の HH:mm も、本番後端の日時も HH:mm に揃える', () => {
    expect(clockTime('09:05')).toBe('09:05');
    expect(clockTime('2026-10-09T18:13:53.475805')).toBe('18:13');
    expect(clockTime('2026-10-09 08:11:06')).toBe('08:11');
    expect(clockTime(null)).toBe('');
    expect(clockTime('abc')).toBe('');
  });
});

describe('① の「この金額にする」（v3 ケース B）', () => {
  const denoms = { yen10000: 4, yen5000: 0, yen1000: 2, yen500: 0, yen100: 3, yen50: 0, yen10: 0, yen5: 0, yen1: 0 };
  const manual = { amount: 32300, source: 'MANUAL' as const, hasDenominations: true,
    referenceCarried: 42300, referenceCarriedDate: '2026-10-15', referenceCarriedDenominations: denoms, carriedAtSet: 32300, carriedFromAtSet: '2026-10-15' };
  it('決めた後に前の日の残りが変わり、いまの ① と違えば、その枚数・額・日を返す', () => {
    expect(openingFollowUp({ opening: manual }, 32300)).toEqual({ counts: [4, 0, 2, 0, 3, 0, 0, 0, 0], amount: 42300, fromDate: '2026-10-15' });
  });
  it('間の日が決算された（日が違う）ときも返す。決めた時に結算が無かった（控えが null・無し）ときも返す', () => {
    expect(openingFollowUp({ opening: { ...manual, referenceCarried: 32300, referenceCarriedDate: '2026-10-16' } }, 30000)).not.toBeNull();
    expect(openingFollowUp({ opening: { ...manual, carriedAtSet: null, carriedFromAtSet: null } }, 32300)).not.toBeNull();
    expect(openingFollowUp({ opening: { ...manual, carriedAtSet: undefined, carriedFromAtSet: undefined } }, 32300)).not.toBeNull();
  });
  it('前の日が変わっていない・いまの ① が既に同じ額・未填（EMPTY）・面額が来ない とき は返さない', () => {
    expect(openingFollowUp({ opening: { ...manual, referenceCarried: 32300 } }, 30000)).toBeNull();
    expect(openingFollowUp({ opening: manual }, 42300)).toBeNull();
    expect(openingFollowUp({ opening: { ...manual, source: 'EMPTY' } }, 0)).toBeNull();
    expect(openingFollowUp({ opening: { ...manual, referenceCarriedDenominations: undefined } }, 32300)).toBeNull();
    expect(openingFollowUp(null, 0)).toBeNull();
  });
});

describe('① 初期資金に前回の結算の残りを写す（10-16 大王「头天晚上剩下的钱」）', () => {
  const denoms = { yen10000: 3, yen5000: 0, yen1000: 2, yen500: 0, yen100: 3, yen50: 0, yen10: 0, yen5: 0, yen1: 0 };
  const empty = { amount: 0, source: 'EMPTY' as const, hasDenominations: false };
  const carried = { ...empty, referenceCarried: 32300, referenceCarriedDate: '2026-10-15', referenceCarriedDenominations: denoms };

  it('未填（EMPTY）で前回の結算に面額があれば、その枚数と結算の日を返す', () => {
    expect(carryOverOpening({ opening: carried })).toEqual({ counts: [3, 0, 2, 0, 3, 0, 0, 0, 0], fromDate: '2026-10-15' });
  });
  it('数日空いても、サーバが返した「最も近い結算」の日をそのまま使う', () => {
    expect(carryOverOpening({ opening: { ...carried, referenceCarriedDate: '2026-10-11' } })?.fromDate).toBe('2026-10-11');
  });
  it('手で入れた初期資金（MANUAL）は上書きしない', () => {
    expect(carryOverOpening({ opening: { ...carried, source: 'MANUAL', amount: 1000, hasDenominations: true } })).toBeNull();
  });
  it('一度も結算していなければ空のまま', () => {
    expect(carryOverOpening({ opening: empty })).toBeNull();
    expect(carryOverOpening(null)).toBeNull();
  });
  it('前回の結算に面額が無い（旧データ）・全部 0 なら写さない', () => {
    expect(carryOverOpening({ opening: { ...carried, referenceCarriedDenominations: undefined } })).toBeNull();
    expect(carryOverOpening({ opening: { ...carried, referenceCarriedDenominations: { ...denoms, yen10000: 0, yen1000: 0, yen100: 0 } } })).toBeNull();
  });
  it('決算済みの日は写さない（決算した値を出す）', () => {
    const closed = { closedAt: 'x', closedBy: 'x', countedTotal: 1, formulaVersion: 2 } as CashClosed;
    expect(carryOverOpening({ opening: carried, closed })).toBeNull();
  });

  it('数え違いの目安は ④ に見えている合計で止める: 空（0）なら差額があっても出さない／旧い結算で表が空でも出さない', () => {
    expect(countedMiscountHints(0, -3000)).toEqual([]);
    expect(countedMiscountHints(25000, -3000)).toEqual([{ denom: 1000, pieces: 3 }, { denom: 500, pieces: 6 }]);
    expect(countedMiscountHints(25000, 0)).toEqual([]);
  });
});

describe('v3 ④ STEP 1「印紙代を取り出す」の状態（大王 2026-10-18）', () => {
  const base = { formulaVersion: 3 as const, stampDeductionTotal: 400, stampCount: 2 };
  const closedV3 = (stamp?: CashClosed['stamp']) =>
    ({ closedAt: '', closedBy: '', countedTotal: 0, formulaVersion: 3, components: { opening: 0, midDeposits: 0, purchaseSpent: 0, expected: 0, difference: 0 }, ...(stamp ? { stamp } : {}) }) as CashClosed;

  it('旧い計算（v2 以下・欠落）の日は出さない', () => {
    expect(stampStep({ ...base, formulaVersion: 2 }, null, false)).toEqual({ kind: 'off' });
    expect(stampStep(null, null, false)).toEqual({ kind: 'off' });
  });
  it('印紙代の無い日は「なし」、未記録は todo、今の額で記録済みは done、額が変わった記録は todo に戻る', () => {
    expect(stampStep({ ...base, stampDeductionTotal: 0, stampCount: 0 }, null, false)).toEqual({ kind: 'none' });
    expect(stampStep(base, null, false)).toEqual({ kind: 'todo', total: 400, count: 2 });
    const out = { amount: 400, count: 2, takenBy: '田中', takenAt: 'x', current: true };
    expect(stampStep({ ...base, stampOut: out }, null, false)).toEqual({ kind: 'done', total: 400, count: 2 });
    expect(stampStep({ ...base, stampOut: { ...out, current: false } }, null, false)).toEqual({ kind: 'todo', total: 400, count: 2 });
  });
  it('決算済みの日は決算した時の記録（今の印紙代ではない）。入れ直し中は今の状態', () => {
    const c = closedV3({ total: 200, count: 1, takenBy: '田中', takenAt: 'x' });
    expect(stampStep(base, c, false)).toEqual({ kind: 'settled', total: 200, count: 1 });
    expect(stampStep(base, closedV3(), false)).toEqual({ kind: 'none' });
    expect(stampStep(base, c, true)).toEqual({ kind: 'todo', total: 400, count: 2 });
  });
});
