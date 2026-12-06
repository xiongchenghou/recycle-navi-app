import { describe, it, expect } from 'vitest';
import type { CashFormulaTerms } from './cashFormulaTerms';
import type { CashDayStatus } from './cashDayStatus';
import { verifyDay, type SavedCashCount } from './dailySettlementVerify';

function termsOf(over: Partial<CashFormulaTerms> = {}): CashFormulaTerms {
  const terms: CashFormulaTerms = {
    opening: 1_000_000,
    deposits: 500_000,
    cashSlipPayments: 300_000,
    nonCashSlipPayments: 0,
    cashPayablePayments: 0,
    expected: 1_200_000,
    showDepositTerm: true,
    showPayableTerm: false,
    hasBaseline: true,
    carryStale: false,
    comparable: true,
    ...over,
  };
  // comparable は合成値。個別に指定していなければ本体と同じ規則で合わせる
  if (over.comparable === undefined) {
    terms.comparable = terms.hasBaseline && !terms.carryStale;
  }
  return terms;
}

const closedStatus = (expected: number, counted: number): CashDayStatus => ({
  kind: 'closed',
  closedAt: '2026-09-01T18:30:00',
  closedBy: '大王',
  counted,
  expected,
  difference: counted - expected,
});

const saved = (over: Partial<SavedCashCount> = {}): SavedCashCount => ({
  expectedTotal: 1_200_000,
  countedTotal: 1_199_800,
  difference: -200,
  ...over,
});

describe('verifyDay — 未締めの日（ライブの実測から出す）', () => {
  it('実測が理論より多ければ over', () => {
    const r = verifyDay({
      terms: termsOf(),
      status: { kind: 'open' },
      cashCount: null,
      liveCounted: 1_200_200,
    });
    expect(r.fromSaved).toBe(false);
    expect(r.expected).toBe(1_200_000);
    expect(r.counted).toBe(1_200_200);
    expect(r.difference).toBe(200);
    expect(r.tone).toBe('over');
    expect(r.stale).toBe(false);
    expect(r.savedExpected).toBeNull();
    expect(r.currentExpected).toBe(1_200_000);
  });

  it('実測が理論より少なければ short', () => {
    const r = verifyDay({
      terms: termsOf(),
      status: { kind: 'open' },
      cashCount: null,
      liveCounted: 1_199_800,
    });
    expect(r.difference).toBe(-200);
    expect(r.tone).toBe('short');
  });

  it('ぴったりなら match（差額 0 は null とは違う）', () => {
    const r = verifyDay({
      terms: termsOf(),
      status: { kind: 'open' },
      cashCount: null,
      liveCounted: 1_200_000,
    });
    expect(r.difference).toBe(0);
    expect(r.tone).toBe('match');
  });

  it('実測未入力（null）は差額を出さない', () => {
    const r = verifyDay({
      terms: termsOf(),
      status: { kind: 'open' },
      cashCount: null,
      liveCounted: null,
    });
    expect(r.counted).toBeNull();
    expect(r.difference).toBeNull();
    expect(r.tone).toBe('unknown');
    expect(r.fromSaved).toBe(false);
  });
});

describe('verifyDay — 締め済みの日（保存値から描く）', () => {
  it('理論・実測・差額をすべて保存値から返す', () => {
    const r = verifyDay({
      terms: termsOf(),
      status: closedStatus(1_200_000, 1_199_800),
      cashCount: saved(),
      liveCounted: 999,
    });
    expect(r.fromSaved).toBe(true);
    expect(r.expected).toBe(1_200_000);
    expect(r.counted).toBe(1_199_800);
    expect(r.difference).toBe(-200);
    expect(r.tone).toBe('short');
    expect(r.stale).toBe(false);
  });

  it('締めた後に伝票が動いても保存値は動かない（画面上で式が閉じる）', () => {
    const r = verifyDay({
      // ライブの理論残高だけが 90万に動いた
      terms: termsOf({ expected: 900_000 }),
      status: {
        kind: 'closed-stale',
        closedAt: '2026-09-01T18:30:00',
        savedExpected: 1_200_000,
        currentExpected: 900_000,
      },
      cashCount: saved(),
      liveCounted: null,
    });
    expect(r.fromSaved).toBe(true);
    expect(r.stale).toBe(true);
    expect(r.expected).toBe(1_200_000); // 保存値
    expect(r.counted).toBe(1_199_800);
    expect(r.difference).toBe(-200);
    // staleDetail 用に「締め時点」と「現在」の両方が取れる
    expect(r.savedExpected).toBe(1_200_000);
    expect(r.currentExpected).toBe(900_000);
  });

  it('差額 0 で締めた日は match', () => {
    const r = verifyDay({
      terms: termsOf({ expected: 1_633_185 }),
      status: closedStatus(1_633_185, 1_633_185),
      cashCount: saved({ expectedTotal: 1_633_185, countedTotal: 1_633_185, difference: 0 }),
      liveCounted: null,
    });
    expect(r.tone).toBe('match');
    expect(r.difference).toBe(0);
    expect(r.fromSaved).toBe(true);
    expect(r.stale).toBe(false);
  });
});

