import { describe, expect, it } from 'vitest';
import type { Product, ProductCategory } from '../types';
import {
  UNCATEGORIZED_KEY, boardOrder, buildBoardGroups, bulkPreviewPrice, categoryTone, defaultDustRateFor,
  deleteEligibility, dirtyFields, isDuplicateName, parsePriceInput, priceTypo, saleFace, searchHits, stepSelection,
  type EditDraft,
} from './productBoard';

const cat = (id: number, name: string, displayOrder: number, isActive = true): ProductCategory =>
  ({ id, name, displayOrder, color: '#b45309', icon: '', isActive, productCount: 0 });
const prod = (id: number, name: string, category: string, sortOrder = 0, extra: Partial<Product> = {}): Product =>
  ({ id, name, category, sortOrder, unitPrice: 100, dustRate: 0, priceDirection: '', ...extra });

describe('buildBoardGroups', () => {
  const cats = [cat(2, 'アルミ', 2), cat(1, '銅', 1), cat(3, '空の分類', 3), cat(9, '止めた分類', 0, false)];

  it('分類は displayOrder 順・中は sortOrder→名前の順、空の分類も見出しを出す', () => {
    const groups = buildBoardGroups([
      prod(1, 'アルミ缶', 'アルミ', 2), prod(2, '1号銅', '銅', 5), prod(3, 'ピカ銅', '銅', 1), prod(4, 'アルミ鋳物', 'アルミ', 2),
    ], cats);
    expect(groups.map(g => g.key)).toEqual(['銅', 'アルミ', '空の分類']);
    expect(groups[0].products.map(p => p.name)).toEqual(['ピカ銅', '1号銅']);
    expect(groups[1].products.map(p => p.name)).toEqual(['アルミ缶', 'アルミ鋳物']);
    expect(groups[2].products).toEqual([]);
  });

  it('分類が無い・止めた分類・マスタに無い名前の商品は最後の「未分類」へ（消さない）', () => {
    const groups = buildBoardGroups([prod(1, 'A', ''), prod(2, 'B', '止めた分類'), prod(3, 'C', '幽霊')], cats);
    const last = groups[groups.length - 1];
    expect(last.key).toBe(UNCATEGORIZED_KEY);
    expect(last.products.map(p => p.id).sort()).toEqual([1, 2, 3]);
  });

  it('未分類が 0 件なら入れ物を出さない', () => {
    expect(buildBoardGroups([prod(1, 'A', '銅')], cats).some(g => g.key === UNCATEGORIZED_KEY)).toBe(false);
  });
});

describe('boardOrder / stepSelection', () => {
  const groups = buildBoardGroups([prod(1, 'a', '銅', 1), prod(2, 'b', '銅', 2), prod(3, 'c', 'アルミ', 1)],
    [cat(1, '銅', 1), cat(2, 'アルミ', 2)]);
  const order = boardOrder(groups);

  it('盤面の読む順に並ぶ', () => expect(order).toEqual([1, 2, 3]));
  it('分類をまたいで次へ進む', () => expect(stepSelection(order, 2, 1)).toBe(3));
  it('端では止まる（回り込まない）', () => {
    expect(stepSelection(order, 3, 1)).toBe(3);
    expect(stepSelection(order, 1, -1)).toBe(1);
  });
  it('未選択なら ↓ は先頭・↑ は末尾', () => {
    expect(stepSelection(order, null, 1)).toBe(1);
    expect(stepSelection(order, null, -1)).toBe(3);
  });
  it('空の盤面は null', () => expect(stepSelection([], null, 1)).toBeNull());
});

describe('searchHits', () => {
  const list = [prod(1, 'ピカ銅', '銅'), prod(2, 'アルミ缶', 'アルミ')];
  it('空の検索は null（全部ふつうに出す）', () => expect(searchHits(list, '  ')).toBeNull());
  it('かな・ローマ字でも当たる', () => {
    expect([...searchHits(list, 'ぴか')!]).toEqual([1]);
    expect([...searchHits(list, 'arumi')!]).toEqual([2]);
  });
});

