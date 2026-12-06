import { describe, it, expect } from 'vitest';
import {
  filterWeight,
  normalizeWeightBlur,
  filterDustRate,
  filterUnitPrice,
  formatUnitPriceDisplay,
} from './numberInput';

// ========== filterWeight ==========

describe('filterWeight — 重量欄の入力フィルタ', () => {
  it('全角数字を半角化する', () => {
    expect(filterWeight('１２３')).toBe('123');
  });
  it('全角小数点(．)も半角化する', () => {
    expect(filterWeight('１２．５')).toBe('12.5');
  });
  it('英字・記号を除去する', () => {
    expect(filterWeight('12abc.5kg')).toBe('12.5');
  });
  it('小数点は最初の1個だけ残す', () => {
    expect(filterWeight('1.2.3')).toBe('1.23');
  });
  it('小数は2桁まで', () => {
    expect(filterWeight('1.2345')).toBe('1.23');
  });
  it('入力途中の末尾ドットは許容する', () => {
    expect(filterWeight('1.')).toBe('1.');
  });
  it('空文字はそのまま', () => {
    expect(filterWeight('')).toBe('');
  });
  it('マイナスは重量欄では受け付けない', () => {
    expect(filterWeight('-5')).toBe('5');
  });
});

// ========== normalizeWeightBlur ==========

describe('normalizeWeightBlur — blur 整形（数値は変えない）', () => {
  it('末尾ドットを落とす', () => {
    expect(normalizeWeightBlur('1.')).toBe('1');
  });
  it('先頭ドットに 0 を補う', () => {
    expect(normalizeWeightBlur('.5')).toBe('0.5');
  });
  it('空文字はそのまま', () => {
    expect(normalizeWeightBlur('')).toBe('');
  });
  it('0.29 を 0.3 に丸めない（計量精度の維持 — P2-2）', () => {
    expect(normalizeWeightBlur('0.29')).toBe('0.29');
  });
  it('整数はそのまま（toFixed(1) しない）', () => {
    expect(normalizeWeightBlur('1200')).toBe('1200');
  });
});

// ========== filterDustRate ==========

describe('filterDustRate — ダスト率 0〜100 クランプ', () => {
  it('全角を半角化する', () => {
    expect(filterDustRate('１０')).toBe('10');
  });
  // 以前は整数しか通していなかった（'10.5' が '105' → 100 に化けていた）。
  // dust_rate は DB も後端も NUMERIC(10,4) を受けられ、kg からの逆算で
  // 小数の率が普通に発生するようになったため、手入力も小数2桁まで通す。
  it('小数を受け付ける（手打ちは2桁まで）', () => {
    expect(filterDustRate('10.5')).toBe('10.5');
    expect(filterDustRate('11.11')).toBe('11.11');
  });
  it('小数3桁目は切り捨てる', () => {
    expect(filterDustRate('11.119')).toBe('11.11');
  });
  it('入力途中の "12." はそのまま通す（切ると小数点が打てない）', () => {
    expect(filterDustRate('12.')).toBe('12.');
  });
  it('小数部の先頭ゼロは消さない（2桁目が打てなくなるため）', () => {
    expect(filterDustRate('12.50')).toBe('12.50');
  });
  it('小数のみの入力は 0 を補う', () => {
    expect(filterDustRate('.5')).toBe('0.5');
  });
  it('100 超は 100 に丸め込む', () => {
    expect(filterDustRate('150')).toBe('100');
    expect(filterDustRate('100.5')).toBe('100');
  });
  it('100 はそのまま', () => {
    expect(filterDustRate('100')).toBe('100');
  });
  it('空文字はそのまま', () => {
    expect(filterDustRate('')).toBe('');
    expect(filterDustRate('.')).toBe('');
  });
  it('先頭ゼロを正規化する（整数部のみ）', () => {
    expect(filterDustRate('05')).toBe('5');
  });
});

// ========== filterUnitPrice ==========

describe('filterUnitPrice — 単価（負数・小数を許可）', () => {
  it('通常の整数', () => {
    expect(filterUnitPrice('120')).toBe('120');
  });
  it('先頭のマイナスを保持する（逆有償）', () => {
    expect(filterUnitPrice('-30')).toBe('-30');
  });
  it('全角マイナス(－)を半角化する', () => {
    expect(filterUnitPrice('－30')).toBe('-30');
  });
  it('マイナス単独（入力途中）を潰さない', () => {
    expect(filterUnitPrice('-')).toBe('-');
  });
  it('途中のマイナスは除去する', () => {
    expect(filterUnitPrice('3-0')).toBe('30');
  });
  it('小数は2桁まで', () => {
    expect(filterUnitPrice('12.789')).toBe('12.78');
  });
  it('英字を除去する', () => {
    expect(filterUnitPrice('12円')).toBe('12');
  });
});

// ========== formatUnitPriceDisplay ==========

describe('formatUnitPriceDisplay — 非フォーカス時表示', () => {
  it('小数を切り捨てない（かつての parseInt バグ）', () => {
    expect(formatUnitPriceDisplay('12.7')).toBe('¥12.7');
  });
  it('負数を正しく表示する', () => {
    expect(formatUnitPriceDisplay('-30')).toBe('¥-30');
  });
  it('桁区切りを入れる', () => {
    expect(formatUnitPriceDisplay('1234')).toBe('¥1,234');
  });
  it('空文字は空文字', () => {
    expect(formatUnitPriceDisplay('')).toBe('');
  });
  it('数値にならない入力（"-" のみ）はそのまま返す', () => {
    expect(formatUnitPriceDisplay('-')).toBe('-');
  });
});

import { filterAmountInput } from './numberInput';

describe('filterAmountInput — 金額欄（整数円のみ）', () => {
  it('全角→半角', () => {
    expect(filterAmountInput('２２８０')).toBe('2280');
  });
  it('小数点は捨てる（円に小数はない）', () => {
    expect(filterAmountInput('22.80')).toBe('2280');
  });
  it('先頭のマイナスを許可（値引き行）', () => {
    expect(filterAmountInput('-5000')).toBe('-5000');
  });
  it('途中のマイナスは捨てる', () => {
    expect(filterAmountInput('50-00')).toBe('5000');
  });
  it('文字は捨てる', () => {
    expect(filterAmountInput('¥2,280円')).toBe('2280');
  });
});

import { formatDustRateDisplay } from './numberInput';


/**
 * ダスト率（%）の<b>表示</b>（Q-20261009-01・大王「杂质根据扣重倒推时，小数点后 1 位就行了」）。
 * 🔴 表示だけ。保存される率（4 桁）は変えない: 丸めた率で kg を計算し直すと ダスト引＝Round(基礎×率/100,2) が動いて、
 * 操作員が入れた kg と金額が静かに変わる。
 */
describe('formatDustRateDisplay', () => {
  it('整数や 1 桁までの率はそのまま（4 → 4、4.5 → 4.5）', () => {
    expect(formatDustRateDisplay('4')).toBe('4');
    expect(formatDustRateDisplay('4.5')).toBe('4.5');
    expect(formatDustRateDisplay('100')).toBe('100');
  });
  it('🔴 kg から逆算した長い率は小数 1 位で見せる（基礎 111・4.4kg → 3.964 → 4.0）', () => {
    expect(formatDustRateDisplay('3.964')).toBe('4.0');
    expect(formatDustRateDisplay('12.34')).toBe('12.3');
  });
  it('空・数字でないものはそのまま返す（表示が値を作らない）', () => {
    expect(formatDustRateDisplay('')).toBe('');
    expect(formatDustRateDisplay('abc')).toBe('abc');
  });
});
