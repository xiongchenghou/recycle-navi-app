import { describe, expect, it } from 'vitest';
import { FIELD_COPY } from './fieldCopy';
import { GLOVE_STEP, gloveDedNote, gloveNewCarLabel, gloveNextSpot, glovePadTabs, gloveScrollTop, gloveScrollView, gloveTileFontPx } from './fieldGlove';
import { GOMI_PRODUCT_ID, type FieldRow } from './fieldModel';

const r = (o: Partial<FieldRow>): FieldRow => ({ key: o.key ?? 'k', readingId: null, lineId: null, productId: null, productName: '', gross: '', tare: '', dustRate: '', deduction: '', ...o });

const c = FIELD_COPY.ja;

describe('手套版 ▲▼ と「a–b / n 行」（裁定 259〔仮番〕⑤）', () => {
  it('🔴 1 行＝格 116＋間 10（v2・278）', () => {
    expect(GLOVE_STEP).toBe(126);
  });
  it('🔴 3 行に収まる間は ▲▼ とも押せない・札は実の行数で言う', () => {
    expect(gloveScrollView(0, 3, 2, 3)).toEqual({ first: 0, a: 1, b: 2, n: 2, canUp: false, canDown: false });
    expect(gloveScrollView(0, 3, 3, 3)).toEqual({ first: 0, a: 1, b: 3, n: 3, canUp: false, canDown: false });
  });
  it('🔴 4 行目からは ▼ が押せ、下へ行けば ▲ が押せる', () => {
    expect(gloveScrollView(0, 5, 5, 3)).toEqual({ first: 0, a: 1, b: 3, n: 5, canUp: false, canDown: true });
    expect(gloveScrollView(126, 5, 5, 3)).toEqual({ first: 1, a: 2, b: 4, n: 5, canUp: true, canDown: true });
    expect(gloveScrollView(252, 5, 5, 3)).toEqual({ first: 2, a: 3, b: 5, n: 5, canUp: true, canDown: false });
  });
  it('🔴 指で半端に滾らせても近い行へ丸め、端を越えない', () => {
    expect(gloveScrollView(70, 5, 5, 3).first).toBe(1);
    expect(gloveScrollView(60, 5, 5, 3).first).toBe(0);
    expect(gloveScrollView(9999, 5, 5, 3).first).toBe(2);
    expect(gloveScrollView(-20, 5, 5, 3).first).toBe(0);
  });
  it('🔴 行が無い／空行だけを見ている間は札を出さない（a=0）', () => {
    expect(gloveScrollView(0, 3, 0, 3)).toMatchObject({ a: 0, b: 0, n: 0 });
    // 実の行 3・空行 1（下に 1 行ぶん滾れる）: 1 行下げても実の行は 2〜3 が見えている
    expect(gloveScrollView(126, 4, 3, 3)).toMatchObject({ first: 1, a: 2, b: 3, n: 3, canUp: true, canDown: false });
  });
  it('🔴 ▲▼ は 1 行ずつ・端で止まる', () => {
    expect(gloveScrollTop(0, 1, 5, 3)).toBe(126);
    expect(gloveScrollTop(126, 1, 5, 3)).toBe(252);
    expect(gloveScrollTop(252, 1, 5, 3)).toBe(252);
    expect(gloveScrollTop(126, -1, 5, 3)).toBe(0);
    expect(gloveScrollTop(0, -1, 5, 3)).toBe(0);
  });
  it('🔴 実の箱で測れたら測った下端を信じる（窓が 3 行ぶんより高いと、数えた下端まで押しても滾らない）', () => {
    // 4 行・窓 390px（3×126＋12）: 滾れるのは 504−390＝114 まで
    expect(gloveScrollTop(0, 1, 4, 3, 114)).toBe(114);
    expect(gloveScrollView(114, 4, 4, 3, 114)).toMatchObject({ canUp: true, canDown: false });
    // 測った値が 0（全部収まる）なら ▲▼ とも灰
    expect(gloveScrollView(0, 3, 3, 3, 0)).toMatchObject({ canUp: false, canDown: false });
  });
});

describe('重さの下の小さい字「引 −X kg」（紙のメモ版 ①・259 ⑤ を覆す）', () => {
  it('🔴 何も引いていなければ出さない（null）', () => {
    expect(gloveDedNote({ tare: '0', deduction: '' }, 0, c)).toBeNull();
    expect(gloveDedNote({ tare: '', deduction: '' }, 0, c)).toBeNull();
  });
  it('🔴 皮重・ダスト・重量引の合計を 1 つの数で言う', () => {
    expect(gloveDedNote({ tare: '20', deduction: '1.5' }, 5, c)).toBe('引 −26.5 kg');
    expect(gloveDedNote({ tare: '0', deduction: '0' }, 59, c)).toBe('引 −59.0 kg');
    expect(gloveDedNote({ tare: '20', deduction: '' }, 0, FIELD_COPY.vi)).toBe('Trừ −20.0 kg');
  });
});

