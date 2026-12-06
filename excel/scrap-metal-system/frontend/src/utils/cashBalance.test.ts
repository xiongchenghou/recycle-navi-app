import { describe, it, expect } from 'vitest';
import { buildBalanceView, buildCloseState, fundingTotal, buildCountDiffView } from './cashBalance';
import { hasNoCarryBaseline } from './cashBalanceStrip';
import type { DailyCashSummary, DailyCashCount } from '../types';

/**
 * 画面で一番大きい数字が毎日ウソをついていた（本番 2026-06-07 で ¥-5,566,809）。
 * 原因は「朝の入金が記録されていない日に理論残高を出していた」こと。
 */

const sum = (o: Partial<DailyCashSummary>): DailyCashSummary => ({
  date: '2026-06-07',
  totalDeposits: 0,
  totalSlipPayments: 0,
  totalExpenses: 0,
  ledgerCount: 0,
  expectedRemaining: 0,
  cashCount: null,
  ...o,
});

describe('元手', () => {
  it('前日繰越 + 当日入金', () => {
    expect(fundingTotal({ openingBalance: 300000, totalDeposits: 200000 })).toBe(500000);
  });

  it('欠落は 0 として扱う（旧バックエンドは openingBalance を返さない）', () => {
    expect(fundingTotal({ totalDeposits: 200000 })).toBe(200000);
    expect(fundingTotal({ totalDeposits: 0 })).toBe(0);
  });
});

describe('残高の見せ方', () => {
  it('元手が無い日は「残高」と名乗らせない — 数字は出すが、意味を言い直す', () => {
    const v = buildBalanceView(
      sum({ totalSlipPayments: 5566809, expectedRemaining: -5566809 }),
      false
    );
    expect(v.state).toBe('no-funding');
    // 数字は隠さない。生産の点鈔記録は 0 件なので、隠すと毎日ずっと空欄になり、
    // 本物の現金不足まで塗り潰す。直すのは値ではなく名前
    expect(v.showAmount).toBe(true);
    expect(v.amount).toBe(-5566809);
    expect(v.label).not.toBe('残高');
    expect(v.label).toBe('本日の現金の動き');
    expect(v.tone).toBe('amber');
    expect(v.message).toContain('残高');
    expect(v.message).toContain('点鈔');
  });

  it('元手があって残っていれば、そのまま残高として出す', () => {
    const v = buildBalanceView(
      sum({ openingBalance: 500000, totalDeposits: 1000000, expectedRemaining: 234567 }),
      false
    );
    expect(v.state).toBe('ok');
    expect(v.showAmount).toBe(true);
    expect(v.amount).toBe(234567);
    expect(v.tone).toBe('purple');
    expect(v.message).toBeNull();
  });

  it('元手があるのにマイナスなら赤で出し、記録漏れを疑わせる', () => {
    const v = buildBalanceView(
      sum({ totalDeposits: 100000, expectedRemaining: -50000 }),
      false
    );
    expect(v.state).toBe('negative');
    expect(v.showAmount).toBe(true);
    expect(v.tone).toBe('red');
    expect(v.message).toContain('¥100,000');
    expect(v.message).toContain('記録漏れ');
  });

  it('繰越だけでも元手として認める（入金0の日でも締まっていれば残高は出る）', () => {
    const v = buildBalanceView(
      sum({ openingBalance: 800000, expectedRemaining: 800000 }),
      false
    );
    expect(v.state).toBe('ok');
  });

  it('元手0なら動きが0でも「残高」とは呼ばない', () => {
    const v = buildBalanceView(sum({ expectedRemaining: 0 }), false);
    expect(v.state).toBe('no-funding');
    expect(v.label).toBe('本日の現金の動き');
  });

  it('「残高」を名乗るのは繰越か入金がある日だけ — 3状態を並べて確認', () => {
    const labelOf = (s: Parameters<typeof buildBalanceView>[0], r = false) =>
      buildBalanceView(s, r).label;
    expect(labelOf(sum({ expectedRemaining: -5566809 }))).toBe('本日の現金の動き');
    expect(labelOf(sum({ openingBalance: 1, expectedRemaining: -5566809 }))).toBe('残高');
    expect(labelOf(sum({ totalDeposits: 1, expectedRemaining: 100 }))).toBe('残高');
    expect(labelOf(sum({ expectedRemaining: 100 }), true)).toBe('期間純増減');
  });

  it('期間表示は「残高」を名乗らない（繰越が入らないため）', () => {
    const v = buildBalanceView(sum({ expectedRemaining: -5566809 }), true);
    expect(v.state).toBe('range');
    expect(v.label).toBe('期間純増減');
    expect(v.showAmount).toBe(true);
    expect(v.message).toContain('繰越を含まない');
  });
});