describe('priceTypo（裁定③：±30% を超える・桁が変わる）', () => {
  it('桁が変わる', () => {
    expect(priceTypo(1280, 12800)).toBe('digits');
    expect(priceTypo(98, 102)).toBe('digits');
  });
  it('30% ちょうどは聞かない・超えたら聞く', () => {
    expect(priceTypo(1000, 1300)).toBeNull();
    expect(priceTypo(1000, 1301)).toBe('ratio');
    expect(priceTypo(2000, 1399)).toBe('ratio');
  });
  it('ふつうの改定・同じ値・前が 0 は聞かない', () => {
    expect(priceTypo(1280, 1300)).toBeNull();
    expect(priceTypo(1280, 1280)).toBeNull();
    expect(priceTypo(0, 500)).toBeNull();
  });
});

describe('parsePriceInput', () => {
  it('整数・小数 2 桁・カンマ付きを読む', () => {
    expect(parsePriceInput('1300')).toBe(1300);
    expect(parsePriceInput('45.5')).toBe(45.5);
    expect(parsePriceInput('1,300')).toBe(1300);
  });
  it('空・負・文字・小数 3 桁は null', () => {
    for (const s of ['', '-1', 'abc', '1.234']) expect(parsePriceInput(s)).toBeNull();
  });
});

describe('deleteEligibility（裁定②）', () => {
  const usage = new Map([[1, 312]]);
  it('使った商品は理由と件数つきで断る（ADMIN でも）', () =>
    expect(deleteEligibility(1, usage, true)).toEqual({ ok: false, reason: 'used', slips: 312 }));
  it('使っていなくても ADMIN でなければ断る', () =>
    expect(deleteEligibility(2, usage, false)).toEqual({ ok: false, reason: 'admin' }));
  it('使っていない・ADMIN なら消せる', () => expect(deleteEligibility(2, usage, true)).toEqual({ ok: true }));
  it('件数が取れていなければ押させない', () => expect(deleteEligibility(2, null, true)).toEqual({ ok: false, reason: 'unknown' }));
});

describe('saleFace', () => {
  const last = new Map([['1号銅', 1320]]);
  it('設定値が先', () => expect(saleFace({ name: '1号銅', salePrice: 1350 }, last)).toEqual({ kind: 'set', price: 1350 }));
  it('売値 0 円も設定値として出す（未設定と混ぜない）', () =>
    expect(saleFace({ name: '1号銅', salePrice: 0 }, last)).toEqual({ kind: 'set', price: 0 }));
  it('無ければ前回の売値', () => expect(saleFace({ name: '1号銅', salePrice: null }, last)).toEqual({ kind: 'last', price: 1320 }));
  it('どちらも無ければ未設定', () => expect(saleFace({ name: '2号銅' }, null)).toEqual({ kind: 'unset' }));
});

describe('bulkPreviewPrice（後端 batchUpdatePrices の写し）', () => {
  it('円は足す・0 を下回れば 0', () => {
    expect(bulkPreviewPrice(1280, 'FIXED', 20)).toBe(1300);
    expect(bulkPreviewPrice(10, 'FIXED', -30)).toBe(0);
  });
  it('％は小数 2 桁で四捨五入', () => {
    expect(bulkPreviewPrice(1280, 'PERCENT', 2)).toBe(1305.6);
    expect(bulkPreviewPrice(45, 'PERCENT', 3.3)).toBe(46.49);
    expect(bulkPreviewPrice(0.15, 'PERCENT', 10)).toBe(0.17);
  });
});

