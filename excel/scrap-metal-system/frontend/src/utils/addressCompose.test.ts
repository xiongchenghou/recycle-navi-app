import { describe, expect, it } from 'vitest';
import {
  composeAddress, countTaps, digitsOnly, EMPTY_ADDRESS, formatPostalCode, isCompletePostalCode,
} from './addressCompose';

describe('住所の組み立て（便4）', () => {
  it('郵便番号・地域・番地・建物を 1 本にする', () => {
    expect(composeAddress({
      postalCode: '2520328', prefecture: '神奈川県', city: '相模原市南区',
      town: '麻溝台', banchi: '1-2-3', building: '○○ハイツ101',
    })).toBe('〒252-0328 神奈川県相模原市南区麻溝台1-2-3 ○○ハイツ101');
  });

  it('都道府県・市区町村・町名は詰める（日本の住所表記）', () => {
    const s = composeAddress({
      ...EMPTY_ADDRESS, prefecture: '東京都', city: '千代田区', town: '丸の内', banchi: '1-1',
    });
    expect(s).toBe('東京都千代田区丸の内1-1');
    expect(s).not.toContain('東京都 千代田区');
  });

  it('建物の前には空白を入れる —— 詰めると番地と建物が読み分けられない', () => {
    const s = composeAddress({
      ...EMPTY_ADDRESS, prefecture: '東京都', city: '千代田区', town: '丸の内',
      banchi: '1-2-3', building: '○○ビル',
    });
    expect(s).toBe('東京都千代田区丸の内1-2-3 ○○ビル');
  });

  it('郵便番号を知らないまま進んでも組める（必須にしない）', () => {
    expect(composeAddress({
      ...EMPTY_ADDRESS, prefecture: '神奈川県', city: '横浜市鶴見区', town: '朝日町', banchi: '5',
    })).toBe('神奈川県横浜市鶴見区朝日町5');
  });

  it('建物が空白だけなら足さない', () => {
    expect(composeAddress({
      ...EMPTY_ADDRESS, prefecture: '大阪府', city: '大阪市北区', town: '梅田', banchi: '1', building: '   ',
    })).toBe('大阪府大阪市北区梅田1');
  });

  it('全部空なら空文字（例外を投げない）', () => {
    expect(composeAddress(EMPTY_ADDRESS)).toBe('');
  });
});

describe('郵便番号の正規化（後端 normalizeCode と同じ口径）', () => {
  it.each([
    ['2520328', '2520328'],
    ['252-0328', '2520328'],
    ['252 0328', '2520328'],
    ['〒252-0328', '2520328'],
    ['２５２０３２８', '2520328'],
    ['２５２－０３２８', '2520328'],
  ])('%s → %s', (raw, expected) => {
    expect(digitsOnly(raw)).toBe(expected);
  });

  it('空と未定義で落ちない —— 客が 1 文字目を打つ前から呼ばれる', () => {
    expect(digitsOnly('')).toBe('');
    expect(digitsOnly(undefined as unknown as string)).toBe('');
  });

  it('7 桁そろったかを判定する（検索を撃つ合図）', () => {
    expect(isCompletePostalCode('252032')).toBe(false);
    expect(isCompletePostalCode('2520328')).toBe(true);
    expect(isCompletePostalCode('252-0328')).toBe(true);
    expect(isCompletePostalCode('25203281')).toBe(false);
  });

  it('途中まではハイフンを入れない（打っている最中に形が暴れない）', () => {
    expect(formatPostalCode('252')).toBe('252');
    expect(formatPostalCode('2520')).toBe('2520');
    expect(formatPostalCode('2520328')).toBe('252-0328');
  });
});

describe('客が押す回数（裁定の検収値）', () => {
  it('郵便番号を知っていれば 7 + 番地の桁 —— 番地 5 桁で 12 下', () => {
    expect(countTaps('byPostalCode', 5)).toBe(12);
  });

  it('知らなければ 5 + 番地の桁 —— 番地 5 桁で 10 下', () => {
    expect(countTaps('byChoosing', 5)).toBe(10);
  });

  it('🔴 選ぶ経路のほうが手数が少ない —— 郵便番号は 7 桁打つので', () => {
    expect(countTaps('byChoosing', 5)).toBeLessThan(countTaps('byPostalCode', 5));
  });
});
