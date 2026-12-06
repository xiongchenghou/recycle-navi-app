import { describe, it, expect } from 'vitest';
import {
  FEATURE_SEPARATOR,
  FEATURES_MAX_LENGTH,
  FEATURE_COLOR_CHIPS,
  FEATURE_TYPE_CHIPS,
  ALL_FEATURE_CHIPS,
  splitFeatures,
  joinFeatures,
  isChipActive,
  toggleFeatureChip,
} from './featureChips';

describe('splitFeatures', () => {
  it('空・null・undefined は空配列', () => {
    expect(splitFeatures('')).toEqual([]);
    expect(splitFeatures(null)).toEqual([]);
    expect(splitFeatures(undefined)).toEqual([]);
  });

  it('区切りで分ける', () => {
    expect(splitFeatures('白・ダンプ')).toEqual(['白', 'ダンプ']);
  });

  it('空片を落とし前後の空白を削る', () => {
    expect(splitFeatures('白・・ ダンプ ・')).toEqual(['白', 'ダンプ']);
  });

  it('区切りが無ければ丸ごと 1 片', () => {
    expect(splitFeatures('白色翻斗车')).toEqual(['白色翻斗车']);
  });
});

describe('joinFeatures', () => {
  it('区切りで繋ぐ', () => {
    expect(joinFeatures(['白', 'ダンプ'])).toBe(`白${FEATURE_SEPARATOR}ダンプ`);
  });

  it('空配列は空文字', () => {
    expect(joinFeatures([])).toBe('');
  });
});

describe('isChipActive', () => {
  it('在れば true', () => {
    expect(isChipActive('白・ダンプ', 'ダンプ')).toBe(true);
  });

  it('無ければ false', () => {
    expect(isChipActive('白・ダンプ', '黒')).toBe(false);
  });

  it('部分一致では反応しない — 「4t」が「軽トラ」等に巻き込まれない', () => {
    expect(isChipActive('平ボディ', 'ボディ')).toBe(false);
    expect(isChipActive('白色翻斗车', '白')).toBe(false);
  });

  it('空でも落ちない', () => {
    expect(isChipActive(null, '白')).toBe(false);
  });
});

describe('toggleFeatureChip', () => {
  it('無ければ足す', () => {
    expect(toggleFeatureChip('', '白')).toBe('白');
    expect(toggleFeatureChip('白', 'ダンプ')).toBe('白・ダンプ');
  });

  it('在れば外す', () => {
    expect(toggleFeatureChip('白・ダンプ', '白')).toBe('ダンプ');
    expect(toggleFeatureChip('白', '白')).toBe('');
  });

  it('重複が紛れていても 1 回で全部外れる', () => {
    expect(toggleFeatureChip('白・ダンプ・白', '白')).toBe('ダンプ');
  });

  it('足す位置は末尾で、既存の順序は変わらない', () => {
    expect(toggleFeatureChip('ダンプ・白', '青')).toBe('ダンプ・白・青');
  });

  it('手打ちの語は温存する — 点選しても消えない', () => {
    // 本番に実在する値（2026-08-16 実測）
    expect(toggleFeatureChip('这个人秃子，', 'ダンプ')).toBe('这个人秃子，・ダンプ');
    expect(toggleFeatureChip('白色翻斗车・ダンプ', 'ダンプ')).toBe('白色翻斗车');
  });

  it('外すときも手打ちの語は残る', () => {
    expect(toggleFeatureChip('黑色MVP・白・バン', '白')).toBe('黑色MVP・バン');
  });

  it('null / undefined から始めても足せる', () => {
    expect(toggleFeatureChip(null, '白')).toBe('白');
    expect(toggleFeatureChip(undefined, '白')).toBe('白');
  });

  it('255 を超える追加は null を返す（黙って切り詰めない）', () => {
    const long = 'あ'.repeat(FEATURES_MAX_LENGTH - 1); // 254
    // 254 + 区切り1 + 「白」1 = 256 → 溢れる
    expect(toggleFeatureChip(long, '白')).toBeNull();
  });

  it('ちょうど 255 に収まるなら足せる', () => {
    const long = 'あ'.repeat(FEATURES_MAX_LENGTH - 2); // 253
    const result = toggleFeatureChip(long, '白'); // 253 + 1 + 1 = 255
    expect(result).not.toBeNull();
    expect(result).toHaveLength(FEATURES_MAX_LENGTH);
  });

  it('溢れる状況でも「外す」は必ず通る（詰まって直せなくなる状態を作らない）', () => {
    const long = 'あ'.repeat(FEATURES_MAX_LENGTH) + FEATURE_SEPARATOR + '白';
    expect(toggleFeatureChip(long, '白')).toBe('あ'.repeat(FEATURES_MAX_LENGTH));
  });
});

describe('語彙', () => {
  it('色と車型を合わせたものが全語彙', () => {
    expect(ALL_FEATURE_CHIPS).toHaveLength(
      FEATURE_COLOR_CHIPS.length + FEATURE_TYPE_CHIPS.length
    );
  });

  it('語彙に重複が無い（重複すると押下表示が二重に光る）', () => {
    expect(new Set(ALL_FEATURE_CHIPS).size).toBe(ALL_FEATURE_CHIPS.length);
  });

  it('語彙に区切り文字が混ざっていない（混ざると分割で壊れる）', () => {
    for (const chip of ALL_FEATURE_CHIPS) {
      expect(chip).not.toContain(FEATURE_SEPARATOR);
    }
  });

  it('本番で実際に使われていた「緑」と「ダンプ」を含む', () => {
    // 「绿色翻斗」「白色翻斗车」が実在したため語彙に入れた
    expect(ALL_FEATURE_CHIPS).toContain('緑');
    expect(ALL_FEATURE_CHIPS).toContain('ダンプ');
  });

  it('全語彙が空文字列から足して引ける（往復して元へ戻る）', () => {
    for (const chip of ALL_FEATURE_CHIPS) {
      const added = toggleFeatureChip('', chip);
      expect(added).toBe(chip);
      expect(isChipActive(added, chip)).toBe(true);
      expect(toggleFeatureChip(added, chip)).toBe('');
    }
  });
});
