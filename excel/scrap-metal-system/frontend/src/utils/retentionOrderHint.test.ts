// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { RetentionOrderHint, RetentionProductGap } from '../api/retention';
import { customerRows, focusInOtherOverlay, hintAllowed, resolveOrderHint, staleDayLabel } from './retentionOrderHint';

const TODAY = '2026-11-22';
const gap = (productId: number, productName: string, g: number, extra: Partial<RetentionProductGap> = {}): RetentionProductGap => ({
  productId, productName, ourPrice: 2000, competitorPrice: 2000 + g, competitorSource: 'OFFICIAL',
  competitorDay: TODAY, gap: g, overThreshold: g >= 20, ...extra,
});
const hint = (over: Partial<RetentionOrderHint> = {}): RetentionOrderHint => ({
  customerId: 7, watched: true, today: TODAY, competitorCode: 'SHINEI', officialFetchedToday: true,
  focusProductIds: [], soldProducts: ['銅A', 'ピカ銅'],
  gaps: [gap(1, 'ピカ銅', 30), gap(2, '銅A', 20), gap(3, '銅B', 70), gap(4, '真鍮A', -10)],
  ...over,
});
const base = { allowed: true, loading: false, lines: [] };

describe('hintAllowed（仕入・未記入・PC・客あり だけ）', () => {
  it('仕入の PC で客が決まっていれば出す', () => {
    expect(hintAllowed({ slipType: 'PURCHASE', locked: false, mobile: false, customerId: 7 })).toBe(true);
  });
  it.each([
    ['販売', { slipType: 'SALE', locked: false, mobile: false, customerId: 7 }],
    ['記入済み', { slipType: 'PURCHASE', locked: true, mobile: false, customerId: 7 }],
    ['手機', { slipType: 'PURCHASE', locked: false, mobile: true, customerId: 7 }],
    ['客なし', { slipType: 'PURCHASE', locked: false, mobile: false, customerId: null }],
  ])('%s は出さない', (_l, p) => { expect(hintAllowed(p)).toBe(false); });
});