describe('isDuplicateName / defaultDustRateFor / categoryTone', () => {
  it('全半角カッコと前後の空白を揃えて重複を見る', () => {
    expect(isDuplicateName(' アルミサッシ(ビス付) ', [{ name: 'アルミサッシ（ビス付）' }])).toBe(true);
    expect(isDuplicateName('アルミ缶', [{ name: 'アルミ缶A' }])).toBe(false);
    expect(isDuplicateName('  ', [{ name: '' }])).toBe(false);
  });
  it('鉄だけ 5%', () => {
    expect(defaultDustRateFor('鉄')).toBe(5);
    expect(defaultDustRateFor('鉄類')).toBe(5);
    expect(defaultDustRateFor('銅')).toBe(0);
  });
  it('薄い地・濃い字を作り、読めない色は灰色', () => {
    const tone = categoryTone('#b45309');
    expect(tone.dot).toBe('#b45309');
    expect(tone.bg).not.toBe(tone.fg);
    expect(categoryTone('red').bg).toBe('#eceef1');
  });
});

describe('dirtyFields（保存釦・10-24 草稿 v1）', () => {
  const p = { unitPrice: 1420, salePrice: null, dustRate: 0, defaultWeightDeduction: 0, nameEn: 'Wire', nameVi: null, nameZh: null, taxMaterialClassification: undefined };
  const clean: EditDraft = { buy: '1420', sale: '', saleRate: '', dust: '0', kg: '', relEdit: false, relBase: '', relDelta: '', names: { en: 'Wire', vi: '', zh: '' }, tax: 'UNCLASSIFIED' };
  const rel = { dependentProductId: 2, baseProductId: 1, fixedDelta: -30 } as never;

  it('売りの控除 %：空と 0 は同じ・読めない値と違う値は未保存（V177）', () => {
    expect(dirtyFields({ ...p, saleDeductionRate: 0 }, undefined, { ...clean, saleRate: '0' })).toEqual([]);
    expect(dirtyFields({ ...p, saleDeductionRate: 5 }, undefined, { ...clean, saleRate: '５' })).toEqual([]);
    expect(dirtyFields({ ...p, saleDeductionRate: 5 }, undefined, clean)).toEqual(['saleRate']);
    expect(dirtyFields(p, undefined, { ...clean, sale: '1500', saleRate: 'x', dust: '3' })).toEqual(['sale', 'saleRate', 'dust']);
  });

  it('開いたままなら何も未保存ではない（全角・前後の空白も同じ値）', () => {
    expect(dirtyFields(p, undefined, clean)).toEqual([]);
    expect(dirtyFields(p, undefined, { ...clean, buy: '１４２０', dust: ' 0 ', names: { en: ' Wire ', vi: '', zh: '' } })).toEqual([]);
  });
  it('直した欄を画面の順で返す', () => {
    expect(dirtyFields(p, undefined, { ...clean, dust: '3', buy: '1450' })).toEqual(['buy', 'dust']);
    expect(dirtyFields(p, undefined, { ...clean, sale: '1500', kg: '8', names: { en: 'Wire', vi: 'Dây', zh: '' }, tax: 'COPPER_BASED' }))
      .toEqual(['sale', 'kg', 'names', 'tax']);
  });
  it('読めない入力も未保存に数える（黙って捨てさせない）', () => {
    expect(dirtyFields(p, undefined, { ...clean, buy: 'abc', dust: '', kg: 'x' })).toEqual(['buy', 'dust', 'kg']);
  });
  it('連動中の買値は数えない・連動は枠を開いて変えたときだけ', () => {
    expect(dirtyFields(p, rel, { ...clean, buy: '9999' })).toEqual([]);
    expect(dirtyFields(p, rel, { ...clean, relBase: '1', relDelta: '-50' })).toEqual([]);
    expect(dirtyFields(p, rel, { ...clean, relEdit: true, relBase: '1', relDelta: '-30' })).toEqual([]);
    expect(dirtyFields(p, rel, { ...clean, relEdit: true, relBase: '1', relDelta: '−50' })).toEqual(['rel']);
    expect(dirtyFields(p, undefined, { ...clean, relEdit: true, relBase: '', relDelta: '' })).toEqual([]);
  });
  it('売値を空にしたら（前があれば）未保存', () => {
    expect(dirtyFields({ ...p, salePrice: 1500 }, undefined, { ...clean, sale: '1500' })).toEqual([]);
    expect(dirtyFields({ ...p, salePrice: 1500 }, undefined, clean)).toEqual(['sale']);
  });
});
