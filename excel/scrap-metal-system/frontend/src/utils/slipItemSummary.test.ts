import { describe, it, expect } from 'vitest';
import { buildItemSummary, snapshotQuantityNumber, snapshotQuantityTotals, snapshotUnit, SUMMARY_MAX_ITEMS, SUMMARY_ALL_ITEMS } from './slipItemSummary';

type Item = Parameters<typeof buildItemSummary>[0] extends ReadonlyArray<infer T> | null | undefined ? T : never;
const it_ = (productName: string, netWeight: number, unit?: string | null): Item =>
  ({ productName, netWeight, unit } as Item);

describe('saved detail quantity display', () => {
  it('groups by snapshot units in first-appearance order without changing saved rows', () => {
    const items = Object.freeze([Object.freeze(it_('銅', 10, 'kg')), Object.freeze(it_('タイヤ', 3, '本')),
      Object.freeze(it_('鉄', 5.5, 'kg')), Object.freeze(it_('タイヤ追加', 2, '本'))]);
    expect(snapshotQuantityTotals(items)).toEqual([{ unit: 'kg', quantity: 15.5 }, { unit: '本', quantity: 5 }]);
    expect(items[1].netWeight).toBe(3);
  });

  it('keeps direct net quantities, zero, negatives and fractional non-kg values', () => {
    expect(snapshotQuantityTotals([it_('直接正味', 0, 'kg'), it_('訂正', -2, '本'), it_('半数', 0.5, '本')]))
      .toEqual([{ unit: 'kg', quantity: 0 }, { unit: '本', quantity: -1.5 }]);
    expect(snapshotQuantityNumber(-1.5, '本')).toBe('-1.5');
    expect(snapshotQuantityNumber(0, 'kg')).toBe('0.0');
  });

  it('only applies the documented kg fallback to absent or blank snapshot units', () => {
    expect(snapshotUnit({ unit: null })).toBe('kg');
    expect(snapshotUnit({})).toBe('kg');
    expect(snapshotUnit({ unit: '  ' })).toBe('kg');
    expect(snapshotUnit({ unit: ' 本 ' })).toBe('本');
  });

  // 大王裁定 2026-09-18。本番実測: unit='本' で品名にタイヤを含まない行は 0 件、
  // NULL のタイヤ 43 行は同じ品名が本側にも居る（＝付け忘れ）。推測ではない
  it('控えが無くてもタイヤは本として見せる', () => {
    expect(snapshotUnit({ productName: 'タイヤ小（14-15インチ）' })).toBe('本');
    expect(snapshotUnit({ unit: null, productName: 'タイヤ大（16-17インチ）' })).toBe('本');
    expect(snapshotUnit({ unit: '  ', productName: 'タイヤ15' })).toBe('本');
  });

  // ¥1,300/kg と出ると「1kg で 1,300 円」に読める。実際は 1 本 1,300 円で桁が違う
  it('タイヤ以外は控えが無ければ kg のまま', () => {
    expect(snapshotUnit({ productName: '鉄くず' })).toBe('kg');
    expect(snapshotUnit({ productName: '銅A' })).toBe('kg');
  });

  it('控えが在るならタイヤでも控えが勝つ', () => {
    expect(snapshotUnit({ unit: 'kg', productName: 'タイヤ屑' })).toBe('kg');
  });

  // 🔴 以前この断言は品名を「タイヤ旧」にしていた。当時は品名に意味が無かったが、
  //    2026-09-18 の裁定で品名がタイヤなら本になるので、意図（単位なし＝kg で合計）
  //    を保つために品名のほうを変えた
  it('控えの無い行どうしは kg として 1 つに合計する', () => {
    expect(snapshotQuantityTotals([it_('鉄くず旧', 3), it_('銅A旧', 2, null)]))
      .toEqual([{ unit: 'kg', quantity: 5 }]);
  });

  it('タイヤは控えが無くても本として、kg とは別に数える', () => {
    expect(snapshotQuantityTotals([it_('鉄くず', 100, 'kg'), it_('タイヤ小（14-15インチ）', 4)]))
      .toEqual([{ unit: 'kg', quantity: 100 }, { unit: '本', quantity: 4 }]);
  });

  it('does not invent a unit group or use a scalar total when detail rows are unavailable', () => {
    expect(snapshotQuantityTotals(undefined)).toEqual([]);
    expect(snapshotQuantityTotals(null)).toEqual([]);
    expect(snapshotQuantityTotals([])).toEqual([]);
  });

  it('rejects non-finite row and accumulated quantities in presentation', () => {
    expect(snapshotQuantityTotals([it_('A', NaN), it_('B', Infinity), it_('C', -Infinity), it_('D', 3, '本')]))
      .toEqual([{ unit: '本', quantity: 3 }]);
    expect(snapshotQuantityTotals([it_('A', Number.MAX_VALUE), it_('B', Number.MAX_VALUE)])).toEqual([]);
    expect(snapshotQuantityNumber(NaN, 'kg')).toBe('—');
  });
});

