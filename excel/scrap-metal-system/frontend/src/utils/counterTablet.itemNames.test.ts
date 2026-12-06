import { describe, it, expect } from 'vitest';
import {
  counterDisplayItems, counterItemName, counterProductNameKey, parseCounterDisplay,
} from './counterTablet';
import { DETAILS_SUBLINE_H, DETAILS_THEAD_H, fitDetailsTable } from './counterFlow';

// 10-18 大王 C 案: OCR の明細は「訳名＋小さく日本語の原名」。訳名が無ければ日本語だけ
const PRODUCTS = [
  { name: 'ステンレスA（付物無）', nameEn: 'Stainless steel A (clean)', nameZh: '不锈钢A（无杂物）', nameVi: 'Inox A (sạch)' },
  { name: '鉄くず', nameEn: ' ', nameZh: null },
];

describe('OCR 明細の品名の訳', () => {
  it('明細は品名しか持たないので、半角括弧の行も後端と同じ口径で主档に当たる', () => {
    expect(counterProductNameKey(' ステンレスA(付物無) ')).toBe('ステンレスA（付物無）');
    const [row] = counterDisplayItems([{ productName: 'ステンレスA(付物無)', netWeight: '10' }], false, PRODUCTS);
    expect(row).toMatchObject({ productName: 'ステンレスA(付物無)', nameEn: 'Stainless steel A (clean)', nameZh: '不锈钢A（无杂物）' });
  });

  it('空白だけの訳・主档に無い品名・products を渡さない呼び出しは訳の鍵ごと付けない', () => {
    const rows = counterDisplayItems([{ productName: '鉄くず' }, { productName: '新しい品' }], false, PRODUCTS);
    expect(rows.map(r => Object.keys(r).filter(k => k.startsWith('name')))).toEqual([[], []]);
    expect(Object.keys(counterDisplayItems([{ productName: 'ステンレスA（付物無）' }])[0])).not.toContain('nameEn');
  });

  it('画面の言語で訳名を主に、原名を下へ。日本語・訳なしは原名だけ（sub なし）', () => {
    const item = { productName: 'ステンレスA（付物無）', nameEn: 'Stainless steel A (clean)', nameZh: '不锈钢A（无杂物）' };
    expect(counterItemName(item, 'en-US')).toEqual({ main: 'Stainless steel A (clean)', sub: 'ステンレスA（付物無）' });
    expect(counterItemName(item, 'zh-CN')).toEqual({ main: '不锈钢A（无杂物）', sub: 'ステンレスA（付物無）' });
    expect(counterItemName(item, 'ja-JP')).toEqual({ main: 'ステンレスA（付物無）' });
    expect(counterItemName({ productName: '鉄くず' }, 'en-US')).toEqual({ main: '鉄くず' });
    expect(counterItemName(item, undefined)).toEqual({ main: 'ステンレスA（付物無）' });
    // 訳名が原名と同じ（英字の品名・「ミックスメタル」をそのまま入れた行）なら小字で同じ名を二度出さない（A 審査 #946 subsame）
    expect(counterItemName({ productName: 'SUS304', nameEn: 'SUS304', nameZh: 'SUS304' }, 'en-US')).toEqual({ main: 'SUS304' });
    expect(counterItemName({ productName: 'SUS304', nameZh: 'SUS304' }, 'zh-CN')).toEqual({ main: 'SUS304' });
  });

  it('平板側の白名単は訳名を通し、文字列でない値は捨てる', () => {
    const d = parseCounterDisplay(JSON.stringify({ items: [{ productName: '銅A', nameEn: 'Copper A', nameZh: 7, phone: '090' }] }));
    expect(d.items).toEqual([{ productName: '銅A', nameEn: 'Copper A',
      grossWeight: undefined, emptyWeight: undefined, dustDeduction: undefined, weightDeduction: undefined,
      netWeight: undefined, unitPrice: undefined, amount: undefined }]);
  });
});

describe('明細表の列（10-18 D 草稿 v1）', () => {
  it('訳名の下の原名は余白で吸収せず、表の高さに足す', () => {
    const plain = fitDetailsTable(600, 8, DETAILS_THEAD_H);
    const withNames = fitDetailsTable(600, 8, DETAILS_THEAD_H, 8 * DETAILS_SUBLINE_H);
    expect(withNames.padY).toBeLessThan(plain.padY);
    expect(fitDetailsTable(300, 8, DETAILS_THEAD_H, 8 * DETAILS_SUBLINE_H).shortfallPx)
      .toBeGreaterThan(fitDetailsTable(300, 8, DETAILS_THEAD_H).shortfallPx);
  });
});