describe('締まっているか', () => {
  const count = (o: Partial<DailyCashCount>): DailyCashCount => ({
    countDate: '2026-06-07',
    yen10000: 0, yen5000: 0, yen2000: 0, yen1000: 0, yen500: 0,
    yen100: 0, yen50: 0, yen10: 0, yen5: 0, yen1: 0,
    countedTotal: 0, expectedTotal: 0, difference: 0,
    closedBy: '四本松 誠', closedAt: '2026-06-07T19:30:00', notes: '',
    ...o,
  });

  it('点鈔が無ければ未締め — 毎日必須なので黙って通さない', () => {
    expect(buildCloseState(sum({}))).toMatchObject({ closed: false, label: '未締め', tone: 'amber' });
    expect(buildCloseState(null).closed).toBe(false);
  });

  it('ぴったり合っていれば差額なしと言う', () => {
    // 繰越の基準（前日の実測）がある日。差額はこの前提でのみ意味を持つ
    const s = buildCloseState(sum({
      openingBalanceDate: '2026-06-06', openingBalance: 500000,
      cashCount: count({ countedTotal: 500000, expectedTotal: 500000 }),
    }));
    expect(s).toMatchObject({ closed: true, tone: 'emerald', difference: 0 });
    expect(s.label).toContain('差額なし');
  });

  it('多い/少ないは符号つきで出す（どちらへズレたかが対処を変える）', () => {
    const withCarry = (counted: number) => sum({
      openingBalanceDate: '2026-06-06', openingBalance: 500000,
      cashCount: count({ countedTotal: counted, expectedTotal: 500000 }),
    });
    expect(buildCloseState(withCarry(501000)).label).toContain('+¥1,000');
    expect(buildCloseState(withCarry(499000)).label).toContain('-¥1,000');
  });
});

describe('繰越の基準が無い日（初回の点鈔）', () => {
  /**
   * 本番の daily_cash_counts は0行なので、**最初の点鈔日は必ずこの状態**。
   * 理論残高は繰越0からの出入りの差でしかなく、実測との引き算は
   * 比べる相手が無い。ここで差額を出すと数百万の偽アラームが初日に出る。
   * 帯・ヘッダーバッジ・赤い差額警告が別々に判定すると同じ画面で矛盾するので、
   * 判定は hasNoCarryBaseline 1本に寄せてある。
   */
  const count = (o: Partial<DailyCashCount>): DailyCashCount => ({
    countDate: '2026-06-07',
    yen10000: 0, yen5000: 0, yen2000: 0, yen1000: 0, yen500: 0,
    yen100: 0, yen50: 0, yen10: 0, yen5: 0, yen1: 0,
    countedTotal: 0, expectedTotal: 0, difference: 0,
    closedBy: '四本松 誠', closedAt: '2026-06-07T19:30:00', notes: '',
    ...o,
  });

  it('基準が無い日は差額を名乗らず「本日が繰越の基準」と出す', () => {
    const s = buildCloseState(sum({
      cashCount: count({ countedTotal: 1_864_700, expectedTotal: -5_566_809 }),
    }));
    expect(s.closed).toBe(true);
    expect(s.difference).toBeNull();
    expect(s.label).toContain('繰越の基準');
    expect(s.label).not.toContain('差額');
  });

  it('繰越日付があれば従来どおり差額を出す', () => {
    const s = buildCloseState(sum({
      openingBalanceDate: '2026-06-06',
      openingBalance: 1_240_000,
      cashCount: count({ countedTotal: 501_000, expectedTotal: 500_000 }),
    }));
    expect(s.difference).toBe(1000);
    expect(s.label).toContain('+¥1,000');
  });

  it('繰越金額だけでも基準として認める（日付フィールドが欠落しても額が乗っていれば）', () => {
    const s = buildCloseState(sum({
      openingBalance: 800_000,
      cashCount: count({ countedTotal: 800_000, expectedTotal: 800_000 }),
    }));
    expect(s.difference).toBe(0);
  });

  it('判定は hasNoCarryBaseline 1本 — 帯と同じ答えを返す', () => {
    expect(hasNoCarryBaseline(sum({}))).toBe(true);
    expect(hasNoCarryBaseline(sum({ openingBalanceDate: '2026-06-06' }))).toBe(false);
    expect(hasNoCarryBaseline(sum({ openingBalance: 1 }))).toBe(false);
    expect(hasNoCarryBaseline(null)).toBe(true);
  });
});

