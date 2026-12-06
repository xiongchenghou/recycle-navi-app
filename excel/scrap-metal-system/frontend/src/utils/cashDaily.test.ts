import { describe, expect, it } from 'vitest';
import {
  addCounts, isCashDailyLive, CASH_COUNT_MAX, CASH_DAILY_DENOMS, computeCashDaily, countsTotal, differenceClues, emptyCounts, miscountHints,
  parseCount, signedYen, yen,
} from './cashDaily';

// 面額: 10000 5000 1000 500 100 50 10 5 1
const init = [20, 10, 45, 6, 40, 3, 5, 0, 0];   // 200,000+50,000+45,000+3,000+4,000+150+50 = 302,200
const top = [0, 6, 20, 0, 0, 0, 0, 0, 0];       // 30,000+20,000 = 50,000

describe('枚数の入力と面額の合計', () => {
  it('面額は 9 種・大きい順', () => {
    expect([...CASH_DAILY_DENOMS]).toEqual([10000, 5000, 1000, 500, 100, 50, 10, 5, 1]);
  });
  it('合計＝面額 × 枚数の和', () => {
    expect(countsTotal(init)).toBe(302_200);
    expect(countsTotal(top)).toBe(50_000);
    expect(countsTotal(emptyCounts())).toBe(0);
  });
  it('入力の文字: 空・文字・負は 0、全角や小数点の混じりは数字だけ拾う、上限で止める', () => {
    expect(parseCount('')).toBe(0);
    expect(parseCount('abc')).toBe(0);
    expect(parseCount('-5')).toBe(5);        // 符号は拾わない（負の枚数は作れない）
    expect(parseCount('12')).toBe(12);
    expect(parseCount('１２')).toBe(12);     // 全角数字も読む（テンキーが全角のまま打たれる）
    expect(parseCount('3.9')).toBe(39);      // 小数点は数字でない＝落ちて 39（打ち間違いは画面で見える）
    expect(parseCount('9'.repeat(12))).toBe(CASH_COUNT_MAX);
  });
  it('「＋」は今の枚数に足す（負は足さない・上限で止める）', () => {
    expect(addCounts([1, 2, 3, 0, 0, 0, 0, 0, 0], [0, 6, -4, 0, 0, 0, 0, 0, 0])).toEqual([1, 8, 3, 0, 0, 0, 0, 0, 0]);
    expect(addCounts([CASH_COUNT_MAX, 0, 0, 0, 0, 0, 0, 0, 0], [5, 0, 0, 0, 0, 0, 0, 0, 0])[0]).toBe(CASH_COUNT_MAX);
  });
});

describe('日結の式（本来あるはずの額・差額）', () => {
  it('① ＋ ② － ③ ＝ 本来あるはずの額、④ － それ ＝ 差額', () => {
    const counted = [20, 12, 31, 8, 55, 4, 0, 0, 0];   // 200,000+60,000+31,000+4,000+5,500+200 = 300,700
    const f = computeCashDaily({ init, top, spent: 51_500, counted });
    expect(f.initTotal).toBe(302_200);
    expect(f.topTotal).toBe(50_000);
    expect(f.expected).toBe(300_700);
    expect(f.countedTotal).toBe(300_700);
    expect(f.difference).toBe(0);
    expect(f.status).toBe('balanced');
  });
  it('足りない（負）／多い（正）を見分ける', () => {
    const base = { init, top, spent: 51_500 };
    const short = computeCashDaily({ ...base, counted: [20, 12, 31, 8, 54, 4, 0, 0, 0] });   // 100 円少ない
    expect(short.difference).toBe(-100);
    expect(short.status).toBe('short');
    const over = computeCashDaily({ ...base, counted: [20, 12, 31, 8, 55, 4, 0, 1, 0] });    // 5 円多い
    expect(over.difference).toBe(5);
    expect(over.status).toBe('over');
  });
  it('🔴 初期資金が空（手入力していない）でも 0 として計算できる（前日の実測は読まない）', () => {
    const f = computeCashDaily({ init: emptyCounts(), top, spent: 0, counted: emptyCounts() });
    expect(f.initTotal).toBe(0);
    expect(f.expected).toBe(50_000);
    expect(f.difference).toBe(-50_000);
  });
  it('面額なしの旧データ（合計だけの初期資金）は、枚数の代わりにその合計を使う', () => {
    const f = computeCashDaily({ init: emptyCounts(), top, spent: 0, counted: emptyCounts(), initAmountOverride: 120_000 });
    expect(f.initTotal).toBe(120_000);
    expect(f.expected).toBe(170_000);
    expect(computeCashDaily({ init, top, spent: 0, counted: emptyCounts(), initAmountOverride: null }).initTotal).toBe(302_200);
  });
  it('③（払った現金）は式に入る額そのもの: 増えると本来あるはずの額が同じだけ減る', () => {
    const a = computeCashDaily({ init, top, spent: 0, counted: emptyCounts() });
    const b = computeCashDaily({ init, top, spent: 8_000, counted: emptyCounts() });
    expect(a.expected - b.expected).toBe(8_000);
  });
});

describe('差額の手がかり・表示', () => {
  it('差額 0 なら手がかりなし／0 でなければ ② → ③ → ① の順', () => {
    expect(differenceClues(0)).toEqual([]);
    expect(differenceClues(-100)).toEqual(['top', 'ledger', 'init']);
    expect(differenceClues(5)).toEqual(['top', 'ledger', 'init']);
  });
  it('円の表示', () => {
    expect(yen(21300)).toBe('¥21,300');
    expect(signedYen(0)).toBe('¥0');
    expect(signedYen(-100)).toBe('−¥100');
    expect(signedYen(5)).toBe('＋¥5');
  });
});


describe('isCashDailyLive（既定は本物・見本は ?mock=1 だけ）', () => {
  const q = (s: string) => new URLSearchParams(s);
  it('🔴 api を差し込まず、何も付けなければ本物。?mock=1 のときだけ見本', () => {
    expect(isCashDailyLive(false, q(''))).toBe(true);
    expect(isCashDailyLive(false, q('mock=1'))).toBe(false);
    expect(isCashDailyLive(false, q('live=1'))).toBe(true);
  });
  it('試験が api を差し込むときは ?live=1 のときだけ本物扱い（決算ゲートの試験）', () => {
    expect(isCashDailyLive(true, q(''))).toBe(false);
    expect(isCashDailyLive(true, q('live=1'))).toBe(true);
  });

  it('数え違いの目安: 差額が 1 種類のお金の 1〜10 枚分なら出す・最大 3 つ・符号は見ない・0 は出さない', () => {
    expect(miscountHints(0)).toEqual([]);
    expect(miscountHints(-5000)).toEqual([{ denom: 1000, pieces: 5 }, { denom: 5000, pieces: 1 }, { denom: 500, pieces: 10 }]);
    expect(miscountHints(3000)).toEqual([{ denom: 1000, pieces: 3 }, { denom: 500, pieces: 6 }]);
    expect(miscountHints(20000)).toEqual([{ denom: 5000, pieces: 4 }, { denom: 10000, pieces: 2 }]);
    expect(miscountHints(300)).toEqual([{ denom: 100, pieces: 3 }]);
    expect(miscountHints(1100)).toEqual([]);   // 100 円玉 11 枚は多すぎる
    expect(miscountHints(1234)).toEqual([]);
    expect(miscountHints(110000)).toEqual([]);
  });
});
