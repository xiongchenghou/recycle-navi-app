import { describe, it, expect } from 'vitest';
import {
  validatePlateClass,
  validatePlateKana,
  filterPlateClass,
  explainPlateClassInput,
} from './plateValidation';
import { translate } from '../i18n';

describe('validatePlateClass — 分類番号（国土交通省ルール）', () => {
  it.each(['300', '30A', '3C7', '5FH', '3AA', '1', '12'])('%s は有効', (v) => {
    expect(validatePlateClass(v)).toBeNull();
  });
  it('空文字は許容(未入力扱い)', () => {
    expect(validatePlateClass('')).toBeNull();
  });
  it('1桁目に英字は不可: A00', () => {
    expect(validatePlateClass('A00')).not.toBeNull();
  });
  it('許可外英字は不可: 3B0 (Bは対象外)', () => {
    expect(validatePlateClass('3B0')).toEqual({
      key: 'plateUi.classAllowedLetters',
      params: { letters: 'A C F H K L M P X Y' },
    });
  });
  it('4桁は不可: 3000', () => {
    expect(validatePlateClass('3000')).not.toBeNull();
  });
});

describe('validatePlateKana — 車牌ひらがな', () => {
  it.each(['あ', 'か', 'を'])('%s は有効', (v) => {
    expect(validatePlateKana(v)).toBeNull();
  });
  it('「ん」は車牌に使用不可', () => {
    expect(validatePlateKana('ん')).toEqual({ key: 'plateUi.kanaNotAllowed' });
  });
  it('2文字は不可', () => {
    expect(validatePlateKana('あい')).toEqual({ key: 'plateUi.kanaOneChar' });
  });
});

describe('filterPlateClass — 入力フィルタ', () => {
  it('全角→半角変換: ３００ → 300', () => {
    expect(filterPlateClass('３００')).toBe('300');
  });
  it('小文字は大文字化: 3fa → 3FA', () => {
    expect(filterPlateClass('3fa')).toBe('3FA');
  });
  it('1桁目の英字は除去: A30 → 30', () => {
    expect(filterPlateClass('A30')).toBe('30');
  });
  it('許可外英字は除去: 3B7 → 37', () => {
    expect(filterPlateClass('3B7')).toBe('37');
  });
  it('3桁で打ち切り: 30012 → 300', () => {
    expect(filterPlateClass('30012')).toBe('300');
  });
});

describe('explainPlateClassInput — 打ち間違いの理由（大王 2026-08-15「何も言わない」）', () => {
  it.each(['300', '30A', '3C7', '5FH', '1', '12', ''])('%s は正常入力なので何も言わない', (v) => {
    expect(explainPlateClassInput(v)).toBeNull();
  });

  // 濾過は toHalfWidth + toUpperCase してから捨てる。
  // raw と filtered の長さ比較で書くと、この 2 つを「落ちた」と誤検出する
  it.each(['３００', '30a', '3ｆ', '3c7', '３0Ａ'])('%s は変換されるだけなので何も言わない', (v) => {
    expect(explainPlateClassInput(v)).toBeNull();
  });

  // 全角でも位置の規則は効く。ｆ は F になるが 1 桁目は数字でなければならない
  it('全角 ｆ 単体は 1桁目の規則で落ちる（変換されても位置は免除されない）', () => {
    expect(explainPlateClassInput('ｆ')).toEqual({ key: 'plateUi.classFirstDigit' });
  });

  // 実測でユーザーが打った 3 つ（どれも無反応だった）
  it('ZZ → 1桁目の規則を言う', () => {
    expect(explainPlateClassInput('ZZ')).toEqual({ key: 'plateUi.classFirstDigit' });
  });
  it('9999 → 桁数を言う', () => {
    expect(explainPlateClassInput('9999')).toEqual({ key: 'plateUi.classMax' });
  });
  it('A → 1桁目の規則を言う', () => {
    expect(explainPlateClassInput('A')).toEqual({ key: 'plateUi.classFirstDigit' });
  });

  it('3B0 → 使える英字を並べて見せる（B は対象外）', () => {
    expect(explainPlateClassInput('3B0')).toEqual({
      key: 'plateUi.classAllowedLetters',
      params: { letters: 'A C F H K L M P X Y' },
    });
  });

  it('かな等は「何が使えるか」を言う', () => {
    expect(explainPlateClassInput('3あ')).toEqual({
      key: 'plateUi.classAllowedChars',
      params: { letters: 'A C F H K L M P X Y' },
    });
  });

  // 純関数はキーを返すので、無情報でないことは**訳したあと**で確かめる
  // （キーの長さを測っても画面に何が出るかは分からない）
  it('どの文言も「—」のような無情報ではない（三言語とも）', () => {
    for (const v of ['ZZ', '9999', '3B0', '3あ']) {
      const msg = explainPlateClassInput(v)!;
      for (const locale of ['ja-JP', 'zh-CN', 'en-US'] as const) {
        expect(translate(locale, msg.key, msg.params).length, `${v} / ${locale}`).toBeGreaterThan(4);
      }
    }
  });
});

// 説明と濾過が別々に育つと、「何も出ないのに理由も出ない」「出たのに理由が違う」が起きる。
// toHalfWidth も toUpperCase も長さを変えないので、長さだけで突き合わせられる
describe('explainPlateClassInput は filterPlateClass と食い違わない', () => {
  const inputs = [
    '', '3', '30', '300', '3000', '30A', '3B0', 'A', 'AA', 'ZZ', '9999',
    '３００', '30a', '3c7', '3あ', 'あ3', '3-0', '3 0', '5FH', '1234567',
    '0', '00', '000', 'X3', '3X', '3XY', '3XYZ',
  ];
  it.each(inputs)('%s — 理由が無いときだけ、字が 1 つも落ちていない', (raw) => {
    const dropped = filterPlateClass(raw).length !== raw.length;
    expect(explainPlateClassInput(raw) !== null).toBe(dropped);
  });
});