describe('verifyDay — 繰越の基準が無い日（オーナー裁定 2026-09-02: 差額を計算しない）', () => {
  it('未締めなら差額 null・tone=unknown（実測を入れても出さない）', () => {
    const r = verifyDay({
      terms: termsOf({ opening: 0, hasBaseline: false, expected: -2_640_187 }),
      status: { kind: 'open' },
      cashCount: null,
      liveCounted: 1_000_000,
    });
    expect(r.difference).toBeNull();
    expect(r.tone).toBe('unknown');
    // 事実として存在する数字は出す
    expect(r.expected).toBe(-2_640_187);
    expect(r.counted).toBe(1_000_000);
  });

  it('本番 2026-09-01 の形でも巨大な偽の赤字を出さない', () => {
    const r = verifyDay({
      terms: termsOf({
        opening: 0,
        deposits: 0,
        cashSlipPayments: 2_640_187,
        hasBaseline: false,
        expected: -2_640_187,
        showDepositTerm: false,
      }),
      status: { kind: 'open' },
      cashCount: null,
      liveCounted: null,
    });
    expect(r.difference).toBeNull();
    expect(r.tone).toBe('unknown');
  });

  it('締め済みでも差額は出さない（保存値の expected/counted は出す）', () => {
    const r = verifyDay({
      terms: termsOf({ opening: 0, hasBaseline: false, expected: 115 }),
      status: closedStatus(115, 1_633_185),
      cashCount: saved({ expectedTotal: 115, countedTotal: 1_633_185, difference: 1_633_070 }),
      liveCounted: null,
    });
    expect(r.fromSaved).toBe(true);
    expect(r.expected).toBe(115);
    expect(r.counted).toBe(1_633_185);
    expect(r.difference).toBeNull();
    expect(r.tone).toBe('unknown');
  });
});

describe('verifyDay — 状態の判定元', () => {
  it('status が null なら cashCount の有無で締め済みを決め、stale も自前で判定する', () => {
    const notStale = verifyDay({
      terms: termsOf(),
      status: null,
      cashCount: saved(),
      liveCounted: null,
    });
    expect(notStale.fromSaved).toBe(true);
    expect(notStale.stale).toBe(false);

    const stale = verifyDay({
      terms: termsOf({ expected: 900_000 }),
      status: null,
      cashCount: saved(),
      liveCounted: null,
    });
    expect(stale.fromSaved).toBe(true);
    expect(stale.stale).toBe(true);
    expect(stale.expected).toBe(1_200_000);
    expect(stale.currentExpected).toBe(900_000);
  });

  it('status が null で cashCount も無ければ未締め', () => {
    const r = verifyDay({ terms: termsOf(), status: null, cashCount: null, liveCounted: 1_200_000 });
    expect(r.fromSaved).toBe(false);
    expect(r.difference).toBe(0);
  });

  it('締め済みの status なのに保存値が来ていなければ未締めに倒す（NaN を描かない）', () => {
    const r = verifyDay({
      terms: termsOf(),
      status: closedStatus(1_200_000, 1_199_800),
      cashCount: null,
      liveCounted: 1_199_000,
    });
    expect(r.fromSaved).toBe(false);
    expect(r.expected).toBe(1_200_000);
    expect(r.counted).toBe(1_199_000);
    expect(r.difference).toBe(-1_000);
  });

  it('期間モードの status は締め済みにしない', () => {
    const r = verifyDay({
      terms: termsOf({ hasBaseline: false }),
      status: { kind: 'range' },
      cashCount: saved(),
      liveCounted: null,
    });
    expect(r.fromSaved).toBe(false);
    expect(r.difference).toBeNull();
    expect(r.tone).toBe('unknown');
  });
});

describe('verifyDay — 締め忘れの日がある繰越（裁定3の射程）', () => {
  it('締め忘れがあれば実測を入れても差額を出さない', () => {
    const r = verifyDay({
      terms: termsOf({ carryStale: true, expected: 1_133_185 }),
      status: null,
      cashCount: null,
      liveCounted: 130_000,
    });

    // 素朴に引くと -¥1,003,185。現金は1円も消えていないのにこれを赤で出すのが事故
    expect(r.difference).toBeNull();
    expect(r.tone).toBe('unknown');
    expect(r.baseline).toBe('stale');
    // 実測そのものは事実として出す
    expect(r.counted).toBe(130_000);
  });

  it('締め忘れの日は締め済みでも保存差額を出さない', () => {
    const r = verifyDay({
      terms: termsOf({ carryStale: true }),
      status: closedStatus(1_200_000, 1_199_800),
      cashCount: saved(),
      liveCounted: null,
    });

    expect(r.difference).toBeNull();
    expect(r.baseline).toBe('stale');
  });

  it('基準の状態を取り違えない（none / stale / ok）', () => {
    expect(verifyDay({
      terms: termsOf({ hasBaseline: false }), status: null, cashCount: null, liveCounted: 1,
    }).baseline).toBe('none');
    expect(verifyDay({
      terms: termsOf({ carryStale: true }), status: null, cashCount: null, liveCounted: 1,
    }).baseline).toBe('stale');
    expect(verifyDay({
      terms: termsOf(), status: null, cashCount: null, liveCounted: 1,
    }).baseline).toBe('ok');
  });
});

describe('verifyDay — 手で決めた開始残高（Q-20260926-16）', () => {
  it('締め忘れがあっても手で決めた日は差額を出し、「差額は出しません」とは言わない', () => {
    const r = verifyDay({
      terms: termsOf({ carryStale: true, comparable: true, expected: 1_200_000 }),
      status: null,
      cashCount: null,
      liveCounted: 1_199_800,
    });
    expect(r.difference).toBe(-200);
    expect(r.baseline).toBe('ok');
  });
});