describe('光るのは次の 1 か所だけ（紙のメモ版 ④）', () => {
  const all = () => true;
  it('🔴 行が無ければ空行の品名', () => {
    expect(gloveNextSpot([null], all)).toEqual({ idx: 0, field: 'product' });
  });
  it('🔴 上から最初に足りない所: 品名が無い行は品名・品名があって重さが無い行は重さ', () => {
    expect(gloveNextSpot([r({ productId: 'p1', gross: '120' }), r({ productId: 'p2' }), null], all)).toEqual({ idx: 1, field: 'gross' });
    expect(gloveNextSpot([r({ productId: 'p1' }), r({}), null], all)).toEqual({ idx: 0, field: 'gross' });
    // 重さが「0」の行（PC が 0 を書いた・快照から来た）も重さはまだ —— 画面の格は空に見える（weightCellText）
    expect(gloveNextSpot([r({ productId: 'p1', gross: '0' }), null], all)).toEqual({ idx: 0, field: 'gross' });
    expect(gloveNextSpot([r({ productId: 'p1', gross: '120' }), r({ gross: '5' }), null], all)).toEqual({ idx: 1, field: 'product' });
  });
  it('🔴 ゴミの行は品名を選ばないので重さだけ・ゴミだけなら空行の品名が次', () => {
    expect(gloveNextSpot([r({ productId: GOMI_PRODUCT_ID }), null], all)).toEqual({ idx: 0, field: 'gross' });
    expect(gloveNextSpot([r({ productId: GOMI_PRODUCT_ID, gross: '3' }), null], all)).toEqual({ idx: 1, field: 'product' });
  });
  it('🔴 そろったら何も光らない（空行も光らせない＝次は送信）', () => {
    expect(gloveNextSpot([r({ productId: 'p1', gross: '120' }), null], all)).toBeNull();
  });
  it('🔴 押せない行（内場の採用済み等）は飛ばす', () => {
    expect(gloveNextSpot([r({ key: 'a', productId: 'p1' }), r({ key: 'b', productId: 'p2' })], (x) => x?.key !== 'a')).toEqual({ idx: 1, field: 'gross' });
    expect(gloveNextSpot([null], () => false)).toBeNull();
  });
});

describe('重量鍵盤の頭の札「総重量｜引く」と 3 枚（紙のメモ版 ①）', () => {
  const none = () => false;
  it('🔴 総重量と引いた合計を札に書く・引いていなければ ded は null', () => {
    const t = glovePadTabs(r({ gross: '120', tare: '20' }), false, 5, none, null, c);
    expect(t.gross).toBe('120.0 kg');
    expect(t.ded).toBe('−25.0 kg');
    expect(glovePadTabs(r({}), false, 0, none, null, c)).toMatchObject({ gross: '', ded: null, grossChanged: false });
  });
  it('🔴 3 枚は 皮重・ダスト・重量引 の順・名は列名と同じ', () => {
    const t = glovePadTabs(r({}), false, 0, none, null, c);
    expect(t.chips.map((x) => [x.field, x.label, x.enabled])).toEqual([['tare', c.cols[3], true], ['dustRate', c.cols[4], true], ['deduction', c.cols[5], true]]);
  });
  it('🔴 ゴミの行は皮重だけ押せる（ダスト・重量引はゴミに無い）', () => {
    const t = glovePadTabs(r({}), true, 0, () => true, null, c);
    expect(t.chips.map((x) => x.enabled)).toEqual([true, false, false]);
    expect(t.chips.map((x) => x.changed)).toEqual([true, false, false]);
  });
  it('🔴 内場が変えた格は黄・皮重の秤の印は皮重の札に付く', () => {
    const t = glovePadTabs(r({}), false, 0, (cell) => cell === 'gross' || cell === 'deduction', '⚖', c);
    expect(t.grossChanged).toBe(true);
    expect(t.chips.map((x) => x.changed)).toEqual([false, false, true]);
    expect(t.chips.map((x) => x.glyph)).toEqual(['⚖', null, null]);
  });
});

describe('「＋ 新しい車」', () => {
  it('🔴 v2（裁定 278〔仮番〕）: 車卡は 3 枠まで固定なので、何台でも左端に字つき「＋ 新しい車」（156×76）', () => {
    expect(gloveNewCarLabel(0, c)).toBe('＋ 新しい車');
    expect(gloveNewCarLabel(1, c)).toBe('＋ 新しい車');
    expect(gloveNewCarLabel(2, c)).toBe('＋ 新しい車');
    expect(gloveNewCarLabel(5, c)).toBe('＋ 新しい車');
  });
});

describe('gloveTileFontPx（首頁 12 枡の字の段・手袋版 ③・11-12 統一）', () => {
  it('🔴 14 字までは全部 34（名前の長さで字の大きさが揺れない・長い名は 2 行に折る）・それより長い名だけ 26', () => {
    expect([gloveTileFontPx('新断'), gloveTileFontPx('アルミ缶'), gloveTileFontPx('ステンレス'), gloveTileFontPx('鉄くず（H2）'), gloveTileFontPx('雑線（被覆線）'), gloveTileFontPx('ピカ線（1号）'), gloveTileFontPx('Mixed copper (top)')]).toEqual([34, 34, 34, 34, 34, 34, 26]);
    expect(gloveTileFontPx('𠮷𠮷𠮷𠮷')).toBe(34);
    expect(gloveTileFontPx('込銅込銅込銅込銅込銅込銅込銅')).toBe(34);
    expect(gloveTileFontPx('込銅込銅込銅込銅込銅込銅込銅込')).toBe(26);
  });
});