describe('resolveOrderHint', () => {
  it('出せない伝票・札の無い客・読めなかったときは none（行は空・高さだけ）', () => {
    expect(resolveOrderHint({ ...base, allowed: false, hint: hint() })).toEqual({ kind: 'none' });
    expect(resolveOrderHint({ ...base, hint: hint({ watched: false, gaps: [] }) })).toEqual({ kind: 'none' });
    expect(resolveOrderHint({ ...base, hint: null })).toEqual({ kind: 'none' });
  });

  it('読み込み中は loading（骨組み）', () => {
    expect(resolveOrderHint({ ...base, loading: true, hint: null }).kind).toBe('loading');
  });

  it('伝票に品目が無ければ、この客の品目（売った品目）の中で差のいちばん大きい物（銅B は売っていないので出さない）', () => {
    const v = resolveOrderHint({ ...base, hint: hint() });
    expect(v.kind).toBe('lower');
    if (v.kind !== 'lower') return;
    expect(v.row.productName).toBe('ピカ銅');
    expect(v.gapLabel).toBe('−¥30');
    expect(v.rows.map(r => r.productName)).toEqual(['ピカ銅', '銅A']);
    expect(v.more).toBe(1);
    expect(v.staleDay).toBeNull();
    expect(v.reported).toBe(false);
  });

  it('伝票に重点品目が入っていれば、その中で差のいちばん大きい物（D 稿 A: 銅A が入っていれば銅A）', () => {
    const v = resolveOrderHint({ ...base, hint: hint(), lines: [{ productId: 2, productName: '銅A' }, { productName: '' }] });
    expect(v.kind === 'lower' && v.row.productName).toBe('銅A');
  });

  it('品名だけ（productId の無い行）でも伝票の品目として数える', () => {
    const v = resolveOrderHint({ ...base, hint: hint(), lines: [{ productName: ' 銅A ' }] });
    expect(v.kind === 'lower' && v.row.productName).toBe('銅A');
  });

  it('伝票の品目がこの客のいつもの品目でないときは、表の頭にその品目を足す', () => {
    const v = resolveOrderHint({ ...base, hint: hint(), lines: [{ productId: 3, productName: '銅B' }] });
    expect(v.kind).toBe('lower');
    if (v.kind !== 'lower') return;
    expect(v.row.productName).toBe('銅B');
    expect(v.rows.map(r => r.productName)).toEqual(['銅B', 'ピカ銅', '銅A']);
    expect(v.more).toBe(2);
  });

  it('当社が同じか高い品目なら same（高い額は書かない・B）', () => {
    const v = resolveOrderHint({ ...base, hint: hint(), lines: [{ productId: 4, productName: '真鍮A' }] });
    expect(v).toMatchObject({ kind: 'same', productName: '真鍮A' });
  });

  it('same でも、行に出した品目が表に入る（いつもの品目でない伝票の品目を表で確かめられる）', () => {
    const v = resolveOrderHint({ ...base, hint: hint(), lines: [{ productId: 4, productName: '真鍮A' }] });
    if (v.kind !== 'same') throw new Error(v.kind);
    expect(v.rows.map(r => r.productName)).toEqual(['真鍮A', 'ピカ銅', '銅A']);
  });

  it('差がちょうど 0 は same（当社が安い札・赤い差を出さない）', () => {
    const v = resolveOrderHint({ ...base, hint: hint({ gaps: [gap(2, '銅A', 0), gap(1, 'ピカ銅', -5)] }) });
    expect(v).toMatchObject({ kind: 'same', productName: '銅A' });
  });

  it('1 円未満の差（丸めると 0）も same（「−¥0」を赤で出さない）・0.5 円からは lower', () => {
    expect(resolveOrderHint({ ...base, hint: hint({ gaps: [gap(2, '銅A', 0.4)] }) }).kind).toBe('same');
    const v = resolveOrderHint({ ...base, hint: hint({ gaps: [gap(2, '銅A', 0.5)] }) });
    expect(v).toMatchObject({ kind: 'lower', gapLabel: '−¥1' });
  });

  it('主に売る品目が付いていれば、それも本人の品目として数える', () => {
    const v = resolveOrderHint({ ...base, hint: hint({ focusProductIds: [3], soldProducts: [] }) });
    expect(v.kind === 'lower' && v.row.productName).toBe('銅B');
  });

  it('本人の品目が 1 つも価格と重ならなければ重点品目ぜんぶで見る', () => {
    expect(customerRows(hint({ focusProductIds: [], soldProducts: ['砲金'] })).map(r => r.productName))
      .toEqual(['銅B', 'ピカ銅', '銅A', '真鍮A']);
  });

  it('相手の価格が 1 つも無い（新栄が取れていない・補録も無い）→ noPrice', () => {
    expect(resolveOrderHint({ ...base, hint: hint({ gaps: [] }) })).toEqual({ kind: 'noPrice' });
  });

  it('客の話で比べた品目は reported（「客の話」の札・C）', () => {
    const v = resolveOrderHint({ ...base, hint: hint({ gaps: [gap(2, '銅A', 30, { competitorSource: 'REPORTED', competitorDay: '2026-11-20' })] }) });
    expect(v).toMatchObject({ kind: 'lower', reported: true, staleDay: null });
  });

  it('今日の官網価がまだ無い朝は前の日の値で比べたと分かる（E）', () => {
    const v = resolveOrderHint({ ...base, hint: hint({ gaps: [gap(2, '銅A', 20, { competitorDay: '2026-11-21' })] }) });
    expect(v).toMatchObject({ kind: 'lower', staleDay: '2026-11-21' });
  });
});

describe('staleDayLabel', () => {
  it('前の日は「昨日」・それより前は M/D', () => {
    expect(staleDayLabel('2026-11-21', TODAY)).toEqual({ kind: 'yesterday' });
    expect(staleDayLabel('2026-11-19', TODAY)).toEqual({ kind: 'date', text: '11/19' });
  });
});

describe('focusInOtherOverlay（Escape を別の窓から奪わない）', () => {
  const mk = (html: string) => { document.body.innerHTML = html; return (id: string) => document.getElementById(id); };
  it('開単頁の欄・表の中・焦点なしは false（表が Escape を受ける）', () => {
    const $ = mk('<div><input id="name"/></div><div id="box"><button id="in"></button></div>');
    expect(focusInOtherOverlay($('name'), $('box'))).toBe(false);
    expect(focusInOtherOverlay($('in'), $('box'))).toBe(false);
    expect(focusInOtherOverlay(null, $('box'))).toBe(false);
  });
  it('表そのものが fixed の層の中に在っても、焦点が表の中なら false（自分の Escape）', () => {
    const $ = mk('<div style="position:fixed"><div id="box"><button id="in"></button></div></div>');
    expect(focusInOtherOverlay($('in'), $('box'))).toBe(false);
  });
  it('fixed の全画面窓（商品選択）や aria-modal の中なら true（その窓の Escape）', () => {
    const $ = mk('<div id="box"></div><div style="position:fixed"><div><input id="ps"/></div></div><div aria-modal="true"><input id="m"/></div>');
    expect(focusInOtherOverlay($('ps'), $('box'))).toBe(true);
    expect(focusInOtherOverlay($('m'), $('box'))).toBe(true);
  });
});
