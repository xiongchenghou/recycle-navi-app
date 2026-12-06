import { describe, it, expect } from 'vitest';
import {
  DENOMINATIONS, DEPOSIT_TYPES, emptySheetInput, parseSheets, amountOfSheets,
  totalAmount, totalSheets, stepSheets, describeSheets,
  toCountPayload, toSheetInput, toCountRecord, describeCounts, depositBreakdownLines, depositEditPayload,
  isLegacyDepositWithoutBreakdown, emptySheetInput as emptySheets, type SheetInput,
} from './denominations';

/**
 * 入力は「枚数」。現場の頭の中がそのまま枚数なので、束数を暗算させない。
 * 束は入力から外し、打った枚数の隣に換算を出すだけにしてある。
 */

const set = (patch: Partial<Record<string, string>>): SheetInput => {
  const s = emptySheetInput();
  for (const [k, v] of Object.entries(patch)) {
    s[k as keyof SheetInput] = v ?? '';
  }
  return s;
};

describe('帯封の単位（表示のための派生。入力では使わない）', () => {
  it('紙幣は 100 枚 1 束、硬貨は 50 枚 1 本', () => {
    for (const d of DENOMINATIONS) {
      expect(d.bundleSize).toBe(d.kind === 'bill' ? 100 : 50);
      expect(d.bundleUnit).toBe(d.kind === 'bill' ? '束' : '本');
    }
  });

  it('額面は大きい順に並ぶ（画面の並びがそのまま金庫の並び）', () => {
    const values = DENOMINATIONS.map((d) => d.value);
    expect(values).toEqual([...values].sort((a, b) => b - a));
  });
});

describe('枚数 → 金額', () => {
  it('1万円札 100枚 = ¥1,000,000', () => {
    expect(amountOfSheets(DENOMINATIONS[0], '100')).toBe(1_000_000);
  });

  it('500円玉 50枚 = ¥25,000', () => {
    const d = DENOMINATIONS.find((x) => x.key === 'yen500')!;
    expect(amountOfSheets(d, '50')).toBe(25_000);
  });

  it('半端な枚数もそのまま（89枚を「0束89枚」と言い換えさせない）', () => {
    expect(amountOfSheets(DENOMINATIONS[0], '89')).toBe(890_000);
  });

  it('合計は全金種の和', () => {
    // 1万100枚 + 千円100枚 + 500円50枚 = 1,000,000 + 100,000 + 25,000
    const input = set({ yen10000: '100', yen1000: '100', yen500: '50' });
    expect(totalAmount(input)).toBe(1_125_000);
  });

  it('総枚数も出せる（「全部で N枚」の表示用）', () => {
    expect(totalSheets(set({ yen10000: '100', yen1000: '35' }))).toBe(135);
  });

  it('空欄・負数・ゴミ入力は 0 として扱う（画面を壊さない）', () => {
    const d = DENOMINATIONS[0];
    expect(amountOfSheets(d, '')).toBe(0);
    expect(amountOfSheets(d, '-3')).toBe(0);
    expect(amountOfSheets(d, 'abc')).toBe(0);
    expect(amountOfSheets(d, undefined)).toBe(0);
    expect(parseSheets(undefined)).toBe(0);
  });
});

/**
 * ± ボタン。紙幣は ±100、硬貨は ±50 が押されてくる（画面がボタンに数字を書く）。
 * ここで守るのは「0 未満を作らない」— 後端は合計 amount > 0 しか見ておらず、
 * 1 金種だけマイナスでも合計が正なら黙って通ってしまう。
 */
describe('stepSheets — ± ボタン', () => {
  it('空欄から +100 で 100', () => {
    expect(stepSheets('', 100)).toBe('100');
  });

  it('235 から +100 で 335', () => {
    expect(stepSheets('235', 100)).toBe('335');
  });

  it('硬貨は 50 刻み', () => {
    expect(stepSheets('50', 50)).toBe('100');
  });

  it('0 未満にならない — 引きすぎたら空欄に戻す', () => {
    expect(stepSheets('50', -100)).toBe('');
    expect(stepSheets('', -100)).toBe('');
    expect(stepSheets('100', -100)).toBe('');
  });

  it('ちょうど 0 は空欄（placeholder の薄い 0 に戻る）', () => {
    expect(stepSheets('100', -100)).toBe('');
  });

  it('ゴミが入っていても 0 から数え直す', () => {
    expect(stepSheets('abc', 100)).toBe('100');
    expect(stepSheets('-5', 100)).toBe('100');
  });
});

describe('describeSheets — 打った枚数を帯封の言葉で確認する', () => {
  const man = DENOMINATIONS[0];                                   // 1万円札(100枚1束)
  const coin = DENOMINATIONS.find((x) => x.key === 'yen500')!;    // 500円玉(50枚1本)

  it('235枚 → 2束35枚', () => {
    expect(describeSheets(man, 235)).toBe('2束35枚');
  });

  it('ちょうど束なら束だけ', () => {
    expect(describeSheets(man, 100)).toBe('1束');
    expect(describeSheets(man, 300)).toBe('3束');
  });

  it('束に満たなければ枚だけ', () => {
    expect(describeSheets(man, 99)).toBe('99枚');
  });

  it('硬貨は「本」で数える（棒金 50枚）', () => {
    expect(describeSheets(coin, 53)).toBe('1本3枚');
    expect(describeSheets(coin, 50)).toBe('1本');
  });

  it('0 枚は何も出さない', () => {
    expect(describeSheets(man, 0)).toBe('');
  });
});

