import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import {
  addSplitPart, deriveSplitParts, moveWholeRow, newSplitPlan, setSplitMove, setSplitParty, setSplitWdAt,
  splitAmountDiff, splitBackBase, splitBlockReason, splitCellState, splitIssues, splitLayout, splitRemainder,
  splitPadInput, splitRowNet, splitWdRows, tabSplitIssues, tabSplitSizes, upgradeTabSplit, wholeOf,
} from './slipSplit';

const row = (o: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), productName: '鉄', ...o });
const num = (s: string) => parseFloat(s) || 0;

describe('slipSplit（分け台・打つのは正味 kg・大王 2026-10-30「照这版做」）', () => {
  it('🔴 打った正味がそのまま 2 枚目の正味・総重量とダストは逆算・総重量の和は元のまま', () => {
    const base = [row({ grossWeight: '1000', dustRate: '5', unitPrice: '50' })];
    const [a, b] = deriveSplitParts(base, setSplitMove(base, newSplitPlan(base), 0, 1, 380));
    expect(b.rows[0].item).toMatchObject({ grossWeight: '400', dustDeduction: '20', netWeight: '380', amount: '19000' });
    expect(a.rows[0].item).toMatchObject({ grossWeight: '600', dustDeduction: '30', netWeight: '570', amount: '28500' });
    expect(num(a.rows[0].item.grossWeight) + num(b.rows[0].item.grossWeight)).toBe(1000);
    expect(splitAmountDiff(base, [a, b])).toBe(0);
  });

  it('🔴 ダストを kg で手打ちした行（率が空）を丸ごと移してもダスト引は残る（Codex #1212 P1）', () => {
    const base = [row({ grossWeight: '1000', dustRate: '', dustDeduction: '50', unitPrice: '50' }), row({ grossWeight: '100', unitPrice: '10' })];
    const parts = deriveSplitParts(base, setSplitMove(base, newSplitPlan(base), 0, 1, 950));
    expect(parts[1].rows[0].item).toMatchObject({ dustDeduction: '50', netWeight: '950', amount: '47500' });
    expect(splitAmountDiff(base, parts)).toBe(0);
  });

  it('🔴 10-26 初版の計画（ダスト前の kg・unit 無し）は正味へ直して読む（Codex #1212 P2）', () => {
    const base = [row({ grossWeight: '1000', dustRate: '5', unitPrice: '50' })];
    const legacy = { base, plan: { parties: ['SAME', 'SAME'] as ('SAME')[], moves: [[960]] } };
    expect(upgradeTabSplit(legacy).plan).toMatchObject({ unit: 'net', moves: [[912]] });
    expect(tabSplitIssues({ split: legacy })).toEqual([]);
    const items = splitLayout(legacy).items;
    expect(items.map(it => it.grossWeight)).toEqual(['40', '960']);
    const fresh = { base, plan: setSplitMove(base, newSplitPlan(base), 0, 1, 380) };
    expect(upgradeTabSplit(fresh)).toBe(fresh);
  });

  it('🔴 皮重のある行を丸ごと移すと皮重もそのまま付いていく（正味・金額が皮重の分だけ増えない・A 審 #1212 生存変異①）', () => {
    const base = [row({ grossWeight: '1200', emptyWeight: '200', unitPrice: '10' }), row({ grossWeight: '100', unitPrice: '10' })];
    const plan = setSplitMove(base, newSplitPlan(base), 0, 1, 1000);
    expect(wholeOf(plan, 0)).toBe(1);
    const parts = deriveSplitParts(base, plan);
    expect(parts[1].rows[0].item).toMatchObject({ grossWeight: '1200', emptyWeight: '200', netWeight: '1000', amount: '10000' });
    expect(splitAmountDiff(base, parts)).toBe(0);
  });

  it('逆算は「届く最小の重さ」: 0.01 kg 小さくすると届かない（密な走査・A 審 #1212 生存変異③）', () => {
    // 上向きの補正は初期見積り（t÷(1−率)）が下回ったときの安全網。下の走査では 1 度も要らなかった（届く・最小の 2 点を釘で留める）
    const f = (b: number, r: number) => Math.round((b - Math.round(b * r) / 100) * 100) / 100;
    for (const rate of [0.5, 3.3, 5, 11.1111, 33.3333, 66.6667, 99]) {
      for (let c = 1; c <= 3000; c += 7) {
        const t = c / 100;
        const b = splitBackBase(t, rate);
        expect(f(b, rate)).toBeGreaterThanOrEqual(t - 0.005);
        expect(f(Math.round((b - 0.01) * 100) / 100, rate)).toBeLessThan(t - 0.005);
      }
    }
  });

  it('割り切れない正味でも 0.01 kg 単位で必ず届く（逆算は単調）', () => {
    for (const rate of [5, 3.3, 12.5, 33.3333]) {
      for (const t of [1, 99.99, 123.45, 377.01, 500]) {
        const b = splitBackBase(t, rate);
        expect(Math.round((b - Math.round(b * rate) / 100) * 100) / 100).toBeCloseTo(t, 2);
      }
    }
    expect(splitBackBase(0, 5)).toBe(0);
    expect(splitBackBase(12.3, 0)).toBe(12.3);
  });

  it('皮重は 1 枚目に残り、移した分は皮重なし', () => {
    const base = [row({ grossWeight: '1200', emptyWeight: '200', unitPrice: '10' })];
    const [a, b] = deriveSplitParts(base, setSplitMove(base, newSplitPlan(base), 0, 1, 300));
    expect(a.rows[0].item).toMatchObject({ grossWeight: '900', emptyWeight: '200', netWeight: '700' });
    expect(b.rows[0].item).toMatchObject({ grossWeight: '300', emptyWeight: '', netWeight: '300' });
  });

  it('端数は枚ごとに切り捨て、差は補わず数字で出す（照实写）', () => {
    const base = [row({ grossWeight: '101', unitPrice: '33.3' })];
    const parts = deriveSplitParts(base, setSplitMove(base, newSplitPlan(base), 0, 1, 50.5), false);
    expect(parts.map(p => p.amount)).toEqual([1681, 1681]);
    expect(splitAmountDiff(base, parts, false)).toBe(-1);
  });

  it('🔴 固定の重量引は整笔で既定 1 枚目・「ここへ移す」で 2 枚目へ（打った正味は変わらない）', () => {
    const base = [row({ grossWeight: '1000', weightDeduction: '10', unitPrice: '1' })];
    const plan = setSplitMove(base, newSplitPlan(base), 0, 1, 500);
    const [a, b] = deriveSplitParts(base, plan);
    expect(a.rows[0].item).toMatchObject({ weightDeduction: '10', netWeight: '490' });
    expect(b.rows[0].item).toMatchObject({ weightDeduction: '', netWeight: '500' });
    expect(splitWdRows(base, plan)).toEqual([{ row: 0, kg: 10, at: 0 }]);

    const moved = setSplitWdAt(plan, 0, 1);
    const [c, d] = deriveSplitParts(base, moved);
    expect(d.rows[0].item).toMatchObject({ grossWeight: '510', weightDeduction: '10', netWeight: '500' });
    expect(c.rows[0].item).toMatchObject({ grossWeight: '490', weightDeduction: '', netWeight: '490' });
    expect(splitWdRows(base, moved)).toEqual([{ row: 0, kg: 10, at: 1 }]);
    // 2 枚目にこの行が無ければ 1 枚目に付いたまま
    expect(splitWdRows(base, setSplitWdAt(newSplitPlan(base), 0, 1))).toEqual([{ row: 0, kg: 10, at: 0 }]);
  });

  it('🔴 元の正味の全部（以上）を打つと丸ごと動く（1 枚目に切れ端を残さない）', () => {
    const base = [row({ grossWeight: '1000', dustRate: '5', weightDeduction: '10', unitPrice: '1' })];
    expect(splitRowNet(base[0])).toBe(940);
    const plan = setSplitMove(base, newSplitPlan(base), 0, 1, 940);
    expect(wholeOf(plan, 0)).toBe(1);
    const [c, d] = deriveSplitParts(base, plan);
    expect(c.rows).toHaveLength(0);
    expect(d.rows[0].item).toMatchObject({ grossWeight: '1000', weightDeduction: '10', netWeight: '940' });
    // 丸ごとの行は他の枚の格に打てない・その枚で 0 にすれば戻る
    expect(splitCellState(base, plan, [c, d], 0, 1)).toEqual({ max: 940, full: false, lockedBy: null });
    const back = setSplitMove(base, plan, 0, 1, 0);
    expect(wholeOf(back, 0)).toBeNull();
    expect(deriveSplitParts(base, back)[0].rows[0].item.netWeight).toBe('940');
  });

  it('ダストを kg で手打ちした行は率に直して各枚へ', () => {
    const base = [row({ grossWeight: '1000', dustDeduction: '50', unitPrice: '1' })];
    const [a, b] = deriveSplitParts(base, setSplitMove(base, newSplitPlan(base), 0, 1, 380));
    expect(a.rows[0].item.dustDeduction).toBe('30');
    expect(b.rows[0].item.dustDeduction).toBe('20');
  });

  it('重さの無い調整行は動かず 1 枚目・空行は入らない', () => {
    const base = [
      row({ grossWeight: '100', unitPrice: '10' }),
      row({ productName: '運賃', amount: '-3000' }),
      emptySlipFormItem(),
    ];
    const plan = setSplitMove(base, setSplitMove(base, newSplitPlan(base), 0, 1, 100), 1, 1, 999);
    const [a, b] = deriveSplitParts(base, plan);
    expect(a.rows.map(r => r.source)).toEqual([1]);
    expect(a.amount).toBe(-3000);
    expect(b.rows.map(r => r.source)).toEqual([0]);
  });

  it('移した行は新しい行（itemId を持ち越さない）・1 枚目は元の行のまま', () => {
    const base = [row({ grossWeight: '100', unitPrice: '10', itemId: 7 } as Partial<SlipFormItem>)];
    const [a, b] = deriveSplitParts(base, setSplitMove(base, newSplitPlan(base), 0, 1, 40));
    expect((a.rows[0].item as SlipFormItem & { itemId?: number }).itemId).toBe(7);
    expect((b.rows[0].item as SlipFormItem & { itemId?: number }).itemId).toBeUndefined();
  });

  it('移し過ぎは OVER・7 行を超える枚は ROW_CAP・行の無い枚は EMPTY', () => {
    const one = [row({ grossWeight: '100', unitPrice: '1' })];
    let over = addSplitPart(newSplitPlan(one));
    over = setSplitMove(one, setSplitMove(one, over, 0, 1, 60), 0, 2, 50);
    expect(splitRemainder(one, over, 0)).toBe(-10);
    expect(splitIssues(one, over)).toEqual([{ kind: 'OVER', row: 0 }, { kind: 'EMPTY', part: 0 }]);

    const eight = Array.from({ length: 8 }, () => row({ grossWeight: '10', unitPrice: '1' }));
    let plan = setSplitMove(eight, newSplitPlan(eight), 7, 1, 5);
    for (let i = 0; i < 7; i++) plan = moveWholeRow(plan, i, 1);
    expect(splitIssues(eight, plan)).toEqual([{ kind: 'ROW_CAP', part: 1, rows: 8 }]);

    expect(splitIssues(one, newSplitPlan(one))).toEqual([{ kind: 'EMPTY', part: 1 }]);
  });

  it('3 枚目を足す・名義を変える（1 枚目は変えない）・合計は元と一致', () => {
    const base = [row({ grossWeight: '900', unitPrice: '100' })];
    let plan = addSplitPart(newSplitPlan(base));
    plan = setSplitMove(base, setSplitMove(base, plan, 0, 1, 300), 0, 2, 300);
    plan = setSplitParty(setSplitParty(plan, 0, 'OTHER_CORPORATE'), 2, 'OTHER_PERSONAL');
    expect(plan.parties).toEqual(['SAME', 'SAME', 'OTHER_PERSONAL']);
    const parts = deriveSplitParts(base, plan);
    expect(parts.map(p => p.net)).toEqual([300, 300, 300]);
    expect(splitAmountDiff(base, parts)).toBe(0);
  });

  it('全部 1 枚目へ戻すと元の行と同じ金額', () => {
    const base = [row({ grossWeight: '1000', dustRate: '5', unitPrice: '50' })];
    const plan = moveWholeRow(setSplitMove(base, newSplitPlan(base), 0, 1, 400), 0, 0);
    const [a, b] = deriveSplitParts(base, plan);
    expect(a.rows[0].item).toMatchObject({ grossWeight: '1000', netWeight: '950', amount: '47500' });
    expect(b.rows).toHaveLength(0);
  });
});