/**
 * 本番の理論残高は数百万〜千万円規模。画面を開いた直後は一枚も数えていないので
 * 実測 0 で、そのまま引くと 差額 = −理論残高 になる。毎日必ず巨大な赤が先に出れば、
 * 操作員は赤を見なくなる — 本物の差額が来た日に効かなくなるのが一番の損。
 * ローカルで実際に開いたら 差額 −¥15,358,699「差額があります」が出ていた。
 */
describe('buildCountDiffView — 差額を出してよい状態か', () => {
  const base = { isRangeMode: false, hasNoBaseline: false, countedTotal: 0, expectedRemaining: 15_358_699 };

  it('数える前は差額を出さない（−1,535万の偽アラームを止める）', () => {
    const v = buildCountDiffView(base);
    expect(v.state).toBe('not-counted');
    expect(v.showDifference).toBe(false);
    expect(v.difference).toBeNull();
    expect(v.tone).toBe('neutral');
    expect(v.message).toContain('金種を入力すると');
  });

  it('足りない方向は赤 — 現金不足か記録漏れなので人が調べる', () => {
    const v = buildCountDiffView({ ...base, countedTotal: 15_000_000 });
    expect(v.state).toBe('short');
    expect(v.difference).toBe(-358_699);
    expect(v.tone).toBe('red');
  });

  it('多い方向は琥珀 — 記録し忘れた補充の可能性が高い（1クリック補録の入口）', () => {
    // 鞄から ¥48,000 足したのに記録を忘れた日: 実測が理論より多く出る。
    // 赤の同色で「差額があります」とだけ出すと、忘れた本人には原因が分からない
    const v = buildCountDiffView({ ...base, countedTotal: 15_406_699 });
    expect(v.state).toBe('over');
    expect(v.difference).toBe(48_000);
    expect(v.tone).toBe('amber');
    expect(v.message).toContain('補充');
  });

  it('ぴったりなら緑で差額なし', () => {
    const v = buildCountDiffView({ ...base, countedTotal: 15_358_699 });
    expect(v.state).toBe('match');
    expect(v.difference).toBe(0);
    expect(v.tone).toBe('green');
  });

  it('期間表示は単日の金種と突き合わせられないので伏せる（最優先）', () => {
    const v = buildCountDiffView({ ...base, isRangeMode: true, countedTotal: 15_358_699 });
    expect(v.state).toBe('range');
    expect(v.showDifference).toBe(false);
  });

  it('繰越の基準が無い日は比べる相手がいない（未計数より優先）', () => {
    const v = buildCountDiffView({ ...base, hasNoBaseline: true, countedTotal: 0 });
    expect(v.state).toBe('no-baseline');
    expect(v.message).toContain('繰越の基準');
  });

  it('伏せるときは必ず理由を出す（「—」だけにしない）', () => {
    for (const args of [
      { ...base },
      { ...base, isRangeMode: true },
      { ...base, hasNoBaseline: true },
    ]) {
      const v = buildCountDiffView(args);
      expect(v.showDifference).toBe(false);
      expect(v.message).toBeTruthy();
    }
  });
});