describe('後端へ送る枚数（束入力だった頃と同じ形＝後端契約の回帰）', () => {
  it('入っている金種だけを枚数で送る', () => {
    // かつて「1万1束 / 500円1本+3枚」と入れていたのと同じ payload になること
    const input = set({ yen10000: '100', yen500: '53' });
    expect(toCountPayload(input)).toEqual({ yen10000: 100, yen500: 53 });
  });

  it('何も入っていなければ null（金額直接入力の運用に落とす）', () => {
    expect(toCountPayload(emptySheetInput())).toBeNull();
  });

  it('0 と書かれた金種は送らない', () => {
    expect(toCountPayload(set({ yen10000: '0', yen1000: '5' }))).toEqual({ yen1000: 5 });
  });
});

describe('精算タブとの境界（往復して数字が変わらないこと）', () => {
  it('保存済みの枚数 → 入力欄 → 全金種レコード で元に戻る', () => {
    const saved = { yen10000: 3, yen500: 12 };
    const back = toCountRecord(toSheetInput(saved));
    expect(back.yen10000).toBe(3);
    expect(back.yen500).toBe(12);
    // 入っていない金種は 0 で埋まる（精算の保存は全 10 キーを送る仕様）
    expect(back.yen1).toBe(0);
    expect(Object.keys(back)).toHaveLength(DENOMINATIONS.length);
  });

  it('null / 0 は空欄として読む', () => {
    const s = toSheetInput({ yen10000: null, yen1000: 0, yen500: 7 });
    expect(s.yen10000).toBe('');
    expect(s.yen1000).toBe('');
    expect(s.yen500).toBe('7');
  });
});

/**
 * ここから下は読み取り側。入力を枚数化しても履歴一覧の見え方は変えていない。
 * この 3 つが一字も変えずに通ることが、改修が読み取り側に届いていない証明になる。
 */
describe('保存済みの内訳の読み方', () => {
  it('枚数を束+バラの言い方に戻す', () => {
    expect(describeCounts({ yen10000: 200, yen500: 53 }))
      .toBe('1万円札 2束、500円玉 1本+3枚');
  });

  it('端数だけなら枚数だけ', () => {
    expect(describeCounts({ yen1000: 7 })).toBe('千円札 7枚');
  });

  it('内訳が無ければ空文字（金額直接入力の旧データ）', () => {
    expect(describeCounts({})).toBe('');
  });
});

describe('入金種別の意味', () => {
  it('経費一覧に載るのは経費補充だけ — 仕入用2種はその旨を明示する', () => {
    const expenseFund = DEPOSIT_TYPES.find((t) => t.value === 'EXPENSE_FUND')!;
    expect(expenseFund.hint).toContain('経費一覧');

    for (const v of ['OPENING', 'ADDITIONAL']) {
      const t = DEPOSIT_TYPES.find((x) => x.value === v)!;
      expect(t.hint, `${v} は仕入用であることが画面で分かること`).toContain('仕入用');
      expect(t.hint).toContain('載りません');
    }
  });

  it('狭い画面用の短縮ラベルを持つ（画面側に直書きしない）', () => {
    for (const t of DEPOSIT_TYPES) {
      expect(t.short.length).toBeGreaterThan(0);
      expect(t.short.length).toBeLessThanOrEqual(t.label.length);
    }
  });
});

describe('depositBreakdownLines — 入金 1 件の内訳を行に（Q-20260926-16）', () => {
  it('大きい額面から、枚数・束・金額を出す（0 と未入力は出さない）', () => {
    const lines = depositBreakdownLines({ yen10000: 15, yen1000: 150, yen500: 0, yen100: null });
    expect(lines.map((l) => l.key)).toEqual(['yen10000', 'yen1000']);
    expect(lines[0]).toMatchObject({ label: '1万円札', sheets: 15, bundleText: '15枚', amount: 150_000 });
    expect(lines[1]).toMatchObject({ sheets: 150, bundleText: '1束50枚', amount: 150_000 });
  });

  it('内訳の記録が無い旧データは空（画面は「金種の記録なし」と言う）', () => {
    expect(depositBreakdownLines({})).toEqual([]);
  });
});

describe('depositEditPayload — 入金の訂正で送る中身（Codex 査読 #341）', () => {
  const withSheets = (patch: Partial<SheetInput>): SheetInput => ({ ...emptySheets(), ...patch });
  it('金種の記録が無い旧い入金: 枚数を入れなければ元の金額のまま備考だけ直す', () => {
    const legacy = { amount: 30000 };
    expect(isLegacyDepositWithoutBreakdown(legacy)).toBe(true);
    expect(depositEditPayload(legacy, emptySheets(), '両替')).toEqual({ amount: 30000, notes: '両替' });
  });
  it('旧い入金でも枚数を入れたら金種で直す', () => {
    expect(depositEditPayload({ amount: 30000 }, withSheets({ yen10000: '2' }), '')).toMatchObject({
      amount: 20000, denominations: { yen10000: 2 },
    });
  });
  it('金種の記録がある入金を 0 枚にしたら送らない（null）', () => {
    const d = { amount: 20000, yen10000: 2 };
    expect(isLegacyDepositWithoutBreakdown(d)).toBe(false);
    expect(depositEditPayload(d, emptySheets(), '')).toBeNull();
  });
});