describe('タブへの当て方（splitLayout / tabSplitSizes / splitBlockReason / splitCellState）', () => {
  const base = [row({ grossWeight: '1000', unitPrice: '10' }), row({ productName: '銅', grossWeight: '50', unitPrice: '1000' })];

  it('空の枚は数えず、行は枚の順・sizes は各枚の行数', () => {
    const plan = setSplitMove(base, addSplitPart(newSplitPlan(base)), 0, 2, 300);
    const { items, sizes } = splitLayout({ base, plan });
    expect(sizes).toEqual([2, 1]);
    expect(items.map(i => i.grossWeight)).toEqual(['700', '50', '300']);
    expect(tabSplitSizes({ split: { base, plan } })).toEqual([2, 1]);
    expect(tabSplitSizes({})).toBeNull();
  });

  it('押せない理由: 印刷済み（続きの 1 枚でも）・販売・外場・重さなし', () => {
    expect(splitBlockReason({ items: base })).toBeNull();
    expect(splitBlockReason({ items: base, slipStatus: 'PRINTED' })).toBe('printed');
    expect(splitBlockReason({ items: base, slipStatus: 'SAVED', continuationSlips: [{ status: 'PRINTED' }] })).toBe('printed');
    expect(splitBlockReason({ items: base, slipType: 'SALE' })).toBe('sale');
    expect(splitBlockReason({ items: base, fieldWork: {} })).toBe('field');
    expect(splitBlockReason({ items: [row({ grossWeight: '' })] })).toBe('noRows');
  });

  it('移し過ぎは保存を止める誤りになる', () => {
    let over = addSplitPart(newSplitPlan(base));
    over = setSplitMove(base, setSplitMove(base, over, 0, 1, 600), 0, 2, 600);
    expect(tabSplitIssues({ split: { base, plan: over } })).toEqual([{ kind: 'OVER', row: 0 }]);
    expect(tabSplitIssues({})).toEqual([]);
  });

  it('格の上限はいまの値＋1 枚目の残り（正味）・満杯の枚へ新しい行は載せられない', () => {
    const plan = setSplitMove(base, newSplitPlan(base), 0, 1, 400);
    const parts = deriveSplitParts(base, plan);
    expect(splitCellState(base, plan, parts, 0, 1)).toEqual({ max: 1000, full: false, lockedBy: null });
    const eight = Array.from({ length: 8 }, (_, i) => row({ productName: `p${i}`, grossWeight: '10', unitPrice: '1' }));
    let p = newSplitPlan(eight);
    for (let i = 0; i < 7; i++) p = moveWholeRow(p, i, 1);
    const ps = deriveSplitParts(eight, p);
    expect(splitCellState(eight, p, ps, 7, 1).full).toBe(true);
    expect(splitCellState(eight, p, ps, 0, 1).full).toBe(false);
  });

  it('丸ごと別の枚へ動かした行は、他の枚の格に打てない（lockedBy）', () => {
    const three = addSplitPart(newSplitPlan(base));
    const plan = moveWholeRow(three, 1, 2);
    const parts = deriveSplitParts(base, plan);
    expect(splitCellState(base, plan, parts, 1, 1)).toEqual({ max: 0, full: false, lockedBy: 2 });
  });
});

describe('splitPadInput（分け台の数字盤）', () => {
  it('数字・小数点・←・桁の上限', () => {
    const type = (keys: string[]) => keys.reduce((b, k) => splitPadInput(b, k), '');
    expect(type(['3', '8', '0'])).toBe('380');
    expect(type(['.', '5'])).toBe('0.5');
    expect(type(['0', '0', '7'])).toBe('7');
    expect(type(['1', '.', '2', '3', '4'])).toBe('1.23');
    expect(type(['1', '.', '.', '2'])).toBe('1.2');
    expect(type(['1', '2', 'Backspace'])).toBe('1');
    expect(type(['a', 'Enter'])).toBe('');
  });
});