describe('buildItemSummary — 取引履歴の一行要約', () => {
  it('品名と重量を「、」で連ねる（Excel の BusinessList E 列の復旧）', () => {
    expect(buildItemSummary([it_('アルミ缶', 22), it_('鉄くず', 1.9)]))
      .toBe('アルミ缶 22.0kg、鉄くず 1.9kg');
  });

  it('kg は小数第1位まで（現場の秤の精度）', () => {
    expect(buildItemSummary([it_('鉄くず', 1187.5)])).toBe('鉄くず 1187.5kg');
    expect(buildItemSummary([it_('鉄くず', 380)])).toBe('鉄くず 380.0kg');
  });

  // ⚠️ ここが決め打ちで kg になっていると、22 本のタイヤが「22.0kg」になる
  it('単位はスナップショットに従う — タイヤは「本」で数える（V40）', () => {
    expect(buildItemSummary([it_('タイヤ小（15インチ以下）', 4, '本')]))
      .toBe('タイヤ小（15インチ以下） 4本');
  });

  it('unit が無い行は kg（V40 以前の行。移行がそう決めている＝推測ではない）', () => {
    expect(buildItemSummary([it_('鉄くず', 10, null)])).toBe('鉄くず 10.0kg');
    expect(buildItemSummary([it_('鉄くず', 10, '  ')])).toBe('鉄くず 10.0kg');
  });

  it('4 件以上は「他 N 件」に畳む（一覧の 1 行に収める）', () => {
    const four = [it_('A', 1), it_('B', 2), it_('C', 3), it_('D', 4), it_('E', 5)];
    expect(buildItemSummary(four)).toBe('A 1.0kg、B 2.0kg、C 3.0kg、他 2 件');
    expect(SUMMARY_MAX_ITEMS).toBe(3);
  });

  it('🔴 取引履歴の一覧は全品目を出す（2026-10-10 大王「被省略了可不行，要全显示」）', () => {
    const seven = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((n, i) => it_(n, i + 1));
    const all = buildItemSummary(seven, SUMMARY_ALL_ITEMS);
    expect(all).toBe('A 1.0kg、B 2.0kg、C 3.0kg、D 4.0kg、E 5.0kg、F 6.0kg、G 7.0kg');
    expect(all).not.toContain('他');
  });

  it('ちょうど上限なら「他」を付けない', () => {
    expect(buildItemSummary([it_('A', 1), it_('B', 2), it_('C', 3)]))
      .toBe('A 1.0kg、B 2.0kg、C 3.0kg');
  });

  // 伝票は常に 7 行ぶんの器を持つので、空行を数に入れると「他 6 件」になってしまう
  it('品名の無い空行は数に入れない', () => {
    expect(buildItemSummary([it_('鉄くず', 10), it_('', 0), it_('   ', 0)]))
      .toBe('鉄くず 10.0kg');
  });

  it('重量ゼロ・非数値なら品名だけ出す（調整行など）', () => {
    expect(buildItemSummary([it_('運賃調整', 0)])).toBe('運賃調整');
    expect(buildItemSummary([it_('運賃調整', NaN)])).toBe('運賃調整');
  });

  it('明細ゼロ・undefined・null は空文字（呼び出し側で行ごと出さない）', () => {
    expect(buildItemSummary([])).toBe('');
    expect(buildItemSummary(undefined)).toBe('');
    expect(buildItemSummary(null)).toBe('');
    expect(buildItemSummary([it_('', 0)])).toBe('');
  });
});

describe('単位規則の 3 実装の対照表（SQL UnitSql / Java UnitRule / ここ snapshotUnit）', () => {
  // 🔴 この表は backend/.../integration/UnitRuleParityIntegrationTest.CASES と同じ行。変えるなら両方（A 指摘 2026-10-10）
  const CASES: [string | null, string | null, string][] = [
    [null, '鉄くず', 'kg'],
    ['', '鉄くず', 'kg'],
    ['   ', '鉄くず', 'kg'],
    ['\t\n\r\f\u000b\u3000', '鉄くず', 'kg'],
    ['\u3000', '鉄くず', 'kg'],
    [null, '廃タイヤ', '本'],
    ['', 'タイヤ(大)', '本'],
    ['  ', 'アルミホイール付きタイヤ', '本'],
    ['本', '鉄くず', '本'],
    [' 本 ', '鉄くず', '本'],
    ['kg', '廃タイヤ', 'kg'],
    ['\u3000kg\u3000', '鉄くず', 'kg'],
    [null, null, 'kg'],
    ['\u2003', '鉄くず', '\u2003'],   // U+2003（em space）は SQL・Java が削らない文字＝記録された単位として残す（JS の trim() とは違う）
    ['\u00a0', '廃タイヤ', '\u00a0'],
  ];
  it.each(CASES)('unit=%j name=%j → %s', (unit, productName, expected) => {
    expect(snapshotUnit({ unit, productName })).toBe(expected);
  });
});
